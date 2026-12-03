/**
 * ENERGIAVIVA AI - Advanced exports, task 15.1 (Req 18.3), no dependencies.
 *
 * - `recommendationsToCsv`: the last recommendation result of a scope
 *   (`RecommendationStorage`), one row per recommendation with priority,
 *   domain, title, impacts, projected figures, investment, complexity,
 *   evidence and the qualified-staff notice.
 * - `summaryToCsv`: the executive-summary indicators, each with its provenance.
 * - `buildExportBundle` + `downloadJson`: a full JSON package of the active
 *   scope (installations, equipment, readings, EHDE results, simulations,
 *   recommendations, settings) with metadata (date, real/demo scope, version).
 *
 * The CSV text comes from `toCsv` of `lib/report.ts` (RFC 4180, BOM, formula
 * guard) and is downloaded with `downloadCsv`.
 *
 * Demo ground truth (Req 16.3) never leaves the app: the bundle is built from
 * an explicit list of fields, none of which is the ground truth, and the JSON
 * serialiser also drops any `ground_truth` / `groundTruth` key it meets.
 *
 * SSR safe: browser APIs are only read inside `downloadJson`.
 */

import { provenanceLabel, toCsv } from "./report";
import type { CsvCell, CsvColumn, CsvOptions, Provenance, ReportOptions } from "./report";
import type {
  BilingualText,
  EnergyReading,
  Equipment,
  EvidenceLevel,
  Installation,
  Language,
  Recommendation,
  RecommendationDomain,
  RecommendationImpactLevel,
  RecommendationKind,
  RecommendationLevel,
  SavedEhdeAnalysis,
  SavedRecommendations,
  SavedSimulation,
} from "./types";

/** Version of the JSON package layout. Increase it when the layout changes. */
export const EXPORT_FORMAT_VERSION = 1;
/** Application release written in the package metadata. */
export const APP_VERSION = "ENERGIAVIVA AI v7";

// ============================================================================
// Helpers
// ============================================================================

function pick(language: Language, es: string, en: string): string {
  return language === "en" ? en : es;
}

function textOf(text: BilingualText | null | undefined, language: Language): string {
  if (!text) return "";
  return language === "en" ? text.en : text.es;
}

const LEVEL_LABELS: Record<Language, Record<RecommendationLevel, string>> = {
  es: { low: "baja", medium: "media", high: "alta" },
  en: { low: "low", medium: "medium", high: "high" },
};

const IMPACT_LABELS: Record<Language, Record<RecommendationImpactLevel, string>> = {
  es: { none: "ninguno", low: "bajo", medium: "medio", high: "alto", not_quantified: "no cuantificado" },
  en: { none: "none", low: "low", medium: "medium", high: "high", not_quantified: "not quantified" },
};

const EVIDENCE_LABELS: Record<Language, Record<EvidenceLevel, string>> = {
  es: { low: "baja", medium: "media", high: "alta", insufficient: "insuficiente" },
  en: { low: "low", medium: "medium", high: "high", insufficient: "insufficient" },
};

const DOMAIN_LABELS: Record<Language, Record<RecommendationDomain, string>> = {
  es: {
    home: "hogar",
    shop: "comercio",
    motor: "motor",
    pump: "bomba",
    compressor: "compresor",
    refrigeration: "refrigeración",
    hvac: "climatización",
    industrial: "industrial",
  },
  en: {
    home: "home",
    shop: "shop",
    motor: "motor",
    pump: "pump",
    compressor: "compressor",
    refrigeration: "refrigeration",
    hvac: "HVAC",
    industrial: "industrial",
  },
};

const KIND_LABELS: Record<Language, Record<RecommendationKind, string>> = {
  es: { corrective: "correctiva", improvement: "mejora", data_collection: "toma de datos" },
  en: { corrective: "corrective", improvement: "improvement", data_collection: "data collection" },
};

function levelLabel(level: RecommendationLevel | null | undefined, language: Language): string {
  return level ? (LEVEL_LABELS[language][level] ?? level) : "";
}

function impactLabel(level: RecommendationImpactLevel | null | undefined, language: Language): string {
  return level ? (IMPACT_LABELS[language][level] ?? level) : "";
}

function evidenceLabel(level: EvidenceLevel | null | undefined, language: Language): string {
  return level ? (EVIDENCE_LABELS[language][level] ?? level) : "";
}

function isQuantified(recommendation: Recommendation): boolean {
  return (
    recommendation.energy_savings_kwh !== null ||
    recommendation.cost_savings_usd !== null ||
    recommendation.co2_savings_kg !== null
  );
}

