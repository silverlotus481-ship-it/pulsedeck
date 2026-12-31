import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CornerDownLeft, Play, RotateCw, Search, Server, Terminal, X } from "lucide-react";
import type { NodeState, ServiceRuntimeState } from "../types";

interface CommandPaletteProps {
  open: boolean;
  light?: boolean;
  nodes: NodeState[];
  onClose: () => void;
  onInspect: (nodeId: string, serviceId: string) => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onSelectStyle: (style: "linear" | "braun" | "cockpit") => void;
}

export function CommandPalette({
  open,
  light = false,
  nodes,
  onClose,
  onInspect,
  onAction,
  onSelectStyle,
}: CommandPaletteProps) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);

  const items = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list: {
      key: string;
      label: string;
      sub: string;
      tag: string;
      kind: "service" | "style";
      node?: NodeState;
      service?: ServiceRuntimeState;
      styleId?: "linear" | "braun" | "cockpit";
    }[] = [];

    for (const node of nodes) {
      for (const svc of node.services) {
        const hay = `${node.name} ${node.ip} ${svc.name} ${svc.id} ${svc.group}`.toLowerCase();
        if (!query || hay.includes(query)) {
          list.push({
            key: `${node.node_id}:${svc.id}`,
            label: svc.name,
            sub: `${node.name} (${node.ip}) · ${svc.status}`,
            tag: svc.group || svc.kind,
            kind: "service",
            node,
            service: svc,
          });
        }
      }
    }

    const styles: { id: "linear" | "braun" | "cockpit"; label: string; sub: string }[] = [
      { id: "linear", label: "切换风格 A：Linear × Vercel 静奢暗黑", sub: "1px 镜面高光 + 拓扑光脉 + 30格心跳" },
      { id: "braun", label: "切换风格 B：Braun 德系工业测控仪", sub: "暖岩灰机身 + 博朗橙信号灯 + 示波器刻度" },
      { id: "cockpit", label: "切换风格 C：Bloomberg × Tufte 战情分屏", sub: "4机并排矩阵 + 右侧常驻实时终端" },
    ];
    for (const st of styles) {
      if (!query || `${st.label} ${st.sub}`.toLowerCase().includes(query)) {
        list.push({
          key: `style:${st.id}`,
          label: st.label,
          sub: st.sub,
          tag: "主题",
          kind: "style",
          styleId: st.id,
        });
      }
    }
    return list.slice(0, 14);
  }, [nodes, q]);

  useEffect(() => {
    setCursor(0);
  }, [q, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setCursor((c) => Math.min(items.length - 1, c + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCursor((c) => Math.max(0, c - 1));
      } else if (e.key === "Enter" && items[cursor]) {
        e.preventDefault();
        const picked = items[cursor];
        if (picked.kind === "style" && picked.styleId) {
          onSelectStyle(picked.styleId);
        } else if (picked.node && picked.service) {
          onInspect(picked.node.node_id, picked.service.id);
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, cursor, onClose, onInspect, onSelectStyle]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[13vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className={`fixed inset-0 ${light ? "bg-[#141414]/35" : "bg-black/70"} backdrop-blur-xs`}
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={`relative z-10 w-full max-w-[580px] overflow-hidden border shadow-2xl ${
              light
                ? "rounded-[4px] border-[#191919] bg-[#F6F5F1] text-[#141414]"
                : "rounded-xl border-white/[0.11] bg-[#121318]/96 text-zinc-100 backdrop-blur-xl"
            }`}
          >
            <div
              className={`flex items-center gap-3 border-b px-4 py-3 ${
                light ? "border-[#D4CFC6]" : "border-white/[0.07]"
              }`}
            >
              <Search className={`h-4 w-4 shrink-0 ${light ? "text-[#6E695F]" : "text-zinc-500"}`} />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索任意节点、服务、日志或切换设计风格..."
                className={`w-full bg-transparent text-[13px] outline-none ${
                  light ? "placeholder-[#8A857C]" : "placeholder-zinc-500"
                }`}
              />
              <button
                type="button"
                onClick={onClose}
                className={`rounded p-1 ${light ? "hover:bg-black/5" : "hover:bg-white/10"}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="max-h-[360px] overflow-y-auto p-1.5">
              {items.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs opacity-60">未找到匹配项</div>
              ) : (
                items.map((item, idx) => {
                  const active = idx === cursor;
                  const isRunning = item.service && ["running", "unhealthy"].includes(item.service.status);
                  return (
                    <div
                      key={item.key}
                      onMouseEnter={() => setCursor(idx)}
                      onClick={() => {
                        if (item.kind === "style" && item.styleId) onSelectStyle(item.styleId);
                        else if (item.node && item.service) onInspect(item.node.node_id, item.service.id);
                        onClose();
                      }}
                      className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition-colors ${
                        light
                          ? active
                            ? "rounded-[2px] bg-[#E8E5DF] text-[#141414]"
                            : "rounded-[2px] text-[#33312E]"
                          : active
                            ? "rounded-lg bg-white/[0.07] text-white"
                            : "rounded-lg text-zinc-300"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {item.kind === "style" ? (
                          <Server className="h-3.5 w-3.5 shrink-0 opacity-60" />
                        ) : (
                          <Terminal className="h-3.5 w-3.5 shrink-0 opacity-60" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate font-medium">{item.label}</div>
                          <div className="font-mono-num truncate text-[11px] opacity-55">{item.sub}</div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {item.node && item.service && item.node.online && (
                          <button
                            type="button"
                            onClick={() => {
                              onAction(
                                item.node!.node_id,
                                item.service!.id,
                                item.service!.kind === "job_script"
                                  ? "run_once"
                                  : isRunning
                                    ? "restart"
                                    : "start"
                              );
                              onClose();
                            }}
                            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium ${
                              light
                                ? "border border-[#C9C4BA] bg-white hover:border-[#E96A26] hover:text-[#E96A26]"
                                : "border border-white/10 bg-white/[0.04] hover:border-white/25 hover:text-white"
                            }`}
                          >
                            {isRunning ? <RotateCw className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
                            <span>{item.service.kind === "job_script" ? "运行" : isRunning ? "重启" : "启动"}</span>
                          </button>
                        )}
                        <span className="font-mono-num rounded px-1.5 py-0.5 text-[10px] opacity-55">
                          {item.tag}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div
              className={`flex items-center justify-between border-t px-4 py-2 text-[10px] opacity-60 ${
                light ? "border-[#D4CFC6]" : "border-white/[0.06]"
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <CornerDownLeft className="h-3 w-3" /> 回车查看实时日志
              </span>
              <span className="font-mono-num">ESC 关闭 · 1 / 2 / 3 切风格</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
