/**
 * ENERGIAVIVA AI - EnergyPulse (V7, task 15.3, Req 15.3, 15.4).
 *
 * An SVG energy waveform: a faint baseline with a bright segment that travels
 * along it (animated `stroke-dashoffset`). Meant for page headers or as a
 * decorative companion to a loading state. Decorative only (`aria-hidden`).
 * Server Component: no hooks or browser APIs; motion and the reduced-motion
 * fallback (full static trace) live in `extra.module.css`.
 *
 * Usage: <EnergyPulse className="w-full max-w-md" height={32} />
 */

import type { CSSProperties } from "react";
import styles from "./extra.module.css";

/** Flat line, a sharp energy spike, then flat again (viewBox 0 0 200 40). */
const WAVE_PATH =
  "M0 20 H62 L70 20 L76 10 L84 32 L92 4 L100 36 L108 14 L114 24 L120 20 H200";

export interface EnergyPulseProps {
  /** Extra classes for the `<svg>` (use them to set the width). */
  className?: string;
  /** Inline styles merged onto the `<svg>`. */
  style?: CSSProperties;
  /** Rendered height in px. Width follows CSS (default 100%). Default 40. */
  height?: number;
  /** Stroke colour. Default emerald `#34d399`. */
  color?: string;
  /** Seconds for one full pass of the bright segment. Default 2.4. */
  duration?: number;
  /** Stroke width in viewBox units. Default 2. */
  strokeWidth?: number;
}

export default function EnergyPulse({
  className = "",
  style,
  height = 40,
  color,
  duration = 2.4,
  strokeWidth = 2,
}: EnergyPulseProps) {
  const vars = {
    ...(color ? { ["--ev-pulse-color"]: color } : {}),
    ["--ev-pulse-duration"]: `${Math.max(0.3, duration)}s`,
    width: "100%",
    height,
    ...style,
  } as CSSProperties;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={`${styles.evPulse} ${className}`.trim()}
      style={vars}
      viewBox="0 0 200 40"
      preserveAspectRatio="none"
    >
      <path className={styles.evPulseBase} d={WAVE_PATH} strokeWidth={strokeWidth} vectorEffect="non-scaling-stroke" />
      <path
        className={styles.evPulseTrace}
        d={WAVE_PATH}
        pathLength={100}
        strokeWidth={strokeWidth + 0.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
