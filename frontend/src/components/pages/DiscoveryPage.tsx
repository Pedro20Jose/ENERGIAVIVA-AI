"use client";

/**
 * ENERGIAVIVA AI - Discovery page ("Centro IA" / EHDE), task 6.2.
 *
 * Backend contracts (Req 5.2, 9.4, 10.4, 10.5)
 * - Individual methods: POST /api/anomalies/detect, once per method (zscore,
 *   iqr, isolation_forest) on the Measured_Power series of one equipment.
 * - Hybrid analysis: POST /api/ehde/analyze with `EhdeAnalyzeRequest`
 *   (backend/app/models/schemas_ehde.py). The schema forbids unknown keys, so
 *   the adapter below sends only the documented snake_case fields and omits
 *   the missing ones. Timestamps go in LOCAL time with their offset, because
 *   the declared schedule is compared with the wall-clock hour
 *   (`toISOString()` would send UTC). `loadLevelPct` (%) becomes the fraction
 *   `load_level`.
 * - The response is checked with `isEhdeResult` before it is shown or saved.
 *   Every figure and text comes from the backend; texts arrive as {es, en} and
 *   are shown in the active language. Without a valid response there are no
 *   results: nothing is estimated or invented here.
 *
 * Wording (Req 10.4, 10.5)
 * - Findings are unusual patterns that require technical review, never
 *   confirmed faults. The count of agreeing methods is an evidence count, not
 *   a probability. Causes are possible, not demonstrated; the weights are
 *   hypotheses.
 *
 * Connection errors (V8, final checkpoint)
 * - When the backend cannot be reached (`APIError` of kind network/timeout or
 *   status 0) the page shows ONE warning notice with the start instructions
 *   and a retry of the last action; the method cards show a compact state.
 *   Other errors (400/413/422/500 with `detail`) stay per method or in the
 *   EHDE block, as before. Requests and results are unchanged.
 *
 * Storage (Req 14.1, 16.5)
 * - The last EHDE result of each equipment goes to `ehdeResults` of the
 *   scope that was analysed (real or demo), and its findings replace that
 *   equipment's findings in the same scope, for the Dashboard, the
 *   Recommendations and the Reports.
 *
 * Hydration
 * - Same pattern as ReadingsPage/SimulationPage: storage is read only in the
 *   browser (useSyncExternalStore + useMemo) and read again after each change
 *   through a revision counter; no effect sets state.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Select } from "@/components/Input";
import { AlgorithmComparison, AnomalyMarker, BaselineRange, chartLocale } from "@/components/charts";
import type { AlgorithmMethod, AlgorithmScorePoint, FindingMarker, PlotPoint } from "@/components/charts";
import { ElectricBorder } from "@/components/effects";
import { Alert, LoadingState, Table } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { DemoStorage, DemoTourStorage, getActiveScope, getScopedStore, isEhdeResult } from "@/lib/storage";
import type { DataScope } from "@/lib/storage";
import { API_BASE, APIError, AnomalyAPI, EhdeAPI } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { TranslationParams } from "@/lib/i18n";
import { tV8 } from "@/lib/i18n/v8";
import { colors } from "@/lib/effects";
import type {
  AnomalyDetectionResponse,
  AnomalyMethod,
  AnomalySeverity,
  DeclaredSchedule,
  EhdeContextEvent,
  EhdeDeclaredSchedule,
  EhdeEquipmentContext,
  EhdeFinding,
  EhdeReading,
  EhdeRequest,
  EhdeResult,
  EnergyReading,
  Equipment,
  Finding,
  Language,
  SavedEhdeAnalysis,
} from "@/lib/types";

// ============================================================================
// Limits (backend/app/config.py and schemas_ehde.py)
// ============================================================================

/** MAX_READINGS of the backend. */
const MAX_READINGS = 10_000;
/** Plausibility bounds of schemas_ehde.py. */
const MAX_POWER_W = 1e12;
const MAX_DURATION_H = 8784;
const MAX_CURRENT_A = 1e6;
const MAX_RESISTANCE_OHM = 1e9;
/** load_level is a fraction in [0, 2]: 0-200 %. */
const MAX_LOAD_LEVEL_PCT = 200;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const MAX_READING_NOTES = 500;
const MAX_SHORT_TEXT = 64;
const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 200;
/** Findings drawn in the algorithm chart at most (the cards list them all). */
const MAX_CHART_FINDINGS = 40;

/** Individual methods, in display order. */
const METHODS: readonly AnomalyMethod[] = ["zscore", "iqr", "isolation_forest"];

/** PowerShell commands that start the local backend from the project folder. */
const BACKEND_START_COMMANDS = [
  "cd backend",
  ".\\venv\\Scripts\\python.exe -m uvicorn app.main:app --reload",
];

const AMBER = colors.warning;

/**
 * V8: secondary text colour with AA contrast (>= 4.5:1) on the card surfaces.
 * The shared `textMuted` token (#737373) stays under 4.5:1, so this page uses MUTED.
 */
const MUTED = "#9aa4af";

// ============================================================================
// Formatting
// ============================================================================

/** Text in the active language from a backend {es, en} object, or a plain string as is. */
function tx(value: unknown, lang: Language): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const text = record[lang] ?? record.es;
    if (typeof text === "string") return text;
  }
  return "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatNumber(value: unknown, lang: Language, digits = 2): string {
  if (!isFiniteNumber(value)) return "—";
  return value.toLocaleString(chartLocale(lang), { maximumFractionDigits: digits });
}

function formatW(value: unknown, lang: Language): string {
  return isFiniteNumber(value) ? `${formatNumber(value, lang, 1)} W` : "—";
}

function formatSignedW(value: unknown, lang: Language): string {
  if (!isFiniteNumber(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatNumber(value, lang, 1)} W`;
}

function formatPct(value: unknown, lang: Language): string {
  if (!isFiniteNumber(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatNumber(value, lang, 1)} %`;
}

function formatDate(value: string, lang: Language): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  return new Date(ms).toLocaleString(chartLocale(lang), { dateStyle: "short", timeStyle: "short" });
}

