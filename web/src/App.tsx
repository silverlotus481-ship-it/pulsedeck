import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "motion/react";
import {
  Bell,
  Clock,
  Command,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCw,
  Search,
  Server,
  Settings2,
  Square,
  Trash2,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import { AlertsView } from "./components/AlertsView";
import { AnimatedNumber } from "./components/AnimatedNumber";
import { CockpitInspector } from "./components/CockpitInspector";
import { CommandPalette, type ActiveTab } from "./components/CommandPalette";
import { EventsTimeline } from "./components/EventsTimeline";
import { JobsRpaView } from "./components/JobsRpaView";
import { ServiceConfigModal } from "./components/ServiceConfigModal";
import { Sparkline } from "./components/Sparkline";
import { ToastStack } from "./components/ToastStack";
import { api, formatClock, formatDuration, formatMemory, getUiWebSocketUrl } from "./lib/api";
import { PAGE_VARIANTS, SPRINGS } from "./lib/motion";
import { formatScheduleLabel } from "./lib/schedule";
import {
  loadStoredBeats,
  loadStoredHistories,
  mergeNodeHistories,
  mergeServiceBeats,
  nodeShortCode,
  type NodeHistory,
  type UptimeBeat,
} from "./lib/telemetryStore";
import type {
  AlertChannelConfig,
  JobRunRecord,
  LogLine,
  MonitorEvent,
  NodeState,
  ServiceConfig,
  ServiceKind,
  ServiceRuntimeState,
  ToastItem,
} from "./types";

function InlineHeartbeat({ beats }: { beats: UptimeBeat[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const slice = beats.slice(-18);
  const active = hoverIdx !== null ? slice[hoverIdx] : null;

  return (
    <div className="relative hidden w-[108px] xl:block" onMouseLeave={() => setHoverIdx(null)}>
      <div className="flex h-3 items-center gap-[1.5px]">
        {slice.map((b, i) => (
          <span
            key={i}
            onMouseEnter={() => setHoverIdx(i)}
            className={`h-full flex-1 rounded-[0.5px] transition-colors ${
              b.state === "up"
                ? "bg-emerald-500/80 hover:bg-emerald-300"
                : b.state === "warn"
                  ? "bg-[#F59E0B] hover:bg-amber-300"
                  : b.state === "down"
                    ? "bg-rose-500 hover:bg-rose-400"
                    : "bg-[#222938] hover:bg-[#323C50]"
            }`}
          />
        ))}
      </div>
      {active && (
        <div className="font-mono-num pointer-events-none absolute -top-7 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-[2px] border border-[#2B3546] bg-[#131822] px-1.5 py-0.5 text-[9.5px] text-zinc-200 shadow-lg">
          {formatClock(active.ts)} · {active.latencyMs != null ? `${active.latencyMs}ms` : active.state}
        </div>
      )}
    </div>
  );
}

function ConnBadge({ svc }: { svc: ServiceRuntimeState }) {
  const [hover, setHover] = useState(false);
  const ports = svc.listen_ports || [];
  const count = svc.conn_count ?? 0;
  const peers = svc.conn_peers || [];

  if (!ports.length && count === 0) {
    return <span className="font-mono-num text-[10.5px] text-[#454F61]">—</span>;
  }

  return (
    <div
      className="relative inline-block"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span
        className={`font-mono-num inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.2 text-[10.5px] ${
          count > 0
            ? "border-[#38BDF8]/40 bg-[#38BDF8]/12 font-semibold text-[#38BDF8]"
            : "border-[#1D2430] bg-[#0B0E14] text-[#606C80]"
        }`}
      >
        {count}
      </span>

      {hover && (
        <div className="font-mono-num pointer-events-none absolute right-0 -top-2 z-40 w-48 -translate-y-full rounded-[3px] border border-[#2B3546] bg-[#11151E] p-2 text-left text-[10px] text-zinc-200 shadow-2xl">
          <div className="border-b border-[#1D2430] pb-1 text-[#8A96A8]">
            端口: {ports.map((p) => `:${p}`).join(", ") || "—"} · 共 {count} 个连接
          </div>
          {peers.length === 0 ? (
            <div className="pt-1 text-[#606C80]">当前无人连接，可安全维护</div>
          ) : (
            <div className="mt-1 space-y-0.5">
              {peers.slice(0, 8).map((p) => (
                <div key={p.ip} className="flex items-center justify-between text-zinc-200">
                  <span>{p.ip}</span>
                  <span className="text-[#38BDF8]">×{p.count}</span>
                </div>
              ))}
              {peers.length > 8 && (
                <div className="text-[#606C80]">... 还有 {peers.length - 8} 个客户端</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<ActiveTab>("overview");
  const [connected, setConnected] = useState(false);
  const [nodes, setNodes] = useState<NodeState[]>([]);
  const [events, setEvents] = useState<MonitorEvent[]>([]);
  const [runs, setRuns] = useState<JobRunRecord[]>([]);
  const [alertChannels, setAlertChannels] = useState<AlertChannelConfig[]>([]);

  const [histories, setHistories] = useState<Record<string, NodeHistory>>(loadStoredHistories);
  const [beats, setBeats] = useState<Record<string, UptimeBeat[]>>(loadStoredBeats);

  // Filters
  const [nodeFilter, setNodeFilter] = useState<string>("all");
  const [kindFilter, setKindFilter] = useState<ServiceKind | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "stopped" | "issue">("all");
  const [search, setSearch] = useState("");

  // Persistent Inspector selection + live logs
  const [selected, setSelected] = useState<{ nodeId: string; serviceId: string } | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);

  // Modals & Command Palette
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [modalState, setModalState] = useState<{
    open: boolean;
    node: NodeState | null;
    initial: ServiceConfig | null;
    isEdit: boolean;
  }>({ open: false, node: null, initial: null, isEdit: false });

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const selectedRef = useRef<{ nodeId: string; serviceId: string } | null>(null);
  selectedRef.current = selected;

  const pushToast = useCallback((level: ToastItem["level"], title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, level, title, detail }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  const recordTelemetry = useCallback((incoming: NodeState[]) => {
    setHistories((prev) => mergeNodeHistories(prev, incoming));
    setBeats((prev) => mergeServiceBeats(prev, incoming));
  }, []);

  // Resilient WebSocket connection to /ws/ui
  useEffect(() => {
    let disposed = false;
    let timer: number | null = null;
    let backoff = 1000;

    const connect = () => {
      if (disposed) return;
      const ws = new WebSocket(getUiWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        backoff = 1000;
        const cur = selectedRef.current;
        if (cur) {
          ws.send(
            JSON.stringify({
              type: "subscribe_logs",
              node_id: cur.nodeId,
              service_id: cur.serviceId,
              tail: 300,
            })
          );
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "snapshot") {
            const list: NodeState[] = msg.nodes || [];
            setNodes(list);
            setEvents(msg.events || []);
            setRuns(msg.runs || []);
            setAlertChannels(msg.alert_channels || []);
            recordTelemetry(list);
          } else if (msg.type === "node_update" && msg.node) {
            setNodes((prev) => {
              const idx = prev.findIndex((n) => n.node_id === msg.node.node_id);
              if (idx === -1) return [...prev, msg.node];
              const next = prev.slice();
              next[idx] = msg.node;
              return next;
            });
            recordTelemetry([msg.node]);
          } else if (msg.type === "event" && msg.event) {
            setEvents((prev) => [msg.event, ...prev].slice(0, 200));
          } else if (msg.type === "job_run_update" && msg.run) {
            setRuns((prev) => {
              const idx = prev.findIndex((r) => r.run_id === msg.run.run_id);
              if (idx === -1) return [msg.run, ...prev].slice(0, 150);
              const next = prev.slice();
              next[idx] = msg.run;
              return next;
            });
          } else if (msg.type === "alert_channels_update") {
            setAlertChannels(msg.channels || []);
          } else if (msg.type === "log_chunk") {
            const cur = selectedRef.current;
            if (cur && cur.nodeId === msg.node_id && cur.serviceId === msg.service_id) {
              const incoming: LogLine[] = msg.lines || [];
              setLogs((prev) =>
                msg.is_snapshot ? incoming : [...prev, ...incoming].slice(-2000)
              );
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (disposed) return;
        timer = window.setTimeout(connect, backoff);
        backoff = Math.min(8000, Math.round(backoff * 1.5));
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [recordTelemetry]);

  // Auto-select first running service on initial load so right-side terminal is live immediately
  useEffect(() => {
    if (selected || !nodes.length) return;
    for (const n of nodes) {
      const first = n.services.find((s) => s.status === "running") || n.services[0];
      if (first) {
        setSelected({ nodeId: n.node_id, serviceId: first.id });
        break;
      }
    }
  }, [nodes, selected]);

  // Subscribe/unsubscribe logs on selection change
  useEffect(() => {
    const ws = wsRef.current;
    if (!selected) {
      setLogs([]);
      return;
    }
    setLogs([]);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "subscribe_logs",
          node_id: selected.nodeId,
          service_id: selected.serviceId,
          tail: 300,
        })
      );
    } else {
      api
        .getLogs(selected.nodeId, selected.serviceId, 300)
        .then((res) => setLogs(res.lines || []))
        .catch(() => {});
    }

    return () => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(
          JSON.stringify({
            type: "unsubscribe_logs",
            node_id: selected.nodeId,
            service_id: selected.serviceId,
          })
        );
      }
    };
  }, [selected]);

  // Global Ctrl+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const summary = useMemo(() => {
    let totalServices = 0;
    let runningServices = 0;
    let issueServices = 0;
    let onlineNodes = 0;
    let totalConns = 0;
    for (const n of nodes) {
      if (n.online) onlineNodes++;
      for (const s of n.services) {
        totalServices++;
        if (s.status === "running") runningServices++;
        if (["unhealthy", "crashed", "failed"].includes(s.status)) issueServices++;
        totalConns += s.conn_count || 0;
      }
    }
    return {
      totalNodes: nodes.length,
      onlineNodes,
      totalServices,
      runningServices,
      issueServices,
      totalConns,
    };
  }, [nodes]);

  const matrixRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: { node: NodeState; svc: ServiceRuntimeState }[] = [];
    for (const n of nodes) {
      if (nodeFilter !== "all" && n.node_id !== nodeFilter) continue;
      for (const svc of n.services) {
        if (kindFilter !== "all" && svc.kind !== kindFilter) continue;
        if (statusFilter === "running" && svc.status !== "running") continue;
        if (statusFilter === "stopped" && !["stopped", "completed", "offline"].includes(svc.status)) continue;
        if (statusFilter === "issue" && !["unhealthy", "crashed", "failed"].includes(svc.status)) continue;
        if (
          q &&
          !`${n.name} ${n.ip} ${svc.name} ${svc.id} ${svc.group} ${svc.description}`
            .toLowerCase()
            .includes(q)
        ) {
          continue;
        }
        out.push({ node: n, svc });
      }
    }
    return out;
  }, [nodes, nodeFilter, kindFilter, statusFilter, search]);

  const activeNode = useMemo(
    () => (selected ? nodes.find((n) => n.node_id === selected.nodeId) || null : null),
    [nodes, selected]
  );
  const activeService = useMemo(
    () =>
      activeNode && selected
        ? activeNode.services.find((s) => s.id === selected.serviceId) || null
        : null,
    [activeNode, selected]
  );

  // Actions
  const handleServiceAction = async (
    nodeId: string,
    serviceId: string,
    action: "start" | "stop" | "restart" | "run_once"
  ) => {
    const key = `${nodeId}:${serviceId}:${action}`;
    setBusyKey(key);
    try {
      const res = await api.serviceAction(nodeId, serviceId, action);
      pushToast(res.ok ? "success" : "error", res.ok ? "指令执行完成" : "操作未成功", res.message);
    } catch (err) {
      pushToast("error", "操作失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveService = async (nodeId: string, cfg: ServiceConfig, startNow: boolean) => {
    try {
      const res = await api.upsertService(nodeId, cfg, startNow);
      pushToast("success", startNow ? "配置已保存并启动" : "配置已保存（未启动）", res.message);
      setSelected({ nodeId, serviceId: cfg.id });
    } catch (err) {
      pushToast("error", "保存失败", err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleDeleteService = async (nodeId: string, serviceId: string) => {
    try {
      await api.deleteService(nodeId, serviceId);
      if (selected?.nodeId === nodeId && selected?.serviceId === serviceId) {
        setSelected(null);
      }
      pushToast("info", "服务已移除", `${serviceId} 已从节点配置删除`);
    } catch (err) {
      pushToast("error", "删除失败", err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleDeleteNode = async (node: NodeState) => {
    try {
      await api.deleteNode(node.node_id);
      if (nodeFilter === node.node_id) setNodeFilter("all");
      pushToast("info", "已移除离线节点", node.name);
    } catch (err) {
      pushToast("error", "移除失败", err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendTestRpa = async () => {
    try {
      await api.sendTestRpaReport({
        node_id: nodes[0]?.node_id || "win-node-01",
        app_name: "影刀-测试订单回传流程",
        status: "success",
        summary: "模拟回调成功：处理 42 条单据，无异常",
        duration_ms: 8650,
      });
      pushToast("success", "已接收模拟影刀回调", "执行流水和事件流已实时刷新");
    } catch (err) {
      pushToast("error", "回调发送失败", err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveAlertChannel = async (channel: AlertChannelConfig) => {
    try {
      await api.upsertAlertChannel(channel);
      pushToast("success", "告警通道配置已保存", channel.enabled ? "已开启推送" : "保持挂起状态");
    } catch (err) {
      pushToast("error", "保存失败", err instanceof Error ? err.message : String(err));
    }
  };

  const openAddModal = (node: NodeState) => {
    setModalState({ open: true, node, initial: null, isEdit: false });
  };
  const openEditModal = (node: NodeState, svc: ServiceRuntimeState) => {
    setModalState({ open: true, node, initial: svc.config || null, isEdit: true });
  };
  const jumpToService = (nodeId: string, serviceId: string) => {
    setTab("overview");
    setSelected({ nodeId, serviceId });
  };

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>
        <div className="flex h-screen flex-col overflow-hidden bg-[#080A0E] text-[#E8EEF6]">
          {/* TOP 42px COCKPIT COMMAND BAR */}
          <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[#1D2430] bg-[#0E1117] px-3.5">
            {/* Brand + Navigation Tabs */}
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-[3px] border border-[#38BDF8]/40 bg-[#38BDF8]/12">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-3.5 w-3.5 text-[#38BDF8]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
                  </svg>
                </span>
                <span className="font-mono-num text-xs font-bold tracking-wider text-white">
                  PulseDeck
                </span>
                <span className="hidden text-xs text-[#6B778A] sm:inline">服务监控</span>
              </div>

              <div className="h-4 w-px bg-[#1D2430]" />

              <nav className="flex items-center gap-0.5 rounded-[3px] border border-[#1D2430] bg-[#080A0E] p-0.5">
                {(
                  [
                    { id: "overview", label: "服务总览", icon: Layers },
                    { id: "jobs", label: "脚本 / 影刀", icon: Zap, count: runs.length },
                    { id: "events", label: "事件", icon: Clock },
                    { id: "alerts", label: "告警", icon: Bell },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`relative flex items-center gap-1.5 rounded-[2px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                        active ? "text-[#080A0E]" : "text-[#8A96A8] hover:text-zinc-100"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="cockpit-nav-pill"
                          transition={SPRINGS.snappy}
                          className="absolute inset-0 rounded-[2px] bg-[#38BDF8]"
                        />
                      )}
                      <Icon className="relative z-10 h-3 w-3" />
                      <span className="relative z-10">{item.label}</span>
                      {"count" in item && item.count > 0 && (
                        <span
                          className={`font-mono-num relative z-10 rounded-[2px] px-1 text-[9.5px] ${
                            active ? "bg-black/20 text-[#080A0E]" : "bg-[#171E2B] text-[#8A96A8]"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Live Cluster Ticker + Ctrl+K + WS Status */}
            <div className="flex items-center gap-3">
              <div className="font-mono-num hidden items-center gap-3 text-[11px] lg:flex">
                <span className="text-[#8A96A8]">
                  主机{" "}
                  <strong className="text-white">
                    <AnimatedNumber value={summary.onlineNodes} />/{summary.totalNodes}
                  </strong>
                </span>
                <span className="text-[#232B3A]">|</span>
                <span className="text-emerald-400">
                  运行{" "}
                  <strong>
                    <AnimatedNumber value={summary.runningServices} />/{summary.totalServices}
                  </strong>
                </span>
                <span className="text-[#232B3A]">|</span>
                <span className="text-[#38BDF8]">
                  连接 <strong><AnimatedNumber value={summary.totalConns} /></strong>
                </span>
                {summary.issueServices > 0 && (
                  <>
                    <span className="text-[#232B3A]">|</span>
                    <span className="text-rose-400">
                      异常 <strong><AnimatedNumber value={summary.issueServices} /></strong>
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="font-mono-num inline-flex items-center gap-1.5 rounded-[3px] border border-[#242D3D] bg-[#131822] px-2.5 py-1 text-[10.5px] text-[#9AA6B8] transition hover:border-[#38BDF8] hover:text-white"
              >
                <Command className="h-3 w-3 text-[#38BDF8]" />
                <span className="hidden sm:inline">快速搜索</span>
                <kbd className="rounded-[2px] border border-[#2A3446] bg-[#080A0E] px-1 text-[9.5px] text-[#7D8898]">
                  Ctrl K
                </kbd>
              </button>

              <div
                className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] ${
                  connected
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                }`}
              >
                {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                <span>{connected ? "已连接" : "重连中"}</span>
              </div>
            </div>
          </header>

          {/* MAIN WORKSPACE */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <AnimatePresence mode="wait">
              {tab === "overview" && (
                <motion.div
                  key="overview"
                  variants={PAGE_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  {nodes.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center p-8">
                      <div className="max-w-md rounded-[4px] border border-dashed border-[#242D3D] bg-[#0E1117] px-8 py-12 text-center">
                        <Server className="mx-auto h-7 w-7 text-[#38BDF8]" />
                        <h2 className="mt-3 text-sm font-semibold text-white">等待主机上线</h2>
                        <p className="mt-2 text-xs leading-relaxed text-[#7D8898]">
                          中心端已启动。请在各台机器上运行 Agent，连上后这里会自动显示所有主机和服务。
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* TOP STRIP: TUFTE 4-NODE SMALL MULTIPLES */}
                      <div className="grid shrink-0 grid-cols-2 border-b border-[#1D2430] bg-[#0B0E14] lg:grid-cols-4">
                        {nodes.map((node) => {
                          const hist = histories[node.node_id] || {
                            cpu: [node.host?.cpu_percent || 0],
                            mem: [node.host?.mem_percent || 0],
                          };
                          const isFiltered = nodeFilter === node.node_id;
                          const runCnt = node.services.filter((s) => s.status === "running").length;
                          const faultCnt = node.services.filter((s) =>
                            ["unhealthy", "crashed", "failed"].includes(s.status)
                          ).length;

                          return (
                            <div
                              key={node.node_id}
                              onClick={() =>
                                setNodeFilter((prev) => (prev === node.node_id ? "all" : node.node_id))
                              }
                              className={`group relative cursor-pointer border-r border-b border-[#1D2430] px-3 py-2 transition-colors last:border-r-0 lg:border-b-0 ${
                                isFiltered
                                  ? "bg-[#132033]"
                                  : "hover:bg-[#10151F]"
                              }`}
                            >
                              {isFiltered && (
                                <span className="absolute inset-x-0 top-0 h-[2px] bg-[#38BDF8]" />
                              )}

                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                                    {node.online && (
                                      <motion.span
                                        className="absolute h-full w-full rounded-full bg-emerald-400"
                                        animate={{ scale: [1, 2.2], opacity: [0.55, 0] }}
                                        transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
                                      />
                                    )}
                                    <span
                                      className={`relative h-1.5 w-1.5 rounded-full ${
                                        node.online ? "bg-emerald-400" : "bg-rose-500"
                                      }`}
                                    />
                                  </span>
                                  <span className="truncate font-semibold text-zinc-100">{node.name}</span>
                                  <span className="font-mono-num shrink-0 text-[10px] text-[#606C80]">
                                    {nodeShortCode(node)}
                                  </span>
                                </div>

                                <div
                                  className="flex shrink-0 items-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span className="font-mono-num text-[10px] text-[#8A96A8]">
                                    {runCnt}/{node.services.length}
                                    {faultCnt > 0 && (
                                      <span className="ml-1 text-rose-400">(!{faultCnt})</span>
                                    )}
                                  </span>
                                  {node.online ? (
                                    <button
                                      type="button"
                                      onClick={() => openAddModal(node)}
                                      title={`在 ${node.name} 添加服务`}
                                      className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#242D3D] bg-[#131822] px-1.5 py-0.5 text-[10px] text-[#9AA6B8] transition hover:border-[#38BDF8] hover:text-[#38BDF8]"
                                    >
                                      <Plus className="h-2.5 w-2.5" />
                                      <span>添加</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteNode(node)}
                                      title="移除离线节点"
                                      className="inline-flex items-center rounded-[2px] border border-rose-500/30 bg-rose-500/10 p-0.5 text-rose-400 hover:bg-rose-500/20"
                                    >
                                      <Trash2 className="h-2.5 w-2.5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Live Dual Sparkline + Direct Tufte Endpoint Labels */}
                              <div className="mt-1.5 flex items-center gap-2.5">
                                <div className="h-[34px] flex-1">
                                  <Sparkline
                                    data={hist.cpu}
                                    secondaryData={hist.mem}
                                    stroke={node.online ? "#38BDF8" : "#4B5563"}
                                    secondaryStroke={node.online ? "#F59E0B" : "#374151"}
                                    fill={node.online ? "#38BDF8" : "#4B5563"}
                                    width={180}
                                    height={32}
                                    showEndDot={node.online}
                                  />
                                </div>
                                <div className="font-mono-num w-[66px] shrink-0 space-y-0.5 text-right text-[10px] leading-tight">
                                  <div className="text-[#38BDF8]">
                                    CPU {(node.host?.cpu_percent || 0).toFixed(0)}%
                                  </div>
                                  <div className="text-[#F59E0B]">
                                    内存 {(node.host?.mem_percent || 0).toFixed(0)}%
                                  </div>
                                  <div className="text-[#606C80]">
                                    磁盘 {(node.host?.disk_percent || 0).toFixed(0)}%
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* MAIN SPLIT WORKSPACE: LEFT MATRIX (58%) + RIGHT PERSISTENT TERMINAL & EVENTS (42%) */}
                      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
                        {/* LEFT: Ultra-Dense Service Matrix */}
                        <div className="flex min-h-0 min-w-0 flex-[58] flex-col border-b border-[#1D2430] md:border-r md:border-b-0">
                          {/* Matrix Filter Toolbar */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1D2430] bg-[#0F131B] px-3 py-1.5 text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {/* Kind Filter */}
                              <div className="flex items-center rounded-[2px] border border-[#1D2430] bg-[#080A0E] p-[1px] text-[10.5px]">
                                {(
                                  [
                                    { id: "all", label: "全部" },
                                    { id: "web_service", label: "Web" },
                                    { id: "daemon_script", label: "常驻" },
                                    { id: "job_script", label: "脚本" },
                                    { id: "external", label: "外部/Docker/RPA" },
                                  ] as const
                                ).map((k) => {
                                  const active = kindFilter === k.id;
                                  return (
                                    <button
                                      key={k.id}
                                      type="button"
                                      onClick={() => setKindFilter(k.id)}
                                      className={`rounded-[1px] px-2 py-0.5 transition ${
                                        active
                                          ? "bg-[#1A2436] font-medium text-[#38BDF8]"
                                          : "text-[#6B778A] hover:text-zinc-200"
                                      }`}
                                    >
                                      {k.label}
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Status Filter */}
                              <div className="flex items-center rounded-[2px] border border-[#1D2430] bg-[#080A0E] p-[1px] text-[10.5px]">
                                {(
                                  [
                                    { id: "all", label: "全状态" },
                                    { id: "running", label: "运行" },
                                    { id: "stopped", label: "停止" },
                                    { id: "issue", label: "异常" },
                                  ] as const
                                ).map((st) => {
                                  const active = statusFilter === st.id;
                                  return (
                                    <button
                                      key={st.id}
                                      type="button"
                                      onClick={() => setStatusFilter(st.id)}
                                      className={`rounded-[1px] px-2 py-0.5 transition ${
                                        active
                                          ? "bg-[#1A2436] font-medium text-zinc-100"
                                          : "text-[#6B778A] hover:text-zinc-200"
                                      }`}
                                    >
                                      {st.label}
                                    </button>
                                  );
                                })}
                              </div>

                              {nodeFilter !== "all" && (
                                <button
                                  type="button"
                                  onClick={() => setNodeFilter("all")}
                                  className="font-mono-num rounded-[2px] border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-1.5 py-0.5 text-[10px] text-[#38BDF8] hover:bg-[#38BDF8]/20"
                                >
                                  节点: {nodeFilter} ×
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <div className="relative">
                                <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-[#546072]" />
                                <input
                                  value={search}
                                  onChange={(e) => setSearch(e.target.value)}
                                  placeholder="筛选服务..."
                                  className="font-mono-num w-36 rounded-[2px] border border-[#1D2430] bg-[#080A0E] py-0.5 pr-2 pl-6 text-[11px] text-zinc-200 placeholder-[#505B6E] outline-none focus:border-[#38BDF8]"
                                />
                              </div>
                              <span className="font-mono-num text-[10px] text-[#546072]">
                                {matrixRows.length} 行
                              </span>
                            </div>
                          </div>

                          {/* Dense Operations Table */}
                          <div className="flex-1 overflow-y-auto bg-[#0A0D12]">
                            {matrixRows.length === 0 ? (
                              <div className="px-4 py-14 text-center text-xs text-[#5B677B]">
                                当前筛选条件下无匹配服务。
                              </div>
                            ) : (
                              <table className="w-full border-collapse text-left text-[11.5px]">
                                <thead className="sticky top-0 z-10 bg-[#0D1017]">
                                  <tr className="border-b border-[#1D2430] text-[10.5px] font-medium text-[#6B778A]">
                                    <th className="w-8 px-2.5 py-1.5">状态</th>
                                    <th className="w-12 px-1.5 py-1.5">主机</th>
                                    <th className="px-2 py-1.5">服务</th>
                                    <th className="hidden w-[118px] px-2 py-1.5 xl:table-cell">近期状态</th>
                                    <th className="w-14 px-2 py-1.5 text-right">连接数</th>
                                    <th className="w-16 px-2 py-1.5 text-right">延迟</th>
                                    <th className="hidden w-12 px-1.5 py-1.5 text-right lg:table-cell">CPU</th>
                                    <th className="w-16 px-2 py-1.5 text-right">内存</th>
                                    <th className="hidden w-16 px-2 py-1.5 text-right sm:table-cell">运行时长</th>
                                    <th className="w-[108px] px-2.5 py-1.5 text-right">操作</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#141922]">
                                  {matrixRows.map(({ node, svc }) => {
                                    const isSel =
                                      selected?.nodeId === node.node_id && selected?.serviceId === svc.id;
                                    const isRunning = ["running", "unhealthy"].includes(svc.status);
                                    const isBusy =
                                      busyKey?.startsWith(`${node.node_id}:${svc.id}`) ?? false;
                                    const svcBeats = beats[`${node.node_id}:${svc.id}`] || [];

                                    return (
                                      <tr
                                        key={`${node.node_id}:${svc.id}`}
                                        onClick={() =>
                                          setSelected({ nodeId: node.node_id, serviceId: svc.id })
                                        }
                                        className={`group cursor-pointer transition-colors ${
                                          isSel
                                            ? "bg-[#142235] text-white"
                                            : "text-[#CBD5E1] hover:bg-[#111620]"
                                        }`}
                                      >
                                        <td className="relative px-2.5 py-2">
                                          {isSel && (
                                            <span className="absolute inset-y-0 left-0 w-[2px] bg-[#38BDF8]" />
                                          )}
                                          <span
                                            title={svc.status}
                                            className={`inline-block h-2 w-2 rounded-[1px] ${
                                              svc.status === "running"
                                                ? "bg-emerald-400 shadow-[0_0_6px_rgba(34,197,94,0.55)]"
                                                : svc.status === "unhealthy" || svc.status === "starting"
                                                  ? "bg-[#F59E0B]"
                                                  : svc.status === "crashed" || svc.status === "failed"
                                                    ? "bg-rose-500"
                                                    : svc.status === "completed"
                                                      ? "bg-[#38BDF8]"
                                                      : "bg-[#364050]"
                                            }`}
                                          />
                                        </td>

                                        <td className="font-mono-num px-1.5 py-2 text-[10.5px] text-[#7D8898]">
                                          {nodeShortCode(node)}
                                        </td>

                                        <td className="max-w-[230px] px-2 py-2">
                                          <div className="flex items-center gap-1.5">
                                            <span className="truncate font-medium">{svc.name}</span>
                                            <span className="font-mono-num shrink-0 rounded-[2px] bg-white/[0.04] px-1 py-0.2 text-[9.5px] text-[#6B778A]">
                                              {svc.group}
                                            </span>
                                            {svc.kind === "job_script" && svc.config?.schedule_cron && (
                                              <span className="font-mono-num shrink-0 rounded-[2px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-1 py-0.2 text-[9.5px] text-[#F59E0B]">
                                                {formatScheduleLabel(svc.config.schedule_cron)}
                                              </span>
                                            )}
                                          </div>
                                          {svc.last_error && (
                                            <div className="font-mono-num mt-0.5 truncate text-[10px] text-rose-400/90">
                                              {svc.last_error}
                                            </div>
                                          )}
                                        </td>

                                        <td className="hidden px-2 py-2 xl:table-cell">
                                          <InlineHeartbeat beats={svcBeats} />
                                        </td>

                                        <td className="px-2 py-2 text-right">
                                          <ConnBadge svc={svc} />
                                        </td>

                                        <td className="font-mono-num px-2 py-2 text-right text-[10.5px]">
                                          {svc.health?.state === "healthy" ? (
                                            <span className="text-emerald-400">
                                              {svc.health.latency_ms != null
                                                ? `${svc.health.latency_ms}ms`
                                                : "OK"}
                                            </span>
                                          ) : svc.health?.state === "unhealthy" ? (
                                            <span className="text-[#F59E0B]" title={svc.health.message}>
                                              ERR
                                            </span>
                                          ) : (
                                            <span className="text-[#454F61]">—</span>
                                          )}
                                        </td>

                                        <td className="font-mono-num hidden px-1.5 py-2 text-right text-[10.5px] text-[#8A96A8] lg:table-cell">
                                          {isRunning ? `${svc.cpu_percent.toFixed(0)}%` : "—"}
                                        </td>

                                        <td className="font-mono-num px-2 py-2 text-right text-[10.5px] text-[#A8B4C6]">
                                          {isRunning ? formatMemory(svc.memory_mb) : "—"}
                                        </td>

                                        <td className="font-mono-num hidden px-2 py-2 text-right text-[10.5px] text-[#6B778A] sm:table-cell">
                                          {isRunning ? formatDuration(svc.uptime_sec) : "—"}
                                        </td>

                                        <td
                                          className="px-2.5 py-2 text-right"
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          <div className="inline-flex items-center gap-1">
                                            {svc.kind === "job_script" ? (
                                              <button
                                                type="button"
                                                disabled={!node.online || isBusy}
                                                onClick={() =>
                                                  handleServiceAction(node.node_id, svc.id, "run_once")
                                                }
                                                title="立即运行"
                                                className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-1.5 text-[10px] text-[#38BDF8] hover:bg-[#38BDF8]/22 disabled:opacity-30"
                                              >
                                                {isBusy ? (
                                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                                ) : (
                                                  <Play className="h-2.5 w-2.5 fill-current" />
                                                )}
                                                <span>运行</span>
                                              </button>
                                            ) : isRunning ? (
                                              <>
                                                <button
                                                  type="button"
                                                  disabled={!node.online || isBusy}
                                                  onClick={() =>
                                                    handleServiceAction(node.node_id, svc.id, "restart")
                                                  }
                                                  title="重启"
                                                  className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#242D3D] bg-[#121722] text-[#9AA6B8] hover:border-[#F59E0B] hover:text-[#F59E0B] disabled:opacity-30"
                                                >
                                                  <RotateCw
                                                    className={`h-2.5 w-2.5 ${isBusy ? "animate-spin" : ""}`}
                                                  />
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={!node.online || isBusy}
                                                  onClick={() =>
                                                    handleServiceAction(node.node_id, svc.id, "stop")
                                                  }
                                                  title="停止"
                                                  className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#242D3D] bg-[#121722] text-[#9AA6B8] hover:border-rose-500 hover:text-rose-400 disabled:opacity-30"
                                                >
                                                  <Square className="h-2.5 w-2.5 fill-current" />
                                                </button>
                                              </>
                                            ) : (
                                              <button
                                                type="button"
                                                disabled={!node.online || isBusy}
                                                onClick={() =>
                                                  handleServiceAction(node.node_id, svc.id, "start")
                                                }
                                                title="启动"
                                                className="inline-flex h-6 items-center gap-0.5 rounded-[2px] border border-emerald-500/40 bg-emerald-500/12 px-1.5 text-[10px] text-emerald-300 hover:bg-emerald-500/22 disabled:opacity-30"
                                              >
                                                {isBusy ? (
                                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                                ) : (
                                                  <Play className="h-2.5 w-2.5 fill-current" />
                                                )}
                                                <span>启动</span>
                                              </button>
                                            )}

                                            {node.online && (
                                              <button
                                                type="button"
                                                onClick={() => openEditModal(node, svc)}
                                                title="配置"
                                                className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-transparent text-[#5B677B] hover:border-[#242D3D] hover:bg-[#121722] hover:text-zinc-200"
                                              >
                                                <Settings2 className="h-3 w-3" />
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            )}
                          </div>
                        </div>

                        {/* RIGHT: Persistent Live Terminal + Live EventBus Feed */}
                        <div className="flex min-h-[300px] min-w-0 flex-[42] flex-col md:min-h-0">
                          <CockpitInspector
                            node={activeNode}
                            service={activeService}
                            logs={logs}
                            events={events}
                            busy={Boolean(
                              selected && busyKey?.startsWith(`${selected.nodeId}:${selected.serviceId}`)
                            )}
                            onClearLogs={() => setLogs([])}
                            onAction={handleServiceAction}
                            onEditConfig={openEditModal}
                            onSelectFromEvent={(nid, sid) => setSelected({ nodeId: nid, serviceId: sid })}
                          />
                        </div>
                      </div>
                    </>
                  )}
                </motion.div>
              )}

              {tab === "jobs" && (
                <JobsRpaView
                  key="jobs"
                  nodes={nodes}
                  runs={runs}
                  busyKey={busyKey}
                  onRunJob={(nid, sid) => handleServiceAction(nid, sid, "run_once")}
                  onInspectJob={jumpToService}
                  onEditJob={openEditModal}
                  onSendTestRpa={handleSendTestRpa}
                />
              )}

              {tab === "events" && (
                <EventsTimeline
                  key="events"
                  events={events}
                  onJumpToService={jumpToService}
                />
              )}

              {tab === "alerts" && (
                <AlertsView
                  key="alerts"
                  channels={alertChannels}
                  onSaveChannel={handleSaveAlertChannel}
                />
              )}
            </AnimatePresence>
          </div>

          {/* Modals & Overlays */}
          <CommandPalette
            open={paletteOpen}
            nodes={nodes}
            onClose={() => setPaletteOpen(false)}
            onSelectService={(nid, sid) => setSelected({ nodeId: nid, serviceId: sid })}
            onAction={handleServiceAction}
            onAddService={openAddModal}
            onSwitchTab={setTab}
          />

          <ServiceConfigModal
            open={modalState.open}
            node={modalState.node}
            initial={modalState.initial}
            isEdit={modalState.isEdit}
            onClose={() => setModalState((s) => ({ ...s, open: false }))}
            onSave={handleSaveService}
            onDelete={handleDeleteService}
          />

          <ToastStack
            toasts={toasts}
            onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
          />
        </div>
      </LayoutGroup>
    </MotionConfig>
  );
}
