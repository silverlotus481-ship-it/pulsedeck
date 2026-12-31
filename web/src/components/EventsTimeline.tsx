import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, Search, XCircle } from "lucide-react";
import { formatTime } from "../lib/api";
import { PAGE_VARIANTS, SPRINGS } from "../lib/motion";
import type { MonitorEvent } from "../types";

interface EventsTimelineProps {
  events: MonitorEvent[];
  onJumpToService?: (nodeId: string, serviceId: string) => void;
}

export function EventsTimeline({ events, onJumpToService }: EventsTimelineProps) {
  const [level, setLevel] = useState<string>("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      if (level !== "all" && e.level !== level) return false;
      if (
        q &&
        !`${e.node_name} ${e.service_name} ${e.event_type} ${e.message}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [events, level, query]);

  return (
    <motion.div
      variants={PAGE_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className="flex h-full flex-col overflow-hidden p-4"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col overflow-hidden rounded-[3px] border border-[#1D2430] bg-[#0E1117]">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1D2430] bg-[#11151E] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1 rounded-[2px] border border-[#1D2430] bg-[#080A0E] p-0.5 text-[11px]">
            {(
              [
                { id: "all", label: "全部" },
                { id: "error", label: "异常/崩溃" },
                { id: "warning", label: "告警/自愈" },
                { id: "success", label: "恢复/上线" },
                { id: "info", label: "常规" },
              ] as const
            ).map((item) => {
              const active = level === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLevel(item.id)}
                  className={`relative rounded-[2px] px-2.5 py-1 font-medium transition-colors ${
                    active ? "text-[#080A0E]" : "text-[#8A96A8] hover:text-zinc-200"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="event-level-pill"
                      transition={SPRINGS.snappy}
                      className="absolute inset-0 rounded-[2px] bg-[#38BDF8]"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#5B677B]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="过滤节点、服务或事件内容..."
              className="font-mono-num w-64 rounded-[2px] border border-[#242D3D] bg-[#080A0E] py-1 pr-2.5 pl-8 text-xs text-zinc-100 placeholder-[#5B677B] outline-none focus:border-[#38BDF8]"
            />
          </div>
        </div>

        {/* Dense Event Table */}
        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-6 py-16 text-center text-xs text-[#606C80]">暂无匹配的系统事件记录。</div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[#0F131B]">
                <tr className="border-b border-[#1D2430] text-[10.5px] font-medium text-[#6B778A]">
                  <th className="w-36 px-4 py-2">时间</th>
                  <th className="w-20 px-2 py-2">级别</th>
                  <th className="w-40 px-2 py-2">主机</th>
                  <th className="w-40 px-2 py-2">服务</th>
                  <th className="px-2 py-2">内容</th>
                  <th className="hidden w-36 px-4 py-2 text-right md:table-cell">类型</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#171C24]">
                {filtered.map((ev) => {
                  const Icon =
                    ev.level === "error"
                      ? XCircle
                      : ev.level === "warning"
                        ? AlertTriangle
                        : ev.level === "success"
                          ? CheckCircle2
                          : Info;
                  const tone =
                    ev.level === "error"
                      ? "text-rose-400"
                      : ev.level === "warning"
                        ? "text-[#F59E0B]"
                        : ev.level === "success"
                          ? "text-emerald-400"
                          : "text-[#38BDF8]";

                  return (
                    <tr
                      key={ev.id}
                      onClick={() => {
                        if (ev.service_id && onJumpToService) {
                          onJumpToService(ev.node_id, ev.service_id);
                        }
                      }}
                      className={`transition-colors ${
                        ev.service_id && onJumpToService ? "cursor-pointer hover:bg-[#131822]" : ""
                      }`}
                    >
                      <td className="font-mono-num whitespace-nowrap px-4 py-2 text-[11px] text-[#6B778A]">
                        {formatTime(ev.ts)}
                      </td>
                      <td className="px-2 py-2">
                        <span className={`font-mono-num inline-flex items-center gap-1 text-[10.5px] uppercase ${tone}`}>
                          <Icon className="h-3 w-3" />
                          {ev.level}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-[#B8C4D4]">{ev.node_name || ev.node_id}</td>
                      <td className="font-mono-num px-2 py-2 text-[11px] text-[#8A96A8]">
                        {ev.service_name || "—"}
                      </td>
                      <td className="px-2 py-2 text-zinc-100">{ev.message}</td>
                      <td className="font-mono-num hidden px-4 py-2 text-right text-[10.5px] text-[#5B677B] md:table-cell">
                        {ev.event_type}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </motion.div>
  );
}
