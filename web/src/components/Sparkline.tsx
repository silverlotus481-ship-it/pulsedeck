import { useId } from "react";
import { motion } from "motion/react";

interface SparklineProps {
  data: number[];
  secondaryData?: number[];
  stroke?: string;
  secondaryStroke?: string;
  fill?: string;
  width?: number;
  height?: number;
  showEndDot?: boolean;
  gridColor?: string;
}

function buildCurve(values: number[], width: number, height: number, padY: number) {
  if (!values.length) return { line: "", area: "", lastX: width, lastY: height - padY };
  const max = Math.max(100, ...values);
  const pts = values.map((v, i) => {
    const x = values.length === 1 ? width : (i / (values.length - 1)) * width;
    const y = height - padY - (Math.max(0, v) / max) * (height - padY * 2);
    return { x, y };
  });

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const c = pts[i];
    const cx = ((p.x + c.x) / 2).toFixed(1);
    line += ` C ${cx} ${p.y.toFixed(1)}, ${cx} ${c.y.toFixed(1)}, ${c.x.toFixed(1)} ${c.y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`;
  return { line, area, lastX: last.x, lastY: last.y };
}

export function Sparkline({
  data,
  secondaryData,
  stroke = "#38BDF8",
  secondaryStroke = "#F59E0B",
  fill = "#38BDF8",
  width = 180,
  height = 34,
  showEndDot = true,
  gridColor = "rgba(255,255,255,0.045)",
}: SparklineProps) {
  const gradId = useId();
  const primary = buildCurve(data, width, height, 4);
  const secondary = secondaryData ? buildCurve(secondaryData, width, height, 4) : null;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full overflow-visible">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fill} stopOpacity="0.22" />
          <stop offset="100%" stopColor={fill} stopOpacity="0" />
        </linearGradient>
      </defs>

      {gridColor && (
        <g stroke={gridColor} strokeWidth="0.7" strokeDasharray="2 3">
          <line x1="0" y1={height * 0.25} x2={width} y2={height * 0.25} />
          <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} />
          <line x1="0" y1={height * 0.75} x2={width} y2={height * 0.75} />
        </g>
      )}

      {primary.area && <path d={primary.area} fill={`url(#${gradId})`} />}

      {secondary?.line && (
        <path
          d={secondary.line}
          fill="none"
          stroke={secondaryStroke}
          strokeWidth="1.25"
          strokeOpacity="0.82"
          strokeLinecap="round"
        />
      )}

      {primary.line && (
        <path
          d={primary.line}
          fill="none"
          stroke={stroke}
          strokeWidth="1.55"
          strokeLinecap="round"
        />
      )}

      {showEndDot && data.length > 0 && (
        <g>
          <motion.circle
            cx={primary.lastX}
            cy={primary.lastY}
            r={4.2}
            fill={stroke}
            animate={{ scale: [0.85, 1.85], opacity: [0.45, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
          />
          <circle cx={primary.lastX} cy={primary.lastY} r={2} fill={stroke} />
        </g>
      )}
    </svg>
  );
}
