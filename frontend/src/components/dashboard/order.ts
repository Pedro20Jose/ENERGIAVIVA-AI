/**
 * ENERGIAVIVA AI - Order of the Dashboard sections (V8, task 2.1; Req 2.1).
 *
 * `DashboardPage` renders the sections by walking this list, so the visible
 * order is always this one, with or without data (Property 1). The carousel
 * of task 5.2 lives in its own `<section>` between "hero" and "status",
 * outside the analytical sections.
 */

export const DASHBOARD_SECTIONS = [
  "hero",
  "status",
  "kpis",
  "consumption",
  "byEquipment",
  "byInstallation",
  "aiFindings",
  "savingsProjected",
  "impact",
  "shortcuts",
] as const;

export type DashboardSectionId = (typeof DASHBOARD_SECTIONS)[number];
