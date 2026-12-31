import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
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
} from "lucide-react";
import { parseAnsi, stripAnsi } from "../lib/ansi";
import { formatClock, formatDuration, formatMemory } from "../lib/api";
import { SPRINGS } from "../lib/motion";
import { nodeShortCode } from "../lib/telemetryStore";
import type { LogLine, MonitorEvent, NodeState, ServiceRuntimeState } from "../types";

interface CockpitInspectorProps {
  node: NodeState | null;
  service: ServiceRuntimeState | null;
  logs: LogLine[];
  events: MonitorEvent[];
  busy: boolean;
  onClearLogs: () => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onEditConfig: (node: NodeState, service: ServiceRuntimeState) => void;
  onSelectFromEvent: (nodeId: string, serviceId: string) => void;
}

export function CockpitInspector({
  node,
  service,
  logs,
  events,
  busy,
  onClearLogs,
  onAction,
  onEditConfig,
  onSelectFromEvent,
}: CockpitInspectorProps) {
  const [subTab, setSubTab] = useState<"terminal" | "spec">("terminal");
  const [autoScroll, setAutoScroll] = useState(true);
  const [search, setSearch] = useState("");
  const [streamFilter, setStreamFilter] = useState<"all" | "stdout" | "stderr" | "system">("all");
  const [copied, setCopied] = useState(false);
  const [eventsCollapsed, setEventsCollapsed] = useState(false);
  const termRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (streamFilter !== "all" && l.stream !== streamFilter) return false;
      if (q && !stripAnsi(l.text).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, search, streamFilter]);

  useEffect(() => {
    if (!autoScroll || subTab !== "terminal" || !termRef.current) return;
    termRef.current.scrollTop = termRef.current.scrollHeight;
  }, [filteredLogs, autoScroll, subTab]);

  const handleCopy = async () => {
    const txt = filteredLogs
      .map((l) => `[${formatClock(l.ts)}] [${l.stream}] ${stripAnsi(l.text)}`)
      .join("\n");
    await navigator.clipboard.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    if (!node || !service) return;
    const txt = logs
      .map((l) => `[${formatClock(l.ts)}] [${l.stream}] ${stripAnsi(l.text)}`)
      .join("\n");
    const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${node.node_id}-${service.id}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isRunning = service ? ["running", "unhealthy"].includes(service.status) : false;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#080A0E]">
      {/* TOP: Live Service Terminal / Inspector */}
      <div className={`flex min-h-0 flex-col border-b border-[#1D2430] ${eventsCollapsed ? "flex-1" : "flex-[65]"}`}>
        {/* Inspector Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1D2430] bg-[#0F131B] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Terminal className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
            {node && service ? (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-semibold text-white">{service.name}</span>
                  <span className="font-mono-num rounded-[2px] border border-[#242D3D] bg-[#080A0E] px-1.5 py-0.5 text-[10px] text-[#8A96A8]">
                    {nodeShortCode(node)}
                  </span>
                  <span
                    className={`text-[11px] ${
                      service.status === "running"
                        ? "text-emerald-400"
                        : service.status === "unhealthy"
                          ? "text-[#F59E0B]"
                          : service.status === "crashed" || service.status === "failed"
                            ? "text-rose-400"
                            : "text-[#6B778A]"
                    }`}
                  >
                    {service.status === "running"
                      ? "运行中"
                      : service.status === "stopped"
                        ? "已停止"
                        : service.status === "unhealthy"
                          ? "检查异常"
                          : service.status === "crashed"
                            ? "已崩溃"
                            : service.status === "completed"
                              ? "已完成"
                              : service.status === "failed"
                                ? "执行失败"
                                : service.status === "offline"
                                  ? "已离线"
                                  : "启动中"}
                  </span>
                  {service.pid && (
                    <span className="font-mono-num hidden text-[10px] text-[#606C80] sm:inline">
                      PID {service.pid}
                    </span>
                  )}
                  {(service.listen_ports?.length || 0) > 0 && (
                    <span
                      className={`font-mono-num rounded-[2px] border px-1.5 py-0.2 text-[10px] ${
                        (service.conn_count || 0) > 0
                          ? "border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#38BDF8]"
                          : "border-[#1D2430] bg-[#080A0E] text-[#6B778A]"
                      }`}
                      title={
                        service.conn_peers?.length
                          ? service.conn_peers.map((p) => `${p.ip} (×${p.count})`).join(", ")
                          : "当前无人连接"
                      }
                    >
                      {service.conn_count || 0} 个连接
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <span className="text-xs text-[#606C80]">点击左侧任意服务查看实时日志</span>
            )}
          </div>

          {node && service && (
            <div className="flex shrink-0 items-center gap-1">
              {service.kind === "job_script" ? (
                <button
                  type="button"
                  disabled={!node.online || busy}
                  onClick={() => onAction(node.node_id, service.id, "run_once")}
                  className="inline-flex h-6 items-center gap-1 rounded-[2px] bg-[#38BDF8] px-2 text-[10.5px] font-semibold text-[#080A0E] disabled:opacity-35"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  <span>运行</span>
                </button>
              ) : isRunning ? (
                <>
                  <button
                    type="button"
                    disabled={!node.online || busy}
                    onClick={() => onAction(node.node_id, service.id, "restart")}
                    title="重启服务"
                    className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#263042] bg-[#131924] px-2 text-[10.5px] text-[#C9D3E2] hover:border-[#F59E0B] hover:text-[#F59E0B] disabled:opacity-35"
                  >
                    <RotateCw className={`h-2.5 w-2.5 ${busy ? "animate-spin" : ""}`} />
                    <span>重启</span>
                  </button>
                  <button
                    type="button"
                    disabled={!node.online || busy}
                    onClick={() => onAction(node.node_id, service.id, "stop")}
                    title="停止服务"
                    className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#263042] bg-[#131924] px-2 text-[10.5px] text-[#C9D3E2] hover:border-rose-500 hover:text-rose-400 disabled:opacity-35"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>停止</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={!node.online || busy}
                  onClick={() => onAction(node.node_id, service.id, "start")}
                  title="启动服务"
                  className="inline-flex h-6 items-center gap-1 rounded-[2px] bg-emerald-500 px-2 text-[10.5px] font-semibold text-[#080A0E] disabled:opacity-35"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  <span>启动</span>
                </button>
              )}

              {node.online && (
                <button
                  type="button"
                  onClick={() => onEditConfig(node, service)}
                  title="编辑配置"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#263042] bg-[#131924] text-[#8A96A8] hover:border-[#38BDF8] hover:text-[#38BDF8]"
                >
                  <Settings2 className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sub-tab & Terminal Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#19202C] bg-[#0B0E14] px-3 py-1.5">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "terminal", label: "实时日志", icon: Terminal },
                { id: "spec", label: "详情与配置", icon: Activity },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = subTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSubTab(item.id)}
                  className={`relative inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    active ? "text-[#38BDF8]" : "text-[#6B778A] hover:text-zinc-200"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="inspector-subtab"
                      transition={SPRINGS.snappy}
                      className="absolute inset-0 rounded-[2px] border border-[#38BDF8]/35 bg-[#38BDF8]/10"
                    />
                  )}
                  <Icon className="relative z-10 h-3 w-3" />
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </div>

          {subTab === "terminal" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2 h-2.5 w-2.5 -translate-y-1/2 text-[#546072]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="过滤日志..."
                  className="font-mono-num w-28 rounded-[2px] border border-[#1D2430] bg-[#080A0E] py-0.5 pr-1.5 pl-6 text-[10.5px] text-zinc-200 placeholder-[#505B6E] outline-none focus:border-[#38BDF8]"
                />
              </div>

              <div className="flex items-center rounded-[2px] border border-[#1D2430] bg-[#080A0E] p-[1px] text-[10px]">
                {(["all", "stdout", "stderr", "system"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStreamFilter(st)}
                    className={`rounded-[1px] px-1.5 py-0.5 ${
                      streamFilter === st
                        ? "bg-[#1C2535] text-[#38BDF8]"
                        : "text-[#5B677B] hover:text-zinc-300"
                    }`}
                  >
                    {st === "all" ? "全部" : st === "stdout" ? "输出" : st === "stderr" ? "报错" : "系统"}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setAutoScroll((v) => !v)}
                title={autoScroll ? "暂停自动滚动" : "恢复自动滚动"}
                className={`inline-flex h-5 items-center gap-1 rounded-[2px] border px-1.5 text-[10px] ${
                  autoScroll
                    ? "border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#38BDF8]"
                    : "border-[#242D3D] bg-[#11151E] text-[#6B778A]"
                }`}
              >
                {autoScroll ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
                <span>{autoScroll ? "跟随" : "暂停"}</span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                title="复制日志"
                className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#1D2430] text-[#6B778A] hover:text-white"
              >
                {copied ? <Check className="h-2.5 w-2.5 text-emerald-400" /> : <Copy className="h-2.5 w-2.5" />}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                title="下载 .log"
                className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#1D2430] text-[#6B778A] hover:text-white"
              >
                <Download className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                onClick={onClearLogs}
                title="清空当前屏幕"
                className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#1D2430] text-[#6B778A] hover:text-rose-400"
              >
                <Eraser className="h-2.5 w-2.5" />
              </button>
            </div>
          )}
        </div>

        {/* Content Viewport */}
        {subTab === "terminal" ? (
          <div
            ref={termRef}
            className="font-mono-num flex-1 overflow-y-auto bg-[#06080B] px-3 py-2 text-[11px] leading-[1.58] text-[#D1DAE6]"
          >
            {!service ? (
              <div className="flex h-full items-center justify-center text-xs text-[#546072]">
                请在左侧矩阵中选择任意服务
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1.5 text-xs text-[#546072]">
                <Terminal className="h-5 w-5 text-[#2B3546]" />
                <span>{logs.length === 0 ? "等待该服务输出实时日志..." : "无匹配过滤关键词的日志行"}</span>
              </div>
            ) : (
              filteredLogs.map((line, idx) => {
                const segs = parseAnsi(line.text);
                const streamTone =
                  line.stream === "stderr"
                    ? "text-rose-400"
                    : line.stream === "system"
                      ? "text-[#38BDF8]"
                      : "text-[#505C70]";
                return (
                  <div
                    key={`${line.ts}-${idx}`}
                    className="flex gap-2 rounded-[1px] px-1 hover:bg-white/[0.025]"
                  >
                    <span className="shrink-0 select-none text-[10px] text-[#475264]">
                      {formatClock(line.ts)}
                    </span>
                    <span className={`w-7 shrink-0 select-none text-[9.5px] uppercase ${streamTone}`}>
                      {line.stream === "stdout" ? "OUT" : line.stream === "stderr" ? "ERR" : "SYS"}
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                      {segs.map((seg, si) => (
                        <span
                          key={si}
                          style={{
                            color:
                              seg.color ||
                              (line.stream === "stderr"
                                ? "#FDA4AF"
                                : line.stream === "system"
                                  ? "#7DD3FC"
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
        ) : (
          <div className="flex-1 space-y-3 overflow-y-auto bg-[#080A0E] p-3.5 text-xs">
            {service && node ? (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-[2px] border border-[#1D2430] bg-[#0E1117] p-2.5">
                    <div className="text-[10px] text-[#6B778A]">CPU</div>
                    <div className="font-mono-num mt-0.5 text-sm font-semibold text-[#38BDF8]">
                      {service.cpu_percent.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-[2px] border border-[#1D2430] bg-[#0E1117] p-2.5">
                    <div className="text-[10px] text-[#6B778A]">内存 RSS</div>
                    <div className="font-mono-num mt-0.5 text-sm font-semibold text-[#F59E0B]">
                      {formatMemory(service.memory_mb)}
                    </div>
                  </div>
                  <div className="rounded-[2px] border border-[#1D2430] bg-[#0E1117] p-2.5">
                    <div className="text-[10px] text-[#6B778A]">运行时长</div>
                    <div className="font-mono-num mt-0.5 text-sm font-semibold text-zinc-100">
                      {isRunning ? formatDuration(service.uptime_sec) : "—"}
                    </div>
                  </div>
                  <div className="rounded-[2px] border border-[#1D2430] bg-[#0E1117] p-2.5">
                    <div className="text-[10px] text-[#6B778A]">自动重启</div>
                    <div className="font-mono-num mt-0.5 text-sm font-semibold text-zinc-100">
                      {service.restart_count} 次
                    </div>
                  </div>
                </div>

                <div className="rounded-[2px] border border-[#1D2430] bg-[#0E1117] p-3 text-[11px]">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#8A96A8]">
                    <span>当前连接</span>
                    <span className="font-mono-num text-[#38BDF8]">
                      {(service.listen_ports || []).map((p) => `:${p}`).join(" ") || "无监听端口"} · 共{" "}
                      {service.conn_count || 0} 个连接
                    </span>
                  </div>
                  {service.conn_peers && service.conn_peers.length > 0 ? (
                    <div className="font-mono-num flex flex-wrap gap-1.5">
                      {service.conn_peers.map((peer) => (
                        <span
                          key={peer.ip}
                          className="inline-flex items-center gap-1 rounded-[2px] border border-[#242D3D] bg-[#080A0E] px-2 py-0.5 text-[10.5px] text-zinc-200"
                        >
                          <span>{peer.ip}</span>
                          <span className="text-[#38BDF8]">×{peer.count}</span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[#606C80]">当前无人连接。</div>
                  )}
                </div>

                <div className="rounded-[2px] border border-[#1D2430] bg-[#0E1117] p-3 text-[11px]">
                  <div className="mb-1.5 text-[11px] text-[#8A96A8]">健康检查</div>
                  <div className="font-mono-num flex flex-wrap gap-x-5 gap-y-1 text-zinc-300">
                    <span>状态：{service.health?.state || "未启用"}</span>
                    <span>
                      延迟：{service.health?.latency_ms != null ? `${service.health.latency_ms}ms` : "—"}
                    </span>
                    <span>返回：{service.health?.message || "—"}</span>
                  </div>
                </div>

                {service.last_error && (
                  <div className="font-mono-num rounded-[2px] border border-rose-500/35 bg-rose-500/10 p-3 text-[11px] text-rose-300">
                    最近报错：{service.last_error}
                  </div>
                )}

                <pre className="font-mono-num overflow-x-auto rounded-[2px] border border-[#1D2430] bg-[#06080B] p-3 text-[10.5px] leading-relaxed text-[#9AA6B8]">
                  {JSON.stringify(service.config || {}, null, 2)}
                </pre>
              </>
            ) : (
              <div className="py-10 text-center text-[#546072]">未选择服务</div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM: Persistent Live EventBus Stream (collapsible) */}
      <div className={`flex min-h-0 flex-col bg-[#0A0D12] ${eventsCollapsed ? "shrink-0" : "flex-[35]"}`}>
        <div
          onClick={() => setEventsCollapsed((v) => !v)}
          className="flex cursor-pointer items-center justify-between border-b border-[#1D2430] bg-[#0F131B] px-3 py-1.5 text-[10px] text-[#8A96A8] hover:text-white"
        >
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium">最近事件</span>
            <span className="font-mono-num rounded-[2px] border border-[#1D2430] bg-[#080A0E] px-1.5 py-0.2 text-[#6B778A]">
              {events.length}
            </span>
          </div>
          {eventsCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </div>

        {!eventsCollapsed && (
          <div className="font-mono-num flex-1 divide-y divide-[#141922] overflow-y-auto text-[10.5px]">
            {events.length === 0 ? (
              <div className="py-6 text-center text-[#505B6E]">暂无事件记录</div>
            ) : (
              events.slice(0, 40).map((ev) => (
                <div
                  key={ev.id}
                  onClick={() => {
                    if (ev.service_id) onSelectFromEvent(ev.node_id, ev.service_id);
                  }}
                  className={`flex items-start gap-2 px-3 py-1.5 ${
                    ev.service_id ? "cursor-pointer hover:bg-[#131822]" : ""
                  }`}
                >
                  <span className="shrink-0 text-[#4D586B]">{formatClock(ev.ts)}</span>
                  <span
                    className={`w-8 shrink-0 uppercase ${
                      ev.level === "error"
                        ? "text-rose-400"
                        : ev.level === "warning"
                          ? "text-[#F59E0B]"
                          : ev.level === "success"
                            ? "text-emerald-400"
                            : "text-[#38BDF8]"
                    }`}
                  >
                    {ev.level.slice(0, 4)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[#B8C4D4]" title={ev.message}>
                    <span className="text-[#6B778A]">[{ev.node_name || ev.node_id}]</span> {ev.message}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
