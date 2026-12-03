/**
 * ENERGIAVIVA AI - GridBackdrop (V7, task 15.3, Req 15.3, 15.4).
 *
 * A subtle technical grid with a radial vignette and a soft emerald glow that
 * breathes (animated `opacity`), for hero sections. Decorative (`aria-hidden`,
 * `pointer-events: none`). Server Component; under reduced motion the glow is
 * static (see `extra.module.css`).
 *
 * Place it inside a `position: relative` container and render content above it:
 *   <section className="relative">
 *     <GridBackdrop />
 *     <div className="relative z-10">...</div>
 *   </section>
 */

import type { CSSProperties } from "react";
import styles from "./extra.module.css";

export interface GridBackdropProps {
  /** Extra classes for the backdrop container. */
  className?: string;
  /** Inline styles merged onto the backdrop container. */
  style?: CSSProperties;
  /** Grid cell size in px. Default 40. */
  cellSize?: number;
  /** Grid line colour. Default translucent emerald. */
  lineColor?: string;
  /** Fade the grid towards the edges. Default true. */
  vignette?: boolean;
  /** Show the top glow. Default true. */
  glow?: boolean;
  /** Use `position: fixed` to cover the viewport. Default false. */
  fixed?: boolean;
}

export default function GridBackdrop({
  className = "",
  style,
  cellSize = 40,
  lineColor,
  vignette = true,
  glow = true,
  fixed = false,
}: GridBackdropProps) {
  const vars = {
    ["--ev-grid-cell"]: `${Math.max(8, cellSize)}px`,
    ...(lineColor ? { ["--ev-grid-line"]: lineColor } : {}),
    ...style,
  } as CSSProperties;

  return (
    <div
      aria-hidden="true"
      className={`${styles.evGridBackdrop} ${fixed ? styles.evGridBackdropFixed : ""} ${className}`.trim()}
      style={vars}
    >
      <span className={`${styles.evGridLines} ${vignette ? styles.evGridVignette : ""}`.trim()} />
      {glow ? <span className={styles.evGridGlow} /> : null}
    </div>
  );
}
