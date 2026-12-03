"use client";

/**
 * ENERGIAVIVA AI - Circular Carousel (V8, task 5.1, Req 4.4-4.8).
 *
 * Original implementation (MIT, part of ENERGIAVIVA AI). A ring of cards in
 * CSS 3D (`perspective` on the stage, `rotateY` + `translateZ` per card) that
 * the user drags with inertia; on release a critically damped spring settles
 * it on the nearest card. Pressing a card brings it to the front; pressing the
 * front card opens its page. Arrow buttons and ← / → move one card, Enter
 * activates the focused card, and an `aria-live` line announces "n / 6".
 *
 * Performance: the ring angle lives in a closure owned by a small engine
 * created in a layout effect. Pointer listeners are passive and every frame
 * writes `style.transform` / `opacity` through refs inside
 * `requestAnimationFrame`, so React only re-renders when the focused card
 * changes. The engine cancels its frame and removes listeners on unmount.
 *
 * Fallback: below 768 px, under `prefers-reduced-motion: reduce`, and during
 * SSR/hydration it renders a horizontal scroll-snap list without 3D. The
 * stage has a fixed height and clips its own overflow, so it never widens
 * the page.
 */

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Language } from "@/lib/types";
import { t } from "@/lib/i18n";
import {
  SHOWCASE_DESCRIPTION,
  SHOWCASE_HEADING,
  SHOWCASE_ITEMS,
  SHOWCASE_UI,
  type AppPath,
  type ShowcaseItem,
} from "./showcaseItems";

// ============================================================================
// Pure helpers (Correctness Property 6)
// ============================================================================

/** Default number of cards; the helpers accept any count >= 1. */
export const CARD_COUNT = 6;
/** Angle between neighbouring cards, in degrees. */
export const STEP = 360 / CARD_COUNT;
/** How far (ms) the release velocity is projected before snapping. */
const INERTIA_MS = 320;
/** Largest projected spin on release, in degrees (half a turn). */
const MAX_PROJECTION = 180;

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** `(i + delta) mod count`, always in `[0, count)`. */
export function nextIndex(i: number, delta: number, count: number = CARD_COUNT): number {
  return mod(Math.round(i) + Math.round(delta), count);
}

/**
 * Ring angle (a multiple of `360 / count`) where the ring comes to rest when
 * released at `angle` (deg) with `velocity` (deg/ms).
 */
export function snapAngle(angle: number, velocity: number, count: number = CARD_COUNT): number {
  const step = 360 / count;
  const v = Number.isFinite(velocity) ? velocity : 0;
  const a = Number.isFinite(angle) ? angle : 0;
  const projection = Math.max(-MAX_PROJECTION, Math.min(MAX_PROJECTION, v * INERTIA_MS));
  return Math.round((a + projection) / step) * step;
}

/**
 * Index (0..count-1) of the card in front once the ring settles. Card `i`
 * sits at `i * step`, so it faces the viewer when the ring angle is
 * `-i * step`.
 */
export function snapIndex(angle: number, velocity: number, count: number = CARD_COUNT): number {
  const step = 360 / count;
  return mod(Math.round(-snapAngle(angle, velocity, count) / step), count);
}

/** Angle normalised to (-180, 180]. */
function normDeg(a: number): number {
  const m = mod(a + 180, 360) - 180;
  return m === -180 ? 180 : m;
}

// ============================================================================
// Media queries (SSR-safe, no setState in effects)
// ============================================================================

/** 3D ring only on wide screens without reduced-motion. */
const RING_QUERY = "(min-width: 768px) and (prefers-reduced-motion: no-preference)";
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeQuery(query: string) {
  return (onChange: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
    const mq = window.matchMedia(query);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  };
}

const subscribeRing = subscribeQuery(RING_QUERY);
const getRing = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(RING_QUERY).matches;
const getServerFalse = () => false;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(REDUCED_QUERY).matches;
}

// ============================================================================
// Ring engine (imperative, per-frame work without React)
// ============================================================================

const CARD_W = 240;
const CARD_H = 350;
const STAGE_H = 460;
const DEG_PER_PX = 0.22;
const DRAG_THRESHOLD_PX = 6;
const MAX_VELOCITY = 2.4; // deg/ms
const STIFFNESS = 0.00011; // 1/ms^2
const DAMPING = 2 * Math.sqrt(STIFFNESS); // critical

