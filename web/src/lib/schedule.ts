export type ScheduleMode = "manual" | "interval" | "daily" | "weekly";
export type IntervalUnit = "s" | "m" | "h" | "d";

export interface ScheduleState {
  mode: ScheduleMode;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  time: string; // "HH:MM"
  weekdays: number[]; // ISO 1=周一 .. 7=周日
}

export const WEEKDAY_OPTIONS: { day: number; short: string; label: string }[] = [
  { day: 1, short: "一", label: "周一" },
  { day: 2, short: "二", label: "周二" },
  { day: 3, short: "三", label: "周三" },
  { day: 4, short: "四", label: "周四" },
  { day: 5, short: "五", label: "周五" },
  { day: 6, short: "六", label: "周六" },
  { day: 7, short: "日", label: "周日" },
];

export const DEFAULT_SCHEDULE_STATE: ScheduleState = {
  mode: "manual",
  intervalValue: 30,
  intervalUnit: "m",
  time: "09:00",
  weekdays: [1, 2, 3, 4, 5],
};

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

export function parseScheduleExpr(expr: string | undefined | null): ScheduleState {
  const raw = (expr || "").trim();
  if (!raw) return { ...DEFAULT_SCHEDULE_STATE };

  const intervalMatch = /^every\s*:\s*(\d+)\s*([smhd])$/i.exec(raw);
  if (intervalMatch) {
    return {
      ...DEFAULT_SCHEDULE_STATE,
      mode: "interval",
      intervalValue: Math.max(1, parseInt(intervalMatch[1], 10) || 30),
      intervalUnit: intervalMatch[2].toLowerCase() as IntervalUnit,
    };
  }

  const dailyMatch = /^daily\s*:\s*(\d{1,2})\s*:\s*(\d{2})$/i.exec(raw);
  if (dailyMatch) {
    return {
      ...DEFAULT_SCHEDULE_STATE,
      mode: "daily",
      time: `${pad2(parseInt(dailyMatch[1], 10))}:${pad2(parseInt(dailyMatch[2], 10))}`,
    };
  }

  const weeklyMatch = /^weekly\s*:\s*([^@]+)@\s*(\d{1,2})\s*:\s*(\d{2})$/i.exec(raw);
  if (weeklyMatch) {
    const days = weeklyMatch[1]
      .split(/[,\s]+/)
      .map((s) => parseInt(s, 10))
      .filter((d) => d >= 1 && d <= 7);
    const uniqueSorted = Array.from(new Set(days)).sort((a, b) => a - b);
    return {
      ...DEFAULT_SCHEDULE_STATE,
      mode: "weekly",
      weekdays: uniqueSorted.length ? uniqueSorted : [1],
      time: `${pad2(parseInt(weeklyMatch[2], 10))}:${pad2(parseInt(weeklyMatch[3], 10))}`,
    };
  }

  return { ...DEFAULT_SCHEDULE_STATE };
}

export function serializeScheduleState(st: ScheduleState): string {
  if (st.mode === "manual") return "";
  if (st.mode === "interval") {
    const val = Math.max(1, Math.floor(st.intervalValue || 1));
    return `every:${val}${st.intervalUnit}`;
  }
  const time = /^\d{2}:\d{2}$/.test(st.time) ? st.time : "09:00";
  if (st.mode === "daily") {
    return `daily:${time}`;
  }
  const days = st.weekdays.length ? Array.from(new Set(st.weekdays)).sort((a, b) => a - b) : [1];
  return `weekly:${days.join(",")}@${time}`;
}

export function formatScheduleLabel(expr: string | undefined | null): string {
  const raw = (expr || "").trim();
  if (!raw) return "仅手动触发";
  const st = parseScheduleExpr(raw);
  if (st.mode === "interval") {
    const unitLabel: Record<IntervalUnit, string> = { s: "秒", m: "分钟", h: "小时", d: "天" };
    return `每 ${st.intervalValue} ${unitLabel[st.intervalUnit]}`;
  }
  if (st.mode === "daily") {
    return `每天 ${st.time}`;
  }
  if (st.mode === "weekly") {
    const key = st.weekdays.join(",");
    if (key === "1,2,3,4,5") return `工作日 ${st.time}`;
    if (key === "6,7") return `周末 ${st.time}`;
    if (key === "1,2,3,4,5,6,7") return `每天 ${st.time}`;
    const names = st.weekdays
      .map((d) => WEEKDAY_OPTIONS.find((w) => w.day === d)?.short || String(d))
      .join("、");
    return `每周${names} ${st.time}`;
  }
  return raw;
}
