/**
 * ENERGIAVIVA AI - Shared theme of the Recharts chart library (V7, task 2.5).
 *
 * Pure module: no React and no browser APIs, so Server and Client Components
 * can import it. It holds the dark-theme palette (emerald and petrol blue from
 * `lib/effects.ts`), the visual encoding of data provenance (Req 14.4), the
 * data shapes shared by the charts and the locale-aware formatters used by
 * axes and tooltips.
 *
 * Provenance encoding, applied the same way in every chart:
 * - measured:   solid line or opaque bar, emerald.
 * - calculated: solid line or opaque bar, petrol blue.
 * - simulated:  dashed line, or translucent bar with a dashed outline, light emerald.
 * - projected:  dotted line, or translucent bar with a dotted outline, light petrol blue.
 * Simulated and projected values also carry a text label received through
 * props (the explicit SIMULADO / PROYECTADO legend), so colour is never the
 * only cue.
 */

import { colors } from "@/lib/effects";
import type { AnomalySeverity, DataSource, EnergyReading, Language } from "@/lib/types";

// ============================================================================
// Shared data shapes and props
// ============================================================================

/** Origin of a plotted value (Req 14.4). */
export type Provenance = "measured" | "calculated" | "simulated" | "projected";

/**
 * Visible label of each provenance, already translated. `simulated` and
 * `projected` are the explicit SIMULADO / PROYECTADO legend.
 */
export interface ProvenanceLabels {
  /** Measured_Data, e.g. "Medido". */
  measured: string;
  /** Calculated_Data, e.g. "Calculado". */
  calculated: string;
  /** Simulated_Data, e.g. "SIMULADO". */
  simulated: string;
  /** Projected_Data, e.g. "PROYECTADO". */
  projected: string;
}

/** One plotted point. */
export interface PlotPoint {
  /** Position on the x axis: ISO 8601 timestamp, category label, or 0-based reading index (count). */
  x: string | number;
  /** Value in the chart unit. null (or any non-finite number) is drawn as a gap and never filled in. */
  y: number | null;
}

/** Plotted point with its provenance. */
export interface SeriesPoint extends PlotPoint {
  /** Origin of `y`; "measured" when missing. */
  provenance?: Provenance;
}

/** Props shared by every chart. Every visible text arrives already translated (i18n). */
export interface ChartBaseProps {
  /** Accessible description of the chart, used as the aria-label of its role="img" area. */
  ariaLabel: string;
  /** Message of the empty state shown when there is nothing to plot. */
  emptyLabel: string;
  /** Visible title. */
  title?: string;
  /** Visible subtitle. */
  subtitle?: string;
  /** BCP 47 locale for numbers and dates, e.g. `chartLocale(lang)`. Default "es-AR". */
  locale?: string;
  /** Height of the plot area, px. */
  height?: number;
  /** Extra classes of the outer wrapper. */
  className?: string;
}

/** Unit of the plotted values: a physical unit symbol, or a currency. */
export type ValueUnitProps =
  | {
      /** Unit symbol shown on the axis and in tooltips, e.g. "kWh", "W" or "kg CO₂" (see `UNITS`). */
      unit: string;
      currency?: undefined;
    }
  | {
      /** ISO 4217 code, e.g. "USD": the values are money in this currency (Req 18.2). */
      currency: string;
      unit?: undefined;
    };

// ============================================================================
// Constants
// ============================================================================

/** Unit symbols used by the charts. */
export const UNITS = {
  energy: "kWh",
  power: "W",
  emissions: "kg CO₂",
} as const;

/** Locale used when a chart receives none (the app defaults to Spanish). */
export const DEFAULT_CHART_LOCALE = "es-AR";

/** Default height of a plot area, px. */
export const DEFAULT_CHART_HEIGHT = 280;

/** Text shown for a missing or non-finite value. */
export const NO_VALUE = "—";

/** Locale of each UI language, matching the dates the pages already format. */
export function chartLocale(lang: Language): string {
  return lang === "es" ? "es-AR" : "en-US";
}