// ============================================================================
// Recommendations CSV
// ============================================================================

/** One recommendation with the currency of its figures. */
export interface RecommendationRow {
  recommendation: Recommendation;
  /** Currency of `cost_savings_usd` and `investment_usd`, ISO 4217. */
  currency: string;
}

/**
 * Rows of a saved recommendation result, highest priority score first. The
 * currency of each row is the one of the simulation that quantifies it, else
 * `fallbackCurrency`. Null input gives no rows.
 */
export function recommendationRows(
  saved: SavedRecommendations | null | undefined,
  fallbackCurrency: string,
): RecommendationRow[] {
  if (!saved) return [];
  const currencyBySimulation = new Map(saved.simulations.map((item) => [item.id, item.currency] as const));
  return [...saved.result.recommendations]
    .sort((a, b) => b.priority_score - a.priority_score)
    .map((recommendation) => ({
      recommendation,
      currency:
        (recommendation.quantified_by_simulation_id &&
          currencyBySimulation.get(recommendation.quantified_by_simulation_id)) ||
        fallbackCurrency,
    }));
}

/**
 * Columns for recommendations. Savings, investment and payback come from the
 * Simulator, so they are "projected"; a recommendation without figures says
 * "not quantified" in the provenance column.
 */
export function recommendationColumns(options: ReportOptions = {}): CsvColumn<RecommendationRow>[] {
  const lang = options.language ?? "es";
  const yes = pick(lang, "sí", "yes");
  return [
    { header: pick(lang, "Prioridad", "Priority"), value: ({ recommendation: r }) => levelLabel(r.priority, lang) },
    { header: pick(lang, "Puntuación de prioridad", "Priority score"), value: ({ recommendation: r }) => r.priority_score },
    {
      header: pick(lang, "Dominio", "Domain"),
      value: ({ recommendation: r }) => DOMAIN_LABELS[lang][r.domain] ?? r.domain,
    },
    { header: pick(lang, "Tipo", "Kind"), value: ({ recommendation: r }) => KIND_LABELS[lang][r.kind] ?? r.kind },
    { header: pick(lang, "Título", "Title"), value: ({ recommendation: r }) => textOf(r.title, lang) },
    { header: pick(lang, "Descripción", "Description"), value: ({ recommendation: r }) => textOf(r.description, lang) },
    { header: pick(lang, "Motivo", "Rationale"), value: ({ recommendation: r }) => textOf(r.rationale, lang) },
    {
      header: pick(lang, "Impacto energético", "Energy impact"),
      value: ({ recommendation: r }) => impactLabel(r.energy_impact, lang),
    },
    {
      header: pick(lang, "Impacto económico", "Economic impact"),
      value: ({ recommendation: r }) => impactLabel(r.economic_impact, lang),
    },
    {
      header: pick(lang, "Impacto ambiental", "Environmental impact"),
      value: ({ recommendation: r }) => impactLabel(r.environmental_impact, lang),
    },
    {
      header: pick(lang, "Ahorro de energía proyectado (kWh)", "Projected energy savings (kWh)"),
      value: ({ recommendation: r }) => r.energy_savings_kwh,
    },
    {
      header: pick(lang, "Ahorro económico proyectado", "Projected cost savings"),
      value: ({ recommendation: r }) => r.cost_savings_usd,
    },
    {
      header: pick(lang, "CO₂ evitado proyectado (kg)", "Projected avoided CO₂ (kg)"),
      value: ({ recommendation: r }) => r.co2_savings_kg,
    },
    { header: pick(lang, "Moneda", "Currency"), value: ({ currency }) => currency },
    {
      header: pick(lang, "Inversión típica", "Typical investment"),
      value: ({ recommendation: r }) => levelLabel(r.investment, lang),
    },
    { header: pick(lang, "Inversión declarada", "Declared investment"), value: ({ recommendation: r }) => r.investment_usd },
    {
      header: pick(lang, "Retorno simple (años)", "Simple payback (years)"),
      value: ({ recommendation: r }) => r.simple_payback_years,
    },
    { header: pick(lang, "Complejidad", "Complexity"), value: ({ recommendation: r }) => levelLabel(r.complexity, lang) },
    {
      header: pick(lang, "Nivel de evidencia", "Evidence level"),
      value: ({ recommendation: r }) => evidenceLabel(r.evidence_level, lang),
    },
    {
      header: pick(lang, "Requiere personal cualificado", "Requires qualified staff"),
      value: ({ recommendation: r }) => (r.requires_qualified_professional ? yes : "no"),
    },
    {
      header: pick(lang, "Aviso de seguridad", "Safety notice"),
      value: ({ recommendation: r }) => textOf(r.safety_notice, lang),
    },
    {
      header: pick(lang, "Procedencia", "Provenance"),
      value: ({ recommendation: r }) =>
        isQuantified(r) ? provenanceLabel("projected", lang) : pick(lang, "no cuantificado", "not quantified"),
    },
  ];
}

