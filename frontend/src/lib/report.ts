/**
 * ENERGIAVIVA AI - Report utilities (CSV export and printing), no dependencies.
 *
 * - `toCsv` builds RFC 4180 text: fields with the separator, quotes or line
 *   breaks are quoted and inner quotes doubled; records end with CRLF. It can
 *   prepend a UTF-8 BOM so Excel detects the encoding, and the separator can be
 *   "," or ";" (Spanish regional settings, where numbers use a decimal comma).
 * - Formula injection: a text cell starting with =, +, -, @, tab or carriage
 *   return gets a leading apostrophe, unless the text is a plain number.
 * - Row builders for readings, EHDE findings and saved simulations add a
 *   provenance column (measured / calculated / synthetic / simulated /
 *   projected), so observed and projected data stay apart in the export.
 *
 * SSR safe: nothing touches `window` or `document` at import time; the browser
 * APIs are only read inside `downloadCsv` and `printReport`.
 */

import type {
  EnergyReading,
  Finding,
  Language,
  SavedSimulation,
} from "./types";

// ============================================================================
// CSV core
// ============================================================================

/** Value of one CSV cell. null, undefined and non-finite numbers become an empty cell. */
export type CsvCell = string | number | boolean | null | undefined;

/** One CSV column: its header and how to read the cell from a row. */
export interface CsvColumn<T> {
  /** Header text. */
  header: string;
  /** Cell value of `row`. */
  value: (row: T) => CsvCell;
}

/** Field separator: "," (RFC 4180) or ";" (Spanish regional settings in Excel). */
export type CsvSeparator = "," | ";";

/** Options of {@link toCsv}. */
export interface CsvOptions {
  /** Field separator. Default ",". */
  separator?: CsvSeparator;
  /** Prepend a UTF-8 BOM so Excel reads accents and symbols correctly. Default true. */
  bom?: boolean;
  /** Write numbers with a decimal comma. Default: true when the separator is ";". */
  decimalComma?: boolean;
  /** Text of boolean cells. Default { true: "sí", false: "no" }. */
  booleanLabels?: { true: string; false: string };
}

const UTF8_BOM = "\uFEFF";
const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];
const NUMERIC_TEXT = /^[+-]?(\d+([.,]\d+)?|[.,]\d+)([eE][+-]?\d+)?$/;

function formatNumber(value: number, decimalComma: boolean): string {
  if (!Number.isFinite(value)) return "";
  const text = String(value);
  return decimalComma ? text.replace(".", ",") : text;
}

/** Neutralises text that a spreadsheet would run as a formula. Plain numbers are left as they are. */
function guardFormula(text: string): string {
  if (text === "" || NUMERIC_TEXT.test(text.trim())) return text;
  return FORMULA_PREFIXES.some((prefix) => text.startsWith(prefix)) ? `'${text}` : text;
}

/** Quotes a field when it holds the separator, a quote or a line break (RFC 4180). */
function quoteField(text: string, separator: CsvSeparator): string {
  if (text.includes(separator) || /["\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function cellText(value: CsvCell, options: Required<CsvOptions>): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return formatNumber(value, options.decimalComma);
  if (typeof value === "boolean") {
    return value ? options.booleanLabels.true : options.booleanLabels.false;
  }
  return guardFormula(value);
}

/** Builds the CSV text of `rows` with one field per column. Headers are escaped and guarded like any cell. */
export function toCsv<T>(rows: readonly T[], columns: readonly CsvColumn<T>[], options: CsvOptions = {}): string {
  const separator = options.separator ?? ",";
  const resolved: Required<CsvOptions> = {
    separator,
    bom: options.bom ?? true,
    decimalComma: options.decimalComma ?? separator === ";",
    booleanLabels: options.booleanLabels ?? { true: "sí", false: "no" },
  };
  const line = (cells: CsvCell[]): string =>
    cells.map((cell) => quoteField(cellText(cell, resolved), separator)).join(separator);

  const lines = [line(columns.map((column) => column.header))];
  for (const row of rows) {
    lines.push(line(columns.map((column) => column.value(row))));
  }
  return (resolved.bom ? UTF8_BOM : "") + lines.join("\r\n") + "\r\n";
}

/** Characters that are not valid in file names on common systems. */
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

/**
 * Downloads `csv` as a file in the browser (Blob + object URL, revoked after
 * the click). Returns false during SSR or when the browser APIs are missing.
 */
export function downloadCsv(filename: string, csv: string): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return false;
  }
  const base = filename.replace(INVALID_FILENAME_CHARS, "_").trim() || "reporte";
  const name = base.toLowerCase().endsWith(".csv") ? base : `${base}.csv`;

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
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
    // Revoke on the next task so the download has started.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return true;
}

/** Opens the print dialog (the user can save as PDF). Returns false outside the browser. */
export function printReport(): boolean {
  if (typeof window === "undefined" || typeof window.print !== "function") return false;
  window.print();
  return true;
}

