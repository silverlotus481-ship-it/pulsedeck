from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass
class ServerConfig:
    host: str = "0.0.0.0"
    port: int = 8787
    token: str = "change-me-token"
    db_path: str = str(PROJECT_ROOT / "data" / "monitor.db")
    web_dist_dir: str = str(PROJECT_ROOT / "web" / "dist")
    heartbeat_timeout_sec: int = 20
    event_retention_days: int = 30
    alert_webhooks: list[dict[str, Any]] = field(default_factory=list)


def load_server_config(config_path: str | Path | None = None) -> ServerConfig:
    path = Path(config_path) if config_path else Path(os.environ.get("MONITOR_SERVER_CONFIG", PROJECT_ROOT / "configs" / "server.yaml"))
    raw: dict[str, Any] = {}
    if path.exists():
        with path.open("r", encoding="utf-8") as f:
            raw = yaml.safe_load(f) or {}

    def _resolve_path(val: str | None, default: str) -> str:
        if not val:
            return default
        p = Path(val)
        return str(p if p.is_absolute() else (PROJECT_ROOT / p).resolve())

    return ServerConfig(
        host=os.environ.get("MONITOR_HOST", str(raw.get("host", "0.0.0.0"))),
        port=int(os.environ.get("MONITOR_PORT", raw.get("port", 8787))),
        token=os.environ.get("MONITOR_TOKEN", str(raw.get("token", "change-me-token"))),
        db_path=_resolve_path(os.environ.get("MONITOR_DB_PATH") or raw.get("db_path"), str(PROJECT_ROOT / "data" / "monitor.db")),
        web_dist_dir=_resolve_path(os.environ.get("MONITOR_WEB_DIST") or raw.get("web_dist_dir"), str(PROJECT_ROOT / "web" / "dist")),
        heartbeat_timeout_sec=int(raw.get("heartbeat_timeout_sec", 20)),
        event_retention_days=int(raw.get("event_retention_days", 30)),
        alert_webhooks=list(raw.get("alert_webhooks", []) or []),
    )
