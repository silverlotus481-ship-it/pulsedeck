export type ServiceKind = "web_service" | "daemon_script" | "job_script" | "external";
export type HealthCheckType = "none" | "tcp" | "http";
export type ExternalDriver = "process_match" | "supervisor" | "systemd" | "docker" | "command";
export type ServiceStatus =
  | "running"
  | "starting"
  | "unhealthy"
  | "stopped"
  | "crashed"
  | "completed"
  | "failed"
  | "unknown"
  | "offline";

export interface HealthCheckConfig {
  type: HealthCheckType;
  target: string;
  interval_sec: number;
  timeout_sec: number;
  expected_status: number;
}

export interface ExternalConfig {
  driver: ExternalDriver;
  target: string;
  start_cmd: string;
  stop_cmd: string;
  restart_cmd: string;
  log_files: string[];
}

export interface ServiceConfig {
  id: string;
  name: string;
  kind: ServiceKind;
  group: string;
  description: string;
  command: string;
  cwd: string;
  env: Record<string, string>;
  auto_start: boolean;
  auto_restart: boolean;
  max_restarts: number;
  restart_delay_sec: number;
  stop_timeout_sec: number;
  schedule_cron: string;
  health_check: HealthCheckConfig;
  external: ExternalConfig;
}

export interface HealthStatus {
  state: "healthy" | "unhealthy" | "unknown" | "none";
  latency_ms: number | null;
  message: string;
  checked_at?: number | null;
}

export interface ConnPeer {
  ip: string;
  count: number;
}

export interface ServiceRuntimeState {
  id: string;
  name: string;
  kind: ServiceKind;
  group: string;
  description: string;
  status: ServiceStatus;
  pid: number | null;
  uptime_sec: number;
  cpu_percent: number;
  memory_mb: number;
  restart_count: number;
  last_exit_code: number | null;
  started_at?: number | null;
  last_error: string;
  listen_ports?: number[];
  conn_count?: number;
  conn_peers?: ConnPeer[];
  health: HealthStatus;
  config?: ServiceConfig;
}

export interface HostMetrics {
  cpu_percent?: number;
  mem_percent?: number;
  mem_used_mb?: number;
  mem_total_mb?: number;
  disk_percent?: number;
  disk_used_gb?: number;
  disk_total_gb?: number;
  uptime_sec?: number;
}

export interface NodeState {
  node_id: string;
  name: string;
  os: string;
  arch: string;
  hostname: string;
  ip: string;
  tags: string[];
  agent_version: string;
  online: boolean;
  connected_at: number | null;
  last_seen: number;
  host: HostMetrics;
  services: ServiceRuntimeState[];
  services_config: ServiceConfig[];
}

export interface MonitorEvent {
  id: number;
  ts: number;
  node_id: string;
  node_name: string;
  service_id: string;
  service_name: string;
  event_type: string;
  level: "info" | "success" | "warning" | "error" | string;
  message: string;
  detail: Record<string, unknown>;
}

export interface JobRunRecord {
  run_id: string;
  node_id: string;
  node_name: string;
  service_id: string;
  app_name: string;
  kind: "job_script" | "rpa" | "external" | string;
  trigger: string;
  status: "running" | "success" | "failed" | string;
  started_at: number;
  finished_at: number | null;
  duration_ms: number | null;
  exit_code: number | null;
  summary: string;
  log_tail: string;
  detail: Record<string, unknown>;
}

export interface LogLine {
  ts: number;
  stream: "stdout" | "stderr" | "system" | string;
  text: string;
}

export interface AlertChannelConfig {
  id: string;
  name: string;
  type: "webhook" | "wecom" | "dingtalk" | "feishu" | "custom";
  enabled: boolean;
  url: string;
  events: string[];
  extra: Record<string, unknown>;
  updated_at?: number;
}

export interface OverviewSnapshot {
  server_time: number;
  nodes: NodeState[];
  events: MonitorEvent[];
  runs: JobRunRecord[];
  alert_channels: AlertChannelConfig[];
}

export interface ToastItem {
  id: string;
  level: "success" | "error" | "info";
  title: string;
  detail?: string;
}
