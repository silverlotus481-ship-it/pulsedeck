from __future__ import annotations

import asyncio
import logging
import os
import re
import signal
import subprocess
import sys
import time
import uuid
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Awaitable, Callable

import psutil

from agent.log_buffer import ServiceLogBuffer, decode_console_bytes
from agent.metrics import MetricsCollector, extract_port_from_health_check
from agent.win_job import WindowsJobGuard

logger = logging.getLogger("pulsedeck.runner")
IS_WINDOWS = sys.platform == "win32"


_DAY_NAME_MAP = {
    "1": 1, "mon": 1, "monday": 1, "周一": 1,
    "2": 2, "tue": 2, "tuesday": 2, "周二": 2,
    "3": 3, "wed": 3, "wednesday": 3, "周三": 3,
    "4": 4, "thu": 4, "thursday": 4, "周四": 4,
    "5": 5, "fri": 5, "friday": 5, "周五": 5,
    "6": 6, "sat": 6, "saturday": 6, "周六": 6,
    "7": 7, "0": 7, "sun": 7, "sunday": 7, "周日": 7, "周天": 7,
}


def parse_schedule(expr: str) -> dict[str, Any] | None:
    """Parse schedule expressions:
    - 'every:30m' / 'every:1h' / 'every:45s' / 'every:1d'
    - 'daily:09:30'
    - 'weekly:1,3,5@09:30' (ISO weekday 1=Mon .. 7=Sun)
    """
    raw = (expr or "").strip()
    if not raw:
        return None

    m = re.fullmatch(r"every\s*:\s*(\d+)\s*([smhd])", raw, re.IGNORECASE)
    if m:
        val = int(m.group(1))
        unit = m.group(2).lower()
        mult = {"s": 1, "m": 60, "h": 3600, "d": 86400}[unit]
        return {"mode": "interval", "seconds": float(max(5, val * mult)), "raw": raw}

    m = re.fullmatch(r"daily\s*:\s*(\d{1,2})\s*:\s*(\d{2})", raw, re.IGNORECASE)
    if m:
        hour, minute = int(m.group(1)), int(m.group(2))
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return {"mode": "daily", "hour": hour, "minute": minute, "raw": raw}
        return None

    m = re.fullmatch(r"weekly\s*:\s*([^@]+)@\s*(\d{1,2})\s*:\s*(\d{2})", raw, re.IGNORECASE)
    if m:
        days_part, hour, minute = m.group(1), int(m.group(2)), int(m.group(3))
        if not (0 <= hour <= 23 and 0 <= minute <= 59):
            return None
        days: set[int] = set()
        for token in re.split(r"[,\s]+", days_part.strip()):
            if not token:
                continue
            d = _DAY_NAME_MAP.get(token.lower())
            if d is None:
                return None
            days.add(d)
        if not days:
            return None
        return {"mode": "weekly", "days": sorted(days), "hour": hour, "minute": minute, "raw": raw}

    return None


def next_schedule_time(parsed: dict[str, Any], now: datetime | None = None) -> datetime:
    cur = now or datetime.now()
    mode = parsed["mode"]
    if mode == "interval":
        return cur + timedelta(seconds=parsed["seconds"])

    hour, minute = parsed["hour"], parsed["minute"]
    if mode == "daily":
        cand = cur.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if cand <= cur + timedelta(seconds=1):
            cand += timedelta(days=1)
        return cand

    if mode == "weekly":
        day_set = set(parsed["days"])
        for offset in range(0, 8):
            cand = (cur + timedelta(days=offset)).replace(hour=hour, minute=minute, second=0, microsecond=0)
            if cand.isoweekday() in day_set and cand > cur + timedelta(seconds=1):
                return cand
        return cur + timedelta(days=7)

    return cur + timedelta(minutes=1)


