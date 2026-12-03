"use client";

/**
 * ENERGIAVIVA AI - Dashboard sections (V8, task 2.1; Req 2.1-2.5).
 *
 * One component per entry of `DASHBOARD_SECTIONS`, each one a bounded
 * `Section` of the design system. They only compose: every number comes from
 * the `DashboardView` that `buildView()` reads from the active scope, with the
 * same aggregation as V7. Each chart sits in its own `ChartFrame` card with a
 * fixed plot height that its empty state keeps (Req 2.2, 2.5).
 *
 * `ShowcaseSlot` is the bounded `<section>` between "hero" and "status" that
 * holds the circular carousel (task 5.2). The hero title is the Tech Text
 * wordmark.
 */

import type { ReactNode } from "react";
import Button from "@/components/Button";
import { ConsumptionChart, EquipmentBreakdown, PROVENANCE_STYLE, ScenarioComparison } from "@/components/charts";
import type { ProvenanceLabels } from "@/components/charts";
import TechText from "@/components/brand/TechText";
import CircularCarousel from "@/components/showcase/CircularCarousel";
import type { AppPath } from "@/components/showcase/showcaseItems";
import { Aurora, CountUp } from "@/components/effects";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Alert, EmptyState, Section } from "@/components/ui";
import type { AlertTone } from "@/components/ui";
import { t } from "@/lib/i18n";
import { tV8 } from "@/lib/i18n/v8";
import { colors } from "@/lib/effects";
import type { Language } from "@/lib/types";
import { CLASSIFICATIONS, decimalsFor, formatDate } from "./model";
import type { DashboardView } from "./model";
import {
  BREAKDOWN_CHART_HEIGHT,
  Badge,
  ConnectionIndicator,
  EXAMPLE_COLOR,
  KpiCard,
  SYNTHETIC_COLOR,
  SectionCard,
  TREND_CHART_HEIGHT,
} from "./parts";
import type { ConnectionState } from "./parts";

/** Fixed height of each small chart of the latest scenario, px. */
const SCENARIO_CHART_HEIGHT = 200;

// ============================================================================
// 1. Hero
// ============================================================================

/**
 * Compact presentation of ENERGIAVIVA AI. The `data-slot="wordmark"` wrapper
 * holds the Tech Text wordmark as the page `<h1>` (task 5.2).
 */
export function HeroSection({ lang }: { lang: Language }) {
  return (
    <section
      aria-labelledby="dashboard-hero-title"
      className="relative isolate min-w-0 overflow-hidden rounded-2xl px-5 py-5 sm:px-6"
      style={{ border: "1px solid rgba(16, 185, 129, 0.15)", background: colors.surface }}
    >
      <Aurora intensity={0.3} />
      {/* Local content level: the section is `isolate`, so it cannot rise above the header or dialogs. */}
      <div className="relative z-[var(--z-content)] min-w-0">
        <p className="text-xs font-semibold tracking-wide uppercase" style={{ color: colors.emeraldLight }}>
          {t("dashboard.title", lang)}
        </p>
        <div data-slot="wordmark" className="mt-2 min-w-0">
          <TechText
            as="h1"
            id="dashboard-hero-title"
            text={tV8("dashboard.hero.brand", lang)}
            accent="AI"
            maxWidth="40rem"
          />
        </div>
        <p className="mt-2 max-w-3xl text-sm break-words sm:text-base" style={{ color: colors.textSecondary }}>
          {tV8("dashboard.hero.tagline", lang)}
        </p>
      </div>
    </section>
  );
}

/**
 * Bounded section of the carousel (task 5.2), outside the analytical grid.
 * Its own padded card with a fixed-height stage and clipped overflow, so it
 * never pushes into or overlaps the sections below.
 */
