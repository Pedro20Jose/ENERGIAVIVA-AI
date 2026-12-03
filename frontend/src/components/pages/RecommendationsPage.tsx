"use client";

/**
 * ENERGIAVIVA AI - Recommendations page, task 9.4 (Req 13.2, 13.4, 13.5, 13.7, 23.5).
 *
 * Sources (Req 13.1)
 * - The findings of the last EHDE result saved per equipment
 *   (`EhdeResultStorage` of the active scope) and the saved simulations
 *   (`SimulationStorage`), with the equipment type of their equipment. With
 *   neither, the page shows an empty state with links to the AI Center and to
 *   the Simulation page; it never invents recommendations.
 * - Finding ids are only unique inside one EHDE result, so each one is sent as
 *   "<equipmentId>::<findingId>"; simulations keep their "sim-" id. Ids are
 *   unique across both lists and at most 500 of each are sent.
 * - Each finding is sent with the fields the engine reads (`FindingInput`:
 *   id, classification, evidence_level, equipment, possible_causes,
 *   suggested_actions, deviation), unchanged, to keep the body small.
 *
 * Results
 * - Everything shown comes from the backend response after a structural check
 *   (`isRecommendationResponse`). Figures appear only when a simulation
 *   quantifies them, labelled PROYECTADO; otherwise "no cuantificado".
 * - The last result is saved per scope (`RecommendationStorage`) for the
 *   Reports and the Dashboard.
 *
 * Hydration: storage is read only in the browser (useSyncExternalStore +
 * useMemo) and again after each change through a revision counter.
 */

import { useMemo, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Select } from "@/components/Input";
import { AnimatedList, SpotlightCard } from "@/components/effects";
import { LoadingState } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { PROVENANCE_STYLE, chartLocale } from "@/components/charts";
import { useDemoMode } from "@/components/demo/demoEvents";
import {
  RecommendationStorage,
  SettingsStorage,
  getActiveScope,
  getScopedStore,
  isRecommendationResponse,
} from "@/lib/storage";
import type { DataScope } from "@/lib/storage";
import { API_BASE, APIError, RecommendationAPI } from "@/lib/api";
import { t } from "@/lib/i18n";
import { tRec } from "@/lib/i18n/recommendations";
import type { RecommendationKey, RecommendationParams } from "@/lib/i18n/recommendations";
import { tV8 } from "@/lib/i18n/v8";
import { colors } from "@/lib/effects";
import {
  MAX_RECOMMENDATION_FINDINGS,
  MAX_RECOMMENDATION_SIMULATIONS,
} from "@/lib/types";
import type {
  BilingualText,
  EhdeFinding,
  Equipment,
  EvidenceLevel,
  Language,
  Recommendation,
  RecommendationDomain,
  RecommendationFindingInput,
  RecommendationFindingSource,
  RecommendationImpactLevel,
  RecommendationKind,
  RecommendationLevel,
  RecommendationSimulationInput,
  RecommendationSimulationSource,
  SavedRecommendations,
} from "@/lib/types";

// ============================================================================
// Constants and label keys
// ============================================================================

/** Longest id the backend accepts (`MAX_ID_LENGTH`). */
const MAX_ID_LENGTH = 200;
/** Longest list inside a finding the backend accepts (`MAX_LIST_ITEMS`). */
const MAX_LIST_ITEMS = 100;

const PRIORITIES: readonly RecommendationLevel[] = ["high", "medium", "low"];

const DOMAINS: readonly RecommendationDomain[] = [
  "home",
  "shop",
  "motor",
  "pump",
  "compressor",
  "refrigeration",
  "hvac",
  "industrial",
];

const DOMAIN_KEY: Record<RecommendationDomain, RecommendationKey> = {
  home: "domain.home",
  shop: "domain.shop",
  motor: "domain.motor",
  pump: "domain.pump",
  compressor: "domain.compressor",
  refrigeration: "domain.refrigeration",
  hvac: "domain.hvac",
  industrial: "domain.industrial",
};

const PRIORITY_KEY: Record<RecommendationLevel, RecommendationKey> = {
  high: "priority.high",
  medium: "priority.medium",
  low: "priority.low",
};

const LEVEL_KEY: Record<RecommendationLevel, RecommendationKey> = {
  high: "level.high",
  medium: "level.medium",
  low: "level.low",
};

const IMPACT_KEY: Record<RecommendationImpactLevel, RecommendationKey> = {
  none: "impact.none",
  low: "impact.low",
  medium: "impact.medium",
  high: "impact.high",
  not_quantified: "impact.not_quantified",
};

const KIND_KEY: Record<RecommendationKind, RecommendationKey> = {
  corrective: "kind.corrective",
  improvement: "kind.improvement",
  data_collection: "kind.data_collection",
};

const EVIDENCE_KEY: Record<EvidenceLevel, RecommendationKey> = {
  insufficient: "evidence.insufficient",
  low: "evidence.low",
  medium: "evidence.medium",
  high: "evidence.high",
};