// ============================================================================
// Provenance
// ============================================================================

/** Where an exported value comes from, so observed data stays apart from projections. */
export type Provenance = "measured" | "calculated" | "synthetic" | "simulated" | "projected";

const PROVENANCE_LABELS: Record<Language, Record<Provenance, string>> = {
  es: {
    measured: "medido",
    calculated: "calculado",
    synthetic: "sintético",
    simulated: "simulado",
    projected: "proyectado",
  },
  en: {
    measured: "measured",
    calculated: "calculated",
    synthetic: "synthetic",
    simulated: "simulated",
    projected: "projected",
  },
};

/** Label of a provenance in the UI language. */
export function provenanceLabel(provenance: Provenance, language: Language = "es"): string {
  return PROVENANCE_LABELS[language][provenance];
}

/**
 * Provenance of a reading: demo data is synthetic, simulated and estimated
 * readings are not measurements; manual and CSV entries (and readings saved
 * before V7 without `dataSource`) count as measured.
 */
export function readingProvenance(reading: EnergyReading): Provenance {
  switch (reading.dataSource) {
    case "demo":
      return "synthetic";
    case "simulated":
      return "simulated";
    case "estimated":
      return "calculated";
    default:
      return "measured";
  }
}

/** Common options of the row builders. */
export interface ReportOptions {
  /** Language of headers and labels. Default "es". */
  language?: Language;
}

/** Equipment names by id, used to show names instead of ids. */
export type EquipmentNames = Readonly<Record<string, string>> | ReadonlyMap<string, string>;

function equipmentName(names: EquipmentNames | undefined, id: string): string {
  if (!names) return id;
  const name = names instanceof Map ? names.get(id) : (names as Readonly<Record<string, string>>)[id];
  return name ?? id;
}

function pick(language: Language, es: string, en: string): string {
  return language === "en" ? en : es;
}

function joinList(items: readonly string[] | undefined): string {
  return (items ?? []).join("; ");
}

// ============================================================================
// Row builders
// ============================================================================

/** Columns for readings: date, equipment, power, duration, energy, cost and currency, CO₂, provenance and example flag. */
export function readingColumns(
  equipmentNames?: EquipmentNames,
  options: ReportOptions = {},
): CsvColumn<EnergyReading>[] {
  const lang = options.language ?? "es";
  return [
    { header: pick(lang, "Fecha", "Date"), value: (r) => r.timestamp },
    { header: pick(lang, "Equipo", "Equipment"), value: (r) => equipmentName(equipmentNames, r.equipmentId) },
    { header: pick(lang, "Potencia (W)", "Power (W)"), value: (r) => r.powerW },
    { header: pick(lang, "Duración (h)", "Duration (h)"), value: (r) => r.durationH },
    { header: pick(lang, "Energía (kWh)", "Energy (kWh)"), value: (r) => r.energyKwh },
    { header: pick(lang, "Costo", "Cost"), value: (r) => r.costUsd },
    // Readings without `currency` were calculated in USD.
    { header: pick(lang, "Moneda", "Currency"), value: (r) => r.currency ?? "USD" },
    { header: pick(lang, "CO₂ (kg)", "CO₂ (kg)"), value: (r) => r.carbonKgCo2 },
    { header: pick(lang, "Procedencia", "Provenance"), value: (r) => provenanceLabel(readingProvenance(r), lang) },
    {
      header: pick(lang, "Valor de ejemplo", "Example value"),
      value: (r) =>
        r.tariffSource === "example" || r.carbonFactorSource === "example"
          ? pick(lang, "sí", "yes")
          : "no",
    },
  ];
}

/** CSV of readings. */
export function readingsToCsv(
  readings: readonly EnergyReading[],
  equipmentNames?: EquipmentNames,
  options: ReportOptions & CsvOptions = {},
): string {
  return toCsv(readings, readingColumns(equipmentNames, options), options);
}

/** Options of the finding columns. */
export interface FindingReportOptions extends ReportOptions {
  /** True when the findings come from the synthetic demo data. Default false. */
  synthetic?: boolean;
}

/**
 * Columns for EHDE findings. Their values are computed by the backend from the
 * readings, so the provenance is "calculated" ("synthetic" for demo data).
 */
