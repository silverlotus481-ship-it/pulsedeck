import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "motion/react";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { ServiceDrawer } from "../components/ServiceDrawer";
import { ToastStack } from "../components/ToastStack";
import { api, getUiWebSocketUrl } from "../lib/api";
import { SPRINGS } from "../lib/motion";
import type { LogLine, MonitorEvent, NodeState, ToastItem } from "../types";
import { CommandPalette } from "./CommandPalette";
import {
  seedHistory,
  seedUptimeBeats,
  serviceBeatState,
  type NodeHistory,
  type UptimeBeat,
} from "./demoData";
import { StyleBraun } from "./StyleBraun";
import { StyleCockpit } from "./StyleCockpit";
import { StyleLinear } from "./StyleLinear";

type StyleKey = "linear" | "braun" | "cockpit";

const STYLE_OPTIONS: { id: StyleKey; keyHint: string; title: string; subtitle: string }[] = [
  { id: "linear", keyHint: "1", title: "方向 A · Linear 静奢暗黑", subtitle: "拓扑光脉 + 30格心跳 + 镜面追光" },
  { id: "braun", keyHint: "2", title: "方向 B · Braun 德系实体仪", subtitle: "暖岩灰机身 + 博朗橙 + 示波器" },
  { id: "cockpit", keyHint: "3", title: "方向 C · 战情高密分屏", subtitle: "4机矩阵 + 右侧常驻终端" },
];

