import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { Command, Play, RotateCw, Square, Terminal } from "lucide-react";
import { formatDuration, formatMemory } from "../lib/api";
import type { NodeState } from "../types";
import { nodeShortCode, type NodeHistory, type UptimeBeat } from "./demoData";
import { Sparkline } from "./Sparkline";

interface StyleBraunProps {
  nodes: NodeState[];
  histories: Record<string, NodeHistory>;
  beats: Record<string, UptimeBeat[]>;
  busyKey: string | null;
  onInspect: (nodeId: string, serviceId: string) => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onOpenPalette: () => void;
}

function SegmentedMeter({ label, value }: { label: string; value: number }) {
  const segments = 16;
  const lit = Math.round((Math.max(0, Math.min(100, value)) / 100) * segments);
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono-num w-8 text-[10px] tracking-wider text-[#5C5952]">{label}</span>
      <div className="flex flex-1 gap-[2px]">
        {Array.from({ length: segments }).map((_, i) => {
          const active = i < lit;
          const color = !active
            ? "bg-[#D5D1C8]"
            : i >= 13
              ? "bg-[#E96A26]"
              : "bg-[#191919]";
          return <span key={i} className={`h-2.5 flex-1 rounded-[1px] ${color}`} />;
        })}
      </div>
      <span className="font-mono-num w-9 text-right text-[11px] font-medium text-[#141414]">
        {Math.round(value)}%
      </span>
    </div>
  );
}

