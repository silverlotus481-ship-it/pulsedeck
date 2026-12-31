import { useId } from "react";
import { motion } from "motion/react";

interface SparklineProps {
  data: number[];
  secondaryData?: number[];
  stroke: string;
  secondaryStroke?: string;
  fill?: string;
  width?: number;
  height?: number;
  stepped?: boolean;
  showEndDot?: boolean;
  gridColor?: string;
}

function buildPath(values: number[], width: number, height: number, padY: number, stepped: boolean): { line: string; area: string; lastX: number; lastY: number } {
  if (!values.length) {
    return { line: "", area: "", lastX: width, lastY: height - padY };
  }
  const max = Math.max(100, ...values);
  const min = 0;
  const range = max - min || 1;
  const pts = values.map((v, i) => {
    const x = values.length === 1 ? width : (i / (values.length - 1)) * width;
    const y = height - padY - ((v - min) / range) * (height - padY * 2);
    return { x, y };
  });

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    if (stepped) {
      line += ` H ${cur.x.toFixed(1)} V ${cur.y.toFixed(1)}`;
    } else {
      const cx = ((prev.x + cur.x) / 2).toFixed(1);
      line += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${cur.y.toFixed(1)}, ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
    }
  }
  const last = pts[pts.length - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`;
  return { line, area, lastX: last.x, lastY: last.y };
}

export function Sparkline({
  data,
  secondaryData,
  stroke,
  secondaryStroke,
  fill,
  width = 220,
  height = 46,
  stepped = false,
  showEndDot = true,
  gridColor,
}: SparklineProps) {
  const gradId = useId();
  const primary = buildPath(data, width, height, 5, stepped);
  const secondary = secondaryData ? buildPath(secondaryData, width, height, 5, stepped) : null;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full overflow-visible">
      {fill && (
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={fill} stopOpacity="0.24" />
            <stop offset="100%" stopColor={fill} stopOpacity="0" />
          </linearGradient>
        </defs>
      )}

      {gridColor && (
        <g stroke={gridColor} strokeWidth="0.7" strokeDasharray="2 3">
          <line x1="0" y1={height * 0.25} x2={width} y2={height * 0.25} />
          <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} />
          <line x1="0" y1={height * 0.75} x2={width} y2={height * 0.75} />
        </g>
      )}

      {fill && primary.area && <path d={primary.area} fill={`url(#${gradId})`} />}

      {secondary && secondary.line && secondaryStroke && (
        <path
          d={secondary.line}
          fill="none"
          stroke={secondaryStroke}
          strokeWidth="1.35"
          strokeOpacity="0.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {primary.line && (
        <motion.path
          d={primary.line}
          fill="none"
          stroke={stroke}
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0.2, opacity: 0.6 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        />
      )}

      {showEndDot && data.length > 0 && (
        <g>
          <motion.circle
            cx={primary.lastX}
            cy={primary.lastY}
            r={5}
            fill={stroke}
            animate={{ scale: [0.8, 1.8], opacity: [0.45, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
          />
          <circle cx={primary.lastX} cy={primary.lastY} r={2.3} fill={stroke} />
        </g>
      )}
    </svg>
  );
}
