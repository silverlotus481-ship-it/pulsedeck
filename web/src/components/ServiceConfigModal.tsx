import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bot, Clock, Cpu, Globe, Loader2, Trash2, X, Zap } from "lucide-react";
import { SPRINGS, TACTILE_BUTTON } from "../lib/motion";
import {
  DEFAULT_SCHEDULE_STATE,
  formatScheduleLabel,
  parseScheduleExpr,
  serializeScheduleState,
  WEEKDAY_OPTIONS,
  type IntervalUnit,
  type ScheduleMode,
  type ScheduleState,
} from "../lib/schedule";
import type { ExternalDriver, HealthCheckType, NodeState, ServiceConfig, ServiceKind } from "../types";

interface ServiceConfigModalProps {
  open: boolean;
  node: NodeState | null;
  initial: ServiceConfig | null;
  isEdit: boolean;
  onClose: () => void;
  onSave: (nodeId: string, config: ServiceConfig, startNow: boolean) => Promise<void>;
  onDelete?: (nodeId: string, serviceId: string) => Promise<void>;
}

const EMPTY_CONFIG = (): ServiceConfig => ({
  id: "",
  name: "",
  kind: "web_service",
  group: "核心服务",
  description: "",
  command: "",
  cwd: "",
  env: {},
  auto_start: true,
  auto_restart: true,
  max_restarts: 5,
  restart_delay_sec: 3,
  stop_timeout_sec: 8,
  schedule_cron: "",
  health_check: {
    type: "http",
    target: "http://127.0.0.1:8000/health",
    interval_sec: 10,
    timeout_sec: 3,
    expected_status: 200,
  },
  external: {
    driver: "process_match",
    target: "",
    start_cmd: "",
    stop_cmd: "",
    restart_cmd: "",
    log_files: [],
  },
});

const KIND_OPTIONS: { id: ServiceKind; label: string; icon: typeof Globe }[] = [
  { id: "web_service", label: "Web 服务", icon: Globe },
  { id: "daemon_script", label: "常驻脚本", icon: Cpu },
  { id: "job_script", label: "脚本任务", icon: Zap },
  { id: "external", label: "外部 / Docker / 影刀", icon: Bot },
];