// ============================================================================
// Palette (dark background; emerald and petrol blue from lib/effects.ts)
// ============================================================================

/** Colours of frames, axes, tooltips and reference elements. */
export const chartColors = {
  surface: colors.surface,
  text: colors.textPrimary,
  textSecondary: colors.textSecondary,
  textMuted: colors.textMuted,
  frameBorder: "rgba(16, 185, 129, 0.12)",
  grid: "rgba(255, 255, 255, 0.06)",
  axis: "rgba(255, 255, 255, 0.14)",
  cursorLine: "rgba(163, 163, 163, 0.35)",
  cursorFill: "rgba(255, 255, 255, 0.04)",
  tooltipBackground: "rgba(10, 10, 10, 0.96)",
  tooltipBorder: "rgba(16, 185, 129, 0.35)",
  emptyBorder: "rgba(255, 255, 255, 0.08)",
  projectedBadge: "#7dd3fc",
  band: colors.petrolLight,
  baseline: "#d4d4d4",
  reference: "#a3a3a3",
  marker: "#fbbf24",
  disagreement: colors.warning,
  note: "#fcd34d",
} as const;

/** Stroke and fill of one provenance. */
export interface ProvenanceStyle {
  /** Line, bar and swatch colour. */
  color: string;
  /** SVG stroke-dasharray; undefined means a solid stroke. */
  dash?: string;
  /** Line opacity, 0-1. */
  strokeOpacity: number;
  /** Bar and swatch fill opacity, 0-1. */
  fillOpacity: number;
}

/** Drawing order of the provenances in lines, legends and badges. */
export const PROVENANCE_ORDER: readonly Provenance[] = [
  "measured",
  "calculated",
  "simulated",
  "projected",
];

/** Visual encoding of each provenance (Req 14.4). */
export const PROVENANCE_STYLE: Readonly<Record<Provenance, ProvenanceStyle>> = {
  measured: { color: colors.emeraldLight, strokeOpacity: 1, fillOpacity: 0.85 },
  calculated: { color: colors.petrolLight, strokeOpacity: 1, fillOpacity: 0.85 },
  simulated: { color: "#6ee7b7", dash: "6 4", strokeOpacity: 0.9, fillOpacity: 0.3 },
  projected: { color: "#7dd3fc", dash: "2 4", strokeOpacity: 0.9, fillOpacity: 0.3 },
};

/** Categorical colours (equipment, installations, methods), alternating emerald and petrol blue. */
export const SERIES_COLORS: readonly string[] = [
  colors.emeraldLight,
  colors.petrolLight,
  "#a7f3d0",
  "#7dd3fc",
  colors.emerald,
  "#38bdf8",
  "#6ee7b7",
  "#bae6fd",
];

/** Categorical colour of position `index`, cycling through `SERIES_COLORS`. */
export function seriesColor(index: number): string {
  const size = SERIES_COLORS.length;
  return SERIES_COLORS[((index % size) + size) % size];
}

/** Marker colour of each Anomaly_Detector severity (amber tones: a pattern to review, not a fault). */
export const SEVERITY_COLORS: Readonly<Record<AnomalySeverity, string>> = {
  low: "#fde68a",
  medium: "#fbbf24",
  high: "#f97316",
};

// ============================================================================
// Shared Recharts settings
// ============================================================================

/** Axis tick text. */
export const AXIS_TICK = { fill: colors.textSecondary, fontSize: 11 };

/** Axis line. */
export const AXIS_LINE = { stroke: chartColors.axis };

/**
 * Plot margins, px. The right margin leaves room for half of the last x tick
 * (`interval="preserveStartEnd"` centres it on the last point), the left one
 * for the rotated y-axis title, so no text is clipped by the SVG edge.
 */
export const CHART_MARGIN = { top: 12, right: 24, bottom: 8, left: 8 };

/** Rounded top corners of vertical bars. */
export const BAR_RADIUS: [number, number, number, number] = [3, 3, 0, 0];

