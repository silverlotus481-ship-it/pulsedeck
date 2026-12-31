from __future__ import annotations

import asyncio
import socket
import sys
import threading
import time
from pathlib import Path

import httpx
import pytest
import uvicorn

from agent.config import AgentConfig
from agent.main import PulseDeckAgent
from server.config import ServerConfig
from server.main import create_app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


async def _wait_until(predicate, timeout: float = 15.0, interval: float = 0.25):
    deadline = time.time() + timeout
    last_val = None
    while time.time() < deadline:
        last_val = await predicate()
        if last_val:
            return last_val
        await asyncio.sleep(interval)
    raise AssertionError(f"Condition not met within {timeout}s (last={last_val})")


def test_full_e2e_lifecycle(tmp_path: Path) -> None:
    """End-to-end test: Center Server + Agent + Web Service + Auto-Restart + Job + RPA Hook + Config Sync."""
    asyncio.run(_run_e2e(tmp_path))


async def _run_e2e(tmp_path: Path) -> None:
    server_port = _free_port()
    demo_port = _free_port()
    token = "test-secret-token"

    srv_cfg = ServerConfig(
        host="127.0.0.1",
        port=server_port,
        token=token,
        db_path=str(tmp_path / "test.db"),
        web_dist_dir=str(Path(__file__).resolve().parent.parent / "web" / "dist"),
        heartbeat_timeout_sec=15,
    )
    app = create_app(srv_cfg)
    uvi_cfg = uvicorn.Config(app, host="127.0.0.1", port=server_port, log_level="warning")
    uvi_server = uvicorn.Server(uvi_cfg)
    srv_thread = threading.Thread(target=uvi_server.run, daemon=True)
    srv_thread.start()

    base_url = f"http://127.0.0.1:{server_port}"
    demo_script = Path(__file__).resolve().parent.parent / "scripts" / "demo_web_service.py"
    agent_cfg_path = tmp_path / "agent-test.yaml"

    agent_cfg = AgentConfig(
        config_path=agent_cfg_path,
        node_id="test-win-node",
        name="测试节点",
        server_url=f"ws://127.0.0.1:{server_port}/ws/agent",
        token=token,
        ip="127.0.0.1",
        tags=["test"],
        log_dir=str(tmp_path / "logs"),
        heartbeat_interval_sec=1.0,
        services=[
            {
                "id": "demo-web",
                "name": "演示 Web 服务",
                "kind": "web_service",
                "group": "测试",
                "description": "",
                "command": f'"{sys.executable}" "{demo_script}" --port {demo_port} --name demo-e2e',
                "cwd": "",
                "env": {},
                "auto_start": True,
                "auto_restart": True,
                "max_restarts": 3,
                "restart_delay_sec": 1,
                "stop_timeout_sec": 5,
                "schedule_cron": "",
                "health_check": {
                    "type": "http",
                    "target": f"http://127.0.0.1:{demo_port}/health",
                    "interval_sec": 2,
                    "timeout_sec": 2,
                    "expected_status": 200,
                },
                "external": {
                    "driver": "process_match",
                    "target": "",
                    "start_cmd": "",
                    "stop_cmd": "",
                    "restart_cmd": "",
                    "log_files": [],
                },
            },
            {
                "id": "quick-job",
                "name": "测试脚本任务",
                "kind": "job_script",
                "group": "脚本",
                "description": "",
                "command": f'"{sys.executable}" -c "print(\'JOB_DONE_OK\')"',
                "cwd": "",
                "env": {},
                "auto_start": False,
                "auto_restart": False,
                "max_restarts": 0,
                "restart_delay_sec": 1,
                "stop_timeout_sec": 5,
                "schedule_cron": "",
                "health_check": {"type": "none", "target": "", "interval_sec": 10, "timeout_sec": 3, "expected_status": 200},
                "external": {"driver": "process_match", "target": "", "start_cmd": "", "stop_cmd": "", "restart_cmd": "", "log_files": []},
            },
        ],
    )
    agent_cfg.save()

    agent = PulseDeckAgent(agent_cfg)
    agent_task: asyncio.Task[None] | None = None

    try:
        async with httpx.AsyncClient(base_url=base_url, timeout=10.0) as client:
            # 1. Wait for Server to start
            await _wait_until(lambda: _check_ok(client, "/api/health"), timeout=10.0)

            # 2. Launch Agent
            agent_task = asyncio.create_task(agent.run())

            # 3. Wait until node is online AND demo-web is running + healthy
            async def _demo_healthy():
                r = await client.get("/api/overview")
                data = r.json()
                for n in data["nodes"]:
                    if n["node_id"] == "test-win-node" and n["online"]:
                        for s in n["services"]:
                            if s["id"] == "demo-web" and s["status"] == "running" and s["health"]["state"] == "healthy":
                                return s
                return None

            svc_state = await _wait_until(_demo_healthy, timeout=20.0)
            first_pid = svc_state["pid"]
            assert first_pid is not None

            # 4. Verify live logs captured via REST endpoint
            logs_res = await client.get("/api/nodes/test-win-node/services/demo-web/logs?tail=50")
            assert logs_res.status_code == 200
            lines = logs_res.json()["lines"]
            assert any("listening on" in ln["text"] or "heartbeat" in ln["text"] for ln in lines)

            # 5. Trigger crash -> verify auto-restart brings it back with new PID & restart_count >= 1
            async with httpx.AsyncClient(timeout=5.0) as raw_http:
                try:
                    await raw_http.get(f"http://127.0.0.1:{demo_port}/crash")
                except Exception:
                    pass

            async def _restarted():
                r = await client.get("/api/overview")
                for n in r.json()["nodes"]:
                    if n["node_id"] == "test-win-node":
                        for s in n["services"]:
                            if (
                                s["id"] == "demo-web"
                                and s["status"] == "running"
                                and s["restart_count"] >= 1
                                and s["pid"] != first_pid
                            ):
                                return s
                return None

            restarted_state = await _wait_until(_restarted, timeout=20.0)
            assert restarted_state["restart_count"] >= 1

            # Verify EventBus logged both crash and auto-restart
            events_res = await client.get("/api/events?node_id=test-win-node&limit=50")
            event_types = {e["event_type"] for e in events_res.json()["events"]}
            assert "service.crashed" in event_types
            assert "service.restarted" in event_types

            # 6. Manual stop via Center Server RPC -> verify process stops cleanly
            stop_res = await client.post("/api/nodes/test-win-node/services/demo-web/action", json={"action": "stop"})
            assert stop_res.status_code == 200 and stop_res.json()["ok"] is True

            # 7. Trigger job_script -> verify job_run recorded as success with output
            job_res = await client.post("/api/nodes/test-win-node/services/quick-job/action", json={"action": "run_once"})
            assert job_res.status_code == 200 and job_res.json()["ok"] is True

            async def _job_finished():
                r = await client.get("/api/runs?kind=job_script")
                for run in r.json()["runs"]:
                    if run["service_id"] == "quick-job" and run["status"] == "success":
                        return run
                return None

            run_rec = await _wait_until(_job_finished, timeout=15.0)
            assert "JOB_DONE_OK" in run_rec["log_tail"]
            assert run_rec["exit_code"] == 0

            # 8. Test Yingdao RPA webhook report
            rpa_res = await client.post(
                "/api/hooks/report",
                json={
                    "node_id": "test-win-node",
                    "app_name": "影刀-发票自动核验",
                    "kind": "rpa",
                    "status": "success",
                    "summary": "处理 18 张发票",
                    "duration_ms": 5300,
                },
            )
            assert rpa_res.status_code == 200 and rpa_res.json()["ok"] is True

            # 9. Test live service config upsert & hot-sync to agent.yaml, then delete
            upsert_res = await client.put(
                "/api/nodes/test-win-node/services",
                json={
                    "id": "hot-added-svc",
                    "name": "热同步新增服务",
                    "kind": "daemon_script",
                    "group": "动态测试",
                    "command": f'"{sys.executable}" -c "import time; time.sleep(30)"',
                    "auto_start": False,
                    "auto_restart": False,
                },
            )
            assert upsert_res.status_code == 200 and upsert_res.json()["ok"] is True
            assert "hot-added-svc" in agent_cfg_path.read_text(encoding="utf-8")

            del_res = await client.delete("/api/nodes/test-win-node/services/hot-added-svc")
            assert del_res.status_code == 200 and del_res.json()["ok"] is True
            assert "hot-added-svc" not in agent_cfg_path.read_text(encoding="utf-8")

            # 10. Verify SPA index.html is served when web/dist exists
            if (Path(srv_cfg.web_dist_dir) / "index.html").exists():
                spa_res = await client.get("/")
                assert spa_res.status_code == 200 and "PulseDeck" in spa_res.text
    finally:
        agent.stop()
        if agent_task:
            try:
                await asyncio.wait_for(agent_task, timeout=10.0)
            except Exception:
                agent_task.cancel()
        uvi_server.should_exit = True
        srv_thread.join(timeout=5.0)


async def _check_ok(client: httpx.AsyncClient, path: str) -> bool:
    try:
        r = await client.get(path)
        return r.status_code == 200
    except Exception:
        return False
