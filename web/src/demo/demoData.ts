import type { NodeState, ServiceRuntimeState } from "../types";

export interface NodeHistory {
  cpu: number[];
  mem: number[];
}

export interface UptimeBeat {
  ts: number;
  state: "up" | "warn" | "down" | "idle";
  latencyMs: number | null;
}

/** Seed realistic short-window sparkline history around the node's real current reading so charts aren't flat on initial load */
export function seedHistory(currentCpu: number, currentMem: number, points = 32): NodeHistory {
  const cpu: number[] = [];
  const mem: number[] = [];
  let c = Math.max(1, currentCpu || 6);
  let m = Math.max(5, currentMem || 38);
  for (let i = 0; i < points - 1; i++) {
    const wave = Math.sin(i * 0.45) * 3.2 + Math.cos(i * 0.9) * 1.8;
    cpu.push(Number(Math.max(0.5, Math.min(99, c + wave)).toFixed(1)));
    mem.push(Number(Math.max(5, Math.min(99, m + Math.sin(i * 0.25) * 1.1)).toFixed(1)));
  }
  cpu.push(Number((currentCpu || 0).toFixed(1)));
  mem.push(Number((currentMem || 0).toFixed(1)));
  return { cpu, mem };
}

export function serviceBeatState(svc: ServiceRuntimeState): UptimeBeat["state"] {
  if (svc.status === "running") return "up";
  if (svc.status === "unhealthy" || svc.status === "starting") return "warn";
  if (svc.status === "crashed" || svc.status === "failed" || svc.status === "offline") return "down";
  return "idle";
}

export function seedUptimeBeats(svc: ServiceRuntimeState, count = 28): UptimeBeat[] {
  const now = Date.now() / 1000;
  const st = serviceBeatState(svc);
  const baseLat = svc.health?.latency_ms ?? (st === "up" ? 6.5 : null);
  const out: UptimeBeat[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const jitter = baseLat !== null ? Number(Math.max(1, baseLat + Math.sin(i * 1.3) * 2.2).toFixed(1)) : null;
    out.push({
      ts: now - i * 10,
      state: st,
      latencyMs: jitter,
    });
  }
  return out;
}

export function nodeShortCode(node: NodeState): string {
  const parts = (node.ip || "").split(".");
  if (parts.length === 4) return `.${parts[3]}`;
  return node.node_id.slice(0, 4).toUpperCase();
}

export function isWindowsNode(node: NodeState): boolean {
  return (node.os || "").toLowerCase().includes("windows") || node.node_id.includes("win");
}
