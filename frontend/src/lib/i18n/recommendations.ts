/**
 * ENERGIAVIVA AI - Texts of the Recommendations page (task 9.4, Req 13).
 *
 * Own dictionary so `lib/i18n.ts` stays untouched. The Spanish dictionary is
 * the reference: `RecommendationKey` is taken from it and the English one must
 * define every key. `{name}` placeholders are filled from `params`, as in
 * `t()` of lib/i18n.ts.
 */

import type { Language } from "../types";

const es = {
  "page.title": "Recomendaciones",
  "page.subtitle":
    "Propuestas priorizadas a partir de los hallazgos del Centro IA y de las simulaciones guardadas. Son orientaciones para revisar, no órdenes de trabajo.",
  "page.noAutomation": "Ninguna recomendación se aplica automáticamente sobre la instalación.",
  "scope.real": "Datos reales",
  "scope.demo": "Datos de demostración",

  "sources.title": "Fuentes disponibles",
  "sources.findings": "Hallazgos del último análisis EHDE: {count} en {equipment} equipos",
  "sources.simulations": "Simulaciones guardadas: {count}",
  "sources.truncated": "Se envían como máximo {max} hallazgos y {max} simulaciones; el resto se omite.",
  "sources.findingsHint": "Los hallazgos son patrones que requieren revisión técnica, no fallos confirmados.",

  "empty.title": "Todavía no hay fuentes para recomendar",
  "empty.body":
    "Las recomendaciones se derivan solo de hallazgos del EHDE o de simulaciones guardadas. Ejecuta un análisis en el Centro IA o guarda una simulación y vuelve aquí.",
  "empty.goDiscovery": "Ir al Centro IA",
  "empty.goSimulation": "Ir a Simulación",

  "generate.button": "Generar recomendaciones",
  "generate.again": "Volver a generar",
  "generate.running": "Generando…",
  "generate.hint": "Se envían los hallazgos y las simulaciones de este ámbito al motor de recomendaciones del backend.",

  "saved.generatedAt": "Último resultado · generado el {date}",
  "saved.ok": "Resultado guardado en este ámbito para los Informes y el Dashboard.",
  "saved.failed": "El resultado se muestra, pero el navegador no pudo guardarlo (almacenamiento lleno o bloqueado).",
  "saved.outdated": "Las fuentes cambiaron desde la última generación. Vuelve a generar para actualizar la lista.",

  "error.unreachable": "No se pudo conectar con el backend en {url}.",
  "error.timeout": "El backend no respondió a tiempo; puede estar arrancando.",
  "error.notFound": "El backend no tiene el endpoint de recomendaciones (HTTP 404). Actualízalo y vuelve a intentarlo.",
  "error.rejected": "El backend rechazó los datos (HTTP {status}).",
  "error.server": "Error del backend (HTTP {status}).",
  "error.invalidResponse": "La respuesta del backend no tiene el formato esperado; no se muestra nada.",
  "error.unexpected": "Error inesperado al generar las recomendaciones.",
  "error.detail": "Detalle: {detail}",

  "result.title": "Recomendaciones priorizadas",
  "result.count": "{count} recomendaciones",
  "result.none": "El motor no devolvió recomendaciones para estas fuentes.",
  "result.filteredNone": "Ninguna recomendación coincide con los filtros.",
  "result.priorityRule": "Regla de prioridad",
  "result.notice": "Aviso",
  "result.assumptions": "Supuestos del motor",

  "filter.domain": "Dominio",
  "filter.priority": "Prioridad",
  "filter.all": "Todos",

  "priority.high": "Prioridad alta",
  "priority.medium": "Prioridad media",
  "priority.low": "Prioridad baja",
  "priority.score": "Puntuación {score}",

  "domain.home": "Hogar",
  "domain.shop": "Comercio",
  "domain.motor": "Motores",
  "domain.pump": "Bombas",
  "domain.compressor": "Compresores",
  "domain.refrigeration": "Refrigeración",
  "domain.hvac": "Climatización (HVAC)",
  "domain.industrial": "Industrial general",

  "kind.corrective": "Correctiva",
  "kind.improvement": "Mejora",
  "kind.data_collection": "Recogida de datos",

  "level.low": "Baja",
  "level.medium": "Media",
  "level.high": "Alta",

  "impact.energy": "Impacto energético",
  "impact.economic": "Impacto económico",
  "impact.environmental": "Impacto ambiental",
  "impact.none": "Sin impacto",
  "impact.low": "Bajo",
  "impact.medium": "Medio",
  "impact.high": "Alto",
  "impact.not_quantified": "No cuantificado",
  "impact.projected": "PROYECTADO",
  "impact.fromSimulation": "Cifras de la simulación «{name}»",
  "impact.noFigures": "Sin simulación asociada: impacto no cuantificado.",

  "detail.investment": "Inversión",
  "detail.investmentDeclared": "{value} declarados en la simulación",
  "detail.payback": "Retorno simple",
  "detail.paybackValue": "{value} años",
  "detail.paybackNa": "No calculable",
  "detail.complexity": "Complejidad",
  "detail.evidence": "Evidencia",
  "detail.evidenceNone": "Sin hallazgos",
  "detail.kind": "Tipo",
  "detail.measures": "Medidas simuladas",

  "evidence.insufficient": "Insuficiente",
  "evidence.low": "Baja",
  "evidence.medium": "Media",
  "evidence.high": "Alta",

  "section.description": "Descripción",
  "section.rationale": "Por qué se propone",
  "section.confirming": "Qué información la confirmaría",
  "section.sources": "Fuentes",

  "source.finding": "Hallazgo · {equipment} · {classification}",
  "source.simulation": "Simulación · {name}",
  "source.unknown": "Fuente {id}",

  "qualified.title": "Debe realizarla personal cualificado",
  "qualified.body":
    "Implica intervenir sobre una instalación eléctrica. Encárgala a personal técnico cualificado y con las medidas de seguridad aplicables.",
} as const;

