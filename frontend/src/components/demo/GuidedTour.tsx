"use client";

/**
 * ENERGIAVIVA AI - Guided tour of the demo (Req 23.1-23.6)
 *
 * Floating six-step panel rendered by the Layout while demo mode is on:
 * explore → run the hybrid analysis → understand the findings → simulate an
 * improvement → compare alternatives → visualize the PROJECTED impact.
 *
 * - The tour never preloads detections or results (Req 16.4): each step only
 *   navigates and explains; the person runs the EHDE and the Simulator.
 * - A step is complete when its data exists in the demo scope: a saved EHDE
 *   result of the tour equipment (analyze), one or two saved simulations
 *   (simulate, compare). Steps without data of their own (explore, understand,
 *   impact) are marked when the person opens them from the tour, and the last
 *   two also need the data they talk about.
 * - Progress (current step, steps seen, panel open) lives in the demo scope
 *   (`DemoTourStorage`), so `DemoStorage.reset()` and a new dataset clear it.
 * - Cross-page preselection: before navigating, the tour writes
 *   `DemoTourStorage.setFocus(equipmentId, measureType?)`. The Discovery and
 *   Simulation pages read it once when they mount in demo mode and clear it
 *   (see `DemoTourFocus` in lib/storage.ts).
 * - The tour equipment is the industrial compressor of the dataset (type
 *   "compressor"); without one, the first equipment.
 * - V8 (task 4.3): declared viewport layer on `--z-tour` (globals.css), docked
 *   to the bottom-right corner (full width minus margins on phones), with a
 *   fixed header and footer and a scrolling body. It folds to a pill with the
 *   fold button, Escape, or after an action on small viewports; focus moves to
 *   the pill when folding and to the panel when unfolding or opening.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import Button from "@/components/Button";
import { Icon } from "@/components/icons";
import { DEMO_TOUR_STEPS, DemoStorage, DemoTourStorage } from "@/lib/storage";
import type { DemoTourProgress, DemoTourStep } from "@/lib/storage";
import { t } from "@/lib/i18n";
import { tV8 } from "@/lib/i18n/v8";
import { colors } from "@/lib/effects";
import type { Language, SavedEhdeAnalysis, SimulationMeasureType } from "@/lib/types";
import { DEMO_CHANGE_EVENT, notifyDemoChange } from "./demoEvents";

/** How often the open panel re-reads the demo scope, ms (pages do not signal their saves). */
const REFRESH_MS = 2500;

/** Viewports where the expanded panel would cover most of the page: it folds after each action. */
const SMALL_VIEWPORT = "(max-width: 639px)";

/** Moves focus once React has committed the next render. */
function focusSoon(target: { current: HTMLElement | null }): void {
  window.requestAnimationFrame(() => target.current?.focus());
}

/** Anchors in the pages the tour scrolls to. */
const FINDINGS_ANCHOR = "ehde-findings";
const SAVINGS_ANCHOR = "dashboard-savings";

interface TourFacts {
  /** Whether the demo scope holds a dataset. */
  hasDataset: boolean;
  /** Tour equipment, or null when the dataset has none. */
  equipment: { id: string; name: string; isCompressor: boolean } | null;
  /** Whether a saved EHDE result exists for the tour equipment. */
  hasAnalysis: boolean;
  /** Saved simulations of the demo scope, count. */
  simulations: number;
  /** Measure suggested for step 4 and the i18n key of its reason. */
  measure: SimulationMeasureType;
  reasonKey: string;
}

/** Measure consistent with the findings of the saved analysis; reduce_hours when nothing points elsewhere. */
function suggestMeasure(record: SavedEhdeAnalysis | null): { measure: SimulationMeasureType; reasonKey: string } {
  const findings = record?.result.findings ?? [];
  const offHours = findings.some((finding) => {
    const schedule = finding.context?.schedule;
    const count: unknown = schedule?.off_hours_readings;
    return schedule?.representative_off_hours === true || (typeof count === "number" && count > 0);
  });
  if (offHours) return { measure: "reduce_hours", reasonKey: "demo.tour.reason.offHours" };
  const lowPf = findings.some((finding) => {
    const count: unknown = finding.physical_evidence?.episode?.readings_low_power_factor;
    return typeof count === "number" && count > 0;
  });
  if (lowPf) return { measure: "power_factor_correction", reasonKey: "demo.tour.reason.lowPf" };
  return { measure: "reduce_hours", reasonKey: "demo.tour.reason.default" };
}

