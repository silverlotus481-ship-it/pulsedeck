from __future__ import annotations

import os
import socket
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

AGENT_VERSION = "0.1.0"


def detect_local_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.168.0.1", 80))
            return s.getsockname()[0]
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


@dataclass
class AgentConfig:
    config_path: Path
    node_id: str
    name: str
    server_url: str = "ws://127.0.0.1:8787/ws/agent"
    token: str = "change-me-token"
    ip: str = ""
    tags: list[str] = field(default_factory=list)
    log_dir: str = "logs"
    heartbeat_interval_sec: float = 3.0
    services: list[dict[str, Any]] = field(default_factory=list)

    def resolved_log_dir(self) -> Path:
        p = Path(self.log_dir)
        if not p.is_absolute():
            p = (self.config_path.parent.parent / p).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    def save(self) -> None:
        payload = {
            "node_id": self.node_id,
            "name": self.name,
            "server_url": self.server_url,
            "token": self.token,
            "ip": self.ip,
            "tags": self.tags,
            "log_dir": self.log_dir,
            "heartbeat_interval_sec": self.heartbeat_interval_sec,
            "services": self.services,
        }
        tmp = self.config_path.with_suffix(self.config_path.suffix + ".tmp")
        with tmp.open("w", encoding="utf-8") as f:
            yaml.safe_dump(payload, f, allow_unicode=True, sort_keys=False)
        tmp.replace(self.config_path)


def normalize_service_dict(raw: dict[str, Any]) -> dict[str, Any]:
    hc = dict(raw.get("health_check") or {})
    ext = dict(raw.get("external") or {})
    return {
        "id": str(raw.get("id") or "").strip(),
        "name": str(raw.get("name") or raw.get("id") or "").strip(),
        "kind": str(raw.get("kind") or "web_service"),
        "group": str(raw.get("group") or "默认分组"),
        "description": str(raw.get("description") or ""),
        "command": str(raw.get("command") or ""),
        "cwd": str(raw.get("cwd") or ""),
        "env": {str(k): str(v) for k, v in (raw.get("env") or {}).items()},
        "auto_start": bool(raw.get("auto_start", True)),
        "auto_restart": bool(raw.get("auto_restart", True)),
        "max_restarts": int(raw.get("max_restarts", 5)),
        "restart_delay_sec": int(raw.get("restart_delay_sec", 3)),
        "stop_timeout_sec": int(raw.get("stop_timeout_sec", 8)),
        "schedule_cron": str(raw.get("schedule_cron") or ""),
        "health_check": {
            "type": str(hc.get("type") or "none"),
            "target": str(hc.get("target") or ""),
            "interval_sec": int(hc.get("interval_sec", 10)),
            "timeout_sec": int(hc.get("timeout_sec", 3)),
            "expected_status": int(hc.get("expected_status", 200)),
        },
        "external": {
            "driver": str(ext.get("driver") or "process_match"),
            "target": str(ext.get("target") or ""),
            "start_cmd": str(ext.get("start_cmd") or ""),
            "stop_cmd": str(ext.get("stop_cmd") or ""),
            "restart_cmd": str(ext.get("restart_cmd") or ""),
            "log_files": [str(x) for x in (ext.get("log_files") or [])],
        },
    }


def load_agent_config(path: str | Path) -> AgentConfig:
    cfg_path = Path(path).resolve()
    raw: dict[str, Any] = {}
    if cfg_path.exists():
        with cfg_path.open("r", encoding="utf-8") as f:
            raw = yaml.safe_load(f) or {}

    hostname = socket.gethostname()
    node_id = os.environ.get("AGENT_NODE_ID") or str(raw.get("node_id") or hostname.lower())
    name = os.environ.get("AGENT_NAME") or str(raw.get("name") or hostname)
    server_url = os.environ.get("AGENT_SERVER_URL") or str(raw.get("server_url") or "ws://127.0.0.1:8787/ws/agent")
    token = os.environ.get("AGENT_TOKEN") or str(raw.get("token") or "change-me-token")
    ip = os.environ.get("AGENT_IP") or str(raw.get("ip") or detect_local_ip())
    services = [normalize_service_dict(s) for s in (raw.get("services") or []) if s and s.get("id")]

    return AgentConfig(
        config_path=cfg_path,
        node_id=node_id,
        name=name,
        server_url=server_url,
        token=token,
        ip=ip,
        tags=[str(t) for t in (raw.get("tags") or [])],
        log_dir=str(raw.get("log_dir") or "logs"),
        heartbeat_interval_sec=float(raw.get("heartbeat_interval_sec", 3.0)),
        services=services,
    )
