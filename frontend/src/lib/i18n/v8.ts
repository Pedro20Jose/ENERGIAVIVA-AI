/**
 * ENERGIAVIVA AI - Texts added by V8 (task 2.1: Dashboard sections; task 5.2
 * adds the carousel title and closes the i18n).
 *
 * Own dictionary, following the pattern of `optimizer.ts`, `recommendations.ts`
 * and `reports.ts`: the Spanish dictionary is the reference, `V8Key` is taken
 * from it and the English one must define every key. `{name}` placeholders are
 * filled from `params`, as in `t()` of lib/i18n.ts.
 */

import type { Language } from "../types";

const es = {
  // Dashboard: hero (section 1)
  "dashboard.hero.brand": "ENERGIAVIVA AI",
  "dashboard.hero.tagline":
    "Análisis energético de instalaciones eléctricas: datos medidos, cálculos explicables y escenarios proyectados.",

  // Dashboard: section headings (sections 2-10)
  "dashboard.section.status": "Estado y contexto activo",
  "dashboard.section.statusText": "Conexión con el backend y ámbito de datos en uso.",
  "dashboard.section.kpis": "Indicadores principales",
  "dashboard.section.consumption": "Evolución temporal",
  "dashboard.section.byEquipment": "Distribución por equipo",
  "dashboard.section.byEquipmentText": "Energía calculada de las lecturas de cada equipo (kWh).",
  "dashboard.section.byInstallation": "Distribución por instalación",
  "dashboard.section.byInstallationText": "Energía calculada de las lecturas de cada instalación (kWh).",
  "dashboard.section.findings": "Hallazgos del Centro IA",
  "dashboard.section.savings": "Ahorro potencial",
  "dashboard.section.savingsText": "Mejores escenarios de las simulaciones guardadas.",
  "dashboard.section.impact": "Impacto económico y ambiental",
  "dashboard.section.impactText": "Costo y emisiones calculados a partir de las lecturas, y el último escenario guardado.",
  "dashboard.section.shortcuts": "Accesos directos",
  "dashboard.section.shortcutsText": "Abre las funciones principales de ENERGIAVIVA AI.",

  // Dashboard: compact empty states
  "dashboard.impact.empty": "Sin lecturas: todavía no hay costo ni emisiones calculados.",
  "dashboard.scope.label": "Ámbito activo",

  // Dashboard: carousel (task 5.2)
  "dashboard.showcase.title": "Inteligencia energética sin límites",
  "dashboard.showcase.description": "Seis ámbitos donde ENERGIAVIVA AI mide, explica y propone ahorro.",

  // Step pill of Centro IA, Simulación, Optimizador and Recomendaciones (task 4.2)
  "common.step": "Paso {n}",

  // Centro IA: single notice when the backend cannot be reached (task 7 adjustment)
  "discovery.offline.title": "Backend no disponible",
  "discovery.offline.method": "Sin resultado: backend no disponible",
  "discovery.offline.retry": "Reintentar",
  "discovery.offline.retryHint": "Vuelve a lanzar: {action}",

  // Reports (task 4.3)
  "reports.contents": "Índice",
  "reports.preview": "Vista previa del documento",
  "reports.pages": "Cada sección empieza en una página nueva al imprimir.",
  "reports.document": "Documento técnico",

  // Guided tour fold / unfold controls (task 4.3)
  "demo.tour.collapse": "Plegar el tour (Escape)",
  "demo.tour.expand": "Desplegar el tour guiado",

  // Demo banner tag (task 4.3)
  "demo.tag": "DEMO",
};

/** Every key of the V8 dictionary, taken from the Spanish reference. */
export type V8Key = keyof typeof es;

const en: Record<V8Key, string> = {
  "dashboard.hero.brand": "ENERGIAVIVA AI",
  "dashboard.hero.tagline":
    "Energy analysis of electrical installations: measured data, explainable calculations and projected scenarios.",

  "dashboard.section.status": "Status and active context",
  "dashboard.section.statusText": "Backend connection and data scope in use.",
  "dashboard.section.kpis": "Key indicators",
  "dashboard.section.consumption": "Trend over time",
  "dashboard.section.byEquipment": "Breakdown by equipment",
  "dashboard.section.byEquipmentText": "Calculated energy of the readings of each piece of equipment (kWh).",
  "dashboard.section.byInstallation": "Breakdown by installation",
  "dashboard.section.byInstallationText": "Calculated energy of the readings of each installation (kWh).",
  "dashboard.section.findings": "AI Center findings",
  "dashboard.section.savings": "Potential savings",
  "dashboard.section.savingsText": "Best scenarios of the saved simulations.",
  "dashboard.section.impact": "Economic and environmental impact",
  "dashboard.section.impactText": "Cost and emissions calculated from the readings, and the latest saved scenario.",
  "dashboard.section.shortcuts": "Shortcuts",
  "dashboard.section.shortcutsText": "Open the main features of ENERGIAVIVA AI.",

  "dashboard.impact.empty": "No readings: no cost or emissions have been calculated yet.",
  "dashboard.scope.label": "Active scope",

  "dashboard.showcase.title": "Energy intelligence without limits",
  "dashboard.showcase.description": "Six fields where ENERGIAVIVA AI measures, explains and proposes savings.",

  "common.step": "Step {n}",

  "discovery.offline.title": "Backend not available",
  "discovery.offline.method": "No result: backend not available",
  "discovery.offline.retry": "Retry",
  "discovery.offline.retryHint": "Runs again: {action}",

  "reports.contents": "Contents",
  "reports.preview": "Document preview",
  "reports.pages": "Each section starts on a new page when printed.",
  "reports.document": "Technical document",

  "demo.tour.collapse": "Collapse the tour (Escape)",
  "demo.tour.expand": "Expand the guided tour",

  "demo.tag": "DEMO",
};

const dictionaries: Record<Language, Record<V8Key, string>> = { es, en };

/** Values for the `{name}` placeholders. */
export type V8Params = Record<string, string | number>;

/**
 * Text of `key` in `lang` with its `{name}` placeholders filled. An unknown
 * language falls back to Spanish.
 */
export function tV8(key: V8Key, lang: Language, params?: V8Params): string {
  const text = (dictionaries[lang] ?? dictionaries.es)[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (placeholder: string, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder,
  );
}