/** Every key of the Recommendations dictionary, taken from the Spanish reference. */
export type RecommendationKey = keyof typeof es;

const en: Record<RecommendationKey, string> = {
  "page.title": "Recommendations",
  "page.subtitle":
    "Prioritised proposals built from the AI Center findings and the saved simulations. They are guidance to review, not work orders.",
  "page.noAutomation": "No recommendation is applied automatically to the installation.",
  "scope.real": "Real data",
  "scope.demo": "Demo data",

  "sources.title": "Available sources",
  "sources.findings": "Findings of the last EHDE analysis: {count} across {equipment} equipment",
  "sources.simulations": "Saved simulations: {count}",
  "sources.truncated": "At most {max} findings and {max} simulations are sent; the rest are left out.",
  "sources.findingsHint": "Findings are patterns that require technical review, not confirmed faults.",

  "empty.title": "No sources to recommend from yet",
  "empty.body":
    "Recommendations are derived only from EHDE findings or saved simulations. Run an analysis in the AI Center or save a simulation and come back.",
  "empty.goDiscovery": "Go to the AI Center",
  "empty.goSimulation": "Go to Simulation",

  "generate.button": "Generate recommendations",
  "generate.again": "Generate again",
  "generate.running": "Generating…",
  "generate.hint": "The findings and simulations of this scope are sent to the backend recommendation engine.",

  "saved.generatedAt": "Last result · generated on {date}",
  "saved.ok": "Result saved in this scope for the Reports and the Dashboard.",
  "saved.failed": "The result is shown, but the browser could not store it (storage full or blocked).",
  "saved.outdated": "The sources changed since the last generation. Generate again to refresh the list.",

  "error.unreachable": "Could not connect to the backend at {url}.",
  "error.timeout": "The backend did not answer in time; it may be starting up.",
  "error.notFound": "The backend has no recommendations endpoint (HTTP 404). Update it and try again.",
  "error.rejected": "The backend rejected the data (HTTP {status}).",
  "error.server": "Backend error (HTTP {status}).",
  "error.invalidResponse": "The backend response does not have the expected format; nothing is shown.",
  "error.unexpected": "Unexpected error while generating the recommendations.",
  "error.detail": "Detail: {detail}",

  "result.title": "Prioritised recommendations",
  "result.count": "{count} recommendations",
  "result.none": "The engine returned no recommendations for these sources.",
  "result.filteredNone": "No recommendation matches the filters.",
  "result.priorityRule": "Priority rule",
  "result.notice": "Notice",
  "result.assumptions": "Engine assumptions",

  "filter.domain": "Domain",
  "filter.priority": "Priority",
  "filter.all": "All",

  "priority.high": "High priority",
  "priority.medium": "Medium priority",
  "priority.low": "Low priority",
  "priority.score": "Score {score}",

  "domain.home": "Home",
  "domain.shop": "Shop",
  "domain.motor": "Motors",
  "domain.pump": "Pumps",
  "domain.compressor": "Compressors",
  "domain.refrigeration": "Refrigeration",
  "domain.hvac": "Climate control (HVAC)",
  "domain.industrial": "General industrial",

  "kind.corrective": "Corrective",
  "kind.improvement": "Improvement",
  "kind.data_collection": "Data collection",

  "level.low": "Low",
  "level.medium": "Medium",
  "level.high": "High",

  "impact.energy": "Energy impact",
  "impact.economic": "Economic impact",
  "impact.environmental": "Environmental impact",
  "impact.none": "No impact",
  "impact.low": "Low",
  "impact.medium": "Medium",
  "impact.high": "High",
  "impact.not_quantified": "Not quantified",
  "impact.projected": "PROJECTED",
  "impact.fromSimulation": "Figures from the simulation “{name}”",
  "impact.noFigures": "No associated simulation: impact not quantified.",

  "detail.investment": "Investment",
  "detail.investmentDeclared": "{value} declared in the simulation",
  "detail.payback": "Simple payback",
  "detail.paybackValue": "{value} years",
  "detail.paybackNa": "Not computable",
  "detail.complexity": "Complexity",
  "detail.evidence": "Evidence",
  "detail.evidenceNone": "No findings",
  "detail.kind": "Kind",
  "detail.measures": "Simulated measures",

  "evidence.insufficient": "Insufficient",
  "evidence.low": "Low",
  "evidence.medium": "Medium",
  "evidence.high": "High",

  "section.description": "Description",
  "section.rationale": "Why it is proposed",
  "section.confirming": "What information would confirm it",
  "section.sources": "Sources",

  "source.finding": "Finding · {equipment} · {classification}",
  "source.simulation": "Simulation · {name}",
  "source.unknown": "Source {id}",

  "qualified.title": "Must be carried out by qualified staff",
  "qualified.body":
    "It involves work on an electrical installation. Assign it to qualified technical staff with the applicable safety measures.",
};

const dictionaries: Record<Language, Record<RecommendationKey, string>> = { es, en };

/** Values for the `{name}` placeholders. */
export type RecommendationParams = Record<string, string | number>;

/**
 * Text of `key` in `lang` with its `{name}` placeholders filled. An unknown
 * language falls back to Spanish.
 */
export function tRec(key: RecommendationKey, lang: Language, params?: RecommendationParams): string {
  const text = (dictionaries[lang] ?? dictionaries.es)[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (placeholder: string, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder,
  );
}
