from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


ServiceKind = Literal["web_service", "daemon_script", "job_script", "external"]
HealthCheckType = Literal["none", "tcp", "http"]
ExternalDriver = Literal["process_match", "supervisor", "systemd", "docker", "command"]
ServiceStatus = Literal[
    "running",
    "starting",
    "unhealthy",
    "stopped",
    "crashed",
    "completed",
    "failed",
    "unknown",
    "offline",
]


class HealthCheckConfig(BaseModel):
    type: HealthCheckType = "none"
    target: str = ""
    interval_sec: int = 10
    timeout_sec: int = 3
    expected_status: int = 200


class ExternalConfig(BaseModel):
    driver: ExternalDriver = "process_match"
    target: str = ""
    start_cmd: str = ""
    stop_cmd: str = ""
    restart_cmd: str = ""
    log_files: list[str] = Field(default_factory=list)


class ServiceConfig(BaseModel):
    id: str = Field(..., min_length=1, max_length=80)
    name: str = Field(..., min_length=1, max_length=120)
    kind: ServiceKind = "web_service"
    group: str = "默认分组"
    description: str = ""
    command: str = ""
    cwd: str = ""
    env: dict[str, str] = Field(default_factory=dict)
    auto_start: bool = True
    auto_restart: bool = True
    max_restarts: int = 5
    restart_delay_sec: int = 3
    stop_timeout_sec: int = 8
    schedule_cron: str = ""
    health_check: HealthCheckConfig = Field(default_factory=HealthCheckConfig)
    external: ExternalConfig = Field(default_factory=ExternalConfig)


class HealthStatus(BaseModel):
    state: Literal["healthy", "unhealthy", "unknown", "none"] = "none"
    latency_ms: float | None = None
    message: str = ""
    checked_at: float | None = None


class ConnPeer(BaseModel):
    ip: str
    count: int = 1


class ServiceRuntimeState(BaseModel):
    id: str
    name: str
    kind: ServiceKind
    group: str = "默认分组"
    description: str = ""
    status: ServiceStatus = "stopped"
    pid: int | None = None
    uptime_sec: float = 0.0
    cpu_percent: float = 0.0
    memory_mb: float = 0.0
    restart_count: int = 0
    last_exit_code: int | None = None
    started_at: float | None = None
    last_error: str = ""
    listen_ports: list[int] = Field(default_factory=list)
    conn_count: int = 0
    conn_peers: list[ConnPeer] = Field(default_factory=list)
    health: HealthStatus = Field(default_factory=HealthStatus)
    config: ServiceConfig | None = None


class HostMetrics(BaseModel):
    cpu_percent: float = 0.0
    mem_percent: float = 0.0
    mem_used_mb: float = 0.0
    mem_total_mb: float = 0.0
    disk_percent: float = 0.0
    disk_used_gb: float = 0.0
    disk_total_gb: float = 0.0
    uptime_sec: float = 0.0


class ActionRequest(BaseModel):
    action: Literal["start", "stop", "restart", "run_once"]


class HookReportRequest(BaseModel):
    node_id: str = "external-rpa"
    service_id: str = ""
    app_name: str = Field(..., min_length=1, max_length=140)
    kind: Literal["rpa", "job_script", "external"] = "rpa"
    status: Literal["running", "success", "failed"] = "success"
    trigger: str = "manual"
    run_id: str = ""
    summary: str = ""
    duration_ms: int | None = None
    exit_code: int | None = None
    log_tail: str = ""
    detail: dict[str, Any] = Field(default_factory=dict)


class AlertChannelConfig(BaseModel):
    id: str
    name: str
    type: Literal["webhook", "wecom", "dingtalk", "feishu", "custom"] = "webhook"
    enabled: bool = False
    url: str = ""
    events: list[str] = Field(
        default_factory=lambda: [
            "node.offline",
            "service.crashed",
            "health.failed",
            "job.failed",
            "rpa.failed",
        ]
    )
    extra: dict[str, Any] = Field(default_factory=dict)