export function ServiceConfigModal({
  open,
  node,
  initial,
  isEdit,
  onClose,
  onSave,
  onDelete,
}: ServiceConfigModalProps) {
  const [form, setForm] = useState<ServiceConfig>(EMPTY_CONFIG());
  const [envText, setEnvText] = useState("");
  const [logFilesText, setLogFilesText] = useState("");
  const [schedule, setSchedule] = useState<ScheduleState>({ ...DEFAULT_SCHEDULE_STATE });
  const [startNow, setStartNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const base = initial ? structuredClone(initial) : EMPTY_CONFIG();
    setForm(base);
    setSchedule(parseScheduleExpr(base.schedule_cron));
    setStartNow(false);
    setEnvText(
      Object.entries(base.env || {})
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")
    );
    setLogFilesText((base.external?.log_files || []).join("\n"));
  }, [open, initial]);

  const applyPreset = (preset: "win_web" | "frappe" | "docker" | "yingdao" | "job") => {
    if (preset === "win_web") {
      setForm({
        ...EMPTY_CONFIG(),
        id: "my-web-api",
        name: "示例 Web 服务",
        kind: "web_service",
        group: "Web 服务",
        command: "python -m uvicorn main:app --host 0.0.0.0 --port 8001",
        cwd: "D:\\services\\my-web-api",
        health_check: {
          type: "http",
          target: "http://127.0.0.1:8001/health",
          interval_sec: 10,
          timeout_sec: 3,
          expected_status: 200,
        },
      });
      setLogFilesText("");
    } else if (preset === "frappe") {
      const cfg: ServiceConfig = {
        ...EMPTY_CONFIG(),
        id: "frappe-os",
        name: "Frappe OS 系统",
        kind: "external",
        group: "Frappe",
        auto_start: false,
        auto_restart: false,
        health_check: {
          type: "http",
          target: "http://127.0.0.1/api/method/ping",
          interval_sec: 10,
          timeout_sec: 4,
          expected_status: 200,
        },
        external: {
          driver: "systemd",
          target: "frappe-web.service",
          start_cmd: "",
          stop_cmd: "",
          restart_cmd: "",
          log_files: [
            "/home/frappe/frappe-bench/logs/web.log",
            "/home/frappe/frappe-bench/logs/frappe.log",
          ],
        },
      };
      setForm(cfg);
      setLogFilesText(cfg.external.log_files.join("\n"));
    } else if (preset === "docker") {
      setForm({
        ...EMPTY_CONFIG(),
        id: "docker-app",
        name: "Docker 容器服务",
        kind: "external",
        group: "Docker 容器",
        auto_start: false,
        auto_restart: false,
        health_check: { type: "none", target: "", interval_sec: 10, timeout_sec: 3, expected_status: 200 },
        external: {
          driver: "docker",
          target: "my-container-name",
          start_cmd: "",
          stop_cmd: "",
          restart_cmd: "",
          log_files: [],
        },
      });
      setLogFilesText("");
    } else if (preset === "yingdao") {
      const cfg: ServiceConfig = {
        ...EMPTY_CONFIG(),
        id: "yingdao-rpa",
        name: "影刀 RPA 客户端",
        kind: "external",
        group: "影刀 RPA",
        auto_start: false,
        auto_restart: false,
        health_check: { type: "none", target: "", interval_sec: 10, timeout_sec: 3, expected_status: 200 },
        external: {
          driver: "process_match",
          target: "ShadowBot",
          start_cmd: "",
          stop_cmd: "",
          restart_cmd: "",
          log_files: ["%LOCALAPPDATA%\\ShadowBot\\log\\*.log"],
        },
      };
      setForm(cfg);
      setLogFilesText(cfg.external.log_files.join("\n"));
    } else if (preset === "job") {
      setForm({
        ...EMPTY_CONFIG(),
        id: "sync-script",
        name: "数据同步脚本",
        kind: "job_script",
        group: "自动化脚本",
        command: "python sync_orders.py",
        cwd: "D:\\scripts",
        auto_start: false,
        auto_restart: false,
        schedule_cron: "daily:09:00",
        health_check: { type: "none", target: "", interval_sec: 10, timeout_sec: 3, expected_status: 200 },
      });
      setSchedule(parseScheduleExpr("daily:09:00"));
      setLogFilesText("");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!node) return;
    const env: Record<string, string> = {};
    for (const line of envText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes("=")) continue;
      const idx = trimmed.indexOf("=");
      env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
    }
    const logFiles = logFilesText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: ServiceConfig = {
      ...form,
      id: form.id.trim(),
      name: form.name.trim() || form.id.trim(),
      schedule_cron: form.kind === "job_script" ? serializeScheduleState(schedule) : "",
      env,
      external: { ...form.external, log_files: logFiles },
    };

    setSaving(true);
    try {
      await onSave(node.node_id, payload, startNow);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!node || !onDelete || !form.id) return;
    setDeleting(true);
    try {
      await onDelete(node.node_id, form.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const inputCls =
    "w-full rounded-[3px] border border-[#242D3D] bg-[#080A0E] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-[#505B6E] outline-none focus:border-[#38BDF8]";

  return (
    <AnimatePresence>
      {open && node && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={SPRINGS.smooth}
            className="relative z-10 flex max-h-[90vh] w-full max-w-[660px] flex-col overflow-hidden rounded-[4px] border border-[#2B3546] bg-[#0E1117] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#1D2430] bg-[#11151E] px-5 py-3.5">
              <div>
                <h3 className="text-[13.5px] font-semibold text-white">
                  {isEdit ? `编辑服务 · ${form.name}` : `添加服务 · ${node.name}`}
                </h3>
                <p className="mt-0.5 text-[11px] text-[#6B778A]">
                  主机 {node.ip} · 保存后自动同步到该机器配置文件
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-[2px] p-1 text-[#6B778A] hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
                {!isEdit && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-[#6B778A]">常用模板：</span>
                    {(
                      [
                        { key: "win_web", label: "Windows Web CMD" },
                        { key: "docker", label: "Docker 容器" },
                        { key: "frappe", label: "Ubuntu Frappe" },
                        { key: "yingdao", label: "影刀 RPA" },
                        { key: "job", label: "定时脚本" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => applyPreset(p.key)}
                        className="rounded-[2px] border border-[#242D3D] bg-[#131822] px-2 py-1 text-[11px] text-[#B8C4D4] transition hover:border-[#38BDF8] hover:text-[#38BDF8]"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Kind Selector */}
                <div>
                  <label className="mb-1.5 block text-[11px] text-[#8A96A8]">服务类型</label>
                  <div className="grid grid-cols-2 gap-1 rounded-[3px] border border-[#1D2430] bg-[#080A0E] p-1 sm:grid-cols-4">
                    {KIND_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const active = form.kind === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              kind: opt.id,
                              auto_start: opt.id === "web_service" || opt.id === "daemon_script",
                              auto_restart: opt.id === "web_service" || opt.id === "daemon_script",
                            }))
                          }
                          className={`relative flex items-center justify-center gap-1.5 rounded-[2px] px-2 py-1.5 text-[11px] font-medium transition-colors ${
                            active ? "text-[#080A0E]" : "text-[#8A96A8] hover:text-zinc-200"
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="modal-kind-pill"
                              transition={SPRINGS.snappy}
                              className="absolute inset-0 rounded-[2px] bg-[#38BDF8]"
                            />
                          )}
                          <Icon className="relative z-10 h-3.5 w-3.5" />
                          <span className="relative z-10 truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Identity */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#8A96A8]">服务 ID *</label>
                    <input
                      required
                      disabled={isEdit}
                      value={form.id}
                      onChange={(e) => setForm((f) => ({ ...f, id: e.target.value }))}
                      placeholder="例如: order-web"
                      className={`font-mono-num ${inputCls} disabled:opacity-45`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#8A96A8]">显示名称 *</label>
                    <input
                      required
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="例如: 订单服务"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#8A96A8]">分组</label>
                    <input
                      value={form.group}
                      onChange={(e) => setForm((f) => ({ ...f, group: e.target.value }))}
                      placeholder="核心服务 / Docker / RPA"
                      className={inputCls}
                    />
                  </div>
                </div>

                {/* Managed vs External */}
                {form.kind !== "external" ? (
                  <div className="space-y-3 rounded-[3px] border border-[#1D2430] bg-[#11151E]/60 p-3.5">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#8A96A8]">启动命令 (command) *</label>
                      <input
                        required
                        value={form.command}
                        onChange={(e) => setForm((f) => ({ ...f, command: e.target.value }))}
                        placeholder="python -m uvicorn main:app --host 0.0.0.0 --port 8001"
                        className={`font-mono-num ${inputCls}`}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#8A96A8]">工作目录 (cwd)</label>
                        <input
                          value={form.cwd}
                          onChange={(e) => setForm((f) => ({ ...f, cwd: e.target.value }))}
                          placeholder="D:\services\order-api"
                          className={`font-mono-num ${inputCls}`}
                        />
                      </div>
                      {form.kind !== "job_script" && (
                        <div className="flex items-end gap-5 pb-1.5">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-300">
                            <input
                              type="checkbox"
                              checked={form.auto_start}
                              onChange={(e) => setForm((f) => ({ ...f, auto_start: e.target.checked }))}
                              className="accent-[#38BDF8]"
                            />
                            <span>Agent 开机自启</span>
                          </label>
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-300">
                            <input
                              type="checkbox"
                              checked={form.auto_restart}
                              onChange={(e) => setForm((f) => ({ ...f, auto_restart: e.target.checked }))}
                              className="accent-[#38BDF8]"
                            />
                            <span>崩溃自动拉起</span>
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Visual Daily/Weekly Scheduler for job_script */}
                    {form.kind === "job_script" && (
                      <div className="space-y-3 rounded-[3px] border border-[#242D3D] bg-[#0A0D13] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-200">
                            <Clock className="h-3.5 w-3.5 text-[#F59E0B]" />
                            <span>定时调度策略</span>
                          </label>
                          <span className="font-mono-num rounded-[2px] border border-[#F59E0B]/35 bg-[#F59E0B]/12 px-2 py-0.5 text-[10px] text-[#F59E0B]">
                            {formatScheduleLabel(serializeScheduleState(schedule))}
                          </span>
                        </div>

                        <div className="grid grid-cols-4 gap-1 rounded-[2px] border border-[#1D2430] bg-[#080A0E] p-1">
                          {(
                            [
                              { id: "manual", label: "仅手动" },
                              { id: "interval", label: "固定间隔" },
                              { id: "daily", label: "每天定时" },
                              { id: "weekly", label: "每周定时" },
                            ] as { id: ScheduleMode; label: string }[]
                          ).map((m) => {
                            const active = schedule.mode === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => setSchedule((s) => ({ ...s, mode: m.id }))}
                                className={`relative rounded-[2px] py-1.5 text-[11px] font-medium transition-colors ${
                                  active ? "text-[#080A0E]" : "text-[#8A96A8] hover:text-zinc-200"
                                }`}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="schedule-mode-pill"
                                    transition={SPRINGS.snappy}
                                    className="absolute inset-0 rounded-[2px] bg-[#F59E0B]"
                                  />
                                )}
                                <span className="relative z-10">{m.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {schedule.mode === "interval" && (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-[#8A96A8]">每隔</span>
                            <input
                              type="number"
                              min={1}
                              max={9999}
                              value={schedule.intervalValue}
                              onChange={(e) =>
                                setSchedule((s) => ({
                                  ...s,
                                  intervalValue: Math.max(1, parseInt(e.target.value, 10) || 1),
                                }))
                              }
                              className="font-mono-num w-20 rounded-[2px] border border-[#242D3D] bg-[#11151E] px-2.5 py-1 text-zinc-100 outline-none focus:border-[#F59E0B]"
                            />
                            <select
                              value={schedule.intervalUnit}
                              onChange={(e) =>
                                setSchedule((s) => ({
                                  ...s,
                                  intervalUnit: e.target.value as IntervalUnit,
                                }))
                              }
                              className="rounded-[2px] border border-[#242D3D] bg-[#11151E] px-2.5 py-1 text-zinc-100 outline-none focus:border-[#F59E0B]"
                            >
                              <option value="s">秒</option>
                              <option value="m">分钟</option>
                              <option value="h">小时</option>
                              <option value="d">天</option>
                            </select>
                            <span className="text-[11px] text-[#8A96A8]">执行一次</span>
                          </div>
                        )}

                        {schedule.mode === "daily" && (
                          <div className="flex items-center gap-3">
                            <span className="text-[11px] text-[#8A96A8]">每天执行时间：</span>
                            <input
                              type="time"
                              value={schedule.time}
                              onChange={(e) =>
                                setSchedule((s) => ({ ...s, time: e.target.value || "09:00" }))
                              }
                              className="font-mono-num rounded-[2px] border border-[#242D3D] bg-[#11151E] px-2.5 py-1 text-zinc-100 outline-none focus:border-[#F59E0B]"
                            />
                            <span className="text-[10px] text-[#606C80]">按目标机本地时钟触发</span>
                          </div>
                        )}

                        {schedule.mode === "weekly" && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-[#8A96A8]">选择星期（可多选）：</span>
                              <div className="flex gap-1.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => setSchedule((s) => ({ ...s, weekdays: [1, 2, 3, 4, 5] }))}
                                  className="rounded-[2px] border border-[#242D3D] bg-[#131822] px-2 py-0.5 text-zinc-300 hover:border-[#F59E0B] hover:text-[#F59E0B]"
                                >
                                  工作日
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSchedule((s) => ({ ...s, weekdays: [6, 7] }))}
                                  className="rounded-[2px] border border-[#242D3D] bg-[#131822] px-2 py-0.5 text-zinc-300 hover:border-[#F59E0B] hover:text-[#F59E0B]"
                                >
                                  周末
                                </button>
                              </div>
                            </div>
                            <div className="grid grid-cols-7 gap-1">
                              {WEEKDAY_OPTIONS.map((w) => {
                                const picked = schedule.weekdays.includes(w.day);
                                return (
                                  <button
                                    key={w.day}
                                    type="button"
                                    onClick={() =>
                                      setSchedule((s) => {
                                        const has = s.weekdays.includes(w.day);
                                        if (has && s.weekdays.length === 1) return s;
                                        const next = has
                                          ? s.weekdays.filter((d) => d !== w.day)
                                          : [...s.weekdays, w.day].sort((a, b) => a - b);
                                        return { ...s, weekdays: next };
                                      })
                                    }
                                    className={`rounded-[2px] border py-1 text-[11px] font-medium transition ${
                                      picked
                                        ? "border-[#F59E0B]/70 bg-[#F59E0B]/18 text-[#F59E0B]"
                                        : "border-[#1D2430] bg-[#11151E] text-[#7D8898] hover:text-zinc-200"
                                    }`}
                                  >
                                    {w.label}
                                  </button>
                                );
                              })}
                            </div>
                            <div className="flex items-center gap-3 pt-0.5">
                              <span className="text-[11px] text-[#8A96A8]">执行时间：</span>
                              <input
                                type="time"
                                value={schedule.time}
                                onChange={(e) =>
                                  setSchedule((s) => ({ ...s, time: e.target.value || "09:00" }))
                                }
                                className="font-mono-num rounded-[2px] border border-[#242D3D] bg-[#11151E] px-2.5 py-1 text-zinc-100 outline-none focus:border-[#F59E0B]"
                              />
                              <span className="text-[10px] text-[#606C80]">按目标机本地时钟触发</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <label className="mb-1 block text-[11px] text-[#8A96A8]">
                        环境变量（每行 KEY=VALUE，可选）
                      </label>
                      <textarea
                        rows={2}
                        value={envText}
                        onChange={(e) => setEnvText(e.target.value)}
                        placeholder="PORT=8001&#10;VIRTUAL_ENV=D:\venvs\my-app"
                        className={`font-mono-num ${inputCls}`}
                      />
                      <p className="mt-1 text-[10px] text-[#606C80]">
                        提示：工作目录下存在 <code className="text-zinc-300">.venv</code> /{" "}
                        <code className="text-zinc-300">venv</code> 将自动激活；Conda 环境可填{" "}
                        <code className="text-zinc-300">VIRTUAL_ENV=环境目录</code>。
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-[3px] border border-[#1D2430] bg-[#11151E]/60 p-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#8A96A8]">外部适配器驱动</label>
                        <select
                          value={form.external.driver}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              external: { ...f.external, driver: e.target.value as ExternalDriver },
                            }))
                          }
                          className={inputCls}
                        >
                          <option value="docker">docker（Docker 容器 · 自动拉实时日志）</option>
                          <option value="process_match">process_match（进程匹配 · 影刀 RPA）</option>
                          <option value="systemd">systemd（Ubuntu 系统服务）</option>
                          <option value="supervisor">supervisor（Supervisor 进程组）</option>
                          <option value="command">command（自定义脚本 / 仅探活）</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#8A96A8]">
                          匹配目标（容器名 / 进程名 / Unit）
                        </label>
                        <input
                          value={form.external.target}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              external: { ...f.external, target: e.target.value },
                            }))
                          }
                          placeholder="容器名 或 ShadowBot 或 frappe-web.service"
                          className={`font-mono-num ${inputCls}`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#8A96A8]">自定义启动命令（可选）</label>
                        <input
                          value={form.external.start_cmd}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              external: { ...f.external, start_cmd: e.target.value },
                            }))
                          }
                          placeholder="留空按驱动默认命令"
                          className={`font-mono-num ${inputCls}`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#8A96A8]">自定义重启命令（可选）</label>
                        <input
                          value={form.external.restart_cmd}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              external: { ...f.external, restart_cmd: e.target.value },
                            }))
                          }
                          placeholder="留空按驱动默认命令"
                          className={`font-mono-num ${inputCls}`}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-[#8A96A8]">
                        附加日志文件追踪（每行一个路径，Docker 模式可留空）
                      </label>
                      <textarea
                        rows={2}
                        value={logFilesText}
                        onChange={(e) => setLogFilesText(e.target.value)}
                        placeholder="/home/frappe/frappe-bench/logs/web.log"
                        className={`font-mono-num ${inputCls}`}
                      />
                    </div>
                  </div>
                )}

                {/* Health Check */}
                <div className="space-y-2.5 rounded-[3px] border border-[#1D2430] bg-[#11151E]/60 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-zinc-300">健康检查</span>
                    <span className="text-[10px] text-[#606C80]">
                      不想刷目标服务的 HTTP 访问日志时，推荐用「TCP 端口检查」
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="sm:col-span-4">
                      <label className="mb-1 block text-[11px] text-[#8A96A8]">检查方式</label>
                      <select
                        value={form.health_check.type}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            health_check: {
                              ...f.health_check,
                              type: e.target.value as HealthCheckType,
                            },
                          }))
                        }
                        className={inputCls}
                      >
                        <option value="none">不检查（仅看进程，0请求）</option>
                        <option value="tcp">TCP 端口检查（不刷HTTP日志）</option>
                        <option value="http">HTTP 接口检查</option>
                      </select>
                    </div>
                    <div className="sm:col-span-6">
                      <label className="mb-1 block text-[11px] text-[#8A96A8]">探测地址</label>
                      <input
                        disabled={form.health_check.type === "none"}
                        value={form.health_check.target}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            health_check: { ...f.health_check, target: e.target.value },
                          }))
                        }
                        placeholder={
                          form.health_check.type === "tcp"
                            ? "127.0.0.1:8000 或 8000"
                            : "http://127.0.0.1:8000/health"
                        }
                        className={`font-mono-num ${inputCls} disabled:opacity-40`}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] text-[#8A96A8]">间隔(秒)</label>
                      <input
                        type="number"
                        min={5}
                        max={3600}
                        disabled={form.health_check.type === "none"}
                        value={form.health_check.interval_sec}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            health_check: {
                              ...f.health_check,
                              interval_sec: Math.max(5, parseInt(e.target.value, 10) || 10),
                            },
                          }))
                        }
                        className={`font-mono-num ${inputCls} disabled:opacity-40`}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between border-t border-[#1D2430] bg-[#0B0E14] px-5 py-3">
                <div>
                  {isEdit && onDelete && (
                    <motion.button
                      type="button"
                      disabled={deleting}
                      {...TACTILE_BUTTON}
                      onClick={handleDelete}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      <span>删除服务</span>
                    </motion.button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {(form.kind === "web_service" || form.kind === "daemon_script") && (
                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#B8C4D4]"
                      title="默认关闭，避免录入时与当前手动运行的服务抢占端口"
                    >
                      <input
                        type="checkbox"
                        checked={startNow}
                        onChange={(e) => setStartNow(e.target.checked)}
                        className="accent-[#38BDF8]"
                      />
                      <span>{isEdit ? "保存后立即启动/重启" : "保存后立即启动"}</span>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-[3px] border border-[#242D3D] px-3 py-1.5 text-xs text-[#9AA6B8] hover:bg-white/[0.04]"
                  >
                    取消
                  </button>
                  <motion.button
                    type="submit"
                    disabled={saving}
                    {...TACTILE_BUTTON}
                    className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#38BDF8] px-4 py-1.5 text-xs font-semibold text-[#080A0E] transition hover:brightness-105 disabled:opacity-50"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{startNow ? "保存并启动" : "保存"}</span>
                  </motion.button>
                </div>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
