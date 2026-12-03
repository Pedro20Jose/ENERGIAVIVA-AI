"use client";

/**
 * ENERGIAVIVA AI - Simulation page ("Simulador de escenarios"), task 6.3.
 *
 * Backend contract (Req 11.1-11.8; backend/app/models/schemas_simulation.py)
 * - "Medidas combinadas" calls POST /api/simulation/scenario with the base and
 *   up to nine measures, one per kind; "Alternativa directa" calls
 *   POST /api/simulation/compare with an explicit alternative state.
 * - Every figure in the results is read from the backend response, after a
 *   structural check (isScenarioResult); the page computes none of them.
 *   Without a valid response there are no results.
 * - The backend rejects replace_equipment together with improve_efficiency,
 *   repeated kinds and out-of-range values with HTTP 422; the page shows its
 *   message (APIError.detail). The form checks the same limits first,
 *   including the upper bounds that task 8.1 adds to the schema.
 *
 * Observed and projected data (Req 11.6, 14.4)
 * - The base comes from a registered equipment of the active scope (the
 *   duration-weighted mean of its measured readings or its nameplate power;
 *   hours from its declared schedule) or from manual entry. The observed panel
 *   stays in the base form; the results are all labelled SIMULADO / PROYECTADO.
 *
 * Money (Req 18.2)
 * - Amounts are in the configured currency. The tariff and the prices must be
 *   in that currency: the backend does not convert, and its `_usd` names are
 *   legacy.
 *
 * Storage (Req 14.1, 16.5)
 * - Saved scenarios go to the simulation store of the active scope (real or
 *   demo), which the Dashboard and the Reports read. Saved scenarios can be
 *   compared side by side.
 *
 * Hydration
 * - Same pattern as ReadingsPage: storage is read only in the browser
 *   (useSyncExternalStore + useMemo) and read again after each change through
 *   a revision counter; no effect sets state.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Input, Select } from "@/components/Input";
import { PROVENANCE_STYLE, ScenarioComparison, chartLocale } from "@/components/charts";
import { LoadingState, Table } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import {
  DemoTourStorage,
  SettingsStorage,
  getActiveScope,
  getScopedStore,
  isScenarioResult,
  resolveCarbonFactor,
  resolveTariff,
} from "@/lib/storage";
import type { DataScope, ResolvedValue } from "@/lib/storage";
import { API_BASE, APIError, SimulationAPI } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { TranslationParams } from "@/lib/i18n";
import { tV8 } from "@/lib/i18n/v8";
import { colors } from "@/lib/effects";
import type {
  EnergyReading,
  Equipment,
  Installation,
  Language,
  SavedSimulation,
  ScenarioCompareRequest,
  ScenarioRequest,
  ScenarioResult,
  ScenarioState,
  SimulationHoursSource,
  SimulationMeasure,
  SimulationMeasureType,
  SimulationMode,
  SimulationPowerSource,
  SimulationReferenceSource,
} from "@/lib/types";

// ============================================================================
// Limits (Req 19.1)
// ============================================================================

/**
 * Upper bounds that task 8.1 adds to schemas_simulation.py: power 1 GW,
 * current 100 kA, resistance 1 MΩ, period 3650 days (10 years), PV 1 GWp,
 * investment 1e12, prices 1e4 per kWh in the configured currency, daily
 * charges 1e9 and emission factor 10 kg CO₂/kWh. The
 * lower bounds, the (0, 24] hours and the (0, 1] fractions follow the schema.
 */
const MAX_POWER_W = 1_000_000_000;
const MAX_HOURS_PER_DAY = 24;
const MAX_PERIOD_DAYS = 3650;
const MAX_PRICE_PER_KWH = 10_000;
const MAX_INVESTMENT = 1_000_000_000_000;
const MAX_CURRENT_A = 100_000;
const MAX_RESISTANCE_OHM = 1_000_000;
const MAX_KWP = 1_000_000;
/** Peak reduction, kW: the power bound expressed in kW. */
const MAX_PEAK_REDUCTION_KW = MAX_POWER_W / 1000;
/** Daily charges (MAX_DAILY_CHARGE_USD): demand charge per kW per day and reactive penalty per day. */
const MAX_DAILY_CHARGE = 1_000_000_000;
const MAX_DEMAND_CHARGE = MAX_DAILY_CHARGE;
const MAX_DAILY_PENALTY = MAX_DAILY_CHARGE;
/** Emission factor, kg CO₂/kWh (MAX_EMISSION_FACTOR); also catches a factor typed in g CO₂/kWh. */
const MAX_EMISSION_FACTOR = 10;

/** Period offered when the page opens, days. Editable. */
const DEFAULT_PERIOD_DAYS = "365";

/** Longest name of a saved scenario, characters. */
const MAX_NAME_LENGTH = 80;

/** Saved scenarios shown side by side at most. */
const MAX_COMPARED = 4;

/**
 * PowerShell commands that start the local backend from the project folder.
 * uvicorn must run inside `backend/` so that the `app` package is importable.
 */
const BACKEND_START_COMMANDS = [
  "cd backend",
  ".\\venv\\Scripts\\python.exe -m uvicorn app.main:app --reload",
];

/** Keeps the text colour of Input/Select and asks for dark native popups. */
const DARK_FIELD_STYLE = { color: colors.textPrimary, colorScheme: "dark" } as const;

/**
 * V8: secondary text colour with AA contrast (>= 4.5:1) on the card surfaces.
 * The shared `textMuted` token (#737373) stays under 4.5:1, so this page uses MUTED.
 */
const MUTED = "#9aa4af";

/** V8: table header row style of the design system. */
const THEAD_STYLE = { color: MUTED, background: "rgba(255, 255, 255, 0.03)" };

// ============================================================================
// Measures (Req 11.1)
// ============================================================================

/** The nine measures of the backend, in the order of the form. */
const MEASURE_TYPES: readonly SimulationMeasureType[] = [
  "reduce_hours",
  "reduce_power",
  "replace_equipment",
  "improve_efficiency",
  "change_schedule",
  "change_tariff",
  "optimize_load",
  "power_factor_correction",
  "add_renewable",
];

/** Measures that the backend marks "not_computable" when some of their data is missing. */
const OPTIONAL_DATA_MEASURES: ReadonlySet<SimulationMeasureType> = new Set<SimulationMeasureType>([
  "change_schedule",
  "optimize_load",
  "power_factor_correction",
  "add_renewable",
]);

/** Numeric field of a measure (every key of `SimulationMeasure` except `type`). */
type MeasureFieldKey = Exclude<keyof SimulationMeasure, "type">;

/** The four values the backend needs to estimate the I²R losses of a power factor correction. */
const PF_LOSS_FIELDS: readonly MeasureFieldKey[] = [
  "current_power_factor",
  "target_power_factor",
  "current_a",
  "resistance_ohm",
];

interface MeasureFieldSpec {
  key: MeasureFieldKey;
  /** i18n key of the label; the label carries the unit and may use `{currency}`. */
  labelKey: string;
  required: boolean;
  /** "positive": > 0; "nonNegative": >= 0. */
  lower: "positive" | "nonNegative";
  max: number;
  /** Unit written after `max` in the error message; `{currency}` is replaced. */
  maxUnit: string;
  placeholder: string;
  /** Optional i18n key of a help line under the field (meaning and unit of the value). */
  hintKey?: string;
}

const INVESTMENT_FIELD: MeasureFieldSpec = {
  key: "investment_usd",
  labelKey: "simulation.field.investment",
  required: false,
  lower: "nonNegative",
  max: MAX_INVESTMENT,
  maxUnit: "{currency}",
  placeholder: "0",
};