interface RingEngine {
  goTo: (index: number) => void;
  /** True once if the last pointer gesture was a drag (suppresses the click). */
  consumeDrag: () => boolean;
  destroy: () => void;
}

interface RingEngineOptions {
  stage: HTMLElement;
  ring: HTMLElement;
  cards: HTMLElement[];
  count: number;
  initialIndex: number;
  onSettle: (index: number) => void;
}

function createRingEngine({ stage, ring, cards, count, initialIndex, onSettle }: RingEngineOptions): RingEngine {
  const step = 360 / count;
  let rot = -initialIndex * step;
  let vel = 0;
  let target: number | null = null;
  let radius = 290;
  let raf = 0;
  let last = 0;
  let dragged = false;
  let drag: { id: number; startX: number; lastX: number; lastT: number; captured: boolean } | null = null;

  const apply = () => {
    ring.style.transform = `translate3d(0, 0, ${-radius}px) rotateY(${rot}deg)`;
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const rel = normDeg(i * step + rot);
      const facing = Math.cos((rel * Math.PI) / 180); // 1 front, -1 back
      const front = (facing + 1) / 2;
      card.style.transform = `rotateY(${i * step}deg) translate3d(0, 0, ${radius}px)`;
      const face = card.firstElementChild as HTMLElement | null;
      if (face) {
        // Slight bend toward the viewer and a sheen that slides with the angle.
        face.style.transform = `rotateY(${(-rel * 0.16).toFixed(2)}deg) scale(${(0.9 + 0.1 * front).toFixed(3)})`;
        face.style.opacity = (0.16 + 0.84 * Math.pow(front, 1.7)).toFixed(3);
        face.style.setProperty("--ev-sheen", `${(50 - rel * 0.55).toFixed(1)}%`);
        face.style.pointerEvents = Math.abs(rel) > 100 ? "none" : "auto";
      }
    }
  };

  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(48, last ? now - last : 16);
    last = now;
    if (!drag && target !== null) {
      // Critically damped spring toward `target`, integrated in small steps.
      let remaining = dt;
      while (remaining > 0) {
        const h = Math.min(8, remaining);
        const acc = -STIFFNESS * (rot - target) - DAMPING * vel;
        vel += acc * h;
        rot += vel * h;
        remaining -= h;
      }
      if (Math.abs(rot - target) < 0.04 && Math.abs(vel) < 0.002) {
        rot = target;
        vel = 0;
        const settled = mod(Math.round(-target / step), count);
        target = null;
        apply();
        last = 0;
        onSettle(settled);
        return;
      }
    }
    apply();
    if (drag || target !== null) raf = requestAnimationFrame(tick);
    else last = 0;
  };

  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(tick);
  };

  const settleFrom = (velocity: number) => {
    target = snapAngle(rot, velocity, count);
    schedule();
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    drag = { id: e.pointerId, startX: e.clientX, lastX: e.clientX, lastT: e.timeStamp, captured: false };
    dragged = false;
  };

  const onMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.captured) {
      if (Math.abs(e.clientX - drag.startX) < DRAG_THRESHOLD_PX) return;
      drag.captured = true;
      dragged = true;
      target = null;
      vel = 0;
      drag.lastX = e.clientX;
      drag.lastT = e.timeStamp;
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
      return;
    }
    const dx = e.clientX - drag.lastX;
    const dtMove = Math.max(1, e.timeStamp - drag.lastT);
    const delta = dx * DEG_PER_PX;
    rot += delta;
    const instant = Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, delta / dtMove));
    vel = vel * 0.6 + instant * 0.4;
    drag.lastX = e.clientX;
    drag.lastT = e.timeStamp;
    schedule();
  };

  const onUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const wasDrag = drag.captured;
    // A pause before release means no fling.
    const idle = e.timeStamp - drag.lastT > 90;
    drag = null;
    if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    if (wasDrag) settleFrom(idle ? 0 : vel);
  };

  const resize = () => {
    const w = stage.clientWidth;
    // Side cards (at ±60°) stay inside the stage: 0.866 R + W/2 <= w/2.
    const fit = (w / 2 - CARD_W / 2 - 16) / Math.sin((step * Math.PI) / 180 || 1);
    radius = Math.max(200, Math.min(300, Number.isFinite(fit) ? fit : 300));
    apply();
  };

  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
  ro?.observe(stage);
  stage.addEventListener("pointerdown", onDown, { passive: true });
  stage.addEventListener("pointermove", onMove, { passive: true });
  stage.addEventListener("pointerup", onUp, { passive: true });
  stage.addEventListener("pointercancel", onUp, { passive: true });
  resize();

  return {
    goTo(index: number) {
      const desired = -mod(index, count) * step;
      target = rot + normDeg(desired - rot);
      if (prefersReducedMotion()) {
        rot = target;
        vel = 0;
        target = null;
        apply();
        onSettle(mod(index, count));
        return;
      }
      schedule();
    },
    consumeDrag() {
      const d = dragged;
      dragged = false;
      return d;
    },
    destroy() {
      stop();
      ro?.disconnect();
      stage.removeEventListener("pointerdown", onDown);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerup", onUp);
      stage.removeEventListener("pointercancel", onUp);
    },
  };
}

