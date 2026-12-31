import { useMemo, useState } from "react";
import { motion, useMotionTemplate, useMotionValue } from "motion/react";
import {
  Activity,
  Command,
  Monitor,
  Play,
  RotateCw,
  Server,
  Square,
  Terminal,
} from "lucide-react";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { formatClock, formatDuration, formatMemory } from "../lib/api";
import type { NodeState, ServiceRuntimeState } from "../types";
import { isWindowsNode, nodeShortCode, type NodeHistory, type UptimeBeat } from "./demoData";
import { Sparkline } from "./Sparkline";

interface StyleLinearProps {
  nodes: NodeState[];
  histories: Record<string, NodeHistory>;
  beats: Record<string, UptimeBeat[]>;
  busyKey: string | null;
  onInspect: (nodeId: string, serviceId: string) => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onOpenPalette: () => void;
}

const LINEAR_EASE = [0.22, 1, 0.36, 1] as const;

function SpotlightCard({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const mx = useMotionValue(-300);
  const my = useMotionValue(-300);
  const spotlight = useMotionTemplate`radial-gradient(380px circle at ${mx}px ${my}px, rgba(110, 123, 242, 0.08), transparent 72%)`;

  return (
    <div
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        mx.set(e.clientX - rect.left);
        my.set(e.clientY - rect.top);
      }}
      onMouseLeave={() => {
        mx.set(-300);
        my.set(-300);
      }}
      className={`group/spot relative overflow-hidden rounded-xl border border-white/[0.065] bg-[#101116] ${className}`}
    >
      {/* 1px Specular top rim light */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.16] to-transparent"
      />
      {/* Motion radial cursor spotlight */}
      <motion.div
        aria-hidden
        style={{ background: spotlight }}
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/spot:opacity-100"
      />
      <div className="relative z-10">{children}</div>
    </div>
  );
}