/** Decimal hours as HH:MM (24 → 24:00). */
function formatHour(hours: number): string {
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function pad(value: number, width = 2): string {
  return String(Math.trunc(Math.abs(value))).padStart(width, "0");
}

/** Offset of a local date as ±HH:MM. */
function offsetOf(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  return `${sign}${pad(minutes / 60)}:${pad(minutes % 60)}`;
}

/**
 * ISO 8601 in the browser's local time with its offset, e.g.
 * 2026-05-01T08:00:00-05:00. The backend compares the declared schedule with
 * the wall-clock hour, so UTC (`toISOString()`) would shift it.
 */
function toLocalIsoWithOffset(date: Date): string {
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${offsetOf(date)}`
  );
}

// ============================================================================
// Adapter: EnergyReading / Equipment -> EhdeAnalyzeRequest
// ============================================================================

function inRange(value: unknown, min: number, max: number): value is number {
  return isFiniteNumber(value) && value >= min && value <= max;
}

function positiveUpTo(value: unknown, max: number): value is number {
  return isFiniteNumber(value) && value > 0 && value <= max;
}

function shortText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, max) : null;
}

/** One EhdeReading with only the fields that exist; camelCase -> snake_case, % -> fraction. */
function toEhdeReading(reading: EnergyReading, timestamp: string): EhdeReading {
  const out: EhdeReading = {
    timestamp,
    measured_power_w: reading.powerW,
    duration_h: reading.durationH,
  };
  if (inRange(reading.activePowerW, 0, MAX_POWER_W)) out.active_power_w = reading.activePowerW;
  if (positiveUpTo(reading.apparentPowerVA, MAX_POWER_W)) out.apparent_power_va = reading.apparentPowerVA;
  if (positiveUpTo(reading.peakPowerW, MAX_POWER_W)) out.peak_power_w = reading.peakPowerW;
  if (inRange(reading.currentA, 0, MAX_CURRENT_A)) out.current_a = reading.currentA;
  if (inRange(reading.resistanceOhm, 0, MAX_RESISTANCE_OHM)) out.resistance_ohm = reading.resistanceOhm;
  if (inRange(reading.usefulOutputW, 0, MAX_POWER_W)) out.useful_output_w = reading.usefulOutputW;
  const state = shortText(reading.operatingState, MAX_SHORT_TEXT);
  if (state) out.operating_state = state;
  if (inRange(reading.loadLevelPct, 0, MAX_LOAD_LEVEL_PCT)) out.load_level = reading.loadLevelPct / 100;
  const notes = shortText(reading.notes, MAX_READING_NOTES);
  if (notes) out.notes = notes;
  return out;
}

/** Valid readings of one equipment in time order, ready for both endpoints. */
interface PreparedSeries {
  /** Readings sent, in time order. */
  readings: EnergyReading[];
  /** Same order: the EHDE body. */
  ehdeReadings: EhdeReading[];
  /** Same order: Measured_Power, W (the /api/anomalies/detect series). */
  values: number[];
  /** Same order: local ISO timestamps with offset. */
  timestamps: string[];
  /** Readings left out because of an invalid date, power or duration. */
  excluded: number;
  /** Valid readings before the MAX_READINGS cut. */
  validTotal: number;
}

function prepareSeries(readings: readonly EnergyReading[]): PreparedSeries {
  const valid: Array<{ reading: EnergyReading; date: Date }> = [];
  for (const reading of readings) {
    const ms = Date.parse(reading.timestamp);
    if (Number.isNaN(ms)) continue;
    const date = new Date(ms);
    const year = date.getFullYear();
    if (year < MIN_YEAR || year > MAX_YEAR) continue;
    if (!inRange(reading.powerW, 0, MAX_POWER_W) || !positiveUpTo(reading.durationH, MAX_DURATION_H)) continue;
    valid.push({ reading, date });
  }
  // Chronological order (the backend requires it); ties keep the creation order.
  valid.sort(
    (a, b) =>
      a.date.getTime() - b.date.getTime() ||
      (Date.parse(a.reading.createdAt) || 0) - (Date.parse(b.reading.createdAt) || 0),
  );
  const kept = valid.length > MAX_READINGS ? valid.slice(valid.length - MAX_READINGS) : valid;
  const timestamps = kept.map((item) => toLocalIsoWithOffset(item.date));
  return {
    readings: kept.map((item) => item.reading),
    ehdeReadings: kept.map((item, index) => toEhdeReading(item.reading, timestamps[index])),
    values: kept.map((item) => item.reading.powerW),
    timestamps,
    excluded: readings.length - valid.length,
    validTotal: valid.length,
  };
}

/** Declared schedule in the backend form, or null when it is missing or invalid. */
function toEhdeSchedule(schedule: DeclaredSchedule | undefined): EhdeDeclaredSchedule | null {
  if (!schedule) return null;
  const start = schedule.startHour;
  // 0 as the end means midnight at the end of the day (24) in the backend form.
  const end = schedule.endHour === 0 ? 24 : schedule.endHour;
  if (!isFiniteNumber(start) || !isFiniteNumber(end) || start < 0 || start >= 24 || end <= 0 || end > 24) return null;
  if (start === end) return null;
  const out: EhdeDeclaredSchedule = { start_hour: start, end_hour: end };
  if (Array.isArray(schedule.days)) {
    const days = Array.from(new Set(schedule.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)));
    if (days.length > 0) out.days = days.sort((a, b) => a - b);
  }
  return out;
}

/** Maximum declared events per request, below `MAX_CONTEXT_EVENTS` (500) of schemas_ehde.py. */
const MAX_CONTEXT_EVENTS_SENT = 100;
/** Maximum event description length (`ContextEvent.description`). */
const MAX_EVENT_DESCRIPTION = 500;

/**
 * Declared events of the demo dataset for one equipment, as `context.events`
 * (`ContextEvent`: timestamp, type, description). The timestamp is converted
 * like the readings (local ISO with offset) so both follow the same offset
 * convention. Only the demo scope stores events; without them nothing is sent.
 */
function toContextEvents(scope: DataScope, equipmentId: string): EhdeContextEvent[] {
  if (scope !== "demo") return [];
  const out: EhdeContextEvent[] = [];
  for (const event of DemoStorage.getEvents(equipmentId)) {
    const ms = Date.parse(event.timestamp);
    if (Number.isNaN(ms)) continue;
    const item: EhdeContextEvent = { timestamp: toLocalIsoWithOffset(new Date(ms)), type: event.type };
    const description = shortText(event.description, MAX_EVENT_DESCRIPTION);
    if (description) item.description = description;
    out.push(item);
  }
  out.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return out.slice(0, MAX_CONTEXT_EVENTS_SENT);
}

/** Equipment in the backend form, or null when the nominal power is not valid (> 0 W). */
function toEquipmentContext(equipment: Equipment): EhdeEquipmentContext | null {
  if (!positiveUpTo(equipment.powerRating, MAX_POWER_W)) return null;
  const context: EhdeEquipmentContext = {
    type: shortText(equipment.type, MAX_SHORT_TEXT) ?? "other",
    nominal_power_w: equipment.powerRating,
  };
  if (equipment.id.length <= MAX_ID_LENGTH) context.equipment_id = equipment.id;
  const name = shortText(equipment.name, MAX_NAME_LENGTH);
  if (name) context.name = name;
  if (inRange(equipment.operationFactor, 0, 1)) context.operation_factor = equipment.operationFactor;
  const schedule = toEhdeSchedule(equipment.declaredSchedule);
  if (schedule) context.declared_schedule = schedule;
  return context;
}

/** Finding in the frontend storage model, with the texts of the active language. */
function toStoredFinding(finding: EhdeFinding, equipmentId: string, lang: Language): Finding {
  return {
    equipmentId,
    period: { start: finding.period.start, end: finding.period.end },
    magnitude: finding.magnitude?.name ?? "measured_power_w",
    observedValue: finding.observed_value_w,
    expectedBehavior: finding.expected_behavior?.center_w ?? null,
    deviationMagnitude: finding.deviation?.absolute_w ?? null,
    classification: finding.classification,
    evidenceLevel: finding.evidence_level,
    agreeingMethods: isFiniteNumber(finding.agreeing_methods) ? finding.agreeing_methods : 0,
    contributingAlgorithms: finding.contributing_algorithms.map((item) => String(item.method)),
    physicalEvidence: finding.physical_evidence,
    context: finding.context,
    dataQuality: finding.data_quality,
    possibleCauses: finding.possible_causes.map((cause) => tx(cause.text, lang)),
    demonstratedCauses: [],
    suggestedActions: finding.suggested_actions.map((action) => tx(action.text, lang)),
    limitations: finding.limitations.map((item) => tx(item.text, lang)),
  };
}

// ============================================================================
// Backend errors (Req 19.2)
// ============================================================================

interface ErrorInfo {
  key: string;
  params?: TranslationParams;
  detail?: string;
  backendHint: boolean;
  /**
   * The backend could not be reached (network, timeout or status 0). These
   * errors are shown once per page (OfflineAlert), not per method or for EHDE.
   */
  connection: boolean;
}

/** The response did not match the expected contract. */
class InvalidBackendResponse extends Error {}

function describeError(error: unknown): ErrorInfo {
  if (error instanceof APIError) {
    if (error.kind === "timeout") {
      return { key: "discovery.error.timeout", detail: error.detail, backendHint: true, connection: true };
    }
    if (error.kind === "network" || error.status === 0) {
      return {
        key: "discovery.error.unreachable",
        params: { url: API_BASE },
        detail: error.detail,
        backendHint: true,
        connection: true,
      };
    }
    if (error.status === 404) {
      return { key: "discovery.error.notFound", detail: error.detail, backendHint: true, connection: false };
    }
    if (error.status === 400 || error.status === 413 || error.status === 422) {
      return {
        key: "discovery.error.rejected",
        params: { status: error.status },
        detail: error.detail,
        backendHint: false,
        connection: false,
      };
    }
    return {
      key: "discovery.error.server",
      params: { status: error.status },
      detail: error.detail,
      backendHint: false,
      connection: false,
    };
  }
  if (error instanceof InvalidBackendResponse) {
    return { key: "discovery.error.invalidResponse", backendHint: false, connection: false };
  }
  return {
    key: "discovery.error.unexpected",
    detail: error instanceof Error ? error.message : undefined,
    backendHint: false,
    connection: false,
  };
}

function isAnomalyResponse(value: unknown): value is AnomalyDetectionResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { anomalies?: unknown }).anomalies)
  );
}

// ============================================================================
// Presentational pieces
// ============================================================================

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

/** Alert box with an SVG icon (no emoji). */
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

function Badge({ color, dashed = false, children }: { color: string; dashed?: boolean; children: ReactNode }) {
  return (
    <span
      className="inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-xs font-medium leading-5 break-words"
      style={{ color, background: `${color}1a`, border: `1px ${dashed ? "dashed" : "solid"} ${color}99` }}
    >
      {children}
    </span>
  );
}

/** V8: "Step n" pill of the configure → run → results flow. */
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

function SectionCard(props: {
  icon: IconName;
  title: string;
  subtitle?: string;
  badges?: ReactNode;
  /** V8: position in the configure → run → results flow. */
  step?: { n: number; lang: Language };
  children: ReactNode;
}) {
  const { icon, title, subtitle, badges, step, children } = props;
  return (
    <Card>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{
              background: "linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(14, 165, 233, 0.1))",
              border: "1px solid rgba(52, 211, 153, 0.2)",
              color: colors.emeraldLight,
            }}
            aria-hidden="true"
          >
            <Icon name={icon} size={20} />
          </span>
          <div className="min-w-0">
            {step && (
              <div className="mb-1">
                <StepPill step={step.n} lang={step.lang} />
              </div>
            )}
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
        {badges && <div className="flex flex-wrap gap-1.5">{badges}</div>}
      </div>
      {children}
    </Card>
  );
}

function SubHeading({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: colors.textPrimary }}>
      <span style={{ color: colors.emeraldLight }}>
        <Icon name={icon} size={16} />
      </span>
      {children}
    </h3>
  );
}

/** Label/value pair of a fact grid. */
function Fact({
  label,
  value,
  hint,
  emphasis = false,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  /** V8: primary figure (observed / expected / deviation) drawn larger. */
  emphasis?: boolean;
  /** V8: optional accent colour of the value. */
  tone?: string;
}) {
  return (
    <div
      className="flex h-full min-w-0 flex-col rounded-lg p-3"
      style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
    >
      <p className="text-xs font-medium uppercase tracking-wide break-words" style={{ color: MUTED }}>
        {label}
      </p>
      <p
        className={`mt-1 font-semibold break-words tabular-nums ${emphasis ? "text-xl" : "text-sm"}`}
        style={{ color: tone ?? colors.textPrimary }}
      >
        {value}
      </p>
      {hint && (
        <p className="mt-1 text-xs break-words tabular-nums" style={{ color: MUTED }}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** Bulleted list of plain texts; `empty` when there are none. */
function TextList({ items, empty }: { items: string[]; empty: string }) {
  const texts = items.filter((item) => item.trim() !== "");
  if (texts.length === 0) {
    return (
      <p className="text-sm" style={{ color: MUTED }}>
        {empty}
      </p>
    );
  }
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
      {texts.map((text, index) => (
        <li key={`${index}-${text.slice(0, 24)}`}>{text}</li>
      ))}
    </ul>
  );
}

/** Collapsible section of a finding card. */
function Collapsible({ icon, title, open = false, children }: { icon: IconName; title: string; open?: boolean; children: ReactNode }) {
  return (
    <details
      className="group min-w-0 rounded-lg"
      style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
      open={open}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 focus-visible:outline-2 focus-visible:outline-emerald-400">
        <SubHeading icon={icon}>{title}</SubHeading>
        <span className="shrink-0 transition-transform group-open:rotate-180" style={{ color: MUTED }} aria-hidden="true">
          <Icon name="chevron-down" size={16} />
        </span>
      </summary>
      <div className="min-w-0 space-y-2 px-3 pb-3 pt-1">{children}</div>
    </details>
  );
}

const TABLE_HEAD = "px-3 py-2 text-left text-xs font-medium uppercase tracking-wide whitespace-nowrap";
const TABLE_CELL = "px-3 py-2 text-sm align-top tabular-nums";
const THEAD_STYLE = { color: MUTED, background: "rgba(255, 255, 255, 0.03)" };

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

function ErrorPanel({ error, lang, title }: { error: ErrorInfo; lang: Language; title?: string }) {
  return (
    <div role="alert" className="space-y-3">
      <Notice type="error" title={title ? `${title}: ${t(error.key, lang, error.params)}` : t(error.key, lang, error.params)}>
        {error.detail ? t("readings.error.detail", lang, { detail: error.detail }) : undefined}
      </Notice>
      {error.backendHint && <BackendStartHint lang={lang} />}
    </div>
  );
}

/**
 * Single notice of the page when the backend cannot be reached: a short text,
 * the start instructions once (collapsible, open by default) and a retry of
 * the last action. The method cards and the EHDE block do not repeat it.
 */
function OfflineAlert({
  error,
  lang,
  actionLabel,
  onRetry,
  retrying,
  disabled,
}: {
  error: ErrorInfo;
  lang: Language;
  /** Name of the action the retry runs again. */
  actionLabel: string;
  onRetry: () => void;
  retrying: boolean;
  disabled: boolean;
}) {
  return (
    <Alert tone="warning" title={tV8("discovery.offline.title", lang)}>
      <div className="min-w-0 space-y-3">
        <p>{t(error.key, lang, error.params)}</p>
        <details
          className="group min-w-0 rounded-lg"
          style={{ background: colors.surfaceLight, border: `1px solid ${colors.petrol}` }}
          open
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 focus-visible:outline-2 focus-visible:outline-emerald-400">
            <span className="flex min-w-0 items-center gap-2 font-medium" style={{ color: colors.textPrimary }}>
              <span className="shrink-0" style={{ color: colors.petrolLight }} aria-hidden="true">
                <Icon name="plug" size={16} />
              </span>
              {t("readings.backendHint.title", lang)}
            </span>
            <span className="shrink-0 transition-transform group-open:rotate-180" style={{ color: MUTED }} aria-hidden="true">
              <Icon name="chevron-down" size={16} />
            </span>
          </summary>
          <div className="min-w-0 space-y-2 px-3 pb-3 pt-1">
            <p style={{ color: colors.textSecondary }}>{t("readings.backendHint.steps", lang)}</p>
            <pre
              className="max-w-full overflow-x-auto rounded p-3 font-mono text-xs"
              style={{ background: colors.background, color: colors.emeraldLight }}
            >
              {BACKEND_START_COMMANDS.join("\n")}
            </pre>
            <p style={{ color: MUTED }}>{t("readings.backendHint.cors", lang)}</p>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" onClick={onRetry} loading={retrying} disabled={disabled}>
            <Icon name="refresh" size={16} />
            {tV8("discovery.offline.retry", lang)}
          </Button>
          <span className="text-xs" style={{ color: MUTED }}>
            {tV8("discovery.offline.retryHint", lang, { action: actionLabel })}
          </span>
        </div>
      </div>
    </Alert>
  );
}

const SEVERITY_TONE: Record<AnomalySeverity, string> = {
  low: "#fde68a",
  medium: "#fbbf24",
  high: "#f97316",
};

function severityLabels(lang: Language): Record<AnomalySeverity, string> {
  return {
    low: t("discovery.severity.low", lang),
    medium: t("discovery.severity.medium", lang),
    high: t("discovery.severity.high", lang),
  };
}

function methodLabel(method: string, lang: Language): string {
  const key = `discovery.method.${method}`;
  const text = t(key, lang);
  return text === key ? method : text;
}

function familyLabel(family: string, lang: Language): string {
  const key = `discovery.family.${family}`;
  const text = t(key, lang);
  return text === key ? family : text;
}

function qualityLabel(level: string, lang: Language): string {
  const key = `discovery.quality.${level}`;
  const text = t(key, lang);
  return text === key ? level : text;
}

// ============================================================================
// Individual methods (POST /api/anomalies/detect)
// ============================================================================

interface MethodOutcome {
  method: AnomalyMethod;
  response: AnomalyDetectionResponse | null;
  error: ErrorInfo | null;
}

interface MethodsRun {
  scope: DataScope;
  equipmentId: string;
  timestamps: string[];
  values: number[];
  outcomes: MethodOutcome[];
}

function MethodsPanel({ run, lang }: { run: MethodsRun; lang: Language }) {
  const locale = chartLocale(lang);
  const series: PlotPoint[] = run.timestamps.map((x, index) => ({ x, y: run.values[index] ?? null }));
  const markers: FindingMarker[] = [];
  for (const outcome of run.outcomes) {
    for (const anomaly of outcome.response?.anomalies ?? []) {
      markers.push({
        index: anomaly.index,
        severity: anomaly.severity,
        description: `${methodLabel(outcome.method, lang)}: ${anomaly.description}`,
      });
    }
  }

  return (
    <SectionCard icon="search" title={t("discovery.methods.title", lang)}>
      <div className="space-y-4">
        <Notice type="info">{t("discovery.methods.notice", lang)}</Notice>
        <AnomalyMarker
          data={series}
          markers={markers}
          unit="W"
          seriesLabel={t("discovery.chart.series", lang)}
          markerLabel={t("discovery.chart.marker", lang)}
          severityLabels={severityLabels(lang)}
          title={t("discovery.methods.chartTitle", lang)}
          ariaLabel={t("discovery.methods.chartAria", lang)}
          emptyLabel={t("discovery.chart.empty", lang)}
          locale={locale}
        />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {run.outcomes.map((outcome) => (
            <div
              key={outcome.method}
              className="min-w-0 space-y-3 rounded-lg p-4"
              style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SubHeading icon="filter">{methodLabel(outcome.method, lang)}</SubHeading>
                {outcome.response && (
                  <Badge color={outcome.response.anomalies.length > 0 ? AMBER : colors.textSecondary}>
                    {t("discovery.methods.count", lang, { count: outcome.response.anomalies.length })}
                  </Badge>
                )}
              </div>
              {/* Connection failures: compact state; the page shows one OfflineAlert. */}
              {outcome.error?.connection && (
                <p className="flex items-center gap-2 text-sm" style={{ color: MUTED }}>
                  <span className="shrink-0" aria-hidden="true">
                    <Icon name="plug" size={16} />
                  </span>
                  {tV8("discovery.offline.method", lang)}
                </p>
              )}
              {outcome.error && !outcome.error.connection && <ErrorPanel error={outcome.error} lang={lang} />}
              {outcome.response?.warning && (
                <Notice type="warning">{t("discovery.methods.warning", lang, { warning: outcome.response.warning })}</Notice>
              )}
              {outcome.response && outcome.response.anomalies.length === 0 && (
                <p className="text-sm" style={{ color: MUTED }}>
                  {t("discovery.methods.none", lang)}
                </p>
              )}
              {outcome.response && outcome.response.anomalies.length > 0 && (
                <div className="max-h-72 min-w-0 overflow-y-auto">
                  <Table label={methodLabel(outcome.method, lang)} minWidth={360}>
                    <thead style={THEAD_STYLE}>
                      <tr>
                        <th className={TABLE_HEAD}>{t("discovery.col.index", lang)}</th>
                        <th className={TABLE_HEAD}>{t("discovery.col.value", lang)}</th>
                        <th className={TABLE_HEAD}>{t("discovery.col.score", lang)}</th>
                        <th className={TABLE_HEAD}>{t("discovery.col.severity", lang)}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outcome.response.anomalies.map((anomaly) => (
                        <tr key={`${outcome.method}-${anomaly.index}`} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                          <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                            <span className="font-mono">#{anomaly.index}</span>
                            <span className="block text-xs" style={{ color: MUTED }}>
                              {run.timestamps[anomaly.index] ? formatDate(run.timestamps[anomaly.index], lang) : "—"}
                            </span>
                          </td>
                          <td className={TABLE_CELL} style={{ color: colors.textPrimary }}>
                            {formatNumber(anomaly.value, lang, 1)}
                          </td>
                          <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                            {formatNumber(anomaly.score, lang, 3)}
                          </td>
                          <td className={TABLE_CELL}>
                            <Badge color={SEVERITY_TONE[anomaly.severity] ?? AMBER}>
                              {severityLabels(lang)[anomaly.severity] ?? anomaly.severity}
                            </Badge>
                            <span className="mt-1 block text-xs" style={{ color: MUTED }}>
                              {anomaly.description}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </SectionCard>
  );
}

// ============================================================================
// EHDE: global summary, charts, comparison, weights, limitations
// ============================================================================

function SummaryPanel({
  record,
  live,
  saved,
  scope,
  lang,
}: {
  record: SavedEhdeAnalysis;
  live: boolean;
  saved: boolean | null;
  scope: DataScope;
  lang: Language;
}) {
  const { result } = record;
  const insufficient = result.status === "insufficient_information";
  const quality = result.data_quality;
  const date = formatDate(record.analyzedAt, lang);
  return (
    <SectionCard
      icon="discovery"
      step={{ n: 3, lang }}
      title={t("discovery.ehde.title", lang)}
      subtitle={t(live ? "discovery.ehde.live" : "discovery.ehde.saved", lang, { date, count: record.readingsCount })}
      badges={
        <Badge color={insufficient ? colors.textSecondary : colors.emeraldLight} dashed={insufficient}>
          {t(`discovery.status.${result.status}`, lang)}
        </Badge>
      }
    >
      <div className="space-y-4">
        {saved === true && (
          <Notice type="success">
            {t("discovery.ehde.savedOk", lang, { scope: t(`discovery.scope.${scope}`, lang) })}
          </Notice>
        )}
        {saved === false && <Notice type="warning">{t("discovery.ehde.saveFailed", lang)}</Notice>}

        {insufficient && (
          <Notice type="warning" title={t("discovery.status.insufficient_information", lang)}>
            {t("discovery.status.insufficientExplain", lang, { reason: tx(quality.status_explanation, lang) })}
          </Notice>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Fact label={t("discovery.overall.classification", lang)} value={tx(result.overall.classification_label, lang)} />
          <Fact
            label={t("discovery.overall.evidence", lang)}
            value={result.overall.evidence_label ? tx(result.overall.evidence_label, lang) : result.overall.evidence_level}
          />
          <Fact
            label={t("discovery.findings.title", lang, { count: result.summary.n_findings })}
            value={t("discovery.overall.findings", lang, {
              count: result.summary.n_findings,
              readings: result.summary.n_readings_in_findings,
            })}
          />
          <Fact
            label={t("discovery.quality.title", lang, { level: qualityLabel(quality.level, lang) })}
            value={tx(quality.status_explanation, lang) || qualityLabel(quality.level, lang)}
          />
        </div>

        <p className="text-sm" style={{ color: colors.textPrimary }}>
          {tx(result.overall.summary, lang)}
        </p>
        {/* Equipment-level conditions (not per-reading findings); missing in results saved before task 12.1 revision. */}
        {(result.equipment_conditions ?? []).map((condition) => (
          <Notice key={condition.code} type="warning" title={tx(condition.label, lang)}>
            {tx(condition.summary, lang)}
          </Notice>
        ))}
        <p className="text-xs" style={{ color: MUTED }}>
          {t("discovery.overall.period", lang, {
            start: formatDate(result.period.start, lang),
            end: formatDate(result.period.end, lang),
            count: result.period.n_readings,
          })}
        </p>
        {result.summary.findings_truncated && (
          <Notice type="info">
            {t("discovery.overall.truncated", lang, {
              shown: result.summary.n_findings_returned,
              total: result.summary.n_findings,
            })}
          </Notice>
        )}

        <Notice type="warning" title={t("discovery.notice.review", lang)}>
          {tx(result.notice, lang)}
        </Notice>
        <Notice type="info" title={t("discovery.notice.count", lang)}>
          {tx(result.method_comparison.count_note, lang)}
        </Notice>
        {quality.ambiguity && <Notice type="warning">{tx(quality.ambiguity, lang)}</Notice>}
        <p className="text-xs" style={{ color: MUTED }}>
          {t("discovery.notice.deterministic", lang, {
            generatedBy: result.generated_by,
            method: result.method.toUpperCase(),
            version: result.version,
          })}
        </p>
      </div>
    </SectionCard>
  );
}

function EhdeCharts({ result, lang }: { result: EhdeResult; lang: Language }) {
  const locale = chartLocale(lang);
  const perReading = result.per_reading;
  const series: PlotPoint[] = perReading.timestamps.map((x, index) => ({
    x,
    y: isFiniteNumber(perReading.measured_power_w[index]) ? perReading.measured_power_w[index] : null,
  }));
  const base = result.statistics.baseline;
  const baseline = {
    center: isFiniteNumber(base.center) ? base.center : null,
    expectedLow: isFiniteNumber(base.expected_low) ? base.expected_low : null,
    expectedHigh: isFiniteNumber(base.expected_high) ? base.expected_high : null,
  };
  const markers: FindingMarker[] = result.findings.map((finding) => ({
    index: finding.representative_index,
    classification: finding.classification,
    description: tx(finding.classification_label, lang),
  }));

  // Normalised score of each method at each finding, plus the fused score.
  const methods: AlgorithmMethod[] = [];
  const seen = new Set<string>();
  const chartFindings = result.findings.slice(0, MAX_CHART_FINDINGS);
  for (const finding of chartFindings) {
    for (const algorithm of finding.contributing_algorithms) {
      const key = String(algorithm.method);
      if (seen.has(key)) continue;
      seen.add(key);
      methods.push({ key, label: tx(algorithm.label, lang) || methodLabel(key, lang) });
    }
  }
  const FUSED_KEY = "__ehde_fused__";
  methods.push({ key: FUSED_KEY, label: t("discovery.method.fused", lang), color: colors.emeraldLight });
  const points: AlgorithmScorePoint[] = chartFindings.map((finding, index) => {
    const scores: Record<string, number | null> = { [FUSED_KEY]: finding.fused_score };
    for (const algorithm of finding.contributing_algorithms) {
      scores[String(algorithm.method)] = algorithm.normalized_score;
    }
    return {
      x: `#${index + 1} · ${formatDate(finding.representative_timestamp, lang)}`,
      scores,
      disagreement: isFiniteNumber(finding.disagreement_index) && finding.disagreement_index > 0,
    };
  });

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
      {/* V8: each chart draws its own card (ChartFrame) with a fixed plot height. */}
      <div className="min-w-0">
        <BaselineRange
          data={series}
          baseline={baseline}
          unit="W"
          labels={{
            series: t("discovery.chart.series", lang),
            center: t("discovery.chart.baselineCenter", lang),
            band: t("discovery.chart.baselineBand", lang),
            outside: t("discovery.chart.baselineOutside", lang),
            unavailable: t("discovery.chart.baselineUnavailable", lang),
          }}
          title={t("discovery.chart.baselineTitle", lang)}
          ariaLabel={t("discovery.chart.baselineAria", lang)}
          emptyLabel={t("discovery.chart.empty", lang)}
          locale={locale}
        />
      </div>
      <div className="min-w-0">
        <AnomalyMarker
          data={series}
          markers={markers}
          unit="W"
          seriesLabel={t("discovery.chart.series", lang)}
          markerLabel={t("discovery.chart.marker", lang)}
          title={t("discovery.chart.findingsTitle", lang)}
          ariaLabel={t("discovery.chart.findingsAria", lang)}
          emptyLabel={t("discovery.chart.empty", lang)}
          locale={locale}
        />
      </div>
      <div className="min-w-0 2xl:col-span-2">
        <AlgorithmComparison
          data={points}
          methods={methods}
          disagreementLabel={t("discovery.chart.disagreement", lang)}
          scoreLabel={t("discovery.chart.score", lang)}
          title={t("discovery.chart.algorithmsTitle", lang)}
          subtitle={t("discovery.chart.algorithmsSubtitle", lang)}
          ariaLabel={t("discovery.chart.algorithmsAria", lang)}
          emptyLabel={t("discovery.findings.none", lang)}
          locale={locale}
        />
      </div>
    </div>
  );
}

