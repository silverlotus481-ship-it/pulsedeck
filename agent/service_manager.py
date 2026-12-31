from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Awaitable, Callable

from agent.config import AgentConfig, normalize_service_dict
from agent.external_driver import ExternalServiceMonitor
from agent.health import run_health_check
from agent.log_buffer import ServiceLogBuffer
from agent.metrics import MetricsCollector
from agent.process_runner import ManagedServiceRunner

logger = logging.getLogger("pulsedeck.manager")


class ServiceManager:
    def __init__(
        self,
        agent_config: AgentConfig,
        send_ws: Callable[[dict[str, Any]], Awaitable[None]],
    ) -> None:
        self.cfg = agent_config
        self.send_ws = send_ws
        self.metrics = MetricsCollector()
        self.log_dir = agent_config.resolved_log_dir() / agent_config.node_id

        self.managed: dict[str, ManagedServiceRunner] = {}
        self.external: dict[str, ExternalServiceMonitor] = {}
        self.buffers: dict[str, ServiceLogBuffer] = {}

        # Live log subscriptions & gentle batching
        self._subscribed_services: set[str] = set()
        self._pending_log_batches: dict[str, list[dict[str, Any]]] = {}
        self._tasks: list[asyncio.Task[None]] = []
        self._health_last_run: dict[str, float] = {}
        self._health_prev_state: dict[str, str] = {}
        self._external_last_poll: float = 0.0

        for svc_cfg in self.cfg.services:
            self._register_service(svc_cfg)

    def _on_log_line(self, service_id: str, entry: dict[str, Any]) -> None:
        if service_id in self._subscribed_services:
            self._pending_log_batches.setdefault(service_id, []).append(entry)

    def _register_service(self, svc_cfg: dict[str, Any]) -> None:
        svc_id = svc_cfg["id"]
        buf = ServiceLogBuffer(svc_id, self.log_dir, on_line=self._on_log_line)
        self.buffers[svc_id] = buf

        if svc_cfg["kind"] == "external":
            self.external[svc_id] = ExternalServiceMonitor(
                config=svc_cfg,
                log_buffer=buf,
                metrics=self.metrics,
                emit_event=self.emit_event,
            )
        else:
            runner = ManagedServiceRunner(
                config=svc_cfg,
                log_buffer=buf,
                metrics=self.metrics,
                emit_event=self.emit_event,
                emit_job_run=self.emit_job_run,
            )
            self.managed[svc_id] = runner

    async def start_all_autostart(self) -> None:
        self._tasks = [
            asyncio.create_task(self._health_and_external_loop()),
            asyncio.create_task(self._log_flush_loop()),
        ]
        for runner in self.managed.values():
            runner.start_scheduler_if_needed()
        for ext in self.external.values():
            ext.start()
        for svc_cfg in self.cfg.services:
            svc_id = svc_cfg["id"]
            if svc_cfg["kind"] in ("web_service", "daemon_script") and svc_cfg.get("auto_start", True):
                runner = self.managed.get(svc_id)
                if runner and not runner.is_running:
                    await runner.start(trigger="auto_start")
        # Initial poll for external monitors
        await asyncio.gather(*(ext.poll() for ext in self.external.values()), return_exceptions=True)

    async def shutdown(self) -> None:
        for t in self._tasks:
            t.cancel()
        await asyncio.gather(*(r.shutdown() for r in self.managed.values()), return_exceptions=True)
        await asyncio.gather(*(e.shutdown() for e in self.external.values()), return_exceptions=True)
        for buf in self.buffers.values():
            buf.close()

    # ---------- Outbound Helpers ----------

    async def emit_event(
        self,
        *,
        service_id: str,
        service_name: str,
        event_type: str,
        level: str,
        message: str,
        detail: dict[str, Any] | None = None,
    ) -> None:
        await self.send_ws(
            {
                "type": "service_event",
                "service_id": service_id,
                "service_name": service_name,
                "event_type": event_type,
                "level": level,
                "message": message,
                "detail": detail or {},
                "ts": time.time(),
            }
        )

    async def emit_job_run(self, run: dict[str, Any]) -> None:
        await self.send_ws({"type": "job_run", **run})

    # ---------- Background Loops ----------

    async def _log_flush_loop(self) -> None:
        while True:
            await asyncio.sleep(0.1)
            if not self._pending_log_batches:
                continue
            batches = self._pending_log_batches
            self._pending_log_batches = {}
            for svc_id, lines in batches.items():
                if svc_id not in self._subscribed_services or not lines:
                    continue
                await self.send_ws(
                    {
                        "type": "log_chunk",
                        "service_id": svc_id,
                        "lines": lines,
                        "is_snapshot": False,
                    }
                )

    async def _health_and_external_loop(self) -> None:
        while True:
            try:
                # 1. Poll external monitors (every 5s to keep CPU overhead near zero on VMs)
                now = time.time()
                if now - self._external_last_poll >= 5.0:
                    self._external_last_poll = now
                    for ext in list(self.external.values()):
                        await ext.poll()

                # 2. Run due health checks
                all_items: list[tuple[str, dict[str, Any], Any]] = []
                for sid, r in list(self.managed.items()):
                    all_items.append((sid, r.config, r))
                for sid, e in list(self.external.items()):
                    all_items.append((sid, e.config, e))

                for sid, scfg, target in all_items:
                    hc = scfg.get("health_check") or {}
                    if hc.get("type", "none") == "none" or not hc.get("target"):
                        continue
                    # Skip health probe for explicitly stopped managed processes
                    if isinstance(target, ManagedServiceRunner) and not target.is_running:
                        target.health = {"state": "none", "latency_ms": None, "message": "", "checked_at": None}
                        self._health_prev_state.pop(sid, None)
                        continue

                    interval = max(2, int(hc.get("interval_sec", 10)))
                    last = self._health_last_run.get(sid, 0.0)
                    if now - last < interval:
                        continue
                    self._health_last_run[sid] = now

                    res = await run_health_check(hc)
                    target.health = res
                    new_state = res["state"]
                    prev_state = self._health_prev_state.get(sid)
                    self._health_prev_state[sid] = new_state

                    if prev_state and prev_state != new_state:
                        if new_state == "unhealthy":
                            await self.emit_event(
                                service_id=sid,
                                service_name=scfg["name"],
                                event_type="health.failed",
                                level="warning",
                                message=f"{scfg['name']} 健康检查异常：{res['message']}",
                                detail=res,
                            )
                        elif new_state == "healthy":
                            await self.emit_event(
                                service_id=sid,
                                service_name=scfg["name"],
                                event_type="health.recovered",
                                level="success",
                                message=f"{scfg['name']} 健康检查恢复正常 ({res.get('latency_ms')}ms)",
                                detail=res,
                            )
            except Exception as exc:
                logger.debug("Health/external loop error: %s", exc)
            await asyncio.sleep(2.0)

    # ---------- Control & Config Sync ----------

    async def handle_action(self, service_id: str, action: str) -> tuple[bool, str]:
        if service_id in self.managed:
            runner = self.managed[service_id]
            if action in ("start", "run_once"):
                return await runner.start(trigger="manual")
            if action == "stop":
                return await runner.stop(reason="manual")
            if action == "restart":
                return await runner.restart()
            return False, f"未知操作: {action}"

        if service_id in self.external:
            return await self.external[service_id].execute_action(action)

        return False, f"未找到服务 {service_id}"

    async def subscribe_logs(self, service_id: str, tail: int = 300) -> None:
        self._subscribed_services.add(service_id)
        buf = self.buffers.get(service_id)
        lines = buf.tail(tail) if buf else []
        await self.send_ws(
            {
                "type": "log_chunk",
                "service_id": service_id,
                "lines": lines,
                "is_snapshot": True,
            }
        )

    def unsubscribe_logs(self, service_id: str) -> None:
        self._subscribed_services.discard(service_id)
        self._pending_log_batches.pop(service_id, None)

    def get_logs(self, service_id: str, tail: int = 300) -> list[dict[str, Any]]:
        buf = self.buffers.get(service_id)
        return buf.tail(tail) if buf else []

    async def upsert_service(self, raw_cfg: dict[str, Any], start_now: bool = False) -> tuple[bool, str]:
        svc_cfg = normalize_service_dict(raw_cfg)
        svc_id = svc_cfg["id"]
        if not svc_id:
            return False, "服务 ID 不能为空"

        # Update config list & persist to agent.yaml
        updated = False
        for idx, existing in enumerate(self.cfg.services):
            if existing["id"] == svc_id:
                self.cfg.services[idx] = svc_cfg
                updated = True
                break
        if not updated:
            self.cfg.services.append(svc_cfg)

        try:
            self.cfg.save()
        except Exception as exc:
            return False, f"写入本地配置文件失败: {exc}"

        # Hot-apply runtime controller without disrupting running services unless start_now=True
        old_managed = self.managed.get(svc_id)
        old_external = self.external.get(svc_id)
        msg = "配置已保存（保持停止状态，不打扰现有服务）"

        if svc_cfg["kind"] == "external":
            if old_managed:
                await old_managed.shutdown()
                self.managed.pop(svc_id, None)
            if old_external:
                old_external.update_config(svc_cfg)
            else:
                buf = self.buffers.get(svc_id) or ServiceLogBuffer(svc_id, self.log_dir, on_line=self._on_log_line)
                self.buffers[svc_id] = buf
                self.external[svc_id] = ExternalServiceMonitor(svc_cfg, buf, self.metrics, self.emit_event)
                self.external[svc_id].start()
            await self.external[svc_id].poll()
            msg = "外部旁路监控配置已保存并开始观测"
        else:
            if old_external:
                await old_external.shutdown()
                self.external.pop(svc_id, None)
            if old_managed:
                was_running = old_managed.is_running
                cmd_changed = (
                    old_managed.config.get("command") != svc_cfg.get("command")
                    or old_managed.config.get("cwd") != svc_cfg.get("cwd")
                    or old_managed.config.get("env") != svc_cfg.get("env")
                )
                old_managed.update_config(svc_cfg)
                if start_now and svc_cfg["kind"] != "job_script":
                    if was_running:
                        await old_managed.restart()
                        msg = "配置已保存并已重启服务"
                    else:
                        await old_managed.start(trigger="config_saved")
                        msg = "配置已保存并已启动服务"
                elif was_running and cmd_changed:
                    msg = "配置已保存（当前运行中服务未中断，下次手动重启生效）"
                else:
                    msg = "配置已保存并热同步"
            else:
                self._register_service(svc_cfg)
                self.managed[svc_id].start_scheduler_if_needed()
                if start_now and svc_cfg["kind"] in ("web_service", "daemon_script"):
                    await self.managed[svc_id].start(trigger="config_added")
                    msg = "服务已录入并立即启动"

        self._health_last_run.pop(svc_id, None)
        return True, msg

    async def delete_service(self, service_id: str) -> tuple[bool, str]:
        if service_id in self.managed:
            await self.managed[service_id].shutdown()
            self.managed.pop(service_id, None)
        if service_id in self.external:
            await self.external[service_id].shutdown()
            self.external.pop(service_id, None)
        buf = self.buffers.pop(service_id, None)
        if buf:
            buf.close()

        self._subscribed_services.discard(service_id)
        self.cfg.services = [s for s in self.cfg.services if s["id"] != service_id]
        try:
            self.cfg.save()
        except Exception as exc:
            return False, f"保存配置失败: {exc}"
        return True, "服务已删除"

    # ---------- Snapshots ----------

    def collect_host_metrics(self) -> dict[str, Any]:
        return self.metrics.collect_host()

    def collect_services_state(self) -> list[dict[str, Any]]:
        self.metrics.refresh_connections()
        states: list[dict[str, Any]] = []
        for scfg in self.cfg.services:
            sid = scfg["id"]
            if sid in self.managed:
                states.append(self.managed[sid].snapshot())
            elif sid in self.external:
                states.append(self.external[sid].snapshot())
        return states