/** CSV of a saved recommendation result; header only when there is none. */
export function recommendationsToCsv(
  saved: SavedRecommendations | null | undefined,
  fallbackCurrency: string,
  options: ReportOptions & CsvOptions = {},
): string {
  return toCsv(recommendationRows(saved, fallbackCurrency), recommendationColumns(options), options);
}

// ============================================================================
// Executive summary CSV
// ============================================================================

/** Data the executive summary is computed from. */
export interface SummaryInput {
  scope: "real" | "demo";
  installations: readonly Installation[];
  equipment: readonly Equipment[];
  readings: readonly EnergyReading[];
  analyses: readonly SavedEhdeAnalysis[];
  simulations: readonly SavedSimulation[];
  recommendations: SavedRecommendations | null;
}

/** One indicator of the executive summary. */
export interface SummaryIndicator {
  /** Stable code, e.g. "energy_total". */
  code: string;
  label: string;
  value: CsvCell;
  unit: string;
  provenance: Provenance;
  /** Extra remark, e.g. "example tariff used". */
  note: string;
}

/**
 * Indicators of the executive summary with their provenance. Readings are
 * measured, energy/cost/CO₂ are calculated, simulation and recommendation
 * savings are projected; in the demo scope observed values are synthetic.
 * Costs get one indicator per currency, never converted.
 */
