"use client";

/**
 * ENERGIAVIVA AI - CountUp (V7, task 10.2, Req 15.3).
 *
 * Animates a number from `from` to `to` with an ease-out curve and formats it
 * with `Intl.NumberFormat`. This is the one effect allowed to re-render per
 * frame; it drives the value with `requestAnimationFrame` and cancels the
 * pending frame on unmount or when its inputs change. The exact `to` value is
 * written on the final frame, never an eased approximation.
 *
 * Accessibility (Req 15.3): the animating text is `aria-hidden`; a visually
 * hidden sibling always carries the exact final value, so screen readers
 * announce the real number instead of an intermediate frame.
 *
 * SSR/hydration & reduced motion: `usePrefersReducedMotion` reports motion-off
 * during SSR and the first client render, so both render the exact final value
 * (no hydration mismatch). When the OS asks for reduced motion the final value
 * stays shown immediately; otherwise the count plays once, when the number
 * first scrolls into view (IntersectionObserver), and later value changes are
 * shown directly. The final value reserves its width, so counting causes no
 * layout shift.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { usePrefersReducedMotion } from "./useReducedMotion";

export interface CountUpProps {
  /** Target value, shown exactly when the animation ends. */
  to: number;
  /** Starting value. Default 0. */
  from?: number;
  /** Animation length in ms. Default 1200. */
  durationMs?: number;
  /** Fixed number of decimals (sets both min and max fraction digits). Default 0. */
  decimals?: number;
  /** BCP-47 locale for `Intl.NumberFormat`. Default: runtime locale. */
  locale?: string | string[];
  /** Extra `Intl.NumberFormat` options (e.g. `{ style: "currency", currency: "EUR" }`). Merged last. */
  formatOptions?: Intl.NumberFormatOptions;
  /** Text placed before the formatted number. */
  prefix?: string;
  /** Text placed after the formatted number. */
  suffix?: string;
  className?: string;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export default function CountUp({
  to,
  from = 0,
  durationMs = 1200,
  decimals = 0,
  locale,
  formatOptions,
  prefix = "",
  suffix = "",
  className,
}: CountUpProps) {
  const prefersReduced = usePrefersReducedMotion();
  // Identity of the current animation: a frame written for other inputs is stale.
  const runKey = `${from}|${to}|${durationMs}`;
  // Last animated frame. It is written only inside the requestAnimationFrame
  // callback, never synchronously in the effect body.
  const [frame, setFrame] = useState<{ key: string; value: number } | null>(null);
  // True once the entry count has finished (set in the last animation frame).
  // The count plays only when the number first appears; later changes of `to`
  // (data refresh, language switch) show the new value at once, without
  // jumping back to `from`.
  const [played, setPlayed] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  // Derived in render: the first render (SSR + hydration) reports reduced
  // motion, so it shows the exact final value and hydration stays stable.
  // Reduced motion always shows the final value; otherwise the count starts
  // at `from` until the first frame of the current run arrives.
  const value = prefersReduced || played ? to : frame !== null && frame.key === runKey ? frame.value : from;

  const formatter = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
        ...formatOptions,
      }),
    [locale, decimals, formatOptions],
  );

  useEffect(() => {
    // Reduced motion or already played: the value is derived in render, nothing to animate.
    if (prefersReduced || played) return;
    let raf = 0;
    let start: number | null = null;
    let observer: IntersectionObserver | null = null;
    const tick = (now: number) => {
      if (start === null) start = now;
      const progress = durationMs <= 0 ? 1 : Math.min(1, (now - start) / durationMs);
      if (progress < 1) {
        setFrame({ key: runKey, value: from + (to - from) * easeOutCubic(progress) });
        raf = requestAnimationFrame(tick);
      } else {
        setFrame({ key: runKey, value: to }); // exact final value
        setPlayed(true);
      }
    };
    const begin = () => {
      raf = requestAnimationFrame(tick);
    };
    const el = ref.current;
    if (el && typeof IntersectionObserver !== "undefined") {
      // Start when the number scrolls into view, not while it is off screen.
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        observer = null;
        begin();
      });
      observer.observe(el);
    } else {
      begin();
    }
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to, from, durationMs, prefersReduced, played, runKey]);

  const animated = `${prefix}${formatter.format(value)}${suffix}`;
  const exact = `${prefix}${formatter.format(to)}${suffix}`;

  return (
    <span ref={ref} className={className}>
      {/* Both texts share one grid cell: the invisible final value reserves the
          width from the first frame, so the count never reflows its card (no CLS). */}
      <span aria-hidden="true" className="inline-grid max-w-full">
        <span className="col-start-1 row-start-1 min-w-0">{animated}</span>
        <span className="invisible col-start-1 row-start-1 min-w-0">{exact}</span>
      </span>
      <span className="sr-only">{exact}</span>
    </span>
  );
}
