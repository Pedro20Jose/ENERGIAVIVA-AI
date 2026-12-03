"use client";

/**
 * ENERGIAVIVA AI - Reports page, task 11.2 (Req 18.4, 18.5, 23.6).
 *
 * Sources: everything comes from the active scope of the Storage_Layer
 * (`storage.ts`): installations, equipment and readings (orphan-free
 * snapshot), the last EHDE result per equipment (`ehdeResults`), the saved
 * simulations, the last recommendation result and the currency, tariff and
 * emission factor settings (example values are labelled). Nothing calls the
 * backend and nothing is invented: a section without data says so.
 *
 * Provenance (Req 18.5): every figure carries a badge. Readings count as
 * measured; energy, cost and CO2 come from the backend Calculation_Engine
 * (calculated); in demo mode all of them are synthetic; Simulator figures and
 * recommendation impacts are projected.
 *
 * Printing (Req 18.4): `printReport()` opens the browser print dialog ("Save
 * as PDF"). `reports.module.css` styles the paper and its `@media print`
 * rules; PRINT_GLOBAL_CSS (below) hides the Layout while printing, because
 * CSS Modules cannot target global elements. Controls carry
 * `data-print-hide` and the `no-print` class.
 *
 * CSV (Req 18.3): `readingsToCsv`, `findingsToCsv` and `simulationsToCsv` of
 * `lib/report.ts`, with a "," or ";" separator and the report language.
 * Advanced exports (task 15.1): recommendations and executive summary CSV
 * and a full JSON package of the scope, from `lib/report_advanced.ts`; the
 * demo ground truth is never exported.
 *
 * Hydration: storage is read only in the browser (useSyncExternalStore).
 */

import { useMemo, useState, useSyncExternalStore } from "react";
import type { MouseEvent, ReactNode } from "react";
import { useLanguage } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Alert, Section as PageSection, Select } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { EquipmentBreakdown, chartLocale } from "@/components/charts";
import type { BreakdownItem } from "@/components/charts";
import { useDemoMode } from "@/components/demo/demoEvents";
import {
  RecommendationStorage,
  SettingsStorage,
  getActiveScope,
  getScopedStore,
} from "@/lib/storage";
import type { DataScope, EditableValue } from "@/lib/storage";
import {
  downloadCsv,
  findingsToCsv,
  printReport,
  readingsToCsv,
  simulationsToCsv,
} from "@/lib/report";
import type { CsvSeparator } from "@/lib/report";
import {
  buildExportBundle,
  bundleToJson,
  downloadJson,
  recommendationsToCsv,
  summaryToCsv,
} from "@/lib/report_advanced";
import type { SummaryInput } from "@/lib/report_advanced";
import { tRep } from "@/lib/i18n/reports";
import type { ReportKey, ReportParams } from "@/lib/i18n/reports";
import { tV8 } from "@/lib/i18n/v8";
import type {
  BilingualText,
  EhdeFinding,
  EnergyReading,
  Equipment,
  EvidenceLevel,
  Finding,
  Installation,
  Language,
  Recommendation,
  RecommendationLevel,
  SavedEhdeAnalysis,
  SavedRecommendations,
  SavedSimulation,
  SimulationPowerSource,
} from "@/lib/types";
import styles from "./reports.module.css";

// ============================================================================
// Constants
// ============================================================================

/**
 * Global print rules, active only while this page is mounted. They hide the
 * Layout chrome (sidebar `aside`, top bar `.ev-header`, skip link, demo
 * banner, guided tour, mobile overlay) and anything marked `.no-print` or
 * `data-print-hide`, reset the sidebar offset of the content column, stop the
 * page entry animation and force a white page. Static text: no user data is
 * interpolated.
 */
const PRINT_GLOBAL_CSS = `
@media print {
  @page { margin: 16mm 14mm 18mm; }
  html, body { background: #ffffff !important; color: #111827 !important; }
  .no-print, [data-print-hide], aside, .ev-header, .fixed, .ev-skip { display: none !important; }
  main, .ev-main-col { margin-left: 0 !important; padding: 0 !important; }
  div:has([data-report-root]), main:has([data-report-root]) { background: #ffffff !important; min-height: 0 !important; padding: 0 !important; max-width: none !important; animation: none !important; }
  [data-report-root] { padding: 0 !important; margin: 0 !important; }
}
`;

const SECTION_IDS = ["summary", "consumption", "findings", "simulations", "recommendations", "assumptions"] as const;
type SectionId = (typeof SECTION_IDS)[number];

const SECTION_KEY: Record<SectionId, ReportKey> = {
  summary: "section.summary",
  consumption: "section.consumption",
  findings: "section.findings",
  simulations: "section.simulations",
  recommendations: "section.recommendations",
  assumptions: "section.assumptions",
};

const SECTION_ICON: Record<SectionId, IconName> = {
  summary: "dashboard",
  consumption: "bolt",
  findings: "discovery",
  simulations: "simulation",
  recommendations: "recommendations",
  assumptions: "info",
};

/** Findings and recommendations drawn in the report; the CSV export includes all findings. */
const MAX_REPORT_FINDINGS = 40;
const MAX_REPORT_RECOMMENDATIONS = 30;

const EVIDENCE_KEY: Record<EvidenceLevel, ReportKey> = {
  low: "evidence.low",
  medium: "evidence.medium",
  high: "evidence.high",
  insufficient: "evidence.insufficient",
};

const PRIORITY_KEY: Record<RecommendationLevel, ReportKey> = {
  high: "rec.priority.high",
  medium: "rec.priority.medium",
  low: "rec.priority.low",
};

const POWER_SOURCE_KEY: Record<SimulationPowerSource, ReportKey> = {
  measured_mean: "sim.power.measured_mean",
  nominal: "sim.power.nominal",
  manual: "sim.power.manual",
};

/** Provenance badges of the report. */
type Prov = "measured" | "calculated" | "synthetic" | "projected";

const PROV_KEY: Record<Prov, ReportKey> = {
  measured: "prov.measured",
  calculated: "prov.calculated",
  synthetic: "prov.synthetic",
  projected: "prov.projected",
};

/** CSS Module class of each provenance badge. */
const PROV_CLASS: Record<Prov, string> = {
  measured: styles.rpMeasured,
  calculated: styles.rpCalculated,
  synthetic: styles.rpSynthetic,
  projected: styles.rpProjected,
};

// ============================================================================
// Browser detection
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

function textOf(text: BilingualText | null | undefined, lang: Language): string {
  if (!text) return "";
  return lang === "en" ? text.en : text.es;
}

