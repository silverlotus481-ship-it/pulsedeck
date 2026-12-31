import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  Check,
  Copy,
  Download,
  Eraser,
  Pause,
  Play,
  RotateCw,
  Search,
  Settings2,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { parseAnsi, stripAnsi } from "../lib/ansi";
import { formatClock, formatDuration, formatMemory } from "../lib/api";
import { SPRINGS, TACTILE_BUTTON } from "../lib/motion";
import type { LogLine, NodeState, ServiceRuntimeState } from "../types";
import { AnimatedNumber } from "./AnimatedNumber";
import { StatusPulse } from "./StatusPulse";

interface ServiceDrawerProps {
  open: boolean;
  node: NodeState | null;
  service: ServiceRuntimeState | null;
  logs: LogLine[];
  busy: boolean;
  onClose: () => void;
  onClearLogs: () => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onEditConfig: (node: NodeState, service: ServiceRuntimeState) => void;
}

type DrawerTab = "terminal" | "metrics" | "config";

export function ServiceDrawer({
  open,
  node,
  service,
  logs,
  busy,
  onClose,
  onClearLogs,
  onAction,
  onEditConfig,
}: ServiceDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>("terminal");
  const [autoScroll, setAutoScroll] = useState(true);
  const [search, setSearch] = useState("");
  const [streamFilter, setStreamFilter] = useState<"all" | "stdout" | "stderr" | "system">("all");
  const [copied, setCopied] = useState(false);
  const termRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((line) => {
      if (streamFilter !== "all" && line.stream !== streamFilter) return false;
      if (q && !stripAnsi(line.text).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, search, streamFilter]);

  useEffect(() => {
    if (!autoScroll || tab !== "terminal" || !termRef.current) return;
    termRef.current.scrollTop = termRef.current.scrollHeight;
  }, [filteredLogs, autoScroll, tab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleCopy = async () => {
    const text = filteredLogs
      .map((l) => `[${formatClock(l.ts)}] [${l.stream}] ${stripAnsi(l.text)}`)
      .join("\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownload = () => {
    if (!service || !node) return;
    const text = logs
      .map((l) => `[${formatClock(l.ts)}] [${l.stream}] ${stripAnsi(l.text)}`)
      .join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${node.node_id}-${service.id}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isRunning = service ? ["running", "unhealthy"].includes(service.status) : false;

  return (
    <AnimatePresence>
      {open && node && service && (
        <div className="fixed inset-0 z-40 flex justify-end">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
          />

          {/* Slide-over Panel */}
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={SPRINGS.smooth}
            className="relative z-10 flex h-full w-full max-w-[780px] flex-col border-l border-white/10 bg-[#0D0F14] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] bg-[#11141B] px-6 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="truncate text-base font-semibold text-white">{service.name}</h3>
                  <StatusPulse status={service.status} />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>{node.name}</span>
                  <span className="font-mono-num text-zinc-500">({node.ip})</span>
                  <span className="text-zinc-700">/</span>
                  <span className="font-mono-num text-zinc-400">{service.id}</span>
                  {service.pid && (
                    <>
                      <span className="text-zinc-700">/</span>
                      <span className="font-mono-num text-zinc-300">PID {service.pid}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {service.kind === "job_script" ? (
                  <motion.button
                    type="button"
                    disabled={!node.online || busy}
                    {...TACTILE_BUTTON}
                    onClick={() => onAction(node.node_id, service.id, "run_once")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E2FE52] px-3 py-1.5 text-xs font-semibold text-[#090A0D] transition hover:brightness-95 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>立即运行</span>
                  </motion.button>
                ) : (
                  <>
                    {!isRunning ? (
                      <motion.button
                        type="button"
                        disabled={!node.online || busy}
                        {...TACTILE_BUTTON}
                        onClick={() => onAction(node.node_id, service.id, "start")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>启动</span>
                      </motion.button>
                    ) : (
                      <>
                        <motion.button
                          type="button"
                          disabled={!node.online || busy}
                          {...TACTILE_BUTTON}
                          onClick={() => onAction(node.node_id, service.id, "restart")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/12 px-3 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-400/20 disabled:opacity-40"
                        >
                          <RotateCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                          <span>重启</span>
                        </motion.button>
                        <motion.button
                          type="button"
                          disabled={!node.online || busy}
                          {...TACTILE_BUTTON}
                          onClick={() => onAction(node.node_id, service.id, "stop")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/12 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
                        >
                          <Square className="h-3.5 w-3.5 fill-current" />
                          <span>停止</span>
                        </motion.button>
                      </>
                    )}
                  </>
                )}

                {node.online && (
                  <motion.button
                    type="button"
                    {...TACTILE_BUTTON}
                    onClick={() => onEditConfig(node, service)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
                    title="编辑配置"
                  >
                    <Settings2 className="h-4 w-4" />
                  </motion.button>
                )}

                <motion.button
                  type="button"
                  {...TACTILE_BUTTON}
                  onClick={onClose}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </motion.button>
              </div>
            </div>

            {/* Sub-tabs with shared layoutId underline */}
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#0F1218] px-6">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "terminal", label: "实时控制台日志", icon: Terminal },
                    { id: "metrics", label: "探活与运行指标", icon: Activity },
                    { id: "config", label: "服务配置", icon: Settings2 },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`relative flex items-center gap-1.5 px-3.5 py-3 text-xs font-medium transition-colors ${
                        active ? "text-[#E2FE52]" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{item.label}</span>
                      {active && (
                        <motion.span
                          layoutId="drawer-tab-underline"
                          transition={SPRINGS.snappy}
                          className="absolute right-2 bottom-0 left-2 h-[2px] rounded-full bg-[#E2FE52]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="font-mono-num text-[11px] text-zinc-500">
                缓冲 {logs.length} 行
              </div>
            </div>

            {/* Body */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {tab === "terminal" && (
                <>
                  {/* Terminal Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0B0D12] px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="过滤日志关键词..."
                          className="w-44 rounded-lg border border-white/10 bg-[#13161F] py-1 pr-2.5 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#E2FE52]/50"
                        />
                      </div>

                      <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#13161F] p-0.5 text-[11px]">
                        {(["all", "stdout", "stderr", "system"] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setStreamFilter(st)}
                            className={`rounded-md px-2 py-0.5 transition ${
                              streamFilter === st
                                ? "bg-white/12 font-medium text-white"
                                : "text-zinc-500 hover:text-zinc-300"
                            }`}
                          >
                            {st === "all" ? "全部" : st}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAutoScroll((v) => !v)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          autoScroll
                            ? "border-[#E2FE52]/30 bg-[#E2FE52]/10 text-[#E2FE52]"
                            : "border-white/10 bg-white/[0.04] text-zinc-400"
                        }`}
                      >
                        {autoScroll ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                        <span>{autoScroll ? "跟随滚屏" : "已暂停"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white"
                        title="复制当前日志"
                      >
                        {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownload}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white"
                        title="下载日志文件"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={onClearLogs}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 hover:text-rose-300"
                        title="清屏（仅清空当前视图）"
                      >
                        <Eraser className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Live Terminal Viewport */}
                  <div
                    ref={termRef}
                    className="font-mono-num flex-1 overflow-y-auto bg-[#07080B] px-4 py-3 text-[12px] leading-[1.6] text-zinc-200"
                  >
                    {filteredLogs.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-zinc-500">
                        <Terminal className="h-6 w-6 text-zinc-700" />
                        <span>
                          {logs.length === 0
                            ? "等待控制台日志输出..."
                            : "当前过滤条件无匹配日志行"}
                        </span>
                      </div>
                    ) : (
                      filteredLogs.map((line, idx) => {
                        const segments = parseAnsi(line.text);
                        const streamTone =
                          line.stream === "stderr"
                            ? "text-rose-400"
                            : line.stream === "system"
                              ? "text-[#E2FE52]/85"
                              : "text-zinc-500";
                        return (
                          <div
                            key={`${line.ts}-${idx}`}
                            className="flex gap-2.5 rounded px-1 py-[1px] hover:bg-white/[0.03]"
                          >
                            <span className="shrink-0 select-none text-[11px] text-zinc-600">
                              {formatClock(line.ts)}
                            </span>
                            <span className={`w-11 shrink-0 select-none text-[10px] uppercase ${streamTone}`}>
                              {line.stream === "stdout"
                                ? "OUT"
                                : line.stream === "stderr"
                                  ? "ERR"
                                  : "SYS"}
                            </span>
                            <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                              {segments.map((seg, si) => (
                                <span
                                  key={si}
                                  style={{
                                    color:
                                      seg.color ||
                                      (line.stream === "stderr"
                                        ? "#FDA4AF"
                                        : line.stream === "system"
                                          ? "#D4F95B"
                                          : undefined),
                                    fontWeight: seg.bold ? 600 : undefined,
                                    opacity: seg.dim ? 0.65 : undefined,
                                  }}
                                >
                                  {seg.text}
                                </span>
                              ))}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}

              {tab === "metrics" && (
                <div className="flex-1 space-y-5 overflow-y-auto p-6">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-white/[0.07] bg-[#12151D] p-4">
                      <div className="text-[11px] text-zinc-500">CPU 占用</div>
                      <div className="mt-1.5 text-xl font-semibold text-white">
                        <AnimatedNumber value={service.cpu_percent} decimals={1} suffix="%" />
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#12151D] p-4">
                      <div className="text-[11px] text-zinc-500">内存占用 (RSS)</div>
                      <div className="font-mono-num mt-1.5 text-xl font-semibold text-white">
                        {formatMemory(service.memory_mb)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#12151D] p-4">
                      <div className="text-[11px] text-zinc-500">运行时长</div>
                      <div className="font-mono-num mt-1.5 text-xl font-semibold text-white">
                        {formatDuration(service.uptime_sec)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#12151D] p-4">
                      <div className="text-[11px] text-zinc-500">自愈重启次数</div>
                      <div className="mt-1.5 text-xl font-semibold text-white">
                        <AnimatedNumber value={service.restart_count} />
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#12151D] p-5">
                    <div className="text-xs font-semibold text-zinc-200">健康探活详情</div>
                    <div className="mt-3 grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-zinc-500">探活状态：</span>
                        <span className="font-medium text-zinc-200">{service.health.state}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500">探测延迟：</span>
                        <span className="font-mono-num text-zinc-200">
                          {service.health.latency_ms !== null ? `${service.health.latency_ms} ms` : "—"}
                        </span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-zinc-500">返回信息：</span>
                        <span className="font-mono-num text-zinc-300">
                          {service.health.message || "未配置或尚未触发"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {service.last_error && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                      <div className="font-semibold text-rose-300">最近错误</div>
                      <div className="font-mono-num mt-1">{service.last_error}</div>
                    </div>
                  )}
                </div>
              )}

              {tab === "config" && (
                <div className="flex-1 overflow-y-auto p-6">
                  <pre className="font-mono-num overflow-x-auto rounded-xl border border-white/[0.08] bg-[#07080B] p-4 text-xs leading-relaxed text-zinc-300">
                    {JSON.stringify(service.config || {}, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
