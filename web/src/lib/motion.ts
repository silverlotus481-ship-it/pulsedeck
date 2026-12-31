import type { Transition, Variants } from "motion/react";

/**
 * High-damping precision cockpit Motion physics:
 * crisp, decisive, zero cartoon bounce.
 */
export const SPRINGS = {
  snappy: {
    type: "spring",
    stiffness: 580,
    damping: 42,
    mass: 0.7,
  } satisfies Transition,

  smooth: {
    type: "spring",
    stiffness: 420,
    damping: 38,
    mass: 0.85,
  } satisfies Transition,

  fluid: {
    type: "spring",
    stiffness: 300,
    damping: 32,
    mass: 0.9,
  } satisfies Transition,
} as const;

export const PAGE_VARIANTS: Variants = {
  initial: { opacity: 0, y: 4 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] },
  },
  exit: {
    opacity: 0,
    y: -3,
    transition: { duration: 0.1, ease: "easeIn" },
  },
};

export const LIST_ITEM_VARIANTS: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: SPRINGS.snappy },
  exit: { opacity: 0, transition: { duration: 0.1 } },
};

export const TACTILE_BUTTON = {
  whileTap: { scale: 0.95, transition: SPRINGS.snappy },
} as const;