function fmtNum(value: number | null | undefined, lang: Language, digits?: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    digits !== undefined
      ? { maximumFractionDigits: digits }
      : abs !== 0 && abs < 1
        ? { maximumSignificantDigits: 3 }
        : { maximumFractionDigits: abs >= 100 ? 0 : 2 };
  return new Intl.NumberFormat(chartLocale(lang), options).format(value);
}

function fmtMoney(value: number | null | undefined, currency: string, lang: Language): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1 ? { maximumSignificantDigits: 3 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `${new Intl.NumberFormat(chartLocale(lang), options).format(value)} ${currency}`;
}

/** Amounts per currency, never converted: "12,30 USD + 4,00 EUR". */
function fmtMoneyMap(amounts: ReadonlyMap<string, number>, lang: Language): string {
  if (amounts.size === 0) return "—";
  return [...amounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, value]) => fmtMoney(value, currency, lang))
    .join(" + ");
}

function fmtDate(iso: string, lang: Language): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Intl.DateTimeFormat(chartLocale(lang), { dateStyle: "medium" }).format(time);
}

function fmtDateTime(iso: string, lang: Language): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Intl.DateTimeFormat(chartLocale(lang), { dateStyle: "medium", timeStyle: "short" }).format(time);
}

/** "2026-05-01" for file names. */
function fileDate(iso: string): string {
  return iso.slice(0, 10);
}

// ============================================================================
// Data
// ============================================================================

interface ReportData {
  scope: DataScope;
  generatedAt: string;
  installations: Installation[];
  equipment: Equipment[];
  readings: EnergyReading[];
  /** Stored findings (flat model), for the CSV. */
  storedFindings: Finding[];
  /** Last EHDE result per equipment, sorted by equipment name. */
  analyses: SavedEhdeAnalysis[];
  simulations: SavedSimulation[];
  recommendations: SavedRecommendations | null;
  currency: string;
  tariff: EditableValue;
  carbonFactor: EditableValue;
}

/**
 * One consistent read of the active scope (browser only). `demoMode` is the
 * flag the page observed; the scope is read again from storage, which agrees.
 */
function readReportData(demoMode: boolean): ReportData {
  const scope: DataScope = demoMode ? "demo" : getActiveScope();
  const store = getScopedStore(scope);
  const snapshot = store.snapshot();
  const analyses = store.ehdeResults
    .loadAll()
    .sort((a, b) => a.equipmentName.localeCompare(b.equipmentName) || a.equipmentId.localeCompare(b.equipmentId));
  return {
    scope,
    generatedAt: new Date().toISOString(),
    installations: snapshot.installations,
    equipment: snapshot.equipment,
    readings: snapshot.readings,
    storedFindings: snapshot.findings,
    analyses,
    simulations: store.simulations.load(),
    recommendations: RecommendationStorage.load(scope),
    currency: SettingsStorage.getCurrency(),
    tariff: SettingsStorage.getTariff(),
    carbonFactor: SettingsStorage.getCarbonFactor(),
  };
}

interface ConsumptionRow {
  id: string;
  name: string;
  /** Installation name (equipment rows only). */
  installation?: string;
  readings: number;
  energyKwh: number;
  cost: Map<string, number>;
  co2Kg: number;
}

interface BestSaving {
  key: string;
  name: string;
  simulation: SavedSimulation;
}

interface ClassificationCount {
  classification: string;
  label: BilingualText;
  count: number;
}

interface Aggregates {
  period: { start: string; end: string } | null;
  totalEnergy: number;
  totalCost: Map<string, number>;
  totalCo2: number;
  byEquipment: ConsumptionRow[];
  byInstallation: ConsumptionRow[];
  readingsWithExample: number;
  simulationsWithExample: number;
  findingsTotal: number;
  findingsReview: number;
  byClassification: ClassificationCount[];
  bestSavings: BestSaving[];
}

function addMoney(target: Map<string, number>, currency: string, value: number): void {
  if (!Number.isFinite(value)) return;
  target.set(currency, (target.get(currency) ?? 0) + value);
}

function emptyRow(id: string, name: string, installation?: string): ConsumptionRow {
  return { id, name, installation, readings: 0, energyKwh: 0, cost: new Map(), co2Kg: 0 };
}

function aggregate(data: ReportData): Aggregates {
  const installationsById = new Map(data.installations.map((item) => [item.id, item] as const));
  const equipmentById = new Map(data.equipment.map((item) => [item.id, item] as const));
  const byEquipment = new Map<string, ConsumptionRow>();
  const byInstallation = new Map<string, ConsumptionRow>();
  const totalCost = new Map<string, number>();
  let totalEnergy = 0;
  let totalCo2 = 0;
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  let readingsWithExample = 0;

  for (const reading of data.readings) {
    const equipment = equipmentById.get(reading.equipmentId);
    if (!equipment) continue;
    const installation = installationsById.get(equipment.installationId);
    const currency = reading.currency ?? "USD";
    const time = Date.parse(reading.timestamp);
    if (!Number.isNaN(time)) {
      start = Math.min(start, time);
      end = Math.max(end, time);
    }
    if (reading.tariffSource === "example" || reading.carbonFactorSource === "example") readingsWithExample += 1;

    const equipmentRow =
      byEquipment.get(equipment.id) ?? emptyRow(equipment.id, equipment.name, installation?.name ?? "—");
    const installationRow =
      byInstallation.get(equipment.installationId) ??
      emptyRow(equipment.installationId, installation?.name ?? equipment.installationId);
    for (const row of [equipmentRow, installationRow]) {
      row.readings += 1;
      if (Number.isFinite(reading.energyKwh)) row.energyKwh += reading.energyKwh;
      if (Number.isFinite(reading.carbonKgCo2)) row.co2Kg += reading.carbonKgCo2;
      addMoney(row.cost, currency, reading.costUsd);
    }
    byEquipment.set(equipment.id, equipmentRow);
    byInstallation.set(equipment.installationId, installationRow);
    if (Number.isFinite(reading.energyKwh)) totalEnergy += reading.energyKwh;
    if (Number.isFinite(reading.carbonKgCo2)) totalCo2 += reading.carbonKgCo2;
    addMoney(totalCost, currency, reading.costUsd);
  }

  const classificationMap = new Map<string, ClassificationCount>();
  let findingsTotal = 0;
  let findingsReview = 0;
  for (const analysis of data.analyses) {
    for (const finding of analysis.result.findings) {
      findingsTotal += 1;
      if (finding.requires_technical_review) findingsReview += 1;
      const entry = classificationMap.get(finding.classification) ?? {
        classification: finding.classification,
        label: finding.classification_label,
        count: 0,
      };
      entry.count += 1;
      classificationMap.set(finding.classification, entry);
    }
  }

  const best = new Map<string, BestSaving>();
  let simulationsWithExample = 0;
  for (const simulation of data.simulations) {
    if (simulation.tariffSource === "example" || simulation.carbonFactorSource === "example") {
      simulationsWithExample += 1;
    }
    const key = simulation.equipmentId ?? "__manual__";
    const name = simulation.equipmentName ?? (simulation.equipmentId ? simulation.equipmentId : "");
    const current = best.get(key);
    if (!current || simulation.result.savings_kwh > current.simulation.result.savings_kwh) {
      best.set(key, { key, name, simulation });
    }
  }

  const byName = (a: ConsumptionRow, b: ConsumptionRow) => b.energyKwh - a.energyKwh || a.name.localeCompare(b.name);
  return {
    period: Number.isFinite(start) ? { start: new Date(start).toISOString(), end: new Date(end).toISOString() } : null,
    totalEnergy,
    totalCost,
    totalCo2,
    byEquipment: [...byEquipment.values()].sort(byName),
    byInstallation: [...byInstallation.values()].sort(byName),
    readingsWithExample,
    simulationsWithExample,
    findingsTotal,
    findingsReview,
    byClassification: [...classificationMap.values()].sort((a, b) => b.count - a.count),
    bestSavings: [...best.values()].sort(
      (a, b) => b.simulation.result.savings_kwh - a.simulation.result.savings_kwh,
    ),
  };
}

