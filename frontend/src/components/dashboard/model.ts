/**
 * ENERGIAVIVA AI - Dashboard data model (V8, task 2.1).
 *
 * Moved unchanged from `pages/DashboardPage.tsx` (V7, task 6.4; Req 14.1-14.5)
 * so the section components can share it. V8 only recomposes the page: the
 * aggregation, the savings rule and the formatting below are the same code.
 *
 * Data: only what is stored in the active scope (`getActiveDataset()` for
 * installations, equipment, readings and findings; `EhdeResultStorage` and
 * `SimulationStorage` for saved EHDE results and simulations). Nothing is
 * invented.
 *
 * Potential savings: saved simulations of the same equipment are alternative
 * scenarios, so only the best one per equipment (largest energy saving) is
 * added up.
 */

import { chartLocale, readingsToSeries } from "@/components/charts";
import type { BreakdownItem, Provenance, SeriesPoint } from "@/components/charts";
import {
  DemoStorage,
  EhdeResultStorage,
  SettingsStorage,
  SimulationStorage,
  getActiveDataset,
} from "@/lib/storage";
import type { DataScope } from "@/lib/storage";
import type { Classification, Finding, Language, SavedSimulation } from "@/lib/types";

// ============================================================================
// Constants
// ============================================================================

/** Findings listed under "Recent findings", count. */
export const RECENT_FINDINGS = 5;

export const CLASSIFICATIONS: readonly Classification[] = [
  "statistical_anomaly",
  "physical_deviation",
  "operating_regime_change",
  "possible_inefficiency",
  "insufficient_information",
];

// ============================================================================
// Aggregation of the active scope
// ============================================================================

export interface ReadingKpis {
  /** Sum of the calculated energy, kWh. */
  energyKwh: number;
  /** Duration-weighted mean of the measured power, W; null without positive durations. */
  powerMeanW: number | null;
  /** Maximum measured power, W. */
  powerMaxW: number;
  /** Sum of the cost of the readings in the configured currency. */
  cost: number;
  /** Readings whose cost uses an example tariff, count. */
  costExampleCount: number;
  /** Readings left out of the cost because they are in another currency, count. */
  currencyExcluded: number;
  /** Sum of the emissions, kg CO₂. */
  co2Kg: number;
  /** Readings whose emissions use an example factor, count. */
  carbonExampleCount: number;
  /** Readings with dataSource "demo", count. */
  syntheticCount: number;
}

export interface SavingsSummary {
  /** Energy saved, sum of the best scenario per equipment, kWh. */
  kwh: number;
  /** Money saved in the configured currency; null when every best scenario is in another currency. */
  money: number | null;
  /** Emissions avoided, kg CO₂. */
  co2Kg: number;
  /** Groups added up (one per equipment, or one per manual simulation), count. */
  groups: number;
  /** Saved simulations, count. */
  total: number;
  /** Best scenarios left out of the money because of their currency, count. */
  currencyExcluded: number;
}

export interface DashboardView {
  scope: DataScope;
  currency: string;
  installations: number;
  equipment: number;
  readings: number;
  orphans: number;
  kpis: ReadingKpis | null;
  trend: SeriesPoint[];
  byEquipment: BreakdownItem[];
  byInstallation: BreakdownItem[];
  findings: number;
  classCounts: Record<Classification, number>;
  requiresReview: number;
  recentFindings: Array<{ key: string; finding: Finding; equipmentName: string }>;
  ehdeResults: number;
  savings: SavingsSummary | null;
  latestSimulation: SavedSimulation | null;
  demoDatasetStored: boolean;
}

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Daily sums of the calculated energy, in time order (dates of the stored timestamps). */
function dailyEnergy(points: readonly SeriesPoint[]): SeriesPoint[] {
  const days = new Map<string, { sum: number; provenance: Provenance; count: number }>();
  for (const point of points) {
    if (typeof point.x !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(point.x)) continue;
    if (typeof point.y !== "number" || !Number.isFinite(point.y)) continue;
    const day = point.x.slice(0, 10);
    const provenance = point.provenance ?? "calculated";
    const entry = days.get(day);
    if (!entry) {
      days.set(day, { sum: point.y, provenance, count: 1 });
    } else {
      entry.sum += point.y;
      entry.count += 1;
      if (entry.provenance !== provenance) entry.provenance = "calculated";
    }
  }
  return Array.from(days.entries()).map(([day, entry]) => ({ x: day, y: entry.sum, provenance: entry.provenance }));
}

function summarizeSavings(simulations: readonly SavedSimulation[], currency: string): SavingsSummary | null {
  if (simulations.length === 0) return null;
  const best = new Map<string, SavedSimulation>();
  for (const simulation of simulations) {
    const key = simulation.equipmentId ? `eq:${simulation.equipmentId}` : `manual:${simulation.id}`;
    const current = best.get(key);
    if (!current || finite(simulation.result.savings_kwh) > finite(current.result.savings_kwh)) {
      best.set(key, simulation);
    }
  }
  let kwh = 0;
  let co2Kg = 0;
  let money = 0;
  let moneyCount = 0;
  let currencyExcluded = 0;
  best.forEach((simulation) => {
    kwh += finite(simulation.result.savings_kwh);
    co2Kg += finite(simulation.result.savings_co2_kg);
    if (simulation.currency === currency) {
      money += finite(simulation.result.savings_usd);
      moneyCount += 1;
    } else {
      currencyExcluded += 1;
    }
  });
  return {
    kwh,
    money: moneyCount > 0 ? money : null,
    co2Kg,
    groups: best.size,
    total: simulations.length,
    currencyExcluded,
  };
}