export function ShowcaseSlot({ lang, onNavigate }: { lang: Language; onNavigate: (path: AppPath) => void }) {
  return (
    <section
      id="dashboard-showcase"
      aria-labelledby="dashboard-showcase-title"
      className="relative isolate my-2 min-w-0 overflow-hidden rounded-2xl px-3 py-6 sm:px-6"
      style={{ border: "1px solid rgba(16, 185, 129, 0.12)", background: colors.surface }}
    >
      <CircularCarousel
        lang={lang}
        onNavigate={onNavigate}
        title={tV8("dashboard.showcase.title", lang)}
        description={tV8("dashboard.showcase.description", lang)}
        headingLevel="h2"
        headingId="dashboard-showcase-title"
      />
    </section>
  );
}

// ============================================================================
// 2. Status and active context
// ============================================================================

export interface StatusSectionProps {
  lang: Language;
  /** Null until the stored data has been read after hydration. */
  view: DashboardView | null;
  connection: ConnectionState;
  onRetryConnection: () => void;
  demoBusy: boolean;
  demoMessage: { tone: AlertTone; text: string } | null;
  onEnterDemo: () => void;
  onExitDemo: () => void;
  onLoadDemo: () => void;
  onOpenTour: () => void;
}

export function StatusSection({
  lang,
  view,
  connection,
  onRetryConnection,
  demoBusy,
  demoMessage,
  onEnterDemo,
  onExitDemo,
  onLoadDemo,
  onOpenTour,
}: StatusSectionProps) {
  const isDemo = view?.scope === "demo";
  const actions = (
    <>
      {isDemo && view?.demoDatasetStored && (
        <Button type="button" onClick={onOpenTour}>
          <Icon name="sparkles" size={18} />
          {t("demo.tour.open", lang)}
        </Button>
      )}
      {isDemo ? (
        <Button type="button" variant="secondary" onClick={onExitDemo}>
          <Icon name="chevron-left" size={18} />
          {t("dashboard.demo.exit", lang)}
        </Button>
      ) : (
        view?.demoDatasetStored && (
          <Button type="button" variant="secondary" onClick={onEnterDemo}>
            <Icon name="demo" size={18} />
            {t("dashboard.demo.show", lang)}
          </Button>
        )
      )}
      <Button type="button" onClick={onLoadDemo} disabled={demoBusy || !view}>
        <Icon name={demoBusy ? "refresh" : "demo"} size={18} className={demoBusy ? "animate-spin" : undefined} />
        {demoBusy ? t("dashboard.demo.loading", lang) : t("dashboard.demo.load", lang)}
      </Button>
    </>
  );

  return (
    <Section title={tV8("dashboard.section.status", lang)} description={tV8("dashboard.section.statusText", lang)} actions={actions}>
      <div className="flex min-w-0 flex-col gap-3">
        <SectionCard>
          <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
              <span style={{ color: colors.textSecondary }}>{tV8("dashboard.scope.label", lang)}:</span>
              {view ? (
                <Badge kind={isDemo ? "synthetic" : "measured"}>
                  {t(isDemo ? "dashboard.scope.demo" : "dashboard.scope.real", lang)}
                </Badge>
              ) : (
                <span style={{ color: colors.textSecondary }}>{t("status.loading", lang)}</span>
              )}
            </div>
            <ConnectionIndicator state={connection} lang={lang} onRetry={onRetryConnection} />
          </div>
          <p className="mt-3 text-sm break-words" style={{ color: colors.textSecondary }}>
            {t("dashboard.subtitle", lang)}
          </p>
        </SectionCard>
        {/* The "synthetic data" banner (dashboard.demo.banner) is shown by the Layout on every page (components/demo/DemoBanner.tsx). */}
        {demoMessage && <Alert tone={demoMessage.tone} title={demoMessage.text} />}
        {view && view.orphans > 0 && <Alert tone="info" title={t("dashboard.orphans", lang, { count: view.orphans })} />}
      </div>
    </Section>
  );
}

// ============================================================================
// 3. KPIs
// ============================================================================

export interface KpiSectionProps {
  lang: Language;
  locale: string;
  view: DashboardView;
  demoBusy: boolean;
  onLoadDemo: () => void;
  onNavigate: (path: string) => void;
}

