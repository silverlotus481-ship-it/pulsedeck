import type {
  AlertChannelConfig,
  LogLine,
  OverviewSnapshot,
  ServiceConfig,
} from "../types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data.detail || data.message || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getOverview: () => request<OverviewSnapshot>("/api/overview"),

  serviceAction: (
    nodeId: string,
    serviceId: string,
    action: "start" | "stop" | "restart" | "run_once"
  ) =>
    request<{ ok: boolean; message?: string }>(
      `/api/nodes/${encodeURIComponent(nodeId)}/services/${encodeURIComponent(serviceId)}/action`,
      {
        method: "POST",
        body: JSON.stringify({ action }),
      }
    ),

  upsertService: (nodeId: string, service: ServiceConfig, startNow = false) =>
    request<{ ok: boolean; message?: string }>(
      `/api/nodes/${encodeURIComponent(nodeId)}/services?start_now=${startNow ? "true" : "false"}`,
      {
        method: "PUT",
        body: JSON.stringify(service),
      }
    ),

  deleteService: (nodeId: string, serviceId: string) =>
    request<{ ok: boolean; message?: string }>(
      `/api/nodes/${encodeURIComponent(nodeId)}/services/${encodeURIComponent(serviceId)}`,
      { method: "DELETE" }
    ),

  deleteNode: (nodeId: string) =>
    request<{ ok: boolean }>(`/api/nodes/${encodeURIComponent(nodeId)}`, {
      method: "DELETE",
    }),

  getLogs: (nodeId: string, serviceId: string, tail = 400) =>
    request<{ lines: LogLine[] }>(
      `/api/nodes/${encodeURIComponent(nodeId)}/services/${encodeURIComponent(serviceId)}/logs?tail=${tail}`
    ),

  sendTestRpaReport: (payload: {
    node_id: string;
    app_name: string;
    status: "running" | "success" | "failed";
    summary: string;
    duration_ms?: number;
  }) =>
    request<{ ok: boolean }>("/api/hooks/report", {
      method: "POST",
      body: JSON.stringify({ kind: "rpa", trigger: "manual", ...payload }),
    }),

  upsertAlertChannel: (channel: AlertChannelConfig) =>
    request<{ ok: boolean; channel: AlertChannelConfig }>("/api/alerts/channels", {
      method: "PUT",
      body: JSON.stringify(channel),
    }),
};

export function getUiWebSocketUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/ui`;
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "—";
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function formatTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatClock(ts: number): string {
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatMemory(mb: number): string {
  if (!mb || mb <= 0) return "0 MB";
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}
