/**
 * ENERGIAVIVA AI - Electric border (V7, task 10.2, Req 15.3).
 *
 * An animated gradient ring that travels around a panel, used to draw the eye
 * to EHDE findings that require technical review. A thin conic gradient rotates
 * behind the content; only `transform` animates, so the effect runs on the
 * compositor. The rotating layer is `aria-hidden`.
 *
 * Server Component: the rotation and its reduced-motion fallback (a static
 * ring) live in `globals.css` (`.ev-electric`, keyframes `ev-electric-rotate`).
 * The `tone` prop recolours the ring - `amber` suits the "requires review"
 * emphasis, `emerald` is the neutral default.
 */

import type { CSSProperties, ReactNode } from "react";

export interface ElectricBorderProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Ring colour theme. Default "emerald". */
  tone?: "emerald" | "amber";
  /** Fill of the inner panel. Default surface (#141414). */
  background?: string;
  /** Corner radius in px. Default 12. */
  radius?: number;
}

const TONES: Record<"emerald" | "amber", { c1: string; c2: string }> = {
  emerald: { c1: "#10b981", c2: "#0ea5e9" },
  amber: { c1: "#f59e0b", c2: "#f97316" },
};

export default function ElectricBorder({
  children,
  className = "",
  style,
  tone = "emerald",
  background = "#141414",
  radius = 12,
}: ElectricBorderProps) {
  const { c1, c2 } = TONES[tone];
  return (
    <div
      className={`ev-electric min-w-0 ${className}`.trim()}
      // Inline containment (wins over any unlayered rule): the oversized
      // rotating ring (inset -60%) is clipped to the panel and its z-index
      // stays local to this stacking context.
      style={
        {
          position: "relative",
          isolation: "isolate",
          overflow: "hidden",
          ["--ev-electric-c1"]: c1,
          ["--ev-electric-c2"]: c2,
          ["--ev-electric-bg"]: background,
          ["--ev-electric-radius"]: `${radius}px`,
          ...style,
        } as CSSProperties
      }
    >
      <span className="ev-electric__ring" aria-hidden="true" />
      {/* h-full: fills the panel when it is stretched (e.g. `className="h-full"` in a grid). */}
      <div className="ev-electric__content h-full min-w-0">{children}</div>
    </div>
  );
}