export function KpiSection({ lang, locale, view, demoBusy, onLoadDemo, onNavigate }: KpiSectionProps) {
  const hasAssets = view.installations > 0 || view.equipment > 0;
  const k = view.kpis;
  const syntheticBadge = k && k.syntheticCount > 0 ? [{ kind: "synthetic" as const, text: t("dashboard.prov.synthetic", lang) }] : [];
  const powerInKw = k ? k.powerMaxW >= 1000 : false;
  const powerUnit = powerInKw ? "kW" : "W";
  const toPowerUnit = (watts: number) => (powerInKw ? watts / 1000 : watts);

  return (
    <Section title={tV8("dashboard.section.kpis", lang)}>
      {!hasAssets ? (
        // Empty scope: an action, never invented values (Req 14.3).
        <EmptyState
          title={t("dashboard.empty.title", lang)}
          description={t("dashboard.empty.text", lang)}
          action={
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              <Button type="button" variant="secondary" onClick={() => onNavigate("/installations")}>
                <Icon name="add" size={18} />
                {t("dashboard.empty.addInstallation", lang)}
              </Button>
              <Button type="button" onClick={onLoadDemo} disabled={demoBusy}>
                <Icon name="demo" size={18} />
                {t("dashboard.demo.load", lang)}
              </Button>
            </div>
          }
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4">
            <div className="min-w-0">
              <KpiCard
                icon="equipment"
                label={t("dashboard.kpi.assets", lang)}
                value={view.equipment}
                decimals={0}
                unit={`/ ${view.installations}`}
                locale={locale}
                badges={[]}
                note={t("dashboard.kpi.readings", lang, { count: view.readings })}
              />
            </div>
            {k && (
              <div className="min-w-0">
                <KpiCard
                  icon="bolt"
                  label={t("dashboard.kpi.energy", lang)}
                  value={k.energyKwh}
                  decimals={decimalsFor(k.energyKwh)}
                  unit="kWh"
                  locale={locale}
                  badges={[{ kind: "calculated", text: t("dashboard.prov.calculated", lang) }, ...syntheticBadge]}
                />
              </div>
            )}
            {k && k.powerMeanW !== null && (
              <div className="min-w-0">
                <KpiCard
                  icon="readings"
                  label={t("dashboard.kpi.powerMean", lang)}
                  value={toPowerUnit(k.powerMeanW)}
                  decimals={decimalsFor(toPowerUnit(k.powerMeanW))}
                  unit={powerUnit}
                  locale={locale}
                  badges={[{ kind: "measured", text: t("dashboard.prov.measured", lang) }, ...syntheticBadge]}
                  note={t("dashboard.kpi.weighted", lang)}
                />
              </div>
            )}
            {k && (
              <div className="min-w-0">
                <KpiCard
                  icon="readings"
                  label={t("dashboard.kpi.powerMax", lang)}
                  value={toPowerUnit(k.powerMaxW)}
                  decimals={decimalsFor(toPowerUnit(k.powerMaxW))}
                  unit={powerUnit}
                  locale={locale}
                  badges={[{ kind: "measured", text: t("dashboard.prov.measured", lang) }, ...syntheticBadge]}
                />
              </div>
            )}
          </div>
          {!k && (
            <SectionCard className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 text-sm break-words" style={{ color: colors.textSecondary }}>
                {t("dashboard.empty.readings", lang)}
              </p>
              <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate("/readings")}>
                <Icon name="readings" size={16} />
                {t("dashboard.empty.goReadings", lang)}
              </Button>
            </SectionCard>
          )}
        </div>
      )}
    </Section>
  );
}

// ============================================================================
// 4. Consumption over time
// ============================================================================

export interface ChartSectionProps {
  lang: Language;
  locale: string;
  view: DashboardView;
  provenanceLabels: ProvenanceLabels;
}

