from __future__ import annotations

import argparse
import asyncio
import json
import logging
import platform
import signal
import socket
import time
from typing import Any
from urllib.parse import urlencode, urlparse, urlunparse, parse_qsl

import websockets

from agent.config import AGENT_VERSION, AgentConfig, load_agent_config
from agent.service_manager import ServiceManager

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("pulsedeck.agent")


def _append_token_query(ws_url: str, token: str) -> str:
    if not token:
        return ws_url
    parsed = urlparse(ws_url)
    qs = dict(parse_qsl(parsed.query))
    qs["token"] = token
    return urlunparse(parsed._replace(query=urlencode(qs)))


class PulseDeckAgent:
    def __init__(self, config: AgentConfig) -> None:
        self.cfg = config
        self._ws: Any = None
        self._ws_lock = asyncio.Lock()
        self._stop_event = asyncio.Event()
        self.manager = ServiceManager(config, send_ws=self.send_ws)

    async def send_ws(self, payload: dict[str, Any]) -> None:
        ws = self._ws
        if ws is None:
            return
        try:
            async with self._ws_lock:
                if self._ws is ws:
                    await ws.send(json.dumps(payload, ensure_ascii=False))
        except Exception:
            pass

    async def run(self) -> None:
        await self.manager.start_all_autostart()
        backoff = 1.0
        target_url = _append_token_query(self.cfg.server_url, self.cfg.token)

        try:
            while not self._stop_event.is_set():
                try:
                    logger.info("Connecting to Center Server %s as node '%s'...", self.cfg.server_url, self.cfg.node_id)
                    connect_kwargs: dict[str, Any] = {
                        "ping_interval": 15,
                        "ping_timeout": 15,
                        "max_size": 8 * 1024 * 1024,
                    }
                    # Bypass OS proxy (e.g. v2rayN/Clash) for LAN WebSocket connections when supported
                    try:
                        import inspect
                        if "proxy" in inspect.signature(websockets.connect).parameters:
                            connect_kwargs["proxy"] = None
                    except Exception:
                        pass

                    async with websockets.connect(target_url, **connect_kwargs) as ws:
                        self._ws = ws
                        backoff = 1.0
                        await self._send_hello()
                        logger.info("Connected to Center Server (node=%s, ip=%s)", self.cfg.node_id, self.cfg.ip)

                        hb_task = asyncio.create_task(self._heartbeat_loop())
                        try:
                            async for raw in ws:
                                if self._stop_event.is_set():
                                    break
                                msg = json.loads(raw)
                                asyncio.create_task(self._handle_server_message(msg))
                        finally:
                            hb_task.cancel()
                            try:
                                await hb_task
                            except asyncio.CancelledError:
                                pass
                            self._ws = None
                except asyncio.CancelledError:
                    break
                except Exception as exc:
                    self._ws = None
                    logger.warning("Server connection lost: %s — retrying in %.1fs", exc, backoff)
                    try:
                        await asyncio.wait_for(self._stop_event.wait(), timeout=backoff)
                    except asyncio.TimeoutError:
                        pass
                    backoff = min(15.0, backoff * 1.6)
        finally:
            await self.manager.shutdown()

    def stop(self) -> None:
        self._stop_event.set()

    async def _send_hello(self) -> None:
        await self.send_ws(
            {
                "type": "hello",
                "node_id": self.cfg.node_id,
                "name": self.cfg.name,
                "os": f"{platform.system()} {platform.release()}",
                "arch": platform.machine(),
                "hostname": socket.gethostname(),
                "ip": self.cfg.ip,
                "tags": self.cfg.tags,
                "agent_version": AGENT_VERSION,
                "host": self.manager.collect_host_metrics(),
                "services_config": self.cfg.services,
                "services": self.manager.collect_services_state(),
            }
        )

    async def _heartbeat_loop(self) -> None:
        interval = max(1.0, self.cfg.heartbeat_interval_sec)
        while not self._stop_event.is_set():
            try:
                host, services = await asyncio.to_thread(
                    lambda: (self.manager.collect_host_metrics(), self.manager.collect_services_state())
                )
                await self.send_ws(
                    {
                        "type": "heartbeat",
                        "ts": time.time(),
                        "host": host,
                        "services": services,
                    }
                )
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Heartbeat collection error (will retry): %s", exc)
            await asyncio.sleep(interval)

    async def _push_immediate_state(self, include_config: bool = False) -> None:
        payload: dict[str, Any] = {
            "type": "heartbeat",
            "ts": time.time(),
            "host": self.manager.collect_host_metrics(),
            "services": self.manager.collect_services_state(),
        }
        if include_config:
            payload["services_config"] = self.cfg.services
        await self.send_ws(payload)

    async def _handle_server_message(self, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type")
        req_id = msg.get("req_id")

        try:
            if msg_type == "action":
                svc_id = str(msg.get("service_id") or "")
                action = str(msg.get("action") or "")
                ok, text = await self.manager.handle_action(svc_id, action)
                await self._push_immediate_state()
                if req_id:
                    await self.send_ws({"type": "command_result", "req_id": req_id, "ok": ok, "message": text})

            elif msg_type == "subscribe_logs":
                svc_id = str(msg.get("service_id") or "")
                tail = int(msg.get("tail", 300))
                await self.manager.subscribe_logs(svc_id, tail=tail)

            elif msg_type == "unsubscribe_logs":
                svc_id = str(msg.get("service_id") or "")
                self.manager.unsubscribe_logs(svc_id)

            elif msg_type == "get_logs":
                svc_id = str(msg.get("service_id") or "")
                tail = int(msg.get("tail", 300))
                lines = self.manager.get_logs(svc_id, tail=tail)
                if req_id:
                    await self.send_ws(
                        {"type": "command_result", "req_id": req_id, "ok": True, "data": {"lines": lines}}
                    )

            elif msg_type == "upsert_service":
                svc_raw = dict(msg.get("service") or {})
                start_now = bool(msg.get("start_now", False))
                ok, text = await self.manager.upsert_service(svc_raw, start_now=start_now)
                await self._push_immediate_state(include_config=True)
                if req_id:
                    await self.send_ws({"type": "command_result", "req_id": req_id, "ok": ok, "message": text})

            elif msg_type == "delete_service":
                svc_id = str(msg.get("service_id") or "")
                ok, text = await self.manager.delete_service(svc_id)
                await self._push_immediate_state(include_config=True)
                if req_id:
                    await self.send_ws({"type": "command_result", "req_id": req_id, "ok": ok, "message": text})
        except Exception as exc:
            logger.exception("Error handling server message %s", msg_type)
            if req_id:
                await self.send_ws({"type": "command_result", "req_id": req_id, "ok": False, "message": str(exc)})


def _ensure_stdio_for_pythonw(log_name: str) -> None:
    """When launched via pythonw.exe (no console), sys.stdout/stderr are None; redirect to a log file."""
    import sys
    from pathlib import Path

    if sys.stdout is None or sys.stderr is None:
        log_dir = Path(__file__).resolve().parent.parent / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        fh = (log_dir / log_name).open("a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = fh
        if sys.stderr is None:
            sys.stderr = fh


def main() -> None:
    _ensure_stdio_for_pythonw("agent-runtime.log")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        force=True,
    )

    parser = argparse.ArgumentParser(description="PulseDeck Cross-Platform Agent")
    parser.add_argument("--config", required=True, help="Path to agent yaml config")
    args = parser.parse_args()

    cfg = load_agent_config(args.config)
    agent = PulseDeckAgent(cfg)

    async def _runner() -> None:
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(sig, agent.stop)
            except NotImplementedError:
                pass
        await agent.run()

    try:
        asyncio.run(_runner())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