export function buildSummaryIndicators(input: SummaryInput, options: ReportOptions = {}): SummaryIndicator[] {
  const lang = options.language ?? "es";
  const demo = input.scope === "demo";
  const observed: Provenance = demo ? "synthetic" : "measured";
  const calculated: Provenance = demo ? "synthetic" : "calculated";
  const exampleNote = pick(lang, "incluye valores de ejemplo", "includes example values");

  const equipmentIds = new Set(input.equipment.map((item) => item.id));
  let energy = 0;
  let co2 = 0;
  let withExample = 0;
  const cost = new Map<string, number>();
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  let counted = 0;
  for (const reading of input.readings) {
    if (!equipmentIds.has(reading.equipmentId)) continue;
    counted += 1;
    if (Number.isFinite(reading.energyKwh)) energy += reading.energyKwh;
    if (Number.isFinite(reading.carbonKgCo2)) co2 += reading.carbonKgCo2;
    if (Number.isFinite(reading.costUsd)) {
      const currency = reading.currency ?? "USD";
      cost.set(currency, (cost.get(currency) ?? 0) + reading.costUsd);
    }
    if (reading.tariffSource === "example" || reading.carbonFactorSource === "example") withExample += 1;
    const time = Date.parse(reading.timestamp);
    if (!Number.isNaN(time)) {
      start = Math.min(start, time);
      end = Math.max(end, time);
    }
  }

  let findings = 0;
  let review = 0;
  for (const analysis of input.analyses) {
    for (const finding of analysis.result.findings) {
      findings += 1;
      if (finding.requires_technical_review) review += 1;
    }
  }

  // Best projected saving per equipment, summed (one scenario per equipment).
  const best = new Map<string, SavedSimulation>();
  for (const simulation of input.simulations) {
    const key = simulation.equipmentId ?? "__manual__";
    const current = best.get(key);
    if (!current || simulation.result.savings_kwh > current.result.savings_kwh) best.set(key, simulation);
  }
  let bestKwh = 0;
  let bestCo2 = 0;
  const bestMoney = new Map<string, number>();
  for (const simulation of best.values()) {
    if (Number.isFinite(simulation.result.savings_kwh)) bestKwh += simulation.result.savings_kwh;
    if (Number.isFinite(simulation.result.savings_co2_kg)) bestCo2 += simulation.result.savings_co2_kg;
    if (Number.isFinite(simulation.result.savings_usd)) {
      bestMoney.set(simulation.currency, (bestMoney.get(simulation.currency) ?? 0) + simulation.result.savings_usd);
    }
  }

  const recommendations = input.recommendations?.result.recommendations ?? [];
  const highPriority = recommendations.filter((item) => item.priority === "high").length;
  const qualified = recommendations.filter((item) => item.requires_qualified_professional).length;

  const rows: SummaryIndicator[] = [
    {
      code: "scope",
      label: pick(lang, "Ámbito", "Scope"),
      value: demo ? pick(lang, "demostración", "demo") : pick(lang, "real", "real"),
      unit: "",
      provenance: observed,
      note: demo ? pick(lang, "datos sintéticos", "synthetic data") : "",
    },
    {
      code: "period_start",
      label: pick(lang, "Inicio del período", "Period start"),
      value: Number.isFinite(start) ? new Date(start).toISOString() : "",
      unit: "ISO 8601",
      provenance: observed,
      note: "",
    },
    {
      code: "period_end",
      label: pick(lang, "Fin del período", "Period end"),
      value: Number.isFinite(end) ? new Date(end).toISOString() : "",
      unit: "ISO 8601",
      provenance: observed,
      note: "",
    },
    {
      code: "installations",
      label: pick(lang, "Instalaciones", "Installations"),
      value: input.installations.length,
      unit: "",
      provenance: observed,
      note: "",
    },
    {
      code: "equipment",
      label: pick(lang, "Equipos", "Equipment"),
      value: input.equipment.length,
      unit: "",
      provenance: observed,
      note: "",
    },
    {
      code: "readings",
      label: pick(lang, "Lecturas", "Readings"),
      value: counted,
      unit: "",
      provenance: observed,
      note: "",
    },
    {
      code: "energy_total",
      label: pick(lang, "Energía total", "Total energy"),
      value: energy,
      unit: "kWh",
      provenance: calculated,
      note: "",
    },
  ];
  const currencies = [...cost.keys()].sort();
  for (const currency of currencies) {
    rows.push({
      code: `cost_total_${currency}`,
      label: pick(lang, "Costo total", "Total cost"),
      value: cost.get(currency) ?? 0,
      unit: currency,
      provenance: calculated,
      note: withExample > 0 ? exampleNote : "",
    });
  }
  rows.push(
    {
      code: "co2_total",
      label: pick(lang, "Emisiones totales", "Total emissions"),
      value: co2,
      unit: "kg CO₂",
      provenance: calculated,
      note: withExample > 0 ? exampleNote : "",
    },
    {
      code: "findings_total",
      label: pick(lang, "Hallazgos del Centro IA", "AI Center findings"),
      value: findings,
      unit: "",
      provenance: calculated,
      note: pick(lang, "patrones que requieren revisión, no fallos confirmados", "patterns for review, not confirmed faults"),
    },
    {
      code: "findings_review",
      label: pick(lang, "Hallazgos que requieren revisión técnica", "Findings requiring technical review"),
      value: review,
      unit: "",
      provenance: calculated,
      note: "",
    },
    {
      code: "simulations",
      label: pick(lang, "Simulaciones guardadas", "Saved simulations"),
      value: input.simulations.length,
      unit: "",
      provenance: "projected",
      note: "",
    },
    {
      code: "best_savings_energy",
      label: pick(lang, "Mejor ahorro proyectado (suma por equipo)", "Best projected saving (sum per equipment)"),
      value: best.size > 0 ? bestKwh : null,
      unit: "kWh",
      provenance: "projected",
      note: pick(lang, "estimación, no ahorro garantizado", "estimate, not a guaranteed saving"),
    },
  );
  for (const currency of [...bestMoney.keys()].sort()) {
    rows.push({
      code: `best_savings_cost_${currency}`,
      label: pick(lang, "Mejor ahorro económico proyectado", "Best projected cost saving"),
      value: bestMoney.get(currency) ?? 0,
      unit: currency,
      provenance: "projected",
      note: "",
    });
  }
  rows.push(
    {
      code: "best_savings_co2",
      label: pick(lang, "Mejor CO₂ evitado proyectado", "Best projected avoided CO₂"),
      value: best.size > 0 ? bestCo2 : null,
      unit: "kg CO₂",
      provenance: "projected",
      note: "",
    },
    {
      code: "recommendations",
      label: pick(lang, "Recomendaciones", "Recommendations"),
      value: recommendations.length,
      unit: "",
      provenance: "projected",
      note: pick(lang, "propuestas; ninguna se aplica automáticamente", "proposals; none is applied automatically"),
    },
    {
      code: "recommendations_high",
      label: pick(lang, "Recomendaciones de prioridad alta", "High-priority recommendations"),
      value: recommendations.length > 0 ? highPriority : null,
      unit: "",
      provenance: "projected",
      note: "",
    },
    {
      code: "recommendations_qualified",
      label: pick(lang, "Recomendaciones que requieren personal cualificado", "Recommendations requiring qualified staff"),
      value: recommendations.length > 0 ? qualified : null,
      unit: "",
      provenance: "projected",
      note: "",
    },
  );
  return rows;
}