export function findingColumns(
  equipmentNames?: EquipmentNames,
  options: FindingReportOptions = {},
): CsvColumn<Finding>[] {
  const lang = options.language ?? "es";
  const provenance = provenanceLabel(options.synthetic ? "synthetic" : "calculated", lang);
  return [
    { header: pick(lang, "Equipo", "Equipment"), value: (f) => equipmentName(equipmentNames, f.equipmentId) },
    { header: pick(lang, "Inicio", "Start"), value: (f) => f.period.start },
    { header: pick(lang, "Fin", "End"), value: (f) => f.period.end },
    { header: pick(lang, "Magnitud", "Magnitude"), value: (f) => f.magnitude },
    { header: pick(lang, "Valor observado", "Observed value"), value: (f) => f.observedValue },
    { header: pick(lang, "Valor esperado", "Expected value"), value: (f) => f.expectedBehavior },
    { header: pick(lang, "Desviación", "Deviation"), value: (f) => f.deviationMagnitude },
    { header: pick(lang, "Clasificación", "Classification"), value: (f) => f.classification },
    { header: pick(lang, "Nivel de evidencia", "Evidence level"), value: (f) => f.evidenceLevel },
    { header: pick(lang, "Métodos coincidentes", "Agreeing methods"), value: (f) => f.agreeingMethods },
    { header: pick(lang, "Algoritmos", "Algorithms"), value: (f) => joinList(f.contributingAlgorithms) },
    { header: pick(lang, "Causas posibles", "Possible causes"), value: (f) => joinList(f.possibleCauses) },
    { header: pick(lang, "Causas demostradas", "Demonstrated causes"), value: (f) => joinList(f.demonstratedCauses) },
    { header: pick(lang, "Acciones sugeridas", "Suggested actions"), value: (f) => joinList(f.suggestedActions) },
    { header: pick(lang, "Limitaciones", "Limitations"), value: (f) => joinList(f.limitations) },
    { header: pick(lang, "Procedencia", "Provenance"), value: () => provenance },
  ];
}

/** CSV of EHDE findings. */
export function findingsToCsv(
  findings: readonly Finding[],
  equipmentNames?: EquipmentNames,
  options: FindingReportOptions & CsvOptions = {},
): string {
  return toCsv(findings, findingColumns(equipmentNames, options), options);
}

/**
 * Columns for saved simulations: base, projected and savings in energy, money
 * and CO₂, investment, payback and assumptions. Every figure is Projected_Data.
 */
export function simulationColumns(options: ReportOptions = {}): CsvColumn<SavedSimulation>[] {
  const lang = options.language ?? "es";
  const projected = provenanceLabel("projected", lang);
  return [
    { header: pick(lang, "Nombre", "Name"), value: (s) => s.name },
    { header: pick(lang, "Fecha", "Date"), value: (s) => s.createdAt },
    {
      header: pick(lang, "Modo", "Mode"),
      value: (s) => (s.mode === "measures" ? pick(lang, "medidas", "measures") : pick(lang, "alternativa", "alternative")),
    },
    { header: pick(lang, "Equipo", "Equipment"), value: (s) => s.equipmentName ?? s.equipmentId ?? "" },
    { header: pick(lang, "Período (días)", "Period (days)"), value: (s) => s.request.period_days },
    { header: pick(lang, "Energía base (kWh)", "Base energy (kWh)"), value: (s) => s.result.base_energy_kwh },
    { header: pick(lang, "Energía proyectada (kWh)", "Projected energy (kWh)"), value: (s) => s.result.simulated_energy_kwh },
    { header: pick(lang, "Ahorro de energía (kWh)", "Energy savings (kWh)"), value: (s) => s.result.savings_kwh },
    { header: pick(lang, "Ahorro de energía (%)", "Energy savings (%)"), value: (s) => s.result.savings_pct },
    { header: pick(lang, "Costo base", "Base cost"), value: (s) => s.result.base_cost_usd },
    { header: pick(lang, "Costo proyectado", "Projected cost"), value: (s) => s.result.simulated_cost_usd },
    { header: pick(lang, "Ahorro económico", "Cost savings"), value: (s) => s.result.savings_usd },
    { header: pick(lang, "Moneda", "Currency"), value: (s) => s.currency },
    { header: pick(lang, "CO₂ base (kg)", "Base CO₂ (kg)"), value: (s) => s.result.base_co2_kg },
    { header: pick(lang, "CO₂ proyectado (kg)", "Projected CO₂ (kg)"), value: (s) => s.result.simulated_co2_kg },
    { header: pick(lang, "CO₂ evitado (kg)", "Avoided CO₂ (kg)"), value: (s) => s.result.savings_co2_kg },
    { header: pick(lang, "Inversión", "Investment"), value: (s) => s.result.investment_usd },
    { header: pick(lang, "Retorno simple (años)", "Simple payback (years)"), value: (s) => s.result.simple_payback_years },
    {
      header: pick(lang, "Valor de ejemplo", "Example value"),
      value: (s) =>
        s.tariffSource === "example" || s.carbonFactorSource === "example" ? pick(lang, "sí", "yes") : "no",
    },
    { header: pick(lang, "Supuestos", "Assumptions"), value: (s) => joinList(s.result.assumptions) },
    { header: pick(lang, "Procedencia", "Provenance"), value: () => projected },
  ];
}

/** CSV of saved simulations. */
export function simulationsToCsv(
  simulations: readonly SavedSimulation[],
  options: ReportOptions & CsvOptions = {},
): string {
  return toCsv(simulations, simulationColumns(options), options);
}