export function StyleBraun({
  nodes,
  histories,
  beats,
  busyKey,
  onInspect,
  onAction,
  onOpenPalette,
}: StyleBraunProps) {
  const [selectedNode, setSelectedNode] = useState<string>("all");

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

  const rows = useMemo(() => {
    const out: { node: NodeState; svc: NodeState["services"][number] }[] = [];
    for (const n of nodes) {
      if (selectedNode !== "all" && n.node_id !== selectedNode) continue;
      for (const svc of n.services) {
        out.push({ node: n, svc });
      }
    }
    return out;
  }, [nodes, selectedNode]);

  return (
    <div
      className="min-h-screen pb-24 text-[#191919]"
      style={{
        backgroundColor: "#E4E1DC",
        backgroundImage: "radial-gradient(#C7C3BA 0.85px, transparent 0.85px)",
        backgroundSize: "16px 16px",
      }}
    >
      {/* Physical Hardware Faceplate Bar */}
      <header className="sticky top-0 z-30 border-b border-[#191919] bg-[#ECEAE4]">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-5">
            {/* Braun T3 inspired acoustic dot matrix emblem */}
            <div className="grid grid-cols-5 gap-[3px]" aria-hidden>
              {Array.from({ length: 15 }).map((_, i) => (
                <span key={i} className="h-[3px] w-[3px] rounded-full bg-[#3A3834]" />
              ))}
            </div>

            <div>
              <div className="flex items-center gap-2.5">
                <span className="text-[15px] font-medium tracking-[0.06em] text-[#141414] uppercase">
                  PULSEDECK PD-04
                </span>
                <span className="h-2 w-2 rounded-full bg-[#E96A26]" title="Power ON" />
                <span className="font-mono-num text-[11px] text-[#5C5952]">
                  LAN TELEMETRY INSTRUMENT
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="font-mono-num flex items-center gap-4 border-r border-[#C4BFB5] pr-4 text-[11px]">
              <span>
                ACTIVE <strong className="font-medium text-[#141414]">{stats.running}/{stats.total}</strong>
              </span>
              <span>
                FAULT{" "}
                <strong
                  className={`font-medium ${stats.issues > 0 ? "text-[#E96A26]" : "text-[#2A7249]"}`}
                >
                  {String(stats.issues).padStart(2, "0")}
                </strong>
              </span>
            </div>

            <motion.button
              type="button"
              whileTap={{ y: 1 }}
              transition={{ duration: 0.08 }}
              onClick={onOpenPalette}
              className="inline-flex items-center gap-2 rounded-[3px] border border-[#191919] bg-[#F6F5F1] px-3 py-1.5 text-[11px] font-medium tracking-wide text-[#191919] hover:bg-[#191919] hover:text-[#F6F5F1]"
            >
              <Command className="h-3 w-3" />
              <span>INDEX</span>
              <span className="font-mono-num opacity-60">CTRL+K</span>
            </motion.button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] space-y-6 px-6 py-7">
        {/* 4-Channel Calibrated Rack Modules */}
        <div>
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-mono-num text-[11px] tracking-[0.08em] text-[#5C5952] uppercase">
              01 // HOST CHANNELS — CLICK CHANNEL TO ISOLATE
            </span>
            {selectedNode !== "all" && (
              <button
                type="button"
                onClick={() => setSelectedNode("all")}
                className="font-mono-num rounded-[2px] border border-[#191919] bg-[#F6F5F1] px-2.5 py-0.5 text-[10px] font-medium uppercase hover:bg-[#191919] hover:text-white"
              >
                ALL CHANNELS
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {nodes.map((node, idx) => {
              const hist = histories[node.node_id] || {
                cpu: [node.host.cpu_percent || 0],
                mem: [node.host.mem_percent || 0],
              };
              const selected = selectedNode === node.node_id;
              const runCnt = node.services.filter((s) => s.status === "running").length;

              return (
                <div
                  key={node.node_id}
                  onClick={() =>
                    setSelectedNode((prev) => (prev === node.node_id ? "all" : node.node_id))
                  }
                  className={`cursor-pointer rounded-[3px] border bg-[#F5F3EE] p-4 transition-colors duration-100 ${
                    selected
                      ? "border-[#E96A26] ring-1 ring-[#E96A26]"
                      : "border-[#BEB9AF] hover:border-[#191919]"
                  }`}
                >
                  {/* Module Top Spec Header */}
                  <div className="flex items-start justify-between border-b border-[#DCD8CF] pb-2.5">
                    <div>
                      <div className="font-mono-num flex items-center gap-2 text-[10px] text-[#6B675F]">
                        <span>CH-0{idx + 1}</span>
                        <span>/</span>
                        <span>{node.ip}</span>
                      </div>
                      <div className="mt-0.5 text-[13.5px] font-medium text-[#141414]">
                        {node.name}
                      </div>
                    </div>
                    <span
                      className={`font-mono-num inline-flex items-center gap-1.5 rounded-[2px] border px-1.5 py-0.5 text-[10px] font-medium ${
                        node.online
                          ? "border-[#2A7249]/40 bg-[#2A7249]/10 text-[#2A7249]"
                          : "border-[#E96A26] bg-[#E96A26]/10 text-[#E96A26]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          node.online ? "bg-[#2A7249]" : "bg-[#E96A26]"
                        }`}
                      />
                      {node.online ? "ON" : "OFF"}
                    </span>
                  </div>

                  {/* Recessed Stepped Oscilloscope Window */}
                  <div className="my-3 h-[58px] rounded-[2px] border border-[#C9C4BA] bg-[#E9E6DF] px-2 py-1.5">
                    <Sparkline
                      data={hist.cpu}
                      secondaryData={hist.mem}
                      stroke="#E96A26"
                      secondaryStroke="#4B4842"
                      width={240}
                      height={44}
                      stepped
                      showEndDot
                      gridColor="rgba(25,25,25,0.12)"
                    />
                  </div>

                  {/* Mechanical Segmented Bars */}
                  <div className="space-y-1.5">
                    <SegmentedMeter label="CPU" value={node.host.cpu_percent || 0} />
                    <SegmentedMeter label="MEM" value={node.host.mem_percent || 0} />
                    <SegmentedMeter label="DSK" value={node.host.disk_percent || 0} />
                  </div>

                  <div className="font-mono-num mt-3 flex items-center justify-between border-t border-[#DCD8CF] pt-2 text-[10px] text-[#6B675F]">
                    <span>UNITS {runCnt}/{node.services.length}</span>
                    <span>
                      {node.host.mem_total_mb
                        ? `${formatMemory(node.host.mem_used_mb || 0)} / ${formatMemory(node.host.mem_total_mb)}`
                        : node.os}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Tabular Swiss Specification Matrix */}
        <div className="overflow-hidden rounded-[3px] border border-[#191919] bg-[#F5F3EE]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#191919] bg-[#ECEAE4] px-4 py-2.5">
            <span className="font-mono-num text-[11px] font-medium tracking-[0.06em] text-[#141414] uppercase">
              02 // SERVICE SPECIFICATION TABLE ({rows.length} ENTRIES)
            </span>
            <span className="font-mono-num text-[10px] text-[#5C5952]">
              ORANGE = SIGNAL / FAULT · GREEN = OPERATIONAL
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="font-mono-num border-b border-[#C9C4BA] bg-[#EFECE6] text-[10px] tracking-wider text-[#5C5952] uppercase">
                  <th className="px-4 py-2 font-medium">STATE</th>
                  <th className="px-3 py-2 font-medium">CH</th>
                  <th className="px-3 py-2 font-medium">SERVICE</th>
                  <th className="hidden px-3 py-2 font-medium lg:table-cell">SIGNAL HISTORY (28T)</th>
                  <th className="px-3 py-2 text-right font-medium">PING</th>
                  <th className="px-3 py-2 text-right font-medium">MEM</th>
                  <th className="hidden px-3 py-2 text-right font-medium md:table-cell">UPTIME</th>
                  <th className="px-4 py-2 text-right font-medium">CONTROL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDD9D0]">
                {rows.map(({ node, svc }) => {
                  const isRunning = ["running", "unhealthy"].includes(svc.status);
                  const svcBeats = beats[`${node.node_id}:${svc.id}`] || [];
                  const isBusy = busyKey?.startsWith(`${node.node_id}:${svc.id}`) ?? false;
                  const stateCode =
                    svc.status === "running"
                      ? "ON"
                      : svc.status === "stopped" || svc.status === "completed"
                        ? "OFF"
                        : svc.status === "unhealthy"
                          ? "WARN"
                          : "ERR";

                  return (
                    <tr
                      key={`${node.node_id}:${svc.id}`}
                      onClick={() => onInspect(node.node_id, svc.id)}
                      className="cursor-pointer transition-colors duration-75 hover:bg-[#EAE6DE]"
                    >
                      <td className="px-4 py-2.5">
                        <span className="font-mono-num inline-flex items-center gap-1.5 text-[11px] font-medium">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              stateCode === "ON"
                                ? "bg-[#2A7249]"
                                : stateCode === "OFF"
                                  ? "bg-[#9E998F]"
                                  : "bg-[#E96A26]"
                            }`}
                          />
                          <span
                            className={
                              stateCode === "ON"
                                ? "text-[#141414]"
                                : stateCode === "OFF"
                                  ? "text-[#7A756C]"
                                  : "text-[#E96A26]"
                            }
                          >
                            {stateCode}
                          </span>
                        </span>
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-[11px] text-[#5C5952]">
                        {nodeShortCode(node)}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-[#141414]">{svc.name}</div>
                        <div className="font-mono-num text-[10px] text-[#7A756C]">
                          {svc.id} · {svc.group}
                        </div>
                      </td>
                      <td className="hidden px-3 py-2.5 lg:table-cell">
                        <div className="flex h-3.5 w-[140px] gap-[2px]">
                          {svcBeats.map((b, i) => (
                            <span
                              key={i}
                              className={`h-full flex-1 rounded-[1px] ${
                                b.state === "up"
                                  ? "bg-[#2A7249]/80"
                                  : b.state === "warn" || b.state === "down"
                                    ? "bg-[#E96A26]"
                                    : "bg-[#D5D1C8]"
                              }`}
                            />
                          ))}
                        </div>
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-[11px] text-[#3A3834]">
                        {svc.health?.latency_ms ? `${svc.health.latency_ms}ms` : "—"}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-[11px] text-[#3A3834]">
                        {isRunning ? formatMemory(svc.memory_mb) : "—"}
                      </td>
                      <td className="font-mono-num hidden px-3 py-2.5 text-right text-[11px] text-[#5C5952] md:table-cell">
                        {isRunning ? formatDuration(svc.uptime_sec) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {svc.kind === "job_script" ? (
                            <button
                              type="button"
                              disabled={!node.online || isBusy}
                              onClick={() => onAction(node.node_id, svc.id, "run_once")}
                              className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#191919] bg-[#F5F3EE] px-2 py-1 text-[10px] font-medium hover:bg-[#E96A26] hover:border-[#E96A26] hover:text-white disabled:opacity-35"
                            >
                              <Play className="h-2.5 w-2.5" />
                              RUN
                            </button>
                          ) : isRunning ? (
                            <>
                              <button
                                type="button"
                                disabled={!node.online || isBusy}
                                onClick={() => onAction(node.node_id, svc.id, "restart")}
                                className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#BEB9AF] bg-white px-2 py-1 text-[10px] hover:border-[#191919] disabled:opacity-35"
                              >
                                <RotateCw className={`h-2.5 w-2.5 ${isBusy ? "animate-spin" : ""}`} />
                                RST
                              </button>
                              <button
                                type="button"
                                disabled={!node.online || isBusy}
                                onClick={() => onAction(node.node_id, svc.id, "stop")}
                                className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#BEB9AF] bg-white px-2 py-1 text-[10px] hover:border-[#E96A26] hover:text-[#E96A26] disabled:opacity-35"
                              >
                                <Square className="h-2.5 w-2.5 fill-current" />
                                OFF
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!node.online || isBusy}
                              onClick={() => onAction(node.node_id, svc.id, "start")}
                              className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#191919] bg-[#191919] px-2 py-1 text-[10px] text-[#F5F3EE] hover:bg-[#2A7249] hover:border-[#2A7249] disabled:opacity-35"
                            >
                              <Play className="h-2.5 w-2.5" />
                              ON
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInspect(node.node_id, svc.id)}
                            className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#BEB9AF] bg-white px-2 py-1 text-[10px] hover:border-[#191919]"
                          >
                            <Terminal className="h-2.5 w-2.5" />
                            LOG
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
