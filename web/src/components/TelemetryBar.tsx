import { motion } from "motion/react";
import { SPRINGS } from "../lib/motion";
import { AnimatedNumber } from "./AnimatedNumber";

interface TelemetryBarProps {
  label: string;
  percent: number;
  subtext?: string;
}

export function TelemetryBar({ label, percent, subtext }: TelemetryBarProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const barColor =
    clamped >= 90
      ? "bg-rose-500"
      : clamped >= 75
        ? "bg-amber-400"
        : "bg-[#E2FE52]";

  return (
    <div className="min-w-[108px] flex-1">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-medium tracking-wide text-zinc-400 uppercase">{label}</span>
        <span className="text-zinc-200">
          <AnimatedNumber value={clamped} decimals={0} suffix="%" className="text-xs font-semibold" />
        </span>
      </div>
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <motion.div
          className={`h-full w-full origin-left rounded-full ${barColor}`}
          initial={false}
          animate={{ scaleX: Math.max(0.02, clamped / 100) }}
          transition={SPRINGS.fluid}
        />
      </div>
      {subtext && (
        <div className="font-mono-num mt-1 truncate text-[10px] text-zinc-500">{subtext}</div>
      )}
    </div>
  );
}
