"use client";

/**
 * ENERGIAVIVA AI - Optimizer page ("Optimizador de medidas"), task 8.4.
 *
 * Backend contract (Req 12.1-12.7; backend/app/models/schemas_optimization.py)
 * - POST /api/optimization/optimize receives the Simulator base scenario, 1 to
 *   10 candidate measures (a SimulationMeasure with a required investment),
 *   the objective and the constraints. It evaluates the 2^N − 1 non-empty
 *   combinations with the Simulator and answers HTTP 200 also when nothing is
 *   feasible (`status: "no_feasible_solution"`, Req 12.5).
 * - Every figure in the results is read from the backend response after a
 *   structural check (isOptimizeResult); the page computes none of them. The
 *   best result holds within the evaluated set only, never as a global
 *   optimum (Req 12.7), and the page says so.
 *
 * Base scenario
 * - Same rules as SimulationPage (its helpers are not exported, so the minimum
 *   is copied here): equipment of the active scope with its measured mean or
 *   nominal power, hours from its declared schedule or typed, the period, and
 *   the tariff and emission factor from resolveTariff / resolveCarbonFactor,
 *   labelled when they are example values (Req 3.6).
 *
 * Storage (Req 14.1)
 * - A scenario can be sent to the saved simulations of the active scope: the
 *   page calls POST /api/simulation/scenario with the chosen measures and
 *   stores that Simulator response, exactly like the Simulation page does.
 *
 * Hydration
 * - Storage is read only in the browser (useSyncExternalStore + useMemo) and
 *   read again after each change through a revision counter; no effect sets
 *   state.
 */

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Input, Select } from "@/components/Input";
import { PROVENANCE_STYLE, chartLocale } from "@/components/charts";
import { ChartCanvas, ChartFrame, ChartTooltip } from "@/components/charts/ChartFrame";
import type { LegendItem, TooltipInfo } from "@/components/charts/ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  BAR_RADIUS,
  CHART_MARGIN,
  TOOLTIP_WRAPPER_STYLE,
  axisTitle,
  chartColors,
  formatCompact,
} from "@/components/charts/theme";
import { usePrefersReducedMotion } from "@/components/charts/useReducedMotion";
import { CountUp, ElectricBorder, SpotlightCard } from "@/components/effects";
import { ScanlineLoader, ShimmerSkeleton } from "@/components/effects/extra";
import { Table } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import {
  SettingsStorage,
  getActiveScope,
  getScopedStore,
  isScenarioResult,
  resolveCarbonFactor,
  resolveTariff,
} from "@/lib/storage";
import type { DataScope, ResolvedValue } from "@/lib/storage";
import { API_BASE, APIError, OptimizationAPI, SimulationAPI } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { TranslationParams } from "@/lib/i18n";
import { tOpt } from "@/lib/i18n/optimizer";
import type { OptimizerKey, OptimizerParams } from "@/lib/i18n/optimizer";
import { tV8 } from "@/lib/i18n/v8";
import { colors } from "@/lib/effects";
import type {
  EnergyReading,
  Equipment,
  InfeasibilityCode,
  Installation,
  Language,
  OptimizationCandidate,
  OptimizationConstraints,
  OptimizationObjective,
  OptimizationScenario,
  OptimizeRequest,
  OptimizeResult,
  RankedCombination,
  SavedSimulation,
  ScenarioRequest,
  SimulationHoursSource,
  SimulationMeasure,
  SimulationMeasureType,
  SimulationPowerSource,
  SimulationReferenceSource,
} from "@/lib/types";

// ============================================================================
// Limits (same bounds as schemas_simulation.py / schemas_optimization.py)
// ============================================================================

const MAX_POWER_W = 1_000_000_000;
const MAX_HOURS_PER_DAY = 24;
const MAX_PERIOD_DAYS = 3650;
const MAX_PRICE_PER_KWH = 10_000;
const MAX_INVESTMENT = 1_000_000_000_000;
const MAX_CURRENT_A = 100_000;
const MAX_RESISTANCE_OHM = 1_000_000;
const MAX_KWP = 1_000_000;
const MAX_PEAK_REDUCTION_KW = MAX_POWER_W / 1000;
const MAX_DAILY_CHARGE = 1_000_000_000;
const MAX_EMISSION_FACTOR = 10;
/** MAX_CANDIDATES of app.services.optimization. */
const MAX_CANDIDATES = 10;
/** MAX_BUDGET_USD: 10 candidates × 1e12. */
const MAX_BUDGET = MAX_CANDIDATES * MAX_INVESTMENT;
/** MAX_PAYBACK_LIMIT_YEARS. */
const MAX_PAYBACK_YEARS = 100;

const DEFAULT_PERIOD_DAYS = "365";
/** Longest name of a saved simulation, characters (as in SimulationPage). */
const MAX_NAME_LENGTH = 80;
/** Ranking rows shown before "show all". */
const RANKING_PREVIEW_ROWS = 25;
/** Combinations drawn in the chart, in ranking order. */
const CHART_MAX_BARS = 20;
/** Infeasible combinations listed in the details. */
const INFEASIBLE_PREVIEW = 30;

const BACKEND_START_COMMANDS = [
  "cd backend",
  ".\\venv\\Scripts\\python.exe -m uvicorn app.main:app --reload",
];

const DARK_FIELD_STYLE = { color: colors.textPrimary, colorScheme: "dark" } as const;

/**
 * V8: secondary text colour with AA contrast (>= 4.5:1) on the card surfaces.
 * The shared `textMuted` token (#737373) stays under 4.5:1, so this page uses MUTED.
 */
const MUTED = "#9aa4af";

// ============================================================================
// Measures (fields and ranges of the Simulator)
// ============================================================================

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

type MeasureFieldKey = Exclude<keyof SimulationMeasure, "type">;

const PF_LOSS_FIELDS: readonly MeasureFieldKey[] = [
  "current_power_factor",
  "target_power_factor",
  "current_a",
  "resistance_ohm",
];

interface MeasureFieldSpec {
  key: MeasureFieldKey;
  labelKey: string;
  required: boolean;
  lower: "positive" | "nonNegative";
  max: number;
  maxUnit: string;
  placeholder: string;
  hintKey?: string;
}

