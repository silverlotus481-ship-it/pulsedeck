import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell,
  Clock,
  CornerDownLeft,
  Layers,
  Play,
  Plus,
  RotateCw,
  Search,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { nodeShortCode } from "../lib/telemetryStore";
import type { NodeState, ServiceRuntimeState } from "../types";

export type ActiveTab = "overview" | "jobs" | "events" | "alerts";

interface CommandPaletteProps {
  open: boolean;
  nodes: NodeState[];
  onClose: () => void;
  onSelectService: (nodeId: string, serviceId: string) => void;
  onAction: (nodeId: string, serviceId: string, action: "start" | "stop" | "restart" | "run_once") => void;
  onAddService: (node: NodeState) => void;
  onSwitchTab: (tab: ActiveTab) => void;
}

export function CommandPalette({
  open,
  nodes,
  onClose,
  onSelectService,
  onAction,
  onAddService,
  onSwitchTab,
}: CommandPaletteProps) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);

  const items = useMemo(() => {
    const query = q.trim().toLowerCase();
    type PaletteItem = {
      key: string;
      label: string;
      sub: string;
      badge: string;
      type: "service" | "add" | "tab";
      node?: NodeState;
      service?: ServiceRuntimeState;
      tab?: ActiveTab;
    };
    const out: PaletteItem[] = [];

    for (const node of nodes) {
      for (const svc of node.services) {
        const hay = `${node.name} ${node.ip} ${svc.name} ${svc.id} ${svc.group}`.toLowerCase();
        if (!query || hay.includes(query)) {
          out.push({
            key: `svc:${node.node_id}:${svc.id}`,
            label: svc.name,
            sub: `${nodeShortCode(node)} · ${node.name} · ${svc.status}${svc.pid ? ` · PID ${svc.pid}` : ""}`,
            badge: svc.group || svc.kind,
            type: "service",
            node,
            service: svc,
          });
        }
      }
    }

    for (const node of nodes) {
      if (!node.online) continue;
      const hay = `新增 纳管 添加 add ${node.name} ${node.ip}`.toLowerCase();
      if (!query || hay.includes(query)) {
        out.push({
          key: `add:${node.node_id}`,
          label: `在 ${node.name} 添加服务`,
          sub: `${node.ip} · 支持 Web / 脚本 / Docker / 影刀`,
          badge: "添加",
          type: "add",
          node,
        });
      }
    }

    const tabs: { id: ActiveTab; label: string; sub: string }[] = [
      { id: "overview", label: "服务总览", sub: "查看所有主机、服务列表与实时日志" },
      { id: "jobs", label: "脚本 / 影刀", sub: "定时任务触发与影刀运行记录" },
      { id: "events", label: "事件记录", sub: "主机上下线、重启与异常记录" },
      { id: "alerts", label: "告警设置", sub: "Webhook 与通知渠道预留配置" },
    ];
    for (const t of tabs) {
      if (!query || `${t.label} ${t.sub}`.toLowerCase().includes(query)) {
        out.push({
          key: `tab:${t.id}`,
          label: t.label,
          sub: t.sub,
          badge: "视图",
          type: "tab",
          tab: t.id,
        });
      }
    }

    return out.slice(0, 16);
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
        setCursor((c) => Math.min(Math.max(0, items.length - 1), c + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCursor((c) => Math.max(0, c - 1));
      } else if (e.key === "Enter" && items[cursor]) {
        e.preventDefault();
        const item = items[cursor];
        if (item.type === "service" && item.node && item.service) {
          onSwitchTab("overview");
          onSelectService(item.node.node_id, item.service.id);
        } else if (item.type === "add" && item.node) {
          onAddService(item.node);
        } else if (item.type === "tab" && item.tab) {
          onSwitchTab(item.tab);
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, cursor, onClose, onSelectService, onAddService, onSwitchTab]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -6 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 w-full max-w-[600px] overflow-hidden rounded-[4px] border border-[#2B3546] bg-[#0E1117] text-[#E8EEF6] shadow-2xl"
          >
            <div className="flex items-center gap-2.5 border-b border-[#1D2430] bg-[#11151E] px-3.5 py-2.5">
              <Search className="h-4 w-4 shrink-0 text-[#38BDF8]" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="输入服务名、IP 或分组，回车查看实时日志..."
                className="font-mono-num w-full bg-transparent text-xs text-zinc-100 placeholder-[#5B677B] outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                className="rounded-[2px] p-1 text-[#667387] hover:bg-white/5 hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="max-h-[380px] divide-y divide-[#151B25] overflow-y-auto">
              {items.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-[#5B677B]">无匹配项</div>
              ) : (
                items.map((item, idx) => {
                  const active = idx === cursor;
                  const isRunning = item.service && ["running", "unhealthy"].includes(item.service.status);
                  const Icon =
                    item.type === "service"
                      ? Terminal
                      : item.type === "add"
                        ? Plus
                        : item.tab === "jobs"
                          ? Zap
                          : item.tab === "events"
                            ? Clock
                            : item.tab === "alerts"
                              ? Bell
                              : Layers;

                  return (
                    <div
                      key={item.key}
                      onMouseEnter={() => setCursor(idx)}
                      onClick={() => {
                        if (item.type === "service" && item.node && item.service) {
                          onSwitchTab("overview");
                          onSelectService(item.node.node_id, item.service.id);
                        } else if (item.type === "add" && item.node) {
                          onAddService(item.node);
                        } else if (item.type === "tab" && item.tab) {
                          onSwitchTab(item.tab);
                        }
                        onClose();
                      }}
                      className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-xs transition-colors ${
                        active ? "bg-[#142235] text-white" : "text-[#C9D3E2] hover:bg-[#131822]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${active ? "text-[#38BDF8]" : "text-[#637085]"}`}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{item.label}</div>
                          <div className="font-mono-num truncate text-[10.5px] text-[#6B778A]">
                            {item.sub}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {item.type === "service" && item.node && item.service && item.node.online && (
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
                            className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#293447] bg-[#131924] px-2 py-0.5 text-[10px] text-[#C9D3E2] hover:border-[#38BDF8] hover:text-[#38BDF8]"
                          >
                            {isRunning ? <RotateCw className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
                            <span>{item.service.kind === "job_script" ? "运行" : isRunning ? "重启" : "启动"}</span>
                          </button>
                        )}
                        <span className="font-mono-num rounded-[2px] border border-[#1E2634] bg-[#0B0E14] px-1.5 py-0.5 text-[10px] text-[#7A879B]">
                          {item.badge}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#1D2430] bg-[#0B0E14] px-3.5 py-1.5 text-[10.5px] text-[#606C80]">
              <span className="inline-flex items-center gap-1">
                <CornerDownLeft className="h-3 w-3" /> 回车查看
              </span>
              <span>↑↓ 选择 · ESC 关闭</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