/** V8: lighter tones so priority labels used as text keep >= 4.5:1 on the dark surface. */
const PRIORITY_COLOR: Record<RecommendationLevel, string> = {
  high: "#f87171",
  medium: "#fbbf24",
  low: "#38bdf8",
};

/**
 * V8: secondary text colour with AA contrast (>= 4.5:1) on the card surfaces.
 * The shared `textMuted` token (#737373) stays under 4.5:1, so this page uses MUTED.
 */
const MUTED = "#9aa4af";

/** Simulator measures with a name in lib/i18n.ts; others (e.g. "scenario_change") are shown as they come. */
const SIMULATOR_MEASURES: ReadonlySet<string> = new Set([
  "reduce_hours",
  "reduce_power",
  "replace_equipment",
  "improve_efficiency",
  "change_schedule",
  "change_tariff",
  "optimize_load",
  "power_factor_correction",
  "add_renewable",
]);

/** Same commands as the other pages: start the local backend from the project folder. */
const BACKEND_START_COMMANDS = [
  "cd backend",
  ".\\venv\\Scripts\\python.exe -m uvicorn app.main:app --reload",
];

// ============================================================================
// Browser detection without effects
// ============================================================================

const subscribeToNothing = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

/** False on the server and during hydration, true afterwards. */
function useIsBrowser(): boolean {
  return useSyncExternalStore(subscribeToNothing, getBrowserSnapshot, getServerSnapshot);
}

// ============================================================================
// Formatting
// ============================================================================

function textOf(text: BilingualText, lang: Language): string {
  return lang === "en" ? text.en : text.es;
}

function formatQuantity(value: number, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: abs >= 100 ? 0 : 2 };
  return new Intl.NumberFormat(chartLocale(lang), options).format(value);
}

function formatMoney(value: number, currency: string, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 3 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `${new Intl.NumberFormat(chartLocale(lang), options).format(value)} ${currency}`;
}

function formatDateTime(iso: string, lang: Language): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Intl.DateTimeFormat(chartLocale(lang), { dateStyle: "short", timeStyle: "short" }).format(time);
}

// ============================================================================
// Sources: what the page sends to the engine
// ============================================================================

interface FindingItem {
  input: RecommendationFindingInput;
  source: RecommendationFindingSource;
}

interface SimulationItem {
  input: RecommendationSimulationInput;
  source: RecommendationSimulationSource;
}

interface PageData {
  /** Revision that produced this read; it changes after every save. */
  revision: number;
  /** Demo mode when read; toggling it changes the active scope. */
  demoMode: boolean;
  scope: DataScope;
  /** Findings to send (at most MAX_RECOMMENDATION_FINDINGS). */
  findings: FindingItem[];
  /** Simulations to send (at most MAX_RECOMMENDATION_SIMULATIONS). */
  simulations: SimulationItem[];
  /** Findings and simulations available before the limit. */
  totalFindings: number;
  totalSimulations: number;
  /** Equipment that contribute at least one finding. */
  equipmentWithFindings: number;
  /** Last saved result of the scope, or null. */
  saved: SavedRecommendations | null;
}

/** The fields of an EHDE Finding that the engine reads (`FindingInput`), with a request-unique id. */
function findingInputOf(finding: EhdeFinding, id: string, equipment: Equipment | undefined): RecommendationFindingInput {
  const type = finding.equipment?.type || equipment?.type || null;
  return {
    id,
    classification: finding.classification,
    evidence_level: finding.evidence_level,
    equipment: { ...finding.equipment, type: type ? type.slice(0, MAX_ID_LENGTH) : null },
    possible_causes: finding.possible_causes.slice(0, MAX_LIST_ITEMS).map((cause) => ({ ...cause })),
    suggested_actions: finding.suggested_actions.slice(0, MAX_LIST_ITEMS).map((action) => ({ ...action })),
    deviation: finding.deviation ? { ...finding.deviation } : null,
  };
}

