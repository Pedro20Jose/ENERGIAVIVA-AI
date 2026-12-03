"use client";

/**
 * ENERGIAVIVA AI - Dashboard: analysis center of the active scope (V7 task
 * 6.4, Req 14.1-14.5; recomposed in V8 task 2.1, Req 2.1-2.5).
 *
 * Composition (V8): the page walks `DASHBOARD_SECTIONS` and renders one
 * bounded `Section` per entry, always in this order: hero, status and active
 * context, KPIs, consumption over time, breakdown by equipment, breakdown by
 * installation, AI Center findings, potential savings (PROJECTED), economic
 * and environmental impact, shortcuts. The circular carousel (task 5.2) sits
 * in its own bounded section between the hero and the status section.
 *
 * Data: only what is stored in the active scope, read by `buildView()`
 * (components/dashboard/model.ts, the V7 aggregation moved unchanged). Every
 * KPI and chart shows an empty state when its data is missing; nothing is
 * invented.
 *
 * Provenance (Req 14.4): power is Measured_Data, energy, cost and emissions
 * are Calculated_Data, demo readings are labelled synthetic, and saved
 * simulations are PROJECTED. Cost and emissions say when they include example
 * tariffs or emission factors (Req 3.6).
 *
 * Demo: "Load demo" fetches the backend dataset (`DemoAPI.dataset(seed,
 * "full")`) and stores it with `DemoStorage.saveDataset`, which adapts the
 * snake_case contract and calculates energy, cost and CO₂ locally. If the
 * full profile does not fit in storage it retries with "compact"; if the
 * backend is unreachable it stores the local example set (`lib/demo-data.ts`)
 * in the demo scope. Real data is never touched.
 *
 * Storage is read only after hydration (`useIsBrowser`), as in the other pages.
 */

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import { chartLocale } from "@/components/charts";
import type { ProvenanceLabels } from "@/components/charts";
import { notifyDemoChange, openGuidedTour } from "@/components/demo/demoEvents";
import {
  BreakdownSection,
  ConsumptionSection,
  DASHBOARD_SECTIONS,
  FindingsSection,
  HeroSection,
  ImpactSection,
  KpiSection,
  SavingsSection,
  ShortcutsSection,
  ShowcaseSlot,
  StatusSection,
  buildView,
} from "@/components/dashboard";
import type { ConnectionState, DashboardSectionId } from "@/components/dashboard";
import { LoadingState } from "@/components/ui";
import { DemoStorage, SettingsStorage } from "@/lib/storage";
import { APIError, DemoAPI, HealthAPI } from "@/lib/api";
import { DEMO_EQUIPMENT, DEMO_INSTALLATIONS, DEMO_READINGS } from "@/lib/demo-data";
import { t } from "@/lib/i18n";

// ============================================================================
// Constants
// ============================================================================

/** Seed of the demo dataset: the backend default, so the demo is reproducible. */
const DEMO_SEED = 42;
/** Wait before re-probing a backend that is waking up, ms. */
const WAKE_RETRY_MS = 8000;
/** Automatic re-probes while the backend is waking up, count. */
const MAX_WAKE_RETRIES = 6;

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
// Page
// ============================================================================

type DemoMessage = { tone: "info" | "warning" | "error"; text: string };

