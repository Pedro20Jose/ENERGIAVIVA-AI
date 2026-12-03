"use client";

/**
 * ENERGIAVIVA AI - Tech Text wordmark (V8, task 5.1, Req 4.2, 4.3).
 *
 * Original implementation (MIT, part of ENERGIAVIVA AI). The title is drawn
 * in SVG, one `<text>` per letter in a fixed cell (`textLength`), so the
 * layout is the same with any font. At rest every letter is a crisp solid
 * gradient fill. Near the pointer, letters fade into an animated dashed
 * outline (`stroke-dasharray` + moving `stroke-dashoffset`) and reveal
 * blueprint guides: a local grid, a dimension line with ticks over the
 * letter and nodes at the corners of its box. The amount depends smoothly on
 * the distance to the pointer, and everything returns to rest when it leaves.
 * On touch the effect follows the finger and fades out shortly after release.
 *
 * Accessibility: the wrapper element (an `<h1>` by default) holds the real
 * text «ENERGIAVIVA AI» for assistive technology; the SVG is decorative
 * (`aria-hidden`). Under `prefers-reduced-motion: reduce` pointer input is
 * ignored and the wordmark stays static and legible.
 *
 * Performance: no React state. Pointer listeners are passive; a single
 * `requestAnimationFrame` loop writes opacity and dash offsets through refs,
 * runs only while something is changing and is cancelled on unmount. SSR
 * renders the static resting state.
 */

import { useEffect, useId, useRef } from "react";

// ============================================================================
// Layout (viewBox units; font size 100)
// ============================================================================

const FONT = 100;
const CAP = 72; // approximate cap height of a bold sans at FONT
const PAD_X = 12;
const PAD_TOP = 38; // room for the dimension line
const BASE = PAD_TOP + CAP;
const VBH = BASE + 24;
const TRACK = 8;

/** Advance of each glyph cell in em (bold geometric sans). */
const WIDTHS: Record<string, number> = {
  A: 0.74,
  E: 0.62,
  G: 0.78,
  I: 0.3,
  N: 0.75,
  R: 0.68,
  V: 0.72,
  " ": 0.32,
};

interface Glyph {
  char: string;
  x: number;
  w: number;
  cx: number;
  accent: boolean;
}

function layout(text: string, accentFrom: number): { glyphs: Glyph[]; width: number; mainEnd: number } {
  const glyphs: Glyph[] = [];
  let x = PAD_X;
  let mainEnd = PAD_X;
  [...text].forEach((char, i) => {
    const w = (WIDTHS[char.toUpperCase()] ?? 0.66) * FONT;
    glyphs.push({ char, x, w, cx: x + w / 2, accent: accentFrom >= 0 && i >= accentFrom });
    if (accentFrom < 0 || i < accentFrom) mainEnd = x + w;
    x += w + TRACK;
  });
  return { glyphs, width: x - TRACK + PAD_X, mainEnd };
}

/** Influence radius of the pointer, in viewBox units. */
const RADIUS = 130;

function influence(px: number, py: number, g: Glyph): number {
  const dx = px - g.cx;
  const dy = (py - (BASE - CAP / 2)) * 0.55;
  const v = Math.max(0, Math.min(1, 1 - Math.hypot(dx, dy) / RADIUS));
  return v * v * (3 - 2 * v); // smoothstep
}

// ============================================================================
// Component
// ============================================================================

export interface TechTextProps {
  /** Text of the wordmark; defaults to «ENERGIAVIVA AI». */
  text?: string;
  /** Trailing word drawn as accent; defaults to "AI". Empty string: no accent. */
  accent?: string;
  /** Element that carries the accessible text; defaults to `h1`. */
  as?: "h1" | "h2" | "p" | "div";
  className?: string;
  /** Optional cap on the rendered width, e.g. "42rem". */
  maxWidth?: string;
  id?: string;
}

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