export function ConsumptionSection({ lang, locale, view, provenanceLabels }: ChartSectionProps) {
  return (
    <Section title={tV8("dashboard.section.consumption", lang)}>
      <ConsumptionChart
        data={view.trend}
        title={t("dashboard.chart.trendTitle", lang)}
        subtitle={t("dashboard.chart.trendSubtitle", lang)}
        seriesLabel={t("dashboard.chart.energy", lang)}
        provenanceLabels={provenanceLabels}
        unit="kWh"
        ariaLabel={t("dashboard.chart.trendAria", lang)}
        emptyLabel={t("dashboard.chart.empty", lang)}
        locale={locale}
        height={TREND_CHART_HEIGHT}
      />
    </Section>
  );
}

// ============================================================================
// 5 and 6. Breakdown by equipment / by installation
// ============================================================================

export function BreakdownSection({ lang, locale, view, by }: Omit<ChartSectionProps, "provenanceLabels"> & { by: "equipment" | "installation" }) {
  const isEquipment = by === "equipment";
  const byLabel = t(isEquipment ? "dashboard.chart.byEquipment" : "dashboard.chart.byInstallation", lang);
  return (
    <Section
      title={tV8(isEquipment ? "dashboard.section.byEquipment" : "dashboard.section.byInstallation", lang)}
      description={tV8(isEquipment ? "dashboard.section.byEquipmentText" : "dashboard.section.byInstallationText", lang)}
    >
      <EquipmentBreakdown
        data={isEquipment ? view.byEquipment : view.byInstallation}
        valueLabel={t("dashboard.chart.breakdownValue", lang)}
        shareLabel={t("dashboard.chart.breakdownShare", lang)}
        unit="kWh"
        provenance="calculated"
        provenanceLabel={t("dashboard.prov.calculated", lang)}
        ariaLabel={t("dashboard.chart.breakdownAria", lang, { by: byLabel.toLowerCase() })}
        emptyLabel={t("dashboard.chart.empty", lang)}
        locale={locale}
        height={BREAKDOWN_CHART_HEIGHT}
      />
    </Section>
  );
}

// ============================================================================
// 7. AI Center findings
// ============================================================================