/** Columns of the summary CSV: code, indicator, value, unit, provenance, note. */
export function summaryColumns(options: ReportOptions = {}): CsvColumn<SummaryIndicator>[] {
  const lang = options.language ?? "es";
  return [
    { header: pick(lang, "Código", "Code"), value: (row) => row.code },
    { header: pick(lang, "Indicador", "Indicator"), value: (row) => row.label },
    { header: pick(lang, "Valor", "Value"), value: (row) => row.value },
    { header: pick(lang, "Unidad", "Unit"), value: (row) => row.unit },
    { header: pick(lang, "Procedencia", "Provenance"), value: (row) => provenanceLabel(row.provenance, lang) },
    { header: pick(lang, "Nota", "Note"), value: (row) => row.note },
  ];
}

/** CSV of the executive summary indicators. */
export function summaryToCsv(input: SummaryInput, options: ReportOptions & CsvOptions = {}): string {
  return toCsv(buildSummaryIndicators(input, options), summaryColumns(options), options);
}

// ============================================================================
// Full JSON package
// ============================================================================

/** Settings written in the package. */
export interface ExportSettings {
  currency: string;
  tariff: { value: number; isExample: boolean };
  carbonFactor: { value: number; isExample: boolean };
}

/** Input of {@link buildExportBundle}: the active scope, without ground truth. */
export interface ExportBundleInput extends SummaryInput {
  settings: ExportSettings;
  /** Export time, ISO 8601. Default: now. */
  exportedAt?: string;
}

/** JSON package of one scope. */
export interface ExportBundle {
  metadata: {
    app: string;
    formatVersion: number;
    exportedAt: string;
    scope: "real" | "demo";
    /** True in the demo scope: every observed value is synthetic. */
    synthetic: boolean;
    counts: Record<"installations" | "equipment" | "readings" | "ehdeResults" | "simulations" | "recommendations", number>;
    notice: BilingualText;
  };
  settings: ExportSettings;
  installations: Installation[];
  equipment: Equipment[];
  readings: EnergyReading[];
  ehdeResults: SavedEhdeAnalysis[];
  simulations: SavedSimulation[];
  recommendations: SavedRecommendations | null;
}

/** Keys that hold demo ground truth; dropped wherever they appear (Req 16.3). */
const GROUND_TRUTH_KEYS = new Set(["ground_truth", "groundTruth"]);

/**
 * Package of the active scope. Only the listed collections are copied, so the
 * demo ground truth (stored under its own key) is never part of it.
 */
export function buildExportBundle(input: ExportBundleInput): ExportBundle {
  const recommendationsCount = input.recommendations?.result.recommendations.length ?? 0;
  return {
    metadata: {
      app: APP_VERSION,
      formatVersion: EXPORT_FORMAT_VERSION,
      exportedAt: input.exportedAt ?? new Date().toISOString(),
      scope: input.scope,
      synthetic: input.scope === "demo",
      counts: {
        installations: input.installations.length,
        equipment: input.equipment.length,
        readings: input.readings.length,
        ehdeResults: input.analyses.length,
        simulations: input.simulations.length,
        recommendations: recommendationsCount,
      },
      notice: {
        es: "Exportación de datos locales. Las simulaciones y recomendaciones son proyecciones; los hallazgos requieren revisión técnica. No incluye la verdad fundamental de la demo.",
        en: "Export of local data. Simulations and recommendations are projections; findings require technical review. It does not include the demo ground truth.",
      },
    },
    settings: input.settings,
    installations: [...input.installations],
    equipment: [...input.equipment],
    readings: [...input.readings],
    ehdeResults: [...input.analyses],
    simulations: [...input.simulations],
    recommendations: input.recommendations,
  };
}

/** Pretty JSON of a bundle; any ground-truth key, at any depth, is left out. */
export function bundleToJson(bundle: ExportBundle): string {
  return JSON.stringify(bundle, (key, value: unknown) => (GROUND_TRUTH_KEYS.has(key) ? undefined : value), 2);
}

/** Characters that are not valid in file names on common systems. */
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

/**
 * Downloads `json` as a .json file (Blob + object URL, revoked after the
 * click). Returns false during SSR or when the browser APIs are missing.
 */
export function downloadJson(filename: string, json: string): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return false;
  }
  const base = filename.replace(INVALID_FILENAME_CHARS, "_").trim() || "energiaviva";
  const name = base.toLowerCase().endsWith(".json") ? base : `${base}.json`;
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return true;
}