// ============================================================================
// Component
// ============================================================================

export interface CircularCarouselProps {
  lang: Language;
  /** Opens a page; pass `useNavigation()` from `Layout`. */
  onNavigate: (path: AppPath) => void;
  /** Cards; defaults to the six `SHOWCASE_ITEMS`. */
  items?: readonly ShowcaseItem[];
  /** Section heading; defaults to `SHOWCASE_HEADING[lang]`. Pass `null` to hide it. */
  title?: string | null;
  /** Text under the heading; defaults to `SHOWCASE_DESCRIPTION[lang]`. Pass `null` to hide it. */
  description?: string | null;
  /** Heading level of the title. */
  headingLevel?: "h2" | "h3";
  className?: string;
  /** `id` of the heading, for `aria-labelledby` on an outer `<section>`. */
  headingId?: string;
}

function fill(text: string, params: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

function CardBody({ item, lang, active }: { item: ShowcaseItem; lang: Language; active: boolean }) {
  const feature = t(`nav.${item.navKey}`, lang);
  const Illustration = item.Illustration;
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[22px]"
        style={{
          background: `radial-gradient(120% 70% at var(--ev-sheen, 50%) 0%, ${item.accent}2e, transparent 62%)`,
        }}
      />
      <span className="relative block overflow-hidden rounded-2xl border border-white/5 bg-[#0b1412]">
        <Illustration className="block h-auto w-full" />
      </span>
      <span className="relative mt-4 block text-base font-semibold leading-snug text-white">{item.title[lang]}</span>
      <span className="relative mt-2 block text-sm leading-relaxed text-gray-300">{item.text[lang]}</span>
      <span
        className="relative mt-auto flex items-center gap-1.5 pt-4 text-sm font-medium"
        style={{ color: item.accent }}
      >
        {fill(SHOWCASE_UI.open[lang], { feature })}
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {!active && <span className="sr-only">{` (${SHOWCASE_UI.focusHint[lang]})`}</span>}
      </span>
    </>
  );
}

