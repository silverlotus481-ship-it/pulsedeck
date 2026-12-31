import { useEffect, useMemo, useRef, useState } from "react";
import { Command, Play, RotateCw, Search, Square, Terminal } from "lucide-react";
import { parseAnsi } from "../lib/ansi";
import { formatClock, formatDuration, formatMemory } from "../lib/api";
import type { LogLine, MonitorEvent, NodeState, ServiceRuntimeState } from "../types";
import { nodeShortCode, type NodeHistory, type UptimeBeat } from "./demoData";
import { Sparkline } from "./Sparkline";

interface StyleCockpitProps {
  nodes: NodeState[];
  events: MonitorEvent[];
  histories: Record<string, NodeHistory>;
  beats: Record<string, UptimeBeat[]>;
  selected: { nodeId: string; serviceId: string } | null;
  liveLogs: LogLine[];
  busyKey: string | null;
  onSelectService: (nodeId: string, serviceId: string) => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onOpenPalette: () => void;
}

export function StyleCockpit({
  nodes,
  events,
  histories,
  beats,
  selected,
  liveLogs,
  busyKey,
  onSelectService,
  onAction,
  onOpenPalette,
}: StyleCockpitProps) {
  const [nodeFilter, setNodeFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const termRef = useRef<HTMLDivElement | null>(null);

  // Auto-select first running service on mount so right pane is immediately alive
  useEffect(() => {
    if (selected || !nodes.length) return;
    for (const n of nodes) {
      const firstRunning = n.services.find((s) => s.status === "running") || n.services[0];
      if (firstRunning) {
        onSelectService(n.node_id, firstRunning.id);
        break;
      }
    }
  }, [nodes, selected, onSelectService]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.scrollTop = termRef.current.scrollHeight;
    }
  }, [liveLogs]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: { node: NodeState; svc: ServiceRuntimeState }[] = [];
    for (const n of nodes) {
      if (nodeFilter !== "all" && n.node_id !== nodeFilter) continue;
      for (const svc of n.services) {
        if (q && !`${n.name} ${n.ip} ${svc.name} ${svc.id} ${svc.group}`.toLowerCase().includes(q)) {
          continue;
        }
        out.push({ node: n, svc });
      }
    }
    return out;
  }, [nodes, nodeFilter, query]);

  const activePair = useMemo(() => {
    if (!selected) return null;
    const node = nodes.find((n) => n.node_id === selected.nodeId);
    const svc = node?.services.find((s) => s.id === selected.serviceId);
    return node && svc ? { node, svc } : null;
  }, [nodes, selected]);

  const stats = useMemo(() => {
    let total = 0;
    let running = 0;
    let issues = 0;
    for (const n of nodes) {
      for (const s of n.services) {
        total++;
        if (s.status === "running") running++;
        if (["unhealthy", "crashed", "failed"].includes(s.status)) issues++;
      }
    }
    return { total, running, issues };
  }, [nodes]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0B0D10] text-[#E6EDF3]">
      {/* Top 38px Telemetry Ticker Bar */}
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-[#1E242E] bg-[#0F1217] px-3 text-[11px]">
        <div className="flex items-center gap-3">
          <span className="font-mono-num font-semibold tracking-wider text-[#38BDF8]">
            PULSEDECK//COCKPIT
          </span>
          <span className="text-[#2A3240]">|</span>
          <span className="font-mono-num text-emerald-400">
            UP {stats.running}/{stats.total}
          </span>
          {stats.issues > 0 && (
            <span className="font-mono-num text-rose-400">FAULT {stats.issues}</span>
          )}
          <span className="text-[#2A3240]">|</span>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-[#5D6778]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="过滤矩阵..."
              className="font-mono-num w-44 rounded-[2px] border border-[#1E242E] bg-[#0B0D10] py-0.5 pr-2 pl-6 text-[11px] text-zinc-200 placeholder-[#525B6B] outline-none focus:border-[#38BDF8]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenPalette}
            className="font-mono-num inline-flex items-center gap-1.5 rounded-[2px] border border-[#242C38] bg-[#141820] px-2 py-0.5 text-[10px] text-[#9AA6B8] hover:border-[#38BDF8] hover:text-white"
          >
            <Command className="h-2.5 w-2.5" />
            <span>CTRL+K</span>
          </button>
          <span className="font-mono-num rounded-[2px] border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
            LIVE WS
          </span>
        </div>
      </header>

      {/* Top Strip: Tufte 4-Node Small Multiples */}
      <div className="grid shrink-0 grid-cols-2 border-b border-[#1E242E] bg-[#0E1116] lg:grid-cols-4">
        {nodes.map((node) => {
          const hist = histories[node.node_id] || {
            cpu: [node.host.cpu_percent || 0],
            mem: [node.host.mem_percent || 0],
          };
          const selectedNode = nodeFilter === node.node_id;
          const runCnt = node.services.filter((s) => s.status === "running").length;

          return (
            <div
              key={node.node_id}
              onClick={() =>
                setNodeFilter((prev) => (prev === node.node_id ? "all" : node.node_id))
              }
              className={`cursor-pointer border-r border-[#1E242E] px-3 py-2 transition-colors last:border-r-0 ${
                selectedNode ? "bg-[#151B26]" : "hover:bg-[#12161E]"
              }`}
            >
              <div className="flex items-center justify-between text-[11px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      node.online ? "bg-emerald-400" : "bg-rose-500"
                    }`}
                  />
                  <span className="truncate font-medium text-zinc-100">{node.name}</span>
                  <span className="font-mono-num text-[10px] text-[#6B778A]">{nodeShortCode(node)}</span>
                </div>
                <span className="font-mono-num shrink-0 text-[10px] text-[#8A96A8]">
                  {runCnt}/{node.services.length}
                </span>
              </div>

              <div className="mt-1.5 flex items-center gap-2.5">
                <div className="h-[34px] flex-1">
                  <Sparkline
                    data={hist.cpu}
                    secondaryData={hist.mem}
                    stroke="#38BDF8"
                    secondaryStroke="#F59E0B"
                    fill="#38BDF8"
                    width={170}
                    height={32}
                    showEndDot={false}
                    gridColor="rgba(255,255,255,0.04)"
                  />
                </div>
                {/* Tufte direct endpoint labels */}
                <div className="font-mono-num w-14 shrink-0 space-y-0.5 text-right text-[10px] leading-tight">
                  <div className="text-[#38BDF8]">C {(node.host.cpu_percent || 0).toFixed(0)}%</div>
                  <div className="text-[#F59E0B]">M {(node.host.mem_percent || 0).toFixed(0)}%</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Split Workspace: Left Dense Matrix (60%) + Right Persistent Terminal & Events (40%) */}
      <div className="flex min-h-0 flex-1 overflow-hidden pb-14">
        {/* Left: Dense Service Matrix */}
        <div className="flex min-w-0 flex-[3] flex-col border-r border-[#1E242E]">
          <div className="flex items-center justify-between border-b border-[#1E242E] bg-[#101318] px-3 py-1.5 text-[10px] text-[#7D8898]">
            <span className="font-mono-num uppercase">
              SERVICES MATRIX ({rows.length}) {nodeFilter !== "all" ? `· FILTER=${nodeFilter}` : "· ALL NODES"}
            </span>
            {nodeFilter !== "all" && (
              <button
                type="button"
                onClick={() => setNodeFilter("all")}
                className="font-mono-num text-[#38BDF8] hover:underline"
              >
                RESET
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
            <table className="w-full border-collapse text-left text-[11.5px]">
              <thead className="sticky top-0 z-10 bg-[#0F1217]">
                <tr className="font-mono-num border-b border-[#1E242E] text-[10px] text-[#667183]">
                  <th className="w-7 px-2.5 py-1.5">ST</th>
                  <th className="w-12 px-2 py-1.5">NODE</th>
                  <th className="px-2 py-1.5">SERVICE</th>
                  <th className="hidden w-28 px-2 py-1.5 xl:table-cell">18-TICK</th>
                  <th className="w-16 px-2 py-1.5 text-right">PING</th>
                  <th className="w-16 px-2 py-1.5 text-right">MEM</th>
                  <th className="hidden w-16 px-2 py-1.5 text-right sm:table-cell">UPTIME</th>
                  <th className="w-20 px-2.5 py-1.5 text-right">ACT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#171C24]">
                {rows.map(({ node, svc }) => {
                  const isSel = selected?.nodeId === node.node_id && selected?.serviceId === svc.id;
                  const isRunning = ["running", "unhealthy"].includes(svc.status);
                  const svcBeats = (beats[`${node.node_id}:${svc.id}`] || []).slice(-18);
                  const isBusy = busyKey?.startsWith(`${node.node_id}:${svc.id}`) ?? false;

                  return (
                    <tr
                      key={`${node.node_id}:${svc.id}`}
                      onClick={() => onSelectService(node.node_id, svc.id)}
                      className={`cursor-pointer transition-colors ${
                        isSel
                          ? "bg-[#152030] text-white"
                          : "text-[#CBD5E1] hover:bg-[#131720]"
                      }`}
                    >
                      <td className="px-2.5 py-1.5">
                        <span
                          className={`inline-block h-2 w-2 rounded-[1px] ${
                            svc.status === "running"
                              ? "bg-emerald-400"
                              : svc.status === "unhealthy"
                                ? "bg-amber-400"
                                : svc.status === "crashed" || svc.status === "failed"
                                  ? "bg-rose-500"
                                  : "bg-[#3C4554]"
                          }`}
                        />
                      </td>
                      <td className="font-mono-num px-2 py-1.5 text-[10.5px] text-[#7D8898]">
                        {nodeShortCode(node)}
                      </td>
                      <td className="max-w-[200px] truncate px-2 py-1.5 font-medium">
                        {svc.name}
                        <span className="font-mono-num ml-1.5 text-[10px] font-normal text-[#566072]">
                          {svc.group}
                        </span>
                      </td>
                      <td className="hidden px-2 py-1.5 xl:table-cell">
                        <div className="flex h-2.5 w-24 gap-[1.5px]">
                          {svcBeats.map((b, i) => (
                            <span
                              key={i}
                              className={`h-full flex-1 ${
                                b.state === "up"
                                  ? "bg-emerald-500/75"
                                  : b.state === "warn"
                                    ? "bg-amber-400"
                                    : b.state === "down"
                                      ? "bg-rose-500"
                                      : "bg-[#232A36]"
                              }`}
                            />
                          ))}
                        </div>
                      </td>
                      <td className="font-mono-num px-2 py-1.5 text-right text-[10.5px] text-emerald-400/90">
                        {svc.health?.latency_ms ? `${svc.health.latency_ms}ms` : "—"}
                      </td>
                      <td className="font-mono-num px-2 py-1.5 text-right text-[10.5px] text-[#A8B3C5]">
                        {isRunning ? formatMemory(svc.memory_mb) : "—"}
                      </td>
                      <td className="font-mono-num hidden px-2 py-1.5 text-right text-[10.5px] text-[#6B778A] sm:table-cell">
                        {isRunning ? formatDuration(svc.uptime_sec) : "—"}
                      </td>
                      <td className="px-2.5 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {svc.kind === "job_script" ? (
                            <button
                              type="button"
                              disabled={!node.online || isBusy}
                              onClick={() => onAction(node.node_id, svc.id, "run_once")}
                              className="rounded-[2px] border border-[#263042] bg-[#141A24] p-1 text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-30"
                              title="立即运行"
                            >
                              <Play className="h-2.5 w-2.5" />
                            </button>
                          ) : isRunning ? (
                            <>
                              <button
                                type="button"
                                disabled={!node.online || isBusy}
                                onClick={() => onAction(node.node_id, svc.id, "restart")}
                                className="rounded-[2px] border border-[#263042] bg-[#141A24] p-1 text-[#9AA6B8] hover:border-amber-400 hover:text-amber-300 disabled:opacity-30"
                                title="重启"
                              >
                                <RotateCw className={`h-2.5 w-2.5 ${isBusy ? "animate-spin" : ""}`} />
                              </button>
                              <button
                                type="button"
                                disabled={!node.online || isBusy}
                                onClick={() => onAction(node.node_id, svc.id, "stop")}
                                className="rounded-[2px] border border-[#263042] bg-[#141A24] p-1 text-[#9AA6B8] hover:border-rose-500 hover:text-rose-300 disabled:opacity-30"
                                title="停止"
                              >
                                <Square className="h-2.5 w-2.5 fill-current" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!node.online || isBusy}
                              onClick={() => onAction(node.node_id, svc.id, "start")}
                              className="rounded-[2px] border border-[#263042] bg-[#141A24] p-1 text-emerald-400 hover:border-emerald-400 disabled:opacity-30"
                              title="启动"
                            >
                              <Play className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Persistent Live Terminal (Top 62%) + Live Events (Bottom 38%) */}
        <div className="hidden min-w-0 flex-[2] flex-col bg-[#080A0D] md:flex">
          {/* Persistent Terminal */}
          <div className="flex min-h-0 flex-[62] flex-col border-b border-[#1E242E]">
            <div className="flex items-center justify-between border-b border-[#1E242E] bg-[#101318] px-3 py-1.5 text-[11px]">
              <div className="flex min-w-0 items-center gap-2">
                <Terminal className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                <span className="truncate font-medium text-zinc-100">
                  {activePair ? `${activePair.svc.name} (${nodeShortCode(activePair.node)})` : "选择左侧服务"}
                </span>
                {activePair?.svc.pid && (
                  <span className="font-mono-num text-[10px] text-[#6B778A]">
                    PID {activePair.svc.pid}
                  </span>
                )}
              </div>
              <span className="font-mono-num text-[10px] text-[#6B778A]">
                {liveLogs.length} LINES
              </span>
            </div>

            <div
              ref={termRef}
              className="font-mono-num flex-1 overflow-y-auto px-3 py-2 text-[11px] leading-[1.55] text-zinc-300"
            >
              {liveLogs.length === 0 ? (
                <div className="py-10 text-center text-[#566072]">等待实时日志流...</div>
              ) : (
                liveLogs.slice(-240).map((line, i) => (
                  <div key={`${line.ts}-${i}`} className="flex gap-2">
                    <span className="shrink-0 text-[#495365]">{formatClock(line.ts)}</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                      {parseAnsi(line.text).map((seg, si) => (
                        <span
                          key={si}
                          style={{
                            color:
                              seg.color ||
                              (line.stream === "stderr"
                                ? "#FDA4AF"
                                : line.stream === "system"
                                  ? "#38BDF8"
                                  : undefined),
                          }}
                        >
                          {seg.text}
                        </span>
                      ))}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Persistent Live EventBus Feed */}
          <div className="flex min-h-0 flex-[38] flex-col bg-[#0B0D11]">
            <div className="flex items-center justify-between border-b border-[#1E242E] bg-[#101318] px-3 py-1.5 text-[10px] text-[#7D8898]">
              <span className="font-mono-num uppercase">EVENT STREAM</span>
              <span className="font-mono-num">{events.length}</span>
            </div>
            <div className="font-mono-num flex-1 divide-y divide-[#151A22] overflow-y-auto text-[10.5px]">
              {events.slice(0, 30).map((ev) => (
                <div key={ev.id} className="flex items-start gap-2 px-3 py-1.5">
                  <span className="shrink-0 text-[#525D70]">{formatClock(ev.ts)}</span>
                  <span
                    className={`shrink-0 uppercase ${
                      ev.level === "error"
                        ? "text-rose-400"
                        : ev.level === "warning"
                          ? "text-amber-400"
                          : ev.level === "success"
                            ? "text-emerald-400"
                            : "text-[#38BDF8]"
                    }`}
                  >
                    {ev.level.slice(0, 4)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[#B8C2D1]" title={ev.message}>
                    [{ev.node_name || ev.node_id}] {ev.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