// ============================================================================
// Building blocks
// ============================================================================

type Tr = (key: ReportKey, params?: ReportParams) => string;

function ProvBadge({ prov, tr }: { prov: Prov; tr: Tr }) {
  return <span className={`${styles.rpBadge} ${PROV_CLASS[prov]}`}>{tr(PROV_KEY[prov])}</span>;
}

function ExampleBadge({ tr }: { tr: Tr }) {
  return <span className={`${styles.rpBadge} ${styles.rpExample}`}>{tr("common.example")}</span>;
}

function NoData({ children }: { children: ReactNode }) {
  return <p className={styles.rpEmpty}>{children}</p>;
}

function Section({ id, tr, children }: { id: SectionId; tr: Tr; children: ReactNode }) {
  return (
    <section id={`report-section-${id}`} className={styles.rpSection} aria-labelledby={`report-${id}`}>
      {/* The section number is drawn by CSS counters and matches the contents list. */}
      <h2 id={`report-${id}`} className={styles.rpSectionTitle}>
        <Icon name={SECTION_ICON[id]} size={22} className={styles.rpSectionIcon} />
        {tr(SECTION_KEY[id])}
      </h2>
      {children}
    </section>
  );
}

interface SectionProps {
  data: ReportData;
  agg: Aggregates;
  lang: Language;
  tr: Tr;
  /** Provenance of energy, cost and CO2 of the readings: calculated, or synthetic in demo mode. */
  dataProv: Prov;
}

// ============================================================================
// Cover
// ============================================================================

function Cover({ data, agg, lang, tr, dataProv }: SectionProps) {
  const demo = data.scope === "demo";
  return (
    <header className={styles.rpCover}>
      <span className={styles.rpCoverBand} aria-hidden="true" />
      <div className={styles.rpCoverTop}>
        <div className={styles.rpBrand}>
          <Icon name="reports" size={20} />
          {tr("cover.platform")}
        </div>
        <span className={styles.rpDocTag}>{tV8("reports.document", lang)}</span>
      </div>
      <h1 className={styles.rpCoverTitle}>{tr("cover.title")}</h1>
      <dl className={styles.rpMetaGrid}>
        <div className={styles.rpMetaItem}>
          <dt>{tr("cover.generatedAt")}</dt>
          <dd>{fmtDateTime(data.generatedAt, lang)}</dd>
        </div>
        <div className={styles.rpMetaItem}>
          <dt>{tr("cover.period")}</dt>
          <dd>
            {agg.period
              ? `${fmtDateTime(agg.period.start, lang)} – ${fmtDateTime(agg.period.end, lang)}`
              : tr("cover.periodNone")}
          </dd>
        </div>
        <div className={styles.rpMetaItem}>
          <dt>{tr("cover.scope")}</dt>
          <dd>
            {demo ? tr("cover.scopeDemo") : tr("cover.scopeReal")}{" "}
            {demo && <ProvBadge prov="synthetic" tr={tr} />}
          </dd>
        </div>
        <div className={styles.rpMetaItem}>
          <dt>{tr("cover.currency")}</dt>
          <dd>{data.currency}</dd>
        </div>
      </dl>
      <p className={styles.rpNotice}>{tr("cover.notice")}</p>
      <div className={styles.rpLegend}>
        <strong>{tr("prov.title")}:</strong>
        <span>
          <ProvBadge prov="measured" tr={tr} /> {tr("prov.measuredBody")}
        </span>
        <span>
          <ProvBadge prov="calculated" tr={tr} /> {tr("prov.calculatedBody")}
        </span>
        <span>
          <ProvBadge prov="synthetic" tr={tr} /> {tr("prov.syntheticBody")}
        </span>
        <span>
          <ProvBadge prov="projected" tr={tr} /> {tr("prov.projectedBody")}
        </span>
      </div>
      {dataProv === "synthetic" && <p className={styles.rpMuted}>{tr("assume.syntheticBody")}</p>}
    </header>
  );
}

