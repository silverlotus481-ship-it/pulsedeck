import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  Bot,
  Cpu,
  Globe,
  Layers,
  Loader2,
  Monitor,
  Play,
  Plus,
  RotateCw,
  Server,
  Settings2,
  Square,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { formatDuration, formatMemory } from "../lib/api";
import { LIST_ITEM_VARIANTS, SPRINGS, TACTILE_BUTTON } from "../lib/motion";
import { formatScheduleLabel } from "../lib/schedule";
import type { NodeState, ServiceKind, ServiceRuntimeState } from "../types";
import { AnimatedNumber } from "./AnimatedNumber";
import { StatusPulse } from "./StatusPulse";
import { TelemetryBar } from "./TelemetryBar";

const KIND_META: Record<ServiceKind, { label: string; icon: typeof Globe; chip: string }> = {
  web_service: {
    label: "Web 服务",
    icon: Globe,
    chip: "bg-white/[0.06] text-zinc-200 border-white/10",
  },
  daemon_script: {
    label: "常驻脚本",
    icon: Cpu,
    chip: "bg-sky-500/10 text-sky-300 border-sky-500/20",
  },
  job_script: {
    label: "脚本任务",
    icon: Zap,
    chip: "bg-amber-500/10 text-amber-300 border-amber-500/20",
  },
  external: {
    label: "外部/RPA",
    icon: Bot,
    chip: "bg-teal-500/10 text-teal-300 border-teal-500/20",
  },
};

interface NodeCardProps {
  node: NodeState;
  services: ServiceRuntimeState[];
  busyKey: string | null;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onOpenDrawer: (nodeId: string, serviceId: string) => void;
  onAddService: (node: NodeState) => void;
  onEditService: (node: NodeState, service: ServiceRuntimeState) => void;
  onDeleteNode: (node: NodeState) => void;
}