function UptimeBar({
  beats,
  status,
}: {
  beats: UptimeBeat[];
  status: ServiceRuntimeState["status"];
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const activeBeat = hoverIdx !== null ? beats[hoverIdx] : null;

  return (
    <div className="relative hidden w-[164px] shrink-0 lg:block" onMouseLeave={() => setHoverIdx(null)}>
      <div className="flex h-5 items-center gap-[2px]">
        {beats.map((b, i) => {
          const color =
            b.state === "up"
              ? "bg-emerald-500/75 hover:bg-emerald-400"
              : b.state === "warn"
                ? "bg-amber-400/85 hover:bg-amber-300"
                : b.state === "down"
                  ? "bg-rose-500/85 hover:bg-rose-400"
                  : "bg-white/[0.09] hover:bg-white/[0.18]";
          return (
            <span
              key={i}
              onMouseEnter={() => setHoverIdx(i)}
              className={`h-full flex-1 rounded-[1.5px] transition-colors duration-100 ${color}`}
            />
          );
        })}
      </div>

      {activeBeat && (
        <div className="pointer-events-none absolute -top-9 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/12 bg-[#1A1C24] px-2 py-1 text-[10px] text-zinc-200 shadow-xl">
          <span className="font-mono-num text-zinc-400">{formatClock(activeBeat.ts)}</span>
          <span className="mx-1.5 text-zinc-600">·</span>
          <span
            className={
              activeBeat.state === "up"
                ? "text-emerald-400"
                : activeBeat.state === "warn"
                  ? "text-amber-300"
                  : activeBeat.state === "down"
                    ? "text-rose-400"
                    : "text-zinc-400"
            }
          >
            {status === "running"
              ? activeBeat.latencyMs
                ? `${activeBeat.latencyMs}ms`
                : "正常"
              : status}
          </span>
        </div>
      )}
    </div>
  );
}

export function StyleLinear({
  nodes,
  histories,
  beats,
  busyKey,
  onInspect,
  onAction,
  onOpenPalette,
}: StyleLinearProps) {
  const [selectedNode, setSelectedNode] = useState<string>("all");

  const stats = useMemo(() => {
    let total = 0;
    let running = 0;
    let issues = 0;
    let online = 0;
    for (const n of nodes) {
      if (n.online) online++;
      for (const s of n.services) {
        total++;
        if (s.status === "running") running++;
        if (["unhealthy", "crashed", "failed"].includes(s.status)) issues++;
      }
    }
    return { total, running, issues, online };
  }, [nodes]);

  const clusterCpuSeries = useMemo(() => {
    const onlineNodes = nodes.filter((n) => n.online);
    if (!onlineNodes.length) return [0];
    const len = 32;
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (const n of onlineNodes) {
        const arr = histories[n.node_id]?.cpu || [];
        sum += arr[Math.min(i, Math.max(0, arr.length - 1))] ?? (n.host.cpu_percent || 0);
      }
      out.push(Number((sum / onlineNodes.length).toFixed(1)));
    }
    return out;
  }, [nodes, histories]);

  const clusterMemSeries = useMemo(() => {
    const onlineNodes = nodes.filter((n) => n.online);
    if (!onlineNodes.length) return [0];
    const len = 32;
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (const n of onlineNodes) {
        const arr = histories[n.node_id]?.mem || [];
        sum += arr[Math.min(i, Math.max(0, arr.length - 1))] ?? (n.host.mem_percent || 0);
      }
      out.push(Number((sum / onlineNodes.length).toFixed(1)));
    }
    return out;
  }, [nodes, histories]);

  const visibleNodes = useMemo(
    () => (selectedNode === "all" ? nodes : nodes.filter((n) => n.node_id === selectedNode)),
    [nodes, selectedNode]
  );

  // Topology positions for up to 4 nodes
  const spokeCoords = [
    { x: 430, y: 36 },
    { x: 430, y: 92 },
    { x: 430, y: 148 },
    { x: 430, y: 204 },
  ];

  return (
    <div className="min-h-screen bg-[#08090A] pb-24 text-[#F7F8F8]">
      {/* Subtle top atmospheric aura (<6% opacity, Linear style) */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 h-[320px] bg-[radial-gradient(ellipse_60%_50%_at_50%_-10%,rgba(110,123,242,0.09),transparent)]"
      />

      {/* Hairline Sticky Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#08090A]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.1] bg-[#14161D]">
              <Activity className="h-3.5 w-3.5 text-[#8B97FF]" />
            </div>
            <span className="text-[14px] font-semibold tracking-[-0.02em] text-[#F7F8F8]">
              PulseDeck
            </span>
            <span className="text-white/15">/</span>
            <span className="text-xs text-[#8A92A0]">局域网服务观测中心</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenPalette}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#11131A] px-3 py-1.5 text-xs text-[#8A92A0] transition hover:border-white/[0.16] hover:text-white"
            >
              <Command className="h-3 w-3" />
              <span>快速搜索服务或指令...</span>
              <kbd className="font-mono-num ml-2 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-400">
                Ctrl K
              </kbd>
            </button>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/[0.07] px-2.5 py-1 text-[11px] text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
              <span>实时流正常</span>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-[1360px] space-y-6 px-6 py-7">
        {/* Asymmetric Hero Bento: Topology (7 cols) + Cluster Vitality (5 cols) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Interactive 4-Node Topology Card */}
          <SpotlightCard className="p-5 lg:col-span-7">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-medium tracking-wider text-[#7A8291] uppercase">
                  Cluster Topology · LAN Mesh
                </div>
                <div className="mt-0.5 text-sm font-medium tracking-[-0.01em] text-zinc-100">
                  点击拓扑节点聚焦过滤对应主机服务
                </div>
              </div>
              {selectedNode !== "all" && (
                <button
                  type="button"
                  onClick={() => setSelectedNode("all")}
                  className="rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-white/20 hover:text-white"
                >
                  显示全部节点
                </button>
              )}
            </div>

            <div className="relative h-[228px] w-full rounded-lg border border-white/[0.04] bg-[#0B0C10]">
              <svg viewBox="0 0 640 240" className="h-full w-full">
                {/* Hub Box */}
                <g>
                  <rect
                    x="22"
                    y="84"
                    width="156"
                    height="72"
                    rx="10"
                    fill="#14161E"
                    stroke="rgba(110,123,242,0.45)"
                    strokeWidth="1"
                  />
                  <text x="38" y="109" fill="#8B97FF" fontSize="10" fontFamily="monospace">
                    CENTER HUB
                  </text>
                  <text x="38" y="128" fill="#F7F8F8" fontSize="12.5" fontWeight="600">
                    {window.location.hostname || "127.0.0.1"}
                  </text>
                  <text x="38" y="144" fill="#7A8291" fontSize="10" fontFamily="monospace">
                    WS :8787 · {stats.online}/{nodes.length} ONLINE
                  </text>
                </g>

                {/* Conduits + Nodes */}
                {nodes.slice(0, 4).map((node, i) => {
                  const pos = spokeCoords[i] || spokeCoords[3];
                  const pathD = `M 178 120 C 275 120, 315 ${pos.y}, ${pos.x} ${pos.y}`;
                  const isSel = selectedNode === node.node_id;
                  const strokeCol = !node.online
                    ? "rgba(239,68,68,0.45)"
                    : isSel
                      ? "rgba(110,123,242,0.85)"
                      : "rgba(255,255,255,0.12)";
                  const runCnt = node.services.filter((s) => s.status === "running").length;

                  return (
                    <g
                      key={node.node_id}
                      onClick={() =>
                        setSelectedNode((prev) => (prev === node.node_id ? "all" : node.node_id))
                      }
                      className="cursor-pointer"
                    >
                      <path d={pathD} fill="none" stroke={strokeCol} strokeWidth={isSel ? 1.6 : 1.1} />

                      {/* Animated flowing telemetry pulse along live edge */}
                      {node.online && (
                        <circle r="2.2" fill={isSel ? "#A5B4FC" : "#34D399"}>
                          <animateMotion
                            dur={`${2.6 + i * 0.45}s`}
                            repeatCount="indefinite"
                            path={pathD}
                          />
                        </circle>
                      )}

                      <rect
                        x={pos.x}
                        y={pos.y - 22}
                        width="192"
                        height="44"
                        rx="8"
                        fill={isSel ? "#1A1D2B" : "#12141B"}
                        stroke={
                          isSel
                            ? "rgba(110,123,242,0.65)"
                            : node.online
                              ? "rgba(255,255,255,0.08)"
                              : "rgba(239,68,68,0.3)"
                        }
                        strokeWidth="1"
                      />
                      <circle
                        cx={pos.x + 15}
                        cy={pos.y}
                        r="3.2"
                        fill={node.online ? "#10B981" : "#EF4444"}
                      />
                      <text
                        x={pos.x + 26}
                        y={pos.y - 3}
                        fill="#F1F3F7"
                        fontSize="11.5"
                        fontWeight="500"
                      >
                        {node.name.slice(0, 14)}
                      </text>
                      <text
                        x={pos.x + 26}
                        y={pos.y + 12}
                        fill="#7A8291"
                        fontSize="9.8"
                        fontFamily="monospace"
                      >
                        {node.ip} · {runCnt}/{node.services.length} UP · CPU{" "}
                        {Math.round(node.host.cpu_percent || 0)}%
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </SpotlightCard>

          {/* Cluster Vitality & Aggregate Live Sparkline */}
          <SpotlightCard className="flex flex-col justify-between p-5 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium tracking-wider text-[#7A8291] uppercase">
                  System Vitality
                </span>
                <span className="font-mono-num text-[11px] text-emerald-400">
                  {stats.issues === 0 ? "ALL NOMINAL" : `${stats.issues} DEGRADED`}
                </span>
              </div>

              <div className="mt-3 flex items-baseline gap-2.5">
                <AnimatedNumber
                  value={stats.running}
                  className="text-4xl font-semibold tracking-[-0.03em] text-white"
                />
                <span className="font-mono-num text-lg text-[#636A78]">/ {stats.total}</span>
                <span className="ml-1 text-xs text-[#8A92A0]">项服务正常运行</span>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2.5 border-y border-white/[0.06] py-3 text-xs">
                <div>
                  <div className="text-[10px] text-[#6E7685]">在线节点</div>
                  <div className="font-mono-num mt-0.5 text-sm font-medium text-zinc-100">
                    {stats.online} / {nodes.length}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#6E7685]">集群均载 CPU</div>
                  <div className="font-mono-num mt-0.5 text-sm font-medium text-[#A5B4FC]">
                    {clusterCpuSeries[clusterCpuSeries.length - 1] ?? 0}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#6E7685]">集群均载 MEM</div>
                  <div className="font-mono-num mt-0.5 text-sm font-medium text-emerald-300">
                    {clusterMemSeries[clusterMemSeries.length - 1] ?? 0}%
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[10px] text-[#6E7685]">
                <span>集群实时负载趋势（CPU 紫 / MEM 绿）</span>
                <span className="font-mono-num">LIVE · 3s</span>
              </div>
              <div className="h-[68px] w-full rounded-lg border border-white/[0.04] bg-[#0B0C10] px-2 py-1.5">
                <Sparkline
                  data={clusterCpuSeries}
                  secondaryData={clusterMemSeries}
                  stroke="#7C89FF"
                  secondaryStroke="#10B981"
                  fill="#6E7BF2"
                  width={340}
                  height={56}
                  gridColor="rgba(255,255,255,0.05)"
                />
              </div>
            </div>
          </SpotlightCard>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.065] bg-[#101116] p-1">
            {[
              { id: "all", label: "全部主机" },
              ...nodes.map((n) => ({ id: n.node_id, label: `${n.name} (${nodeShortCode(n)})` })),
            ].map((item) => {
              const active = selectedNode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedNode(item.id)}
                  className={`relative rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    active ? "text-white" : "text-[#7A8291] hover:text-zinc-200"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="linear-node-pill"
                      transition={{ duration: 0.24, ease: LINEAR_EASE }}
                      className="absolute inset-0 rounded-md border border-white/[0.1] bg-[#1D202B]"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="font-mono-num text-[11px] text-[#636A78]">
            Better Stack 28-tick Heartbeat · Click any row for live terminal
          </div>
        </div>

        {/* Node Sections with Embedded Sparklines & Uptime Bars */}
        <div className="space-y-4">
          {visibleNodes.map((node) => {
            const hist = histories[node.node_id] || { cpu: [node.host.cpu_percent || 0], mem: [node.host.mem_percent || 0] };
            const runCnt = node.services.filter((s) => s.status === "running").length;
            return (
              <SpotlightCard key={node.node_id}>
                {/* Node Header */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#171922] text-zinc-300">
                      {isWindowsNode(node) ? (
                        <Monitor className="h-4 w-4" />
                      ) : (
                        <Server className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium tracking-[-0.01em] text-white">
                          {node.name}
                        </span>
                        <span className="font-mono-num rounded border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-[#9CA3AF]">
                          {node.ip}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] ${
                            node.online ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              node.online ? "bg-emerald-400" : "bg-rose-500"
                            }`}
                          />
                          {node.online ? "Online" : "Offline"}
                        </span>
                      </div>
                      <div className="font-mono-num mt-0.5 text-[11px] text-[#6E7685]">
                        {node.os} · {runCnt}/{node.services.length} running · Disk{" "}
                        {Math.round(node.host.disk_percent || 0)}%
                      </div>
                    </div>
                  </div>

                  {/* Live Embedded Host Sparkline */}
                  {node.online && (
                    <div className="flex items-center gap-5">
                      <div className="flex items-center gap-4 text-right text-xs">
                        <div>
                          <div className="text-[10px] text-[#6E7685]">CPU</div>
                          <div className="font-mono-num font-medium text-[#A5B4FC]">
                            {(node.host.cpu_percent || 0).toFixed(1)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-[#6E7685]">MEM</div>
                          <div className="font-mono-num font-medium text-emerald-300">
                            {(node.host.mem_percent || 0).toFixed(0)}%
                          </div>
                        </div>
                      </div>
                      <div className="hidden h-9 w-[150px] rounded-md border border-white/[0.05] bg-[#0B0C10] px-1.5 py-1 sm:block">
                        <Sparkline
                          data={hist.cpu}
                          secondaryData={hist.mem}
                          stroke="#7C89FF"
                          secondaryStroke="#10B981"
                          fill="#6E7BF2"
                          width={140}
                          height={28}
                          showEndDot={false}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Services Rows */}
                <div className="divide-y divide-white/[0.045]">
                  {node.services.map((svc) => {
                    const isRunning = ["running", "unhealthy"].includes(svc.status);
                    const svcBeats = beats[`${node.node_id}:${svc.id}`] || [];
                    const isBusy = busyKey?.startsWith(`${node.node_id}:${svc.id}`) ?? false;

                    return (
                      <div
                        key={svc.id}
                        onClick={() => onInspect(node.node_id, svc.id)}
                        className="group flex cursor-pointer items-center justify-between gap-4 px-5 py-3 transition-colors duration-150 hover:bg-white/[0.025]"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              svc.status === "running"
                                ? "bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.55)]"
                                : svc.status === "unhealthy" || svc.status === "starting"
                                  ? "bg-amber-400"
                                  : svc.status === "crashed" || svc.status === "failed"
                                    ? "bg-rose-500"
                                    : "bg-zinc-600"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-[#EDEDED] group-hover:text-white">
                                {svc.name}
                              </span>
                              <span className="font-mono-num rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-[#7A8291]">
                                {svc.group}
                              </span>
                              {svc.health?.state === "healthy" && (
                                <span className="font-mono-num text-[10px] text-emerald-400/90">
                                  {svc.health.latency_ms ? `${svc.health.latency_ms}ms` : "OK"}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Better Stack 28-tick Uptime Bar */}
                        <UptimeBar beats={svcBeats} status={svc.status} />

                        {/* Compact Telemetry Columns */}
                        <div className="font-mono-num hidden w-[210px] items-center justify-end gap-4 text-[11px] text-[#8A92A0] md:flex">
                          <span className="w-14 text-right">
                            {isRunning ? formatDuration(svc.uptime_sec) : "—"}
                          </span>
                          <span className="w-16 text-right text-zinc-300">
                            {isRunning ? formatMemory(svc.memory_mb) : "—"}
                          </span>
                        </div>

                        {/* Subtle Linear Inline Controls */}
                        <div
                          className="flex items-center gap-1 opacity-75 transition-opacity group-hover:opacity-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {svc.kind === "job_script" ? (
                            <button
                              type="button"
                              disabled={!node.online || isBusy}
                              onClick={() => onAction(node.node_id, svc.id, "run_once")}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] text-zinc-200 hover:border-[#6E7BF2]/60 hover:text-white disabled:opacity-35"
                            >
                              <Play className="h-3 w-3" />
                              <span>运行</span>
                            </button>
                          ) : isRunning ? (
                            <>
                              <button
                                type="button"
                                disabled={!node.online || isBusy}
                                onClick={() => onAction(node.node_id, svc.id, "restart")}
                                title="重启"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:border-white/20 hover:text-white disabled:opacity-35"
                              >
                                <RotateCw className={`h-3 w-3 ${isBusy ? "animate-spin" : ""}`} />
                              </button>
                              <button
                                type="button"
                                disabled={!node.online || isBusy}
                                onClick={() => onAction(node.node_id, svc.id, "stop")}
                                title="停止"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-35"
                              >
                                <Square className="h-3 w-3 fill-current" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!node.online || isBusy}
                              onClick={() => onAction(node.node_id, svc.id, "start")}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 text-[11px] text-zinc-300 hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-35"
                            >
                              <Play className="h-3 w-3" />
                              <span>启动</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInspect(node.node_id, svc.id)}
                            title="实时日志"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:border-[#6E7BF2]/60 hover:text-[#A5B4FC]"
                          >
                            <Terminal className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </SpotlightCard>
            );
          })}
        </div>
      </main>
    </div>
  );
}
