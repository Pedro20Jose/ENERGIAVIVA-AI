/**
 * ENERGIAVIVA AI - Texts of the global footer and the "About the project"
 * page (V8, task 4.3 reopening).
 *
 * Own dictionary, following the pattern of `v8.ts`, `reports.ts` and
 * `optimizer.ts`: the Spanish dictionary is the reference, `AboutKey` is taken
 * from it and the English one must define every key. `{name}` placeholders are
 * filled from `params`, as in `t()` of lib/i18n.ts. Proper names and
 * technology names stay untranslated.
 */

import type { Language } from "../types";

/** Public repository and the only two documents linked from it. */
export const REPO_URL = "https://github.com/Pedro20Jose/ENERGIAVIVA-AI";
export const DOCS_URL = `${REPO_URL}/blob/main/docs/EHDE_METHOD.md`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

const es = {
  // Footer
  "footer.label": "Información del proyecto",
  "footer.designedBy": "Diseñado y desarrollado por Pedro José Silva Ocampos",
  "footer.independent": "Desarrollador independiente · Paraguay",
  "footer.copyright": "Copyright © 2026 ENERGIAVIVA AI",
  "footer.version": "Prototipo experimental v1.0",
  "footer.builtWith": "Desarrollado con Kiro",
  "footer.event": "Kiroween 2026 · Frankenstein",
  "footer.links": "Enlaces",
  "footer.github": "GitHub",
  "footer.docs": "Documentación científica",
  "footer.license": "Licencia",
  "footer.about": "Acerca del proyecto",
  "footer.privacy": "Privacidad y uso responsable",
  "common.newTab": "(se abre en una pestaña nueva)",

  // About page: header
  "about.title": "Acerca del proyecto",
  "about.subtitle": "ENERGIAVIVA AI v1.0 · Prototipo experimental · 2026",

  // Identity and authorship
  "about.identity.title": "Identidad y autoría",
  "about.identity.project": "Proyecto",
  "about.identity.version": "Versión",
  "about.identity.versionValue": "v1.0 — Prototipo experimental (2026)",
  "about.identity.author": "Desarrollador",
  "about.identity.role": "Desarrollador independiente y estudiante de Ingeniería Electromecánica, Paraguay.",
  "about.identity.notCompany": "ENERGIAVIVA AI no es una empresa constituida.",
  "about.identity.event": "Evento",
  "about.identity.eventValue": "Kiroween 2026 · categoría Frankenstein",
  "about.identity.license": "Licencia",
  "about.identity.licenseValue": "MIT, pendiente de aprobación definitiva del propietario.",
  "about.identity.repo": "Repositorio",

  // Mission
  "about.mission.title": "Misión",
  "about.mission.text":
    "Facilitar la comprensión, el diagnóstico y la optimización del consumo energético mediante la integración de ingeniería, inteligencia artificial y análisis científico.",

  // EHDE engine
  "about.engine.title": "Motor EHDE",
  "about.engine.description":
    "ENERGIAVIVA Hybrid Energy Discovery Engine y los módulos de escenarios que lo acompañan.",
  "about.engine.physics": "Modelos físicos: potencia medida frente a la nominal, factor de potencia y nivel de carga.",
  "about.engine.statistics": "Estadística clásica y robusta: Z-score, IQR y Z robusto basado en la MAD.",
  "about.engine.ml": "Machine learning: Isolation Forest sobre la serie de cada equipo.",
  "about.engine.context": "Contexto operativo: régimen y horario declarados, mantenimiento y actividad.",
  "about.engine.fusion": "Fusión de evidencias: cada método se normaliza y se combina por familias.",
  "about.engine.explain": "Diagnóstico explicable: cada hallazgo indica su clasificación, su evidencia y los métodos que lo señalan.",
  "about.engine.simulation": "Simulación: comparación del escenario base con medidas de mejora.",
  "about.engine.optimization": "Optimización: búsqueda de la combinación de medidas con mejor resultado.",

  // Experimental validation
  "about.validation.title": "Validación experimental",
  "about.validation.label": "Experimento sintético, semillas 130–159; EHDE corregido con regla revisada.",
  "about.validation.tests": "Pruebas automatizadas aprobadas",
  "about.validation.seeds": "Semillas de evaluación final",
  "about.validation.readings": "Lecturas sintéticas evaluadas",
  "about.validation.coverage": "Cobertura",
  "about.validation.precision": "Precisión",
  "about.validation.recall": "Sensibilidad (recall)",
  "about.validation.f1": "F1",
  "about.validation.fp": "Falsos positivos",
  "about.validation.fn": "Falsos negativos",
  "about.validation.vsOriginal": "Frente al EHDE original con la regla de evaluación original.",
  "about.validation.effects": "Separación de efectos (F1)",
  "about.validation.algorithmic": "Efecto algorítmico (correcciones del EHDE, regla original): F1 de 0,154 a 0,700.",
  "about.validation.methodological": "Efecto metodológico (solo la regla revisada, EHDE original): F1 de 0,154 a 0,158.",
  "about.validation.combined": "Efecto combinado (correcciones y regla revisada): F1 de 0,154 a 0,745.",
  "about.validation.warning": "Resultados de un experimento con datos sintéticos",
  "about.validation.warningText":
    "Los datos los genera el propio proyecto; no hay validación con datos industriales reales y no se afirma superioridad universal.",
  "about.validation.docs": "Leer la documentación científica",

  // Technologies
  "about.tech.title": "Tecnologías",
  "about.tech.backend": "Backend",
  "about.tech.frontend": "Frontend",

  // Development and acknowledgements
  "about.dev.title": "Desarrollo y agradecimientos",
  "about.dev.kiro":
    "Desarrollado con la asistencia de Kiro, una herramienta de desarrollo asistido por IA, para la competición Kiroween 2026 (categoría Frankenstein).",
  "about.dev.noSponsor":
    "El proyecto no tiene patrocinio, asociación ni aprobación oficial de Kiro ni de ningún tercero.",

  // Privacy and responsible use
  "about.privacy.title": "Privacidad y uso responsable",
  "about.privacy.storage.title": "Datos en tu navegador",
  "about.privacy.storage.text":
    "Instalaciones, equipos, lecturas, hallazgos, simulaciones, resultados del EHDE, recomendaciones, el conjunto de demostración y los ajustes (idioma, modo demo, moneda, tarifa, factor de emisión y estado del menú) se guardan en el localStorage de este navegador. No salen de él salvo en las peticiones de análisis descritas abajo. Borrar los datos del sitio en el navegador los elimina.",
  "about.privacy.backend.title": "Datos enviados al backend",
  "about.privacy.backend.text":
    "Cada análisis envía al backend solo los datos que necesita: valores o lecturas para los cálculos de energía, costo, CO₂, factor de potencia, factor de carga y pérdidas por efecto Joule; series de lecturas para la detección de anomalías y el EHDE; escenarios para la simulación y la optimización; hallazgos y simulaciones para las recomendaciones. La demostración solo envía la semilla y el perfil, y la comprobación de conexión no envía datos.",
  "about.privacy.server.title": "Sin almacenamiento en el servidor",
  "about.privacy.server.text":
    "El backend calcula y devuelve el resultado de cada petición. Su código no usa base de datos ni escribe los datos recibidos en disco.",
  "about.privacy.hosting.text":
    "Si el backend está desplegado en un servicio de alojamiento externo (por ejemplo, Render), los datos de cada petición viajan a ese servidor para procesarse.",
  "about.privacy.tracking.title": "Sin seguimiento",
  "about.privacy.tracking.text": "La aplicación no incluye analítica, scripts de seguimiento ni cookies de terceros.",
  "about.privacy.notice": "Uso responsable",
  "about.privacy.noticeText":
    "Prototipo experimental de asistencia técnica; los resultados no sustituyen una auditoría energética profesional; las intervenciones eléctricas requieren personal cualificado.",

  // Settings link
  "about.settings.text": "Autoría, metodología, validación y privacidad de ENERGIAVIVA AI.",
  "about.settings.open": "Abrir «Acerca del proyecto»",
};