export function FindingsSection({ lang, view, onNavigate }: { lang: Language; view: DashboardView; onNavigate: (path: string) => void }) {
  return (
    <Section
      title={tV8("dashboard.section.findings", lang)}
      description={t("dashboard.findings.notice", lang)}
      actions={
        <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate("/discovery")}>
          <Icon name="discovery" size={16} />
          {t("dashboard.findings.goDiscovery", lang)}
        </Button>
      }
    >
      <SectionCard>
        {view.findings === 0 ? (
          <EmptyState title={t("dashboard.findings.empty", lang)} />
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              {CLASSIFICATIONS.filter((code) => view.classCounts[code] > 0).map((code) => (
                <span
                  key={code}
                  className="rounded-lg px-3 py-1.5 text-sm"
                  style={{ background: "rgba(255, 255, 255, 0.04)", color: colors.textSecondary }}
                >
                  {t(`dashboard.class.${code}`, lang)}: <strong style={{ color: colors.textPrimary }}>{view.classCounts[code]}</strong>
                </span>
              ))}
            </div>
            <p className="text-sm font-medium" style={{ color: SYNTHETIC_COLOR }}>
              {t("dashboard.findings.review", lang, { count: view.requiresReview })}
            </p>
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold" style={{ color: colors.textPrimary }}>
                {t("dashboard.findings.recent", lang)}
              </h3>
              <ul className="flex flex-col gap-2">
                {view.recentFindings.map(({ key, finding, equipmentName }) => (
                  <li key={key} className="min-w-0 rounded-lg p-3" style={{ background: "rgba(255, 255, 255, 0.03)" }}>
                    <p className="break-words" style={{ color: colors.textPrimary }}>
                      {equipmentName}
                    </p>
                    <p className="text-xs break-words" style={{ color: colors.textSecondary }}>
                      {t(`dashboard.class.${finding.classification}`, lang)} ·{" "}
                      {t("dashboard.findings.evidence", lang, {
                        level: t(`dashboard.evidence.${finding.evidenceLevel}`, lang),
                      })}{" "}
                      · {formatDate(finding.period.end, lang)}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <p className="mt-3 text-xs" style={{ color: colors.textSecondary }}>
          {t("dashboard.findings.analyzed", lang, { count: view.ehdeResults })}
        </p>
      </SectionCard>
    </Section>
  );
}

// ============================================================================
// 8. Potential savings (PROJECTED)
// ============================================================================

export function SavingsSection({
  lang,
  locale,
  view,
  onNavigate,
}: {
  lang: Language;
  locale: string;
  view: DashboardView;
  onNavigate: (path: string) => void;
}) {
  const savings = view.savings;
  const projectedColor = PROVENANCE_STYLE.projected.color;
  const metrics: Array<{ key: string; label: string; content: ReactNode }> = savings
    ? [
        {
          key: "energy",
          label: t("dashboard.chart.energy", lang),
          content: <CountUp to={savings.kwh} decimals={decimalsFor(savings.kwh)} locale={locale} suffix={"\u00a0kWh"} />,
        },
        {
          key: "cost",
          label: t("dashboard.chart.cost", lang),
          content:
            savings.money === null ? (
              "—"
            ) : (
              <CountUp to={savings.money} decimals={2} locale={locale} suffix={`\u00a0${view.currency}`} />
            ),
        },
        {
          key: "emissions",
          label: t("dashboard.chart.emissions", lang),
          content: <CountUp to={savings.co2Kg} decimals={decimalsFor(savings.co2Kg)} locale={locale} suffix={"\u00a0kg CO₂"} />,
        },
      ]
    : [];

  return (
    // Anchor used by the guided tour (step "impact").
    <Section
      id="dashboard-savings"
      className="scroll-mt-24"
      title={tV8("dashboard.section.savings", lang)}
      description={tV8("dashboard.section.savingsText", lang)}
      actions={<Badge kind="projected">{t("dashboard.prov.projected", lang)}</Badge>}
    >
      <SectionCard>
        {!savings ? (
          <EmptyState
            title={t("dashboard.savings.empty", lang)}
            action={
              <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate("/simulation")}>
                <Icon name="simulation" size={16} />
                {t("dashboard.savings.goSimulation", lang)}
              </Button>
            }
          />
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {metrics.map((metric) => (
                <div
                  key={metric.key}
                  className="min-w-0 rounded-lg p-3"
                  style={{ background: "rgba(255, 255, 255, 0.03)", border: `1px dashed ${projectedColor}55` }}
                >
                  <p className="text-xs" style={{ color: colors.textSecondary }}>
                    {metric.label}
                  </p>
                  <p className="mt-1 text-lg font-semibold break-words tabular-nums" style={{ color: projectedColor }}>
                    {metric.content}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-xs" style={{ color: colors.textSecondary }}>
              {t("dashboard.savings.rule", lang, { groups: savings.groups, total: savings.total })}
            </p>
            {savings.currencyExcluded > 0 && (
              <p className="text-xs" style={{ color: EXAMPLE_COLOR }}>
                {t("dashboard.savings.currencyExcluded", lang, { count: savings.currencyExcluded })}
              </p>
            )}
          </div>
        )}
      </SectionCard>
    </Section>
  );
}

// ============================================================================
// 9. Economic and environmental impact
// ============================================================================

export function ImpactSection({ lang, locale, view }: { lang: Language; locale: string; view: DashboardView }) {
  const k = view.kpis;
  const syntheticBadge = k && k.syntheticCount > 0 ? [{ kind: "synthetic" as const, text: t("dashboard.prov.synthetic", lang) }] : [];
  return (
    <Section title={tV8("dashboard.section.impact", lang)} description={tV8("dashboard.section.impactText", lang)}>
      <div className="flex min-w-0 flex-col gap-4">
        {k ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="min-w-0">
              <KpiCard
                icon="coin"
                label={t("dashboard.kpi.cost", lang)}
                value={k.cost}
                decimals={2}
                unit={view.currency}
                locale={locale}
                badges={[
                  { kind: "calculated", text: t("dashboard.prov.calculated", lang) },
                  ...(k.costExampleCount > 0 ? [{ kind: "example" as const, text: t("dashboard.kpi.costExample", lang) }] : []),
                  ...syntheticBadge,
                ]}
                note={
                  k.currencyExcluded > 0
                    ? t("dashboard.kpi.currencyExcluded", lang, { count: k.currencyExcluded })
                    : undefined
                }
              />
            </div>
            <div className="min-w-0">
              <KpiCard
                icon="leaf"
                label={t("dashboard.kpi.emissions", lang)}
                value={k.co2Kg}
                decimals={decimalsFor(k.co2Kg)}
                unit="kg CO₂"
                locale={locale}
                badges={[
                  { kind: "calculated", text: t("dashboard.prov.calculated", lang) },
                  ...(k.carbonExampleCount > 0
                    ? [{ kind: "example" as const, text: t("dashboard.kpi.carbonExample", lang) }]
                    : []),
                  ...syntheticBadge,
                ]}
              />
            </div>
          </div>
        ) : (
          <EmptyState title={tV8("dashboard.impact.empty", lang)} />
        )}

        {/* Latest saved scenario: base against PROJECTED energy, cost and emissions. */}
        {view.latestSimulation && (
          <ScenarioComparison
            result={view.latestSimulation.result}
            currency={view.latestSimulation.currency}
            title={t("dashboard.chart.scenarioTitle", lang)}
            subtitle={t("dashboard.chart.scenarioSubtitle", lang, {
              name: view.latestSimulation.name,
              date: formatDate(view.latestSimulation.createdAt, lang),
            })}
            labels={{
              base: t("dashboard.chart.base", lang),
              projected: t("dashboard.prov.projected", lang),
              energy: t("dashboard.chart.energy", lang),
              cost: t("dashboard.chart.cost", lang),
              emissions: t("dashboard.chart.emissions", lang),
              savings: t("dashboard.chart.savings", lang),
            }}
            ariaLabel={t("dashboard.chart.scenarioAria", lang)}
            emptyLabel={t("dashboard.chart.scenarioEmpty", lang)}
            locale={locale}
            height={SCENARIO_CHART_HEIGHT}
          />
        )}
      </div>
    </Section>
  );
}

// ============================================================================
// 10. Shortcuts
// ============================================================================

/** Existing pages of the app, with the `nav.<id>` label and icon of the sidebar. */
const SHORTCUTS: ReadonlyArray<{ id: string; path: string; icon: IconName }> = [
  { id: "installations", path: "/installations", icon: "installations" },
  { id: "equipment", path: "/equipment", icon: "equipment" },
  { id: "readings", path: "/readings", icon: "readings" },
  { id: "discovery", path: "/discovery", icon: "discovery" },
  { id: "recommendations", path: "/recommendations", icon: "recommendations" },
  { id: "simulation", path: "/simulation", icon: "simulation" },
  { id: "optimizer", path: "/optimizer", icon: "optimizer" },
  { id: "reports", path: "/reports", icon: "reports" },
];

export function ShortcutsSection({ lang, onNavigate }: { lang: Language; onNavigate: (path: string) => void }) {
  return (
    <Section title={tV8("dashboard.section.shortcuts", lang)} description={tV8("dashboard.section.shortcutsText", lang)}>
      <nav aria-label={tV8("dashboard.section.shortcuts", lang)}>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-3">
          {SHORTCUTS.map((item) => (
            <li key={item.id} className="min-w-0">
              <button
                type="button"
                onClick={() => onNavigate(item.path)}
                // Background in classes (not inline) so the hover tint can apply.
                className="flex w-full min-w-0 items-center gap-3 rounded-xl bg-[#141414] px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-[#1c211f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                style={{ border: "1px solid rgba(16, 185, 129, 0.18)", color: colors.textPrimary }}
              >
                <span className="shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
                  <Icon name={item.icon} size={20} />
                </span>
                <span className="min-w-0 break-words">{t(`nav.${item.id}`, lang)}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </Section>
  );
}
