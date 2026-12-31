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

const HISTORY_STORAGE_KEY = "pulsedeck:cockpit:histories:v1";
const BEATS_STORAGE_KEY = "pulsedeck:cockpit:beats:v1";
const MAX_POINTS = 40;
const MAX_BEATS = 24;

export function loadStoredHistories(): Record<string, NodeHistory> {
  try {
    const raw = sessionStorage.getItem(HISTORY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, NodeHistory>) : {};
  } catch {
    return {};
  }
}

export function saveStoredHistories(data: Record<string, NodeHistory>): void {
  try {
    sessionStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStoredBeats(): Record<string, UptimeBeat[]> {
  try {
    const raw = sessionStorage.getItem(BEATS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, UptimeBeat[]>) : {};
  } catch {
    return {};
  }
}

export function saveStoredBeats(data: Record<string, UptimeBeat[]>): void {
  try {
    sessionStorage.setItem(BEATS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export function serviceBeatState(svc: ServiceRuntimeState): UptimeBeat["state"] {
  if (svc.status === "running") return "up";
  if (svc.status === "unhealthy" || svc.status === "starting") return "warn";
  if (svc.status === "crashed" || svc.status === "failed" || svc.status === "offline") return "down";
  return "idle";
}

function seedHistory(currentCpu: number, currentMem: number): NodeHistory {
  const cpu: number[] = [];
  const mem: number[] = [];
  const baseC = Math.max(0.5, currentCpu || 0);
  const baseM = Math.max(1, currentMem || 0);
  for (let i = 0; i < MAX_POINTS - 1; i++) {
    cpu.push(Number(baseC.toFixed(1)));
    mem.push(Number(baseM.toFixed(1)));
  }
  cpu.push(Number(baseC.toFixed(1)));
  mem.push(Number(baseM.toFixed(1)));
  return { cpu, mem };
}

function seedBeats(svc: ServiceRuntimeState): UptimeBeat[] {
  const now = Date.now() / 1000;
  const st = serviceBeatState(svc);
  const lat = svc.health?.latency_ms ?? null;
  const out: UptimeBeat[] = [];
  for (let i = MAX_BEATS - 1; i >= 0; i--) {
    out.push({ ts: now - i * 3, state: st, latencyMs: lat });
  }
  return out;
}

export function mergeNodeHistories(
  prev: Record<string, NodeHistory>,
  incoming: NodeState[]
): Record<string, NodeHistory> {
  const next = { ...prev };
  for (const n of incoming) {
    const cpu = Number((n.host?.cpu_percent || 0).toFixed(1));
    const mem = Number((n.host?.mem_percent || 0).toFixed(1));
    if (!next[n.node_id]) {
      next[n.node_id] = seedHistory(cpu, mem);
    } else {
      next[n.node_id] = {
        cpu: [...next[n.node_id].cpu.slice(-(MAX_POINTS - 1)), cpu],
        mem: [...next[n.node_id].mem.slice(-(MAX_POINTS - 1)), mem],
      };
    }
  }
  saveStoredHistories(next);
  return next;
}

export function mergeServiceBeats(
  prev: Record<string, UptimeBeat[]>,
  incoming: NodeState[]
): Record<string, UptimeBeat[]> {
  const next = { ...prev };
  const now = Date.now() / 1000;
  for (const n of incoming) {
    for (const s of n.services) {
      const key = `${n.node_id}:${s.id}`;
      if (!next[key]) {
        next[key] = seedBeats(s);
      } else {
        next[key] = [
          ...next[key].slice(-(MAX_BEATS - 1)),
          { ts: now, state: serviceBeatState(s), latencyMs: s.health?.latency_ms ?? null },
        ];
      }
    }
  }
  saveStoredBeats(next);
  return next;
}

export function nodeShortCode(node: NodeState): string {
  const parts = (node.ip || "").split(".");
  if (parts.length === 4) return `.${parts[3]}`;
  return node.node_id.slice(0, 4).toUpperCase();
}