/** Technical fields of each measure; the investment is added to every candidate as a required field. */
const MEASURE_FIELDS: Record<SimulationMeasureType, readonly MeasureFieldSpec[]> = {
  reduce_hours: [
    { key: "value", labelKey: "simulation.field.hoursReduction", required: true, lower: "nonNegative", max: MAX_HOURS_PER_DAY, maxUnit: "h", placeholder: "2", hintKey: "simulation.field.hoursReductionHint" },
  ],
  reduce_power: [
    { key: "value", labelKey: "simulation.field.powerReduction", required: true, lower: "nonNegative", max: MAX_POWER_W, maxUnit: "W", placeholder: "500", hintKey: "simulation.field.powerReductionHint" },
  ],
  replace_equipment: [
    { key: "new_power_w", labelKey: "simulation.field.newPower", required: true, lower: "nonNegative", max: MAX_POWER_W, maxUnit: "W", placeholder: "3000", hintKey: "simulation.field.newPowerHint" },
    { key: "current_efficiency", labelKey: "simulation.field.currentEfficiency", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.85" },
    { key: "new_efficiency", labelKey: "simulation.field.newEfficiency", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.93" },
  ],
  improve_efficiency: [
    { key: "current_efficiency", labelKey: "simulation.field.currentEfficiency", required: true, lower: "positive", max: 1, maxUnit: "", placeholder: "0.85" },
    { key: "new_efficiency", labelKey: "simulation.field.newEfficiency", required: true, lower: "positive", max: 1, maxUnit: "", placeholder: "0.92" },
  ],
  change_schedule: [
    { key: "value", labelKey: "simulation.field.shiftedFraction", required: false, lower: "nonNegative", max: 1, maxUnit: "", placeholder: "0.3" },
    { key: "peak_price_usd_kwh", labelKey: "simulation.field.peakPrice", required: false, lower: "nonNegative", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.18" },
    { key: "offpeak_price_usd_kwh", labelKey: "simulation.field.offpeakPrice", required: false, lower: "nonNegative", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.09" },
  ],
  change_tariff: [
    { key: "tariff_usd_kwh", labelKey: "simulation.field.newTariff", required: true, lower: "positive", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.10" },
  ],
  optimize_load: [
    { key: "peak_reduction_kw", labelKey: "simulation.field.peakReduction", required: false, lower: "nonNegative", max: MAX_PEAK_REDUCTION_KW, maxUnit: "kW", placeholder: "5" },
    { key: "demand_charge_usd_per_kw_day", labelKey: "simulation.field.demandCharge", required: false, lower: "nonNegative", max: MAX_DAILY_CHARGE, maxUnit: "{currency}/kW", placeholder: "0.4" },
  ],
  power_factor_correction: [
    { key: "reactive_penalty_usd_per_day", labelKey: "simulation.field.reactivePenalty", required: false, lower: "nonNegative", max: MAX_DAILY_CHARGE, maxUnit: "{currency}", placeholder: "2" },
    { key: "current_power_factor", labelKey: "simulation.field.currentPowerFactor", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.78" },
    { key: "target_power_factor", labelKey: "simulation.field.targetPowerFactor", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.95" },
    { key: "current_a", labelKey: "simulation.field.current", required: false, lower: "nonNegative", max: MAX_CURRENT_A, maxUnit: "A", placeholder: "40" },
    { key: "resistance_ohm", labelKey: "simulation.field.resistance", required: false, lower: "nonNegative", max: MAX_RESISTANCE_OHM, maxUnit: "Ω", placeholder: "0.05" },
  ],
  add_renewable: [
    { key: "kwp", labelKey: "simulation.field.kwp", required: false, lower: "nonNegative", max: MAX_KWP, maxUnit: "kWp", placeholder: "5", hintKey: "simulation.field.kwpHint" },
    { key: "peak_sun_hours", labelKey: "simulation.field.peakSunHours", required: false, lower: "nonNegative", max: MAX_HOURS_PER_DAY, maxUnit: "h", placeholder: "4.5" },
    { key: "performance_ratio", labelKey: "simulation.field.performanceRatio", required: false, lower: "positive", max: 1, maxUnit: "", placeholder: "0.8" },
    { key: "export_price_usd_kwh", labelKey: "simulation.field.exportPrice", required: false, lower: "nonNegative", max: MAX_PRICE_PER_KWH, maxUnit: "{currency}/kWh", placeholder: "0.05" },
  ],
};

const OBJECTIVES: readonly OptimizationObjective[] = ["energy", "cost", "emissions"];
const OBJECTIVE_ICONS: Record<OptimizationObjective, IconName> = { energy: "bolt", cost: "coin", emissions: "leaf" };

type ScenarioKey = "conservative" | "balanced" | "max_savings";
const SCENARIO_KEYS: readonly ScenarioKey[] = ["conservative", "balanced", "max_savings"];
const SCENARIO_ICONS: Record<ScenarioKey, IconName> = { conservative: "check", balanced: "optimizer", max_savings: "sparkles" };

const REASON_CODES: readonly InfeasibilityCode[] = [
  "simulator_rejected",
  "non_finite_result",
  "over_budget",
  "too_many_measures",
  "below_min_daily_hours",
  "below_min_power",
  "payback_undefined",
  "payback_too_long",
];

// ============================================================================
// Types
// ============================================================================

type PowerUnit = "W" | "kW";

interface CandidateDraft {
  /** Stable key of the row (not sent). */
  uid: number;
  type: SimulationMeasureType;
  /** Raw text of each field, investment included. */
  values: Partial<Record<MeasureFieldKey, string>>;
}

interface BaseForm {
  equipmentId: string | null;
  powerSource: SimulationPowerSource | null;
  power: string;
  powerUnit: PowerUnit;
  hoursSource: SimulationHoursSource | null;
  hours: string;
  periodDays: string;
  tariff: string | null;
  carbonFactor: string | null;
}

interface ConstraintsForm {
  budget: string;
  minDailyHours: string;
  minPower: string;
  maxMeasures: string;
  maxPayback: string;
}

/** A translation: `scope` "app" uses lib/i18n.ts, "opt" uses lib/i18n/optimizer.ts. */
type Message =
  | { scope: "app"; key: string; params?: TranslationParams }
  | { scope: "opt"; key: OptimizerKey; params?: OptimizerParams };

type FieldErrors = Record<string, Message>;

type ErrorInfo = Message & { detail?: string; backendHint: boolean };

type FlashMessage = Message & { type: "success" | "error" };

interface ObservedPower {
  meanW: number;
  count: number;
  synthetic: boolean;
}

interface ScheduleHours {
  perOperatingDay: number;
  daysPerWeek: number;
  averagePerDay: number;
}

interface ReferencePair {
  tariff: ResolvedValue;
  carbonFactor: ResolvedValue;
}

interface PageData {
  revision: number;
  scope: DataScope;
  installations: Installation[];
  equipment: Equipment[];
  observed: Record<string, ObservedPower | null>;
  currency: string;
  references: Record<string, ReferencePair>;
  defaultReferences: ReferencePair;
}

interface BaseSelection {
  equipment: Equipment | null;
  installation: Installation | null;
  observed: ObservedPower | null;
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

/** The last optimisation: what was sent, the backend answer and the origin of the base. */
interface RunRecord {
  scope: DataScope;
  currency: string;
  request: OptimizeRequest;
  result: OptimizeResult;
  equipment: { id: string; name: string; installationId: string; installationName: string | null } | null;
  powerSource: SimulationPowerSource;
  readingsCount?: number;
  hoursSource: SimulationHoursSource;
  tariffSource: SimulationReferenceSource;
  carbonFactorSource: SimulationReferenceSource;
  /** Saved simulation id per scenario sent to the Simulation page. */
  saved: Partial<Record<ScenarioKey, string>>;
}

type SortKey = "position" | "measures" | "savings" | "investment" | "payback" | "perUnit";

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

const INITIAL_CONSTRAINTS: ConstraintsForm = {
  budget: "",
  minDailyHours: "",
  minPower: "",
  maxMeasures: "",
  maxPayback: "",
};

const app = (key: string, params?: TranslationParams): Message => ({ scope: "app", key, params });
const opt = (key: OptimizerKey, params?: OptimizerParams): Message => ({ scope: "opt", key, params });

function translate(message: Message, lang: Language): string {
  return message.scope === "opt" ? tOpt(message.key, lang, message.params) : t(message.key, lang, message.params);
}

// ============================================================================
// Browser detection without effects
// ============================================================================

const subscribeToNothing = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

function useIsBrowser(): boolean {
  return useSyncExternalStore(subscribeToNothing, getBrowserSnapshot, getServerSnapshot);
}

// ============================================================================
// Formatting
// ============================================================================

function formatQuantity(value: number, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 4 }
      : { maximumFractionDigits: abs >= 100 ? 1 : 3 };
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

function formatPower(powerW: number, lang: Language): string {
  return Math.abs(powerW) >= 1000
    ? `${formatQuantity(powerW / 1000, lang)} kW`
    : `${formatQuantity(powerW, lang)} W`;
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

/** Unit of the objective: the backend's "USD" label means the configured currency. */
function objectiveUnit(objective: OptimizationObjective, currency: string): string {
  return objective === "energy" ? "kWh" : objective === "cost" ? currency : "kg CO₂";
}

function formatObjective(value: number, objective: OptimizationObjective, currency: string, lang: Language): string {
  return objective === "cost"
    ? formatMoney(value, currency, lang)
    : `${formatQuantity(value, lang)} ${objectiveUnit(objective, currency)}`;
}

function paybackText(years: number | null, lang: Language): string {
  return years === null
    ? tOpt("scenario.paybackNa", lang)
    : tOpt("scenario.paybackValue", lang, { value: formatQuantity(years, lang) });
}

/** "C2 · Reducir horas" for candidate index 1. */
function candidateLabel(index: number, type: string, lang: Language): string {
  return `C${index + 1} · ${measureName(type, lang)}`;
}

function combinationLabel(indices: readonly number[], types: readonly string[], lang: Language): string {
  return indices.map((index, position) => candidateLabel(index, types[position] ?? "", lang)).join(" + ");
}

// ============================================================================
// Parsing and validation (Req 19.1)
// ============================================================================

type ParsedNumber =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "infinite" }
  | { kind: "ok"; value: number };

const NUMBER_PATTERN = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;

function parseNumber(raw: string): ParsedNumber {
  const text = raw.trim();
  if (text === "") return { kind: "empty" };
  if (!NUMBER_PATTERN.test(text)) return { kind: "invalid" };
  const value = Number(text.replace(",", "."));
  if (Number.isNaN(value)) return { kind: "invalid" };
  if (!Number.isFinite(value)) return { kind: "infinite" };
  return { kind: "ok", value };
}

function toWatts(value: number, unit: PowerUnit): number {
  return unit === "kW" ? Math.round(value * 1_000_000_000) / 1_000_000 : value;
}

interface NumberRule {
  required: boolean;
  lower: "positive" | "nonNegative";
  max?: number;
  maxLabel?: string;
  integer?: boolean;
}

interface NumberCheck {
  value?: number;
  error?: Message;
}

function checkNumber(raw: string, rule: NumberRule): NumberCheck {
  const parsed = parseNumber(raw);
  if (parsed.kind === "empty") return rule.required ? { error: app("validation.required") } : {};
  if (parsed.kind === "invalid") return { error: app("validation.number") };
  if (parsed.kind === "infinite") return { error: app("validation.finite") };
  const { value } = parsed;
  if (rule.lower === "positive" ? value <= 0 : value < 0) {
    return { error: app(rule.lower === "positive" ? "validation.positive" : "validation.nonNegative") };
  }
  if (rule.integer === true && !Number.isInteger(value)) return { error: app("simulation.validation.integer") };
  if (rule.max !== undefined && value > rule.max) {
    return { error: app("validation.max", { max: rule.maxLabel ?? String(rule.max) }) };
  }
  return { value };
}

function limitLabel(max: number, unit: string, lang: Language): string {
  return unit === "" ? formatQuantity(max, lang) : `${formatQuantity(max, lang)} ${unit}`;
}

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
    else errors["base.power"] = app("simulation.validation.noReadings");
  } else if (selection.powerSource === "nominal") {
    if (selection.nominalW !== null) powerW = selection.nominalW;
    else errors["base.power"] = app("simulation.validation.noNominal");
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
      if (watts <= 0) errors["base.power"] = app("validation.positive");
      else powerW = watts;
    }
  }
  if (powerW !== undefined && powerW > MAX_POWER_W) {
    errors["base.power"] = app("validation.max", { max: limitLabel(MAX_POWER_W, "W", lang) });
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

/**
 * Checks each candidate on its own, with the ranges of the schema, the
 * required investment and the single-measure rules of the Simulator (no
 * replacement above the base power, no reduction above the base, efficiencies
 * and power factors that do not get worse, off-peak not above peak, the four
 * I²R values together). Rules that depend on the combination (for example a
 * power reduction after a replacement) are left to the backend, which marks
 * such combinations "simulator_rejected".
 */
function validateCandidates(
  drafts: readonly CandidateDraft[],
  base: { powerW?: number; dailyHours?: number },
  currency: string,
  lang: Language,
): { candidates: OptimizationCandidate[]; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const candidates: OptimizationCandidate[] = [];

  for (const draft of drafts) {
    const prefix = `c.${draft.uid}`;
    const values: Partial<Record<MeasureFieldKey, number>> = {};
    for (const spec of MEASURE_FIELDS[draft.type]) {
      const check = checkNumber(draft.values[spec.key] ?? "", {
        required: spec.required,
        lower: spec.lower,
        max: spec.max,
        maxLabel: limitLabel(spec.max, spec.maxUnit.replace("{currency}", currency), lang),
      });
      if (check.error) errors[`${prefix}.${spec.key}`] = check.error;
      else if (check.value !== undefined) values[spec.key] = check.value;
    }
    const investment = checkNumber(draft.values.investment_usd ?? "", {
      required: true,
      lower: "nonNegative",
      max: MAX_INVESTMENT,
      maxLabel: limitLabel(MAX_INVESTMENT, currency, lang),
    });
    if (investment.error) errors[`${prefix}.investment_usd`] = investment.error;

    const setError = (key: string, message: Message) => {
      if (errors[key] === undefined) errors[key] = message;
    };
    const typed = (key: MeasureFieldKey) => (draft.values[key] ?? "").trim() !== "";

    if (draft.type === "replace_equipment" || draft.type === "improve_efficiency") {
      const current = values.current_efficiency;
      const next = values.new_efficiency;
      if (current !== undefined && next !== undefined && next < current) {
        setError(`${prefix}.new_efficiency`, app("simulation.validation.efficiencyLower"));
      }
    }
    if (draft.type === "replace_equipment") {
      const newPower = values.new_power_w;
      if (newPower !== undefined && base.powerW !== undefined && newPower > base.powerW) {
        setError(`${prefix}.new_power_w`, app("simulation.validation.newPowerAboveBase", { value: formatPower(base.powerW, lang) }));
      }
      if (typed("current_efficiency") !== typed("new_efficiency")) {
        setError(prefix, app("simulation.validation.efficiencyPair"));
      }
    }
    if (draft.type === "reduce_hours") {
      const reduction = values.value;
      if (reduction !== undefined && base.dailyHours !== undefined && reduction > base.dailyHours) {
        setError(`${prefix}.value`, app("simulation.validation.reductionAboveHours", { value: formatQuantity(base.dailyHours, lang) }));
      }
    }
    if (draft.type === "reduce_power") {
      const reduction = values.value;
      if (reduction !== undefined && base.powerW !== undefined && reduction > base.powerW) {
        setError(`${prefix}.value`, app("simulation.validation.reductionAbovePower", { value: formatPower(base.powerW, lang) }));
      }
    }
    if (draft.type === "change_schedule") {
      const peak = values.peak_price_usd_kwh;
      const offpeak = values.offpeak_price_usd_kwh;
      if (peak !== undefined && offpeak !== undefined && offpeak > peak) {
        setError(`${prefix}.offpeak_price_usd_kwh`, app("simulation.validation.offpeakAbovePeak"));
      }
    }
    if (draft.type === "power_factor_correction") {
      const current = values.current_power_factor;
      const target = values.target_power_factor;
      if (current !== undefined && target !== undefined && target < current) {
        setError(`${prefix}.target_power_factor`, app("simulation.validation.pfTargetLower"));
      }
      const typedLoss = PF_LOSS_FIELDS.filter((key) => typed(key)).length;
      if (typedLoss > 0 && typedLoss < PF_LOSS_FIELDS.length) {
        setError(prefix, app("simulation.validation.pfLossGroup"));
      }
    }

    if (investment.value !== undefined) {
      candidates.push({ type: draft.type, ...values, investment_usd: investment.value });
    }
  }
  return { candidates, errors };
}

function validateConstraints(form: ConstraintsForm, currency: string, lang: Language): {
  value?: OptimizationConstraints;
  errors: FieldErrors;
} {
  const errors: FieldErrors = {};
  const budget = checkNumber(form.budget, {
    required: true,
    lower: "nonNegative",
    max: MAX_BUDGET,
    maxLabel: limitLabel(MAX_BUDGET, currency, lang),
  });
  if (budget.error) errors["k.budget"] = budget.error;
  const hours = checkNumber(form.minDailyHours, {
    required: false,
    lower: "nonNegative",
    max: MAX_HOURS_PER_DAY,
    maxLabel: limitLabel(MAX_HOURS_PER_DAY, "h", lang),
  });
  if (hours.error) errors["k.minDailyHours"] = hours.error;
  const power = checkNumber(form.minPower, {
    required: false,
    lower: "nonNegative",
    max: MAX_POWER_W,
    maxLabel: limitLabel(MAX_POWER_W, "W", lang),
  });
  if (power.error) errors["k.minPower"] = power.error;
  const measures = checkNumber(form.maxMeasures, {
    required: false,
    lower: "positive",
    integer: true,
    max: MAX_CANDIDATES,
    maxLabel: String(MAX_CANDIDATES),
  });
  if (measures.error) errors["k.maxMeasures"] = measures.error;
  const payback = checkNumber(form.maxPayback, {
    required: false,
    lower: "nonNegative",
    max: MAX_PAYBACK_YEARS,
    maxLabel: limitLabel(MAX_PAYBACK_YEARS, "", lang),
  });
  if (payback.error) errors["k.maxPayback"] = payback.error;
  if (Object.keys(errors).length > 0 || budget.value === undefined) return { errors };
  return {
    errors,
    value: {
      budget_usd: budget.value,
      min_daily_hours: hours.value ?? null,
      min_power_w: power.value ?? null,
      max_measures: measures.value ?? null,
      max_payback_years: payback.value ?? null,
    },
  };
}

function commonOf(base: ValidBase) {
  return {
    base: { power_w: base.powerW, daily_hours: base.dailyHours },
    period_days: base.periodDays,
    tariff_usd_kwh: base.tariff,
    emission_factor: base.carbonFactor,
  };
}

/** 2^n − 1 non-empty combinations of n candidates. */
function combinationCount(n: number): number {
  return n > 0 ? 2 ** n - 1 : 0;
}

// ============================================================================
// Stored data (same rules as SimulationPage)
// ============================================================================

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteValue(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isObservedReading(reading: EnergyReading): boolean {
  const source = reading.dataSource;
  return source === undefined || source === "manual" || source === "csv" || source === "demo";
}

/** Duration-weighted mean of the observed readings of one equipment; null when there are none. */
function observedPowerOf(readings: readonly EnergyReading[]): ObservedPower | null {
  let weighted = 0;
  let hours = 0;
  let count = 0;
  let synthetic = false;
  for (const reading of readings) {
    if (!isObservedReading(reading)) continue;
    if (!(reading.powerW > 0 && reading.durationH > 0)) continue;
    weighted += reading.powerW * reading.durationH;
    hours += reading.durationH;
    count += 1;
    if (reading.dataSource === "demo" || reading.id.startsWith("demo-")) synthetic = true;
  }
  if (count === 0 || !(hours > 0)) return null;
  const meanW = weighted / hours;
  if (!Number.isFinite(meanW) || meanW <= 0) return null;
  return { meanW, count, synthetic };
}

function nominalOf(equipment: Equipment): number | null {
  return isFiniteValue(equipment.powerRating) && equipment.powerRating > 0 ? equipment.powerRating : null;
}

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

function readPageData(revision: number): PageData {
  const scope = getActiveScope();
  const snapshot = getScopedStore(scope).snapshot();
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
  };
}

function resolveSelection(form: BaseForm, data: PageData): BaseSelection {
  const autoId = data.equipment.length > 0 ? data.equipment[0].id : "";
  const wanted = form.equipmentId ?? autoId;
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

function randomUuid(): string {
  const cryptoApi = typeof globalThis.crypto === "undefined" ? undefined : globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function newSimulationId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `sim-${randomUuid()}`;
    if (!existingIds.has(id)) return id;
  }
  return `sim-${randomUuid()}-${Date.now().toString(36)}`;
}

// ============================================================================
// Backend response check and errors (Req 19.2)
// ============================================================================

class InvalidBackendResponse extends Error {}

function isIntegerList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item: unknown) => Number.isInteger(item));
}

function isTextList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}

function isRankedList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item: unknown) => isRankedCombination(item));
}