function ArrowButton({ dir, label, onClick }: { dir: -1 | 1; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-400/25 bg-[#101a17] text-emerald-200 transition-colors hover:bg-[#15241f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
    >
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
        <path
          d={dir < 0 ? "M12.5 4.5 7 10l5.5 5.5" : "M7.5 4.5 13 10l-5.5 5.5"}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

export default function CircularCarousel({
  lang,
  onNavigate,
  items = SHOWCASE_ITEMS,
  title,
  description,
  headingLevel = "h2",
  className = "",
  headingId,
}: CircularCarouselProps) {
  const count = Math.max(1, items.length);
  const ringMode = useSyncExternalStore(subscribeRing, getRing, getServerFalse);
  const [active, setActive] = useState(0);

  const activeRef = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const faceRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLUListElement>(null);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
  const engineRef = useRef<RingEngine | null>(null);

  const commitActive = useCallback((i: number) => {
    activeRef.current = i;
    setActive(i);
  }, []);

  // 3D ring engine: only while the ring is rendered.
  useLayoutEffect(() => {
    if (!ringMode) return;
    const stage = stageRef.current;
    const ring = ringRef.current;
    const cards = cardRefs.current.slice(0, count).filter((c): c is HTMLDivElement => c !== null);
    if (!stage || !ring || cards.length !== count) return;
    const engine = createRingEngine({
      stage,
      ring,
      cards,
      count,
      initialIndex: activeRef.current,
      onSettle: commitActive,
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [ringMode, count, commitActive]);

  // List mode: follow the scroll position with a passive, rAF-throttled listener.
  useLayoutEffect(() => {
    if (ringMode) return;
    const list = listRef.current;
    if (!list) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const center = list.scrollLeft + list.clientWidth / 2;
      let best = 0;
      let bestDist = Infinity;
      itemRefs.current.slice(0, count).forEach((li, i) => {
        if (!li) return;
        const d = Math.abs(li.offsetLeft + li.offsetWidth / 2 - center);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      });
      if (best !== activeRef.current) commitActive(best);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      list.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ringMode, count, commitActive]);

  const scrollListTo = useCallback((i: number) => {
    const list = listRef.current;
    const li = itemRefs.current[i];
    if (!list || !li) return;
    const left = li.offsetLeft - (list.clientWidth - li.offsetWidth) / 2;
    list.scrollTo({ left: Math.max(0, left), behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, []);

  const goTo = useCallback(
    (i: number, moveFocus: boolean) => {
      const index = mod(i, count);
      commitActive(index);
      if (ringMode) {
        engineRef.current?.goTo(index);
        if (moveFocus) faceRefs.current[index]?.focus({ preventScroll: true });
      } else {
        scrollListTo(index);
        if (moveFocus) itemRefs.current[index]?.querySelector("button")?.focus({ preventScroll: true });
      }
    },
    [count, ringMode, commitActive, scrollListTo],
  );

  const step = (delta: number) => {
    const focusInside =
      typeof document !== "undefined" &&
      !!document.activeElement &&
      ((ringRef.current?.contains(document.activeElement) ?? false) ||
        (listRef.current?.contains(document.activeElement) ?? false));
    goTo(nextIndex(activeRef.current, delta, count), focusInside);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      goTo(0, true);
    } else if (e.key === "End") {
      e.preventDefault();
      goTo(count - 1, true);
    }
  };

  const onRingCardClick = (i: number) => {
    if (engineRef.current?.consumeDrag()) return;
    if (i === activeRef.current) onNavigate(items[i].href);
    else goTo(i, true);
  };

  const heading = title === undefined ? SHOWCASE_HEADING[lang] : title;
  const blurb = description === undefined ? SHOWCASE_DESCRIPTION[lang] : description;
  const Heading = headingLevel;
  const position = fill(SHOWCASE_UI.position[lang], { n: active + 1, total: count });
  const groupLabel = heading ?? SHOWCASE_HEADING[lang];

  const controls = (
    <div className="mt-4 flex items-center justify-center gap-4">
      <ArrowButton dir={-1} label={SHOWCASE_UI.prev[lang]} onClick={() => step(-1)} />
      <p aria-live="polite" aria-atomic="true" className="min-w-[10rem] text-center text-sm text-gray-300">
        <span className="font-semibold tabular-nums text-emerald-300">{position}</span>
        <span className="sr-only"> · </span>
        <span className="ml-2 hidden text-gray-400 sm:inline">{items[active]?.title[lang]}</span>
        <span className="sr-only sm:hidden">{items[active]?.title[lang]}</span>
      </p>
      <ArrowButton dir={1} label={SHOWCASE_UI.next[lang]} onClick={() => step(1)} />
    </div>
  );

  return (
    <div className={`relative isolate min-w-0 max-w-full ${className}`}>
      {(heading || blurb) && (
        <div className="mb-4 min-w-0 text-center">
          {heading && (
            <Heading id={headingId} className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              {heading}
            </Heading>
          )}
          {blurb && <p className="mt-1 text-sm text-gray-400">{blurb}</p>}
        </div>
      )}

      {ringMode ? (
        <div
          ref={stageRef}
          role="group"
          aria-roledescription={SHOWCASE_UI.carousel[lang]}
          aria-label={groupLabel}
          onKeyDown={onKeyDown}
          className="relative isolate w-full cursor-grab select-none overflow-hidden rounded-3xl active:cursor-grabbing"
          style={{
            height: STAGE_H,
            overflow: "clip",
            perspective: "1100px",
            perspectiveOrigin: "50% 42%",
            touchAction: "pan-y",
            contain: "layout paint",
            background:
              "radial-gradient(60% 55% at 50% 45%, rgba(16,185,129,0.10), transparent 70%), radial-gradient(40% 30% at 50% 100%, rgba(42,166,189,0.10), transparent 70%)",
          }}
        >
          {/* floor reflection line */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[12%] bottom-6 h-px"
            style={{ background: "linear-gradient(90deg, transparent, rgba(52,211,153,0.35), transparent)" }}
          />
          <div
            ref={ringRef}
            className="absolute left-1/2 top-1/2"
            style={{
              width: CARD_W,
              height: CARD_H,
              marginLeft: -CARD_W / 2,
              marginTop: -CARD_H / 2,
              transformStyle: "preserve-3d",
              // Static on purpose: the engine owns this transform after mount,
              // so a re-render must never write a different value here.
              transform: "translate3d(0, 0, -290px)",
              willChange: "transform",
            }}
          >
            {items.map((item, i) => (
              <div
                key={item.id}
                ref={(el) => {
                  cardRefs.current[i] = el;
                }}
                role="group"
                aria-roledescription={SHOWCASE_UI.slide[lang]}
                aria-label={fill(SHOWCASE_UI.position[lang], { n: i + 1, total: count })}
                className="absolute inset-0"
                style={{
                  transformStyle: "preserve-3d",
                  transform: `rotateY(${i * (360 / count)}deg) translate3d(0, 0, 290px)`,
                }}
              >
                <button
                  type="button"
                  ref={(el) => {
                    faceRefs.current[i] = el;
                  }}
                  tabIndex={i === active ? 0 : -1}
                  aria-current={i === active ? "true" : undefined}
                  onClick={() => onRingCardClick(i)}
                  className="relative flex h-full w-full flex-col overflow-hidden rounded-[22px] border p-4 text-left shadow-[0_24px_60px_-28px_rgba(0,0,0,0.9)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400"
                  style={{
                    borderColor: i === active ? `${item.accent}66` : "rgba(255,255,255,0.08)",
                    background: "linear-gradient(180deg, #121c19 0%, #0d1412 100%)",
                  }}
                >
                  <CardBody item={item} lang={lang} active={i === active} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div
          role="group"
          aria-roledescription={SHOWCASE_UI.carousel[lang]}
          aria-label={groupLabel}
          onKeyDown={onKeyDown}
          // From 768 px with motion allowed this list only shows during SSR and
          // hydration; reserving the ring stage height avoids a layout shift
          // when the 3D ring replaces it.
          className="relative w-full min-w-0 max-w-full md:motion-safe:min-h-[460px]"
        >
        <ul
          ref={listRef}
          className="relative flex w-full min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain px-[7%] pb-3"
          style={{ scrollbarWidth: "thin" }}
        >
          {items.map((item, i) => (
            <li
              key={item.id}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              aria-roledescription={SHOWCASE_UI.slide[lang]}
              aria-label={fill(SHOWCASE_UI.position[lang], { n: i + 1, total: count })}
              className="w-[86%] max-w-[300px] shrink-0 snap-center"
            >
              <button
                type="button"
                onClick={() => {
                  commitActive(i);
                  onNavigate(item.href);
                }}
                className="relative flex h-full w-full flex-col rounded-[22px] border p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                style={{
                  borderColor: i === active ? `${item.accent}66` : "rgba(255,255,255,0.08)",
                  background: "linear-gradient(180deg, #121c19 0%, #0d1412 100%)",
                }}
              >
                <CardBody item={item} lang={lang} active />
              </button>
            </li>
          ))}
        </ul>
        </div>
      )}

      {controls}
      <p className="mt-2 text-center text-xs text-gray-400">
        {ringMode ? SHOWCASE_UI.hint[lang] : SHOWCASE_UI.listHint[lang]}
      </p>
    </div>
  );
}
