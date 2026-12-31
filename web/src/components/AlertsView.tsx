import { useState } from "react";
import { motion } from "motion/react";
import { Bell, Check, Loader2, Plug, Webhook } from "lucide-react";
import { PAGE_VARIANTS, TACTILE_BUTTON } from "../lib/motion";
import type { AlertChannelConfig } from "../types";

interface AlertsViewProps {
  channels: AlertChannelConfig[];
  onSaveChannel: (channel: AlertChannelConfig) => Promise<void>;
}

const DEFAULT_EVENTS = [
  "node.offline",
  "service.crashed",
  "service.crash_loop",
  "health.failed",
  "job.failed",
  "rpa.failed",
];

export function AlertsView({ channels, onSaveChannel }: AlertsViewProps) {
  const existing = channels.find((c) => c.id === "default-webhook");
  const [url, setUrl] = useState(existing?.url || "");
  const [enabled, setEnabled] = useState(existing?.enabled || false);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveChannel({
        id: "default-webhook",
        name: "通用 Webhook 预留通道",
        type: "webhook",
        enabled,
        url: url.trim(),
        events: DEFAULT_EVENTS,
        extra: {},
      });
    } finally {
      setSaving(false);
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
      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-[3px] border border-[#1D2430] bg-[#0E1117] lg:col-span-7">
          <div className="flex items-center gap-2 border-b border-[#1D2430] bg-[#11151E] px-4 py-2.5">
            <Webhook className="h-3.5 w-3.5 text-[#38BDF8]" />
            <h2 className="text-xs font-semibold text-white">通用 Webhook 告警出口（预留接口）</h2>
          </div>

          <form onSubmit={handleSave} className="space-y-4 p-5 text-xs">
            <p className="text-[#8A96A8]">
              当前告警按需挂起；全网状态事件已接入统一 EventBus，未来填好 Webhook 地址并打开开关即可推送。
            </p>

            <div>
              <label className="mb-1.5 block text-[11px] text-[#8A96A8]">Webhook 接收地址</label>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.internal/hooks/pulsedeck"
                className="font-mono-num w-full rounded-[3px] border border-[#242D3D] bg-[#080A0E] px-3 py-2 text-zinc-100 outline-none focus:border-[#38BDF8]"
              />
            </div>

            <div className="flex items-center justify-between rounded-[3px] border border-[#1D2430] bg-[#0B0E14] px-4 py-3">
              <div>
                <div className="font-medium text-zinc-200">启用 Webhook 推送</div>
                <div className="mt-0.5 text-[11px] text-[#606C80]">
                  关闭时仅记录到事件流，不向外发包
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEnabled((v) => !v)}
                className={`relative h-5 w-10 rounded-[2px] border transition-colors ${
                  enabled
                    ? "border-[#38BDF8] bg-[#38BDF8]"
                    : "border-[#2B3546] bg-[#151B26]"
                }`}
              >
                <motion.span
                  layout
                  className={`absolute top-0.5 h-3.5 w-3.5 rounded-[1px] bg-[#080A0E] ${
                    enabled ? "left-[21px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>

            <div>
              <div className="mb-2 text-[11px] text-[#8A96A8]">默认订阅事件类型</div>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_EVENTS.map((ev) => (
                  <span
                    key={ev}
                    className="font-mono-num rounded-[2px] border border-[#242D3D] bg-[#11151E] px-2 py-1 text-[10.5px] text-[#B8C4D4]"
                  >
                    {ev}
                  </span>
                ))}
              </div>
            </div>

            <motion.button
              type="submit"
              disabled={saving}
              {...TACTILE_BUTTON}
              className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#38BDF8] px-4 py-1.5 text-xs font-semibold text-[#080A0E] disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              <span>保存通道配置</span>
            </motion.button>
          </form>
        </div>

        <div className="rounded-[3px] border border-[#1D2430] bg-[#0E1117] lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-[#1D2430] bg-[#11151E] px-4 py-2.5">
            <Plug className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span className="text-xs font-semibold text-white">扩展插件位（AlertChannel）</span>
          </div>

          <div className="p-5 text-xs">
            <p className="leading-relaxed text-[#8A96A8]">
              服务端已在 <code className="font-mono-num text-zinc-200">server/event_bus.py</code> 中预留{" "}
              <code className="font-mono-num text-zinc-200">AlertChannel</code> 抽象基类，后续扩展以下渠道无需改动核心逻辑：
            </p>

            <div className="mt-4 space-y-2">
              {[
                { name: "企业微信群机器人", tag: "wecom" },
                { name: "钉钉自定义机器人", tag: "dingtalk" },
                { name: "飞书 Webhook 机器人", tag: "feishu" },
                { name: "邮件 / 系统弹窗", tag: "custom" },
              ].map((item) => (
                <div
                  key={item.tag}
                  className="flex items-center justify-between rounded-[2px] border border-[#1D2430] bg-[#0B0E14] px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <Bell className="h-3.5 w-3.5 text-[#606C80]" />
                    <span className="font-medium text-zinc-200">{item.name}</span>
                  </div>
                  <span className="rounded-[2px] border border-[#242D3D] bg-[#131822] px-2 py-0.5 text-[10px] text-[#7D8898]">
                    暂未启用
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