/** One consistent read of the active scope (browser only). */
function readPageData(revision: number, demoMode: boolean): PageData {
  const scope = getActiveScope();
  const store = getScopedStore(scope);
  const equipmentById = new Map(store.equipment.load().map((item) => [item.id, item] as const));
  const usedIds = new Set<string>();

  const findings: FindingItem[] = [];
  let equipmentWithFindings = 0;
  const analyses = store.ehdeResults
    .loadAll()
    .sort((a, b) => a.equipmentName.localeCompare(b.equipmentName) || a.equipmentId.localeCompare(b.equipmentId));
  for (const analysis of analyses) {
    const equipment = equipmentById.get(analysis.equipmentId);
    let contributed = false;
    for (const finding of analysis.result.findings) {
      const id = `${analysis.equipmentId}::${finding.id}`;
      if (id.length > MAX_ID_LENGTH || usedIds.has(id)) continue;
      usedIds.add(id);
      contributed = true;
      findings.push({
        input: findingInputOf(finding, id, equipment),
        source: {
          id,
          equipmentId: analysis.equipmentId,
          equipmentName: equipment?.name ?? analysis.equipmentName,
          findingId: finding.id,
          classification: finding.classification,
          classificationLabel: finding.classification_label,
          timestamp: finding.representative_timestamp,
        },
      });
    }
    if (contributed) equipmentWithFindings += 1;
  }

  const simulations: SimulationItem[] = [];
  for (const simulation of store.simulations.load()) {
    const id = simulation.id;
    if (id.length > MAX_ID_LENGTH || usedIds.has(id)) continue;
    usedIds.add(id);
    const equipment = simulation.equipmentId ? equipmentById.get(simulation.equipmentId) : undefined;
    const type = equipment?.type;
    simulations.push({
      input: { ...simulation.result, id, ...(type ? { equipment_type: type.slice(0, MAX_ID_LENGTH) } : {}) },
      source: {
        id,
        name: simulation.name,
        ...(simulation.equipmentName ? { equipmentName: simulation.equipmentName } : {}),
        currency: simulation.currency,
      },
    });
  }

  return {
    revision,
    demoMode,
    scope,
    findings: findings.slice(0, MAX_RECOMMENDATION_FINDINGS),
    simulations: simulations.slice(0, MAX_RECOMMENDATION_SIMULATIONS),
    totalFindings: findings.length,
    totalSimulations: simulations.length,
    equipmentWithFindings,
    saved: RecommendationStorage.load(scope),
  };
}

/** True when the saved result was generated from exactly the current sources. */
function sameSources(saved: SavedRecommendations, data: PageData): boolean {
  const key = (ids: string[]) => [...ids].sort().join("\n");
  return (
    key(saved.findings.map((item) => item.id)) === key(data.findings.map((item) => item.source.id)) &&
    key(saved.simulations.map((item) => item.id)) === key(data.simulations.map((item) => item.source.id))
  );
}

// ============================================================================
// Errors
// ============================================================================

class InvalidBackendResponse extends Error {}

interface ErrorInfo {
  key: RecommendationKey;
  params?: RecommendationParams;
  detail?: string;
  backendHint: boolean;
}

function describeError(error: unknown): ErrorInfo {
  if (error instanceof APIError) {
    if (error.kind === "network") {
      return { key: "error.unreachable", params: { url: API_BASE }, detail: error.detail, backendHint: true };
    }
    if (error.kind === "timeout") return { key: "error.timeout", detail: error.detail, backendHint: true };
    if (error.status === 404) return { key: "error.notFound", detail: error.detail, backendHint: true };
    if (error.status === 400 || error.status === 413 || error.status === 422) {
      return { key: "error.rejected", params: { status: error.status }, detail: error.detail, backendHint: false };
    }
    return { key: "error.server", params: { status: error.status }, detail: error.detail, backendHint: false };
  }
  if (error instanceof InvalidBackendResponse) return { key: "error.invalidResponse", backendHint: false };
  return {
    key: "error.unexpected",
    detail: error instanceof Error ? error.message : undefined,
    backendHint: false,
  };
}

// ============================================================================
// Presentational pieces
// ============================================================================

function Badge({ color, dashed = false, children }: { color: string; dashed?: boolean; children: ReactNode }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium leading-5 break-words tabular-nums"
      style={{ color, background: `${color}1a`, border: `1px ${dashed ? "dotted" : "solid"} ${color}99` }}
    >
      {children}
    </span>
  );
}

function ProjectedBadge({ lang }: { lang: Language }) {
  return (
    <Badge color={PROVENANCE_STYLE.projected.color} dashed>
      <span className="font-semibold uppercase tracking-wide">{tRec("impact.projected", lang)}</span>
    </Badge>
  );
}

type NoticeType = "info" | "warning" | "error" | "success";

/**
 * V8: same tones as `components/ui/Alert` (border + light text at >= 4.5:1),
 * kept local because many notices here have a body without a title.
 */
const NOTICE_STYLES: Record<NoticeType, { icon: IconName; color: string; text: string }> = {
  info: { icon: "info", color: "#0ea5e9", text: "#7dd3fc" },
  warning: { icon: "warning", color: "#f59e0b", text: "#fcd34d" },
  error: { icon: "error", color: "#ef4444", text: "#fca5a5" },
  success: { icon: "check", color: "#22c55e", text: "#86efac" },
};

function Notice({ type, title, children }: { type: NoticeType; title?: string; children?: ReactNode }) {
  const style = NOTICE_STYLES[type];
  const hasBody = children !== undefined && children !== null;
  return (
    <div
      className="flex min-w-0 items-start gap-3 rounded-lg px-4 py-3 text-sm leading-relaxed"
      style={{
        background: `${style.color}12`,
        border: `1px solid ${style.color}2e`,
        borderLeft: `3px solid ${style.color}`,
      }}
    >
      <span className="mt-0.5 shrink-0" style={{ color: style.text }} aria-hidden="true">
        <Icon name={style.icon} size={18} />
      </span>
      <div className="min-w-0 flex-1 space-y-1 break-words">
        {title && (
          <p className="font-medium" style={{ color: style.text }}>
            {title}
          </p>
        )}
        {hasBody && <div style={{ color: title ? colors.textSecondary : "#d4d4d4" }}>{children}</div>}
      </div>
    </div>
  );
}

