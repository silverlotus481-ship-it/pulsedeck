import { useEffect } from "react";
import { motion, useMotionValue, useSpring, useTransform } from "motion/react";

interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  suffix?: string;
  prefix?: string;
  className?: string;
}

export function AnimatedNumber({
  value,
  decimals = 0,
  suffix = "",
  prefix = "",
  className = "",
}: AnimatedNumberProps) {
  const mv = useMotionValue(value);
  const spring = useSpring(mv, { stiffness: 220, damping: 28, mass: 0.8 });
  const display = useTransform(spring, (latest) => {
    const safe = Number.isFinite(latest) ? latest : 0;
    return `${prefix}${safe.toFixed(decimals)}${suffix}`;
  });

  useEffect(() => {
    mv.set(Number.isFinite(value) ? value : 0);
  }, [value, mv]);

  return <motion.span className={`font-mono-num ${className}`}>{display}</motion.span>;
}