export function buildView(): DashboardView {
  const data = getActiveDataset();
  const currency = SettingsStorage.getCurrency();
  const equipmentName = new Map(data.equipment.map((item) => [item.id, item.name]));
  const installationOf = new Map(data.equipment.map((item) => [item.id, item.installationId]));

  // Readings: measured power, calculated energy, cost and emissions.
  let kpis: ReadingKpis | null = null;
  const energyByEquipment = new Map<string, number>();
  if (data.readings.length > 0) {
    const k: ReadingKpis = {
      energyKwh: 0,
      powerMeanW: null,
      powerMaxW: 0,
      cost: 0,
      costExampleCount: 0,
      currencyExcluded: 0,
      co2Kg: 0,
      carbonExampleCount: 0,
      syntheticCount: 0,
    };
    let weightedPower = 0;
    let totalHours = 0;
    for (const reading of data.readings) {
      const energy = finite(reading.energyKwh);
      k.energyKwh += energy;
      energyByEquipment.set(reading.equipmentId, (energyByEquipment.get(reading.equipmentId) ?? 0) + energy);
      const power = finite(reading.powerW);
      const hours = finite(reading.durationH);
      if (hours > 0) {
        weightedPower += power * hours;
        totalHours += hours;
      }
      if (power > k.powerMaxW) k.powerMaxW = power;
      if ((reading.currency ?? "USD") === currency) {
        k.cost += finite(reading.costUsd);
        if (reading.tariffSource === "example") k.costExampleCount += 1;
      } else {
        k.currencyExcluded += 1;
      }
      k.co2Kg += finite(reading.carbonKgCo2);
      if (reading.carbonFactorSource === "example") k.carbonExampleCount += 1;
      if (reading.dataSource === "demo") k.syntheticCount += 1;
    }
    k.powerMeanW = totalHours > 0 ? weightedPower / totalHours : null;
    kpis = k;
  }

  const byEquipment: BreakdownItem[] = [];
  const energyByInstallation = new Map<string, number>();
  energyByEquipment.forEach((value, id) => {
    byEquipment.push({ id, label: equipmentName.get(id) ?? id, value });
    const installationId = installationOf.get(id);
    if (installationId) {
      energyByInstallation.set(installationId, (energyByInstallation.get(installationId) ?? 0) + value);
    }
  });
  const byInstallation: BreakdownItem[] = data.installations
    .filter((item) => energyByInstallation.has(item.id))
    .map((item) => ({ id: item.id, label: item.name, value: energyByInstallation.get(item.id) ?? 0 }));

  // Findings of the EHDE (patterns to review, never confirmed faults).
  const classCounts = Object.fromEntries(CLASSIFICATIONS.map((code) => [code, 0])) as Record<Classification, number>;
  for (const finding of data.findings) {
    if (finding.classification in classCounts) classCounts[finding.classification] += 1;
  }
  const recentFindings = data.findings
    .map((finding, index) => ({ finding, index, end: Date.parse(finding.period.end) }))
    .sort((a, b) => (Number.isFinite(b.end) ? b.end : 0) - (Number.isFinite(a.end) ? a.end : 0))
    .slice(0, RECENT_FINDINGS)
    .map(({ finding, index }) => ({
      key: `${finding.equipmentId}-${index}`,
      finding,
      equipmentName: equipmentName.get(finding.equipmentId) ?? finding.equipmentId,
    }));

  const simulations = SimulationStorage.load();
  const latestSimulation = simulations.reduce<SavedSimulation | null>((latest, simulation) => {
    if (!latest) return simulation;
    return Date.parse(simulation.createdAt) >= Date.parse(latest.createdAt) ? simulation : latest;
  }, null);

  const orphans = data.orphans;
  return {
    scope: data.scope,
    currency,
    installations: data.installations.length,
    equipment: data.equipment.length,
    readings: data.readings.length,
    orphans: orphans.equipment + orphans.readings + orphans.anomalies + orphans.findings,
    kpis,
    trend: dailyEnergy(readingsToSeries(data.readings, "energyKwh")),
    byEquipment,
    byInstallation,
    findings: data.findings.length,
    classCounts,
    requiresReview: data.findings.length - classCounts.insufficient_information,
    recentFindings,
    ehdeResults: EhdeResultStorage.loadAll().length,
    savings: summarizeSavings(simulations, currency),
    latestSimulation,
    demoDatasetStored: DemoStorage.hasDataset(),
  };
}

// ============================================================================
// Formatting
// ============================================================================

/** Decimals that suit the size of `value`, so small values do not round to zero. */
export function decimalsFor(value: number): number {
  const abs = Math.abs(value);
  if (abs >= 1000) return 0;
  if (abs >= 10) return 1;
  return 2;
}

export function formatDate(iso: string, lang: Language): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat(chartLocale(lang), { dateStyle: "medium" }).format(ms);
}