export default function DemoApp() {
  const [style, setStyle] = useState<StyleKey>(() => {
    const hash = window.location.hash.replace("#", "");
    if (hash === "braun" || hash === "cockpit" || hash === "linear") return hash;
    return "linear";
  });
  const [dockMinimized, setDockMinimized] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [nodes, setNodes] = useState<NodeState[]>([]);
  const [events, setEvents] = useState<MonitorEvent[]>([]);
  const [histories, setHistories] = useState<Record<string, NodeHistory>>({});
  const [beats, setBeats] = useState<Record<string, UptimeBeat[]>>({});

  // Selected service for Drawer (A/B) or Right Split Terminal (C)
  const [selected, setSelected] = useState<{ nodeId: string; serviceId: string } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const selectedRef = useRef<{ nodeId: string; serviceId: string } | null>(null);
  selectedRef.current = selected;

  const pushToast = useCallback((level: ToastItem["level"], title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, level, title, detail }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3500);
  }, []);

  const ingestNodes = useCallback((incoming: NodeState[]) => {
    setHistories((prev) => {
      const next = { ...prev };
      for (const n of incoming) {
        const cpu = Number((n.host.cpu_percent || 0).toFixed(1));
        const mem = Number((n.host.mem_percent || 0).toFixed(1));
        if (!next[n.node_id]) {
          next[n.node_id] = seedHistory(cpu, mem, 32);
        } else {
          next[n.node_id] = {
            cpu: [...next[n.node_id].cpu.slice(-31), cpu],
            mem: [...next[n.node_id].mem.slice(-31), mem],
          };
        }
      }
      return next;
    });

    setBeats((prev) => {
      const next = { ...prev };
      const now = Date.now() / 1000;
      for (const n of incoming) {
        for (const s of n.services) {
          const k = `${n.node_id}:${s.id}`;
          if (!next[k]) {
            next[k] = seedUptimeBeats(s, 28);
          } else {
            next[k] = [
              ...next[k].slice(-27),
              {
                ts: now,
                state: serviceBeatState(s),
                latencyMs: s.health?.latency_ms ?? null,
              },
            ];
          }
        }
      }
      return next;
    });
  }, []);

  // Connect live to real Center Server WebSocket (/ws/ui)
  useEffect(() => {
    let disposed = false;
    let timer: number | null = null;

    const connect = () => {
      if (disposed) return;
      const ws = new WebSocket(getUiWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        const cur = selectedRef.current;
        if (cur) {
          ws.send(
            JSON.stringify({
              type: "subscribe_logs",
              node_id: cur.nodeId,
              service_id: cur.serviceId,
              tail: 240,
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
            ingestNodes(list);
          } else if (msg.type === "node_update" && msg.node) {
            setNodes((prev) => {
              const idx = prev.findIndex((n) => n.node_id === msg.node.node_id);
              if (idx === -1) return [...prev, msg.node];
              const copy = prev.slice();
              copy[idx] = msg.node;
              return copy;
            });
            ingestNodes([msg.node]);
          } else if (msg.type === "event" && msg.event) {
            setEvents((prev) => [msg.event, ...prev].slice(0, 120));
          } else if (msg.type === "log_chunk") {
            const cur = selectedRef.current;
            if (cur && cur.nodeId === msg.node_id && cur.serviceId === msg.service_id) {
              const incoming: LogLine[] = msg.lines || [];
              setLogs((prev) =>
                msg.is_snapshot ? incoming : [...prev, ...incoming].slice(-1200)
              );
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!disposed) timer = window.setTimeout(connect, 2000);
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [ingestNodes]);

  // Subscribe logs whenever selected service changes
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
          tail: 240,
        })
      );
    } else {
      api
        .getLogs(selected.nodeId, selected.serviceId, 240)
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

  // Global keyboard shortcuts: Ctrl+K for command palette, 1/2/3 for styles
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || paletteOpen) return;
      if (e.key === "1") setStyle("linear");
      else if (e.key === "2") setStyle("braun");
      else if (e.key === "3") setStyle("cockpit");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen]);

  useEffect(() => {
    window.history.replaceState(null, "", `#${style}`);
  }, [style]);

  const handleAction = async (
    nodeId: string,
    serviceId: string,
    action: "start" | "stop" | "restart" | "run_once"
  ) => {
    const key = `${nodeId}:${serviceId}:${action}`;
    setBusyKey(key);
    try {
      const res = await api.serviceAction(nodeId, serviceId, action);
      pushToast(res.ok ? "success" : "error", res.ok ? "操作已执行" : "操作未成功", res.message);
    } catch (err) {
      pushToast("error", "操作失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleInspectForDrawer = (nodeId: string, serviceId: string) => {
    setSelected({ nodeId, serviceId });
    if (style !== "cockpit") setDrawerOpen(true);
  };

  const activeDrawerNode = useMemo(
    () => (selected ? nodes.find((n) => n.node_id === selected.nodeId) || null : null),
    [selected, nodes]
  );
  const activeDrawerService = useMemo(
    () =>
      activeDrawerNode && selected
        ? activeDrawerNode.services.find((s) => s.id === selected.serviceId) || null
        : null,
    [activeDrawerNode, selected]
  );

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>
        <AnimatePresence mode="wait">
          {style === "linear" && (
            <motion.div
              key="linear"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
            >
              <StyleLinear
                nodes={nodes}
                histories={histories}
                beats={beats}
                busyKey={busyKey}
                onInspect={handleInspectForDrawer}
                onAction={handleAction}
                onOpenPalette={() => setPaletteOpen(true)}
              />
            </motion.div>
          )}

          {style === "braun" && (
            <motion.div
              key="braun"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <StyleBraun
                nodes={nodes}
                histories={histories}
                beats={beats}
                busyKey={busyKey}
                onInspect={handleInspectForDrawer}
                onAction={handleAction}
                onOpenPalette={() => setPaletteOpen(true)}
              />
            </motion.div>
          )}

          {style === "cockpit" && (
            <motion.div
              key="cockpit"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <StyleCockpit
                nodes={nodes}
                events={events}
                histories={histories}
                beats={beats}
                selected={selected}
                liveLogs={logs}
                busyKey={busyKey}
                onSelectService={(nid, sid) => setSelected({ nodeId: nid, serviceId: sid })}
                onAction={handleAction}
                onOpenPalette={() => setPaletteOpen(true)}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Live Drawer for Direction A & B */}
        <ServiceDrawer
          open={drawerOpen && style !== "cockpit" && Boolean(activeDrawerNode && activeDrawerService)}
          node={activeDrawerNode}
          service={activeDrawerService}
          logs={logs}
          busy={Boolean(selected && busyKey?.startsWith(`${selected.nodeId}:${selected.serviceId}`))}
          onClose={() => setDrawerOpen(false)}
          onClearLogs={() => setLogs([])}
          onAction={handleAction}
          onEditConfig={() => {
            window.location.href = "/";
          }}
        />

        {/* Global Ctrl+K Command Palette */}
        <CommandPalette
          open={paletteOpen}
          light={style === "braun"}
          nodes={nodes}
          onClose={() => setPaletteOpen(false)}
          onInspect={handleInspectForDrawer}
          onAction={handleAction}
          onSelectStyle={setStyle}
        />

        {/* Floating Style Switcher Dock (Bottom Center) */}
        <div className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2">
          {dockMinimized ? (
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => setDockMinimized(false)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#12141B]/95 px-3.5 py-2 text-xs font-medium text-zinc-200 shadow-2xl backdrop-blur-xl hover:border-white/30"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>切换预览风格 (1/2/3)</span>
            </motion.button>
          ) : (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={SPRINGS.smooth}
              className="flex items-center gap-1.5 rounded-2xl border border-white/14 bg-[#101218]/92 p-1.5 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.85)] backdrop-blur-xl"
            >
              <a
                href="/"
                className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] text-zinc-400 transition hover:bg-white/[0.06] hover:text-white"
                title="返回当前主面板"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">原版</span>
              </a>

              <div className="h-5 w-px bg-white/10" />

              {STYLE_OPTIONS.map((opt) => {
                const active = style === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStyle(opt.id)}
                    className={`relative rounded-xl px-3 py-1.5 text-left transition-colors ${
                      active ? "text-white" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="demo-style-pill"
                        transition={SPRINGS.snappy}
                        className="absolute inset-0 rounded-xl border border-white/15 bg-white/[0.11]"
                      />
                    )}
                    <div className="relative z-10 flex items-center gap-1.5">
                      <kbd className="font-mono-num rounded bg-black/40 px-1 py-0.5 text-[9px] text-zinc-300">
                        {opt.keyHint}
                      </kbd>
                      <span className="whitespace-nowrap text-[11.5px] font-medium">{opt.title}</span>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setDockMinimized(true)}
                title="收起底部切换条"
                className="rounded-xl p-1.5 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </div>

        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </LayoutGroup>
    </MotionConfig>
  );
}