function isReason(value: unknown): boolean {
  return isRecordValue(value) && typeof value.code === "string" && typeof value.message === "string";
}

function isReasonList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((item: unknown) => isReason(item));
}

function isInfeasibleList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        isRecordValue(item) &&
        isIntegerList(item.candidate_indices) &&
        isTextList(item.measure_types) &&
        isFiniteValue(item.investment_usd) &&
        isReasonList(item.reasons),
    )
  );
}

function isRankedCombination(value: unknown): value is RankedCombination {
  if (!isRecordValue(value)) return false;
  return (
    isFiniteValue(value.position) &&
    isIntegerList(value.candidate_indices) &&
    isTextList(value.measure_types) &&
    isFiniteValue(value.measure_count) &&
    isFiniteValue(value.objective_value) &&
    isFiniteValue(value.objective_savings) &&
    isFiniteValue(value.energy_savings_kwh) &&
    isFiniteValue(value.cost_savings_usd) &&
    isFiniteValue(value.co2_savings_kg) &&
    isFiniteValue(value.investment_usd) &&
    (value.simple_payback_years === null || isFiniteValue(value.simple_payback_years)) &&
    (value.savings_per_usd === null || value.savings_per_usd === undefined || isFiniteValue(value.savings_per_usd)) &&
    isFiniteValue(value.power_w) &&
    isFiniteValue(value.daily_hours) &&
    (value.not_computable_indices === undefined || isIntegerList(value.not_computable_indices))
  );
}