/** Rounded right corners of horizontal bars. */
export const HORIZONTAL_BAR_RADIUS: [number, number, number, number] = [0, 3, 3, 0];

/**
 * Style of the Recharts tooltip wrapper. Recharts 2.15 positions it
 * `absolute` without a z-index, so later positioned siblings (legend, next
 * card) painted over it; z-index 20 keeps it above the cards and below the
 * sticky top bar (z-30).
 */
export const TOOLTIP_WRAPPER_STYLE = { outline: "none", zIndex: 20 };

/** Vertical label of a y axis showing `text` (a unit or a name); undefined when `text` is empty. */
export function axisTitle(text: string): Record<string, unknown> | undefined {
  if (!text) return undefined;
  return {
    value: text,
    angle: -90,
    position: "insideLeft",
    fill: colors.textSecondary,
    fontSize: 11,
    style: { textAnchor: "middle" },
  };
}

/** `height` when it is a positive finite number, otherwise `fallback`. */
export function resolveHeight(height: number | undefined, fallback: number): number {
  return isFiniteNumber(height) && height > 0 ? height : fallback;
}

// ============================================================================
// Guards
// ============================================================================

/** True for a finite number; NaN, Infinity, null and non-numbers are rejected. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** True for one of the four provenances. */
export function isProvenance(value: unknown): value is Provenance {
  return typeof value === "string" && (PROVENANCE_ORDER as readonly string[]).includes(value);
}

/** True for simulated and projected values, which need the SIMULADO / PROYECTADO label. */
export function isProjectedProvenance(provenance: Provenance): boolean {
  return provenance === "simulated" || provenance === "projected";
}

// ============================================================================
// Formatters
// ============================================================================

function fractionDigitsFor(value: number): number {
  const abs = Math.abs(value);
  if (abs >= 1000) return 0;
  if (abs >= 100) return 1;
  if (abs >= 1) return 2;
  return 3;
}

/** Locale-formatted number; `NO_VALUE` when missing or non-finite. */
export function formatNumber(
  value: number | null | undefined,
  locale: string,
  maximumFractionDigits?: number,
): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  const digits = maximumFractionDigits ?? fractionDigitsFor(value);
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  } catch {
    return value.toFixed(digits);
  }
}

/** Short axis tick, e.g. "1,2 mil" (es-AR) or "1.2K" (en-US); empty when non-finite. */
export function formatCompact(value: number, locale: string): string {
  if (!isFiniteNumber(value)) return "";
  try {
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
  } catch {
    return String(value);
  }
}

/** Number followed by its unit symbol, e.g. "12,5 kWh"; `NO_VALUE` when missing. */
export function formatQuantity(
  value: number | null | undefined,
  unit: string,
  locale: string,
  maximumFractionDigits?: number,
): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  const text = formatNumber(value, locale, maximumFractionDigits);
  return unit ? `${text}\u00a0${unit}` : text;
}

/** Money in `currency` (ISO 4217), e.g. "US$ 12,50"; falls back to "12,5 USD" for unknown codes. */
export function formatCurrency(value: number | null | undefined, currency: string, locale: string): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
  } catch {
    return `${formatNumber(value, locale, 2)}\u00a0${currency}`;
  }
}

/** Percentage of a fraction, e.g. 0.123 → "12,3 %"; `NO_VALUE` when missing. */
export function formatPercent(fraction: number | null | undefined, locale: string): string {
  if (!isFiniteNumber(fraction)) return NO_VALUE;
  try {
    return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(fraction);
  } catch {
    return `${(fraction * 100).toFixed(1)} %`;
  }
}

/** Value in its unit or currency, as declared by `ValueUnitProps`. */
export function formatValue(
  value: number | null | undefined,
  valueUnit: { unit?: string; currency?: string },
  locale: string,
): string {
  if (valueUnit.currency) return formatCurrency(value, valueUnit.currency, locale);
  return formatQuantity(value, valueUnit.unit ?? "", locale);
}