function readFacts(): TourFacts {
  const equipmentList = DemoStorage.equipment.load();
  const compressor = equipmentList.find((item) => item.type.trim().toLowerCase() === "compressor");
  const chosen = compressor ?? equipmentList[0] ?? null;
  const record = chosen ? DemoStorage.ehdeResults.get(chosen.id) : null;
  const suggestion = suggestMeasure(record);
  return {
    // Equipment is enough (and cheap to read): the readings list is the large one.
    hasDataset: equipmentList.length > 0 || DemoStorage.installations.load().length > 0,
    equipment: chosen ? { id: chosen.id, name: chosen.name, isCompressor: chosen === compressor } : null,
    hasAnalysis: record !== null,
    simulations: DemoStorage.simulations.load().length,
    ...suggestion,
  };
}

function isComplete(step: DemoTourStep, facts: TourFacts, seen: readonly DemoTourStep[]): boolean {
  switch (step) {
    case "explore":
      return seen.includes("explore");
    case "analyze":
      return facts.hasAnalysis;
    case "understand":
      return facts.hasAnalysis && seen.includes("understand");
    case "simulate":
      return facts.simulations >= 1;
    case "compare":
      return facts.simulations >= 2;
    case "impact":
      return facts.simulations >= 1 && seen.includes("impact");
  }
}

/** Scrolls to an anchor of the page that is being opened; it retries while the page renders. */
function scrollToAnchor(id: string, attempts = 12): void {
  if (typeof window === "undefined") return;
  const element = document.getElementById(id);
  if (element) {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    return;
  }
  if (attempts > 0) window.setTimeout(() => scrollToAnchor(id, attempts - 1), 250);
}

interface GuidedTourProps {
  lang: Language;
  /** Navigation of the Layout (`useNavigation`). */
  navigate: (path: string) => void;
  /** Page shown by the Layout; the facts are re-read when it changes. */
  currentPage: string;
}