function isScenario(value: unknown): value is OptimizationScenario {
  return (
    isRecordValue(value) &&
    typeof value.criterion === "string" &&
    (value.solution === null || value.solution === undefined || isRankedCombination(value.solution))
  );
}

/** Structural check of the Optimizer response; a malformed one is never displayed. */
function isOptimizeResult(value: unknown): value is OptimizeResult {
  if (!isRecordValue(value)) return false;
  const { scenarios, baseline } = value;
  return (
    (value.status === "ok" || value.status === "no_feasible_solution") &&
    (value.objective === "energy" || value.objective === "cost" || value.objective === "emissions") &&
    typeof value.ranking_criterion === "string" &&
    isTextList(value.tie_breakers) &&
    isRankedList(value.ranking) &&
    isRecordValue(scenarios) &&
    SCENARIO_KEYS.every((key) => isScenario(scenarios[key])) &&
    isRecordValue(baseline) &&
    isFiniteValue(baseline.energy_kwh) &&
    isFiniteValue(baseline.cost_usd) &&
    isFiniteValue(baseline.co2_kg) &&
    isFiniteValue(value.candidate_count) &&
    isFiniteValue(value.evaluated_combinations) &&
    isFiniteValue(value.feasible_combinations) &&
    isInfeasibleList(value.infeasible_combinations) &&
    isRecordValue(value.reason_counts) &&
    typeof value.message === "string" &&
    isTextList(value.assumptions)
  );
}

function describeError(error: unknown): ErrorInfo {
  if (error instanceof APIError) {
    if (error.kind === "network") {
      return { ...app("simulation.error.unreachable", { url: API_BASE }), detail: error.detail, backendHint: true };
    }
    if (error.kind === "timeout") {
      return { ...app("simulation.error.timeout"), detail: error.detail, backendHint: true };
    }
    if (error.status === 404) {
      return { ...app("simulation.error.notFound"), detail: error.detail, backendHint: true };
    }
    if (error.status === 400 || error.status === 413 || error.status === 422) {
      return { ...app("simulation.error.rejected", { status: error.status }), detail: error.detail, backendHint: false };
    }
    return { ...app("simulation.error.server", { status: error.status }), detail: error.detail, backendHint: false };
  }
  if (error instanceof InvalidBackendResponse) {
    return { ...opt("error.invalidResponse"), backendHint: false };
  }
  return {
    ...app("simulation.error.unexpected"),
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
      className="inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-xs font-semibold leading-5 tracking-wide break-words"
      style={{ color: style.color, background: `${style.color}1a`, border: `1px ${style.border} ${style.color}99` }}
    >
      {children}
    </span>
  );
}

