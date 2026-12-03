/**
 * ENERGIAVIVA AI - BlurText (V7, task 10.2, Req 15.3).
 *
 * Reveals text by sharpening it from a blur while fading in. The text is real
 * DOM text inside the element, so screen readers read it normally - nothing is
 * hidden from assistive tech. Only `opacity` and `filter` animate (no layout).
 *
 * Server Component: the reveal and its reduced-motion fallback live in
 * `globals.css` (`.ev-blur-text`, keyframes `ev-blur-in`). Under
 * `prefers-reduced-motion: reduce` (and during SSR/hydration) the text shows
 * sharp and fully opaque at once. `delayMs` offsets the start, handy for
 * sequencing several lines.
 */

import type { CSSProperties, ElementType, ReactNode } from "react";

export interface BlurTextProps {
  children: ReactNode;
  /** Element tag to render. Default "span". */
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  /** Delay before the reveal starts, in ms. Default 0. */
  delayMs?: number;
  /** Reveal duration in ms. Default 700. */
  durationMs?: number;
}

export default function BlurText({
  children,
  as,
  className = "",
  style,
  delayMs = 0,
  durationMs = 700,
}: BlurTextProps) {
  const Tag: ElementType = as ?? "span";
  return (
    <Tag
      className={`ev-blur-text ${className}`.trim()}
      // `backwards` + `will-change: auto` override the global `both` fill and
      // permanent `will-change: filter`: after the reveal no `filter: blur(0)`
      // is left behind, which would otherwise keep a stacking context and
      // trap positioned descendants.
      style={
        {
          ["--ev-blur-delay"]: `${delayMs}ms`,
          ["--ev-blur-duration"]: `${durationMs}ms`,
          animationFillMode: "backwards",
          willChange: "auto",
          ...style,
        } as CSSProperties
      }
    >
      {children}
    </Tag>
  );
}