export default function TechText({
  text = "ENERGIAVIVA AI",
  accent = "AI",
  as: Tag = "h1",
  className = "",
  maxWidth,
  id,
}: TechTextProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gradMain = `ev-tt-main-${uid}`;
  const gradAccent = `ev-tt-accent-${uid}`;
  const gridId = `ev-tt-grid-${uid}`;
  const spotId = `ev-tt-spot-${uid}`;
  const maskId = `ev-tt-mask-${uid}`;

  const accentFrom = accent && text.endsWith(accent) ? text.length - accent.length : -1;
  const { glyphs, width: VBW, mainEnd } = layout(text, accentFrom);

  const svgRef = useRef<SVGSVGElement>(null);
  const fillRefs = useRef<(SVGTextElement | null)[]>([]);
  const strokeRefs = useRef<(SVGTextElement | null)[]>([]);
  const guideRefs = useRef<(SVGGElement | null)[]>([]);
  const gridRef = useRef<SVGGElement>(null);
  const spotRef = useRef<SVGRadialGradientElement>(null);
  const crossRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    // Same pure layout as the render; recomputed here so the effect depends on primitives only.
    const { glyphs, width: VBW } = layout(text, accentFrom);
    const n = glyphs.length;
    const k = new Float32Array(n);
    let pointer: { x: number; y: number } | null = null;
    let raf = 0;
    let last = 0;
    let offset = 0;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    const mq = typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_QUERY) : null;
    const reduced = () => mq?.matches ?? false;

    const apply = (maxK: number) => {
      for (let i = 0; i < n; i++) {
        const v = k[i];
        const fillEl = fillRefs.current[i];
        const strokeEl = strokeRefs.current[i];
        const guide = guideRefs.current[i];
        if (fillEl) fillEl.style.opacity = (1 - 0.9 * v).toFixed(3);
        if (strokeEl) {
          strokeEl.style.opacity = v.toFixed(3);
          strokeEl.style.strokeDashoffset = (offset + i * 7).toFixed(1);
        }
        if (guide) guide.style.opacity = (0.85 * v).toFixed(3);
      }
      if (gridRef.current) gridRef.current.style.opacity = (0.9 * maxK).toFixed(3);
      if (crossRef.current) {
        crossRef.current.style.opacity = (0.7 * maxK).toFixed(3);
        if (pointer) crossRef.current.setAttribute("transform", `translate(${pointer.x.toFixed(1)} ${pointer.y.toFixed(1)})`);
      }
      if (spotRef.current && pointer) {
        spotRef.current.setAttribute("cx", pointer.x.toFixed(1));
        spotRef.current.setAttribute("cy", pointer.y.toFixed(1));
      }
    };

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(64, last ? now - last : 16);
      last = now;
      const ease = 1 - Math.exp(-dt / 120);
      let maxK = 0;
      let moving = false;
      for (let i = 0; i < n; i++) {
        const g = glyphs[i];
        const goal = pointer && g.char !== " " ? influence(pointer.x, pointer.y, g) : 0;
        k[i] += (goal - k[i]) * ease;
        if (Math.abs(goal - k[i]) < 0.002) k[i] = goal;
        else moving = true;
        if (k[i] > maxK) maxK = k[i];
      }
      offset -= dt * 0.035;
      apply(maxK);
      // Keep running while the dashes are visible (they march) or values move.
      if (moving || maxK > 0.002) raf = requestAnimationFrame(tick);
      else last = 0;
    };

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const toLocal = (e: PointerEvent) => {
      const r = svg.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { x: ((e.clientX - r.left) / r.width) * VBW, y: ((e.clientY - r.top) / r.height) * VBH };
    };

    const onMove = (e: PointerEvent) => {
      if (reduced()) return;
      if (e.pointerType === "touch" && !pointer) return;
      pointer = toLocal(e);
      schedule();
    };
    const onDown = (e: PointerEvent) => {
      if (reduced() || e.pointerType !== "touch") return;
      clearTimeout(releaseTimer);
      pointer = toLocal(e);
      schedule();
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        pointer = null;
        schedule();
      }, 650);
    };
    const onLeave = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      pointer = null;
      schedule();
    };
    const onReducedChange = () => {
      if (!reduced()) return;
      pointer = null;
      k.fill(0);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      apply(0);
    };

    svg.addEventListener("pointermove", onMove, { passive: true });
    svg.addEventListener("pointerdown", onDown, { passive: true });
    svg.addEventListener("pointerup", onUp, { passive: true });
    svg.addEventListener("pointercancel", onUp, { passive: true });
    svg.addEventListener("pointerleave", onLeave, { passive: true });
    mq?.addEventListener("change", onReducedChange);
    return () => {
      svg.removeEventListener("pointermove", onMove);
      svg.removeEventListener("pointerdown", onDown);
      svg.removeEventListener("pointerup", onUp);
      svg.removeEventListener("pointercancel", onUp);
      svg.removeEventListener("pointerleave", onLeave);
      mq?.removeEventListener("change", onReducedChange);
      clearTimeout(releaseTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [text, accentFrom]);

  const top = BASE - CAP;

  return (
    <Tag id={id} className={`relative m-0 min-w-0 max-w-full ${className}`} style={maxWidth ? { maxWidth } : undefined}>
      <span className="sr-only">{text}</span>
      <svg
        ref={svgRef}
        aria-hidden="true"
        focusable="false"
        viewBox={`0 0 ${VBW.toFixed(1)} ${VBH}`}
        width="100%"
        className="block h-auto w-full select-none"
        style={{ aspectRatio: `${VBW.toFixed(1)} / ${VBH}`, touchAction: "pan-y", overflow: "hidden" }}
      >
        <defs>
          <linearGradient id={gradMain} gradientUnits="userSpaceOnUse" x1={PAD_X} y1={top} x2={mainEnd} y2={BASE}>
            <stop offset="0" stopColor="#6ee7b7" />
            <stop offset="0.38" stopColor="#34d399" />
            <stop offset="0.72" stopColor="#14b8a6" />
            <stop offset="1" stopColor="#2496b0" />
          </linearGradient>
          <linearGradient id={gradAccent} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#a5f3fc" />
            <stop offset="1" stopColor="#34d399" />
          </linearGradient>
          <pattern id={gridId} width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M16 0H0V16" fill="none" stroke="#2dd4bf" strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </pattern>
          <radialGradient ref={spotRef} id={spotId} gradientUnits="userSpaceOnUse" cx={VBW / 2} cy={VBH / 2} r={RADIUS * 1.3}>
            <stop offset="0" stopColor="#fff" stopOpacity="1" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={VBW} height={VBH}>
            <rect width={VBW} height={VBH} fill={`url(#${spotId})`} />
          </mask>
        </defs>

        {/* blueprint grid, revealed around the pointer */}
        <g ref={gridRef} style={{ opacity: 0 }} mask={`url(#${maskId})`}>
          <rect width={VBW} height={VBH} fill={`url(#${gridId})`} />
        </g>

        {glyphs.map((g, i) =>
          g.char === " " ? null : (
            <g key={i}>
              {/* guides: box, dimension line with ticks, corner nodes */}
              <g
                ref={(el) => {
                  guideRefs.current[i] = el;
                }}
                style={{ opacity: 0 }}
                fill="none"
                stroke={g.accent ? "#67e8f9" : "#2dd4bf"}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              >
                <rect x={g.x} y={top} width={g.w} height={CAP} strokeDasharray="2 4" strokeOpacity="0.7" vectorEffect="non-scaling-stroke" />
                <line x1={g.x} y1={BASE + 10} x2={g.x + g.w} y2={BASE + 10} strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
                <path
                  d={`M${g.x} ${top - 16}H${g.x + g.w}M${g.x} ${top - 22}V${top - 10}M${g.x + g.w} ${top - 22}V${top - 10}`}
                  strokeOpacity="0.8"
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={g.cx}
                  y={top - 21}
                  textAnchor="middle"
                  fontSize="10"
                  fill={g.accent ? "#a5f3fc" : "#6ee7b7"}
                  stroke="none"
                  style={{ fontVariantNumeric: "tabular-nums", letterSpacing: "0.04em" }}
                >
                  {Math.round(g.w)}
                </text>
                {[
                  [g.x, top],
                  [g.x + g.w, top],
                  [g.x, BASE],
                  [g.x + g.w, BASE],
                ].map(([cx, cy], j) => (
                  <circle key={j} cx={cx} cy={cy} r="2.6" fill="#0b1412" vectorEffect="non-scaling-stroke" />
                ))}
              </g>

              {/* resting state: solid gradient fill */}
              <text
                ref={(el) => {
                  fillRefs.current[i] = el;
                }}
                x={g.cx}
                y={BASE}
                textAnchor="middle"
                textLength={g.w}
                lengthAdjust="spacingAndGlyphs"
                fontSize={FONT}
                fontWeight={800}
                fill={`url(#${g.accent ? gradAccent : gradMain})`}
                style={g.accent ? { filter: "drop-shadow(0 0 10px rgba(52, 211, 153, 0.35))" } : undefined}
              >
                {g.char}
              </text>

              {/* active state: animated dashed outline */}
              <text
                ref={(el) => {
                  strokeRefs.current[i] = el;
                }}
                x={g.cx}
                y={BASE}
                textAnchor="middle"
                textLength={g.w}
                lengthAdjust="spacingAndGlyphs"
                fontSize={FONT}
                fontWeight={800}
                fill="none"
                stroke={g.accent ? "#67e8f9" : "#6ee7b7"}
                strokeWidth="2"
                strokeDasharray="9 6"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ opacity: 0 }}
              >
                {g.char}
              </text>
            </g>
          ),
        )}

        {/* pointer crosshair */}
        <g ref={crossRef} style={{ opacity: 0 }} stroke="#a7f3d0" strokeWidth="1" vectorEffect="non-scaling-stroke" fill="none">
          <path d="M-14 0H-5M5 0H14M0 -14V-5M0 5V14" vectorEffect="non-scaling-stroke" />
          <circle r="2.2" fill="#a7f3d0" stroke="none" />
        </g>
      </svg>
    </Tag>
  );
}
