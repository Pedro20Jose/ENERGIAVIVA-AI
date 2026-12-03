/**
 * ENERGIAVIVA AI - Dashboard building blocks (V8, task 2.1).
 *
 * Usage: `import { DASHBOARD_SECTIONS, HeroSection, buildView } from "@/components/dashboard";`
 */

export { DASHBOARD_SECTIONS } from "./order";
export type { DashboardSectionId } from "./order";

export { buildView, decimalsFor, formatDate } from "./model";
export type { DashboardView, ReadingKpis, SavingsSummary } from "./model";

export { Badge, ConnectionIndicator, KpiCard, SectionCard } from "./parts";
export type { BadgeKind, ConnectionState, KpiCardProps } from "./parts";

export {
  BreakdownSection,
  ConsumptionSection,
  FindingsSection,
  HeroSection,
  ImpactSection,
  KpiSection,
  SavingsSection,
  ShortcutsSection,
  ShowcaseSlot,
  StatusSection,
} from "./sections";
export type { ChartSectionProps, KpiSectionProps, StatusSectionProps } from "./sections";