async def terminate_process_tree(pid: int, timeout_sec: float = 8.0) -> None:
    """Gracefully terminate a process and all descendants, then force kill survivors."""
    try:
        root = psutil.Process(pid)
    except psutil.NoSuchProcess:
        return

    try:
        children = root.children(recursive=True)
    except psutil.Error:
        children = []
    targets = list(reversed(children)) + [root]

    if not IS_WINDOWS:
        try:
            os.killpg(os.getpgid(pid), signal.SIGTERM)
        except Exception:
            for p in targets:
                try:
                    p.terminate()
                except psutil.Error:
                    pass
    else:
        for p in targets:
            try:
                p.terminate()
            except psutil.Error:
                pass

    def _wait_all(procs: list[psutil.Process], timeout: float) -> list[psutil.Process]:
        _gone, alive = psutil.wait_procs(procs, timeout=timeout)
        return alive

    alive = await asyncio.to_thread(_wait_all, targets, max(0.5, timeout_sec))
    if alive:
        if IS_WINDOWS:
            # Ironclad fallback on Windows to clear orphaned cmd/node/python subtrees
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            try:
                await asyncio.to_thread(
                    subprocess.run,
                    ["taskkill", "/F", "/T", "/PID", str(pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=flags,
                    timeout=5,
                )
            except Exception:
                pass
        else:
            try:
                os.killpg(os.getpgid(pid), signal.SIGKILL)
            except Exception:
                pass
        for p in alive:
            try:
                if p.is_running():
                    p.kill()
            except psutil.Error:
                pass


def _apply_venv_env(env: dict[str, str], cwd: str | None) -> str | None:
    """Activate the service's own Python venv / Conda env in PATH without leaking PulseDeck's venv into external apps.

    Priority:
      1. Explicit VIRTUAL_ENV in service env (supports both venv and Conda env dirs).
      2. Auto-detect <cwd>/.venv or <cwd>/venv when cwd is provided.
      3. When cwd is empty (running inside PulseDeck repo) and Agent itself runs in a venv, use Agent's venv.
    """
    venv_root: Path | None = None
    explicit = (env.get("VIRTUAL_ENV") or "").strip()
    if explicit and os.path.isdir(explicit):
        venv_root = Path(explicit)
    elif cwd:
        for candidate in (".venv", "venv"):
            p = Path(cwd) / candidate
            if (p / ("Scripts" if IS_WINDOWS else "bin")).is_dir():
                venv_root = p
                break
    elif sys.prefix != sys.base_prefix:
        venv_root = Path(sys.prefix)

    if not venv_root:
        return None

    extra_dirs: list[str] = []
    bin_dir = venv_root / ("Scripts" if IS_WINDOWS else "bin")
    if bin_dir.is_dir():
        extra_dirs.append(str(bin_dir))
    if IS_WINDOWS and (venv_root / "python.exe").is_file():
        # Conda env roots put python.exe directly in the env root
        extra_dirs.append(str(venv_root))

    if not extra_dirs:
        return None

    env["VIRTUAL_ENV"] = str(venv_root)
    path_key = next((k for k in env if k.lower() == "path"), "PATH")
    cur_path = env.get(path_key, "")
    env[path_key] = os.pathsep.join(extra_dirs + ([cur_path] if cur_path else []))
    return str(venv_root)


class ManagedServiceRunner:
    """Supervises web_service, daemon_script, and job_script workloads."""

    def __init__(
        self,
        config: dict[str, Any],
        log_buffer: ServiceLogBuffer,
        metrics: MetricsCollector,
        emit_event: Callable[..., Awaitable[None]],
        emit_job_run: Callable[[dict[str, Any]], Awaitable[None]],
    ) -> None:
        self.config = config
        self.log_buffer = log_buffer
        self.metrics = metrics
        self.emit_event = emit_event
        self.emit_job_run = emit_job_run

        self.proc: asyncio.subprocess.Process | None = None
        self._win_job: WindowsJobGuard | None = None
        self.status: str = "stopped"
        self.started_at: float | None = None
        self.last_exit_code: int | None = None
        self.last_error: str = ""
        self.restart_count: int = 0
        self.health: dict[str, Any] = {"state": "none", "latency_ms": None, "message": "", "checked_at": None}

        self._stop_requested: bool = False
        self._crash_times: deque[float] = deque(maxlen=20)
        self._watch_task: asyncio.Task[None] | None = None
        self._restart_task: asyncio.Task[None] | None = None
        self._schedule_task: asyncio.Task[None] | None = None
        self._io_tasks: list[asyncio.Task[None]] = []
        self._op_lock = asyncio.Lock()

        self._active_run_id: str | None = None
        self._active_run_trigger: str = "manual"
        self._active_run_lines: deque[str] = deque(maxlen=80)

    @property
    def service_id(self) -> str:
        return self.config["id"]

    @property
    def service_name(self) -> str:
        return self.config["name"]

    @property
    def kind(self) -> str:
        return self.config["kind"]

    @property
    def is_running(self) -> bool:
        return self.proc is not None and self.proc.returncode is None

    def start_scheduler_if_needed(self) -> None:
        if self._schedule_task and not self._schedule_task.done():
            self._schedule_task.cancel()
        if self.kind != "job_script":
            return
        parsed = parse_schedule(self.config.get("schedule_cron", ""))
        if parsed:
            self._schedule_task = asyncio.create_task(self._schedule_loop(parsed))

    async def _schedule_loop(self, parsed: dict[str, Any]) -> None:
        while True:
            target_dt = next_schedule_time(parsed)
            self.log_buffer.append(
                f"[PulseDeck] 定时调度已就绪 ({parsed['raw']})，下次执行: {target_dt.strftime('%Y-%m-%d %H:%M:%S')}",
                stream="system",
            )
            # Sleep in short chunks so wall-clock shifts or PC sleep/wake never cause drift
            while True:
                remaining = (target_dt - datetime.now()).total_seconds()
                if remaining <= 0:
                    break
                await asyncio.sleep(min(remaining, 30.0))

            if not self.is_running:
                try:
                    await self.start(trigger="schedule")
                except Exception as exc:
                    logger.warning("Scheduled run failed for %s: %s", self.service_id, exc)
            # Guard against double-firing in the same second
            await asyncio.sleep(2.0)

    def update_config(self, new_config: dict[str, Any]) -> None:
        self.config = new_config
        self.start_scheduler_if_needed()

    async def start(self, trigger: str = "manual") -> tuple[bool, str]:
        async with self._op_lock:
            if self.is_running:
                return False, "服务已在运行中"
            current_task = asyncio.current_task()
            if self._restart_task and self._restart_task is not current_task and not self._restart_task.done():
                self._restart_task.cancel()

            cmd = (self.config.get("command") or "").strip()
            if not cmd:
                return False, "未配置启动命令 command"

            cwd = (self.config.get("cwd") or "").strip() or None
            if cwd and not os.path.isdir(cwd):
                self.last_error = f"工作目录不存在: {cwd}"
                return False, self.last_error

            env = os.environ.copy()
            env.setdefault("PYTHONUNBUFFERED", "1")
            env.setdefault("PYTHONIOENCODING", "utf-8")
            env.update(self.config.get("env") or {})
            activated_venv = _apply_venv_env(env, cwd)

            self._stop_requested = False
            self.last_error = ""
            self.status = "starting"
            hc_type = (self.config.get("health_check") or {}).get("type", "none")
            self.health = {
                "state": "unknown" if hc_type != "none" else "none",
                "latency_ms": None,
                "message": "等待首次探活" if hc_type != "none" else "",
                "checked_at": None,
            }

            try:
                if self._win_job:
                    self._win_job.close()
                    self._win_job = None
                if IS_WINDOWS:
                    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP | getattr(subprocess, "CREATE_NO_WINDOW", 0)
                    self.proc = await asyncio.create_subprocess_shell(
                        cmd,
                        cwd=cwd,
                        env=env,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        creationflags=creationflags,
                    )
                    job = WindowsJobGuard()
                    job.assign_pid(self.proc.pid)
                    self._win_job = job
                else:
                    self.proc = await asyncio.create_subprocess_shell(
                        cmd,
                        cwd=cwd,
                        env=env,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        start_new_session=True,
                    )
            except Exception as exc:
                self.status = "crashed"
                self.last_error = str(exc)
                self.log_buffer.append(f"[PulseDeck] 启动失败: {exc}", stream="system")
                return False, f"启动失败: {exc}"

            self.started_at = time.time()
            self.status = "running"
            if activated_venv:
                self.log_buffer.append(f"[PulseDeck] 已激活虚拟环境: {activated_venv}", stream="system")
            self.log_buffer.append(
                f"[PulseDeck] 启动进程 PID={self.proc.pid} | CMD={cmd}",
                stream="system",
            )

            if self.kind == "job_script":
                self._active_run_id = f"job-{uuid.uuid4().hex[:10]}"
                self._active_run_trigger = trigger
                self._active_run_lines.clear()
                await self.emit_job_run(
                    {
                        "run_id": self._active_run_id,
                        "service_id": self.service_id,
                        "app_name": self.service_name,
                        "kind": "job_script",
                        "trigger": trigger,
                        "status": "running",
                        "started_at": self.started_at,
                        "summary": "任务正在执行...",
                    }
                )
            else:
                await self.emit_event(
                    service_id=self.service_id,
                    service_name=self.service_name,
                    event_type="service.started",
                    level="success",
                    message=f"{self.service_name} 已启动 (PID {self.proc.pid})",
                    detail={"pid": self.proc.pid, "trigger": trigger},
                )

            self._io_tasks = [
                asyncio.create_task(self._pump_stream(self.proc.stdout, "stdout")),
                asyncio.create_task(self._pump_stream(self.proc.stderr, "stderr")),
            ]
            self._watch_task = asyncio.create_task(self._watch_process(self.proc))
            return True, f"已启动 (PID {self.proc.pid})"

    async def stop(self, reason: str = "manual") -> tuple[bool, str]:
        async with self._op_lock:
            self._stop_requested = True
            current_task = asyncio.current_task()
            if self._restart_task and self._restart_task is not current_task and not self._restart_task.done():
                self._restart_task.cancel()
            proc = self.proc
            if not proc or proc.returncode is not None:
                self.status = "stopped"
                self.started_at = None
                return True, "服务已处于停止状态"

            pid = proc.pid
            self.log_buffer.append(f"[PulseDeck] 正在停止进程树 PID={pid} ({reason})...", stream="system")
            await terminate_process_tree(pid, timeout_sec=float(self.config.get("stop_timeout_sec", 8)))
            if self._win_job:
                self._win_job.terminate_and_close()
                self._win_job = None
            try:
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                pass

            self.status = "stopped"
            self.started_at = None
            self.health = {"state": "none", "latency_ms": None, "message": "", "checked_at": None}
            await self.emit_event(
                service_id=self.service_id,
                service_name=self.service_name,
                event_type="service.stopped",
                level="info",
                message=f"{self.service_name} 已停止",
                detail={"pid": pid, "reason": reason},
            )
            return True, "已停止"

    async def restart(self) -> tuple[bool, str]:
        await self.stop(reason="restart")
        await asyncio.sleep(0.4)
        self._crash_times.clear()
        return await self.start(trigger="restart")

    async def shutdown(self) -> None:
        if self._schedule_task and not self._schedule_task.done():
            self._schedule_task.cancel()
        if self._restart_task and not self._restart_task.done():
            self._restart_task.cancel()
        if self.is_running:
            await self.stop(reason="agent_shutdown")
        if self._watch_task and not self._watch_task.done():
            self._watch_task.cancel()
        for t in self._io_tasks:
            if not t.done():
                t.cancel()

    async def _pump_stream(self, stream: asyncio.StreamReader | None, stream_name: str) -> None:
        if stream is None:
            return
        while True:
            raw = await stream.readline()
            if not raw:
                break
            text = decode_console_bytes(raw)
            entry = self.log_buffer.append(text, stream=stream_name)
            if self.kind == "job_script":
                self._active_run_lines.append(entry["text"])

    async def _watch_process(self, proc: asyncio.subprocess.Process) -> None:
        code = await proc.wait()
        # Let stdout/stderr readers flush remaining buffered bytes
        if self._io_tasks:
            await asyncio.gather(*self._io_tasks, return_exceptions=True)

        if self.proc is not proc:
            return

        finished_at = time.time()
        started = self.started_at or finished_at
        duration_ms = int(max(0.0, (finished_at - started) * 1000))
        self.last_exit_code = code
        self.started_at = None
        self.log_buffer.append(f"[PulseDeck] 进程已退出，exit_code={code}", stream="system")

        if self.kind == "job_script":
            ok = code == 0 and not self._stop_requested
            self.status = "completed" if ok else ("stopped" if self._stop_requested else "failed")
            summary = "脚本执行完成" if ok else (f"脚本被手动终止 (code={code})" if self._stop_requested else f"脚本异常退出 (exit_code={code})")
            if self._active_run_id:
                await self.emit_job_run(
                    {
                        "run_id": self._active_run_id,
                        "service_id": self.service_id,
                        "app_name": self.service_name,
                        "kind": "job_script",
                        "trigger": self._active_run_trigger,
                        "status": "success" if ok else "failed",
                        "started_at": started,
                        "finished_at": finished_at,
                        "duration_ms": duration_ms,
                        "exit_code": code,
                        "summary": summary,
                        "log_tail": "\n".join(self._active_run_lines),
                    }
                )
            await self.emit_event(
                service_id=self.service_id,
                service_name=self.service_name,
                event_type="job.succeeded" if ok else "job.failed",
                level="success" if ok else "error",
                message=f"{self.service_name} {summary} (耗时 {duration_ms / 1000:.1f}s)",
                detail={"exit_code": code, "duration_ms": duration_ms, "run_id": self._active_run_id},
            )
            return

        if self._stop_requested:
            self.status = "stopped"
            return

        # Unexpected exit for web_service / daemon_script
        self.status = "crashed"
        self.last_error = f"异常退出 (exit_code={code})"
        self.health = {"state": "unhealthy", "latency_ms": None, "message": self.last_error, "checked_at": finished_at}

        await self.emit_event(
            service_id=self.service_id,
            service_name=self.service_name,
            event_type="service.crashed",
            level="error",
            message=f"{self.service_name} 意外退出 (exit_code={code})",
            detail={"exit_code": code},
        )

        if self.config.get("auto_restart", True):
            self._schedule_auto_restart()

    def _schedule_auto_restart(self) -> None:
        now = time.time()
        # Keep crashes within last 5 minutes
        while self._crash_times and now - self._crash_times[0] > 300:
            self._crash_times.popleft()
        self._crash_times.append(now)

        max_restarts = int(self.config.get("max_restarts", 5))
        if len(self._crash_times) > max_restarts:
            self.last_error = f"5分钟内连续崩溃超过 {max_restarts} 次，已停止自动拉起"
            self.log_buffer.append(f"[PulseDeck] {self.last_error}", stream="system")
            asyncio.create_task(
                self.emit_event(
                    service_id=self.service_id,
                    service_name=self.service_name,
                    event_type="service.crash_loop",
                    level="error",
                    message=f"{self.service_name} 触发崩溃保护：{self.last_error}",
                )
            )
            return

        base_delay = max(1, int(self.config.get("restart_delay_sec", 3)))
        delay = min(30, base_delay * (2 ** (len(self._crash_times) - 1)))
        self.log_buffer.append(
            f"[PulseDeck] 将在 {delay}s 后自动重启 (第 {len(self._crash_times)}/{max_restarts} 次)...",
            stream="system",
        )
        self._restart_task = asyncio.create_task(self._delayed_restart(delay))

    async def _delayed_restart(self, delay: int) -> None:
        await asyncio.sleep(delay)
        if self._stop_requested or self.is_running:
            return
        self.restart_count += 1
        ok, msg = await self.start(trigger="auto_restart")
        if ok:
            await self.emit_event(
                service_id=self.service_id,
                service_name=self.service_name,
                event_type="service.restarted",
                level="warning",
                message=f"{self.service_name} 崩溃后已自动拉起（累计重启 {self.restart_count} 次）",
                detail={"restart_count": self.restart_count},
            )
        else:
            self.last_error = msg

    def snapshot(self) -> dict[str, Any]:
        pid = self.proc.pid if self.is_running and self.proc else None
        cpu, mem = self.metrics.collect_process_tree(pid) if pid else (0.0, 0.0)
        uptime = max(0.0, time.time() - self.started_at) if (self.is_running and self.started_at) else 0.0
        conn_info = (
            self.metrics.collect_connections(
                root_pid=pid,
                fallback_port=extract_port_from_health_check(self.config.get("health_check")),
            )
            if pid
            else {"listen_ports": [], "conn_count": 0, "conn_peers": []}
        )

        effective_status = self.status
        if self.is_running and self.health.get("state") == "unhealthy":
            effective_status = "unhealthy"

        return {
            "id": self.service_id,
            "name": self.service_name,
            "kind": self.kind,
            "group": self.config.get("group", "默认分组"),
            "description": self.config.get("description", ""),
            "status": effective_status,
            "pid": pid,
            "uptime_sec": round(uptime, 0),
            "cpu_percent": cpu,
            "memory_mb": mem,
            "restart_count": self.restart_count,
            "last_exit_code": self.last_exit_code,
            "started_at": self.started_at,
            "last_error": self.last_error,
            "listen_ports": conn_info["listen_ports"],
            "conn_count": conn_info["conn_count"],
            "conn_peers": conn_info["conn_peers"],
            "health": self.health,
            "config": self.config,
        }