/** Fields of each measure, with the ranges of schemas_simulation.py. */
const MEASURE_FIELDS: Record<SimulationMeasureType, readonly MeasureFieldSpec[]> = {
  reduce_hours: [
    { key: "value", labelKey: "simulation.field.hoursReduction", required: true, lower: "nonNegative", max: MAX_HOURS_PER_DAY, maxUnit: "h", placeholder: "2", hintKey: "simulation.field.hoursReductionHint" },
    INVESTMENT_FIELD,
  ],
  reduce_power: [
    { key: "value", labelKey: "simulation.field.powerReduction", required: true, lower: "nonNegative", max: MAX_POWER_W, maxUnit: "W", placeholder: "500", hintKey: "simulation.field.powerReductionHint" },
    INVESTMENT_FIELD,
  ],
  replace_equipment: [
    { key: "new_power_w", labelKey: "simulation.field.newPower", required: true, lower: "nonNegative", max: MAX_POWER_W, maxUnit: "W", placeholder: "3000", hintKey: "simulation.field.newPowerHint" },
    { key: "current_efficiency", labelKey: "simulation.field.currentEfficiency", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.85" },
    { key: "new_efficiency", labelKey: "simulation.field.newEfficiency", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.93" },
    INVESTMENT_FIELD,
  ],
  improve_efficiency: [
    { key: "current_efficiency", labelKey: "simulation.field.currentEfficiency", required: true, lower: "positive", max: 1, maxUnit: "", placeholder: "0.85" },
    { key: "new_efficiency", labelKey: "simulation.field.newEfficiency", required: true, lower: "positive", max: 1, maxUnit: "", placeholder: "0.92" },
    INVESTMENT_FIELD,
  ],
  change_schedule: [
    { key: "value", labelKey: "simulation.field.shiftedFraction", required: false, lower: "nonNegative", max: 1, maxUnit: "", placeholder: "0.3" },
    { key: "peak_price_usd_kwh", labelKey: "simulation.field.peakPrice", required: false, lower: "nonNegative", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.18" },
    { key: "offpeak_price_usd_kwh", labelKey: "simulation.field.offpeakPrice", required: false, lower: "nonNegative", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.09" },
    INVESTMENT_FIELD,
  ],
  change_tariff: [
    { key: "tariff_usd_kwh", labelKey: "simulation.field.newTariff", required: true, lower: "positive", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.10" },
    INVESTMENT_FIELD,
  ],
  optimize_load: [
    { key: "peak_reduction_kw", labelKey: "simulation.field.peakReduction", required: false, lower: "nonNegative", max: MAX_PEAK_REDUCTION_KW, maxUnit: "kW", placeholder: "5" },
    { key: "demand_charge_usd_per_kw_day", labelKey: "simulation.field.demandCharge", required: false, lower: "nonNegative", max: MAX_DEMAND_CHARGE, maxUnit: "{currency}/kW", placeholder: "0.4" },
    INVESTMENT_FIELD,
  ],
  power_factor_correction: [
    { key: "reactive_penalty_usd_per_day", labelKey: "simulation.field.reactivePenalty", required: false, lower: "nonNegative", max: MAX_DAILY_PENALTY, maxUnit: "{currency}", placeholder: "2" },
    { key: "current_power_factor", labelKey: "simulation.field.currentPowerFactor", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.78" },
    { key: "target_power_factor", labelKey: "simulation.field.targetPowerFactor", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.95" },
    { key: "current_a", labelKey: "simulation.field.current", required: false, lower: "nonNegative", max: MAX_CURRENT_A, maxUnit: "A", placeholder: "40" },
    { key: "resistance_ohm", labelKey: "simulation.field.resistance", required: false, lower: "nonNegative", max: MAX_RESISTANCE_OHM, maxUnit: "Ω", placeholder: "0.05" },
    INVESTMENT_FIELD,
  ],
  add_renewable: [
    { key: "kwp", labelKey: "simulation.field.kwp", required: false, lower: "nonNegative", max: MAX_KWP, maxUnit: "kWp", placeholder: "5", hintKey: "simulation.field.kwpHint" },
    { key: "peak_sun_hours", labelKey: "simulation.field.peakSunHours", required: false, lower: "nonNegative", max: MAX_HOURS_PER_DAY, maxUnit: "h", placeholder: "4.5" },
    { key: "performance_ratio", labelKey: "simulation.field.performanceRatio", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.8" },
    { key: "export_price_usd_kwh", labelKey: "simulation.field.exportPrice", required: false, lower: "nonNegative", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.05" },
    INVESTMENT_FIELD,
  ],
};

/** Keys of `ScenarioResult.parameters` with a label, in display order. */
const PARAMETER_KEYS = [
  "base_power_w",
  "base_daily_hours",
  "alternative_power_w",
  "alternative_daily_hours",
  "period_days",
  "tariff_usd_kwh",
  "effective_tariff_usd_kwh",
  "emission_factor",
  "measures",
] as const;

// ============================================================================
// Types
// ============================================================================

type PowerUnit = "W" | "kW";

interface MeasureDraft {
  enabled: boolean;
  /** Raw text of each field, as typed. */
  values: Partial<Record<MeasureFieldKey, string>>;
}

type MeasureDrafts = Record<SimulationMeasureType, MeasureDraft>;

/** Base scenario form. `null` means "automatic": derived from the selection on every render. */
interface BaseForm {
  /** null: the first equipment, or manual entry when there is none. "": manual entry. */
  equipmentId: string | null;
  /** null: measured mean, else nominal, else manual. */
  powerSource: SimulationPowerSource | null;
  power: string;
  powerUnit: PowerUnit;
  /** null: declared schedule when there is one, else manual. */
  hoursSource: SimulationHoursSource | null;
  hours: string;
  periodDays: string;
  /** null: the reference value (installation, settings or example). */
  tariff: string | null;
  /** null: the reference value (installation, settings or example). */
  carbonFactor: string | null;
}

interface AlternativeForm {
  power: string;
  powerUnit: PowerUnit;
  hours: string;
}

/** An i18n key and its placeholder values, translated at render time so it follows language changes. */
interface Message {
  key: string;
  params?: TranslationParams;
}

/** Errors by field: "base.<field>", "alt.<field>", "m.<type>.<field>" or "m.<type>" for a whole measure. */
type FieldErrors = Record<string, Message>;

interface ErrorInfo extends Message {
  /** Raw detail from APIError.detail or the browser. Not translated. */
  detail?: string;
  /** Show how to start the local backend. */
  backendHint: boolean;
}

interface FlashMessage extends Message {
  type: "success" | "error";
}

/** Measured power of one equipment: duration-weighted mean of its observed readings. */
interface ObservedPower {
  /** Σ(power × duration) / Σ duration, W. */
  meanW: number;
  /** Readings averaged, count. */
  count: number;
  /** Estimated or simulated readings left out, count. */
  excluded: number;
  /** Time of the first and last averaged reading, ms since epoch; NaN when unknown. */
  firstMs: number;
  lastMs: number;
  /** True when any averaged reading is synthetic (demo). */
  synthetic: boolean;
}

/** Operating hours derived from a declared schedule. */
interface ScheduleHours {
  /** Hours per operating day, h. */
  perOperatingDay: number;
  /** Operating days per week, count (1 to 7). */
  daysPerWeek: number;
  /** perOperatingDay × daysPerWeek / 7: average per calendar day of the period, h/day. */
  averagePerDay: number;
}

interface ReferencePair {
  tariff: ResolvedValue;
  carbonFactor: ResolvedValue;
}

/** What the page shows, read from the active scope. */
interface PageData {
  /** Revision that produced this read; it changes after every edit. */
  revision: number;
  scope: DataScope;
  installations: Installation[];
  /** Equipment whose installation exists. */
  equipment: Equipment[];
  /** Observed power per equipment id; null when it has no observed reading. */
  observed: Record<string, ObservedPower | null>;
  /** Configured currency, ISO 4217. */
  currency: string;
  /** Tariff and emission factor per installation id. */
  references: Record<string, ReferencePair>;
  /** Tariff and emission factor without an installation: settings or example. */
  defaultReferences: ReferencePair;
  /** Saved simulations of the scope. */
  simulations: SavedSimulation[];
}

/** The base after resolving every automatic choice of the form. */
interface BaseSelection {
  /** null: manual entry. */
  equipment: Equipment | null;
  installation: Installation | null;
  observed: ObservedPower | null;
  /** Nominal_Power, W; null when the equipment has no valid rating. */
  nominalW: number | null;
  schedule: ScheduleHours | null;
  powerSource: SimulationPowerSource;
  hoursSource: SimulationHoursSource;
  references: ReferencePair;
}

interface ValidBase {
  powerW: number;
  dailyHours: number;
  periodDays: number;
  tariff: number;
  carbonFactor: number;
  tariffSource: SimulationReferenceSource;
  carbonFactorSource: SimulationReferenceSource;
}

type PreparedRequest =
  | { mode: "measures"; body: ScenarioRequest }
  | { mode: "alternative"; body: ScenarioCompareRequest };

/** The last simulation: exactly what was sent, the backend answer and the origin of the inputs. */
interface RunRecord {
  scope: DataScope;
  mode: SimulationMode;
  request: ScenarioRequest | ScenarioCompareRequest;
  result: ScenarioResult;
  currency: string;
  equipment: { id: string; name: string; installationId: string; installationName: string | null } | null;
  powerSource: SimulationPowerSource;
  /** Readings averaged when powerSource is "measured_mean", count. */
  readingsCount?: number;
  syntheticReadings: boolean;
  hoursSource: SimulationHoursSource;
  schedule: ScheduleHours | null;
  tariffSource: SimulationReferenceSource;
  carbonFactorSource: SimulationReferenceSource;
  /** Id of the saved copy, or null while it is not saved. */
  savedId: string | null;
}

const INITIAL_BASE: BaseForm = {
  equipmentId: null,
  powerSource: null,
  power: "",
  powerUnit: "W",
  hoursSource: null,
  hours: "",
  periodDays: DEFAULT_PERIOD_DAYS,
  tariff: null,
  carbonFactor: null,
};

const INITIAL_ALTERNATIVE: AlternativeForm = { power: "", powerUnit: "W", hours: "" };

function createEmptyDrafts(): MeasureDrafts {
  return {
    reduce_hours: { enabled: false, values: {} },
    reduce_power: { enabled: false, values: {} },
    replace_equipment: { enabled: false, values: {} },
    improve_efficiency: { enabled: false, values: {} },
    change_schedule: { enabled: false, values: {} },
    change_tariff: { enabled: false, values: {} },
    optimize_load: { enabled: false, values: {} },
    power_factor_correction: { enabled: false, values: {} },
    add_renewable: { enabled: false, values: {} },
  };
}

// ============================================================================
// Browser detection without effects
// ============================================================================

const subscribeToNothing = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

/** False on the server and during hydration, true afterwards: storage can then be read without a hydration mismatch. */
function useIsBrowser(): boolean {
  return useSyncExternalStore(subscribeToNothing, getBrowserSnapshot, getServerSnapshot);
}

// ============================================================================
// Formatting
// ============================================================================

/** Number with a precision that suits its size, so small values do not round to zero. */
function formatQuantity(value: number, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 4 }
      : { maximumFractionDigits: abs >= 100 ? 1 : 3 };
  return new Intl.NumberFormat(chartLocale(lang), options).format(value);
}

/** Amount followed by its ISO code; amounts below 1 keep three significant digits. */
function formatMoney(value: number, currency: string, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 3 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `${new Intl.NumberFormat(chartLocale(lang), options).format(value)} ${currency}`;
}

/** Power in W below 1 kW, in kW from 1 kW up (display only; values are sent in W). */
function formatPower(powerW: number, lang: Language): string {
  return Math.abs(powerW) >= 1000
    ? `${formatQuantity(powerW / 1000, lang)} kW`
    : `${formatQuantity(powerW, lang)} W`;
}

function formatDateTime(iso: string, lang: Language): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Intl.DateTimeFormat(chartLocale(lang), { dateStyle: "short", timeStyle: "short" }).format(time);
}

function formatDay(ms: number, lang: Language): string {
  return Number.isFinite(ms) ? new Intl.DateTimeFormat(chartLocale(lang), { dateStyle: "short" }).format(ms) : "—";
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function measureName(type: string, lang: Language): string {
  return t(`simulation.measure.${type}.name`, lang);
}

function sourceLabel(source: SimulationReferenceSource, lang: Language): string {
  return source === "manual" ? t("simulation.source.manual", lang) : t(`readings.reference.${source}`, lang);
}

function paybackText(years: number | null, lang: Language): string {
  return years === null
    ? t("simulation.payback.na", lang)
    : t("simulation.result.paybackValue", lang, { value: formatQuantity(years, lang) });
}

/** A parameter value of unknown type, as text. */
function formatUnknown(value: unknown, lang: Language): string {
  if (typeof value === "number" && Number.isFinite(value)) return formatQuantity(value, lang);
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "—";
  } catch {
    return "—";
  }
}

// ============================================================================
// Parsing and validation (Req 19.1)
// ============================================================================

type ParsedNumber =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "infinite" }
  | { kind: "ok"; value: number };

/** Plain decimal number with "." or "," as separator and an optional exponent. */
const NUMBER_PATTERN = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;

/** Parses a typed number; rejects NaN, Infinity and anything that is not a plain number. */
function parseNumber(raw: string): ParsedNumber {
  const text = raw.trim();
  if (text === "") return { kind: "empty" };
  if (!NUMBER_PATTERN.test(text)) return { kind: "invalid" };
  const value = Number(text.replace(",", "."));
  if (Number.isNaN(value)) return { kind: "invalid" };
  if (!Number.isFinite(value)) return { kind: "infinite" };
  return { kind: "ok", value };
}

/** Normalises a power to W; the kW conversion is rounded to the µW (1.1 kW gives 1100 W). */
function toWatts(value: number, unit: PowerUnit): number {
  return unit === "kW" ? Math.round(value * 1_000_000_000) / 1_000_000 : value;
}

interface NumberRule {
  required: boolean;
  /** "positive": > 0; "nonNegative": >= 0. */
  lower: "positive" | "nonNegative";
  max?: number;
  /** `max` with its unit, for the error message. */
  maxLabel?: string;
  integer?: boolean;
}

interface NumberCheck {
  value?: number;
  error?: Message;
}

function checkNumber(raw: string, rule: NumberRule): NumberCheck {
  const parsed = parseNumber(raw);
  if (parsed.kind === "empty") return rule.required ? { error: { key: "validation.required" } } : {};
  if (parsed.kind === "invalid") return { error: { key: "validation.number" } };
  if (parsed.kind === "infinite") return { error: { key: "validation.finite" } };
  const { value } = parsed;
  if (rule.lower === "positive" ? value <= 0 : value < 0) {
    return { error: { key: rule.lower === "positive" ? "validation.positive" : "validation.nonNegative" } };
  }
  if (rule.integer === true && !Number.isInteger(value)) return { error: { key: "simulation.validation.integer" } };
  if (rule.max !== undefined && value > rule.max) {
    return { error: { key: "validation.max", params: { max: rule.maxLabel ?? String(rule.max) } } };
  }
  return { value };
}

function limitLabel(max: number, unit: string, lang: Language): string {
  return unit === "" ? formatQuantity(max, lang) : `${formatQuantity(max, lang)} ${unit}`;
}

/** Tariff or emission factor: the reference source while the value is untouched, "manual" once edited. */
function referenceSourceOf(text: string | null, resolved: ResolvedValue): SimulationReferenceSource {
  if (text === null) return resolved.source;
  const parsed = parseNumber(text);
  return parsed.kind === "ok" && parsed.value === resolved.value ? resolved.source : "manual";
}

function validateBase(
  form: BaseForm,
  selection: BaseSelection,
  currency: string,
  lang: Language,
): { value?: ValidBase; errors: FieldErrors } {
  const errors: FieldErrors = {};

  let powerW: number | undefined;
  if (selection.powerSource === "measured_mean") {
    if (selection.observed) powerW = selection.observed.meanW;
    else errors["base.power"] = { key: "simulation.validation.noReadings" };
  } else if (selection.powerSource === "nominal") {
    if (selection.nominalW !== null) powerW = selection.nominalW;
    else errors["base.power"] = { key: "simulation.validation.noNominal" };
  } else {
    const max = form.powerUnit === "kW" ? MAX_POWER_W / 1000 : MAX_POWER_W;
    const check = checkNumber(form.power, {
      required: true,
      lower: "positive",
      max,
      maxLabel: limitLabel(max, form.powerUnit, lang),
    });
    if (check.error) {
      errors["base.power"] = check.error;
    } else if (check.value !== undefined) {
      const watts = toWatts(check.value, form.powerUnit);
      if (watts <= 0) errors["base.power"] = { key: "validation.positive" };
      else powerW = watts;
    }
  }
  if (powerW !== undefined && powerW > MAX_POWER_W) {
    errors["base.power"] = { key: "validation.max", params: { max: limitLabel(MAX_POWER_W, "W", lang) } };
    powerW = undefined;
  }

  let dailyHours: number | undefined;
  if (selection.hoursSource === "schedule" && selection.schedule) {
    dailyHours = selection.schedule.averagePerDay;
  } else {
    const check = checkNumber(form.hours, {
      required: true,
      lower: "positive",
      max: MAX_HOURS_PER_DAY,
      maxLabel: limitLabel(MAX_HOURS_PER_DAY, "h", lang),
    });
    if (check.error) errors["base.hours"] = check.error;
    else dailyHours = check.value;
  }

  const period = checkNumber(form.periodDays, {
    required: true,
    lower: "positive",
    integer: true,
    max: MAX_PERIOD_DAYS,
    maxLabel: t("simulation.unit.days", lang, { value: formatQuantity(MAX_PERIOD_DAYS, lang) }),
  });
  if (period.error) errors["base.periodDays"] = period.error;

  const tariff = checkNumber(form.tariff ?? String(selection.references.tariff.value), {
    required: true,
    lower: "positive",
    max: MAX_PRICE_PER_KWH,
    maxLabel: limitLabel(MAX_PRICE_PER_KWH, `${currency}/kWh`, lang),
  });
  if (tariff.error) errors["base.tariff"] = tariff.error;

  const carbon = checkNumber(form.carbonFactor ?? String(selection.references.carbonFactor.value), {
    required: true,
    lower: "nonNegative",
    max: MAX_EMISSION_FACTOR,
    maxLabel: limitLabel(MAX_EMISSION_FACTOR, "kg CO₂/kWh", lang),
  });
  if (carbon.error) errors["base.carbonFactor"] = carbon.error;

  if (
    Object.keys(errors).length > 0 ||
    powerW === undefined ||
    dailyHours === undefined ||
    period.value === undefined ||
    tariff.value === undefined ||
    carbon.value === undefined
  ) {
    return { errors };
  }
  return {
    errors,
    value: {
      powerW,
      dailyHours,
      periodDays: period.value,
      tariff: tariff.value,
      carbonFactor: carbon.value,
      tariffSource: referenceSourceOf(form.tariff, selection.references.tariff),
      carbonFactorSource: referenceSourceOf(form.carbonFactor, selection.references.carbonFactor),
    },
  };
}

function validateAlternative(form: AlternativeForm, lang: Language): { value?: ScenarioState; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const max = form.powerUnit === "kW" ? MAX_POWER_W / 1000 : MAX_POWER_W;
  const power = checkNumber(form.power, {
    required: true,
    lower: "positive",
    max,
    maxLabel: limitLabel(max, form.powerUnit, lang),
  });
  let powerW: number | undefined;
  if (power.error) {
    errors["alt.power"] = power.error;
  } else if (power.value !== undefined) {
    const watts = toWatts(power.value, form.powerUnit);
    if (watts <= 0) errors["alt.power"] = { key: "validation.positive" };
    else powerW = watts;
  }
  const hours = checkNumber(form.hours, {
    required: true,
    lower: "positive",
    max: MAX_HOURS_PER_DAY,
    maxLabel: limitLabel(MAX_HOURS_PER_DAY, "h", lang),
  });
  if (hours.error) errors["alt.hours"] = hours.error;
  if (Object.keys(errors).length > 0 || powerW === undefined || hours.value === undefined) return { errors };
  return { errors, value: { power_w: powerW, daily_hours: hours.value } };
}

/**
 * Checks the enabled measures and builds them. Besides the ranges of the
 * schema it applies the cross-field rules that the backend enforces (no
 * replacement above the base power, efficiencies that do not get worse, the
 * off-peak price not above the peak price) and asks for the four I²R values
 * together, which the backend would otherwise ignore silently.
 */
function validateMeasures(
  drafts: MeasureDrafts,
  base: { powerW?: number; dailyHours?: number },
  currency: string,
  lang: Language,
): { measures: SimulationMeasure[]; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const measures: SimulationMeasure[] = [];
  const parsed: Partial<Record<SimulationMeasureType, Partial<Record<MeasureFieldKey, number>>>> = {};

  for (const type of MEASURE_TYPES) {
    const draft = drafts[type];
    if (!draft.enabled) continue;
    const values: Partial<Record<MeasureFieldKey, number>> = {};
    for (const spec of MEASURE_FIELDS[type]) {
      const check = checkNumber(draft.values[spec.key] ?? "", {
        required: spec.required,
        lower: spec.lower,
        max: spec.max,
        maxLabel: limitLabel(spec.max, spec.maxUnit.replace("{currency}", currency), lang),
      });
      if (check.error) errors[`m.${type}.${spec.key}`] = check.error;
      else if (check.value !== undefined) values[spec.key] = check.value;
    }
    parsed[type] = values;
    measures.push({ type, ...values });
  }

  const valueOf = (type: SimulationMeasureType, key: MeasureFieldKey): number | undefined => parsed[type]?.[key];
  const typed = (type: SimulationMeasureType, key: MeasureFieldKey): boolean =>
    (drafts[type].values[key] ?? "").trim() !== "";
  const setError = (errorKey: string, message: Message) => {
    if (errors[errorKey] === undefined) errors[errorKey] = message;
  };
  const efficiencyPair = (type: "replace_equipment" | "improve_efficiency") => {
    const current = valueOf(type, "current_efficiency");
    const next = valueOf(type, "new_efficiency");
    if (current !== undefined && next !== undefined && next < current) {
      setError(`m.${type}.new_efficiency`, { key: "simulation.validation.efficiencyLower" });
    }
  };

  if (drafts.replace_equipment.enabled) {
    const newPower = valueOf("replace_equipment", "new_power_w");
    if (newPower !== undefined && base.powerW !== undefined && newPower > base.powerW) {
      setError("m.replace_equipment.new_power_w", {
        key: "simulation.validation.newPowerAboveBase",
        params: { value: formatPower(base.powerW, lang) },
      });
    }
    if (typed("replace_equipment", "current_efficiency") !== typed("replace_equipment", "new_efficiency")) {
      setError("m.replace_equipment", { key: "simulation.validation.efficiencyPair" });
    }
    efficiencyPair("replace_equipment");
  }

  if (drafts.improve_efficiency.enabled) efficiencyPair("improve_efficiency");

  if (drafts.reduce_hours.enabled) {
    const reduction = valueOf("reduce_hours", "value");
    if (reduction !== undefined && base.dailyHours !== undefined && reduction > base.dailyHours) {
      setError("m.reduce_hours.value", {
        key: "simulation.validation.reductionAboveHours",
        params: { value: formatQuantity(base.dailyHours, lang) },
      });
    }
  }

  if (drafts.reduce_power.enabled) {
    // reduce_power applies after replace_equipment, on the power that is left.
    const replacement = drafts.replace_equipment.enabled ? valueOf("replace_equipment", "new_power_w") : undefined;
    const powerInEffect = replacement ?? base.powerW;
    const reduction = valueOf("reduce_power", "value");
    if (reduction !== undefined && powerInEffect !== undefined && reduction > powerInEffect) {
      setError("m.reduce_power.value", {
        key: "simulation.validation.reductionAbovePower",
        params: { value: formatPower(powerInEffect, lang) },
      });
    }
  }

  if (drafts.change_schedule.enabled) {
    const peak = valueOf("change_schedule", "peak_price_usd_kwh");
    const offpeak = valueOf("change_schedule", "offpeak_price_usd_kwh");
    if (peak !== undefined && offpeak !== undefined && offpeak > peak) {
      setError("m.change_schedule.offpeak_price_usd_kwh", { key: "simulation.validation.offpeakAbovePeak" });
    }
  }

  if (drafts.power_factor_correction.enabled) {
    const current = valueOf("power_factor_correction", "current_power_factor");
    const target = valueOf("power_factor_correction", "target_power_factor");
    if (current !== undefined && target !== undefined && target < current) {
      setError("m.power_factor_correction.target_power_factor", { key: "simulation.validation.pfTargetLower" });
    }
    const typedLossFields = PF_LOSS_FIELDS.filter((key) => typed("power_factor_correction", key)).length;
    if (typedLossFields > 0 && typedLossFields < PF_LOSS_FIELDS.length) {
      setError("m.power_factor_correction", { key: "simulation.validation.pfLossGroup" });
    }
  }

  return { measures, errors };
}

function commonOf(base: ValidBase) {
  return {
    base: { power_w: base.powerW, daily_hours: base.dailyHours },
    period_days: base.periodDays,
    tariff_usd_kwh: base.tariff,
    emission_factor: base.carbonFactor,
  };
}

// ============================================================================
// Stored data (read defensively: localStorage may hold edited records)
// ============================================================================

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteValue(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Readings that count as observed data: measured, imported or synthetic demo measurements. */
function isObservedReading(reading: EnergyReading): boolean {
  const source = reading.dataSource;
  return source === undefined || source === "manual" || source === "csv" || source === "demo";
}

/** Duration-weighted mean of the observed readings of one equipment; null when there are none. */
function observedPowerOf(readings: readonly EnergyReading[]): ObservedPower | null {
  let weighted = 0;
  let hours = 0;
  let count = 0;
  let excluded = 0;
  let firstMs = Number.POSITIVE_INFINITY;
  let lastMs = Number.NEGATIVE_INFINITY;
  let synthetic = false;
  for (const reading of readings) {
    if (!isObservedReading(reading)) {
      excluded += 1;
      continue;
    }
    if (!(reading.powerW > 0 && reading.durationH > 0)) continue;
    weighted += reading.powerW * reading.durationH;
    hours += reading.durationH;
    count += 1;
    const time = Date.parse(reading.timestamp);
    if (!Number.isNaN(time)) {
      firstMs = Math.min(firstMs, time);
      lastMs = Math.max(lastMs, time);
    }
    if (reading.dataSource === "demo" || reading.id.startsWith("demo-")) synthetic = true;
  }
  if (count === 0 || !(hours > 0)) return null;
  const meanW = weighted / hours;
  if (!Number.isFinite(meanW) || meanW <= 0) return null;
  return {
    meanW,
    count,
    excluded,
    firstMs: Number.isFinite(firstMs) ? firstMs : Number.NaN,
    lastMs: Number.isFinite(lastMs) ? lastMs : Number.NaN,
    synthetic,
  };
}

/** Nominal_Power, W; null when the equipment has no valid rating. */
function nominalOf(equipment: Equipment): number | null {
  return isFiniteValue(equipment.powerRating) && equipment.powerRating > 0 ? equipment.powerRating : null;
}

/** Hours of a declared schedule, with the same rules as EquipmentPage; null when missing or invalid. */
function scheduleHoursOf(equipment: Equipment): ScheduleHours | null {
  const raw: unknown = equipment.declaredSchedule;
  if (!isRecordValue(raw)) return null;
  const { startHour, endHour, days } = raw;
  if (!isFiniteValue(startHour) || startHour < 0 || startHour >= 24) return null;
  if (!isFiniteValue(endHour) || endHour <= 0 || endHour > 24 || endHour === startHour) return null;
  let daysPerWeek = 7;
  if (days !== undefined) {
    if (!Array.isArray(days) || days.length === 0 || days.length > 7) return null;
    if (!days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) return null;
    if (new Set(days).size !== days.length) return null;
    daysPerWeek = days.length;
  }
  const perOperatingDay = endHour > startHour ? endHour - startHour : 24 - startHour + endHour;
  return { perOperatingDay, daysPerWeek, averagePerDay: (perOperatingDay * daysPerWeek) / 7 };
}

function referencesFor(installation: Installation | null): ReferencePair {
  return { tariff: resolveTariff(installation), carbonFactor: resolveCarbonFactor(installation) };
}

/** One consistent read of the active scope and the settings (browser only). */
function readPageData(revision: number): PageData {
  const scope = getActiveScope();
  const store = getScopedStore(scope);
  const snapshot = store.snapshot();
  const readingsByEquipment = new Map<string, EnergyReading[]>();
  for (const reading of snapshot.readings) {
    const list = readingsByEquipment.get(reading.equipmentId);
    if (list) list.push(reading);
    else readingsByEquipment.set(reading.equipmentId, [reading]);
  }
  const observed: Record<string, ObservedPower | null> = {};
  for (const item of snapshot.equipment) {
    observed[item.id] = observedPowerOf(readingsByEquipment.get(item.id) ?? []);
  }
  const references: Record<string, ReferencePair> = {};
  for (const installation of snapshot.installations) {
    references[installation.id] = referencesFor(installation);
  }
  return {
    revision,
    scope,
    installations: snapshot.installations,
    equipment: snapshot.equipment,
    observed,
    currency: SettingsStorage.getCurrency(),
    references,
    defaultReferences: referencesFor(null),
    simulations: store.simulations.load(),
  };
}

/** Resolves the automatic choices of the base form against the current data. */
function resolveSelection(form: BaseForm, data: PageData): BaseSelection {
  const autoId = data.equipment.length > 0 ? data.equipment[0].id : "";
  const wanted = form.equipmentId ?? autoId;
  // An equipment deleted in another tab falls back to the automatic choice.
  const equipment =
    wanted === ""
      ? null
      : (data.equipment.find((item) => item.id === wanted) ??
        data.equipment.find((item) => item.id === autoId) ??
        null);
  if (equipment === null) {
    return {
      equipment: null,
      installation: null,
      observed: null,
      nominalW: null,
      schedule: null,
      powerSource: "manual",
      hoursSource: "manual",
      references: data.defaultReferences,
    };
  }
  const observed = data.observed[equipment.id] ?? null;
  const nominalW = nominalOf(equipment);
  const schedule = scheduleHoursOf(equipment);
  const available = (source: SimulationPowerSource) =>
    source === "measured_mean" ? observed !== null : source === "nominal" ? nominalW !== null : true;
  const automatic: SimulationPowerSource = observed !== null ? "measured_mean" : nominalW !== null ? "nominal" : "manual";
  const powerSource = form.powerSource !== null && available(form.powerSource) ? form.powerSource : automatic;
  const hoursSource: SimulationHoursSource = schedule !== null && form.hoursSource !== "manual" ? "schedule" : "manual";
  return {
    equipment,
    installation: data.installations.find((item) => item.id === equipment.installationId) ?? null,
    observed,
    nominalW,
    schedule,
    powerSource,
    hoursSource,
    references: data.references[equipment.installationId] ?? data.defaultReferences,
  };
}

/**
 * RFC 4122 version 4 UUID: crypto.randomUUID() where the browser offers it,
 * else built from crypto.getRandomValues() (same approach as ReadingsPage).
 */
function randomUuid(): string {
  const cryptoApi = typeof globalThis.crypto === "undefined" ? undefined : globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Simulation id that no saved simulation of the scope uses yet. */
function newSimulationId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `sim-${randomUuid()}`;
    if (!existingIds.has(id)) return id;
  }
  return `sim-${randomUuid()}-${Date.now().toString(36)}`;
}

function measuresOf(request: ScenarioRequest | ScenarioCompareRequest): SimulationMeasure[] {
  return "measures" in request && Array.isArray(request.measures) ? request.measures : [];
}

function alternativeOf(request: ScenarioRequest | ScenarioCompareRequest): ScenarioState | null {
  return "alternative" in request && isRecordValue(request.alternative) ? request.alternative : null;
}

// ============================================================================
// Backend errors (Req 19.2)
// ============================================================================

/** The response did not match the ScenarioResult contract. */
class InvalidBackendResponse extends Error {}

function describeError(error: unknown): ErrorInfo {
  if (error instanceof APIError) {
    if (error.kind === "network") {
      return { key: "simulation.error.unreachable", params: { url: API_BASE }, detail: error.detail, backendHint: true };
    }
    if (error.kind === "timeout") {
      return { key: "simulation.error.timeout", detail: error.detail, backendHint: true };
    }
    if (error.status === 404) {
      return { key: "simulation.error.notFound", detail: error.detail, backendHint: true };
    }
    if (error.status === 400 || error.status === 413 || error.status === 422) {
      return { key: "simulation.error.rejected", params: { status: error.status }, detail: error.detail, backendHint: false };
    }
    return { key: "simulation.error.server", params: { status: error.status }, detail: error.detail, backendHint: false };
  }
  if (error instanceof InvalidBackendResponse) {
    return { key: "simulation.error.invalidResponse", backendHint: false };
  }
  return {
    key: "simulation.error.unexpected",
    detail: error instanceof Error ? error.message : undefined,
    backendHint: false,
  };
}

// ============================================================================
// Presentational pieces
// ============================================================================

type BadgeTone = "observed" | "projected" | "simulated" | "example" | "warning" | "neutral" | "demo";

const BADGE_STYLES: Record<BadgeTone, { color: string; border: "solid" | "dashed" | "dotted" }> = {
  observed: { color: PROVENANCE_STYLE.measured.color, border: "solid" },
  projected: { color: PROVENANCE_STYLE.projected.color, border: "dotted" },
  simulated: { color: PROVENANCE_STYLE.simulated.color, border: "dashed" },
  example: { color: colors.warning, border: "solid" },
  warning: { color: colors.warning, border: "solid" },
  neutral: { color: colors.textSecondary, border: "solid" },
  demo: { color: colors.textSecondary, border: "dashed" },
};

function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  const style = BADGE_STYLES[tone];
  return (
    <span
      className="inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase leading-5 tracking-wide break-words"
      style={{ color: style.color, background: `${style.color}1a`, border: `1px ${style.border} ${style.color}99` }}
    >
      {children}
    </span>
  );
}

function ProjectedBadges({ lang }: { lang: Language }) {
  return (
    <>
      <Badge tone="simulated">{t("simulation.badge.simulated", lang)}</Badge>
      <Badge tone="projected">{t("simulation.badge.projected", lang)}</Badge>
    </>
  );
}

function SourceBadge({ source, lang }: { source: SimulationReferenceSource; lang: Language }) {
  return <Badge tone={source === "example" ? "example" : "neutral"}>{sourceLabel(source, lang)}</Badge>;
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
      <Notice type="error" title={t(error.key, lang, error.params)}>
        {error.detail ? t("readings.error.detail", lang, { detail: error.detail }) : undefined}
      </Notice>
      {error.backendHint && <BackendStartHint lang={lang} />}
    </div>
  );
}

/** Measured and declared data of the selected equipment, kept apart from the projections (Req 11.6). */
function ObservedPanel({ selection, lang }: { selection: BaseSelection; lang: Language }) {
  const { observed, nominalW, schedule } = selection;
  return (
    <div
      className="space-y-2 rounded-lg p-4"
      style={{ background: colors.surfaceLight, borderLeft: `3px solid ${PROVENANCE_STYLE.measured.color}` }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span style={{ color: PROVENANCE_STYLE.measured.color }}>
          <Icon name="readings" size={18} />
        </span>
        <p className="font-medium" style={{ color: colors.textPrimary }}>
          {t("simulation.observed.title", lang)}
        </p>
        <Badge tone="observed">{t("simulation.badge.observed", lang)}</Badge>
        {observed?.synthetic && <Badge tone="demo">{t("label.synthetic", lang)}</Badge>}
      </div>
      <p className="text-xs" style={{ color: MUTED }}>
        {t("simulation.observed.note", lang)}
      </p>
      <ul className="space-y-1 text-sm" style={{ color: colors.textSecondary }}>
        {observed ? (
          <li>
            <span className="font-mono" style={{ color: colors.textPrimary }}>
              {t("simulation.observed.mean", lang, { value: formatPower(observed.meanW, lang) })}
            </span>{" "}
            · {t("simulation.observed.readings", lang, { count: observed.count })} ·{" "}
            {t("simulation.observed.span", lang, {
              start: formatDay(observed.firstMs, lang),
              end: formatDay(observed.lastMs, lang),
            })}
          </li>
        ) : (
          <li>{t("simulation.observed.noReadings", lang)}</li>
        )}
        {observed !== null && observed.excluded > 0 && (
          <li className="text-xs" style={{ color: MUTED }}>
            {t("simulation.observed.excluded", lang, { count: observed.excluded })}
          </li>
        )}
        <li className="flex flex-wrap items-center gap-2">
          <span>
            {nominalW !== null
              ? t("simulation.observed.nominal", lang, { value: formatPower(nominalW, lang) })
              : t("simulation.observed.nominalInvalid", lang)}
          </span>
          {nominalW !== null && <Badge tone="neutral">{t("simulation.badge.nominal", lang)}</Badge>}
        </li>
        <li className="flex flex-wrap items-center gap-2">
          <span>
            {schedule
              ? t("simulation.observed.schedule", lang, {
                  hours: formatQuantity(schedule.perOperatingDay, lang),
                  days: schedule.daysPerWeek,
                  average: formatQuantity(schedule.averagePerDay, lang),
                })
              : t("simulation.observed.noSchedule", lang)}
          </span>
          {schedule && <Badge tone="neutral">{t("simulation.badge.declared", lang)}</Badge>}
        </li>
      </ul>
    </div>
  );
}

interface MeasureEditorProps {
  /** V8: 1-based position in the list of nine measures. */
  order: number;
  type: SimulationMeasureType;
  draft: MeasureDraft;
  currency: string;
  lang: Language;
  disabled: boolean;
  fieldError: (key: string) => string | undefined;
  onToggle: (type: SimulationMeasureType, enabled: boolean) => void;
  onChange: (type: SimulationMeasureType, key: MeasureFieldKey, value: string) => void;
}

/** One measure: switch, short help, warnings and, when enabled, its fields with units. */
function MeasureEditor(props: MeasureEditorProps) {
  const { order, type, draft, currency, lang, disabled, fieldError, onToggle, onChange } = props;
  const name = measureName(type, lang);
  const groupError = fieldError(`m.${type}`);
  // V8: collapsible card. The header (number, name, switch, help) is always
  // visible; the fields unfold below it when the measure is enabled.
  return (
    <div
      className="min-w-0 space-y-3 rounded-xl p-4 transition-colors"
      style={{
        background: draft.enabled ? "rgba(16, 185, 129, 0.05)" : colors.surfaceLight,
        border: `1px solid ${draft.enabled ? `${colors.emerald}80` : "rgba(255, 255, 255, 0.06)"}`,
      }}
    >
      <label className="flex cursor-pointer items-start gap-3">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tabular-nums"
          style={{
            color: draft.enabled ? colors.emeraldLight : colors.textSecondary,
            background: draft.enabled ? "rgba(16, 185, 129, 0.14)" : "rgba(255, 255, 255, 0.04)",
            border: `1px solid ${draft.enabled ? "rgba(52, 211, 153, 0.4)" : "rgba(255, 255, 255, 0.08)"}`,
          }}
          aria-hidden="true"
        >
          {order}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium break-words" style={{ color: colors.textPrimary }}>
            {name}
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed break-words" style={{ color: MUTED }}>
            {t(`simulation.measure.${type}.help`, lang)}
          </span>
        </span>
        <input
          type="checkbox"
          className="mt-1.5 h-5 w-5 shrink-0 cursor-pointer"
          style={{ accentColor: colors.emerald }}
          checked={draft.enabled}
          onChange={(event) => onToggle(type, event.target.checked)}
          disabled={disabled}
        />
        <span
          className="mt-1.5 shrink-0 transition-transform"
          style={{ color: MUTED, transform: draft.enabled ? "rotate(180deg)" : undefined }}
          aria-hidden="true"
        >
          <Icon name="chevron-down" size={16} />
        </span>
      </label>

      {type === "power_factor_correction" && (
        <Notice type="warning">{t("simulation.measure.power_factor_correction.warning", lang)}</Notice>
      )}
      {type === "add_renewable" && <Notice type="warning">{t("simulation.measure.add_renewable.warning", lang)}</Notice>}

      {draft.enabled && (
        <div className="min-w-0 space-y-3 pt-3" style={{ borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {MEASURE_FIELDS[type].map((spec) => {
              const label = t(spec.labelKey, lang, { currency });
              return (
                <Input
                  key={spec.key}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  label={label}
                  aria-label={`${name}: ${label}`}
                  value={draft.values[spec.key] ?? ""}
                  onChange={(event) => onChange(type, spec.key, event.target.value)}
                  placeholder={spec.placeholder}
                  error={fieldError(`m.${type}.${spec.key}`)}
                  hint={spec.hintKey ? t(spec.hintKey, lang) : undefined}
                  disabled={disabled}
                />
              );
            })}
          </div>
          {type === "replace_equipment" && (
            <p className="text-xs" style={{ color: MUTED }}>
              {t("simulation.measure.replace_equipment.efficiencyHint", lang)}
            </p>
          )}
          {type === "power_factor_correction" && (
            <p className="text-xs" style={{ color: MUTED }}>
              {t("simulation.measure.power_factor_correction.lossHint", lang)}
            </p>
          )}
          {OPTIONAL_DATA_MEASURES.has(type) && (
            <p className="text-xs" style={{ color: MUTED }}>
              {t("simulation.measures.optionalHint", lang)}
            </p>
          )}
          {groupError && <p className="text-sm text-red-400">{groupError}</p>}
        </div>
      )}
    </div>
  );
}

interface MetricRow {
  label: string;
  value: string;
  strong?: boolean;
}

function MetricCard({
  icon,
  title,
  rows,
  note,
  badge,
}: {
  icon: IconName;
  title: string;
  rows: MetricRow[];
  note?: string;
  /** V8: visible provenance label (PROYECTADO) in the card header. */
  badge?: string;
}) {
  return (
    <div
      className="flex h-full min-w-0 flex-col gap-3 rounded-xl p-4"
      style={{ background: colors.surfaceLight, border: `1px dashed ${PROVENANCE_STYLE.projected.color}88` }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0" style={{ color: PROVENANCE_STYLE.projected.color }} aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <p className="min-w-0 flex-1 text-xs font-medium uppercase tracking-wide break-words" style={{ color: MUTED }}>
          {title}
        </p>
        {badge && <Badge tone="projected">{badge}</Badge>}
      </div>
      <dl className="flex-1 space-y-1.5 text-sm">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
            style={row.strong ? { borderTop: "1px solid rgba(255, 255, 255, 0.06)", paddingTop: "0.375rem" } : undefined}
          >
            <dt className="min-w-0 break-words" style={{ color: MUTED }}>{row.label}</dt>
            <dd
              className={`text-right font-mono tabular-nums break-all ${row.strong ? "text-lg font-semibold" : ""}`}
              style={{ color: row.strong ? colors.emeraldLight : colors.textPrimary }}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      {note && (
        <p className="text-xs" style={{ color: MUTED }}>
          {note}
        </p>
      )}
    </div>
  );
}

function ContributionsTable({ result, currency, lang }: { result: ScenarioResult; currency: string; lang: Language }) {
  const rows = result.measure_contributions;
  if (rows.length === 0) {
    return (
      <p className="text-sm" style={{ color: MUTED }}>
        {t("simulation.contrib.empty", lang)}
      </p>
    );
  }
  const cell = "px-3 py-2 align-top tabular-nums";
  return (
    <div className="min-w-0">
      <Table label={t("simulation.contrib.title", lang)} minWidth={768}>
        <thead>
          <tr style={THEAD_STYLE}>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.measure", lang)}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.energy", lang)}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.cost", lang, { currency })}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.co2", lang)}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.investment", lang, { currency })}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.status", lang)}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("simulation.contrib.col.note", lang)}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.type}-${index}`} style={{ borderTop: `1px solid ${colors.surfaceLight}` }}>
              <td className={cell} style={{ color: colors.textPrimary }}>
                {measureName(row.type, lang)}
              </td>
              <td className={`${cell} whitespace-nowrap font-mono`} style={{ color: colors.textPrimary }}>
                {formatQuantity(row.energy_savings_kwh, lang)}
              </td>
              <td className={`${cell} whitespace-nowrap font-mono`} style={{ color: colors.textPrimary }}>
                {formatMoney(row.cost_savings_usd, currency, lang)}
              </td>
              <td className={`${cell} whitespace-nowrap font-mono`} style={{ color: colors.textPrimary }}>
                {formatQuantity(row.co2_savings_kg, lang)}
              </td>
              <td className={`${cell} whitespace-nowrap font-mono`} style={{ color: colors.textPrimary }}>
                {formatMoney(row.investment_usd, currency, lang)}
              </td>
              <td className={cell}>
                <Badge tone={row.status === "applied" ? "simulated" : "warning"}>
                  {t(`simulation.contrib.status.${row.status}`, lang)}
                </Badge>
              </td>
              <td className={`${cell} text-xs`} style={{ color: colors.textSecondary }}>
                {row.note || "—"}
              </td>
            </tr>
          ))}
          <tr style={{ borderTop: `1px solid ${colors.emerald}55` }}>
            <td className={`${cell} font-medium`} style={{ color: colors.textPrimary }}>
              {t("simulation.contrib.total", lang)}
            </td>
            <td className={`${cell} whitespace-nowrap font-mono font-semibold`} style={{ color: colors.emeraldLight }}>
              {formatQuantity(result.savings_kwh, lang)}
            </td>
            <td className={`${cell} whitespace-nowrap font-mono font-semibold`} style={{ color: colors.emeraldLight }}>
              {formatMoney(result.savings_usd, currency, lang)}
            </td>
            <td className={`${cell} whitespace-nowrap font-mono font-semibold`} style={{ color: colors.emeraldLight }}>
              {formatQuantity(result.savings_co2_kg, lang)}
            </td>
            <td className={`${cell} whitespace-nowrap font-mono font-semibold`} style={{ color: colors.emeraldLight }}>
              {formatMoney(result.investment_usd, currency, lang)}
            </td>
            <td className={cell} />
            <td className={cell} />
          </tr>
        </tbody>
      </Table>
      {lang !== "es" && rows.some((row) => Boolean(row.note)) && (
        <p className="mt-2 text-xs italic" style={{ color: MUTED }}>
          {t("common.engineTextEs", lang)}
        </p>
      )}
    </div>
  );
}

function SensitivityTable({ result, currency, lang }: { result: ScenarioResult; currency: string; lang: Language }) {
  const { sensitivity } = result;
  const pct = formatQuantity(sensitivity.variation_pct, lang);
  const rows = [
    { id: "tariff", label: t("simulation.sensitivity.tariff", lang), pair: sensitivity.tariff_usd_kwh },
    { id: "hours", label: t("simulation.sensitivity.hours", lang), pair: sensitivity.daily_hours },
    { id: "efficiency", label: t("simulation.sensitivity.efficiency", lang), pair: sensitivity.efficiency },
  ];
  const cell = "px-3 py-2 whitespace-nowrap font-mono tabular-nums";
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs" style={{ color: MUTED }}>
        {t("simulation.sensitivity.hint", lang, { currency, pct })}
      </p>
      <Table label={t("simulation.sensitivity.title", lang)} minWidth={512}>
          <thead>
            <tr style={THEAD_STYLE}>
              <th scope="col" className="px-3 py-2 font-medium">{t("simulation.sensitivity.col.parameter", lang)}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("simulation.sensitivity.col.low", lang, { pct })}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("simulation.sensitivity.col.none", lang)}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("simulation.sensitivity.col.high", lang, { pct })}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} style={{ borderTop: `1px solid ${colors.surfaceLight}` }}>
                <td className="px-3 py-2" style={{ color: colors.textPrimary }}>
                  {row.label}
                </td>
                <td className={cell} style={{ color: colors.textPrimary }}>
                  {formatMoney(row.pair.low, currency, lang)}
                </td>
                <td className={cell} style={{ color: colors.textSecondary }}>
                  {formatMoney(result.savings_usd, currency, lang)}
                </td>
                <td className={cell} style={{ color: colors.textPrimary }}>
                  {formatMoney(row.pair.high, currency, lang)}
                </td>
              </tr>
            ))}
          </tbody>
      </Table>
      {sensitivity.unit !== currency && (
        <p className="text-xs" style={{ color: MUTED }}>
          {t("simulation.sensitivity.unitNote", lang, { unit: sensitivity.unit, currency })}
        </p>
      )}
    </div>
  );
}

/** Assumptions of this page about the base, in the UI language (the backend ones are listed apart). */
function frontendAssumptions(run: RunRecord, lang: Language): string[] {
  const { request } = run;
  const list: string[] = [];
  const power = formatPower(request.base.power_w, lang);
  if (run.powerSource === "measured_mean") {
    list.push(t("simulation.assumption.power.measured_mean", lang, { count: run.readingsCount ?? 0, value: power }));
  } else if (run.powerSource === "nominal") {
    list.push(t("simulation.assumption.power.nominal", lang, { value: power }));
  } else {
    list.push(t("simulation.assumption.power.manual", lang, { value: power }));
  }
  if (run.hoursSource === "schedule" && run.schedule) {
    list.push(
      t("simulation.assumption.hours.schedule", lang, {
        hours: formatQuantity(run.schedule.perOperatingDay, lang),
        days: run.schedule.daysPerWeek,
        average: formatQuantity(run.schedule.averagePerDay, lang),
      }),
    );
  } else {
    list.push(t("simulation.assumption.hours.manual", lang, { value: formatQuantity(request.base.daily_hours, lang) }));
  }
  list.push(
    t("simulation.assumption.tariff", lang, {
      value: formatQuantity(request.tariff_usd_kwh, lang),
      currency: run.currency,
      source: sourceLabel(run.tariffSource, lang),
    }),
  );
  list.push(
    t("simulation.assumption.carbon", lang, {
      value: formatQuantity(request.emission_factor, lang),
      source: sourceLabel(run.carbonFactorSource, lang),
    }),
  );
  list.push(t("simulation.assumption.currency", lang, { currency: run.currency }));
  if (run.scope === "demo" || run.syntheticReadings) list.push(t("simulation.assumption.synthetic", lang));
  return list;
}

function formatParameter(key: (typeof PARAMETER_KEYS)[number], value: unknown, lang: Language): string {
  if (key === "measures") {
    if (!Array.isArray(value)) return formatUnknown(value, lang);
    return value.length === 0
      ? t("simulation.params.none", lang)
      : value.map((item) => measureName(String(item), lang)).join(", ");
  }
  return formatUnknown(value, lang);
}

function KeyValueList({ rows }: { rows: Array<{ id: string; label: string; value: ReactNode }> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex flex-wrap items-baseline justify-between gap-x-3 py-1"
          style={{ borderBottom: `1px solid ${colors.surfaceLight}` }}
        >
          <dt style={{ color: MUTED }}>{row.label}</dt>
          <dd className="font-mono" style={{ color: colors.textPrimary }}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Effective parameters returned by the backend, the origin of the inputs and the values sent per measure. */
function ParametersView({ run, lang }: { run: RunRecord; lang: Language }) {
  const { parameters } = run.result;
  const known = PARAMETER_KEYS.filter((key) => parameters[key] !== undefined);
  const knownSet: ReadonlySet<string> = new Set<string>(PARAMETER_KEYS);
  const extra = Object.keys(parameters).filter((key) => !knownSet.has(key));
  const rows: Array<{ id: string; label: string; value: ReactNode }> = [
    ...known.map((key) => ({
      id: key,
      label: t(`simulation.params.${key}`, lang, { currency: run.currency }),
      value: formatParameter(key, parameters[key], lang),
    })),
    ...extra.map((key) => ({ id: `extra-${key}`, label: key, value: formatUnknown(parameters[key], lang) })),
    { id: "data_source", label: t("simulation.params.dataSource", lang), value: run.result.data_source },
    {
      id: "power_source",
      label: t("simulation.params.powerSource", lang),
      value: t(`simulation.powerSource.${run.powerSource}`, lang, { count: run.readingsCount ?? 0 }),
    },
    { id: "hours_source", label: t("simulation.params.hoursSource", lang), value: t(`simulation.hoursSource.${run.hoursSource}`, lang) },
    { id: "tariff_source", label: t("simulation.params.tariffSource", lang), value: <SourceBadge source={run.tariffSource} lang={lang} /> },
    {
      id: "carbon_source",
      label: t("simulation.params.carbonFactorSource", lang),
      value: <SourceBadge source={run.carbonFactorSource} lang={lang} />,
    },
    { id: "currency", label: t("simulation.params.currency", lang), value: run.currency },
  ];
  const measures = measuresOf(run.request);
  const alternative = alternativeOf(run.request);
  return (
    <div className="space-y-4">
      <KeyValueList rows={rows} />
      <div className="space-y-2">
        <p className="text-xs uppercase tracking-wide" style={{ color: MUTED }}>
          {t("simulation.params.sent", lang)}
        </p>
        {alternative ? (
          <p className="font-mono text-sm" style={{ color: colors.textPrimary }}>
            {t("simulation.params.alternative", lang, {
              power: formatPower(alternative.power_w, lang),
              hours: t("simulation.unit.hoursPerDay", lang, { value: formatQuantity(alternative.daily_hours, lang) }),
            })}
          </p>
        ) : measures.length === 0 ? (
          <p className="text-sm" style={{ color: MUTED }}>
            {t("simulation.params.none", lang)}
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {measures.map((measure) => {
              const specs = MEASURE_FIELDS[measure.type] ?? [];
              const values = specs.flatMap((spec) => {
                const value = measure[spec.key];
                return typeof value === "number"
                  ? [`${t(spec.labelKey, lang, { currency: run.currency })}: ${formatQuantity(value, lang)}`]
                  : [];
              });
              return (
                <li key={measure.type}>
                  <span className="font-medium" style={{ color: colors.textPrimary }}>
                    {measureName(measure.type, lang)}
                  </span>
                  <span style={{ color: colors.textSecondary }}>
                    {" "}
                    — {values.length > 0 ? values.join(" · ") : t("simulation.params.noValues", lang)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Energy savings share from which the result is flagged for review, %. */
const HIGH_SAVINGS_PCT = 90;

/**
 * Warns when the projected energy savings reach HIGH_SAVINGS_PCT. Such a result
 * is physically possible (hours or power removed down to zero, a replacement
 * typed in W instead of kW, or PV self-consumption covering the remaining
 * consumption), so it is explained, not hidden. Lists the measures that
 * produce the savings, from the backend contributions.
 */
function HighSavingsNotice({ result, lang }: { result: ScenarioResult; lang: Language }) {
  if (!(result.savings_pct >= HIGH_SAVINGS_PCT)) return null;
  const drivers = result.measure_contributions
    .filter((item) => item.status === "applied" && item.energy_savings_kwh > 0)
    .sort((a, b) => b.energy_savings_kwh - a.energy_savings_kwh);
  const share = (kwh: number) =>
    result.base_energy_kwh > 0 ? formatQuantity((kwh / result.base_energy_kwh) * 100, lang) : "—";
  return (
    <Notice
      type="warning"
      title={t("simulation.result.highSavingsTitle", lang, { pct: formatQuantity(result.savings_pct, lang) })}
    >
      <p>{t("simulation.result.highSavingsIntro", lang)}</p>
      {drivers.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {drivers.map((item) => (
            <li key={item.type}>
              {t("simulation.result.highSavingsDriver", lang, {
                measure: measureName(item.type, lang),
                energy: formatQuantity(item.energy_savings_kwh, lang),
                pct: share(item.energy_savings_kwh),
              })}
              {" "}
              {t(`simulation.result.highSavingsWhy.${item.type}`, lang)}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2">{t("simulation.result.highSavingsCheck", lang)}</p>
    </Notice>
  );
}

interface ResultViewProps {
  run: RunRecord;
  lang: Language;
  saveName: string;
  saveError: Message | null;
  onSaveNameChange: (value: string) => void;
  onSave: () => void;
}

/** Every figure of the last simulation, from the backend response (Req 11.4-11.6, 14.2). */
function ResultView({ run, lang, saveName, saveError, onSaveNameChange, onSave }: ResultViewProps) {
  const { result, currency } = run;
  const money = (value: number) => formatMoney(value, currency, lang);
  const kwh = (value: number) => `${formatQuantity(value, lang)} kWh`;
  const co2 = (value: number) => `${formatQuantity(value, lang)} kg CO₂`;
  const negative = result.savings_kwh < 0 || result.savings_usd < 0 || result.savings_co2_kg < 0;
  const hasPowerFactor =
    measuresOf(run.request).some((measure) => measure.type === "power_factor_correction") ||
    result.avoided_loss_energy_kwh > 0;
  const backendAssumptions = result.assumptions;
  const pageAssumptions = frontendAssumptions(run, lang);
  const projectedLabel = t("simulation.badge.projected", lang);

  return (
    <SectionCard
      icon="simulation"
      step={{ n: 4, lang }}
      title={t("simulation.result.title", lang)}
      subtitle={t("simulation.result.subtitle", lang, {
        mode: t(`simulation.modeLabel.${run.mode}`, lang),
        period: formatQuantity(run.request.period_days, lang),
      })}
      badges={<ProjectedBadges lang={lang} />}
    >
      <div className="space-y-6">
        <Notice type="info" title={t("simulation.result.projectedTitle", lang)}>
          {t("simulation.result.projectedNotice", lang)}
        </Notice>
        {run.scope === "demo" && <Notice type="info">{t("simulation.result.demoNotice", lang)}</Notice>}
        <HighSavingsNotice result={result} lang={lang} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <MetricCard
            badge={projectedLabel}
            icon="bolt"
            title={t("simulation.result.energy", lang)}
            rows={[
              { label: t("simulation.result.rowBase", lang), value: kwh(result.base_energy_kwh) },
              { label: t("simulation.result.rowProjected", lang), value: kwh(result.simulated_energy_kwh) },
              { label: t("simulation.result.rowSavings", lang), value: kwh(result.savings_kwh), strong: true },
              {
                label: t("simulation.result.rowSavingsPct", lang),
                value: `${formatQuantity(result.savings_pct, lang)} %`,
                strong: true,
              },
            ]}
          />
          <MetricCard
            badge={projectedLabel}
            icon="coin"
            title={t("simulation.result.cost", lang)}
            rows={[
              { label: t("simulation.result.rowBase", lang), value: money(result.base_cost_usd) },
              { label: t("simulation.result.rowProjected", lang), value: money(result.simulated_cost_usd) },
              { label: t("simulation.result.rowSavings", lang), value: money(result.savings_usd), strong: true },
            ]}
            note={t("simulation.result.costNote", lang, { currency })}
          />
          <MetricCard
            badge={projectedLabel}
            icon="leaf"
            title={t("simulation.result.emissions", lang)}
            rows={[
              { label: t("simulation.result.rowBase", lang), value: co2(result.base_co2_kg) },
              { label: t("simulation.result.rowProjected", lang), value: co2(result.simulated_co2_kg) },
              { label: t("simulation.result.rowAvoided", lang), value: co2(result.savings_co2_kg), strong: true },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <MetricCard
            badge={projectedLabel}
            icon="clock"
            title={t("simulation.result.investmentTitle", lang)}
            rows={[
              { label: t("simulation.result.investment", lang), value: money(result.investment_usd) },
              {
                label: t("simulation.result.payback", lang),
                value:
                  result.simple_payback_years === null
                    ? t("simulation.result.paybackNotApplicable", lang)
                    : paybackText(result.simple_payback_years, lang),
                strong: true,
              },
            ]}
            note={t("simulation.result.paybackNote", lang)}
          />
          {hasPowerFactor && (
            <MetricCard
              badge={projectedLabel}
              icon="plug"
              title={t("simulation.result.avoidedLosses", lang)}
              rows={[{ label: t("simulation.result.avoidedLossesLabel", lang), value: kwh(result.avoided_loss_energy_kwh) }]}
              note={t("simulation.result.avoidedLossesNote", lang)}
            />
          )}
        </div>

        {negative && <Notice type="warning">{t("simulation.result.negativeNote", lang)}</Notice>}

        {/* V8: ScenarioComparison draws its own chart card (ChartFrame) with fixed plot heights. */}
        <div className="relative isolate min-w-0">
          <ScenarioComparison
            result={result}
            currency={currency}
            locale={chartLocale(lang)}
            title={t("simulation.chart.title", lang)}
            ariaLabel={t("simulation.chart.aria", lang)}
            emptyLabel={t("simulation.chart.empty", lang)}
            labels={{
              base: t("simulation.result.base", lang),
              projected: t("simulation.badge.projected", lang),
              energy: t("simulation.result.energy", lang),
              cost: t("simulation.result.cost", lang),
              emissions: t("simulation.result.emissions", lang),
              savings: t("simulation.result.savings", lang),
            }}
          />
        </div>

        {run.mode === "measures" && (
          <div className="space-y-2">
            <SubHeading icon="dashboard">{t("simulation.contrib.title", lang)}</SubHeading>
            <p className="text-xs" style={{ color: MUTED }}>
              {t("simulation.contrib.hint", lang)}
            </p>
            <ContributionsTable result={result} currency={currency} lang={lang} />
          </div>
        )}

        <div className="space-y-2">
          <SubHeading icon="refresh">{t("simulation.sensitivity.title", lang)}</SubHeading>
          <SensitivityTable result={result} currency={currency} lang={lang} />
        </div>

        <div className="space-y-3">
          <SubHeading icon="info">{t("simulation.assumptions.title", lang)}</SubHeading>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-wide" style={{ color: MUTED }}>
                {t("simulation.assumptions.backend", lang)}
              </p>
              {backendAssumptions.length === 0 ? (
                <p className="text-sm" style={{ color: MUTED }}>
                  {t("simulation.assumptions.none", lang)}
                </p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
                  {backendAssumptions.map((item, index) => (
                    <li key={`backend-${index}`}>{item}</li>
                  ))}
                </ul>
              )}
              {lang !== "es" && backendAssumptions.length > 0 && (
                <p className="text-xs italic" style={{ color: MUTED }}>
                  {t("common.engineTextEs", lang)} {t("simulation.assumptions.backendLanguage", lang)}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-wide" style={{ color: MUTED }}>
                {t("simulation.assumptions.frontend", lang)}
              </p>
              <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
                {pageAssumptions.map((item, index) => (
                  <li key={`page-${index}`}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <SubHeading icon="settings">{t("simulation.params.title", lang)}</SubHeading>
          <ParametersView run={run} lang={lang} />
        </div>

        <div className="space-y-3 rounded-lg p-4" style={{ background: colors.surfaceLight }}>
          <SubHeading icon="save">{t("simulation.save.title", lang)}</SubHeading>
          {run.savedId !== null ? (
            <Notice type="success">{t("simulation.save.saved", lang, { scope: run.scope })}</Notice>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-full sm:w-80">
                <Input
                  label={t("simulation.save.name", lang)}
                  aria-label={t("simulation.save.name", lang)}
                  value={saveName}
                  maxLength={MAX_NAME_LENGTH}
                  onChange={(event) => onSaveNameChange(event.target.value)}
                  error={saveError ? t(saveError.key, lang, saveError.params) : undefined}
                />
              </div>
              <Button type="button" variant="secondary" onClick={onSave}>
                <Icon name="save" size={18} />
                {t("simulation.save.button", lang)}
              </Button>
            </div>
          )}
          <p className="text-xs" style={{ color: MUTED }}>
            {t("simulation.save.hint", lang)}
          </p>
        </div>
      </div>
    </SectionCard>
  );
}

function baseLabelOf(simulation: SavedSimulation, equipmentIds: ReadonlySet<string>, lang: Language): string {
  if (!simulation.equipmentName) return t("simulation.saved.manual", lang);
  const installation = simulation.installationName ? ` · ${simulation.installationName}` : "";
  const gone =
    simulation.equipmentId !== undefined && !equipmentIds.has(simulation.equipmentId)
      ? ` ${t("simulation.saved.equipmentGone", lang)}`
      : "";
  return `${simulation.equipmentName}${installation}${gone}`;
}

function measuresTextOf(simulation: SavedSimulation, lang: Language): string {
  const alternative = alternativeOf(simulation.request);
  if (alternative) {
    return `${formatPower(alternative.power_w, lang)} · ${t("simulation.unit.hoursPerDay", lang, {
      value: formatQuantity(alternative.daily_hours, lang),
    })}`;
  }
  const measures = measuresOf(simulation.request);
  return measures.length === 0
    ? t("simulation.params.none", lang)
    : measures.map((measure) => measureName(measure.type, lang)).join(", ");
}

interface SavedListProps {
  simulations: SavedSimulation[];
  equipmentIds: ReadonlySet<string>;
  compareIds: readonly string[];
  pendingDeleteId: string | null;
  lang: Language;
  onToggleCompare: (id: string) => void;
  onAskDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
}

function SavedList(props: SavedListProps) {
  const { simulations, equipmentIds, compareIds, pendingDeleteId, lang } = props;
  if (simulations.length === 0) {
    return (
      <p className="py-6 text-center text-sm" style={{ color: MUTED }}>
        {t("simulation.saved.empty", lang)}
      </p>
    );
  }
  const full = compareIds.length >= MAX_COMPARED;
  return (
    <ul className="space-y-3">
      {simulations.map((simulation) => {
        const { result } = simulation;
        const checked = compareIds.includes(simulation.id);
        const pending = pendingDeleteId === simulation.id;
        return (
          <li
            key={simulation.id}
            className="space-y-2 rounded-lg p-3"
            style={{
              background: colors.surfaceLight,
              border: `1px solid ${checked ? `${colors.emerald}66` : "rgba(255, 255, 255, 0.04)"}`,
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <label className="flex min-w-0 cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  style={{ accentColor: colors.emerald }}
                  checked={checked}
                  disabled={!checked && full}
                  onChange={() => props.onToggleCompare(simulation.id)}
                  aria-label={`${t("simulation.saved.compare", lang)}: ${simulation.name}`}
                />
                <span className="min-w-0">
                  <span className="block font-medium break-words" style={{ color: colors.textPrimary }}>
                    {simulation.name}
                  </span>
                  <span className="block text-xs break-words" style={{ color: MUTED }}>
                    {t("simulation.saved.createdAt", lang, { date: formatDateTime(simulation.createdAt, lang) })} ·{" "}
                    {baseLabelOf(simulation, equipmentIds, lang)} · {t(`simulation.modeLabel.${simulation.mode}`, lang)}
                  </span>
                  <span className="mt-1 block font-mono text-xs break-words tabular-nums" style={{ color: colors.textSecondary }}>
                    {t("simulation.saved.summary", lang, {
                      energy: formatQuantity(result.savings_kwh, lang),
                      pct: formatQuantity(result.savings_pct, lang),
                      money: formatMoney(result.savings_usd, simulation.currency, lang),
                      payback: paybackText(result.simple_payback_years, lang),
                    })}
                  </span>
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-1">
                <ProjectedBadges lang={lang} />
                {simulation.tariffSource === "example" && <Badge tone="example">{t("label.exampleValue", lang)}</Badge>}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => props.onAskDelete(simulation.id)}
                  disabled={pending}
                  aria-label={t("simulation.saved.delete.aria", lang, { name: simulation.name })}
                >
                  <Icon name="delete" size={16} />
                  {t("common.delete", lang)}
                </Button>
              </div>
            </div>
            {pending && (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg p-3"
                style={{ background: `${colors.error}1a`, border: `1px solid ${colors.error}66` }}
              >
                <p className="text-sm" style={{ color: colors.textPrimary }}>
                  {t("simulation.saved.delete.confirm", lang, { name: simulation.name })}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="danger" onClick={() => props.onConfirmDelete(simulation.id)}>
                    {t("common.confirmDeleteButton", lang)}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={props.onCancelDelete}>
                    {t("common.cancel", lang)}
                  </Button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Saved scenarios side by side; every value comes from the stored backend responses. */
function CompareTable({
  simulations,
  equipmentIds,
  lang,
}: {
  simulations: SavedSimulation[];
  equipmentIds: ReadonlySet<string>;
  lang: Language;
}) {
  const fq = (value: number) => formatQuantity(value, lang);
  const currencies = new Set(simulations.map((simulation) => simulation.currency));
  const periods = new Set(simulations.map((simulation) => simulation.request.period_days));
  const rows: Array<{ id: string; label: string; render: (simulation: SavedSimulation) => ReactNode }> = [
    { id: "base", label: t("simulation.compare.row.base", lang), render: (s) => baseLabelOf(s, equipmentIds, lang) },
    { id: "mode", label: t("simulation.compare.row.mode", lang), render: (s) => t(`simulation.modeLabel.${s.mode}`, lang) },
    { id: "measures", label: t("simulation.compare.row.measures", lang), render: (s) => measuresTextOf(s, lang) },
    { id: "period", label: t("simulation.compare.row.period", lang), render: (s) => fq(s.request.period_days) },
    {
      id: "basePower",
      label: t("simulation.compare.row.basePower", lang),
      render: (s) =>
        `${formatPower(s.request.base.power_w, lang)} (${t(`simulation.powerSource.${s.powerSource}`, lang, {
          count: s.readingsCount ?? 0,
        })})`,
    },
    { id: "baseHours", label: t("simulation.compare.row.baseHours", lang), render: (s) => fq(s.request.base.daily_hours) },
    {
      id: "tariff",
      label: t("simulation.compare.row.tariff", lang),
      render: (s) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <span>{`${fq(s.request.tariff_usd_kwh)} ${s.currency}/kWh`}</span>
          {s.tariffSource === "example" && <Badge tone="example">{t("label.exampleValue", lang)}</Badge>}
        </span>
      ),
    },
    { id: "baseEnergy", label: t("simulation.compare.row.baseEnergy", lang), render: (s) => fq(s.result.base_energy_kwh) },
    {
      id: "projectedEnergy",
      label: t("simulation.compare.row.projectedEnergy", lang),
      render: (s) => fq(s.result.simulated_energy_kwh),
    },
    {
      id: "energySavings",
      label: t("simulation.compare.row.energySavings", lang),
      render: (s) => `${fq(s.result.savings_kwh)} kWh (${fq(s.result.savings_pct)} %)`,
    },
    {
      id: "baseCost",
      label: t("simulation.compare.row.baseCost", lang),
      render: (s) => formatMoney(s.result.base_cost_usd, s.currency, lang),
    },
    {
      id: "projectedCost",
      label: t("simulation.compare.row.projectedCost", lang),
      render: (s) => formatMoney(s.result.simulated_cost_usd, s.currency, lang),
    },
    {
      id: "costSavings",
      label: t("simulation.compare.row.costSavings", lang),
      render: (s) => formatMoney(s.result.savings_usd, s.currency, lang),
    },
    { id: "co2Savings", label: t("simulation.compare.row.co2Savings", lang), render: (s) => fq(s.result.savings_co2_kg) },
    {
      id: "investment",
      label: t("simulation.compare.row.investment", lang),
      render: (s) => formatMoney(s.result.investment_usd, s.currency, lang),
    },
    {
      id: "payback",
      label: t("simulation.compare.row.payback", lang),
      render: (s) => paybackText(s.result.simple_payback_years, lang),
    },
  ];
  return (
    <div className="space-y-3">
      {currencies.size > 1 && <Notice type="warning">{t("simulation.compare.currencyMismatch", lang)}</Notice>}
      {periods.size > 1 && <Notice type="warning">{t("simulation.compare.periodMismatch", lang)}</Notice>}
      <Table label={t("simulation.compare.title", lang)} minWidth={640}>
          <thead>
            <tr style={THEAD_STYLE}>
              <th scope="col" className="px-3 py-2 font-medium" style={{ color: MUTED }}>
                {t("simulation.compare.row.name", lang)}
              </th>
              {simulations.map((simulation) => (
                <th key={simulation.id} scope="col" className="px-3 py-2 font-semibold" style={{ color: colors.textPrimary }}>
                  {simulation.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} style={{ borderTop: `1px solid ${colors.surfaceLight}` }}>
                <th scope="row" className="px-3 py-2 text-left font-medium" style={{ color: MUTED }}>
                  {row.label}
                </th>
                {simulations.map((simulation) => (
                  <td key={simulation.id} className="px-3 py-2 align-top font-mono tabular-nums" style={{ color: colors.textPrimary }}>
                    {row.render(simulation)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
      </Table>
    </div>
  );
}

// ============================================================================
// Page
// ============================================================================

export default function SimulationPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => (isBrowser ? readPageData(revision) : null), [isBrowser, revision]);

  const [mode, setMode] = useState<SimulationMode>("measures");
  // Guided tour preselection (demo only): equipment and suggested measure, read once and
  // cleared in the effect below. The person still types the values and runs the simulation.
  const [tourFocus] = useState(() => (getActiveScope() === "demo" ? DemoTourStorage.getFocus() : null));
  useEffect(() => {
    if (getActiveScope() === "demo") DemoTourStorage.clearFocus();
  }, []);
  const [base, setBase] = useState<BaseForm>(() =>
    tourFocus ? { ...INITIAL_BASE, equipmentId: tourFocus.equipmentId } : INITIAL_BASE,
  );
  const [alternative, setAlternative] = useState<AlternativeForm>(INITIAL_ALTERNATIVE);
  const [drafts, setDrafts] = useState<MeasureDrafts>(() => {
    const empty = createEmptyDrafts();
    const suggested = MEASURE_TYPES.find((type) => type === tourFocus?.measureType);
    return suggested ? { ...empty, [suggested]: { ...empty[suggested], enabled: true } } : empty;
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [runError, setRunError] = useState<ErrorInfo | null>(null);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<RunRecord | null>(null);
  const [saveName, setSaveName] = useState("");
  const [saveError, setSaveError] = useState<Message | null>(null);
  const [flash, setFlash] = useState<FlashMessage | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  /** Guards against a second submission while one is running. */
  const busyRef = useRef(false);

  if (!data) {
    return (
      <div className="min-w-0 py-6">
        <LoadingState label={t("status.loading", lang).replace(/[.…]+$/, "")} variant="card" height={256} />
      </div>
    );
  }

  const { currency } = data;
  const selection = resolveSelection(base, data);
  const installationName = (id: string) =>
    data.installations.find((item) => item.id === id)?.name ?? t("readings.unknownInstallation", lang);
  const equipmentOptions = [
    { value: "", label: t("simulation.base.manualOption", lang) },
    ...data.equipment.map((item) => ({ value: item.id, label: `${item.name} · ${installationName(item.installationId)}` })),
  ];
  const derivedPowerW =
    selection.powerSource === "measured_mean"
      ? (selection.observed?.meanW ?? null)
      : selection.powerSource === "nominal"
        ? selection.nominalW
        : null;
  const tariffText = base.tariff ?? String(selection.references.tariff.value);
  const carbonText = base.carbonFactor ?? String(selection.references.carbonFactor.value);
  const tariffSource = referenceSourceOf(base.tariff, selection.references.tariff);
  const carbonSource = referenceSourceOf(base.carbonFactor, selection.references.carbonFactor);
  const usesExample = tariffSource === "example" || carbonSource === "example";
  const incompatible = drafts.replace_equipment.enabled && drafts.improve_efficiency.enabled;
  const noMeasures = MEASURE_TYPES.every((type) => !drafts[type].enabled);
  const equipmentIds: ReadonlySet<string> = new Set(data.equipment.map((item) => item.id));
  const savedNewestFirst = [...data.simulations].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  const compared = compareIds
    .map((id) => data.simulations.find((simulation) => simulation.id === id))
    .filter((simulation): simulation is SavedSimulation => simulation !== undefined);
  const numberInput = { type: "number", inputMode: "decimal", step: "any", min: "0", disabled: running } as const;

  const fieldError = (key: string): string | undefined => {
    const message = fieldErrors[key];
    return message ? t(message.key, lang, message.params) : undefined;
  };

  const clearErrors = (matches: (key: string) => boolean) => {
    setFieldErrors((current) => {
      const keys = Object.keys(current).filter(matches);
      if (keys.length === 0) return current;
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });
  };

  const updateBase = <K extends keyof BaseForm>(key: K, value: BaseForm[K]) => {
    setBase((current) => ({ ...current, [key]: value }));
    clearErrors((errorKey) => errorKey === `base.${key}`);
  };

  const changeEquipment = (id: string) => {
    // A new selection starts again from its own observed data and reference values.
    setBase((current) => ({
      ...current,
      equipmentId: id,
      powerSource: null,
      hoursSource: null,
      tariff: null,
      carbonFactor: null,
    }));
    clearErrors((key) => key.startsWith("base."));
  };

  const changePowerSource = (value: string) => {
    const source: SimulationPowerSource =
      value === "measured_mean" || value === "nominal" ? value : "manual";
    setBase((current) => {
      if (source === "manual" && derivedPowerW !== null && current.power.trim() === "") {
        // Start the manual value from the one in use, in W.
        return { ...current, powerSource: source, power: String(roundTo(derivedPowerW, 3)), powerUnit: "W" };
      }
      return { ...current, powerSource: source };
    });
    clearErrors((key) => key === "base.power");
  };

  const changeHoursSource = (value: string) => {
    const source: SimulationHoursSource = value === "schedule" ? "schedule" : "manual";
    const schedule = selection.schedule;
    setBase((current) => {
      if (source === "manual" && schedule !== null && current.hours.trim() === "") {
        return { ...current, hoursSource: source, hours: String(roundTo(schedule.averagePerDay, 4)) };
      }
      return { ...current, hoursSource: source };
    });
    clearErrors((key) => key === "base.hours");
  };

  const updateAlternative = <K extends keyof AlternativeForm>(key: K, value: AlternativeForm[K]) => {
    setAlternative((current) => ({ ...current, [key]: value }));
    clearErrors((errorKey) => errorKey === `alt.${key === "powerUnit" ? "power" : key}`);
  };

  const toggleMeasure = (type: SimulationMeasureType, enabled: boolean) => {
    setDrafts((current) => ({ ...current, [type]: { ...current[type], enabled } }));
    clearErrors((key) => key === `m.${type}` || key.startsWith(`m.${type}.`));
  };

  const changeMeasureField = (type: SimulationMeasureType, key: MeasureFieldKey, value: string) => {
    setDrafts((current) => ({
      ...current,
      [type]: { ...current[type], values: { ...current[type].values, [key]: value } },
    }));
    clearErrors((errorKey) => errorKey === `m.${type}.${key}` || errorKey === `m.${type}`);
  };

  const changeMode = (next: SimulationMode) => {
    setMode(next);
    setFormError(null);
    clearErrors((key) => key.startsWith("m.") || key.startsWith("alt."));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    setFlash(null);
    setRunError(null);
    setFormError(null);
    setSaveError(null);

    const baseCheck = validateBase(base, selection, currency, lang);
    const measureCheck =
      mode === "measures"
        ? validateMeasures(
            drafts,
            { powerW: baseCheck.value?.powerW, dailyHours: baseCheck.value?.dailyHours },
            currency,
            lang,
          )
        : null;
    const alternativeCheck = mode === "alternative" ? validateAlternative(alternative, lang) : null;
    const errors: FieldErrors = {
      ...baseCheck.errors,
      ...(measureCheck?.errors ?? {}),
      ...(alternativeCheck?.errors ?? {}),
    };
    const validBase = baseCheck.value;
    let prepared: PreparedRequest | null = null;
    if (validBase && Object.keys(errors).length === 0) {
      if (measureCheck) {
        prepared = { mode: "measures", body: { ...commonOf(validBase), measures: measureCheck.measures } };
      } else if (alternativeCheck?.value) {
        prepared = { mode: "alternative", body: { ...commonOf(validBase), alternative: alternativeCheck.value } };
      }
    }
    if (prepared === null || validBase === undefined) {
      setFieldErrors(errors);
      setFormError({ key: "validation.summary" });
      return;
    }
    setFieldErrors({});

    const equipment = selection.equipment;
    const context = {
      scope: data.scope,
      currency,
      equipment: equipment
        ? {
            id: equipment.id,
            name: equipment.name,
            installationId: equipment.installationId,
            installationName: selection.installation?.name ?? null,
          }
        : null,
      powerSource: selection.powerSource,
      readingsCount: selection.powerSource === "measured_mean" ? selection.observed?.count : undefined,
      syntheticReadings: selection.powerSource === "measured_mean" && selection.observed?.synthetic === true,
      hoursSource: selection.hoursSource,
      schedule: selection.hoursSource === "schedule" ? selection.schedule : null,
      tariffSource: validBase.tariffSource,
      carbonFactorSource: validBase.carbonFactorSource,
    };
    const nextName = t("simulation.save.defaultName", lang, { n: data.simulations.length + 1 });

    busyRef.current = true;
    setRunning(true);
    setRun(null); // only a fresh backend response is shown
    try {
      const response: unknown =
        prepared.mode === "measures"
          ? await SimulationAPI.scenario(prepared.body)
          : await SimulationAPI.compare(prepared.body);
      if (!isScenarioResult(response)) {
        throw new InvalidBackendResponse("Simulation response does not match ScenarioResult");
      }
      setRun({ ...context, mode: prepared.mode, request: prepared.body, result: response, savedId: null });
      setSaveName(nextName);
    } catch (error) {
      setRunError(describeError(error));
    } finally {
      busyRef.current = false;
      setRunning(false);
    }
  };

  const handleSave = () => {
    if (run === null || run.savedId !== null) return;
    const name = saveName.trim();
    if (name === "" || name.length > MAX_NAME_LENGTH) {
      setSaveError({ key: "simulation.validation.name", params: { max: MAX_NAME_LENGTH } });
      return;
    }
    setSaveError(null);
    const store = getScopedStore(run.scope);
    const id = newSimulationId(new Set(store.simulations.load().map((item) => item.id)));
    const record: SavedSimulation = {
      id,
      name,
      createdAt: new Date().toISOString(),
      mode: run.mode,
      ...(run.equipment
        ? {
            equipmentId: run.equipment.id,
            equipmentName: run.equipment.name,
            installationId: run.equipment.installationId,
            ...(run.equipment.installationName !== null ? { installationName: run.equipment.installationName } : {}),
          }
        : {}),
      powerSource: run.powerSource,
      ...(run.readingsCount !== undefined ? { readingsCount: run.readingsCount } : {}),
      hoursSource: run.hoursSource,
      currency: run.currency,
      tariffSource: run.tariffSource,
      carbonFactorSource: run.carbonFactorSource,
      request: run.request,
      result: run.result,
      dataSource: "simulated",
    };
    if (!store.simulations.add(record)) {
      setFlash({ type: "error", key: "simulation.save.failed" });
      return;
    }
    setRun({ ...run, savedId: id });
    setFlash({ type: "success", key: "simulation.save.done", params: { scope: run.scope } });
    setRevision((value) => value + 1);
  };

  const toggleCompare = (id: string) => {
    setCompareIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : current.length >= MAX_COMPARED
          ? current
          : [...current, id],
    );
  };

  const confirmDelete = (id: string) => {
    const deleted = getScopedStore(data.scope).simulations.delete(id);
    setPendingDeleteId(null);
    if (!deleted) {
      setFlash({ type: "error", key: "simulation.saved.delete.failed" });
      return;
    }
    setCompareIds((current) => current.filter((item) => item !== id));
    setRun((current) => (current !== null && current.savedId === id ? { ...current, savedId: null } : current));
    setFlash({ type: "success", key: "simulation.saved.delete.done" });
    setRevision((value) => value + 1);
  };

  const powerSourceOptions: Array<{ value: SimulationPowerSource; label: string }> = [];
  if (selection.observed) {
    powerSourceOptions.push({
      value: "measured_mean",
      label: t("simulation.base.powerSource.measured_mean", lang, { count: selection.observed.count }),
    });
  }
  if (selection.nominalW !== null) {
    powerSourceOptions.push({ value: "nominal", label: t("simulation.base.powerSource.nominal", lang) });
  }
  powerSourceOptions.push({ value: "manual", label: t("simulation.base.powerSource.manual", lang) });

  return (
    <div className="min-w-0 space-y-6">
      {data.scope === "demo" && (
        <Notice type="info" title={t("demo.scopeTitle", lang)}>
          {t("simulation.demo.notice", lang)}
        </Notice>
      )}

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
            <Icon name="simulation" size={26} />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight break-words sm:text-3xl" style={{ color: colors.textPrimary }}>
              {t("simulation.title", lang)}
            </h1>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
              {t("simulation.subtitle", lang)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <ProjectedBadges lang={lang} />
        </div>
      </header>

      {flash && (
        <div role="status">
          <Notice type={flash.type === "success" ? "success" : "error"} title={t(flash.key, lang, flash.params)} />
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <SectionCard
          icon="equipment"
          step={{ n: 1, lang }}
          title={t("simulation.base.title", lang)}
          subtitle={t("simulation.base.subtitle", lang)}
        >
          <div className="space-y-5">
            <div className="space-y-2">
              <Select
                label={t("simulation.base.equipment", lang)}
                aria-label={t("simulation.base.equipment", lang)}
                value={selection.equipment?.id ?? ""}
                onChange={(event) => changeEquipment(event.target.value)}
                options={equipmentOptions}
                disabled={running}
                style={DARK_FIELD_STYLE}
              />
              {data.equipment.length === 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-xs" style={{ color: MUTED }}>
                    {t("simulation.base.noEquipment", lang)}
                  </p>
                  <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/equipment")}>
                    {t("simulation.base.goToEquipment", lang)}
                  </Button>
                </div>
              )}
            </div>

            {selection.equipment && <ObservedPanel selection={selection} lang={lang} />}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                {selection.equipment && (
                  <Select
                    label={t("simulation.base.powerSource", lang)}
                    aria-label={t("simulation.base.powerSource", lang)}
                    value={selection.powerSource}
                    onChange={(event) => changePowerSource(event.target.value)}
                    options={powerSourceOptions}
                    disabled={running}
                    style={DARK_FIELD_STYLE}
                  />
                )}
                {selection.powerSource === "manual" ? (
                  <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
                    <Input
                      {...numberInput}
                      label={t("simulation.base.power", lang)}
                      aria-label={t("simulation.base.power", lang)}
                      value={base.power}
                      onChange={(event) => updateBase("power", event.target.value)}
                      placeholder={base.powerUnit === "kW" ? "4.5" : "4500"}
                      error={fieldError("base.power")}
                      hint={t("simulation.base.powerHint", lang)}
                    />
                    <Select
                      label={t("simulation.base.powerUnit", lang)}
                      aria-label={t("simulation.base.powerUnit", lang)}
                      value={base.powerUnit}
                      onChange={(event) => updateBase("powerUnit", event.target.value === "kW" ? "kW" : "W")}
                      options={[
                        { value: "W", label: "W" },
                        { value: "kW", label: "kW" },
                      ]}
                      disabled={running}
                      style={DARK_FIELD_STYLE}
                    />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span style={{ color: MUTED }}>{t("simulation.base.powerUsed", lang)}:</span>
                      <span className="font-mono" style={{ color: colors.textPrimary }}>
                        {derivedPowerW !== null ? formatPower(derivedPowerW, lang) : "—"}
                      </span>
                      <Badge tone={selection.powerSource === "measured_mean" ? "observed" : "neutral"}>
                        {t(
                          selection.powerSource === "measured_mean" ? "simulation.badge.observed" : "simulation.badge.nominal",
                          lang,
                        )}
                      </Badge>
                    </p>
                    {fieldError("base.power") && <p className="text-sm text-red-400">{fieldError("base.power")}</p>}
                    {selection.powerSource === "nominal" && (
                      <p className="text-xs" style={{ color: MUTED }}>
                        {t("simulation.base.nominalNote", lang)}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {selection.equipment && selection.schedule && (
                  <Select
                    label={t("simulation.base.hoursSource", lang)}
                    aria-label={t("simulation.base.hoursSource", lang)}
                    value={selection.hoursSource}
                    onChange={(event) => changeHoursSource(event.target.value)}
                    options={[
                      {
                        value: "schedule",
                        label: t("simulation.base.hoursSource.schedule", lang, {
                          average: formatQuantity(selection.schedule.averagePerDay, lang),
                        }),
                      },
                      { value: "manual", label: t("simulation.base.hoursSource.manual", lang) },
                    ]}
                    disabled={running}
                    style={DARK_FIELD_STYLE}
                  />
                )}
                {selection.hoursSource === "manual" || !selection.schedule ? (
                  <Input
                    {...numberInput}
                    max={MAX_HOURS_PER_DAY}
                    label={t("simulation.base.hours", lang)}
                    aria-label={t("simulation.base.hours", lang)}
                    value={base.hours}
                    onChange={(event) => updateBase("hours", event.target.value)}
                    placeholder="8"
                    error={fieldError("base.hours")}
                    hint={t("simulation.base.hoursHint", lang)}
                  />
                ) : (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span style={{ color: MUTED }}>{t("simulation.base.hoursUsed", lang)}:</span>
                    <span className="font-mono" style={{ color: colors.textPrimary }}>
                      {t("simulation.unit.hoursPerDay", lang, {
                        value: formatQuantity(selection.schedule.averagePerDay, lang),
                      })}
                    </span>
                    <Badge tone="neutral">{t("simulation.badge.declared", lang)}</Badge>
                  </p>
                )}
              </div>

              <Input
                {...numberInput}
                step="1"
                min="1"
                max={MAX_PERIOD_DAYS}
                label={t("simulation.base.period", lang)}
                aria-label={t("simulation.base.period", lang)}
                value={base.periodDays}
                onChange={(event) => updateBase("periodDays", event.target.value)}
                placeholder="365"
                error={fieldError("base.periodDays")}
                hint={t("simulation.base.periodHint", lang, { max: formatQuantity(MAX_PERIOD_DAYS, lang) })}
              />
              <div className="hidden md:block" />

              <div className="space-y-2">
                <Input
                  {...numberInput}
                  label={t("simulation.base.tariff", lang, { currency })}
                  aria-label={t("simulation.base.tariff", lang, { currency })}
                  value={tariffText}
                  onChange={(event) => updateBase("tariff", event.target.value)}
                  error={fieldError("base.tariff")}
                  hint={t("simulation.base.tariffHint", lang, {
                    max: formatQuantity(MAX_PRICE_PER_KWH, lang),
                    currency,
                  })}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <SourceBadge source={tariffSource} lang={lang} />
                  {base.tariff !== null && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => updateBase("tariff", null)}>
                      {t("simulation.base.useReference", lang)}
                    </Button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Input
                  {...numberInput}
                  label={t("simulation.base.carbonFactor", lang)}
                  aria-label={t("simulation.base.carbonFactor", lang)}
                  value={carbonText}
                  onChange={(event) => updateBase("carbonFactor", event.target.value)}
                  error={fieldError("base.carbonFactor")}
                  hint={t("simulation.base.carbonFactorHint", lang)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <SourceBadge source={carbonSource} lang={lang} />
                  {base.carbonFactor !== null && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => updateBase("carbonFactor", null)}>
                      {t("simulation.base.useReference", lang)}
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <Notice type="info">{t("simulation.base.currencyNote", lang, { currency })}</Notice>
            {usesExample && (
              <Notice type="warning">
                <div className="flex flex-wrap items-center gap-3">
                  <span>{t("simulation.base.exampleNote", lang)}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/settings")}>
                    {t("common.goToSettings", lang)}
                  </Button>
                </div>
              </Notice>
            )}
          </div>
        </SectionCard>

        <SectionCard
          icon="sparkles"
          step={{ n: 2, lang }}
          title={t("simulation.alt.title", lang)}
          subtitle={t("simulation.alt.subtitle", lang)}
          badges={<Badge tone="simulated">{t("simulation.badge.simulated", lang)}</Badge>}
        >
          <div className="space-y-4">
            <div role="group" aria-label={t("simulation.mode.aria", lang)} className="flex flex-wrap gap-2">
              {(["measures", "alternative"] as const).map((option) => {
                const active = mode === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => changeMode(option)}
                    disabled={running}
                    className="rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                    style={{
                      background: active ? "rgba(16, 185, 129, 0.15)" : "transparent",
                      color: active ? colors.emeraldLight : colors.textSecondary,
                      border: `1px solid ${active ? colors.emerald : "rgba(255, 255, 255, 0.1)"}`,
                    }}
                  >
                    {t(`simulation.mode.${option}`, lang)}
                  </button>
                );
              })}
            </div>
            <p className="text-xs" style={{ color: MUTED }}>
              {t(mode === "measures" ? "simulation.mode.measuresHint" : "simulation.mode.alternativeHint", lang)}
            </p>

            {mode === "measures" ? (
              <div className="space-y-3">
                <p className="text-sm" style={{ color: colors.textSecondary }}>
                  {t("simulation.measures.hint", lang)}
                </p>
                {incompatible && <Notice type="warning">{t("simulation.measures.incompatible", lang)}</Notice>}
                {noMeasures && (
                  <p className="text-xs" style={{ color: MUTED }}>
                    {t("simulation.measures.none", lang)}
                  </p>
                )}
                <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
                  {MEASURE_TYPES.map((type, index) => (
                    <MeasureEditor
                      key={type}
                      order={index + 1}
                      type={type}
                      draft={drafts[type]}
                      currency={currency}
                      lang={lang}
                      disabled={running}
                      fieldError={fieldError}
                      onToggle={toggleMeasure}
                      onChange={changeMeasureField}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
                  <Input
                    {...numberInput}
                    label={t("simulation.alt.power", lang)}
                    aria-label={t("simulation.alt.power", lang)}
                    value={alternative.power}
                    onChange={(event) => updateAlternative("power", event.target.value)}
                    placeholder={alternative.powerUnit === "kW" ? "3.2" : "3200"}
                    error={fieldError("alt.power")}
                  />
                  <Select
                    label={t("simulation.base.powerUnit", lang)}
                    aria-label={t("simulation.base.powerUnit", lang)}
                    value={alternative.powerUnit}
                    onChange={(event) => updateAlternative("powerUnit", event.target.value === "kW" ? "kW" : "W")}
                    options={[
                      { value: "W", label: "W" },
                      { value: "kW", label: "kW" },
                    ]}
                    disabled={running}
                    style={DARK_FIELD_STYLE}
                  />
                </div>
                <Input
                  {...numberInput}
                  max={MAX_HOURS_PER_DAY}
                  label={t("simulation.alt.hours", lang)}
                  aria-label={t("simulation.alt.hours", lang)}
                  value={alternative.hours}
                  onChange={(event) => updateAlternative("hours", event.target.value)}
                  placeholder="6"
                  error={fieldError("alt.hours")}
                  hint={t("simulation.base.hoursHint", lang)}
                />
                <p className="text-xs md:col-span-2" style={{ color: MUTED }}>
                  {t("simulation.alt.higherNote", lang)}
                </p>
              </div>
            )}
          </div>
        </SectionCard>

        <Card>
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <StepPill step={3} lang={lang} />
                <ProjectedBadges lang={lang} />
              </div>
              <Button type="submit" disabled={running} className="w-full sm:w-auto">
                <Icon name="simulation" size={18} />
                {running ? t("simulation.running", lang) : t("simulation.run", lang)}
              </Button>
            </div>
            {formError && (
              <div role="alert">
                <Notice type="warning" title={t(formError.key, lang, formError.params)} />
              </div>
            )}
            {runError && <ErrorPanel error={runError} lang={lang} />}
            {running && (
              <LoadingState label={t("simulation.running", lang).replace(/[.…]+$/, "")} variant="card" />
            )}
          </div>
        </Card>
      </form>

      {run && (
        <ResultView
          run={run}
          lang={lang}
          saveName={saveName}
          saveError={saveError}
          onSaveNameChange={(value) => {
            setSaveName(value);
            setSaveError(null);
          }}
          onSave={handleSave}
        />
      )}

      <SectionCard
        icon="save"
        title={t("simulation.saved.title", lang)}
        subtitle={t("simulation.saved.subtitle", lang, { scope: data.scope, max: MAX_COMPARED })}
      >
        <div className="space-y-3">
          {compareIds.length >= MAX_COMPARED && (
            <p className="text-xs" style={{ color: MUTED }}>
              {t("simulation.saved.maxReached", lang, { max: MAX_COMPARED })}
            </p>
          )}
          <SavedList
            simulations={savedNewestFirst}
            equipmentIds={equipmentIds}
            compareIds={compareIds}
            pendingDeleteId={pendingDeleteId}
            lang={lang}
            onToggleCompare={toggleCompare}
            onAskDelete={(id) => {
              setPendingDeleteId(id);
              setFlash(null);
            }}
            onConfirmDelete={confirmDelete}
            onCancelDelete={() => setPendingDeleteId(null)}
          />
        </div>
      </SectionCard>

      <SectionCard
        icon="reports"
        title={t("simulation.compare.title", lang)}
        subtitle={t("simulation.compare.subtitle", lang)}
        badges={<ProjectedBadges lang={lang} />}
      >
        {compared.length >= 2 ? (
          <CompareTable simulations={compared} equipmentIds={equipmentIds} lang={lang} />
        ) : (
          <p className="py-4 text-center text-sm" style={{ color: MUTED }}>
            {t("simulation.compare.needTwo", lang)}
          </p>
        )}
      </SectionCard>
    </div>
  );
}