export function NodeCard({
  node,
  services,
  busyKey,
  onAction,
  onOpenDrawer,
  onAddService,
  onEditService,
  onDeleteNode,
}: NodeCardProps) {
  const [collapsed, setCollapsed] = useState(false);
  const isWindows = node.os.toLowerCase().includes("windows");
  const runningCount = services.filter((s) => s.status === "running").length;
  const issueCount = services.filter((s) =>
    ["unhealthy", "crashed", "failed"].includes(s.status)
  ).length;

  const memSub =
    node.host.mem_total_mb && node.host.mem_total_mb > 0
      ? `${formatMemory(node.host.mem_used_mb || 0)} / ${formatMemory(node.host.mem_total_mb)}`
      : undefined;
  const diskSub =
    node.host.disk_total_gb && node.host.disk_total_gb > 0
      ? `${(node.host.disk_used_gb || 0).toFixed(0)}G / ${node.host.disk_total_gb.toFixed(0)}G`
      : undefined;

  return (
    <motion.section
      layout="position"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRINGS.smooth}
      className={`overflow-hidden rounded-2xl border bg-[#111318]/92 shadow-[0_12px_40px_-20px_rgba(0,0,0,0.85)] backdrop-blur-sm transition-colors ${
        node.online ? "border-white/[0.08]" : "border-rose-500/20 opacity-85"
      }`}
    >
      {/* Node Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] bg-white/[0.015] px-5 py-4">
        <div className="flex min-w-[260px] items-center gap-3.5">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#171B24] text-zinc-200 transition hover:border-white/20 hover:text-[#E2FE52]"
            title={collapsed ? "展开服务列表" : "收起服务列表"}
          >
            {isWindows ? <Monitor className="h-4.5 w-4.5" /> : <Server className="h-4.5 w-4.5" />}
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[15px] font-semibold tracking-tight text-zinc-100">
                {node.name}
              </h2>
              <span className="font-mono-num rounded-md border border-white/[0.08] bg-black/40 px-2 py-0.5 text-[11px] text-zinc-300">
                {node.ip || node.hostname}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  node.online
                    ? "bg-emerald-500/12 text-emerald-300"
                    : "bg-rose-500/15 text-rose-300"
                }`}
              >
                <span className="relative flex h-1.5 w-1.5">
                  {node.online && (
                    <motion.span
                      className="absolute inline-flex h-full w-full rounded-full bg-emerald-400"
                      animate={{ scale: [1, 2.5], opacity: [0.6, 0] }}
                      transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
                    />
                  )}
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                      node.online ? "bg-emerald-400" : "bg-rose-500"
                    }`}
                  />
                </span>
                {node.online ? "在线" : "离线"}
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] text-zinc-500">
              <span>{node.os || "Unknown OS"}</span>
              <span className="text-zinc-700">/</span>
              <span className="font-mono-num">
                运行 <strong className="text-zinc-200">{runningCount}</strong>/{services.length}
              </span>
              {issueCount > 0 && (
                <>
                  <span className="text-zinc-700">/</span>
                  <span className="font-medium text-amber-300">{issueCount} 项异常</span>
                </>
              )}
              {node.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.2 text-[10px] text-zinc-400"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Host Telemetry Bars */}
        <div className="flex flex-1 flex-wrap items-center justify-end gap-4">
          {node.online && (
            <div className="flex min-w-[300px] max-w-[440px] flex-1 items-center gap-4 rounded-xl border border-white/[0.05] bg-black/25 px-3.5 py-2">
              <TelemetryBar label="CPU" percent={node.host.cpu_percent || 0} />
              <TelemetryBar
                label="MEM"
                percent={node.host.mem_percent || 0}
                subtext={memSub}
              />
              <TelemetryBar
                label="DISK"
                percent={node.host.disk_percent || 0}
                subtext={diskSub}
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            {node.online ? (
              <motion.button
                type="button"
                {...TACTILE_BUTTON}
                onClick={() => onAddService(node)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-[#E2FE52]/40 hover:bg-[#E2FE52]/10 hover:text-[#E2FE52]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>纳管服务</span>
              </motion.button>
            ) : (
              <motion.button
                type="button"
                {...TACTILE_BUTTON}
                onClick={() => onDeleteNode(node)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>移除离线节点</span>
              </motion.button>
            )}
          </div>
        </div>
      </div>

      {/* Services List */}
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRINGS.smooth}
            className="overflow-hidden"
          >
            {services.length === 0 ? (
              <div className="flex items-center justify-between px-5 py-7 text-xs text-zinc-500">
                <span>当前筛选条件下该节点暂无匹配服务。</span>
                {node.online && (
                  <button
                    type="button"
                    onClick={() => onAddService(node)}
                    className="text-[#E2FE52] hover:underline"
                  >
                    + 添加第一个服务
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.045]">
                <AnimatePresence mode="popLayout">
                  {services.map((svc) => {
                    const kindInfo = KIND_META[svc.kind] || KIND_META.web_service;
                    const KindIcon = kindInfo.icon;
                    const isRunning = svc.status === "running" || svc.status === "unhealthy";
                    const isJob = svc.kind === "job_script";
                    const keyBase = `${node.node_id}:${svc.id}`;
                    const isBusy = busyKey?.startsWith(keyBase) ?? false;

                    return (
                      <motion.div
                        key={svc.id}
                        layout="position"
                        variants={LIST_ITEM_VARIANTS}
                        initial="hidden"
                        animate="show"
                        exit="exit"
                        onClick={() => onOpenDrawer(node.node_id, svc.id)}
                        className="group flex cursor-pointer flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-white/[0.025]"
                      >
                        {/* Left: Name, Status, Kind, Health */}
                        <div className="flex min-w-[260px] flex-1 items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-[#161A23] text-zinc-400 transition group-hover:border-white/15 group-hover:text-zinc-100">
                            <KindIcon className="h-4 w-4" />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-[13.5px] font-semibold text-zinc-100 group-hover:text-white">
                                {svc.name}
                              </span>
                              <StatusPulse status={svc.status} />
                              <span
                                className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${kindInfo.chip}`}
                              >
                                {kindInfo.label}
                              </span>
                              {svc.kind === "job_script" && svc.config?.schedule_cron && (
                                <span className="font-mono-num inline-flex items-center rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                                  {formatScheduleLabel(svc.config.schedule_cron)}
                                </span>
                              )}
                              {svc.health && svc.health.state !== "none" && (
                                <span
                                  className={`font-mono-num inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] ${
                                    svc.health.state === "healthy"
                                      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
                                      : svc.health.state === "unhealthy"
                                        ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
                                        : "border-white/10 bg-white/[0.04] text-zinc-400"
                                  }`}
                                  title={svc.health.message}
                                >
                                  <Activity className="h-2.5 w-2.5" />
                                  {svc.health.state === "healthy"
                                    ? `${svc.health.message || "健康"}${svc.health.latency_ms ? ` · ${svc.health.latency_ms}ms` : ""}`
                                    : svc.health.message || "探活异常"}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                              <span className="font-mono-num text-zinc-500">{svc.id}</span>
                              {svc.group && (
                                <span className="inline-flex items-center gap-1">
                                  <Layers className="h-3 w-3 text-zinc-600" />
                                  {svc.group}
                                </span>
                              )}
                              {svc.pid && (
                                <span className="font-mono-num text-zinc-400">PID {svc.pid}</span>
                              )}
                              {svc.restart_count > 0 && (
                                <span className="font-mono-num text-amber-400/90">
                                  自愈 {svc.restart_count} 次
                                </span>
                              )}
                              {svc.last_error && (
                                <span className="max-w-[300px] truncate text-rose-400/90">
                                  {svc.last_error}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Middle: Metrics */}
                        <div className="flex items-center gap-5 text-xs text-zinc-400">
                          <div className="hidden w-[72px] text-right sm:block">
                            <div className="text-[10px] text-zinc-500">运行时长</div>
                            <div className="font-mono-num text-zinc-300">
                              {isRunning ? formatDuration(svc.uptime_sec) : "—"}
                            </div>
                          </div>
                          <div className="hidden w-[64px] text-right md:block">
                            <div className="text-[10px] text-zinc-500">CPU</div>
                            <div className="text-zinc-200">
                              {isRunning ? (
                                <AnimatedNumber value={svc.cpu_percent} decimals={1} suffix="%" />
                              ) : (
                                <span className="font-mono-num text-zinc-600">—</span>
                              )}
                            </div>
                          </div>
                          <div className="hidden w-[76px] text-right md:block">
                            <div className="text-[10px] text-zinc-500">内存</div>
                            <div className="font-mono-num text-zinc-200">
                              {isRunning ? formatMemory(svc.memory_mb) : <span className="text-zinc-600">—</span>}
                            </div>
                          </div>
                        </div>

                        {/* Right: Tactile Action Buttons */}
                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isJob ? (
                            <motion.button
                              type="button"
                              disabled={!node.online || isBusy}
                              {...TACTILE_BUTTON}
                              onClick={() => onAction(node.node_id, svc.id, "run_once")}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E2FE52]/30 bg-[#E2FE52]/12 px-2.5 py-1.5 text-[11px] font-medium text-[#E2FE52] transition hover:bg-[#E2FE52]/20 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Play className="h-3.5 w-3.5 fill-current" />
                              )}
                              <span>运行</span>
                            </motion.button>
                          ) : (
                            <>
                              {!isRunning ? (
                                <motion.button
                                  type="button"
                                  disabled={!node.online || isBusy}
                                  {...TACTILE_BUTTON}
                                  onClick={() => onAction(node.node_id, svc.id, "start")}
                                  title="启动服务"
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/12 px-2.5 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Play className="h-3.5 w-3.5 fill-current" />
                                  )}
                                  <span>启动</span>
                                </motion.button>
                              ) : (
                                <>
                                  <motion.button
                                    type="button"
                                    disabled={!node.online || isBusy}
                                    {...TACTILE_BUTTON}
                                    onClick={() => onAction(node.node_id, svc.id, "restart")}
                                    title="重启服务"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 transition hover:border-amber-400/40 hover:bg-amber-400/12 hover:text-amber-300 disabled:opacity-40"
                                  >
                                    <RotateCw className={`h-3.5 w-3.5 ${isBusy ? "animate-spin" : ""}`} />
                                  </motion.button>
                                  <motion.button
                                    type="button"
                                    disabled={!node.online || isBusy}
                                    {...TACTILE_BUTTON}
                                    onClick={() => onAction(node.node_id, svc.id, "stop")}
                                    title="停止服务"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                                  >
                                    <Square className="h-3.5 w-3.5 fill-current" />
                                  </motion.button>
                                </>
                              )}
                            </>
                          )}

                          <motion.button
                            type="button"
                            {...TACTILE_BUTTON}
                            onClick={() => onOpenDrawer(node.node_id, svc.id)}
                            title="实时终端日志"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-zinc-200 transition hover:border-[#E2FE52]/40 hover:bg-[#E2FE52]/10 hover:text-[#E2FE52]"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                            <span>日志</span>
                          </motion.button>

                          {node.online && (
                            <motion.button
                              type="button"
                              {...TACTILE_BUTTON}
                              onClick={() => onEditService(node, svc)}
                              title="编辑服务配置"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-zinc-500 transition hover:border-white/10 hover:bg-white/[0.05] hover:text-zinc-200"
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                            </motion.button>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
