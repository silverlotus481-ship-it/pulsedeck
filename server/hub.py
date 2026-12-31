from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket

from server.database import Database
from server.event_bus import EventBus

logger = logging.getLogger("pulsedeck.hub")


@dataclass
class AgentSession:
    node_id: str
    name: str
    os: str
    arch: str
    hostname: str
    ip: str
    tags: list[str]
    agent_version: str
    websocket: WebSocket
    connected_at: float = field(default_factory=time.time)
    last_seen: float = field(default_factory=time.time)
    host_metrics: dict[str, Any] = field(default_factory=dict)
    services_config: list[dict[str, Any]] = field(default_factory=list)
    services_state: list[dict[str, Any]] = field(default_factory=list)
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def send_json(self, payload: dict[str, Any]) -> None:
        async with self.send_lock:
            await self.websocket.send_text(json.dumps(payload, ensure_ascii=False))


class MonitorHub:
    def __init__(self, db: Database, heartbeat_timeout_sec: int = 20) -> None:
        self.db = db
        self.heartbeat_timeout_sec = heartbeat_timeout_sec
        self.agents: dict[str, AgentSession] = {}
        self.ui_clients: set[WebSocket] = set()
        self._ui_locks: dict[WebSocket, asyncio.Lock] = {}
        # (node_id, service_id) -> set of subscribed UI websockets
        self._log_subs: dict[tuple[str, str], set[WebSocket]] = {}
        # Recent log cache per (node_id, service_id) for instant download / fallback
        self._log_cache: dict[tuple[str, str], deque[dict[str, Any]]] = {}
        # Pending RPC calls to agents: req_id -> Future
        self._pending_cmds: dict[str, asyncio.Future[dict[str, Any]]] = {}
        self.event_bus = EventBus(db=db, on_broadcast=self.broadcast_ui)

    # ---------- UI Connections ----------

    async def connect_ui(self, ws: WebSocket) -> None:
        await ws.accept()
        self.ui_clients.add(ws)
        self._ui_locks[ws] = asyncio.Lock()
        await self._send_ui(ws, {"type": "snapshot", **self.build_snapshot()})

    def disconnect_ui(self, ws: WebSocket) -> None:
        self.ui_clients.discard(ws)
        self._ui_locks.pop(ws, None)
        empty_keys: list[tuple[str, str]] = []
        for key, subs in self._log_subs.items():
            subs.discard(ws)
            if not subs:
                empty_keys.append(key)
        for key in empty_keys:
            self._log_subs.pop(key, None)
            node_id, service_id = key
            agent = self.agents.get(node_id)
            if agent:
                asyncio.create_task(self._safe_send_agent(agent, {"type": "unsubscribe_logs", "service_id": service_id}))

    async def handle_ui_message(self, ws: WebSocket, raw: dict[str, Any]) -> None:
        msg_type = raw.get("type")
        if msg_type == "subscribe_logs":
            node_id = str(raw.get("node_id", ""))
            service_id = str(raw.get("service_id", ""))
            tail = int(raw.get("tail", 300))
            if not node_id or not service_id:
                return
            key = (node_id, service_id)
            subs = self._log_subs.setdefault(key, set())
            subs.add(ws)
            agent = self.agents.get(node_id)
            if agent:
                await self._safe_send_agent(agent, {"type": "subscribe_logs", "service_id": service_id, "tail": tail})
            else:
                cached = list(self._log_cache.get(key, []))[-tail:]
                await self._send_ui(
                    ws,
                    {
                        "type": "log_chunk",
                        "node_id": node_id,
                        "service_id": service_id,
                        "lines": cached,
                        "is_snapshot": True,
                    },
                )
        elif msg_type == "unsubscribe_logs":
            node_id = str(raw.get("node_id", ""))
            service_id = str(raw.get("service_id", ""))
            key = (node_id, service_id)
            subs = self._log_subs.get(key)
            if subs:
                subs.discard(ws)
                if not subs:
                    self._log_subs.pop(key, None)
                    agent = self.agents.get(node_id)
                    if agent:
                        await self._safe_send_agent(agent, {"type": "unsubscribe_logs", "service_id": service_id})
        elif msg_type == "ping":
            await self._send_ui(ws, {"type": "pong", "ts": time.time()})

    async def _send_ui(self, ws: WebSocket, payload: dict[str, Any]) -> None:
        lock = self._ui_locks.get(ws)
        if not lock:
            return
        try:
            async with lock:
                await ws.send_text(json.dumps(payload, ensure_ascii=False))
        except Exception:
            self.disconnect_ui(ws)

    async def broadcast_ui(self, payload: dict[str, Any]) -> None:
        if not self.ui_clients:
            return
        await asyncio.gather(*(self._send_ui(ws, payload) for ws in list(self.ui_clients)), return_exceptions=True)

    # ---------- Agent Connections ----------

    async def register_agent(self, ws: WebSocket, hello: dict[str, Any], remote_ip: str) -> AgentSession:
        node_id = str(hello.get("node_id") or "").strip()
        if not node_id:
            raise ValueError("node_id is required in hello")

        old = self.agents.get(node_id)
        if old and old.websocket is not ws:
            try:
                await old.websocket.close(code=4001, reason="Replaced by newer connection")
            except Exception:
                pass

        now = time.time()
        session = AgentSession(
            node_id=node_id,
            name=str(hello.get("name") or node_id),
            os=str(hello.get("os") or ""),
            arch=str(hello.get("arch") or ""),
            hostname=str(hello.get("hostname") or ""),
            ip=str(hello.get("ip") or remote_ip or ""),
            tags=list(hello.get("tags") or []),
            agent_version=str(hello.get("agent_version") or "0.1.0"),
            websocket=ws,
            connected_at=now,
            last_seen=now,
            services_config=list(hello.get("services_config") or []),
            services_state=list(hello.get("services") or []),
            host_metrics=dict(hello.get("host") or {}),
        )
        self.agents[node_id] = session
        self.db.upsert_node_meta(
            node_id=session.node_id,
            name=session.name,
            os_name=session.os,
            arch=session.arch,
            hostname=session.hostname,
            ip=session.ip,
            tags=session.tags,
            agent_version=session.agent_version,
            services_config=session.services_config,
            last_seen=now,
        )
        if session.services_state or session.host_metrics:
            self.db.update_node_snapshot(
                node_id=session.node_id,
                host_metrics=session.host_metrics,
                services_state=session.services_state,
                services_config=session.services_config,
                last_seen=now,
            )

        await self.event_bus.emit(
            node_id=session.node_id,
            node_name=session.name,
            event_type="node.online",
            level="success",
            message=f"节点 {session.name} ({session.ip}) 已上线",
            detail={"os": session.os, "hostname": session.hostname, "agent_version": session.agent_version},
        )
        await self.broadcast_ui({"type": "node_update", "node": self._serialize_live_node(session)})

        # Re-establish active log subscriptions if any browser is watching this node
        for (sub_node, sub_svc), subs in list(self._log_subs.items()):
            if sub_node == node_id and subs:
                await self._safe_send_agent(session, {"type": "subscribe_logs", "service_id": sub_svc, "tail": 200})

        return session

    async def unregister_agent(self, session: AgentSession, reason: str = "连接已断开") -> None:
        current = self.agents.get(session.node_id)
        if current is not session:
            return
        self.agents.pop(session.node_id, None)
        await self.event_bus.emit(
            node_id=session.node_id,
            node_name=session.name,
            event_type="node.offline",
            level="error",
            message=f"节点 {session.name} ({session.ip}) 已离线：{reason}",
        )
        # Push offline representation of this node
        node_dict = self._serialize_offline_node_by_id(session.node_id)
        if node_dict:
            await self.broadcast_ui({"type": "node_update", "node": node_dict})

    async def handle_agent_message(self, session: AgentSession, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type")
        now = time.time()
        session.last_seen = now

        if msg_type == "heartbeat":
            session.host_metrics = dict(msg.get("host") or {})
            session.services_state = list(msg.get("services") or [])
            if "services_config" in msg and msg["services_config"] is not None:
                session.services_config = list(msg["services_config"])
            self.db.update_node_snapshot(
                node_id=session.node_id,
                host_metrics=session.host_metrics,
                services_state=session.services_state,
                services_config=session.services_config if "services_config" in msg else None,
                last_seen=now,
            )
            await self.broadcast_ui({"type": "node_update", "node": self._serialize_live_node(session)})

        elif msg_type == "service_event":
            svc_id = str(msg.get("service_id") or "")
            svc_name = str(msg.get("service_name") or svc_id)
            await self.event_bus.emit(
                node_id=session.node_id,
                node_name=session.name,
                service_id=svc_id,
                service_name=svc_name,
                event_type=str(msg.get("event_type") or "service.event"),
                level=str(msg.get("level") or "info"),
                message=str(msg.get("message") or ""),
                detail=dict(msg.get("detail") or {}),
                ts=float(msg.get("ts") or now),
            )

        elif msg_type == "job_run":
            run = self.db.upsert_job_run(
                {
                    "run_id": str(msg.get("run_id") or uuid.uuid4().hex[:12]),
                    "node_id": session.node_id,
                    "node_name": session.name,
                    "service_id": str(msg.get("service_id") or ""),
                    "app_name": str(msg.get("app_name") or msg.get("service_id") or "script"),
                    "kind": str(msg.get("kind") or "job_script"),
                    "trigger": str(msg.get("trigger") or "manual"),
                    "status": str(msg.get("status") or "running"),
                    "started_at": msg.get("started_at"),
                    "finished_at": msg.get("finished_at"),
                    "duration_ms": msg.get("duration_ms"),
                    "exit_code": msg.get("exit_code"),
                    "summary": str(msg.get("summary") or ""),
                    "log_tail": str(msg.get("log_tail") or ""),
                    "detail": dict(msg.get("detail") or {}),
                }
            )
            await self.broadcast_ui({"type": "job_run_update", "run": run})

        elif msg_type == "log_chunk":
            svc_id = str(msg.get("service_id") or "")
            lines = list(msg.get("lines") or [])
            is_snapshot = bool(msg.get("is_snapshot", False))
            key = (session.node_id, svc_id)
            buf = self._log_cache.setdefault(key, deque(maxlen=1500))
            if is_snapshot:
                buf.clear()
            buf.extend(lines)
            subs = self._log_subs.get(key)
            if subs:
                payload = {
                    "type": "log_chunk",
                    "node_id": session.node_id,
                    "service_id": svc_id,
                    "lines": lines,
                    "is_snapshot": is_snapshot,
                }
                await asyncio.gather(*(self._send_ui(ws, payload) for ws in list(subs)), return_exceptions=True)

        elif msg_type == "command_result":
            req_id = str(msg.get("req_id") or "")
            fut = self._pending_cmds.pop(req_id, None)
            if fut and not fut.done():
                fut.set_result(msg)

    async def send_agent_rpc(self, node_id: str, payload: dict[str, Any], timeout: float = 15.0) -> dict[str, Any]:
        agent = self.agents.get(node_id)
        if not agent:
            raise LookupError(f"节点 {node_id} 当前离线")
        req_id = uuid.uuid4().hex[:12]
        payload = {**payload, "req_id": req_id}
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._pending_cmds[req_id] = fut
        try:
            await agent.send_json(payload)
            return await asyncio.wait_for(fut, timeout=timeout)
        except asyncio.TimeoutError:
            self._pending_cmds.pop(req_id, None)
            raise TimeoutError(f"等待节点 {node_id} 响应超时")
        except Exception:
            self._pending_cmds.pop(req_id, None)
            raise

    async def _safe_send_agent(self, agent: AgentSession, payload: dict[str, Any]) -> None:
        try:
            await agent.send_json(payload)
        except Exception:
            pass

    def get_cached_logs(self, node_id: str, service_id: str, tail: int = 500) -> list[dict[str, Any]]:
        buf = self._log_cache.get((node_id, service_id))
        if not buf:
            return []
        return list(buf)[-tail:]

    # ---------- Watchdog ----------

    async def run_watchdog(self) -> None:
        last_prune = time.time()
        while True:
            await asyncio.sleep(5)
            try:
                now = time.time()
                for session in list(self.agents.values()):
                    if now - session.last_seen > self.heartbeat_timeout_sec:
                        logger.warning("Node %s timed out after %.1fs", session.node_id, now - session.last_seen)
                        try:
                            await session.websocket.close(code=4002, reason="Heartbeat timeout")
                        except Exception:
                            pass
                        await self.unregister_agent(session, reason="心跳超时")
                if now - last_prune > 86400:
                    last_prune = now
                    self.db.prune_old_events(30)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Watchdog tick error (continuing): %s", exc)

    # ---------- Serialization ----------

    def _serialize_live_node(self, s: AgentSession) -> dict[str, Any]:
        return {
            "node_id": s.node_id,
            "name": s.name,
            "os": s.os,
            "arch": s.arch,
            "hostname": s.hostname,
            "ip": s.ip,
            "tags": s.tags,
            "agent_version": s.agent_version,
            "online": True,
            "connected_at": s.connected_at,
            "last_seen": s.last_seen,
            "host": s.host_metrics,
            "services": s.services_state,
            "services_config": s.services_config,
        }

    def _serialize_offline_row(self, row: dict[str, Any]) -> dict[str, Any]:
        offline_services = []
        raw_services = row.get("last_services_state") or []
        if not raw_services and row.get("services_config"):
            for cfg in row["services_config"]:
                offline_services.append(
                    {
                        "id": cfg.get("id", ""),
                        "name": cfg.get("name", ""),
                        "kind": cfg.get("kind", "web_service"),
                        "group": cfg.get("group", "默认分组"),
                        "description": cfg.get("description", ""),
                        "status": "offline",
                        "pid": None,
                        "uptime_sec": 0,
                        "cpu_percent": 0,
                        "memory_mb": 0,
                        "restart_count": 0,
                        "last_exit_code": None,
                        "health": {"state": "unknown", "latency_ms": None, "message": "节点离线"},
                        "config": cfg,
                    }
                )
        else:
            for svc in raw_services:
                copy_svc = dict(svc)
                copy_svc["status"] = "offline"
                copy_svc["cpu_percent"] = 0
                copy_svc["memory_mb"] = 0
                offline_services.append(copy_svc)

        return {
            "node_id": row["node_id"],
            "name": row["name"],
            "os": row["os"],
            "arch": row["arch"],
            "hostname": row["hostname"],
            "ip": row["ip"],
            "tags": row["tags"],
            "agent_version": row["agent_version"],
            "online": False,
            "connected_at": None,
            "last_seen": row["last_seen"],
            "host": row.get("last_host_metrics") or {},
            "services": offline_services,
            "services_config": row.get("services_config") or [],
        }

    def _serialize_offline_node_by_id(self, node_id: str) -> dict[str, Any] | None:
        for row in self.db.list_nodes():
            if row["node_id"] == node_id:
                return self._serialize_offline_row(row)
        return None

    def build_snapshot(self) -> dict[str, Any]:
        nodes: list[dict[str, Any]] = []
        seen: set[str] = set()
        for row in self.db.list_nodes():
            nid = row["node_id"]
            seen.add(nid)
            live = self.agents.get(nid)
            if live:
                nodes.append(self._serialize_live_node(live))
            else:
                nodes.append(self._serialize_offline_row(row))
        for nid, live in self.agents.items():
            if nid not in seen:
                nodes.append(self._serialize_live_node(live))

        return {
            "server_time": time.time(),
            "nodes": nodes,
            "events": self.db.list_events(limit=80),
            "runs": self.db.list_job_runs(limit=80),
            "alert_channels": self.db.list_alert_channels(),
        }