function IconTile({ name }: { name: IconName }) {
  return (
    <span
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
      style={{
        background: "linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(14, 165, 233, 0.1))",
        border: "1px solid rgba(52, 211, 153, 0.2)",
        color: colors.emeraldLight,
      }}
      aria-hidden="true"
    >
      <Icon name={name} size={20} />
    </span>
  );
}

function SectionCard({
  icon,
  title,
  subtitle,
  step,
  actions,
  children,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  /** V8: position in the sources → generate → results flow, already rendered. */
  step?: ReactNode;
  /** V8: badges or counters aligned with the heading. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <div className="mb-5 flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <IconTile name={icon} />
          <div className="min-w-0">
            {step && <div className="mb-1">{step}</div>}
            <h2 className="text-base font-semibold tracking-tight break-words sm:text-lg" style={{ color: colors.textPrimary }}>
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-sm break-words" style={{ color: MUTED }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </Card>
  );
}

function SubHeading({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <h4 className="flex items-center gap-2 text-sm font-semibold" style={{ color: colors.textPrimary }}>
      <span style={{ color: colors.emeraldLight }}>
        <Icon name={icon} size={16} />
      </span>
      {children}
    </h4>
  );
}

function BackendStartHint({ lang }: { lang: Language }) {
  return (
    <div
      className="space-y-2 rounded-lg p-4 text-sm"
      style={{ background: colors.surfaceLight, border: `1px solid ${colors.petrol}` }}
    >
      <p className="flex items-center gap-2 font-medium" style={{ color: colors.textPrimary }}>
        <span style={{ color: colors.petrolLight }}>
          <Icon name="plug" size={16} />
        </span>
        {t("readings.backendHint.title", lang)}
      </p>
      <p style={{ color: colors.textSecondary }}>{t("readings.backendHint.steps", lang)}</p>
      <pre
        className="overflow-x-auto rounded p-3 font-mono text-xs"
        style={{ background: colors.background, color: colors.emeraldLight }}
      >
        {BACKEND_START_COMMANDS.join("\n")}
      </pre>
      <p style={{ color: MUTED }}>{t("readings.backendHint.cors", lang)}</p>
    </div>
  );
}

function ErrorPanel({ error, lang }: { error: ErrorInfo; lang: Language }) {
  return (
    <div role="alert" className="space-y-3">
      <Notice type="error" title={tRec(error.key, lang, error.params)}>
        {error.detail ? tRec("error.detail", lang, { detail: error.detail }) : undefined}
      </Notice>
      {error.backendHint && <BackendStartHint lang={lang} />}
    </div>
  );
}

/** Label and value pair of the details grid. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="h-full min-w-0 rounded-lg px-3 py-2.5"
      style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
    >
      <p className="text-xs font-medium uppercase tracking-wide break-words" style={{ color: MUTED }}>
        {label}
      </p>
      <div className="mt-1 text-sm font-medium break-words tabular-nums" style={{ color: colors.textPrimary }}>
        {children}
      </div>
    </div>
  );
}

interface ImpactSpec {
  icon: IconName;
  label: RecommendationKey;
  level: RecommendationImpactLevel;
  /** Simulated figure, already formatted; null when not quantified. */
  figure: string | null;
}

/**
 * The three impacts. Figures appear only when a simulation quantifies the
 * recommendation, labelled PROYECTADO; otherwise "no cuantificado".
 */
function ImpactGrid({ recommendation, currency, simulationName, lang }: {
  recommendation: Recommendation;
  currency: string;
  simulationName: string | null;
  lang: Language;
}) {
  const quantified = recommendation.quantified_by_simulation_id !== null;
  const figureOf = (value: number | null, format: (v: number) => string): string | null =>
    quantified && value !== null ? format(value) : null;
  const impacts: ImpactSpec[] = [
    {
      icon: "bolt",
      label: "impact.energy",
      level: recommendation.energy_impact,
      figure: figureOf(recommendation.energy_savings_kwh, (v) => `${formatQuantity(v, lang)} kWh`),
    },
    {
      icon: "coin",
      label: "impact.economic",
      level: recommendation.economic_impact,
      figure: figureOf(recommendation.cost_savings_usd, (v) => formatMoney(v, currency, lang)),
    },
    {
      icon: "leaf",
      label: "impact.environmental",
      level: recommendation.environmental_impact,
      figure: figureOf(recommendation.co2_savings_kg, (v) => `${formatQuantity(v, lang)} kg CO₂`),
    },
  ];
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {impacts.map((impact) => (
          <div
            key={impact.label}
            className="h-full min-w-0 rounded-lg px-3 py-2.5"
            style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
          >
            <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium uppercase tracking-wide" style={{ color: MUTED }}>
              <span className="shrink-0" aria-hidden="true">
                <Icon name={impact.icon} size={14} />
              </span>
              <span className="min-w-0 break-words">{tRec(impact.label, lang)}</span>
            </p>
            <p className="mt-0.5 text-sm font-medium" style={{ color: colors.textPrimary }}>
              {tRec(IMPACT_KEY[impact.level], lang)}
            </p>
            {impact.figure !== null ? (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-base font-semibold break-all tabular-nums" style={{ color: PROVENANCE_STYLE.projected.color }}>
                  {impact.figure}
                </span>
                <ProjectedBadge lang={lang} />
              </div>
            ) : (
              <p className="mt-1 text-xs" style={{ color: MUTED }}>
                {tRec("impact.not_quantified", lang)}
              </p>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs" style={{ color: MUTED }}>
        {quantified
          ? tRec("impact.fromSimulation", lang, {
              name: simulationName ?? recommendation.quantified_by_simulation_id ?? "",
            })
          : tRec("impact.noFigures", lang)}
      </p>
    </div>
  );
}

interface SourceLookup {
  findings: Map<string, RecommendationFindingSource>;
  simulations: Map<string, RecommendationSimulationSource>;
}

function SourceLinks({ recommendation, lookup, lang, onOpen }: {
  recommendation: Recommendation;
  lookup: SourceLookup;
  lang: Language;
  onOpen: (path: string) => void;
}) {
  const linkStyle = {
    color: colors.petrolLight,
    background: `${colors.petrolLight}12`,
    border: `1px solid ${colors.petrolLight}55`,
  };
  return (
    <div className="flex flex-wrap gap-2">
      {recommendation.source_finding_ids.map((id) => {
        const source = lookup.findings.get(id);
        return (
          <button
            key={`f-${id}`}
            type="button"
            onClick={() => onOpen("/discovery")}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-opacity hover:opacity-80"
            style={linkStyle}
            title={source ? formatDateTime(source.timestamp, lang) : id}
          >
            <Icon name="discovery" size={14} />
            <span className="truncate">
              {source
                ? tRec("source.finding", lang, {
                    equipment: source.equipmentName,
                    classification: textOf(source.classificationLabel, lang),
                  })
                : tRec("source.unknown", lang, { id })}
            </span>
          </button>
        );
      })}
      {recommendation.source_simulation_ids.map((id) => {
        const source = lookup.simulations.get(id);
        return (
          <button
            key={`s-${id}`}
            type="button"
            onClick={() => onOpen("/simulation")}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-opacity hover:opacity-80"
            style={linkStyle}
            title={source?.equipmentName ?? id}
          >
            <Icon name="simulation" size={14} />
            <span className="truncate">
              {source ? tRec("source.simulation", lang, { name: source.name }) : tRec("source.unknown", lang, { id })}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RecommendationCard({ recommendation, lookup, lang, onOpen }: {
  recommendation: Recommendation;
  lookup: SourceLookup;
  lang: Language;
  onOpen: (path: string) => void;
}) {
  const priorityColor = PRIORITY_COLOR[recommendation.priority];
  const simulation =
    recommendation.quantified_by_simulation_id !== null
      ? lookup.simulations.get(recommendation.quantified_by_simulation_id)
      : undefined;
  const currency = simulation?.currency ?? SettingsStorage.getCurrency();
  const measures = recommendation.source_measure_types;
  return (
    <SpotlightCard
      className="min-w-0 rounded-xl p-4 sm:p-5"
      style={{
        background: colors.surface,
        border: `1px solid ${priorityColor}40`,
        boxShadow: `inset 3px 0 0 ${priorityColor}`,
      }}
    >
      <article className="min-w-0 space-y-4">
        <header className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge color={priorityColor}>
              <span className="font-semibold uppercase tracking-wide">{tRec(PRIORITY_KEY[recommendation.priority], lang)}</span>
            </Badge>
            <Badge color={colors.textSecondary}>
              {tRec("priority.score", lang, { score: recommendation.priority_score })}
            </Badge>
            <Badge color={colors.emeraldLight}>{tRec(DOMAIN_KEY[recommendation.domain], lang)}</Badge>
            <Badge color={colors.textSecondary}>{tRec(KIND_KEY[recommendation.kind], lang)}</Badge>
          </div>
          <h3 className="text-lg font-semibold leading-snug tracking-tight break-words" style={{ color: colors.textPrimary }}>
            {textOf(recommendation.title, lang)}
          </h3>
          <p className="text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
            {textOf(recommendation.description, lang)}
          </p>
        </header>

        {recommendation.requires_qualified_professional && (
          <div
            role="note"
            className="flex min-w-0 items-start gap-3 rounded-lg px-4 py-3 text-sm leading-relaxed"
            style={{ background: `${colors.warning}17`, border: `1px solid ${colors.warning}80`, borderLeft: `3px solid ${colors.warning}` }}
          >
            <span className="mt-0.5 shrink-0" style={{ color: "#fcd34d" }} aria-hidden="true">
              <Icon name="warning" size={20} />
            </span>
            <div className="min-w-0 space-y-1 break-words">
              <p className="font-semibold" style={{ color: "#fcd34d" }}>
                {tRec("qualified.title", lang)}
              </p>
              <p style={{ color: colors.textPrimary }}>
                {recommendation.safety_notice
                  ? textOf(recommendation.safety_notice, lang)
                  : tRec("qualified.body", lang)}
              </p>
            </div>
          </div>
        )}
        {!recommendation.requires_qualified_professional && recommendation.safety_notice && (
          <Notice type="warning">{textOf(recommendation.safety_notice, lang)}</Notice>
        )}

        <ImpactGrid
          recommendation={recommendation}
          currency={currency}
          simulationName={simulation?.name ?? null}
          lang={lang}
        />

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <Fact label={tRec("detail.investment", lang)}>
            {tRec(LEVEL_KEY[recommendation.investment], lang)}
            {recommendation.investment_usd !== null && recommendation.quantified_by_simulation_id !== null && (
              <span className="block text-xs font-normal" style={{ color: MUTED }}>
                {tRec("detail.investmentDeclared", lang, {
                  value: formatMoney(recommendation.investment_usd, currency, lang),
                })}
              </span>
            )}
          </Fact>
          <Fact label={tRec("detail.payback", lang)}>
            {recommendation.simple_payback_years !== null ? (
              <span className="flex flex-wrap items-center gap-1.5">
                {tRec("detail.paybackValue", lang, { value: formatQuantity(recommendation.simple_payback_years, lang) })}
                <ProjectedBadge lang={lang} />
              </span>
            ) : (
              tRec("detail.paybackNa", lang)
            )}
          </Fact>
          <Fact label={tRec("detail.complexity", lang)}>{tRec(LEVEL_KEY[recommendation.complexity], lang)}</Fact>
          <Fact label={tRec("detail.evidence", lang)}>
            {recommendation.evidence_level !== null
              ? tRec(EVIDENCE_KEY[recommendation.evidence_level], lang)
              : tRec("detail.evidenceNone", lang)}
          </Fact>
        </div>

        {measures.length > 0 && (
          <p className="text-xs" style={{ color: MUTED }}>
            {tRec("detail.measures", lang)}:{" "}
            {measures
              .map((type) => (SIMULATOR_MEASURES.has(type) ? t(`simulation.measure.${type}.name`, lang) : type))
              .join(", ")}
          </p>
        )}

        <div className="space-y-2">
          <SubHeading icon="info">{tRec("section.rationale", lang)}</SubHeading>
          <p className="text-sm" style={{ color: colors.textSecondary }}>
            {textOf(recommendation.rationale, lang)}
          </p>
        </div>

        {recommendation.confirming_information.length > 0 && (
          <div className="space-y-2">
            <SubHeading icon="search">{tRec("section.confirming", lang)}</SubHeading>
            <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
              {recommendation.confirming_information.map((item, index) => (
                <li key={index}>{textOf(item, lang)}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2">
          <SubHeading icon="external">{tRec("section.sources", lang)}</SubHeading>
          <SourceLinks recommendation={recommendation} lookup={lookup} lang={lang} onOpen={onOpen} />
        </div>

        <p className="text-xs italic" style={{ color: MUTED }}>
          {textOf(recommendation.notice, lang)}
        </p>
      </article>
    </SpotlightCard>
  );
}

// ============================================================================
// Page
// ============================================================================

type DomainFilter = "all" | RecommendationDomain;
type PriorityFilter = "all" | RecommendationLevel;

/** Result generated in this visit, kept even if the browser could not store it. */
interface LiveResult {
  scope: DataScope;
  record: SavedRecommendations;
  stored: boolean;
}

const DARK_FIELD_STYLE = { color: colors.textPrimary, colorScheme: "dark" } as const;

/** V8: "Step n" pill of the sources → generate → results flow. */
function StepPill({ step, lang }: { step: number; lang: Language }) {
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider tabular-nums"
      style={{ color: colors.emeraldLight, border: "1px solid rgba(52, 211, 153, 0.35)", background: "rgba(16, 185, 129, 0.08)" }}
    >
      {tV8("common.step", lang, { n: step })}
    </span>
  );
}

export default function RecommendationsPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const demoMode = useDemoMode();
  const [revision, setRevision] = useState(0);
  const data = useMemo(
    () => (isBrowser ? readPageData(revision, demoMode) : null),
    [isBrowser, revision, demoMode],
  );

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [live, setLive] = useState<LiveResult | null>(null);
  const [domainFilter, setDomainFilter] = useState<DomainFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");

  const liveForScope = data !== null && live !== null && live.scope === data.scope ? live : null;
  const shown: SavedRecommendations | null = liveForScope?.record ?? data?.saved ?? null;
  const hasSources = data !== null && (data.findings.length > 0 || data.simulations.length > 0);
  const outdated = data !== null && shown !== null && hasSources && !sameSources(shown, data);

  const lookup = useMemo<SourceLookup>(
    () => ({
      findings: new Map((shown?.findings ?? []).map((item) => [item.id, item] as const)),
      simulations: new Map((shown?.simulations ?? []).map((item) => [item.id, item] as const)),
    }),
    [shown],
  );

  const recommendations = useMemo(() => shown?.result.recommendations ?? [], [shown]);
  const presentDomains = useMemo(
    () => DOMAINS.filter((domain) => recommendations.some((item) => item.domain === domain)),
    [recommendations],
  );
  const filtered = recommendations.filter(
    (item) =>
      (domainFilter === "all" || item.domain === domainFilter) &&
      (priorityFilter === "all" || item.priority === priorityFilter),
  );

  const generate = async () => {
    if (data === null || !hasSources || running) return;
    const scope = data.scope;
    setRunning(true);
    setError(null);
    try {
      const response: unknown = await RecommendationAPI.generate({
        findings: data.findings.map((item) => item.input),
        simulations: data.simulations.map((item) => item.input),
      });
      if (!isRecommendationResponse(response)) throw new InvalidBackendResponse();
      const record: SavedRecommendations = {
        generatedAt: new Date().toISOString(),
        findings: data.findings.map((item) => item.source),
        simulations: data.simulations.map((item) => item.source),
        result: response,
      };
      const stored = RecommendationStorage.save(record, scope);
      setLive({ scope, record, stored });
      setDomainFilter("all");
      setPriorityFilter("all");
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setRunning(false);
    }
  };

  const domainOptions = [
    { value: "all", label: tRec("filter.all", lang) },
    ...presentDomains.map((domain) => ({ value: domain, label: tRec(DOMAIN_KEY[domain], lang) })),
  ];
  const priorityOptions = [
    { value: "all", label: tRec("filter.all", lang) },
    ...PRIORITIES.map((priority) => ({ value: priority, label: tRec(PRIORITY_KEY[priority], lang) })),
  ];

  return (
    <div className="min-w-0 space-y-6">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
            style={{
              color: colors.emeraldLight,
              background: "linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(14, 165, 233, 0.08))",
              border: "1px solid rgba(52, 211, 153, 0.25)",
            }}
            aria-hidden="true"
          >
            <Icon name="recommendations" size={26} />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight break-words sm:text-3xl" style={{ color: colors.textPrimary }}>
              {tRec("page.title", lang)}
            </h1>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
              {tRec("page.subtitle", lang)}
            </p>
          </div>
        </div>
        {data && (
          <Badge color={data.scope === "demo" ? colors.warning : colors.emeraldLight} dashed={data.scope === "demo"}>
            {tRec(data.scope === "demo" ? "scope.demo" : "scope.real", lang)}
          </Badge>
        )}
      </header>

      <Notice type="info">{tRec("page.noAutomation", lang)}</Notice>

      {data === null ? (
        <LoadingState label={t("status.loading", lang).replace(/[.…]+$/, "")} variant="card" />
      ) : !hasSources ? (
        <SectionCard icon="info" title={tRec("empty.title", lang)}>
          <div className="space-y-4">
            <p className="text-sm" style={{ color: colors.textSecondary }}>
              {tRec("empty.body", lang)}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button type="button" onClick={() => navigate("/discovery")}>
                <Icon name="discovery" size={18} />
                {tRec("empty.goDiscovery", lang)}
              </Button>
              <Button type="button" variant="secondary" onClick={() => navigate("/simulation")}>
                <Icon name="simulation" size={18} />
                {tRec("empty.goSimulation", lang)}
              </Button>
            </div>
          </div>
        </SectionCard>
      ) : (
        <SectionCard
          icon="sparkles"
          step={<StepPill step={1} lang={lang} />}
          title={tRec("sources.title", lang)}
          subtitle={tRec("generate.hint", lang)}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => navigate("/discovery")}
                className="flex min-w-0 items-center gap-3 rounded-lg px-4 py-3 text-left text-sm tabular-nums transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-emerald-400"
                style={{ background: colors.surfaceLight, color: colors.textPrimary, border: "1px solid rgba(255, 255, 255, 0.06)" }}
              >
                <span className="shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
                  <Icon name="discovery" size={20} />
                </span>
                <span className="min-w-0 break-words">
                  {tRec("sources.findings", lang, {
                    count: data.totalFindings,
                    equipment: data.equipmentWithFindings,
                  })}
                </span>
              </button>
              <button
                type="button"
                onClick={() => navigate("/simulation")}
                className="flex min-w-0 items-center gap-3 rounded-lg px-4 py-3 text-left text-sm tabular-nums transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-emerald-400"
                style={{ background: colors.surfaceLight, color: colors.textPrimary, border: "1px solid rgba(255, 255, 255, 0.06)" }}
              >
                <span className="shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
                  <Icon name="simulation" size={20} />
                </span>
                <span className="min-w-0 break-words">
                  {tRec("sources.simulations", lang, { count: data.totalSimulations })}
                </span>
              </button>
            </div>
            {data.totalFindings > 0 && (
              <p className="text-xs" style={{ color: MUTED }}>
                {tRec("sources.findingsHint", lang)}
              </p>
            )}
            {(data.totalFindings > data.findings.length || data.totalSimulations > data.simulations.length) && (
              <Notice type="warning">
                {tRec("sources.truncated", lang, { max: MAX_RECOMMENDATION_FINDINGS })}
              </Notice>
            )}
            <div
              className="flex min-w-0 flex-wrap items-center gap-3 border-t pt-4"
              style={{ borderColor: "rgba(255, 255, 255, 0.06)" }}
            >
              <StepPill step={2} lang={lang} />
              <Button type="button" onClick={generate} disabled={running} aria-busy={running}>
                <Icon name={running ? "refresh" : "recommendations"} size={18} className={running ? "animate-spin" : undefined} />
                {running
                  ? tRec("generate.running", lang)
                  : tRec(shown ? "generate.again" : "generate.button", lang)}
              </Button>
              {shown && (
                <span className="text-xs" style={{ color: MUTED }}>
                  {tRec("saved.generatedAt", lang, { date: formatDateTime(shown.generatedAt, lang) })}
                </span>
              )}
            </div>
            {running && (
              <LoadingState label={tRec("generate.running", lang).replace(/[.…]+$/, "")} variant="lines" />
            )}
            {error && <ErrorPanel error={error} lang={lang} />}
            {liveForScope && (
              <Notice type={liveForScope.stored ? "success" : "warning"}>
                {tRec(liveForScope.stored ? "saved.ok" : "saved.failed", lang)}
              </Notice>
            )}
            {outdated && <Notice type="warning">{tRec("saved.outdated", lang)}</Notice>}
          </div>
        </SectionCard>
      )}

      {data !== null && shown !== null && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="h-full">
              <SubHeading icon="filter">{tRec("result.priorityRule", lang)}</SubHeading>
              <p className="mt-2 text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
                {textOf(shown.result.priority_rule, lang)}
              </p>
            </Card>
            <Card className="h-full">
              <SubHeading icon="warning">{tRec("result.notice", lang)}</SubHeading>
              <p className="mt-2 text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
                {textOf(shown.result.notice, lang)}
              </p>
            </Card>
          </div>

          <SectionCard
            icon="recommendations"
            step={<StepPill step={3} lang={lang} />}
            title={tRec("result.title", lang)}
            subtitle={tRec("result.count", lang, { count: shown.result.count })}
            actions={PRIORITIES.map((priority) => {
              const count = recommendations.filter((item) => item.priority === priority).length;
              return count > 0 ? (
                <Badge key={priority} color={PRIORITY_COLOR[priority]}>
                  {tRec(PRIORITY_KEY[priority], lang)} · {count}
                </Badge>
              ) : null;
            })}
          >
            {recommendations.length === 0 ? (
              <p className="text-sm" style={{ color: MUTED }}>
                {tRec("result.none", lang)}
              </p>
            ) : (
              <div className="space-y-6">
                <div
                  className="grid grid-cols-1 items-end gap-3 rounded-lg p-4 sm:grid-cols-2"
                  style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
                >
                  <Select
                    label={tRec("filter.domain", lang)}
                    value={domainFilter}
                    onChange={(event) => setDomainFilter(event.target.value as DomainFilter)}
                    options={domainOptions}
                    style={DARK_FIELD_STYLE}
                  />
                  <Select
                    label={tRec("filter.priority", lang)}
                    value={priorityFilter}
                    onChange={(event) => setPriorityFilter(event.target.value as PriorityFilter)}
                    options={priorityOptions}
                    style={DARK_FIELD_STYLE}
                  />
                </div>

                {filtered.length === 0 ? (
                  <p className="text-sm" style={{ color: MUTED }}>
                    {tRec("result.filteredNone", lang)}
                  </p>
                ) : (
                  PRIORITIES.map((priority) => {
                    const group = filtered.filter((item) => item.priority === priority);
                    if (group.length === 0) return null;
                    return (
                      <section key={priority} className="space-y-3">
                        <h3
                          className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide tabular-nums"
                          style={{ color: PRIORITY_COLOR[priority] }}
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: PRIORITY_COLOR[priority] }}
                            aria-hidden="true"
                          />
                          {tRec(PRIORITY_KEY[priority], lang)} · {group.length}
                        </h3>
                        <AnimatedList as="ul" className="space-y-4">
                          {group.map((item) => (
                            <RecommendationCard
                              key={item.id}
                              recommendation={item}
                              lookup={lookup}
                              lang={lang}
                              onOpen={navigate}
                            />
                          ))}
                        </AnimatedList>
                      </section>
                    );
                  })
                )}
              </div>
            )}
          </SectionCard>

          {shown.result.assumptions.length > 0 && (
            <Card>
              <SubHeading icon="info">{tRec("result.assumptions", lang)}</SubHeading>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
                {shown.result.assumptions.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