function ProjectedBadges({ lang }: { lang: Language }) {
  return (
    <>
      <Badge tone="simulated">{tOpt("badge.simulated", lang)}</Badge>
      <Badge tone="projected">{tOpt("badge.projected", lang)}</Badge>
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

function ErrorPanel({ error, lang }: { error: ErrorInfo; lang: Language }) {
  return (
    <div role="alert" className="space-y-3">
      <Notice type="error" title={translate(error, lang)}>
        {error.detail ? t("readings.error.detail", lang, { detail: error.detail }) : undefined}
      </Notice>
      {error.backendHint && (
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
      )}
    </div>
  );
}

/** Animated objective saving; the exact value is announced to screen readers (CountUp). */
function ObjectiveCount(props: { value: number; objective: OptimizationObjective; currency: string; lang: Language }) {
  const { value, objective, currency, lang } = props;
  const decimals = objective === "cost" || Math.abs(value) < 100 ? 2 : 0;
  return (
    <CountUp
      to={value}
      decimals={decimals}
      locale={chartLocale(lang)}
      suffix={` ${objectiveUnit(objective, currency)}`}
      className="font-mono text-2xl font-semibold tabular-nums"
    />
  );
}

interface ScenarioCardProps {
  scenarioKey: ScenarioKey;
  scenario: OptimizationScenario;
  objective: OptimizationObjective;
  currency: string;
  lang: Language;
  saving: boolean;
  savedId: string | undefined;
  onSave: (key: ScenarioKey) => void;
}

/** One of the three scenarios (Req 12.4), or "no solution" when the backend gives none. */
function ScenarioCard(props: ScenarioCardProps) {
  const { scenarioKey, scenario, objective, currency, lang, saving, savedId, onSave } = props;
  const solution = scenario.solution ?? null;
  const rows: Array<{ label: string; value: string }> = solution
    ? [
        { label: tOpt("scenario.energySavings", lang), value: `${formatQuantity(solution.energy_savings_kwh, lang)} kWh` },
        { label: tOpt("scenario.costSavings", lang), value: formatMoney(solution.cost_savings_usd, currency, lang) },
        { label: tOpt("scenario.co2Savings", lang), value: `${formatQuantity(solution.co2_savings_kg, lang)} kg CO₂` },
        { label: tOpt("scenario.investment", lang), value: formatMoney(solution.investment_usd, currency, lang) },
        { label: tOpt("scenario.payback", lang), value: paybackText(solution.simple_payback_years, lang) },
      ]
    : [];
  const notComputable = solution
    ? (solution.not_computable_indices ?? [])
        .map((index) => {
          const position = solution.candidate_indices.indexOf(index);
          return candidateLabel(index, solution.measure_types[position] ?? "", lang);
        })
        .join(", ")
    : "";

  const body = (
    <div className="flex h-full min-w-0 flex-col gap-3 p-5">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
            <Icon name={SCENARIO_ICONS[scenarioKey]} size={20} />
          </span>
          <h3 className="min-w-0 font-semibold tracking-tight break-words" style={{ color: colors.textPrimary }}>
            {tOpt(`scenario.${scenarioKey}`, lang)}
          </h3>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <ProjectedBadges lang={lang} />
        </div>
      </div>
      <p className="text-xs" style={{ color: colors.textSecondary }}>
        {tOpt(`scenario.${scenarioKey}.desc`, lang)}
      </p>
      <p className="text-xs" style={{ color: MUTED }}>
        {tOpt("scenario.criterion", lang, { criterion: scenario.criterion })}
      </p>

      {solution ? (
        <>
          <div>
            <p className="text-xs uppercase tracking-wide" style={{ color: MUTED }}>
              {tOpt("scenario.objectiveSavings", lang)}
            </p>
            <p style={{ color: colors.emeraldLight }}>
              <ObjectiveCount value={solution.objective_savings} objective={objective} currency={currency} lang={lang} />
            </p>
            <p className="text-xs" style={{ color: MUTED }}>
              {tOpt("scenario.position", lang, { n: solution.position })}
            </p>
          </div>
          <div>
            <p className="mb-1 text-xs uppercase tracking-wide" style={{ color: MUTED }}>
              {tOpt("scenario.measures", lang)}
            </p>
            <ul className="flex flex-wrap gap-1">
              {solution.candidate_indices.map((index, position) => (
                <li key={index}>
                  <Badge tone="simulated">{candidateLabel(index, solution.measure_types[position] ?? "", lang)}</Badge>
                </li>
              ))}
            </ul>
          </div>
          <dl className="space-y-1.5 border-t pt-3 text-sm" style={{ borderColor: "rgba(255, 255, 255, 0.06)" }}>
            {rows.map((row) => (
              <div key={row.label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <dt className="min-w-0 break-words" style={{ color: MUTED }}>{row.label}</dt>
                <dd className="text-right font-mono tabular-nums break-all" style={{ color: colors.textPrimary }}>
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
          {notComputable !== "" && (
            <p className="text-xs" style={{ color: colors.warning }}>
              {tOpt("scenario.notComputable", lang, { measures: notComputable })}
            </p>
          )}
          <div className="mt-auto pt-2">
            {savedId ? (
              <p className="flex items-center gap-2 text-sm" style={{ color: colors.success }}>
                <Icon name="check" size={16} />
                {tOpt("scenario.saved", lang)}
              </p>
            ) : (
              <Button type="button" variant="secondary" size="sm" onClick={() => onSave(scenarioKey)} disabled={saving}>
                <Icon name="save" size={16} />
                {saving ? tOpt("scenario.saving", lang) : tOpt("scenario.save", lang)}
              </Button>
            )}
          </div>
        </>
      ) : (
        <Notice type="warning">{tOpt("scenario.noSolution", lang)}</Notice>
      )}
    </div>
  );

  if (scenarioKey === "max_savings" && solution) {
    return (
      <ElectricBorder tone="emerald" className="h-full">
        <SpotlightCard className="h-full" style={{ border: "none" }}>
          {body}
        </SpotlightCard>
      </ElectricBorder>
    );
  }
  return <SpotlightCard className="h-full">{body}</SpotlightCard>;
}

/** no_feasible_solution: translated reason counts and what to change (Req 12.5). */
function InfeasiblePanel(props: { result: OptimizeResult; request: OptimizeRequest; currency: string; lang: Language }) {
  const { result, request, currency, lang } = props;
  const counts = REASON_CODES.map((code) => ({ code, count: result.reason_counts[code] ?? 0 })).filter(
    (item) => isFiniteValue(item.count) && item.count > 0,
  );
  const has = (code: InfeasibilityCode) => (result.reason_counts[code] ?? 0) > 0;
  const cheapest = Math.min(...request.candidates.map((candidate) => candidate.investment_usd));
  const suggestions: string[] = [];
  if (has("over_budget")) suggestions.push(tOpt("infeasible.suggest.budget", lang, { min: formatMoney(cheapest, currency, lang) }));
  if (has("too_many_measures") || has("below_min_daily_hours") || has("below_min_power") || has("payback_too_long")) {
    suggestions.push(tOpt("infeasible.suggest.constraints", lang));
  }
  if (has("payback_undefined")) suggestions.push(tOpt("infeasible.suggest.payback", lang));
  if (has("simulator_rejected") || has("non_finite_result")) suggestions.push(tOpt("infeasible.suggest.values", lang));
  if (suggestions.length === 0) suggestions.push(tOpt("infeasible.suggest.constraints", lang));
  const preview = result.infeasible_combinations.slice(0, INFEASIBLE_PREVIEW);

  return (
    <ElectricBorder tone="amber">
      <div className="space-y-4 p-5" role="status">
        <div className="flex items-start gap-3">
          <span className="mt-0.5" style={{ color: colors.warning }}>
            <Icon name="warning" size={22} />
          </span>
          <div>
            <h3 className="font-semibold" style={{ color: colors.warning }}>
              {tOpt("infeasible.title", lang)}
            </h3>
            <p className="text-sm" style={{ color: colors.textSecondary }}>
              {tOpt("infeasible.subtitle", lang, { n: result.evaluated_combinations })}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <SubHeading icon="filter">{tOpt("infeasible.reasons", lang)}</SubHeading>
            <ul className="space-y-1 text-sm">
              {counts.map((item) => (
                <li key={item.code} className="flex items-baseline justify-between gap-3">
                  <span style={{ color: colors.textSecondary }}>{tOpt(`reason.${item.code}`, lang)}</span>
                  <span className="font-mono tabular-nums" style={{ color: colors.textPrimary }}>
                    {item.count}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <SubHeading icon="recommendations">{tOpt("infeasible.suggestions", lang)}</SubHeading>
            <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
              {suggestions.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        </div>
        {preview.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer" style={{ color: colors.textSecondary }}>
              {tOpt("infeasible.details", lang, { count: result.infeasible_combinations.length })}
            </summary>
            <p className="mt-2 text-xs" style={{ color: MUTED }}>
              {tOpt("infeasible.detailsNote", lang, { n: preview.length })}
            </p>
            <ul className="mt-2 space-y-2">
              {preview.map((combo) => (
                <li
                  key={combo.candidate_indices.join("-")}
                  className="rounded-lg p-2"
                  style={{ background: colors.surfaceLight }}
                >
                  <p className="font-medium" style={{ color: colors.textPrimary }}>
                    {combinationLabel(combo.candidate_indices, combo.measure_types, lang)}
                  </p>
                  <ul className="text-xs" style={{ color: MUTED }}>
                    {combo.reasons.map((reason, index) => (
                      <li key={`${reason.code}-${index}`}>
                        {tOpt(`reason.${reason.code}`, lang)}: {reason.message}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </ElectricBorder>
  );
}

// ============================================================================
// Chart: objective saving against investment (Recharts, charts/theme.ts style)
// ============================================================================

interface ChartRow {
  key: string;
  savings: number;
  investment: number;
  tooltip: TooltipInfo;
}

const SAVINGS_STYLE = PROVENANCE_STYLE.simulated;
const INVESTMENT_STYLE = PROVENANCE_STYLE.calculated;

function SavingsChart(props: { ranking: readonly RankedCombination[]; objective: OptimizationObjective; currency: string; lang: Language }) {
  const { ranking, objective, currency, lang } = props;
  const animate = !usePrefersReducedMotion();
  const locale = chartLocale(lang);
  const unit = objectiveUnit(objective, currency);
  const savingsLabel = tOpt("chart.savings", lang, { unit });
  const investmentLabel = tOpt("chart.investment", lang, { currency });
  const rows: ChartRow[] = [...ranking]
    .sort((a, b) => a.position - b.position)
    .slice(0, CHART_MAX_BARS)
    .map((item) => ({
      key: `#${item.position}`,
      savings: item.objective_savings,
      investment: item.investment_usd,
      tooltip: {
        title: `#${item.position} · ${combinationLabel(item.candidate_indices, item.measure_types, lang)}`,
        lines: [
          {
            label: savingsLabel,
            value: formatObjective(item.objective_savings, objective, currency, lang),
            color: SAVINGS_STYLE.color,
            dash: SAVINGS_STYLE.dash,
          },
          { label: investmentLabel, value: formatMoney(item.investment_usd, currency, lang), color: INVESTMENT_STYLE.color },
        ],
        notes: [`${tOpt("badge.simulated", lang)} / ${tOpt("badge.projected", lang)}`],
      },
    }));
  const legend: LegendItem[] = [
    {
      label: `${savingsLabel} · ${tOpt("badge.projected", lang)}`,
      color: SAVINGS_STYLE.color,
      shape: "box",
      dash: SAVINGS_STYLE.dash,
      fillOpacity: SAVINGS_STYLE.fillOpacity,
    },
    { label: investmentLabel, color: INVESTMENT_STYLE.color, shape: "box", fillOpacity: INVESTMENT_STYLE.fillOpacity },
  ];
  const tick = (value: number) => formatCompact(value, locale);
  const height = 280;

  return (
    <ChartFrame
      title={tOpt("chart.title", lang)}
      subtitle={tOpt("chart.subtitle", lang)}
      badges={[tOpt("badge.simulated", lang), tOpt("badge.projected", lang)]}
      isEmpty={rows.length === 0}
      emptyLabel={tOpt("chart.empty", lang)}
      height={height}
      legend={legend}
      footer={
        ranking.length > CHART_MAX_BARS ? (
          <p className="mt-2 text-xs" style={{ color: chartColors.textMuted }}>
            {tOpt("chart.limited", lang, { n: CHART_MAX_BARS })}
          </p>
        ) : undefined
      }
    >
      <ChartCanvas ariaLabel={tOpt("chart.aria", lang, { n: rows.length })} height={height}>
        <BarChart data={rows} margin={CHART_MARGIN}>
          <CartesianGrid stroke={chartColors.grid} vertical={false} />
          <XAxis dataKey="key" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} interval={0} />
          <YAxis
            yAxisId="savings"
            tickFormatter={tick}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={60}
            label={axisTitle(unit)}
          />
          <YAxis
            yAxisId="investment"
            orientation="right"
            tickFormatter={tick}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={60}
          />
          <Tooltip
            content={<ChartTooltip />}
            cursor={{ fill: chartColors.cursorFill }}
            isAnimationActive={animate}
            wrapperStyle={TOOLTIP_WRAPPER_STYLE}
          />
          <Bar yAxisId="savings" dataKey="savings" radius={BAR_RADIUS} maxBarSize={28} isAnimationActive={animate}>
            {rows.map((row) => (
              <Cell
                key={row.key}
                fill={SAVINGS_STYLE.color}
                fillOpacity={SAVINGS_STYLE.fillOpacity}
                stroke={SAVINGS_STYLE.color}
                strokeDasharray={SAVINGS_STYLE.dash}
                strokeWidth={1.5}
              />
            ))}
          </Bar>
          <Bar
            yAxisId="investment"
            dataKey="investment"
            radius={BAR_RADIUS}
            maxBarSize={28}
            isAnimationActive={animate}
            fill={INVESTMENT_STYLE.color}
            fillOpacity={INVESTMENT_STYLE.fillOpacity}
          />
        </BarChart>
      </ChartCanvas>
    </ChartFrame>
  );
}

// ============================================================================
// Ranking table (Req 12.6)
// ============================================================================

const SORT_COLUMNS: ReadonlyArray<{ key: SortKey; label: OptimizerKey }> = [
  { key: "position", label: "ranking.col.position" },
  { key: "measures", label: "ranking.col.measures" },
  { key: "savings", label: "ranking.col.savings" },
  { key: "investment", label: "ranking.col.investment" },
  { key: "payback", label: "ranking.col.payback" },
  { key: "perUnit", label: "ranking.col.perUnit" },
];

/** Value used to sort the view; null values (no payback, no ratio) go last. */
function sortValue(item: RankedCombination, key: SortKey): number | null {
  switch (key) {
    case "position":
      return item.position;
    case "measures":
      return item.measure_count;
    case "savings":
      return item.objective_savings;
    case "investment":
      return item.investment_usd;
    case "payback":
      return item.simple_payback_years;
    case "perUnit":
      return item.savings_per_usd ?? null;
  }
}

function RankingTable(props: { result: OptimizeResult; currency: string; lang: Language }) {
  const { result, currency, lang } = props;
  const [sortKey, setSortKey] = useState<SortKey>("position");
  const [ascending, setAscending] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const objective = result.objective;

  const sorted = [...result.ranking].sort((a, b) => {
    const va = sortValue(a, sortKey);
    const vb = sortValue(b, sortKey);
    if (va === null && vb === null) return a.position - b.position;
    if (va === null) return 1;
    if (vb === null) return -1;
    const diff = ascending ? va - vb : vb - va;
    return diff !== 0 ? diff : a.position - b.position;
  });
  const visible = showAll ? sorted : sorted.slice(0, RANKING_PREVIEW_ROWS);

  const changeSort = (key: SortKey) => {
    if (key === sortKey) {
      setAscending((value) => !value);
    } else {
      setSortKey(key);
      // Savings and saving per unit read best from the largest value.
      setAscending(!(key === "savings" || key === "perUnit"));
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-sm">
        <p style={{ color: colors.textSecondary }}>
          {tOpt("ranking.criterion", lang, { criterion: result.ranking_criterion })}
        </p>
        {result.tie_breakers.length > 0 && (
          <p className="text-xs" style={{ color: MUTED }}>
            {tOpt("ranking.tieBreakers", lang, { list: result.tie_breakers.join(" → ") })}
          </p>
        )}
        <p className="text-xs" style={{ color: MUTED }}>
          {tOpt("ranking.sortNote", lang)}
        </p>
      </div>
      {result.ranking.length === 0 ? (
        <p className="py-4 text-center text-sm" style={{ color: MUTED }}>
          {tOpt("ranking.empty", lang)}
        </p>
      ) : (
        <>
          <Table label={tOpt("ranking.title", lang)} minWidth={720}>
              <thead style={{ background: "rgba(255, 255, 255, 0.03)" }}>
                <tr>
                  {SORT_COLUMNS.map((column) => {
                    const active = column.key === sortKey;
                    return (
                      <th
                        key={column.key}
                        scope="col"
                        aria-sort={active ? (ascending ? "ascending" : "descending") : "none"}
                        className="px-3 py-2 text-xs font-semibold uppercase tracking-wide"
                      >
                        <button
                          type="button"
                          onClick={() => changeSort(column.key)}
                          className="inline-flex items-center gap-1 rounded text-left uppercase focus-visible:outline-2 focus-visible:outline-emerald-400"
                          style={{ color: active ? colors.emeraldLight : colors.textSecondary }}
                          title={`${tOpt("ranking.sortBy", lang)}: ${tOpt(column.label, lang)}`}
                        >
                          {tOpt(column.label, lang)}
                          {active && (
                            <span aria-hidden="true">{ascending ? "▲" : "▼"}</span>
                          )}
                          <span className="sr-only">
                            {active ? tOpt(ascending ? "ranking.asc" : "ranking.desc", lang) : ""}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col" className="px-3 py-2 font-semibold" style={{ color: colors.textSecondary }}>
                    {tOpt("ranking.col.objective", lang)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.candidate_indices.join("-")} style={{ borderTop: `1px solid ${colors.surfaceLight}` }}>
                    <td className="px-3 py-2 font-mono" style={{ color: item.position === 1 ? colors.emeraldLight : colors.textPrimary }}>
                      {item.position}
                    </td>
                    <td className="px-3 py-2" style={{ color: colors.textPrimary }}>
                      {combinationLabel(item.candidate_indices, item.measure_types, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums" style={{ color: colors.textPrimary }}>
                      {formatObjective(item.objective_savings, objective, currency, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums" style={{ color: colors.textPrimary }}>
                      {formatMoney(item.investment_usd, currency, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums" style={{ color: colors.textPrimary }}>
                      {item.simple_payback_years === null ? "—" : formatQuantity(item.simple_payback_years, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums" style={{ color: colors.textPrimary }}>
                      {item.savings_per_usd === null || item.savings_per_usd === undefined
                        ? "—"
                        : formatQuantity(item.savings_per_usd, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums" style={{ color: colors.textSecondary }}>
                      {formatObjective(item.objective_value, objective, currency, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums" style={{ color: MUTED }}>
            <span>{tOpt("ranking.showing", lang, { shown: visible.length, total: sorted.length })}</span>
            {sorted.length > RANKING_PREVIEW_ROWS && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll((value) => !value)}>
                {showAll ? tOpt("ranking.showLess", lang) : tOpt("ranking.showAll", lang)}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// Page
// ============================================================================

export default function OptimizerPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => (isBrowser ? readPageData(revision) : null), [isBrowser, revision]);

  const [base, setBase] = useState<BaseForm>(INITIAL_BASE);
  const [candidates, setCandidates] = useState<CandidateDraft[]>([{ uid: 0, type: "reduce_hours", values: {} }]);
  const [objective, setObjective] = useState<OptimizationObjective>("cost");
  const [constraints, setConstraints] = useState<ConstraintsForm>(INITIAL_CONSTRAINTS);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [runError, setRunError] = useState<ErrorInfo | null>(null);
  const [saveError, setSaveError] = useState<ErrorInfo | null>(null);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<RunRecord | null>(null);
  const [runCount, setRunCount] = useState(0);
  const [savingKey, setSavingKey] = useState<ScenarioKey | null>(null);
  const [flash, setFlash] = useState<FlashMessage | null>(null);
  /** Next candidate row key; changed only in event handlers. */
  const nextUid = useRef(1);
  /** Guards against a second submission or save while one is running. */
  const busyRef = useRef(false);

  if (!data) {
    return (
      <div className="flex h-64 min-w-0 flex-col justify-center gap-3 overflow-hidden">
        <ScanlineLoader label={t("status.loading", lang).replace(/[.…]+$/, "")} />
        <ShimmerSkeleton variant="card" />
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
  const disabled = running || savingKey !== null;
  const numberInput = { type: "number", inputMode: "decimal", step: "any", min: "0", disabled } as const;
  const candidateCount = candidates.length;
  const typeCounts = candidates.reduce<Partial<Record<SimulationMeasureType, number>>>((acc, item) => {
    acc[item.type] = (acc[item.type] ?? 0) + 1;
    return acc;
  }, {});
  const hasRepeatedType = Object.values(typeCounts).some((count) => (count ?? 0) > 1);
  const measureOptions = MEASURE_TYPES.map((type) => ({ value: type, label: measureName(type, lang) }));

  const fieldError = (key: string): string | undefined => {
    const message = fieldErrors[key];
    return message ? translate(message, lang) : undefined;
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
    setBase((current) => ({ ...current, equipmentId: id, powerSource: null, hoursSource: null, tariff: null, carbonFactor: null }));
    clearErrors((key) => key.startsWith("base."));
  };

  const changePowerSource = (value: string) => {
    const source: SimulationPowerSource = value === "measured_mean" || value === "nominal" ? value : "manual";
    setBase((current) => {
      if (source === "manual" && derivedPowerW !== null && current.power.trim() === "") {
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

  const addCandidate = () => {
    if (candidates.length >= MAX_CANDIDATES) return;
    const uid = nextUid.current;
    nextUid.current += 1;
    setCandidates((current) => (current.length >= MAX_CANDIDATES ? current : [...current, { uid, type: "reduce_power", values: {} }]));
    clearErrors((key) => key === "candidates");
  };

  const removeCandidate = (uid: number) => {
    setCandidates((current) => current.filter((item) => item.uid !== uid));
    clearErrors((key) => key === `c.${uid}` || key.startsWith(`c.${uid}.`));
  };

  const changeCandidateType = (uid: number, value: string) => {
    const type = MEASURE_TYPES.find((item) => item === value);
    if (!type) return;
    // A new type keeps only the investment: the other fields mean different things.
    setCandidates((current) =>
      current.map((item) =>
        item.uid === uid ? { ...item, type, values: { investment_usd: item.values.investment_usd ?? "" } } : item,
      ),
    );
    clearErrors((key) => key === `c.${uid}` || (key.startsWith(`c.${uid}.`) && key !== `c.${uid}.investment_usd`));
  };

  const changeCandidateField = (uid: number, key: MeasureFieldKey, value: string) => {
    setCandidates((current) =>
      current.map((item) => (item.uid === uid ? { ...item, values: { ...item.values, [key]: value } } : item)),
    );
    clearErrors((errorKey) => errorKey === `c.${uid}.${key}` || errorKey === `c.${uid}`);
  };

  const updateConstraint = (key: keyof ConstraintsForm, value: string) => {
    setConstraints((current) => ({ ...current, [key]: value }));
    clearErrors((errorKey) => errorKey === `k.${key}`);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    setFlash(null);
    setRunError(null);
    setSaveError(null);
    setFormError(null);

    const baseCheck = validateBase(base, selection, currency, lang);
    const candidateCheck = validateCandidates(
      candidates,
      { powerW: baseCheck.value?.powerW, dailyHours: baseCheck.value?.dailyHours },
      currency,
      lang,
    );
    const constraintCheck = validateConstraints(constraints, currency, lang);
    const errors: FieldErrors = { ...baseCheck.errors, ...candidateCheck.errors, ...constraintCheck.errors };
    if (candidates.length === 0) errors.candidates = opt("validation.noCandidates");
    const validBase = baseCheck.value;
    const validConstraints = constraintCheck.value;
    if (
      Object.keys(errors).length > 0 ||
      validBase === undefined ||
      validConstraints === undefined ||
      candidateCheck.candidates.length !== candidates.length
    ) {
      setFieldErrors(errors);
      setFormError(app("validation.summary"));
      return;
    }
    setFieldErrors({});

    const request: OptimizeRequest = {
      ...commonOf(validBase),
      candidates: candidateCheck.candidates,
      objective,
      constraints: validConstraints,
    };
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
      hoursSource: selection.hoursSource,
      tariffSource: validBase.tariffSource,
      carbonFactorSource: validBase.carbonFactorSource,
    };

    busyRef.current = true;
    setRunning(true);
    setRun(null); // only a fresh backend response is shown
    try {
      const response: unknown = await OptimizationAPI.optimize(request);
      if (!isOptimizeResult(response)) {
        throw new InvalidBackendResponse("Optimizer response does not match OptimizeResult");
      }
      setRun({ ...context, request, result: response, saved: {} });
      setRunCount((value) => value + 1);
    } catch (error) {
      setRunError(describeError(error));
    } finally {
      busyRef.current = false;
      setRunning(false);
    }
  };

  /** Runs the chosen measures through the Simulator and saves that result in the Simulation store. */
  const handleSaveScenario = async (key: ScenarioKey) => {
    if (run === null || busyRef.current) return;
    const current = run;
    const solution = current.result.scenarios[key].solution;
    if (!solution) return;
    const measures = solution.candidate_indices
      .map((index) => current.request.candidates[index])
      .filter((candidate): candidate is OptimizationCandidate => candidate !== undefined);
    if (measures.length !== solution.candidate_indices.length) {
      setFlash({ type: "error", ...opt("save.invalid") });
      return;
    }
    const { base: baseState, period_days, tariff_usd_kwh, emission_factor } = current.request;
    const body: ScenarioRequest = { base: baseState, period_days, tariff_usd_kwh, emission_factor, measures };
    const scenarioName = tOpt(`scenario.${key}`, lang);

    busyRef.current = true;
    setSavingKey(key);
    setFlash(null);
    setSaveError(null);
    try {
      const response: unknown = await SimulationAPI.scenario(body);
      if (!isScenarioResult(response)) {
        setFlash({ type: "error", ...opt("save.invalid") });
        return;
      }
      const store = getScopedStore(current.scope);
      const id = newSimulationId(new Set(store.simulations.load().map((item) => item.id)));
      const record: SavedSimulation = {
        id,
        name: tOpt("save.name", lang, { scenario: scenarioName }).slice(0, MAX_NAME_LENGTH),
        createdAt: new Date().toISOString(),
        mode: "measures",
        ...(current.equipment
          ? {
              equipmentId: current.equipment.id,
              equipmentName: current.equipment.name,
              installationId: current.equipment.installationId,
              ...(current.equipment.installationName !== null ? { installationName: current.equipment.installationName } : {}),
            }
          : {}),
        powerSource: current.powerSource,
        ...(current.readingsCount !== undefined ? { readingsCount: current.readingsCount } : {}),
        hoursSource: current.hoursSource,
        currency: current.currency,
        tariffSource: current.tariffSource,
        carbonFactorSource: current.carbonFactorSource,
        request: body,
        result: response,
        dataSource: "simulated",
      };
      if (!store.simulations.add(record)) {
        setFlash({ type: "error", ...opt("save.failed") });
        return;
      }
      setRun((latest) => (latest === current ? { ...latest, saved: { ...latest.saved, [key]: id } } : latest));
      setFlash({ type: "success", ...opt("save.done", { scenario: scenarioName, scope: current.scope }) });
      setRevision((value) => value + 1);
    } catch (error) {
      setSaveError(describeError(error));
    } finally {
      busyRef.current = false;
      setSavingKey(null);
    }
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

  const result = run?.result ?? null;

  return (
    <div className="min-w-0 space-y-6">
      {data.scope === "demo" && (
        <Notice type="info" title={t("demo.scopeTitle", lang)}>
          {tOpt("demo.notice", lang)}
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
            <Icon name="optimizer" size={26} />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight break-words sm:text-3xl" style={{ color: colors.textPrimary }}>
              {tOpt("title", lang)}
            </h1>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed break-words" style={{ color: colors.textSecondary }}>
              {tOpt("subtitle", lang)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <ProjectedBadges lang={lang} />
        </div>
      </header>

      {flash && (
        <div role="status">
          <Notice type={flash.type === "success" ? "success" : "error"} title={translate(flash, lang)}>
            {flash.type === "success" ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/simulation")}>
                {tOpt("save.goToSimulation", lang)}
              </Button>
            ) : undefined}
          </Notice>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {/* Base scenario: same rules as the Simulation page. */}
        <SectionCard
          icon="equipment"
          step={{ n: 1, lang }}
          title={tOpt("base.title", lang)}
          subtitle={tOpt("base.subtitle", lang)}
        >
          <div className="space-y-5">
            <div className="space-y-2">
              <Select
                label={t("simulation.base.equipment", lang)}
                aria-label={t("simulation.base.equipment", lang)}
                value={selection.equipment?.id ?? ""}
                onChange={(event) => changeEquipment(event.target.value)}
                options={equipmentOptions}
                disabled={disabled}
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
              {selection.observed && (
                <p className="flex flex-wrap items-center gap-2 text-xs" style={{ color: MUTED }}>
                  <Badge tone="observed">{t("simulation.badge.observed", lang)}</Badge>
                  {selection.observed.synthetic && <Badge tone="demo">{t("label.synthetic", lang)}</Badge>}
                  <span>
                    {t("simulation.observed.mean", lang, { value: formatPower(selection.observed.meanW, lang) })} ·{" "}
                    {t("simulation.observed.readings", lang, { count: selection.observed.count })}
                  </span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                {selection.equipment && (
                  <Select
                    label={t("simulation.base.powerSource", lang)}
                    aria-label={t("simulation.base.powerSource", lang)}
                    value={selection.powerSource}
                    onChange={(event) => changePowerSource(event.target.value)}
                    options={powerSourceOptions}
                    disabled={disabled}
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
                      disabled={disabled}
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
                    disabled={disabled}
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
                      {t("simulation.unit.hoursPerDay", lang, { value: formatQuantity(selection.schedule.averagePerDay, lang) })}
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
                  hint={t("simulation.base.tariffHint", lang, { max: formatQuantity(MAX_PRICE_PER_KWH, lang), currency })}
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

        {/* Candidate measures (1 to 10, investment required). */}
        <SectionCard
          icon="sparkles"
          step={{ n: 2, lang }}
          title={tOpt("candidates.title", lang)}
          subtitle={tOpt("candidates.subtitle", lang, { max: MAX_CANDIDATES })}
          badges={<Badge tone="neutral">{tOpt("candidates.count", lang, { n: candidateCount, max: MAX_CANDIDATES })}</Badge>}
        >
          <div className="space-y-4">
            {candidates.length === 0 && <Notice type="warning">{tOpt("candidates.empty", lang)}</Notice>}
            {candidates.map((candidate, index) => {
              const label = tOpt("candidates.label", lang, { n: index + 1 });
              const groupError = fieldError(`c.${candidate.uid}`);
              return (
                <div
                  key={candidate.uid}
                  className="min-w-0 space-y-3 rounded-xl p-4"
                  style={{ background: colors.surfaceLight, border: `1px solid ${colors.emerald}44` }}
                >
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-lg text-sm font-semibold tabular-nums"
                      style={{
                        color: colors.emeraldLight,
                        background: "rgba(16, 185, 129, 0.12)",
                        border: "1px solid rgba(52, 211, 153, 0.35)",
                      }}
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1 basis-48">
                      <Select
                        label={`${label} · ${tOpt("candidates.type", lang)}`}
                        aria-label={`${label}: ${tOpt("candidates.type", lang)}`}
                        value={candidate.type}
                        onChange={(event) => changeCandidateType(candidate.uid, event.target.value)}
                        options={measureOptions}
                        disabled={disabled}
                        style={DARK_FIELD_STYLE}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeCandidate(candidate.uid)}
                      disabled={disabled}
                      aria-label={`${tOpt("candidates.remove", lang)}: ${label}`}
                    >
                      <Icon name="delete" size={16} />
                      {tOpt("candidates.remove", lang)}
                    </Button>
                  </div>
                  <p className="text-xs" style={{ color: MUTED }}>
                    {t(`simulation.measure.${candidate.type}.help`, lang)}
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {MEASURE_FIELDS[candidate.type].map((spec) => {
                      const fieldLabel = t(spec.labelKey, lang, { currency });
                      return (
                        <Input
                          key={spec.key}
                          {...numberInput}
                          label={fieldLabel}
                          aria-label={`${label}: ${fieldLabel}`}
                          value={candidate.values[spec.key] ?? ""}
                          onChange={(event) => changeCandidateField(candidate.uid, spec.key, event.target.value)}
                          placeholder={spec.placeholder}
                          error={fieldError(`c.${candidate.uid}.${spec.key}`)}
                          hint={spec.hintKey ? t(spec.hintKey, lang) : undefined}
                        />
                      );
                    })}
                    <Input
                      {...numberInput}
                      label={tOpt("candidates.investment", lang, { currency })}
                      aria-label={`${label}: ${tOpt("candidates.investment", lang, { currency })}`}
                      value={candidate.values.investment_usd ?? ""}
                      onChange={(event) => changeCandidateField(candidate.uid, "investment_usd", event.target.value)}
                      placeholder="0"
                      required
                      error={fieldError(`c.${candidate.uid}.investment_usd`)}
                      hint={tOpt("candidates.investmentHint", lang)}
                    />
                  </div>
                  {candidate.type === "replace_equipment" && (
                    <p className="text-xs" style={{ color: MUTED }}>
                      {t("simulation.measure.replace_equipment.efficiencyHint", lang)}
                    </p>
                  )}
                  {candidate.type === "power_factor_correction" && (
                    <Notice type="warning">{t("simulation.measure.power_factor_correction.warning", lang)}</Notice>
                  )}
                  {candidate.type === "add_renewable" && (
                    <Notice type="warning">{t("simulation.measure.add_renewable.warning", lang)}</Notice>
                  )}
                  {groupError && <p className="text-sm text-red-400">{groupError}</p>}
                </div>
              );
            })}
            {fieldError("candidates") && <p className="text-sm text-red-400">{fieldError("candidates")}</p>}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={addCandidate}
                disabled={disabled || candidateCount >= MAX_CANDIDATES}
              >
                <Icon name="add" size={16} />
                {tOpt("candidates.add", lang)}
              </Button>
              {candidateCount >= MAX_CANDIDATES && (
                <span className="text-xs" style={{ color: MUTED }}>
                  {tOpt("candidates.full", lang, { max: MAX_CANDIDATES })}
                </span>
              )}
            </div>

            {candidateCount > 0 && (
              <Notice type="info">
                {tOpt("candidates.combinations", lang, {
                  n: candidateCount,
                  total: formatQuantity(combinationCount(candidateCount), lang),
                })}
              </Notice>
            )}
            {hasRepeatedType && <Notice type="info">{tOpt("candidates.sameType", lang)}</Notice>}
          </div>
        </SectionCard>

        {/* Objective and constraints. */}
        <SectionCard
          icon="optimizer"
          step={{ n: 3, lang }}
          title={tOpt("objective.title", lang)}
          subtitle={tOpt("objective.subtitle", lang)}
        >
          <div className="space-y-6">
            <div role="radiogroup" aria-label={tOpt("objective.title", lang)} className="flex flex-wrap gap-2">
              {OBJECTIVES.map((option) => {
                const active = objective === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setObjective(option)}
                    disabled={disabled}
                    className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                    style={{
                      background: active ? "rgba(16, 185, 129, 0.15)" : "transparent",
                      color: active ? colors.emeraldLight : colors.textSecondary,
                      border: `1px solid ${active ? colors.emerald : "rgba(255, 255, 255, 0.08)"}`,
                    }}
                  >
                    <Icon name={OBJECTIVE_ICONS[option]} size={16} />
                    {tOpt(`objective.${option}`, lang, { currency })}
                  </button>
                );
              })}
            </div>

            <div className="space-y-3">
              <SubHeading icon="filter">{tOpt("constraints.title", lang)}</SubHeading>
              <p className="text-xs" style={{ color: MUTED }}>
                {tOpt("constraints.subtitle", lang)}
              </p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Input
                  {...numberInput}
                  label={tOpt("constraints.budget", lang, { currency })}
                  aria-label={tOpt("constraints.budget", lang, { currency })}
                  value={constraints.budget}
                  onChange={(event) => updateConstraint("budget", event.target.value)}
                  placeholder="5000"
                  required
                  error={fieldError("k.budget")}
                  hint={tOpt("constraints.budgetHint", lang)}
                />
                <Input
                  {...numberInput}
                  max={MAX_HOURS_PER_DAY}
                  label={tOpt("constraints.minDailyHours", lang)}
                  aria-label={tOpt("constraints.minDailyHours", lang)}
                  value={constraints.minDailyHours}
                  onChange={(event) => updateConstraint("minDailyHours", event.target.value)}
                  error={fieldError("k.minDailyHours")}
                  hint={tOpt("constraints.minDailyHoursHint", lang)}
                />
                <Input
                  {...numberInput}
                  label={tOpt("constraints.minPower", lang)}
                  aria-label={tOpt("constraints.minPower", lang)}
                  value={constraints.minPower}
                  onChange={(event) => updateConstraint("minPower", event.target.value)}
                  error={fieldError("k.minPower")}
                  hint={tOpt("constraints.minPowerHint", lang)}
                />
                <Input
                  {...numberInput}
                  step="1"
                  min="1"
                  max={MAX_CANDIDATES}
                  label={tOpt("constraints.maxMeasures", lang)}
                  aria-label={tOpt("constraints.maxMeasures", lang)}
                  value={constraints.maxMeasures}
                  onChange={(event) => updateConstraint("maxMeasures", event.target.value)}
                  error={fieldError("k.maxMeasures")}
                  hint={tOpt("constraints.maxMeasuresHint", lang, { max: MAX_CANDIDATES })}
                />
                <Input
                  {...numberInput}
                  max={MAX_PAYBACK_YEARS}
                  label={tOpt("constraints.maxPayback", lang)}
                  aria-label={tOpt("constraints.maxPayback", lang)}
                  value={constraints.maxPayback}
                  onChange={(event) => updateConstraint("maxPayback", event.target.value)}
                  error={fieldError("k.maxPayback")}
                  hint={tOpt("constraints.maxPaybackHint", lang, { max: MAX_PAYBACK_YEARS })}
                />
              </div>
            </div>
          </div>
        </SectionCard>

        {formError && (
          <div role="alert">
            <Notice type="error" title={translate(formError, lang)} />
          </div>
        )}

        <Card>
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <StepPill step={4} lang={lang} />
              <span className="text-sm break-words tabular-nums" style={{ color: colors.textSecondary }}>
                {tOpt("candidates.combinations", lang, {
                  n: candidateCount,
                  total: formatQuantity(combinationCount(candidateCount), lang),
                })}
              </span>
            </div>
            <Button type="submit" size="lg" disabled={disabled || candidateCount === 0} className="w-full sm:w-auto">
              <Icon name="optimizer" size={18} />
              {running ? tOpt("run.running", lang) : tOpt("run.submit", lang)}
            </Button>
          </div>
          {running && (
            <div className="mt-5 min-w-0 space-y-3 overflow-hidden">
              <ScanlineLoader
                label={tOpt("run.running", lang).replace(/[.…]+$/, "")}
                hint={tOpt("candidates.combinations", lang, {
                  n: candidateCount,
                  total: formatQuantity(combinationCount(candidateCount), lang),
                })}
              />
              {!result && <ShimmerSkeleton variant="table" rows={5} columns={5} />}
            </div>
          )}
        </Card>
      </form>

      {runError && <ErrorPanel error={runError} lang={lang} />}

      {run && result && (
        <div className="space-y-6" aria-live="polite">
          <SectionCard
            icon="reports"
            step={{ n: 5, lang }}
            title={tOpt("result.title", lang)}
            subtitle={tOpt("result.subtitle", lang)}
            badges={<ProjectedBadges lang={lang} />}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={result.status === "ok" ? "observed" : "warning"}>
                  {tOpt(`result.status.${result.status}`, lang)}
                </Badge>
                <Badge tone="neutral">
                  {tOpt("result.objectiveLabel", lang, { objective: tOpt(`objective.${result.objective}`, lang, { currency: run.currency }) })}
                </Badge>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  { label: tOpt("result.evaluated", lang), value: result.evaluated_combinations, color: colors.petrolLight },
                  { label: tOpt("result.feasible", lang), value: result.feasible_combinations, color: colors.emeraldLight },
                  {
                    label: tOpt("result.infeasible", lang),
                    value: Math.max(0, result.evaluated_combinations - result.feasible_combinations),
                    color: colors.warning,
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="min-w-0 rounded-xl p-4"
                    style={{ background: colors.surfaceLight, border: "1px solid rgba(255, 255, 255, 0.06)" }}
                  >
                    <p className="text-xs font-medium uppercase tracking-wide break-words" style={{ color: MUTED }}>
                      {stat.label}
                    </p>
                    <p style={{ color: stat.color }}>
                      <CountUp to={stat.value} locale={chartLocale(lang)} className="font-mono text-2xl font-semibold tabular-nums" />
                    </p>
                  </div>
                ))}
              </div>
              <Notice type="info" title={tOpt("result.scope", lang, { n: result.evaluated_combinations })}>
                {tOpt("result.backendMessage", lang, { message: result.message })}
              </Notice>
              <p className="text-xs" style={{ color: MUTED }}>
                {tOpt("result.baseline", lang, {
                  energy: `${formatQuantity(result.baseline.energy_kwh, lang)} kWh`,
                  cost: formatMoney(result.baseline.cost_usd, run.currency, lang),
                  co2: `${formatQuantity(result.baseline.co2_kg, lang)} kg CO₂`,
                })}
              </p>
            </div>
          </SectionCard>

          {result.status === "no_feasible_solution" && (
            <InfeasiblePanel result={result} request={run.request} currency={run.currency} lang={lang} />
          )}

          {saveError && <ErrorPanel error={saveError} lang={lang} />}

          <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-3">
            {SCENARIO_KEYS.map((key) => (
              <ScenarioCard
                key={key}
                scenarioKey={key}
                scenario={result.scenarios[key]}
                objective={result.objective}
                currency={run.currency}
                lang={lang}
                saving={savingKey !== null || running}
                savedId={run.saved[key]}
                onSave={(scenarioKey) => void handleSaveScenario(scenarioKey)}
              />
            ))}
          </div>

          <SavingsChart ranking={result.ranking} objective={result.objective} currency={run.currency} lang={lang} />

          <SectionCard
            icon="filter"
            title={tOpt("ranking.title", lang)}
            badges={<ProjectedBadges lang={lang} />}
          >
            <RankingTable key={runCount} result={result} currency={run.currency} lang={lang} />
          </SectionCard>

          <SectionCard icon="info" title={tOpt("assumptions.title", lang)} subtitle={tOpt("assumptions.note", lang)}>
            <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: colors.textSecondary }}>
              <li>{tOpt("assumptions.local.discrete", lang)}</li>
              <li>{tOpt("assumptions.local.money", lang, { currency: run.currency })}</li>
              {result.assumptions
                .filter((item): item is string => typeof item === "string")
                .map((item, index) => (
                  <li key={`${index}-${item}`}>{item}</li>
                ))}
            </ul>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