/** `text` cut to `max` characters with an ellipsis. */
export function truncateLabel(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Epoch milliseconds of an ISO 8601 string; null for anything else. */
export function parseIsoTime(x: string | number): number | null {
  if (typeof x !== "string" || !ISO_DATE_PREFIX.test(x)) return null;
  const ms = Date.parse(x);
  return Number.isFinite(ms) ? ms : null;
}

/** Time covered by the ISO 8601 values of `xs`, ms; 0 when fewer than two are dates. */
export function isoSpanMs(xs: ReadonlyArray<string | number>): number {
  let min = Infinity;
  let max = -Infinity;
  for (const x of xs) {
    const ms = parseIsoTime(x);
    if (ms === null) continue;
    if (ms < min) min = ms;
    if (ms > max) max = ms;
  }
  return max > min ? max - min : 0;
}

/**
 * Text of an x value. ISO 8601 dates become locale dates: short ticks sized to
 * `spanMs` (hours for a day or less, day and month up to a year, month and
 * year beyond) or a full date and time for tooltips. Date-only strings are
 * read as UTC so they never shift by a day. Numbers are locale-formatted and
 * other strings are returned as they are.
 */
export function formatX(x: string | number, locale: string, mode: "tick" | "full", spanMs: number): string {
  if (typeof x === "number") return formatNumber(x, locale);
  const ms = parseIsoTime(x);
  if (ms === null) return x;
  const dateOnly = ISO_DATE_ONLY.test(x);
  const zone: Intl.DateTimeFormatOptions = dateOnly ? { timeZone: "UTC" } : {};
  let options: Intl.DateTimeFormatOptions;
  if (mode === "full") {
    options = dateOnly ? { dateStyle: "medium", ...zone } : { dateStyle: "medium", timeStyle: "short" };
  } else if (!dateOnly && spanMs > 0 && spanMs <= 36 * HOUR_MS) {
    options = { hour: "2-digit", minute: "2-digit" };
  } else if (spanMs <= 366 * DAY_MS) {
    options = { day: "numeric", month: "short", ...zone };
  } else {
    options = { month: "short", year: "2-digit", ...zone };
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(ms);
  } catch {
    return x;
  }
}

// ============================================================================
// Adapters from lib/types.ts
// ============================================================================

/**
 * Provenance of a value taken from a stored reading: "simulated" for simulated
 * readings, "calculated" for estimated ones, otherwise `fallback` ("measured"
 * for `powerW`, "calculated" for `energyKwh`, which the backend computes).
 * Demo readings keep `fallback`; the demo banner labels them as synthetic
 * (Req 16.4).
 */
export function provenanceOfReading(
  dataSource: DataSource | undefined,
  fallback: "measured" | "calculated",
): Provenance {
  if (dataSource === "simulated") return "simulated";
  if (dataSource === "estimated") return "calculated";
  return fallback;
}

function compareTimes(a: number, b: number): number {
  const finiteA = Number.isFinite(a);
  const finiteB = Number.isFinite(b);
  if (finiteA && finiteB) return a - b;
  if (finiteA) return -1;
  if (finiteB) return 1;
  return 0;
}

/**
 * Series of one magnitude of stored readings, sorted by timestamp (readings
 * with an invalid timestamp go last): `energyKwh` in kWh (Calculated_Data) or
 * `powerW` in W (Measured_Power). Non-finite values become gaps.
 */
export function readingsToSeries(
  readings: readonly EnergyReading[],
  magnitude: "energyKwh" | "powerW",
): SeriesPoint[] {
  const fallback = magnitude === "powerW" ? "measured" : "calculated";
  return readings
    .map((reading) => ({ reading, time: Date.parse(reading.timestamp) }))
    .sort((a, b) => compareTimes(a.time, b.time))
    .map(({ reading }) => {
      const value = reading[magnitude];
      return {
        x: reading.timestamp,
        y: isFiniteNumber(value) ? value : null,
        provenance: provenanceOfReading(reading.dataSource, fallback),
      };
    });
}
