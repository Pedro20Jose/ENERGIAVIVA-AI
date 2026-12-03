"use client";

/**
 * ENERGIAVIVA AI - Spotlight card (V7, task 10.2, Req 15.3).
 *
 * A panel with a soft radial glow that follows the pointer. The pointer
 * position is written straight to CSS custom properties on the element inside a
 * `requestAnimationFrame` callback, so there is no React re-render per frame.
 * The move listener is passive and the pending frame is cancelled on unmount.
 *
 * SSR-safe: nothing touches `window` during render; the listener is attached in
 * an effect and the glow defaults to the centre until the pointer moves. The
 * glow is `aria-hidden`. Its fade in/out is a CSS transition that the
 * reduced-motion block in `globals.css` turns off.
 */

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

export interface SpotlightCardProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Radius of the glow in px. Default 240. */
  radius?: number;
  /** Glow colour (any CSS colour). Default translucent emerald. */
  color?: string;
}

export default function SpotlightCard({
  children,
  className = "",
  style,
  radius = 240,
  color = "rgba(16, 185, 129, 0.18)",
}: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const point = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const apply = () => {
      frame.current = 0;
      const p = point.current;
      if (!p) return;
      el.style.setProperty("--ev-spot-x", `${p.x}px`);
      el.style.setProperty("--ev-spot-y", `${p.y}px`);
    };

    const onMove = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      point.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (!frame.current) frame.current = requestAnimationFrame(apply);
    };

    el.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      el.removeEventListener("pointermove", onMove);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, []);

  return (
    <div
      ref={ref}
      className={`ev-spotlight min-w-0 ${className}`.trim()}
      // Inline containment (wins over the unlayered `.ev-spotlight` rule): the
      // glow stays clipped to the card and the content's z-index stays local,
      // so it cannot paint over tooltips or sections outside the card.
      style={
        {
          position: "relative",
          isolation: "isolate",
          overflow: "hidden",
          ["--ev-spot-radius"]: `${radius}px`,
          ["--ev-spot-color"]: color,
          ...style,
        } as CSSProperties
      }
    >
      <span className="ev-spotlight__glow" aria-hidden="true" />
      {/* h-full: fills the card when the card is stretched (e.g. `className="h-full"` in a grid). */}
      <div className="ev-spotlight__content h-full min-w-0">{children}</div>
    </div>
  );
}
