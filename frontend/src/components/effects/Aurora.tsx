/**
 * ENERGIAVIVA AI - Aurora background (V7, task 10.2, Req 15.3).
 *
 * A soft, drifting field of emerald and petrol-blue light over deep black, used
 * as a page or section backdrop. Purely decorative, so the container is
 * `aria-hidden`. It is a Server Component (no hooks, no browser APIs): the
 * animation and its reduced-motion fallback live entirely in `globals.css`
 * (`.ev-aurora`, keyframes `ev-aurora-drift`), which keeps motion off during
 * SSR/hydration and under `prefers-reduced-motion: reduce`.
 *
 * Only `transform` and `opacity` animate, so the effect stays on the compositor
 * and never triggers layout. Place it inside a `position: relative` container
 * (or pass `fixed` for a full-viewport backdrop) and render content above it in
 * a higher stacking context.
 *
 * Usage:
 *   <div className="relative">
 *     <Aurora />
 *     <div className="relative z-10">...content...</div>
 *   </div>
 */

import type { CSSProperties } from "react";

export interface AuroraProps {
  /** Extra classes for the backdrop container. */
  className?: string;
  /** Inline styles merged onto the backdrop container. */
  style?: CSSProperties;
  /** Use `position: fixed` to cover the whole viewport instead of the parent. Default false. */
  fixed?: boolean;
  /** Opacity of each light blob, in [0, 1]. Default 0.6. */
  intensity?: number;
}

export default function Aurora({ className = "", style, fixed = false, intensity = 0.6 }: AuroraProps) {
  return (
    <div
      aria-hidden="true"
      className={`ev-aurora ${fixed ? "ev-aurora--fixed" : ""} ${className}`.trim()}
      // `contain: paint` clips the 60vw blurred layers to the backdrop even if a
      // caller overrides `overflow`, so they never widen the page.
      style={{ contain: "paint", ["--ev-aurora-opacity"]: intensity, ...style } as CSSProperties}
    >
      <span className="ev-aurora__layer ev-aurora__layer--1" />
      <span className="ev-aurora__layer ev-aurora__layer--2" />
      <span className="ev-aurora__layer ev-aurora__layer--3" />
    </div>
  );
}
