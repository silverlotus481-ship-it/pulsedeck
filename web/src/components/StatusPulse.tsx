import { motion } from "motion/react";
import type { ServiceStatus } from "../types";

const STATUS_META: Record<
  ServiceStatus,
  { label: string; dot: string; ring: string; pill: string; pulse: boolean }
> = {
  running: {
    label: "运行中",
    dot: "bg-emerald-400",
    ring: "bg-emerald-400/50",
    pill: "bg-emerald-500/12 text-emerald-300 border-emerald-500/25",
    pulse: true,
  },
  starting: {
    label: "启动中",
    dot: "bg-amber-400",
    ring: "bg-amber-400/50",
    pill: "bg-amber-500/12 text-amber-300 border-amber-500/25",
    pulse: true,
  },
  unhealthy: {
    label: "探活异常",
    dot: "bg-amber-400",
    ring: "bg-amber-400/60",
    pill: "bg-amber-500/15 text-amber-300 border-amber-500/35",
    pulse: true,
  },
  crashed: {
    label: "已崩溃",
    dot: "bg-rose-500",
    ring: "bg-rose-500/60",
    pill: "bg-rose-500/15 text-rose-300 border-rose-500/35",
    pulse: true,
  },
  failed: {
    label: "执行失败",
    dot: "bg-rose-500",
    ring: "bg-rose-500/50",
    pill: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    pulse: false,
  },
  completed: {
    label: "已完成",
    dot: "bg-sky-400",
    ring: "bg-sky-400/40",
    pill: "bg-sky-500/12 text-sky-300 border-sky-500/25",
    pulse: false,
  },
  stopped: {
    label: "已停止",
    dot: "bg-zinc-500",
    ring: "bg-zinc-500/30",
    pill: "bg-zinc-500/12 text-zinc-400 border-zinc-600/30",
    pulse: false,
  },
  unknown: {
    label: "待探测",
    dot: "bg-zinc-400",
    ring: "bg-zinc-400/30",
    pill: "bg-zinc-500/12 text-zinc-300 border-zinc-600/30",
    pulse: false,
  },
  offline: {
    label: "节点离线",
    dot: "bg-zinc-600",
    ring: "bg-zinc-600/30",
    pill: "bg-zinc-800/70 text-zinc-500 border-zinc-700/50",
    pulse: false,
  },
};

interface StatusPulseProps {
  status: ServiceStatus;
  compact?: boolean;
}

export function StatusPulse({ status, compact = false }: StatusPulseProps) {
  const meta = STATUS_META[status] || STATUS_META.unknown;

  return (
    <motion.span
      layout
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-tight ${meta.pill}`}
    >
      <span className="relative flex h-2 w-2 items-center justify-center">
        {meta.pulse && (
          <motion.span
            aria-hidden
            className={`absolute inline-flex h-full w-full rounded-full ${meta.ring}`}
            animate={{ scale: [1, 2.3], opacity: [0.65, 0] }}
            transition={{
              duration: status === "running" ? 2.2 : 1.1,
              repeat: Infinity,
              ease: "easeOut",
            }}
          />
        )}
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      </span>
      {!compact && <span>{meta.label}</span>}
    </motion.span>
  );
}