export default function DashboardPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const locale = chartLocale(lang);
  const [revision, setRevision] = useState(0);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoMessage, setDemoMessage] = useState<DemoMessage | null>(null);

  // --- Backend connection (Req 14.5): never blocks the page -----------------
  const [connection, setConnection] = useState<ConnectionState>({ status: "checking", latencyMs: null });
  const [probe, setProbe] = useState(0);
  const wakeRetries = useRef(0);

  useEffect(() => {
    let cancelled = false;
    HealthAPI.connection().then((result) => {
      if (!cancelled) setConnection({ status: result.status, latencyMs: result.latencyMs });
    });
    return () => {
      cancelled = true;
    };
  }, [probe]);

  useEffect(() => {
    if (connection.status !== "waking" || wakeRetries.current >= MAX_WAKE_RETRIES) return;
    const timer = setTimeout(() => {
      wakeRetries.current += 1;
      setProbe((value) => value + 1);
    }, WAKE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [connection]);

  const retryConnection = () => {
    wakeRetries.current = 0;
    setConnection({ status: "checking", latencyMs: null });
    setProbe((value) => value + 1);
  };

  // --- Stored data of the active scope --------------------------------------
  const view = useMemo(() => {
    void revision; // recompute after demo changes
    return isBrowser ? buildView() : null;
  }, [isBrowser, revision]);

  const provenanceLabels: ProvenanceLabels = {
    measured: t("dashboard.prov.measured", lang),
    calculated: t("dashboard.prov.calculated", lang),
    simulated: t("dashboard.prov.simulated", lang),
    projected: t("dashboard.prov.projected", lang),
  };

  // --- Demo -------------------------------------------------------------------
  const enterDemo = () => {
    SettingsStorage.setDemoMode(true);
    notifyDemoChange("mode");
    setRevision((value) => value + 1);
  };

  const exitDemo = () => {
    SettingsStorage.setDemoMode(false);
    notifyDemoChange("mode");
    setDemoMessage(null);
    setRevision((value) => value + 1);
  };

  const loadDemo = async () => {
    setDemoBusy(true);
    setDemoMessage(null);
    try {
      let response = await DemoAPI.dataset(DEMO_SEED, "full");
      let result = DemoStorage.saveDataset(response, DEMO_SEED);
      let compact = false;
      if (!result.ok) {
        // The full profile may exceed the browser quota: the compact one has every category.
        response = await DemoAPI.dataset(DEMO_SEED, "compact");
        result = DemoStorage.saveDataset(response, DEMO_SEED);
        compact = true;
      }
      if (!result.ok) {
        setDemoMessage({ tone: "error", text: t("dashboard.demo.failed", lang) });
        return;
      }
      SettingsStorage.setDemoMode(true);
      const loaded = t("dashboard.demo.loaded", lang, { seed: DEMO_SEED, readings: result.stored.readings });
      setDemoMessage({
        tone: "info",
        text: compact ? `${loaded} ${t("dashboard.demo.compact", lang)}` : loaded,
      });
    } catch (error) {
      // Backend unreachable: keep the V6 behaviour with the local example set, in the demo scope only.
      const reason =
        error instanceof APIError ? error.detail || error.message : error instanceof Error ? error.message : String(error);
      const local = DemoStorage.saveDataset({
        installations: DEMO_INSTALLATIONS,
        equipment: DEMO_EQUIPMENT,
        readings: DEMO_READINGS,
        ground_truth: {},
      });
      if (local.ok) {
        SettingsStorage.setDemoMode(true);
        setDemoMessage({ tone: "warning", text: t("dashboard.demo.fallback", lang, { reason }) });
      } else {
        setDemoMessage({ tone: "error", text: t("dashboard.demo.failed", lang) });
      }
    } finally {
      setDemoBusy(false);
      setRevision((value) => value + 1);
      notifyDemoChange("dataset"); // the Layout shows the banner; the tour progress was cleared with the old dataset
    }
  };

  // --- Sections, always in the order of DASHBOARD_SECTIONS (Req 2.1) ---------
  const hasAssets = view ? view.installations > 0 || view.equipment > 0 : false;
  const hasReadings = Boolean(view?.kpis);

  const renderSection = (id: DashboardSectionId): ReactNode => {
    switch (id) {
      case "hero":
        return (
          <>
            <HeroSection lang={lang} />
            {/* Bounded carousel section (task 5.2), outside the analytical sections. */}
            <ShowcaseSlot lang={lang} onNavigate={navigate} />
          </>
        );
      case "status":
        return (
          <StatusSection
            lang={lang}
            view={view}
            connection={connection}
            onRetryConnection={retryConnection}
            demoBusy={demoBusy}
            demoMessage={demoMessage}
            onEnterDemo={enterDemo}
            onExitDemo={exitDemo}
            onLoadDemo={loadDemo}
            onOpenTour={openGuidedTour}
          />
        );
      case "kpis":
        // Before hydration the stored data is unknown: a loading block, never placeholder values.
        if (!view) return <LoadingState label={t("status.loading", lang)} variant="card" />;
        return (
          <KpiSection
            lang={lang}
            locale={locale}
            view={view}
            demoBusy={demoBusy}
            onLoadDemo={loadDemo}
            onNavigate={navigate}
          />
        );
      case "consumption":
        if (!view || !hasReadings) return null;
        return <ConsumptionSection lang={lang} locale={locale} view={view} provenanceLabels={provenanceLabels} />;
      case "byEquipment":
        if (!view || !hasReadings) return null;
        return <BreakdownSection lang={lang} locale={locale} view={view} by="equipment" />;
      case "byInstallation":
        if (!view || !hasReadings) return null;
        return <BreakdownSection lang={lang} locale={locale} view={view} by="installation" />;
      case "aiFindings":
        if (!view || !hasAssets) return null;
        return <FindingsSection lang={lang} view={view} onNavigate={navigate} />;
      case "savingsProjected":
        if (!view || !hasAssets) return null;
        return <SavingsSection lang={lang} locale={locale} view={view} onNavigate={navigate} />;
      case "impact":
        if (!view || !hasAssets) return null;
        return <ImpactSection lang={lang} locale={locale} view={view} />;
      case "shortcuts":
        return <ShortcutsSection lang={lang} onNavigate={navigate} />;
    }
  };

  return (
    // Uniform spacing between sections; the carousel section adds its own margin.
    <div className="flex min-w-0 flex-col gap-8">
      {DASHBOARD_SECTIONS.map((id) => (
        <Fragment key={id}>{renderSection(id)}</Fragment>
      ))}
    </div>
  );
}
