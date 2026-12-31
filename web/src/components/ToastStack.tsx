import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { SPRINGS } from "../lib/motion";
import type { ToastItem } from "../types";

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[330px] flex-col gap-1.5">
      <AnimatePresence mode="popLayout">
        {toasts.map((t) => {
          const Icon =
            t.level === "success"
              ? CheckCircle2
              : t.level === "error"
                ? AlertCircle
                : Info;
          const tone =
            t.level === "success"
              ? "border-emerald-500/40 text-emerald-400"
              : t.level === "error"
                ? "border-rose-500/45 text-rose-400"
                : "border-[#38BDF8]/40 text-[#38BDF8]";

          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 30 }}
              transition={SPRINGS.snappy}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-[3px] border bg-[#0E1117]/96 px-3 py-2.5 shadow-2xl backdrop-blur-md ${tone}`}
            >
              <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[#E8EEF6]">{t.title}</div>
                {t.detail && (
                  <div className="font-mono-num mt-0.5 line-clamp-2 text-[10.5px] text-[#8A96A8]">
                    {t.detail}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                className="rounded-[2px] p-0.5 text-[#5D6A7D] hover:bg-white/5 hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