/** Contents list of the selected sections, in render order (numbers come from CSS counters). */
function Contents({ sections, lang, tr }: { sections: readonly SectionId[]; lang: Language; tr: Tr }) {
  const title = tV8("reports.contents", lang);
  const jumpTo = (id: SectionId) => (event: MouseEvent<HTMLAnchorElement>) => {
    // Plain scroll: the app router owns the URL, so the hash is not changed.
    event.preventDefault();
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    document
      .getElementById(`report-section-${id}`)
      ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  };
  return (
    <nav className={styles.rpToc} aria-label={title}>
      <p className={styles.rpTocTitle}>{title}</p>
      <ol className={styles.rpTocList}>
        {sections.map((id) => (
          <li key={id}>
            <a href={`#report-section-${id}`} onClick={jumpTo(id)}>
              {tr(SECTION_KEY[id])}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

// ============================================================================
// Executive summary
// ============================================================================

function SummarySection({ data, agg, lang, tr, dataProv }: SectionProps) {
  const hasReadings = data.readings.length > 0;
  const countProv: Prov = dataProv === "synthetic" ? "synthetic" : "measured";
  return (
    <Section id="summary" tr={tr}>
      {hasReadings ? (
        <div className={styles.rpKpiGrid}>
          <div className={styles.rpKpi}>
            <div className={styles.rpKpiLabel}>{tr("summary.energy")}</div>
            <div className={styles.rpKpiValue}>{fmtNum(agg.totalEnergy, lang)} kWh</div>
            <ProvBadge prov={dataProv} tr={tr} />
          </div>
          <div className={styles.rpKpi}>
            <div className={styles.rpKpiLabel}>{tr("summary.cost")}</div>
            <div className={styles.rpKpiValue}>{fmtMoneyMap(agg.totalCost, lang)}</div>
            <ProvBadge prov={dataProv} tr={tr} /> {agg.readingsWithExample > 0 && <ExampleBadge tr={tr} />}
          </div>
          <div className={styles.rpKpi}>
            <div className={styles.rpKpiLabel}>{tr("summary.emissions")}</div>
            <div className={styles.rpKpiValue}>{fmtNum(agg.totalCo2, lang)} kg CO₂</div>
            <ProvBadge prov={dataProv} tr={tr} /> {agg.readingsWithExample > 0 && <ExampleBadge tr={tr} />}
          </div>
          <div className={styles.rpKpi}>
            <div className={styles.rpKpiLabel}>{tr("summary.equipment")}</div>
            <div className={styles.rpKpiValue}>{data.equipment.length}</div>
            <div className={styles.rpMuted}>
              {tr("summary.equipmentBody", {
                equipment: data.equipment.length,
                installations: data.installations.length,
                readings: data.readings.length,
              })}
            </div>
            <ProvBadge prov={countProv} tr={tr} />
          </div>
        </div>
      ) : (
        <NoData>{tr("consumption.empty")}</NoData>
      )}
      {agg.totalCost.size > 1 && <p className={styles.rpMuted}>{tr("summary.costMixed")}</p>}
      {agg.readingsWithExample > 0 && <p className={styles.rpMuted}>{tr("summary.exampleUsed")}</p>}

      <h3 className={styles.rpSubTitle}>{tr("summary.findings")}</h3>
      {data.analyses.length === 0 ? (
        <NoData>{tr("summary.findingsNone")}</NoData>
      ) : (
        <>
          {agg.byClassification.length === 0 ? (
            <p className={styles.rpMuted}>{tr("findings.none")}</p>
          ) : (
            <div className={styles.rpTableWrap}>
              <table className={styles.rpTable}>
                <tbody>
                  {agg.byClassification.map((entry) => (
                    <tr key={entry.classification}>
                      <td>{textOf(entry.label, lang)}</td>
                      <td className={styles.rpNum}>{entry.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={styles.rpMuted}>
            <span className={`${styles.rpBadge} ${styles.rpReview}`}>
              {tr("summary.review", { count: agg.findingsReview, total: agg.findingsTotal })}
            </span>{" "}
            <ProvBadge prov={dataProv} tr={tr} />
          </p>
        </>
      )}

      <h3 className={styles.rpSubTitle}>{tr("summary.bestSavings")}</h3>
      {agg.bestSavings.length === 0 ? (
        <NoData>{tr("summary.bestSavingsNone")}</NoData>
      ) : (
        <div className={styles.rpTableWrap}>
          <table className={styles.rpTable}>
            <tbody>
              {agg.bestSavings.map((entry) => {
                const result = entry.simulation.result;
                return (
                  <tr key={entry.key}>
                    <td>{entry.key === "__manual__" ? tr("summary.manualEntry") : entry.name}</td>
                    <td>
                      {tr("summary.bestSavingsRow", {
                        energy: `${fmtNum(result.savings_kwh, lang)} kWh`,
                        money: fmtMoney(result.savings_usd, entry.simulation.currency, lang),
                        pct: `${fmtNum(result.savings_pct, lang, 1)} %`,
                      })}
                    </td>
                    <td>
                      <ProvBadge prov="projected" tr={tr} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ============================================================================
// Consumption by equipment and installation
// ============================================================================

function ConsumptionTable({
  rows,
  firstHeader,
  withInstallation,
  lang,
  tr,
  dataProv,
}: {
  rows: ConsumptionRow[];
  firstHeader: string;
  withInstallation: boolean;
  lang: Language;
  tr: Tr;
  dataProv: Prov;
}) {
  return (
    <div className={styles.rpTableWrap}>
      <table className={styles.rpTable}>
        <thead>
          <tr>
            <th>{firstHeader}</th>
            {withInstallation && <th>{tr("col.installation")}</th>}
            <th className={styles.rpNum}>{tr("col.readings")}</th>
            <th className={styles.rpNum}>{tr("col.energy")}</th>
            <th className={styles.rpNum}>{tr("col.cost")}</th>
            <th className={styles.rpNum}>{tr("col.emissions")}</th>
            <th>{tr("col.provenance")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.name}</td>
              {withInstallation && <td>{row.installation}</td>}
              <td className={styles.rpNum}>{row.readings}</td>
              <td className={styles.rpNum}>{fmtNum(row.energyKwh, lang)}</td>
              <td className={styles.rpNum}>{fmtMoneyMap(row.cost, lang)}</td>
              <td className={styles.rpNum}>{fmtNum(row.co2Kg, lang)}</td>
              <td>
                <ProvBadge prov={dataProv} tr={tr} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ConsumptionSection({ data, agg, lang, tr, dataProv }: SectionProps) {
  const chartData: BreakdownItem[] = agg.byEquipment.map((row) => ({
    id: row.id,
    label: row.name,
    value: row.energyKwh,
  }));
  return (
    <Section id="consumption" tr={tr}>
      {data.readings.length === 0 ? (
        <NoData>{tr("consumption.empty")}</NoData>
      ) : (
        <>
          <h3 className={styles.rpSubTitle}>{tr("consumption.byEquipment")}</h3>
          <ConsumptionTable
            rows={agg.byEquipment}
            firstHeader={tr("col.equipment")}
            withInstallation
            lang={lang}
            tr={tr}
            dataProv={dataProv}
          />
          <div className={styles.rpChartPanel}>
            <EquipmentBreakdown
              data={chartData}
              unit="kWh"
              valueLabel={tr("col.energy")}
              shareLabel={tr("consumption.share")}
              provenance="calculated"
              provenanceLabel={tr(PROV_KEY[dataProv])}
              title={tr("consumption.chartTitle")}
              ariaLabel={tr("consumption.chartAria")}
              emptyLabel={tr("consumption.empty")}
              locale={chartLocale(lang)}
            />
          </div>
          <h3 className={styles.rpSubTitle}>{tr("consumption.byInstallation")}</h3>
          <ConsumptionTable
            rows={agg.byInstallation}
            firstHeader={tr("col.installation")}
            withInstallation={false}
            lang={lang}
            tr={tr}
            dataProv={dataProv}
          />
        </>
      )}
    </Section>
  );
}

// ============================================================================
// AI Center findings
// ============================================================================

function FindingBlock({ finding, lang, tr, dataProv }: { finding: EhdeFinding; lang: Language; tr: Tr; dataProv: Prov }) {
  const expected = finding.expected_behavior;
  const deviation = finding.deviation;
  const evidence = finding.evidence_label
    ? textOf(finding.evidence_label, lang)
    : tr(EVIDENCE_KEY[finding.evidence_level] ?? "evidence.insufficient");
  return (
    <div className={styles.rpBlock}>
      <div className={styles.rpBlockHeader}>
        {textOf(finding.classification_label, lang)}
        <span className={`${styles.rpBadge} ${styles.rpReview}`}>
          {tr("findings.evidence")}: {evidence}
        </span>
        <ProvBadge prov={dataProv} tr={tr} />
      </div>
      <div className={styles.rpFactGrid}>
        <div>
          <span>{tr("findings.period")}: </span>
          {fmtDateTime(finding.period.start, lang)} – {fmtDateTime(finding.period.end, lang)}
        </div>
        <div>
          <span>{tr("findings.observed")}: </span>
          {fmtNum(finding.observed_value_w, lang)} W
        </div>
        <div>
          <span>{tr("findings.expected")}: </span>
          {expected ? `${fmtNum(expected.low_w, lang)} – ${fmtNum(expected.high_w, lang)} W` : tr("common.notAvailable")}
        </div>
        <div>
          <span>{tr("findings.deviation")}: </span>
          {deviation
            ? `${fmtNum(deviation.absolute_w, lang)} W${
                deviation.relative_pct !== null ? ` (${fmtNum(deviation.relative_pct, lang, 1)} %)` : ""
              }`
            : tr("common.notAvailable")}
        </div>
      </div>
      <p className={styles.rpMuted}>
        {tr("findings.agreeing", { agreeing: finding.agreeing_methods, evaluated: finding.methods_evaluated })}
      </p>
      {finding.possible_causes.length > 0 && (
        <>
          <h4 className={styles.rpSubTitle}>{tr("findings.causes")}</h4>
          <ul className={styles.rpList}>
            {finding.possible_causes.map((cause, index) => (
              <li key={`${cause.code}-${index}`}>
                {textOf(cause.text, lang)}
                {textOf(cause.confirming_data, lang) && (
                  <span className={styles.rpMuted}> · {textOf(cause.confirming_data, lang)}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {finding.suggested_actions.length > 0 && (
        <>
          <h4 className={styles.rpSubTitle}>{tr("findings.actions")}</h4>
          <ul className={styles.rpList}>
            {finding.suggested_actions.map((action, index) => (
              <li key={`${action.code}-${index}`}>
                {textOf(action.text, lang)}{" "}
                {action.requires_qualified_personnel && (
                  <span className={`${styles.rpBadge} ${styles.rpExample}`}>{tr("findings.qualified")}</span>
                )}
                {action.safety_notice && <span className={styles.rpMuted}> · {textOf(action.safety_notice, lang)}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={styles.rpMuted}>{tr("findings.review")}</p>
    </div>
  );
}

function FindingsSection({ data, agg, lang, tr, dataProv }: SectionProps) {
  // Findings drawn per analysis, MAX_REPORT_FINDINGS in total.
  const shownPerAnalysis: EhdeFinding[][] = [];
  let budget = MAX_REPORT_FINDINGS;
  for (const analysis of data.analyses) {
    const slice = analysis.result.findings.slice(0, Math.max(0, budget));
    budget -= slice.length;
    shownPerAnalysis.push(slice);
  }
  return (
    <Section id="findings" tr={tr}>
      {data.analyses.length === 0 ? (
        <NoData>{tr("findings.empty")}</NoData>
      ) : (
        <>
          {data.analyses.map((analysis, analysisIndex) => {
            const shown = shownPerAnalysis[analysisIndex];
            return (
              <div key={analysis.equipmentId}>
                <h3 className={styles.rpSubTitle}>
                  {tr("findings.equipmentHeader", {
                    name: analysis.equipmentName,
                    date: fmtDateTime(analysis.analyzedAt, lang),
                    count: analysis.readingsCount,
                  })}
                </h3>
                <p className={styles.rpMuted}>
                  {tr("findings.overall", { label: textOf(analysis.result.overall.classification_label, lang) })}
                  {" · "}
                  {textOf(analysis.result.overall.summary, lang)}
                </p>
                {analysis.result.findings.length === 0 ? (
                  <p className={styles.rpMuted}>{tr("findings.none")}</p>
                ) : (
                  shown.map((finding) => (
                    <FindingBlock key={finding.id} finding={finding} lang={lang} tr={tr} dataProv={dataProv} />
                  ))
                )}
              </div>
            );
          })}
          {agg.findingsTotal > MAX_REPORT_FINDINGS && (
            <p className={styles.rpNoticeInfo}>
              {tr("findings.truncated", { shown: MAX_REPORT_FINDINGS, total: agg.findingsTotal })}
            </p>
          )}
        </>
      )}
    </Section>
  );
}

// ============================================================================
// Simulation results
// ============================================================================

function SimulationBlock({ simulation, lang, tr }: { simulation: SavedSimulation; lang: Language; tr: Tr }) {
  const result = simulation.result;
  const currency = simulation.currency;
  const usesExample = simulation.tariffSource === "example" || simulation.carbonFactorSource === "example";
  const rows: Array<{ label: string; base: string; projected: string; savings: string }> = [
    {
      label: tr("sim.energy"),
      base: fmtNum(result.base_energy_kwh, lang),
      projected: fmtNum(result.simulated_energy_kwh, lang),
      savings: `${fmtNum(result.savings_kwh, lang)} (${fmtNum(result.savings_pct, lang, 1)} %)`,
    },
    {
      label: tr("sim.cost", { currency }),
      base: fmtMoney(result.base_cost_usd, currency, lang),
      projected: fmtMoney(result.simulated_cost_usd, currency, lang),
      savings: fmtMoney(result.savings_usd, currency, lang),
    },
    {
      label: tr("sim.co2"),
      base: fmtNum(result.base_co2_kg, lang),
      projected: fmtNum(result.simulated_co2_kg, lang),
      savings: fmtNum(result.savings_co2_kg, lang),
    },
  ];
  const powerKey = POWER_SOURCE_KEY[simulation.powerSource] ?? "sim.power.manual";
  return (
    <div className={`${styles.rpBlock} ${styles.rpBlockProjected}`}>
      <div className={styles.rpBlockHeader}>
        {simulation.name}
        <ProvBadge prov="projected" tr={tr} />
        {usesExample && <ExampleBadge tr={tr} />}
      </div>
      <p className={styles.rpMuted}>
        {tr(simulation.mode === "measures" ? "sim.mode.measures" : "sim.mode.alternative")}
        {" · "}
        {simulation.equipmentName ?? tr("sim.manual")}
        {simulation.installationName ? ` (${simulation.installationName})` : ""}
        {" · "}
        {tr("sim.periodDays", { days: simulation.request.period_days })}
        {" · "}
        {fmtDate(simulation.createdAt, lang)}
        {" · "}
        {tr("sim.basePower", { source: tr(powerKey) })}
      </p>
      <div className={styles.rpTableWrap}>
        <table className={styles.rpTable}>
          <thead>
            <tr>
              <th>{tr("sim.metric")}</th>
              <th className={styles.rpNum}>{tr("sim.base")}</th>
              <th className={styles.rpNum}>{tr("sim.projected")}</th>
              <th className={styles.rpNum}>{tr("sim.savings")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <td>{row.label}</td>
                <td className={styles.rpNum}>{row.base}</td>
                <td className={styles.rpNum}>{row.projected}</td>
                <td className={styles.rpNum}>{row.savings}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.rpFactGrid}>
        <div>
          <span>{tr("sim.investment")}: </span>
          {fmtMoney(result.investment_usd, currency, lang)}
        </div>
        <div>
          <span>{tr("sim.payback")}: </span>
          {result.simple_payback_years === null
            ? tr("sim.paybackNone")
            : tr("sim.paybackYears", { years: fmtNum(result.simple_payback_years, lang, 1) })}
        </div>
      </div>
      {usesExample && <p className={styles.rpMuted}>{tr("sim.example")}</p>}
      {result.assumptions.length > 0 && (
        <>
          <h4 className={styles.rpSubTitle}>{tr("sim.assumptions")}</h4>
          <ul className={styles.rpList}>
            {result.assumptions.map((assumption, index) => (
              <li key={index}>{assumption}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function SimulationsSection({ data, lang, tr }: SectionProps) {
  return (
    <Section id="simulations" tr={tr}>
      {data.simulations.length === 0 ? (
        <NoData>{tr("sim.empty")}</NoData>
      ) : (
        <>
          <p className={styles.rpNoticeInfo}>{tr("assume.projectionsBody")}</p>
          {data.simulations.map((simulation) => (
            <SimulationBlock key={simulation.id} simulation={simulation} lang={lang} tr={tr} />
          ))}
        </>
      )}
    </Section>
  );
}

// ============================================================================
// Prioritised recommendations
// ============================================================================

function RecommendationBlock({
  recommendation,
  currency,
  lang,
  tr,
}: {
  recommendation: Recommendation;
  currency: string;
  lang: Language;
  tr: Tr;
}) {
  const quantified =
    recommendation.energy_savings_kwh !== null ||
    recommendation.cost_savings_usd !== null ||
    recommendation.co2_savings_kg !== null;
  return (
    <div className={`${styles.rpBlock} ${quantified ? styles.rpBlockProjected : ""}`}>
      <div className={styles.rpBlockHeader}>
        {textOf(recommendation.title, lang)}
        <span className={`${styles.rpBadge} ${styles.rpReview}`}>
          {tr("rec.priority")}: {tr(PRIORITY_KEY[recommendation.priority] ?? "rec.priority.low")}
        </span>
        {recommendation.requires_qualified_professional && (
          <span className={`${styles.rpBadge} ${styles.rpExample}`}>{tr("rec.qualified")}</span>
        )}
      </div>
      <p>{textOf(recommendation.description, lang)}</p>
      <p className={styles.rpMuted}>
        <strong>{tr("rec.rationale")}: </strong>
        {textOf(recommendation.rationale, lang)}
      </p>
      {quantified ? (
        <div className={styles.rpFactGrid}>
          <div>
            <span>{tr("rec.impact")}: </span>
            <ProvBadge prov="projected" tr={tr} />
          </div>
          {recommendation.energy_savings_kwh !== null && (
            <div>{fmtNum(recommendation.energy_savings_kwh, lang)} kWh</div>
          )}
          {recommendation.cost_savings_usd !== null && (
            <div>{fmtMoney(recommendation.cost_savings_usd, currency, lang)}</div>
          )}
          {recommendation.co2_savings_kg !== null && <div>{fmtNum(recommendation.co2_savings_kg, lang)} kg CO₂</div>}
          {recommendation.simple_payback_years !== null && (
            <div>
              {tr("rec.payback", {
                value: tr("sim.paybackYears", { years: fmtNum(recommendation.simple_payback_years, lang, 1) }),
              })}
            </div>
          )}
        </div>
      ) : (
        <p className={styles.rpMuted}>{tr("rec.notQuantified")}</p>
      )}
      {recommendation.safety_notice && <p className={styles.rpNotice}>{textOf(recommendation.safety_notice, lang)}</p>}
    </div>
  );
}

function RecommendationsSection({ data, lang, tr }: SectionProps) {
  const saved = data.recommendations;
  const list = saved
    ? [...saved.result.recommendations].sort((a, b) => b.priority_score - a.priority_score)
    : [];
  const currencyOf = (recommendation: Recommendation): string => {
    const source = saved?.simulations.find((item) => item.id === recommendation.quantified_by_simulation_id);
    return source?.currency ?? data.currency;
  };
  return (
    <Section id="recommendations" tr={tr}>
      <p className={styles.rpNotice}>{tr("rec.qualifiedNotice")}</p>
      {!saved || list.length === 0 ? (
        <NoData>{tr("rec.empty")}</NoData>
      ) : (
        <>
          <p className={styles.rpMuted}>
            {tr("rec.generatedAt", {
              date: fmtDateTime(saved.generatedAt, lang),
              findings: saved.findings.length,
              simulations: saved.simulations.length,
            })}
          </p>
          <p className={styles.rpMuted}>{textOf(saved.result.priority_rule, lang)}</p>
          {list.slice(0, MAX_REPORT_RECOMMENDATIONS).map((recommendation) => (
            <RecommendationBlock
              key={recommendation.id}
              recommendation={recommendation}
              currency={currencyOf(recommendation)}
              lang={lang}
              tr={tr}
            />
          ))}
          {list.length > MAX_REPORT_RECOMMENDATIONS && (
            <p className={styles.rpNoticeInfo}>
              {tr("rec.truncated", { shown: MAX_REPORT_RECOMMENDATIONS, total: list.length })}
            </p>
          )}
          <p className={styles.rpMuted}>{textOf(saved.result.notice, lang)}</p>
        </>
      )}
    </Section>
  );
}

// ============================================================================
// Assumptions and limitations
// ============================================================================

function AssumptionsSection({ data, agg, lang, tr }: SectionProps) {
  const demo = data.scope === "demo";
  const weightsNote = data.analyses[0]?.result.weights.note;
  const limitations = new Map<string, BilingualText>();
  for (const analysis of data.analyses) {
    for (const limitation of analysis.result.limitations) {
      if (!limitations.has(limitation.code)) limitations.set(limitation.code, limitation.text);
    }
  }
  const recAssumptions = data.recommendations?.result.assumptions ?? [];
  return (
    <Section id="assumptions" tr={tr}>
      <h3 className={styles.rpSubTitle}>{tr("assume.weights")}</h3>
      <ul className={styles.rpList}>
        <li>{tr("assume.weightsBody")}</li>
        {weightsNote && <li>{textOf(weightsNote, lang)}</li>}
        <li>{tr("assume.causes")}</li>
      </ul>

      <h3 className={styles.rpSubTitle}>{tr("assume.synthetic")}</h3>
      <p>
        {demo ? (
          <>
            <ProvBadge prov="synthetic" tr={tr} /> {tr("assume.syntheticBody")}
          </>
        ) : (
          tr("assume.realBody")
        )}
      </p>

      <h3 className={styles.rpSubTitle}>{tr("assume.projections")}</h3>
      <p>
        <ProvBadge prov="projected" tr={tr} /> {tr("assume.projectionsBody")}
      </p>

      <h3 className={styles.rpSubTitle}>{tr("assume.examples")}</h3>
      <ul className={styles.rpList}>
        <li>
          {tr(data.tariff.isExample ? "assume.tariffExample" : "assume.tariffUser", {
            value: fmtNum(data.tariff.value, lang, 4),
            currency: data.currency,
          })}{" "}
          {data.tariff.isExample && <ExampleBadge tr={tr} />}
        </li>
        <li>
          {tr(data.carbonFactor.isExample ? "assume.factorExample" : "assume.factorUser", {
            value: fmtNum(data.carbonFactor.value, lang, 4),
          })}{" "}
          {data.carbonFactor.isExample && <ExampleBadge tr={tr} />}
        </li>
        {agg.readingsWithExample > 0 && (
          <li>{tr("assume.readingsExample", { count: agg.readingsWithExample })}</li>
        )}
        {agg.simulationsWithExample > 0 && (
          <li>{tr("assume.simulationsExample", { count: agg.simulationsWithExample })}</li>
        )}
        <li>{tr("assume.currency")}</li>
      </ul>

      {limitations.size > 0 && (
        <>
          <h3 className={styles.rpSubTitle}>{tr("assume.ehdeLimitations")}</h3>
          <ul className={styles.rpList}>
            {[...limitations.entries()].map(([code, text]) => (
              <li key={code}>{textOf(text, lang)}</li>
            ))}
          </ul>
        </>
      )}

      {recAssumptions.length > 0 && (
        <>
          <h3 className={styles.rpSubTitle}>{tr("assume.recAssumptions")}</h3>
          <ul className={styles.rpList}>
            {recAssumptions.map((assumption, index) => (
              <li key={index}>{assumption}</li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

// ============================================================================
// Page
// ============================================================================

type CsvKind = "readings" | "findings" | "simulations";

const CSV_LABEL_KEY: Record<CsvKind, ReportKey> = {
  readings: "csv.readings",
  findings: "csv.findings",
  simulations: "csv.simulations",
};

const CSV_FILE_KEY: Record<CsvKind, ReportKey> = {
  readings: "csv.file.readings",
  findings: "csv.file.findings",
  simulations: "csv.file.simulations",
};

const ALL_SECTIONS: Record<SectionId, boolean> = {
  summary: true,
  consumption: true,
  findings: true,
  simulations: true,
  recommendations: true,
  assumptions: true,
};

export default function ReportsPage() {
  const { lang } = useLanguage();
  const isBrowser = useIsBrowser();
  const demoMode = useDemoMode();
  // demoMode switches the active scope, so it triggers a new read.
  const data = useMemo(() => (isBrowser ? readReportData(demoMode) : null), [isBrowser, demoMode]);
  const agg = useMemo(() => (data ? aggregate(data) : null), [data]);

  const [reportLangChoice, setReportLang] = useState<Language | null>(null);
  const reportLang: Language = reportLangChoice ?? lang;
  const [selected, setSelected] = useState<Record<SectionId, boolean>>(ALL_SECTIONS);
  const [separator, setSeparator] = useState<CsvSeparator>(",");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const ui: Tr = (key, params) => tRep(key, lang, params);
  const tr: Tr = (key, params) => tRep(key, reportLang, params);
  const selectedCount = SECTION_IDS.filter((id) => selected[id]).length;

  const csvCount = (kind: CsvKind): number => {
    if (!data) return 0;
    if (kind === "readings") return data.readings.length;
    if (kind === "findings") return data.storedFindings.length;
    return data.simulations.length;
  };

  const exportCsv = (kind: CsvKind) => {
    if (!data) return;
    const names: Record<string, string> = {};
    for (const item of data.equipment) names[item.id] = item.name;
    const options = { language: reportLang, separator };
    const csv =
      kind === "readings"
        ? readingsToCsv(data.readings, names, options)
        : kind === "findings"
          ? findingsToCsv(data.storedFindings, names, { ...options, synthetic: data.scope === "demo" })
          : simulationsToCsv(data.simulations, options);
    const name = `energiaviva-${tRep(CSV_FILE_KEY[kind], reportLang)}-${data.scope}-${fileDate(data.generatedAt)}.csv`;
    const ok = downloadCsv(name, csv);
    setStatus(ok ? { ok: true, text: ui("csv.done", { name }) } : { ok: false, text: ui("csv.failed") });
  };

  const recommendationCount = data?.recommendations?.result.recommendations.length ?? 0;

  /** Advanced exports (task 15.1): recommendations CSV, summary CSV, full JSON package. */
  const exportAdvanced = (kind: "recommendations" | "summary" | "all") => {
    if (!data) return;
    const summaryInput: SummaryInput = {
      scope: data.scope,
      installations: data.installations,
      equipment: data.equipment,
      readings: data.readings,
      analyses: data.analyses,
      simulations: data.simulations,
      recommendations: data.recommendations,
    };
    const stem = (key: ReportKey) => `energiaviva-${tRep(key, reportLang)}-${data.scope}-${fileDate(data.generatedAt)}`;
    let name: string;
    let ok: boolean;
    if (kind === "all") {
      name = `${stem("export.file.all")}.json`;
      const bundle = buildExportBundle({
        ...summaryInput,
        settings: { currency: data.currency, tariff: data.tariff, carbonFactor: data.carbonFactor },
      });
      ok = downloadJson(name, bundleToJson(bundle));
    } else {
      const options = { language: reportLang, separator };
      name = `${stem(kind === "recommendations" ? "export.file.recommendations" : "export.file.summary")}.csv`;
      const csv =
        kind === "recommendations"
          ? recommendationsToCsv(data.recommendations, data.currency, options)
          : summaryToCsv(summaryInput, options);
      ok = downloadCsv(name, csv);
    }
    setStatus(ok ? { ok: true, text: ui("csv.done", { name }) } : { ok: false, text: ui("csv.failed") });
  };

  const print = () => {
    if (!printReport()) setStatus({ ok: false, text: ui("controls.printUnavailable") });
  };

  const sectionProps: SectionProps | null =
    data && agg ? { data, agg, lang: reportLang, tr, dataProv: data.scope === "demo" ? "synthetic" : "calculated" } : null;

  return (
    <div className={styles.rpRoot} data-report-root="">
      <style>{PRINT_GLOBAL_CSS}</style>

      {/* Control panel (screen only). */}
      <div className="no-print min-w-0" data-print-hide="">
        <PageSection
          title={ui("page.title")}
          description={ui("page.subtitle")}
          actions={
            data && (
              <span
                className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold"
                style={
                  data.scope === "demo"
                    ? { background: "rgba(245, 158, 11, 0.12)", color: "#fcd34d", border: "1px solid rgba(245, 158, 11, 0.35)" }
                    : { background: "rgba(16, 185, 129, 0.12)", color: "#6ee7b7", border: "1px solid rgba(16, 185, 129, 0.35)" }
                }
              >
                <Icon name={data.scope === "demo" ? "sparkles" : "check"} size={14} />
                {ui(data.scope === "demo" ? "scope.demo" : "scope.real")}
              </span>
            )
          }
        >
          <div className={styles.rpControlsGrid}>
            <Card title={ui("controls.title")} subtitle={ui("controls.printHint")} icon="filter">
              <fieldset className={styles.rpFieldset}>
                <legend className={styles.rpFieldLabel}>{ui("controls.sections")}</legend>
                <div className={styles.rpCheckList}>
                  {SECTION_IDS.map((id) => (
                    <label key={id} className={styles.rpCheckItem}>
                      <input
                        type="checkbox"
                        checked={selected[id]}
                        onChange={(event) => setSelected((current) => ({ ...current, [id]: event.target.checked }))}
                      />
                      <span className={styles.rpCheckText}>{ui(SECTION_KEY[id])}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className={styles.rpControlRow}>
                <div>
                  <span id="report-language-label" className={styles.rpFieldLabel}>
                    {ui("controls.language")}
                  </span>
                  <div className={styles.rpSegmented} role="group" aria-labelledby="report-language-label">
                    {(["es", "en"] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        aria-pressed={reportLang === code}
                        onClick={() => setReportLang(code)}
                      >
                        {code === "es" ? "Español" : "English"}
                      </button>
                    ))}
                  </div>
                </div>
                <Button onClick={print} disabled={!data || selectedCount === 0}>
                  <Icon name="print" size={18} />
                  {ui("controls.print")}
                </Button>
              </div>
              {selectedCount === 0 && (
                <div className={styles.rpFeedback}>
                  <Alert tone="warning" title={ui("controls.noSections")} />
                </div>
              )}
            </Card>

            <div className={styles.rpStack}>
              <Card title={ui("csv.title")} subtitle={ui("csv.subtitle")} icon="download">
                <Select
                  id="report-csv-separator"
                  label={ui("csv.separator")}
                  value={separator}
                  onChange={(event) => setSeparator(event.target.value === ";" ? ";" : ",")}
                  options={[
                    { value: ",", label: ui("csv.sepComma") },
                    { value: ";", label: ui("csv.sepSemicolon") },
                  ]}
                />
                <div className={styles.rpActionGrid}>
                  {(["readings", "findings", "simulations"] as const).map((kind) => (
                    <Button
                      key={kind}
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={() => exportCsv(kind)}
                      disabled={!data || csvCount(kind) === 0}
                    >
                      <Icon name="download" size={16} />
                      {ui(CSV_LABEL_KEY[kind], { count: csvCount(kind) })}
                    </Button>
                  ))}
                </div>
              </Card>

              <Card title={ui("export.title")} subtitle={ui("export.subtitle")} icon="download">
                <div className={styles.rpActionGrid}>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => exportAdvanced("recommendations")}
                    disabled={!data || recommendationCount === 0}
                  >
                    <Icon name="download" size={16} />
                    {ui("export.recommendations")}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => exportAdvanced("summary")}
                    disabled={!data}
                  >
                    <Icon name="download" size={16} />
                    {ui("export.summary")}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => exportAdvanced("all")}
                    disabled={!data}
                  >
                    <Icon name="download" size={16} />
                    {ui("export.all")}
                  </Button>
                </div>
              </Card>
            </div>
          </div>

          {status && (
            <div className={styles.rpFeedback}>
              <Alert tone={status.ok ? "success" : "error"} title={status.text} />
            </div>
          )}
        </PageSection>
      </div>

      {sectionProps && selectedCount > 0 && (
        <div className={styles.rpPaperWrap}>
          <div className={`${styles.rpPreviewHead} no-print`} data-print-hide="">
            <span className={styles.rpPreviewLabel}>
              <span className={styles.rpPreviewDot} aria-hidden="true" />
              {tV8("reports.preview", lang)}
            </span>
            <span className="text-xs" style={{ color: "#8b95a1" }}>
              {tV8("reports.pages", lang)}
            </span>
          </div>
          <article className={styles.rpPaper} lang={reportLang}>
            <Cover {...sectionProps} />
            <Contents sections={SECTION_IDS.filter((id) => selected[id])} lang={reportLang} tr={tr} />
            {selected.summary && <SummarySection {...sectionProps} />}
            {selected.consumption && <ConsumptionSection {...sectionProps} />}
            {selected.findings && <FindingsSection {...sectionProps} />}
            {selected.simulations && <SimulationsSection {...sectionProps} />}
            {selected.recommendations && <RecommendationsSection {...sectionProps} />}
            {selected.assumptions && <AssumptionsSection {...sectionProps} />}
            <footer className={styles.rpFooter}>
              <span>{tr("footer", { date: fmtDateTime(sectionProps.data.generatedAt, reportLang) })}</span>
            </footer>
          </article>
        </div>
      )}
    </div>
  );
}
