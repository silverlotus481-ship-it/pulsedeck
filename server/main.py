from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from server.config import ServerConfig, load_server_config
from server.database import Database
from server.hub import AgentSession, MonitorHub
from server.models import ActionRequest, AlertChannelConfig, HookReportRequest, ServiceConfig

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("pulsedeck.server")


def create_app(config: ServerConfig | None = None) -> FastAPI:
    cfg = config or load_server_config()
    db = Database(cfg.db_path)
    hub = MonitorHub(db=db, heartbeat_timeout_sec=cfg.heartbeat_timeout_sec)

    # Seed any alert webhooks defined in server.yaml
    for wh in cfg.alert_webhooks:
        if wh.get("id"):
            db.upsert_alert_channel(wh)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        db.prune_old_events(cfg.event_retention_days)
        watchdog_task = asyncio.create_task(hub.run_watchdog())
        logger.info("PulseDeck Center Server listening on http://%s:%s", cfg.host, cfg.port)
        try:
            yield
        finally:
            watchdog_task.cancel()
            try:
                await watchdog_task
            except asyncio.CancelledError:
                pass
            db.close()

    app = FastAPI(title="PulseDeck Monitor Server", version="0.1.0", lifespan=lifespan)
    app.state.config = cfg
    app.state.db = db
    app.state.hub = hub

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # ---------- Health & Overview ----------

    @app.get("/api/health")
    async def api_health() -> dict[str, Any]:
        return {
            "status": "ok",
            "server_time": time.time(),
            "online_nodes": len(hub.agents),
            "ui_clients": len(hub.ui_clients),
        }

    @app.get("/api/overview")
    async def api_overview() -> dict[str, Any]:
        return hub.build_snapshot()

    # ---------- Service Control & Config Hot-Sync ----------

    @app.post("/api/nodes/{node_id}/services/{service_id}/action")
    async def api_service_action(node_id: str, service_id: str, req: ActionRequest) -> dict[str, Any]:
        try:
            res = await hub.send_agent_rpc(
                node_id,
                {"type": "action", "service_id": service_id, "action": req.action},
                timeout=25.0,
            )
            return res
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=str(exc))

    @app.put("/api/nodes/{node_id}/services")
    async def api_upsert_service(
        node_id: str,
        svc: ServiceConfig,
        start_now: bool = Query(False, description="If true, immediately start/restart the service after saving"),
    ) -> dict[str, Any]:
        try:
            res = await hub.send_agent_rpc(
                node_id,
                {"type": "upsert_service", "service": svc.model_dump(), "start_now": start_now},
                timeout=20.0,
            )
            if not res.get("ok"):
                raise HTTPException(status_code=400, detail=res.get("message") or "保存配置失败")
            return res
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=str(exc))

    @app.delete("/api/nodes/{node_id}/services/{service_id}")
    async def api_delete_service(node_id: str, service_id: str) -> dict[str, Any]:
        try:
            res = await hub.send_agent_rpc(
                node_id,
                {"type": "delete_service", "service_id": service_id},
                timeout=20.0,
            )
            if not res.get("ok"):
                raise HTTPException(status_code=400, detail=res.get("message") or "删除服务失败")
            return res
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=str(exc))

    @app.delete("/api/nodes/{node_id}")
    async def api_delete_node(node_id: str) -> dict[str, Any]:
        if node_id in hub.agents:
            raise HTTPException(status_code=409, detail="无法删除在线节点，请先停止该节点 Agent")
        deleted = db.delete_node(node_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="节点不存在")
        await hub.broadcast_ui({"type": "snapshot", **hub.build_snapshot()})
        return {"ok": True}

    @app.get("/api/nodes/{node_id}/services/{service_id}/logs")
    async def api_get_logs(node_id: str, service_id: str, tail: int = Query(300, ge=1, le=2000)) -> dict[str, Any]:
        if node_id in hub.agents:
            try:
                res = await hub.send_agent_rpc(
                    node_id,
                    {"type": "get_logs", "service_id": service_id, "tail": tail},
                    timeout=10.0,
                )
                if res.get("ok"):
                    return {"lines": res.get("data", {}).get("lines", [])}
            except Exception:
                pass
        return {"lines": hub.get_cached_logs(node_id, service_id, tail=tail)}

    # ---------- Events, Runs & Yingdao / External Hooks ----------

    @app.get("/api/events")
    async def api_events(
        node_id: str | None = None,
        service_id: str | None = None,
        level: str | None = None,
        limit: int = Query(120, ge=1, le=500),
    ) -> dict[str, Any]:
        return {"events": db.list_events(node_id=node_id, service_id=service_id, level=level, limit=limit)}

    @app.get("/api/runs")
    async def api_runs(
        node_id: str | None = None,
        service_id: str | None = None,
        kind: str | None = None,
        limit: int = Query(100, ge=1, le=300),
    ) -> dict[str, Any]:
        return {"runs": db.list_job_runs(node_id=node_id, service_id=service_id, kind=kind, limit=limit)}

    @app.post("/api/hooks/report")
    async def api_hook_report(req: HookReportRequest) -> dict[str, Any]:
        """Lightweight reporting endpoint for Yingdao RPA flows & external scripts."""
        now = time.time()
        run_id = req.run_id.strip() or f"{req.kind}-{uuid.uuid4().hex[:10]}"
        finished_at = now if req.status in ("success", "failed") else None

        # Resolve friendly node name if node exists
        node_name = req.node_id
        if req.node_id in hub.agents:
            node_name = hub.agents[req.node_id].name
        else:
            for row in db.list_nodes():
                if row["node_id"] == req.node_id:
                    node_name = row["name"]
                    break

        record = db.upsert_job_run(
            {
                "run_id": run_id,
                "node_id": req.node_id,
                "node_name": node_name,
                "service_id": req.service_id or req.app_name,
                "app_name": req.app_name,
                "kind": req.kind,
                "trigger": req.trigger,
                "status": req.status,
                "started_at": None if req.run_id else now,
                "finished_at": finished_at,
                "duration_ms": req.duration_ms,
                "exit_code": req.exit_code,
                "summary": req.summary,
                "log_tail": req.log_tail,
                "detail": req.detail,
            }
        )
        await hub.broadcast_ui({"type": "job_run_update", "run": record})

        level_map = {"running": "info", "success": "success", "failed": "error"}
        event_type = f"{req.kind}.{req.status}"
        status_zh = {"running": "开始运行", "success": "执行成功", "failed": "执行失败"}[req.status]
        msg = f"{req.app_name} {status_zh}" + (f"：{req.summary}" if req.summary else "")
        await hub.event_bus.emit(
            node_id=req.node_id,
            node_name=node_name,
            service_id=req.service_id or req.app_name,
            service_name=req.app_name,
            event_type=event_type,
            level=level_map[req.status],
            message=msg,
            detail={"run_id": run_id, "duration_ms": record.get("duration_ms"), **req.detail},
        )
        return {"ok": True, "run": record}

    # ---------- Reserved Alert Channels API ----------

    @app.get("/api/alerts/channels")
    async def api_list_alert_channels() -> dict[str, Any]:
        return {"channels": db.list_alert_channels()}

    @app.put("/api/alerts/channels")
    async def api_upsert_alert_channel(channel: AlertChannelConfig) -> dict[str, Any]:
        saved = db.upsert_alert_channel(channel.model_dump())
        await hub.broadcast_ui({"type": "alert_channels_update", "channels": db.list_alert_channels()})
        return {"ok": True, "channel": saved}

    # ---------- WebSocket: Agent ----------

    @app.websocket("/ws/agent")
    async def ws_agent(ws: WebSocket) -> None:
        token = ws.query_params.get("token") or ws.headers.get("x-monitor-token") or ""
        if cfg.token and token != cfg.token:
            await ws.close(code=4003, reason="Invalid token")
            return
        await ws.accept()
        session: AgentSession | None = None
        try:
            raw_hello = await asyncio.wait_for(ws.receive_text(), timeout=15.0)
            hello = json.loads(raw_hello)
            if hello.get("type") != "hello":
                await ws.close(code=4000, reason="Expected hello")
                return
            remote_ip = ws.client.host if ws.client else ""
            session = await hub.register_agent(ws, hello, remote_ip)
            await session.send_json({"type": "welcome", "server_time": time.time()})

            while True:
                raw = await ws.receive_text()
                msg = json.loads(raw)
                await hub.handle_agent_message(session, msg)
        except WebSocketDisconnect:
            if session:
                await hub.unregister_agent(session, reason="Agent 主动断开")
        except Exception as exc:
            logger.warning("Agent WS error (%s): %s", session.node_id if session else "unknown", exc)
            if session:
                await hub.unregister_agent(session, reason=str(exc) or "连接异常")

    # ---------- WebSocket: Browser UI ----------

    @app.websocket("/ws/ui")
    async def ws_ui(ws: WebSocket) -> None:
        await hub.connect_ui(ws)
        try:
            while True:
                raw = await ws.receive_text()
                msg = json.loads(raw)
                await hub.handle_ui_message(ws, msg)
        except WebSocketDisconnect:
            hub.disconnect_ui(ws)
        except Exception:
            hub.disconnect_ui(ws)

    # ---------- Static SPA Frontend Hosting ----------

    dist_dir = Path(cfg.web_dist_dir)
    if dist_dir.exists() and (dist_dir / "index.html").exists():
        assets_dir = dist_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        async def spa_fallback(full_path: str):
            if full_path.startswith("api/") or full_path.startswith("ws/"):
                raise HTTPException(status_code=404, detail="Not found")
            target = dist_dir / full_path
            if full_path and target.exists() and target.is_file():
                return FileResponse(target)
            return FileResponse(dist_dir / "index.html")

    return app


def _ensure_stdio_for_pythonw(log_name: str) -> None:
    """When launched via pythonw.exe (no console), sys.stdout/stderr are None; redirect to a log file."""
    import sys

    if sys.stdout is None or sys.stderr is None:
        log_dir = Path(__file__).resolve().parent.parent / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        fh = (log_dir / log_name).open("a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = fh
        if sys.stderr is None:
            sys.stderr = fh


def main() -> None:
    import argparse
    import uvicorn

    _ensure_stdio_for_pythonw("server-runtime.log")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        force=True,
    )

    parser = argparse.ArgumentParser(description="PulseDeck Center Monitor Server")
    parser.add_argument("--config", default=None, help="Path to server.yaml")
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    args = parser.parse_args()

    cfg = load_server_config(args.config)
    if args.host:
        cfg.host = args.host
    if args.port:
        cfg.port = args.port

    app = create_app(cfg)
    uvicorn.run(app, host=cfg.host, port=cfg.port, log_level="info")


if __name__ == "__main__":
    main()