/** Floating tour panel. Render it only while demo mode is on. */
export default function GuidedTour({ lang, navigate, currentPage }: GuidedTourProps) {
  const [progress, setProgress] = useState<DemoTourProgress>(() => DemoTourStorage.getProgress());
  const [tick, setTick] = useState(0);
  // Folded panel: a small pill in the corner. View state only, not stored.
  const [collapsed, setCollapsed] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();

  // Follow tour changes made elsewhere (Dashboard / header button, reset, new dataset).
  useEffect(() => {
    const onChange = (event: Event) => {
      const next = DemoTourStorage.getProgress();
      setProgress(next);
      setTick((value) => value + 1);
      // Opened from the header, the banner or the Dashboard: unfold and take focus.
      if ((event as CustomEvent<unknown>).detail === "tour" && next.open) {
        setCollapsed(false);
        focusSoon(panelRef);
      }
    };
    window.addEventListener(DEMO_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(DEMO_CHANGE_EVENT, onChange);
  }, []);

  // While open, re-read the demo scope: the pages save analyses and simulations without signalling.
  useEffect(() => {
    if (!progress.open) return;
    const id = window.setInterval(() => setTick((value) => value + 1), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [progress.open]);

  const facts = useMemo(() => {
    void tick;
    void currentPage;
    return readFacts();
  }, [tick, currentPage]);

  if (!progress.open) return null;

  const update = (next: DemoTourProgress) => {
    setProgress(next);
    DemoTourStorage.setProgress(next);
  };
  const markSeen = (step: DemoTourStep): DemoTourStep[] =>
    progress.seen.includes(step) ? progress.seen : [...progress.seen, step];

  const index = DEMO_TOUR_STEPS.indexOf(progress.current);
  const step = progress.current;
  const doneCount = DEMO_TOUR_STEPS.filter((item) => isComplete(item, facts, progress.seen)).length;
  const total = DEMO_TOUR_STEPS.length;
  const stepDone = isComplete(step, facts, progress.seen);
  const measureName = t(`simulation.measure.${facts.measure}.name`, lang);
  const equipmentId = facts.equipment?.id ?? null;

  const close = () => {
    update({ ...progress, open: false });
    notifyDemoChange("tour");
  };
  const fold = () => {
    setCollapsed(true);
    focusSoon(pillRef);
  };
  const unfold = () => {
    setCollapsed(false);
    focusSoon(panelRef);
  };
  const onPanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    fold();
  };
  const goTo = (target: DemoTourStep) => update({ ...progress, current: target });

  const runAction = () => {
    switch (step) {
      case "explore":
        update({ ...progress, seen: markSeen("explore") });
        navigate("/readings");
        break;
      case "analyze":
        if (equipmentId) DemoTourStorage.setFocus(equipmentId);
        navigate("/discovery");
        break;
      case "understand":
        if (facts.hasAnalysis) update({ ...progress, seen: markSeen("understand") });
        if (equipmentId) DemoTourStorage.setFocus(equipmentId);
        navigate("/discovery");
        scrollToAnchor(FINDINGS_ANCHOR);
        break;
      case "simulate":
        if (equipmentId) DemoTourStorage.setFocus(equipmentId, facts.measure);
        navigate("/simulation");
        break;
      case "compare":
        if (equipmentId) DemoTourStorage.setFocus(equipmentId);
        navigate("/simulation");
        break;
      case "impact":
        if (facts.simulations >= 1) update({ ...progress, seen: markSeen("impact") });
        navigate("/");
        scrollToAnchor(SAVINGS_ANCHOR);
        break;
    }
    setTick((value) => value + 1);
    // On a phone the open panel would hide the page it just opened.
    if (window.matchMedia(SMALL_VIEWPORT).matches) fold();
  };

  const pillLabel = `${t("demo.tour.title", lang)} · ${doneCount}/${total}`;

  if (collapsed) {
    return (
      <button
        ref={pillRef}
        type="button"
        onClick={unfold}
        aria-expanded={false}
        aria-label={`${tV8("demo.tour.expand", lang)}: ${t("demo.tour.progress", lang, { done: doneCount, total })}`}
        title={tV8("demo.tour.expand", lang)}
        className="ev-focusable fixed right-3 z-[var(--z-tour)] inline-flex h-11 max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-full px-4 text-sm font-semibold shadow-2xl sm:right-4"
        style={{
          bottom: "max(0.75rem, env(safe-area-inset-bottom))",
          color: "#d1fae5",
          background: "linear-gradient(135deg, rgba(4, 120, 87, 0.92), rgba(14, 116, 144, 0.92))",
          border: "1px solid rgba(52, 211, 153, 0.45)",
          backdropFilter: "blur(10px)",
          WebkitBackdropFilter: "blur(10px)",
        }}
      >
        <Icon name="sparkles" size={16} />
        <span className="truncate">{pillLabel}</span>
        <Icon name="chevron-down" size={16} className="shrink-0 rotate-180" />
      </button>
    );
  }

  return (
    // Declared full-screen layer (Req 1.1): fixed to the viewport corner on the
    // `--z-tour` level, above the header and below the mobile drawer, overlay and
    // dialogs. Non-modal: the page stays usable; Escape folds it to a pill.
    <aside
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={headingId}
      tabIndex={-1}
      onKeyDown={onPanelKeyDown}
      className="fixed left-3 right-3 z-[var(--z-tour)] flex max-h-[min(50dvh,30rem)] min-w-0 flex-col overflow-hidden rounded-2xl shadow-2xl outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 sm:left-auto sm:right-4 sm:max-h-[min(78dvh,40rem)] sm:w-[23rem]"
      style={{
        bottom: "max(0.75rem, env(safe-area-inset-bottom))",
        background: "linear-gradient(180deg, rgba(21, 24, 26, 0.97), rgba(13, 15, 16, 0.97))",
        border: "1px solid rgba(16, 185, 129, 0.3)",
        boxShadow: "0 24px 60px -12px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.04)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
      }}
    >
      {/* Header: always visible; the body below scrolls on its own. */}
      <div
        className="flex shrink-0 items-start justify-between gap-3 px-4 pb-3 pt-4"
        style={{ borderBottom: "1px solid rgba(255, 255, 255, 0.06)" }}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span className="ev-card__icon" aria-hidden="true">
            <Icon name="sparkles" size={18} />
          </span>
          <div className="min-w-0">
            <h2 id={headingId} className="text-sm font-semibold tracking-tight" style={{ color: colors.textPrimary }}>
              {t("demo.tour.title", lang)}
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: colors.textSecondary }}>
              {t("demo.tour.subtitle", lang)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={fold}
            aria-expanded={true}
            aria-keyshortcuts="Escape"
            aria-label={tV8("demo.tour.collapse", lang)}
            title={tV8("demo.tour.collapse", lang)}
            className="ev-focusable inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/5"
            style={{ color: colors.textSecondary }}
          >
            <Icon name="chevron-down" size={18} />
          </button>
          <button
            type="button"
            onClick={close}
            aria-label={t("demo.tour.close", lang)}
            title={t("demo.tour.close", lang)}
            className="ev-focusable inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/5"
            style={{ color: colors.textSecondary }}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
      {/* Progress */}
      <p className="mt-3 text-xs" style={{ color: colors.textMuted }}>
        {t("demo.tour.progress", lang, { done: doneCount, total })}
      </p>
      <ol className="mt-2 grid grid-cols-6 gap-1" aria-label={t("demo.tour.progress", lang, { done: doneCount, total })}>
        {DEMO_TOUR_STEPS.map((item, position) => {
          const complete = isComplete(item, facts, progress.seen);
          const active = item === step;
          return (
            <li key={item}>
              <button
                type="button"
                onClick={() => goTo(item)}
                aria-current={active ? "step" : undefined}
                title={`${position + 1}. ${t(`demo.tour.step.${item}.title`, lang)} · ${t(complete ? "demo.tour.done" : "demo.tour.pending", lang)}`}
                className="ev-focusable flex h-8 w-full items-center justify-center rounded-md text-xs font-semibold"
                style={{
                  background: complete ? "rgba(16, 185, 129, 0.25)" : "rgba(255, 255, 255, 0.04)",
                  color: complete ? colors.emeraldLight : colors.textSecondary,
                  border: active ? `1px solid ${colors.emerald}` : "1px solid transparent",
                }}
              >
                {complete ? <Icon name="check" size={14} /> : position + 1}
              </button>
            </li>
          );
        })}
      </ol>

      {!facts.hasDataset ? (
        <p className="mt-4 text-sm" style={{ color: "#fbbf24" }} role="status">
          {t("demo.tour.noDataset", lang)}
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <div>
            <p className="text-xs uppercase tracking-wide" style={{ color: colors.textMuted }}>
              {t("demo.tour.stepOf", lang, { n: index + 1, total })}
            </p>
            <h3 className="mt-1 flex items-center gap-2 font-semibold" style={{ color: colors.textPrimary }}>
              {t(`demo.tour.step.${step}.title`, lang)}
              <span
                className="rounded px-2 py-0.5 text-xs font-medium"
                style={{
                  background: stepDone ? "rgba(16, 185, 129, 0.2)" : "rgba(255, 255, 255, 0.06)",
                  color: stepDone ? colors.emeraldLight : colors.textSecondary,
                }}
              >
                {t(stepDone ? "demo.tour.done" : "demo.tour.pending", lang)}
              </span>
            </h3>
          </div>

          <div>
            <p className="text-xs font-medium" style={{ color: colors.textMuted }}>
              {t("demo.tour.whatToLook", lang)}
            </p>
            <p className="mt-1 text-sm" style={{ color: colors.textSecondary }}>
              {t(`demo.tour.step.${step}.what`, lang, { measure: measureName })}
            </p>
            {step === "simulate" && (
              <p className="mt-1 text-xs" style={{ color: colors.textMuted }}>
                {t(facts.reasonKey, lang)}
              </p>
            )}
          </div>

          {(step === "analyze" || step === "understand" || step === "simulate") && (
            <p className="text-xs" style={{ color: facts.equipment?.isCompressor ? colors.textMuted : "#fbbf24" }}>
              {facts.equipment?.isCompressor
                ? t("demo.tour.equipment", lang, { name: facts.equipment.name })
                : t("demo.tour.noCompressor", lang)}
            </p>
          )}

          <div>
            <p className="text-xs font-medium" style={{ color: colors.textMuted }}>
              {t("demo.tour.doneWhen", lang)}
            </p>
            <p className="mt-1 text-xs" style={{ color: colors.textSecondary }}>
              {t(`demo.tour.step.${step}.doneWhen`, lang)}
            </p>
          </div>

          <Button type="button" size="sm" onClick={runAction} className="w-full">
            <Icon name="chevron-right" size={16} />
            {t(`demo.tour.step.${step}.action`, lang)}
          </Button>

          {doneCount === total && (
            <p className="text-xs" style={{ color: colors.emeraldLight }} role="status">
              {t("demo.tour.finished", lang)}
            </p>
          )}
        </div>
      )}
      </div>

      {/* Footer: step navigation, outside the scrolling body. */}
      <div
        className="flex shrink-0 justify-between gap-2 px-4 py-3"
        style={{ borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => goTo(DEMO_TOUR_STEPS[Math.max(0, index - 1)])}
          disabled={index <= 0}
        >
          <Icon name="chevron-left" size={16} />
          {t("demo.tour.prev", lang)}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => goTo(DEMO_TOUR_STEPS[Math.min(total - 1, index + 1)])}
          disabled={index >= total - 1}
        >
          {t("demo.tour.next", lang)}
          <Icon name="chevron-right" size={16} />
        </Button>
      </div>
    </aside>
  );
}
