import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Loader2,
  Play,
  Send,
  Settings2,
  Terminal,
  XCircle,
  Zap,
} from "lucide-react";
import { formatMs, formatTime } from "../lib/api";
import { PAGE_VARIANTS, SPRINGS, TACTILE_BUTTON } from "../lib/motion";
import { formatScheduleLabel } from "../lib/schedule";
import { nodeShortCode } from "../lib/telemetryStore";
import type { JobRunRecord, NodeState, ServiceRuntimeState } from "../types";

interface JobsRpaViewProps {
  nodes: NodeState[];
  runs: JobRunRecord[];
  busyKey: string | null;
  onRunJob: (nodeId: string, serviceId: string) => void;
  onInspectJob: (nodeId: string, serviceId: string) => void;
  onEditJob: (node: NodeState, service: ServiceRuntimeState) => void;
  onSendTestRpa: () => Promise<void>;
}

export function JobsRpaView({
  nodes,
  runs,
  busyKey,
  onRunJob,
  onInspectJob,
  onEditJob,
  onSendTestRpa,
}: JobsRpaViewProps) {
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [testing, setTesting] = useState(false);

  const managedJobs: { node: NodeState; service: ServiceRuntimeState }[] = [];
  for (const node of nodes) {
    for (const svc of node.services) {
      if (svc.kind === "job_script") {
        managedJobs.push({ node, service: svc });
      }
    }
  }

  const hookUrl = `${window.location.origin}/api/hooks/report`;
  const rpaSnippet = JSON.stringify(
    {
      node_id: "win-node-01",
      app_name: "影刀-财务对账同步",
      kind: "rpa",
      status: "success",
      trigger: "manual",
      summary: "本次同步 128 条单据，耗时正常",
      duration_ms: 14200,
    },
    null,
    2
  );

  const copySnippet = async () => {
    await navigator.clipboard.writeText(`POST ${hookUrl}\nContent-Type: application/json\n\n${rpaSnippet}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      await onSendTestRpa();
    } finally {
      setTesting(false);
    }
  };

  return (
    <motion.div
      variants={PAGE_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className="h-full overflow-y-auto p-4"
    >
      <div className="mx-auto max-w-[1440px] space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Managed Job Scripts */}
          <div className="rounded-[3px] border border-[#1D2430] bg-[#0E1117] lg:col-span-7">
            <div className="flex items-center justify-between border-b border-[#1D2430] bg-[#11151E] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <Zap className="h-3.5 w-3.5 text-[#F59E0B]" />
                <span className="text-xs font-semibold text-white">定时脚本</span>
                <span className="font-mono-num rounded-[2px] border border-[#242D3D] bg-[#0B0E14] px-1.5 py-0.5 text-[10px] text-[#8A96A8]">
                  {managedJobs.length}
                </span>
              </div>
              <span className="font-mono-num text-[10.5px] text-[#606C80]">
                支持手动 / 间隔 / 每天定时 / 每周定时
              </span>
            </div>

            {managedJobs.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-[#606C80]">
                暂无定时脚本，可在「服务总览」顶部主机卡片点击 <strong className="text-[#38BDF8]">+ 添加</strong>。
              </div>
            ) : (
              <div className="divide-y divide-[#171C24]">
                {managedJobs.map(({ node, service }) => {
                  const isBusy = busyKey === `${node.node_id}:${service.id}:run_once`;
                  return (
                    <div
                      key={`${node.node_id}:${service.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[#131822]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-zinc-100">{service.name}</span>
                          <span className="font-mono-num rounded-[2px] border border-[#242D3D] bg-[#0B0E14] px-1.5 py-0.5 text-[10px] text-[#8A96A8]">
                            {nodeShortCode(node)} · {node.name}
                          </span>
                          <span className="font-mono-num inline-flex items-center gap-1 rounded-[2px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-1.5 py-0.5 text-[10px] text-[#F59E0B]">
                            <Clock className="h-2.5 w-2.5" />
                            {formatScheduleLabel(service.config?.schedule_cron)}
                          </span>
                        </div>
                        <div className="font-mono-num mt-1 truncate text-[10.5px] text-[#606C80]">
                          {service.config?.command || service.id}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <motion.button
                          type="button"
                          disabled={!node.online || isBusy}
                          {...TACTILE_BUTTON}
                          onClick={() => onRunJob(node.node_id, service.id)}
                          className="inline-flex items-center gap-1 rounded-[2px] bg-[#38BDF8] px-2.5 py-1 text-[11px] font-semibold text-[#080A0E] disabled:opacity-40"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3 fill-current" />
                          )}
                          <span>运行</span>
                        </motion.button>
                        <button
                          type="button"
                          onClick={() => onInspectJob(node.node_id, service.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border border-[#242D3D] bg-[#131822] text-[#8A96A8] hover:border-[#38BDF8] hover:text-[#38BDF8]"
                          title="转到实时终端"
                        >
                          <Terminal className="h-3.5 w-3.5" />
                        </button>
                        {node.online && (
                          <button
                            type="button"
                            onClick={() => onEditJob(node, service)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border border-[#242D3D] bg-[#131822] text-[#8A96A8] hover:border-[#F59E0B] hover:text-[#F59E0B]"
                            title="编辑定时策略"
                          >
                            <Settings2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Yingdao RPA Callback Card */}
          <div className="rounded-[3px] border border-[#1D2430] bg-[#0E1117] lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[#1D2430] bg-[#11151E] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <Bot className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span className="text-xs font-semibold text-white">影刀 RPA / 外部回调接口</span>
              </div>
              <motion.button
                type="button"
                disabled={testing}
                {...TACTILE_BUTTON}
                onClick={handleTest}
                className="inline-flex items-center gap-1 rounded-[2px] border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-2 py-0.5 text-[10.5px] font-medium text-[#38BDF8] hover:bg-[#38BDF8]/20 disabled:opacity-40"
              >
                {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                <span>模拟上报</span>
              </motion.button>
            </div>

            <div className="p-4">
              <p className="text-[11.5px] leading-relaxed text-[#8A96A8]">
                影刀流程里拖入内置「HTTP 请求」指令请求下方接口，即可实时记录每次手动执行结果与耗时：
              </p>

              <div className="mt-3 overflow-hidden rounded-[2px] border border-[#1D2430] bg-[#080A0E]">
                <div className="flex items-center justify-between border-b border-[#1D2430] bg-[#0C0F15] px-3 py-1.5 text-[10px] text-[#7D8898]">
                  <span className="font-mono-num truncate">POST {hookUrl}</span>
                  <button
                    type="button"
                    onClick={copySnippet}
                    className="inline-flex items-center gap-1 text-[#C9D3E2] hover:text-[#38BDF8]"
                  >
                    {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    <span>{copied ? "已复制" : "复制"}</span>
                  </button>
                </div>
                <pre className="font-mono-num overflow-x-auto p-3 text-[10.5px] leading-relaxed text-[#B8C4D4]">
                  {rpaSnippet}
                </pre>
              </div>
            </div>
          </div>
        </div>

        {/* Execution History */}
        <div className="overflow-hidden rounded-[3px] border border-[#1D2430] bg-[#0E1117]">
          <div className="flex items-center justify-between border-b border-[#1D2430] bg-[#11151E] px-4 py-2.5">
            <span className="text-xs font-semibold text-white">运行记录（脚本 & 影刀）</span>
            <span className="font-mono-num text-[10.5px] text-[#606C80]">共 {runs.length} 条</span>
          </div>

          {runs.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-[#606C80]">
              暂无执行记录。点击上方「运行」或「模拟上报」即可实时查看。
            </div>
          ) : (
            <div className="divide-y divide-[#171C24]">
              {runs.map((run) => {
                const isOpen = expandedRun === run.run_id;
                const ok = run.status === "success";
                const running = run.status === "running";
                return (
                  <div key={run.run_id}>
                    <div
                      onClick={() => setExpandedRun(isOpen ? null : run.run_id)}
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[#131822]"
                    >
                      <div className="flex min-w-[240px] items-center gap-2.5">
                        {running ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#F59E0B]" />
                        ) : ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-zinc-100">{run.app_name}</span>
                            <span
                              className={`font-mono-num rounded-[2px] border px-1.5 py-0.5 text-[10px] ${
                                run.kind === "rpa"
                                  ? "border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#38BDF8]"
                                  : "border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]"
                              }`}
                            >
                              {run.kind === "rpa" ? "影刀 RPA" : "脚本任务"}
                            </span>
                            <span className="font-mono-num text-[10.5px] text-[#6B778A]">
                              {run.node_name || run.node_id}
                            </span>
                          </div>
                          {run.summary && (
                            <div className="mt-0.5 truncate text-[11px] text-[#8A96A8]">
                              {run.summary}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="font-mono-num flex items-center gap-5 text-[11px] text-[#8A96A8]">
                        <span className="rounded-[2px] border border-[#1D2430] bg-[#0B0E14] px-1.5 py-0.5 text-[10px]">
                          {run.trigger === "schedule" ? "定时" : "手动"}
                        </span>
                        <span className="w-14 text-right text-zinc-200">{formatMs(run.duration_ms)}</span>
                        <span className="w-32 text-right text-[#606C80]">{formatTime(run.started_at)}</span>
                        <motion.span animate={{ rotate: isOpen ? 180 : 0 }} transition={SPRINGS.snappy}>
                          <ChevronDown className="h-3.5 w-3.5 text-[#606C80]" />
                        </motion.span>
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={SPRINGS.smooth}
                          className="overflow-hidden border-t border-[#171C24] bg-[#080A0E]"
                        >
                          <div className="space-y-2 px-4 py-3 text-[11px]">
                            <div className="font-mono-num flex flex-wrap gap-4 text-[#6B778A]">
                              <span>记录 ID：{run.run_id}</span>
                              {run.exit_code !== null && <span>退出码：{run.exit_code}</span>}
                              <span>开始：{formatTime(run.started_at)}</span>
                              {run.finished_at && <span>结束：{formatTime(run.finished_at)}</span>}
                            </div>
                            {run.log_tail ? (
                              <pre className="font-mono-num max-h-56 overflow-y-auto rounded-[2px] border border-[#1D2430] bg-[#05070A] p-3 text-[11px] leading-relaxed text-[#C9D3E2]">
                                {run.log_tail}
                              </pre>
                            ) : (
                              <div className="text-[#606C80]">无附带输出日志。</div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