function ComparisonPanel({ result, lang }: { result: EhdeResult; lang: Language }) {
  const comparison = result.method_comparison;
  return (
    <SectionCard icon="filter" title={t("discovery.comparison.title", lang)}>
      <div className="space-y-3">
        <Table label={t("discovery.comparison.title", lang)} minWidth={560}>
            <thead style={THEAD_STYLE}>
              <tr>
                <th className={TABLE_HEAD}>{t("discovery.col.method", lang)}</th>
                <th className={TABLE_HEAD}>{t("discovery.col.family", lang)}</th>
                <th className={TABLE_HEAD}>{t("discovery.methods.count", lang, { count: "n" })}</th>
                <th className={TABLE_HEAD}>{t("discovery.col.status", lang)}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(comparison.methods).map(([name, entry]) => (
                <tr key={name} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                  <td className={TABLE_CELL} style={{ color: colors.textPrimary }}>
                    {tx(entry.label, lang) || methodLabel(name, lang)}
                  </td>
                  <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                    {entry.family ? familyLabel(entry.family, lang) : "—"}
                  </td>
                  <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                    {entry.n_flagged}
                  </td>
                  <td className={TABLE_CELL}>
                    {entry.compared ? (
                      <Badge color={colors.emeraldLight}>{t("discovery.comparison.compared", lang)}</Badge>
                    ) : (
                      <Badge color={colors.textSecondary} dashed>
                        {t("discovery.comparison.notCompared", lang, {
                          reason: tx(entry.reason, lang) || entry.reason_code || "—",
                        })}
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
        </Table>
        {comparison.comparable ? (
          <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
            <li>{t("discovery.comparison.agreement", lang, { count: comparison.agreement_indices.length })}</li>
            <li>{t("discovery.comparison.disagreement", lang, { count: comparison.disagreement_indices.length })}</li>
          </ul>
        ) : (
          <Notice type="info">{t("discovery.comparison.notComparable", lang)}</Notice>
        )}
        <p className="text-xs" style={{ color: MUTED }}>
          {tx(comparison.definition, lang)}
        </p>
        <p className="text-xs" style={{ color: MUTED }}>
          {tx(comparison.count_note, lang)}
        </p>
      </div>
    </SectionCard>
  );
}

function WeightsPanel({ result, lang }: { result: EhdeResult; lang: Language }) {
  const weights = result.weights;
  return (
    <SectionCard
      icon="settings"
      title={t("discovery.weights.title", lang)}
      subtitle={t("discovery.weights.subtitle", lang)}
      badges={
        <Badge color={AMBER} dashed>
          {t("discovery.weights.hypothesis", lang)}
        </Badge>
      }
    >
      <div className="space-y-3">
        <Table label={t("discovery.weights.title", lang)} minWidth={480}>
            <thead style={THEAD_STYLE}>
              <tr>
                <th className={TABLE_HEAD}>{t("discovery.col.family", lang)}</th>
                <th className={TABLE_HEAD}>{t("discovery.col.weight", lang)}</th>
                <th className={TABLE_HEAD}>{t("discovery.col.default", lang)}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(weights.configured).map(([family, value]) => (
                <tr key={family} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                  <td className={TABLE_CELL} style={{ color: colors.textPrimary }}>
                    {familyLabel(family, lang)}
                    {weights.rationale && typeof weights.rationale[family] === "string" && (
                      <span className="mt-0.5 block text-xs" style={{ color: MUTED }}>
                        {weights.rationale[family]}
                      </span>
                    )}
                  </td>
                  <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                    {formatNumber(value, lang, 3)}
                  </td>
                  <td className={TABLE_CELL} style={{ color: MUTED }}>
                    {formatNumber(weights.default?.[family], lang, 3)}
                  </td>
                </tr>
              ))}
            </tbody>
        </Table>
        {lang !== "es" &&
          weights.rationale &&
          Object.values(weights.rationale).some((reason) => typeof reason === "string") && (
            <EngineTextNote lang={lang} />
          )}
        {weights.ignored_keys.length > 0 && (
          <Notice type="info">{t("discovery.weights.ignored", lang, { keys: weights.ignored_keys.join(", ") })}</Notice>
        )}
        <p className="text-xs" style={{ color: MUTED }}>
          {tx(weights.note, lang)}
        </p>
      </div>
    </SectionCard>
  );
}

function LimitationsPanel({ result, lang }: { result: EhdeResult; lang: Language }) {
  return (
    <SectionCard icon="info" title={t("discovery.limitations.title", lang)}>
      <TextList
        items={result.limitations.map((item) => tx(item.text, lang))}
        empty={t("discovery.limitations.none", lang)}
      />
    </SectionCard>
  );
}

// ============================================================================
// EHDE: one Finding (Req 10.1, 10.2, 10.4, 10.5)
// ============================================================================

function FamilyBars({ finding, lang }: { finding: EhdeFinding; lang: Language }) {
  const items = finding.contributions_by_family;
  if (items.length === 0) {
    return (
      <p className="text-sm" style={{ color: MUTED }}>
        {t("discovery.finding.familiesNone", lang)}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {items.map((item) => {
        const contribution = isFiniteNumber(item.contribution) ? Math.max(0, Math.min(1, item.contribution)) : 0;
        const weight = isFiniteNumber(item.effective_weight) ? item.effective_weight : item.weight;
        return (
          <div key={`${item.family}-${item.method ?? ""}`} className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span style={{ color: colors.textPrimary }}>
                {tx(item.label, lang) || familyLabel(item.family, lang)}
                {item.method && (
                  <span className="ml-1 text-xs" style={{ color: MUTED }}>
                    ({methodLabel(item.method, lang)})
                  </span>
                )}
              </span>
              <span className="font-mono text-xs" style={{ color: colors.textSecondary }}>
                {formatNumber(item.normalized_score, lang, 2)} × {formatNumber(weight, lang, 2)} ={" "}
                {formatNumber(item.contribution, lang, 3)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}>
              <div
                className="h-full rounded-full"
                style={{
                  width: `${(contribution * 100).toFixed(1)}%`,
                  background: item.flagged ? AMBER : colors.petrolLight,
                }}
              />
            </div>
          </div>
        );
      })}
      <p className="text-xs" style={{ color: MUTED }}>
        {t("discovery.finding.familiesHelp", lang)}
      </p>
    </div>
  );
}

function AlgorithmsTable({ finding, lang }: { finding: EhdeFinding; lang: Language }) {
  if (finding.contributing_algorithms.length === 0) {
    return (
      <p className="text-sm" style={{ color: MUTED }}>
        {t("discovery.finding.algorithmsNone", lang)}
      </p>
    );
  }
  return (
    <Table label={t("discovery.finding.algorithms", lang)} minWidth={640}>
        <thead style={THEAD_STYLE}>
          <tr>
            <th className={TABLE_HEAD}>{t("discovery.col.method", lang)}</th>
            <th className={TABLE_HEAD}>{t("discovery.col.family", lang)}</th>
            <th className={TABLE_HEAD}>{t("discovery.col.raw", lang)}</th>
            <th className={TABLE_HEAD}>{t("discovery.col.threshold", lang)}</th>
            <th className={TABLE_HEAD}>{t("discovery.col.normalized", lang)}</th>
            <th className={TABLE_HEAD}>{t("discovery.col.flagged", lang)}</th>
          </tr>
        </thead>
        <tbody>
          {finding.contributing_algorithms.map((algorithm, index) => (
            <tr key={`${algorithm.method}-${index}`} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
              <td className={TABLE_CELL} style={{ color: colors.textPrimary }}>
                {tx(algorithm.label, lang) || methodLabel(String(algorithm.method), lang)}
              </td>
              <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                {familyLabel(algorithm.family, lang)}
              </td>
              <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                {formatNumber(algorithm.raw_score, lang, 3)}
              </td>
              <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                {formatNumber(algorithm.threshold, lang, 3)}
              </td>
              <td className={TABLE_CELL} style={{ color: colors.textSecondary }}>
                {formatNumber(algorithm.normalized_score, lang, 2)}
              </td>
              <td className={TABLE_CELL}>
                {algorithm.flagged ? (
                  <Badge color={AMBER}>{t("discovery.finding.flaggedYes", lang)}</Badge>
                ) : (
                  <Badge color={colors.textSecondary} dashed>
                    {t("discovery.finding.flaggedNo", lang)}
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
    </Table>
  );
}

function PhysicsBlock({ finding, lang }: { finding: EhdeFinding; lang: Language }) {
  const physics = finding.physical_evidence;
  const load = physics.load_assessment;
  const magnitudes = Object.entries(physics.magnitudes ?? {});
  return (
    <div className="space-y-2 text-sm" style={{ color: colors.textSecondary }}>
      {load && (
        <p>
          {t("discovery.physics.load", lang, { status: load.status })}
          {load.message ? ` · ${load.message}` : ""}
        </p>
      )}
      {load && <p>{t("discovery.physics.loadRatio", lang, { value: formatNumber(load.load_ratio, lang, 3) })}</p>}
      {magnitudes.length > 0 && (
        <div>
          <p className="text-xs font-medium" style={{ color: MUTED }}>
            {t("discovery.physics.magnitudes", lang)}
          </p>
          <ul className="list-disc space-y-0.5 pl-5">
            {magnitudes.map(([name, entry]) => (
              <li key={name}>
                {name}: {formatNumber(entry.value, lang, 3)} {entry.unit}
                {entry.formula_str && (
                  <span className="ml-1 font-mono text-xs" style={{ color: MUTED }}>
                    ({entry.formula_str})
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(physics.not_computable ?? []).length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5" style={{ color: MUTED }}>
          {physics.not_computable.map((entry) => (
            <li key={entry.magnitude}>
              {t("discovery.physics.notComputable", lang, {
                magnitude: entry.magnitude,
                variables: [...entry.missing_variables, ...entry.invalid_variables].join(", ") || "—",
              })}
            </li>
          ))}
        </ul>
      )}
      {(physics.observations ?? []).length > 0 && (
        <div>
          <p className="text-xs font-medium" style={{ color: MUTED }}>
            {t("discovery.physics.observations", lang)}
          </p>
          <TextList items={physics.observations.map((item) => item.message)} empty="" />
        </div>
      )}
      {(physics.data_quality_flags ?? []).length > 0 && (
        <div>
          <p className="text-xs font-medium" style={{ color: MUTED }}>
            {t("discovery.physics.flags", lang)}
          </p>
          <TextList items={physics.data_quality_flags.map((item) => item.message)} empty="" />
        </div>
      )}
      {lang !== "es" &&
        (Boolean(load?.message) ||
          (physics.observations ?? []).length > 0 ||
          (physics.data_quality_flags ?? []).length > 0) && <EngineTextNote lang={lang} />}
      <p className="text-xs" style={{ color: MUTED }}>
        {t("discovery.physics.notFault", lang)}
      </p>
    </div>
  );
}

/** EN mode: marks texts the backend engine only writes in Spanish (physics messages, weight reasons). */
function EngineTextNote({ lang }: { lang: Language }) {
  return (
    <p className="text-xs italic" style={{ color: MUTED }}>
      {t("common.engineTextEs", lang)}
    </p>
  );
}

function ContextBlock({ finding, lang }: { finding: EhdeFinding; lang: Language }) {
  const context = finding.context;
  const lines: string[] = [];
  if (context.ambiguous) lines.push(t("discovery.context.ambiguous", lang));
  lines.push(t(context.regime?.changed ? "discovery.context.regimeChanged" : "discovery.context.regimeSame", lang));
  if (context.schedule && isFiniteNumber(context.schedule.off_hours_readings) && context.schedule.off_hours_readings > 0) {
    lines.push(t("discovery.context.offHours", lang, { count: context.schedule.off_hours_readings }));
  }
  const maintenance = context.maintenance;
  if (maintenance && (maintenance.declared_in_readings > 0 || maintenance.nearby_events.length > 0)) {
    lines.push(
      t("discovery.context.maintenance", lang, {
        count: maintenance.declared_in_readings,
        events: maintenance.nearby_events.length,
      }),
    );
  }
  if ((context.declared_events ?? []).length > 0) {
    lines.push(t("discovery.context.events", lang, { count: context.declared_events.length }));
  }
  if (isFiniteNumber(context.ambient_temperature_c)) {
    lines.push(t("discovery.context.ambient", lang, { value: formatNumber(context.ambient_temperature_c, lang, 1) }));
  }
  if (context.reading_notes) lines.push(t("discovery.context.notes", lang, { notes: context.reading_notes }));
  return <TextList items={lines} empty="—" />;
}

function QualityBlock({ finding, lang }: { finding: EhdeFinding; lang: Language }) {
  const quality = finding.data_quality;
  const lines = [
    t("discovery.fq.level", lang, { level: qualityLabel(quality.level, lang) }),
    t("discovery.fq.families", lang, {
      families: (quality.available_families ?? []).map((family) => familyLabel(family, lang)).join(", ") || "—",
    }),
    t("discovery.fq.issues", lang, { count: (quality.reading_issues ?? []).length }),
    t("discovery.fq.downgrades", lang, { count: (quality.evidence_downgrades ?? []).length }),
    t("discovery.fq.basis", lang, {
      basis: finding.expected_behavior ? tx(finding.expected_behavior.basis_label, lang) : quality.baseline_basis ?? "—",
    }),
  ];
  if ((quality.physics_flags ?? []).length > 0) {
    lines.push(t("discovery.fq.physicsFlags", lang, { flags: quality.physics_flags.join(", ") }));
  }
  if (quality.context_ambiguous) lines.push(t("discovery.context.ambiguous", lang));
  return <TextList items={lines} empty="—" />;
}

function FindingBody({ finding, index, lang }: { finding: EhdeFinding; index: number; lang: Language }) {
  const expected = finding.expected_behavior;
  const deviation = finding.deviation;
  const review = finding.requires_technical_review;
  return (
    <div className="min-w-0 space-y-5">
      {/* 1. Classification and evidence */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tabular-nums"
            style={{
              color: review ? "#fcd34d" : colors.emeraldLight,
              background: review ? "rgba(245, 158, 11, 0.12)" : "rgba(16, 185, 129, 0.12)",
              border: `1px solid ${review ? "rgba(245, 158, 11, 0.4)" : "rgba(52, 211, 153, 0.3)"}`,
            }}
            aria-hidden="true"
          >
            #{index + 1}
          </span>
          <div className="min-w-0">
            <h3
              className="text-lg font-semibold leading-snug tracking-tight break-words"
              style={{ color: review ? "#fcd34d" : colors.textPrimary }}
            >
              {tx(finding.classification_label, lang)}
            </h3>
            <p className="mt-0.5 font-mono text-xs break-all" style={{ color: MUTED }}>
              {finding.id}
            </p>
            <p className="mt-1 text-sm break-words tabular-nums" style={{ color: colors.textSecondary }}>
              {t("discovery.finding.period", lang, {
                start: formatDate(finding.period.start, lang),
                end: formatDate(finding.period.end, lang),
                count: finding.period.n_readings,
              })}
            </p>
            <p className="text-xs break-words tabular-nums" style={{ color: MUTED }}>
              {t("discovery.finding.representative", lang, {
                index: finding.representative_index,
                time: formatDate(finding.representative_timestamp, lang),
              })}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {finding.evidence_label && <Badge color="#7dd3fc">{tx(finding.evidence_label, lang)}</Badge>}
          {review && <Badge color="#fcd34d">{t("label.requiresReview", lang)}</Badge>}
        </div>
      </header>

      <Notice type={review ? "warning" : "info"}>{tx(finding.notice, lang)}</Notice>

      {/* 2. Observed / expected / deviation figures */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Fact
          emphasis
          label={t("discovery.finding.observed", lang)}
          value={formatW(finding.observed_value_w, lang)}
          hint={`${formatW(finding.observed_summary?.min_w, lang)} – ${formatW(finding.observed_summary?.max_w, lang)}`}
        />
        <Fact
          emphasis
          label={t("discovery.finding.expected", lang)}
          value={expected ? formatW(expected.center_w, lang) : t("discovery.finding.expectedNone", lang)}
          hint={
            expected
              ? `${t("discovery.finding.expectedRange", lang, {
                  low: formatW(expected.low_w, lang),
                  high: formatW(expected.high_w, lang),
                })} · ${tx(expected.basis_label, lang)}`
              : undefined
          }
        />
        <Fact
          emphasis
          tone={deviation?.outside_expected_range ? "#fcd34d" : undefined}
          label={t("discovery.finding.deviationAbs", lang)}
          value={deviation ? formatSignedW(deviation.absolute_w, lang) : "—"}
          hint={
            deviation
              ? `${t(`discovery.finding.${deviation.direction}`, lang)}${
                  deviation.outside_expected_range ? ` · ${t("discovery.finding.outside", lang)}` : ""
                }`
              : undefined
          }
        />
        <Fact
          emphasis
          label={t("discovery.finding.deviationRel", lang)}
          value={deviation ? formatPct(deviation.relative_pct, lang) : "—"}
        />
      </div>

      {/* Evidence counters: secondary row */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Fact label={t("discovery.finding.fusedScore", lang)} value={formatNumber(finding.fused_score, lang, 2)} />
        <Fact
          label={t("discovery.finding.agreeing", lang, {
            agreeing: finding.agreeing_methods,
            evaluated: finding.methods_evaluated,
          })}
          value={finding.methods_flagging.length > 0 ? finding.methods_flagging.map((m) => methodLabel(m, lang)).join(", ") : "—"}
          hint={t("discovery.notice.count", lang)}
        />
        <Fact label={t("discovery.finding.disagreement", lang)} value={formatNumber(finding.disagreement_index, lang, 2)} />
      </div>

      <div className="space-y-2">
        <SubHeading icon="sparkles">{t("discovery.finding.explanation", lang)}</SubHeading>
        <p className="text-sm" style={{ color: colors.textPrimary }}>
          {tx(finding.explanation?.summary, lang)}
        </p>
        <TextList items={(finding.explanation?.reasons ?? []).map((reason) => tx(reason.text, lang))} empty="" />
      </div>

      {/* 3. Collapsible sections: causes, actions, limitations, then the technical detail */}
      <div className="min-w-0 space-y-2">
      <Collapsible icon="recommendations" title={t("discovery.finding.causes", lang)} open>
        {finding.possible_causes.length === 0 ? (
          <p className="text-sm" style={{ color: MUTED }}>
            {t("discovery.finding.causesNone", lang)}
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {finding.possible_causes.map((cause) => (
              <li key={cause.code} style={{ color: colors.textSecondary }}>
                <span style={{ color: colors.textPrimary }}>{tx(cause.text, lang)}</span>
                <span className="block text-xs" style={{ color: MUTED }}>
                  {t("discovery.finding.confirmingData", lang, { text: tx(cause.confirming_data, lang) })}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="pt-2">
          <p className="text-xs font-medium" style={{ color: MUTED }}>
            {t("discovery.finding.demonstrated", lang)}
          </p>
          <TextList
            items={(finding.demonstrated_causes ?? []).map((cause) => tx(cause, lang))}
            empty={t("discovery.finding.demonstratedNone", lang)}
          />
        </div>
      </Collapsible>

      <Collapsible icon="check" title={t("discovery.finding.actions", lang)} open>
        {finding.suggested_actions.length === 0 ? (
          <p className="text-sm" style={{ color: MUTED }}>
            {t("discovery.finding.actionsNone", lang)}
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {finding.suggested_actions.map((action) => (
              <li key={action.code} className="space-y-1" style={{ color: colors.textSecondary }}>
                <span style={{ color: colors.textPrimary }}>{tx(action.text, lang)}</span>
                {action.requires_qualified_personnel && (
                  <Notice type="warning" title={t("discovery.finding.qualified", lang)}>
                    {action.safety_notice ? tx(action.safety_notice, lang) : undefined}
                  </Notice>
                )}
              </li>
            ))}
          </ul>
        )}
      </Collapsible>

      <Collapsible icon="info" title={t("discovery.finding.limitations", lang)}>
        <TextList
          items={finding.limitations.map((item) => tx(item.text, lang))}
          empty={t("discovery.finding.limitationsNone", lang)}
        />
      </Collapsible>

      <Collapsible icon="bolt" title={t("discovery.finding.families", lang)}>
        <FamilyBars finding={finding} lang={lang} />
      </Collapsible>
      <Collapsible icon="filter" title={t("discovery.finding.algorithms", lang)}>
        <AlgorithmsTable finding={finding} lang={lang} />
      </Collapsible>
      <Collapsible icon="equipment" title={t("discovery.finding.physics", lang)}>
        <PhysicsBlock finding={finding} lang={lang} />
      </Collapsible>
      <Collapsible icon="clock" title={t("discovery.finding.context", lang)}>
        <ContextBlock finding={finding} lang={lang} />
      </Collapsible>
      <Collapsible icon="readings" title={t("discovery.finding.quality", lang)}>
        <QualityBlock finding={finding} lang={lang} />
      </Collapsible>
      </div>
    </div>
  );
}

/** Findings that require review get the amber electric border (Req 10.5). */
function FindingCard({ finding, index, lang }: { finding: EhdeFinding; index: number; lang: Language }) {
  if (finding.requires_technical_review) {
    return (
      <ElectricBorder tone="amber" background={colors.surface}>
        <div className="p-4 sm:p-6">
          <FindingBody finding={finding} index={index} lang={lang} />
        </div>
      </ElectricBorder>
    );
  }
  return (
    <Card>
      <FindingBody finding={finding} index={index} lang={lang} />
    </Card>
  );
}

// ============================================================================
// Page data (browser only)
// ============================================================================

interface EquipmentEntry {
  equipment: Equipment;
  installationName: string;
  readings: EnergyReading[];
}

interface PageData {
  revision: number;
  scope: DataScope;
  entries: EquipmentEntry[];
  /** Last saved EHDE result per equipment id. */
  saved: Map<string, SavedEhdeAnalysis>;
}

function readPageData(revision: number): PageData {
  const scope = getActiveScope();
  const store = getScopedStore(scope);
  const snapshot = store.snapshot();
  const installationNames = new Map(snapshot.installations.map((item) => [item.id, item.name]));
  const readingsByEquipment = new Map<string, EnergyReading[]>();
  for (const reading of snapshot.readings) {
    const list = readingsByEquipment.get(reading.equipmentId) ?? [];
    list.push(reading);
    readingsByEquipment.set(reading.equipmentId, list);
  }
  const saved = new Map<string, SavedEhdeAnalysis>();
  for (const record of store.ehdeResults.loadAll()) saved.set(record.equipmentId, record);
  return {
    revision,
    scope,
    entries: snapshot.equipment.map((equipment) => ({
      equipment,
      installationName: installationNames.get(equipment.installationId) ?? "—",
      readings: readingsByEquipment.get(equipment.id) ?? [],
    })),
    saved,
  };
}

const subscribeToNothing = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

/** False on the server and during hydration, true afterwards. */
function useIsBrowser(): boolean {
  return useSyncExternalStore(subscribeToNothing, getBrowserSnapshot, getServerSnapshot);
}

interface EhdeRun {
  scope: DataScope;
  equipmentId: string;
  record: SavedEhdeAnalysis;
  /** Whether the result and its findings were stored. */
  saved: boolean;
}

interface EhdeFailure {
  scope: DataScope;
  equipmentId: string;
  error: ErrorInfo;
}

// ============================================================================
// Page
// ============================================================================

export default function DiscoveryPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => (isBrowser ? readPageData(revision) : null), [isBrowser, revision]);

  // Guided tour preselection (demo only): read once here, cleared in the effect below.
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    getActiveScope() === "demo" ? DemoTourStorage.getFocus()?.equipmentId ?? null : null,
  );
  useEffect(() => {
    if (getActiveScope() === "demo") DemoTourStorage.clearFocus();
  }, []);
  const [methodsRun, setMethodsRun] = useState<MethodsRun | null>(null);
  const [methodsLoading, setMethodsLoading] = useState(false);
  const [ehdeRun, setEhdeRun] = useState<EhdeRun | null>(null);
  const [ehdeFailure, setEhdeFailure] = useState<EhdeFailure | null>(null);
  const [ehdeLoading, setEhdeLoading] = useState(false);
  /** Last action launched, for the retry of the connection notice. */
  const [lastAction, setLastAction] = useState<"methods" | "ehde" | null>(null);

  const entries = data?.entries ?? [];
  const entry =
    entries.find((item) => item.equipment.id === selectedId) ??
    entries.find((item) => item.readings.length > 0) ??
    entries[0] ??
    null;
  const series = useMemo(() => (entry ? prepareSeries(entry.readings) : null), [entry]);
  const equipmentContext = entry ? toEquipmentContext(entry.equipment) : null;
  const scope = data?.scope ?? "real";
  const equipmentId = entry?.equipment.id ?? null;

  const visibleMethods =
    methodsRun && methodsRun.scope === scope && methodsRun.equipmentId === equipmentId ? methodsRun : null;
  const liveEhde = ehdeRun && ehdeRun.scope === scope && ehdeRun.equipmentId === equipmentId ? ehdeRun : null;
  const storedEhde = equipmentId && data ? data.saved.get(equipmentId) ?? null : null;
  const shownEhde = liveEhde?.record ?? storedEhde;
  const visibleFailure =
    ehdeFailure && ehdeFailure.scope === scope && ehdeFailure.equipmentId === equipmentId ? ehdeFailure.error : null;

  const busy = methodsLoading || ehdeLoading;
  const hasSeries = !!series && series.values.length > 0;

  // Connection failures of the visible runs: one notice for the page (presentation only).
  const methodsOffline = visibleMethods?.outcomes.find((outcome) => outcome.error?.connection)?.error ?? null;
  const ehdeOffline = visibleFailure?.connection ? visibleFailure : null;
  const retryAction: "methods" | "ehde" | null =
    lastAction === "ehde" && ehdeOffline
      ? "ehde"
      : lastAction === "methods" && methodsOffline
        ? "methods"
        : ehdeOffline
          ? "ehde"
          : methodsOffline
            ? "methods"
            : null;
  const offlineError = retryAction === "ehde" ? ehdeOffline : retryAction === "methods" ? methodsOffline : null;

  const runMethods = async () => {
    if (!entry || !series || series.values.length === 0) return;
    const runScope = scope;
    const runEquipment = entry.equipment.id;
    const values = series.values;
    const timestamps = series.timestamps;
    setLastAction("methods");
    setMethodsLoading(true);
    try {
      const settled = await Promise.allSettled(METHODS.map((method) => AnomalyAPI.detect({ readings: values, method })));
      const outcomes: MethodOutcome[] = settled.map((item, index) => {
        const method = METHODS[index];
        if (item.status === "fulfilled") {
          return isAnomalyResponse(item.value)
            ? { method, response: item.value, error: null }
            : { method, response: null, error: describeError(new InvalidBackendResponse()) };
        }
        return { method, response: null, error: describeError(item.reason) };
      });
      setMethodsRun({ scope: runScope, equipmentId: runEquipment, timestamps, values, outcomes });
    } finally {
      setMethodsLoading(false);
    }
  };

  const runEhde = async () => {
    if (!entry || !series || series.ehdeReadings.length === 0 || !equipmentContext) return;
    const runScope = scope;
    const equipment = entry.equipment;
    const request: EhdeRequest = { readings: series.ehdeReadings, equipment: equipmentContext };
    const events = toContextEvents(runScope, equipment.id);
    if (events.length > 0) request.context = { events };
    setLastAction("ehde");
    setEhdeLoading(true);
    setEhdeFailure(null);
    try {
      const response: unknown = await EhdeAPI.analyze(request);
      if (!isEhdeResult(response)) throw new InvalidBackendResponse();
      const record: SavedEhdeAnalysis = {
        equipmentId: equipment.id,
        equipmentName: equipment.name,
        installationId: equipment.installationId,
        analyzedAt: new Date().toISOString(),
        readingsCount: series.ehdeReadings.length,
        result: response,
      };
      const store = getScopedStore(runScope);
      const saved =
        store.ehdeResults.save(record) &&
        store.findings.replaceForEquipment(
          equipment.id,
          response.findings.map((finding) => toStoredFinding(finding, equipment.id, lang)),
        );
      setEhdeRun({ scope: runScope, equipmentId: equipment.id, record, saved });
      setRevision((value) => value + 1);
    } catch (error) {
      setEhdeFailure({ scope: runScope, equipmentId: equipment.id, error: describeError(error) });
    } finally {
      setEhdeLoading(false);
    }
  };

  /** Retry of the connection notice: runs the same action again. */
  const retryOffline = () => {
    if (retryAction === "ehde") void runEhde();
    else if (retryAction === "methods") void runMethods();
  };

  // ---- Render ----------------------------------------------------------------

  const header = (
    <header className="flex min-w-0 items-start gap-4">
      <span
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
        style={{
          color: colors.emeraldLight,
          background: "linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(14, 165, 233, 0.08))",
          border: "1px solid rgba(52, 211, 153, 0.25)",
        }}
        aria-hidden="true"
      >
        <Icon name="discovery" size={26} />
      </span>
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight break-words sm:text-3xl" style={{ color: colors.textPrimary }}>
          {t("discovery.title", lang)}
        </h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
          {t("discovery.subtitle", lang)}
        </p>
      </div>
    </header>
  );

  if (!data) {
    return (
      <div className="min-w-0 space-y-6">
        {header}
        <LoadingState label={t("status.loading", lang).replace(/[.…]+$/, "")} variant="card" />
      </div>
    );
  }

  const schedule = entry?.equipment.declaredSchedule;
  const firstTs = series && series.timestamps.length > 0 ? series.timestamps[0] : null;
  const lastTs = series && series.timestamps.length > 0 ? series.timestamps[series.timestamps.length - 1] : null;

  return (
    <div className="min-w-0 space-y-6">
      {header}
      {scope === "demo" && <Notice type="info">{t("discovery.demo.notice", lang)}</Notice>}

      <SectionCard icon="equipment" step={{ n: 1, lang }} title={t("discovery.section.equipment", lang)}>
        {entries.length === 0 ? (
          <div className="space-y-3">
            <Notice type="info">{t("discovery.equipment.none", lang)}</Notice>
            <Button variant="secondary" size="sm" onClick={() => navigate("/equipment")}>
              {t("discovery.equipment.goToEquipment", lang)}
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="min-w-0">
            <Select
              label={t("discovery.equipment.label", lang)}
              value={equipmentId ?? ""}
              onChange={(event) => setSelectedId(event.target.value)}
              disabled={busy}
              style={{ color: colors.textPrimary, colorScheme: "dark" }}
              options={entries.map((item) => ({
                value: item.equipment.id,
                label: t("discovery.equipment.option", lang, {
                  name: item.equipment.name,
                  installation: item.installationName,
                  count: item.readings.length,
                }),
              }))}
            />
            </div>
            {entry && (
              <div
                className="min-w-0 space-y-2 rounded-lg p-4 text-sm leading-relaxed tabular-nums"
                style={{ color: colors.textSecondary, background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
              >
                {series && hasSeries && firstTs && lastTs ? (
                  <p>
                    {t("discovery.equipment.summary", lang, {
                      count: series.values.length,
                      start: formatDate(firstTs, lang),
                      end: formatDate(lastTs, lang),
                    })}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <Notice type="info">{t("discovery.equipment.noReadings", lang)}</Notice>
                    <Button variant="secondary" size="sm" onClick={() => navigate("/readings")}>
                      {t("discovery.equipment.goToReadings", lang)}
                    </Button>
                  </div>
                )}
                <p>{t("discovery.equipment.nominal", lang, { value: formatW(entry.equipment.powerRating, lang) })}</p>
                <p>
                  {schedule
                    ? t("discovery.equipment.schedule", lang, {
                        start: formatHour(schedule.startHour),
                        end: formatHour(schedule.endHour === 0 ? 24 : schedule.endHour),
                      })
                    : t("discovery.equipment.scheduleNone", lang)}
                </p>
                {hasSeries && (
                  <p className="text-xs" style={{ color: MUTED }}>
                    {t("discovery.equipment.timezone", lang, { offset: firstTs ? firstTs.slice(-6) : "" })}
                  </p>
                )}
                {series && series.excluded > 0 && (
                  <Notice type="warning">{t("discovery.equipment.excluded", lang, { count: series.excluded })}</Notice>
                )}
                {series && series.validTotal > MAX_READINGS && (
                  <Notice type="info">
                    {t("discovery.equipment.truncated", lang, { total: series.validTotal, max: MAX_READINGS })}
                  </Notice>
                )}
                {!equipmentContext && <Notice type="warning">{t("discovery.equipment.nominalInvalid", lang)}</Notice>}
              </div>
            )}
          </div>
        )}
      </SectionCard>

      {entry && hasSeries && (
        <SectionCard
          icon="bolt"
          step={{ n: 2, lang }}
          title={t("discovery.section.run", lang)}
          subtitle={t("discovery.run.hint", lang)}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button variant="secondary" onClick={runMethods} loading={methodsLoading} disabled={busy}>
              <Icon name="search" size={18} />
              {t("discovery.run.methods", lang)}
            </Button>
            <Button onClick={runEhde} loading={ehdeLoading} disabled={busy || !equipmentContext}>
              <Icon name="discovery" size={18} />
              {t("discovery.run.ehde", lang)}
            </Button>
          </div>
          {(methodsLoading || ehdeLoading) && (
            <LoadingState
              className="mt-5"
              variant={ehdeLoading ? "card" : "lines"}
              label={t(methodsLoading ? "discovery.run.methodsRunning" : "discovery.run.ehdeRunning", lang).replace(/[.…]+$/, "")}
            />
          )}
        </SectionCard>
      )}

      {offlineError && retryAction && (
        <OfflineAlert
          error={offlineError}
          lang={lang}
          actionLabel={t(retryAction === "ehde" ? "discovery.run.ehde" : "discovery.run.methods", lang)}
          onRetry={retryOffline}
          retrying={retryAction === "ehde" ? ehdeLoading : methodsLoading}
          disabled={busy}
        />
      )}

      {visibleMethods && <MethodsPanel run={visibleMethods} lang={lang} />}

      {/* Errors that are not about the connection stay in the EHDE block, with their detail. */}
      {visibleFailure && !visibleFailure.connection && (
        <Card>
          <ErrorPanel error={visibleFailure} lang={lang} title={t("discovery.ehde.title", lang)} />
        </Card>
      )}

      {entry && hasSeries && !shownEhde && !visibleFailure && (
        <Notice type="info">{t("discovery.ehde.empty", lang)}</Notice>
      )}

      {shownEhde && (
        <div className="space-y-6">
          <SummaryPanel
            record={shownEhde}
            live={liveEhde !== null}
            saved={liveEhde ? liveEhde.saved : null}
            scope={scope}
            lang={lang}
          />
          <EhdeCharts result={shownEhde.result} lang={lang} />
          <ComparisonPanel result={shownEhde.result} lang={lang} />
          {/* Anchor used by the guided tour (components/demo/GuidedTour.tsx, step "understand"). */}
          <div id="ehde-findings" className="min-w-0 space-y-4 scroll-mt-24">
            <h2
              className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight break-words sm:text-xl"
              style={{ color: colors.textPrimary }}
            >
              <span className="shrink-0" style={{ color: AMBER }} aria-hidden="true">
                <Icon name="warning" size={20} />
              </span>
              {t("discovery.findings.title", lang, { count: shownEhde.result.findings.length })}
            </h2>
            {shownEhde.result.findings.length === 0 ? (
              <Notice type="info">{t("discovery.findings.none", lang)}</Notice>
            ) : (
              shownEhde.result.findings.map((finding, index) => (
                <FindingCard key={finding.id} finding={finding} index={index} lang={lang} />
              ))
            )}
          </div>
          <WeightsPanel result={shownEhde.result} lang={lang} />
          <LimitationsPanel result={shownEhde.result} lang={lang} />
        </div>
      )}
    </div>
  );
}