/** Every key of the About dictionary, taken from the Spanish reference. */
export type AboutKey = keyof typeof es;

const en: Record<AboutKey, string> = {
  "footer.label": "Project information",
  "footer.designedBy": "Designed & Developed by Pedro José Silva Ocampos",
  "footer.independent": "Independent Developer · Paraguay",
  "footer.copyright": "Copyright © 2026 ENERGIAVIVA AI",
  "footer.version": "Experimental Prototype v1.0",
  "footer.builtWith": "Built with Kiro",
  "footer.event": "Kiroween 2026 · Frankenstein",
  "footer.links": "Links",
  "footer.github": "GitHub",
  "footer.docs": "Scientific documentation",
  "footer.license": "License",
  "footer.about": "About the project",
  "footer.privacy": "Privacy and responsible use",
  "common.newTab": "(opens in a new tab)",

  "about.title": "About the project",
  "about.subtitle": "ENERGIAVIVA AI v1.0 · Experimental prototype · 2026",

  "about.identity.title": "Identity and authorship",
  "about.identity.project": "Project",
  "about.identity.version": "Version",
  "about.identity.versionValue": "v1.0 — Experimental prototype (2026)",
  "about.identity.author": "Developer",
  "about.identity.role": "Independent developer and Electromechanical Engineering student, Paraguay.",
  "about.identity.notCompany": "ENERGIAVIVA AI is not an incorporated company.",
  "about.identity.event": "Event",
  "about.identity.eventValue": "Kiroween 2026 · Frankenstein category",
  "about.identity.license": "License",
  "about.identity.licenseValue": "MIT, pending final approval by the owner.",
  "about.identity.repo": "Repository",

  "about.mission.title": "Mission",
  "about.mission.text":
    "To make energy consumption easier to understand, diagnose and optimise by integrating engineering, artificial intelligence and scientific analysis.",

  "about.engine.title": "EHDE engine",
  "about.engine.description":
    "ENERGIAVIVA Hybrid Energy Discovery Engine and the scenario modules that go with it.",
  "about.engine.physics": "Physical models: measured versus nominal power, power factor and load level.",
  "about.engine.statistics": "Classical and robust statistics: Z-score, IQR and MAD-based robust Z.",
  "about.engine.ml": "Machine learning: Isolation Forest on each piece of equipment's series.",
  "about.engine.context": "Operating context: declared regime and schedule, maintenance and activity.",
  "about.engine.fusion": "Evidence fusion: each method is normalised and combined by family.",
  "about.engine.explain": "Explainable diagnosis: each finding states its classification, its evidence and the methods that flag it.",
  "about.engine.simulation": "Simulation: comparison of the base scenario with improvement measures.",
  "about.engine.optimization": "Optimisation: search for the combination of measures with the best result.",

  "about.validation.title": "Experimental validation",
  "about.validation.label": "Synthetic experiment, seeds 130–159; corrected EHDE with revised rule.",
  "about.validation.tests": "Automated tests passed",
  "about.validation.seeds": "Final evaluation seeds",
  "about.validation.readings": "Synthetic readings evaluated",
  "about.validation.coverage": "Coverage",
  "about.validation.precision": "Precision",
  "about.validation.recall": "Sensitivity (recall)",
  "about.validation.f1": "F1",
  "about.validation.fp": "False positives",
  "about.validation.fn": "False negatives",
  "about.validation.vsOriginal": "Compared with the original EHDE under the original evaluation rule.",
  "about.validation.effects": "Separated effects (F1)",
  "about.validation.algorithmic": "Algorithmic effect (EHDE corrections, original rule): F1 from 0.154 to 0.700.",
  "about.validation.methodological": "Methodological effect (revised rule only, original EHDE): F1 from 0.154 to 0.158.",
  "about.validation.combined": "Combined effect (corrections and revised rule): F1 from 0.154 to 0.745.",
  "about.validation.warning": "Results of an experiment with synthetic data",
  "about.validation.warningText":
    "The data are generated by the project itself; there is no validation with real industrial data and no universal superiority is claimed.",
  "about.validation.docs": "Read the scientific documentation",

  "about.tech.title": "Technologies",
  "about.tech.backend": "Backend",
  "about.tech.frontend": "Frontend",

  "about.dev.title": "Development and acknowledgements",
  "about.dev.kiro":
    "Developed with the assistance of Kiro, an AI-assisted development tool, for the Kiroween 2026 competition (Frankenstein category).",
  "about.dev.noSponsor":
    "The project has no sponsorship, partnership or official endorsement from Kiro or any third party.",

  "about.privacy.title": "Privacy and responsible use",
  "about.privacy.storage.title": "Data in your browser",
  "about.privacy.storage.text":
    "Installations, equipment, readings, findings, simulations, EHDE results, recommendations, the demo dataset and the settings (language, demo mode, currency, tariff, emission factor and menu state) are kept in this browser's localStorage. They do not leave it except in the analysis requests described below. Clearing the site data in the browser deletes them.",
  "about.privacy.backend.title": "Data sent to the backend",
  "about.privacy.backend.text":
    "Each analysis sends the backend only the data it needs: values or readings for the energy, cost, CO₂, power factor, load factor and Joule loss calculations; reading series for anomaly detection and the EHDE; scenarios for simulation and optimisation; findings and simulations for recommendations. The demo only sends the seed and the profile, and the connection check sends no data.",
  "about.privacy.server.title": "No storage on the server",
  "about.privacy.server.text":
    "The backend computes and returns the result of each request. Its code uses no database and does not write the data it receives to disk.",
  "about.privacy.hosting.text":
    "If the backend is deployed on an external hosting service (for example, Render), the data of each request travel to that server to be processed.",
  "about.privacy.tracking.title": "No tracking",
  "about.privacy.tracking.text": "The application includes no analytics, tracking scripts or third-party cookies.",
  "about.privacy.notice": "Responsible use",
  "about.privacy.noticeText":
    "Experimental technical-assistance prototype; the results do not replace a professional energy audit; electrical work requires qualified personnel.",

  "about.settings.text": "Authorship, methodology, validation and privacy of ENERGIAVIVA AI.",
  "about.settings.open": "Open \"About the project\"",
};

const dictionaries: Record<Language, Record<AboutKey, string>> = { es, en };

/** Values for the `{name}` placeholders. */
export type AboutParams = Record<string, string | number>;

/**
 * Text of `key` in `lang` with its `{name}` placeholders filled. An unknown
 * language falls back to Spanish.
 */
export function tAbout(key: AboutKey, lang: Language, params?: AboutParams): string {
  const text = (dictionaries[lang] ?? dictionaries.es)[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (placeholder: string, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder,
  );
}
