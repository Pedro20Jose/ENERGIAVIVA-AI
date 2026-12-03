/**
 * ENERGIAVIVA AI - Texts of the Optimizer page (task 8.4, Req 12.4-12.7).
 *
 * Own dictionary, separate from `lib/i18n.ts` so that both can be edited in
 * parallel. `es` is the reference: `en` must have exactly the same keys
 * (`Record<OptimizerKey, string>`, checked by the compiler). Texts may carry
 * `{name}` placeholders, filled by `tOpt` from `params`.
 *
 * The page also reuses the shared simulator texts of `lib/i18n.ts`
 * (measure names, field labels, validation and backend error messages).
 */

import type { Language } from "@/lib/types";

/** Values for the `{name}` placeholders of a text. */
export type OptimizerParams = Record<string, string | number>;

const es = {
  "title": "Optimizador de medidas",
  "subtitle":
    "Evalúa todas las combinaciones de tus medidas candidatas con el simulador y propone la mejor dentro de tus límites.",
  "demo.notice": "Estás optimizando sobre los datos sintéticos de la demo; los resultados guardados van a la demo.",

  "base.title": "Escenario base",
  "base.subtitle": "Mismo punto de partida que el simulador: equipo del ámbito activo, horas, período, tarifa y factor.",

  "candidates.title": "Medidas candidatas",
  "candidates.subtitle": "De 1 a {max} medidas, cada una con su inversión. El optimizador prueba todas sus combinaciones.",
  "candidates.add": "Añadir candidata",
  "candidates.remove": "Quitar",
  "candidates.type": "Tipo de medida",
  "candidates.label": "Candidata {n}",
  "candidates.count": "{n} de {max} candidatas",
  "candidates.combinations": "Con {n} candidatas se evalúan 2^{n} − 1 = {total} combinaciones.",
  "candidates.empty": "Añade al menos una medida candidata.",
  "candidates.full": "Ya hay {max} candidatas, el máximo admitido.",
  "candidates.sameType":
    "Dos candidatas del mismo tipo son alternativas excluyentes: nunca se aplican juntas en una combinación.",
  "candidates.investment": "Inversión ({currency})",
  "candidates.investmentHint": "Obligatoria: se usa para el presupuesto y el retorno simple.",

  "objective.title": "Objetivo",
  "objective.subtitle": "Magnitud proyectada del período que se quiere minimizar.",
  "objective.energy": "Energía (kWh)",
  "objective.cost": "Costo ({currency})",
  "objective.emissions": "Emisiones (kg CO₂)",

  "constraints.title": "Restricciones",
  "constraints.subtitle": "El presupuesto es obligatorio; deja vacías las demás para no aplicarlas.",
  "constraints.budget": "Presupuesto máximo ({currency})",
  "constraints.budgetHint": "Suma máxima de inversiones de una combinación.",
  "constraints.minDailyHours": "Horas diarias mínimas (h/día)",
  "constraints.minDailyHoursHint": "Opcional. Horas de operación que deben quedar tras las medidas.",
  "constraints.minPower": "Potencia mínima (W)",
  "constraints.minPowerHint": "Opcional. Potencia operativa que debe quedar tras las medidas, en W.",
  "constraints.maxMeasures": "Máximo de medidas por combinación",
  "constraints.maxMeasuresHint": "Opcional. Entero de 1 a {max}.",
  "constraints.maxPayback": "Retorno simple máximo (años)",
  "constraints.maxPaybackHint": "Opcional. De 0 a {max} años; exige ahorro económico positivo.",

  "validation.noCandidates": "Añade al menos una medida candidata.",

  "run.submit": "Optimizar",
  "run.running": "Evaluando combinaciones…",

  "badge.simulated": "SIMULADO",
  "badge.projected": "PROYECTADO",

  "result.title": "Resultado de la optimización",
  "result.subtitle": "Todas las cifras son proyecciones del simulador, no mediciones.",
  "result.status.ok": "Hay combinaciones factibles",
  "result.status.no_feasible_solution": "Sin solución factible",
  "result.evaluated": "Evaluadas",
  "result.feasible": "Factibles",
  "result.infeasible": "Inviables",
  "result.scope": "Mejor dentro de las {n} combinaciones evaluadas, no un óptimo global.",
  "result.backendMessage": "Mensaje del backend (en español): {message}",
  "result.baseline": "Base del período: {energy} · {cost} · {co2}",
  "result.objectiveLabel": "Objetivo: {objective}",

  "scenario.conservative": "Conservador",
  "scenario.balanced": "Equilibrado",
  "scenario.max_savings": "Mayor ahorro",
  "scenario.conservative.desc": "Menor inversión que logra ahorro en el objetivo.",
  "scenario.balanced.desc": "Mayor ahorro del objetivo por unidad invertida.",
  "scenario.max_savings.desc": "Mayor ahorro del objetivo dentro de las restricciones.",
  "scenario.criterion": "Criterio: {criterion}",
  "scenario.noSolution": "Sin solución: ninguna combinación factible tiene ahorro positivo en el objetivo.",
  "scenario.measures": "Medidas",
  "scenario.objectiveSavings": "Ahorro del objetivo",
  "scenario.energySavings": "Energía ahorrada",
  "scenario.costSavings": "Ahorro económico",
  "scenario.co2Savings": "Emisiones evitadas",
  "scenario.investment": "Inversión",
  "scenario.payback": "Retorno simple",
  "scenario.paybackNa": "No aplica (sin ahorro económico)",
  "scenario.paybackValue": "{value} años",
  "scenario.position": "Puesto {n} del ranking",
  "scenario.notComputable": "Sin datos suficientes en: {measures} (aportan 0).",
  "scenario.save": "Enviar a Simulación",
  "scenario.saving": "Guardando…",
  "scenario.saved": "Guardado en Simulación",

  "infeasible.title": "Ninguna combinación cumple las restricciones",
  "infeasible.subtitle": "Estado no_feasible_solution: las {n} combinaciones evaluadas fallan al menos una restricción.",
  "infeasible.reasons": "Motivos (combinaciones afectadas)",
  "infeasible.suggestions": "Qué puedes probar",
  "infeasible.suggest.budget": "Subir el presupuesto (la candidata más barata cuesta {min}).",
  "infeasible.suggest.constraints": "Quitar o relajar las restricciones opcionales (horas, potencia, número de medidas, retorno).",
  "infeasible.suggest.values": "Revisar los valores de las candidatas que el simulador rechaza.",
  "infeasible.suggest.payback": "Añadir medidas con ahorro económico, o quitar el retorno máximo.",
  "infeasible.details": "Ver combinaciones inviables ({count})",
  "infeasible.detailsNote": "Explicaciones del backend, en español. Se muestran las {n} primeras.",

  "reason.simulator_rejected": "El simulador rechaza la combinación",
  "reason.non_finite_result": "Resultado no finito",
  "reason.over_budget": "Supera el presupuesto",
  "reason.too_many_measures": "Supera el máximo de medidas",
  "reason.below_min_daily_hours": "Queda por debajo de las horas diarias mínimas",
  "reason.below_min_power": "Queda por debajo de la potencia mínima",
  "reason.payback_undefined": "Retorno no definido (sin ahorro económico)",
  "reason.payback_too_long": "Retorno simple mayor que el máximo",

  "ranking.title": "Ranking de combinaciones factibles",
  "ranking.criterion": "Criterio de ranking: {criterion}",
  "ranking.tieBreakers": "Desempates, en orden: {list}",
  "ranking.sortBy": "Ordenar la vista por",
  "ranking.sortNote": "Reordenar la vista no cambia el puesto: la columna # es la posición del ranking.",
  "ranking.empty": "No hay combinaciones factibles que ordenar.",
  "ranking.showing": "Mostrando {shown} de {total}",
  "ranking.showAll": "Ver todas",
  "ranking.showLess": "Ver menos",
  "ranking.col.position": "#",
  "ranking.col.measures": "Medidas",
  "ranking.col.objective": "Valor del objetivo",
  "ranking.col.savings": "Ahorro del objetivo",
  "ranking.col.investment": "Inversión",
  "ranking.col.payback": "Retorno (años)",
  "ranking.col.perUnit": "Ahorro por unidad invertida",
  "ranking.asc": "ascendente",
  "ranking.desc": "descendente",

  "chart.title": "Ahorro del objetivo frente a inversión",
  "chart.subtitle": "Combinaciones factibles en orden de ranking.",
  "chart.savings": "Ahorro del objetivo ({unit})",
  "chart.investment": "Inversión ({currency})",
  "chart.empty": "Sin combinaciones factibles que graficar.",
  "chart.aria": "Barras del ahorro del objetivo y de la inversión de {n} combinaciones factibles.",
  "chart.limited": "Se muestran las {n} primeras combinaciones del ranking.",

  "assumptions.title": "Supuestos",
  "assumptions.note": "Supuestos del simulador y del optimizador, tal como los devuelve el backend (en español).",
  "assumptions.local.discrete": "Solo se evalúan las combinaciones no vacías de las candidatas indicadas (búsqueda exhaustiva de un conjunto discreto).",
  "assumptions.local.money": "Los importes están en {currency}; el backend no convierte monedas.",

  "save.name": "Optimizador · {scenario}",
  "save.done": "Escenario «{scenario}» guardado en la Simulación del ámbito {scope}.",
  "save.failed": "No se pudo guardar el escenario en la Simulación.",
  "save.invalid": "El simulador devolvió una respuesta inesperada; no se guardó nada.",
  "save.goToSimulation": "Ir a Simulación",

  "error.invalidResponse": "La respuesta del optimizador no tiene el formato esperado; no se muestra nada.",
} as const satisfies Record<string, string>;

/** Every Optimizer translation key, taken from the Spanish reference dictionary. */
export type OptimizerKey = keyof typeof es;

const en: Record<OptimizerKey, string> = {
  "title": "Measure optimizer",
  "subtitle":
    "Evaluates every combination of your candidate measures with the simulator and proposes the best one within your limits.",
  "demo.notice": "You are optimising on the synthetic demo data; saved results go to the demo.",

  "base.title": "Base scenario",
  "base.subtitle": "Same starting point as the simulator: equipment of the active scope, hours, period, tariff and factor.",

  "candidates.title": "Candidate measures",
  "candidates.subtitle": "1 to {max} measures, each with its investment. The optimizer tries every combination.",
  "candidates.add": "Add candidate",
  "candidates.remove": "Remove",
  "candidates.type": "Measure type",
  "candidates.label": "Candidate {n}",
  "candidates.count": "{n} of {max} candidates",
  "candidates.combinations": "With {n} candidates, 2^{n} − 1 = {total} combinations are evaluated.",
  "candidates.empty": "Add at least one candidate measure.",
  "candidates.full": "There are already {max} candidates, the maximum allowed.",
  "candidates.sameType":
    "Two candidates of the same type are mutually exclusive alternatives: they are never applied together.",
  "candidates.investment": "Investment ({currency})",
  "candidates.investmentHint": "Required: used for the budget and the simple payback.",

  "objective.title": "Objective",
  "objective.subtitle": "Projected period quantity to minimise.",
  "objective.energy": "Energy (kWh)",
  "objective.cost": "Cost ({currency})",
  "objective.emissions": "Emissions (kg CO₂)",

  "constraints.title": "Constraints",
  "constraints.subtitle": "The budget is required; leave the others empty to not apply them.",
  "constraints.budget": "Maximum budget ({currency})",
  "constraints.budgetHint": "Largest total investment of one combination.",
  "constraints.minDailyHours": "Minimum daily hours (h/day)",
  "constraints.minDailyHoursHint": "Optional. Operating hours that must remain after the measures.",
  "constraints.minPower": "Minimum power (W)",
  "constraints.minPowerHint": "Optional. Operating power that must remain after the measures, in W.",
  "constraints.maxMeasures": "Maximum measures per combination",
  "constraints.maxMeasuresHint": "Optional. Integer from 1 to {max}.",
  "constraints.maxPayback": "Maximum simple payback (years)",
  "constraints.maxPaybackHint": "Optional. 0 to {max} years; requires a positive money saving.",

  "validation.noCandidates": "Add at least one candidate measure.",

  "run.submit": "Optimise",
  "run.running": "Evaluating combinations…",

  "badge.simulated": "SIMULATED",
  "badge.projected": "PROJECTED",

  "result.title": "Optimisation result",
  "result.subtitle": "Every figure is a simulator projection, not a measurement.",
  "result.status.ok": "Feasible combinations found",
  "result.status.no_feasible_solution": "No feasible solution",
  "result.evaluated": "Evaluated",
  "result.feasible": "Feasible",
  "result.infeasible": "Infeasible",
  "result.scope": "Best within the {n} evaluated combinations, not a global optimum.",
  "result.backendMessage": "Backend message (in Spanish): {message}",
  "result.baseline": "Period base: {energy} · {cost} · {co2}",
  "result.objectiveLabel": "Objective: {objective}",

  "scenario.conservative": "Conservative",
  "scenario.balanced": "Balanced",
  "scenario.max_savings": "Maximum savings",
  "scenario.conservative.desc": "Lowest investment that saves on the objective.",
  "scenario.balanced.desc": "Highest objective saving per unit invested.",
  "scenario.max_savings.desc": "Highest objective saving within the constraints.",
  "scenario.criterion": "Criterion: {criterion}",
  "scenario.noSolution": "No solution: no feasible combination has a positive objective saving.",
  "scenario.measures": "Measures",
  "scenario.objectiveSavings": "Objective saving",
  "scenario.energySavings": "Energy saved",
  "scenario.costSavings": "Money saved",
  "scenario.co2Savings": "Emissions avoided",
  "scenario.investment": "Investment",
  "scenario.payback": "Simple payback",
  "scenario.paybackNa": "Not applicable (no money saving)",
  "scenario.paybackValue": "{value} years",
  "scenario.position": "Ranking position {n}",
  "scenario.notComputable": "Not enough data for: {measures} (they contribute 0).",
  "scenario.save": "Send to Simulation",
  "scenario.saving": "Saving…",
  "scenario.saved": "Saved in Simulation",

  "infeasible.title": "No combination meets the constraints",
  "infeasible.subtitle": "Status no_feasible_solution: the {n} evaluated combinations each break at least one constraint.",
  "infeasible.reasons": "Reasons (combinations affected)",
  "infeasible.suggestions": "What you can try",
  "infeasible.suggest.budget": "Raise the budget (the cheapest candidate costs {min}).",
  "infeasible.suggest.constraints": "Remove or relax the optional constraints (hours, power, number of measures, payback).",
  "infeasible.suggest.values": "Check the values of the candidates that the simulator rejects.",
  "infeasible.suggest.payback": "Add measures with a money saving, or remove the maximum payback.",
  "infeasible.details": "Show infeasible combinations ({count})",
  "infeasible.detailsNote": "Backend explanations, in Spanish. The first {n} are shown.",

  "reason.simulator_rejected": "The simulator rejects the combination",
  "reason.non_finite_result": "Non-finite result",
  "reason.over_budget": "Over budget",
  "reason.too_many_measures": "Above the maximum number of measures",
  "reason.below_min_daily_hours": "Below the minimum daily hours",
  "reason.below_min_power": "Below the minimum power",
  "reason.payback_undefined": "Payback undefined (no money saving)",
  "reason.payback_too_long": "Simple payback above the maximum",

  "ranking.title": "Ranking of feasible combinations",
  "ranking.criterion": "Ranking criterion: {criterion}",
  "ranking.tieBreakers": "Tie-breakers, in order: {list}",
  "ranking.sortBy": "Sort the view by",
  "ranking.sortNote": "Re-sorting the view does not change the position: column # is the ranking position.",
  "ranking.empty": "There are no feasible combinations to rank.",
  "ranking.showing": "Showing {shown} of {total}",
  "ranking.showAll": "Show all",
  "ranking.showLess": "Show less",
  "ranking.col.position": "#",
  "ranking.col.measures": "Measures",
  "ranking.col.objective": "Objective value",
  "ranking.col.savings": "Objective saving",
  "ranking.col.investment": "Investment",
  "ranking.col.payback": "Payback (years)",
  "ranking.col.perUnit": "Saving per unit invested",
  "ranking.asc": "ascending",
  "ranking.desc": "descending",

  "chart.title": "Objective saving against investment",
  "chart.subtitle": "Feasible combinations in ranking order.",
  "chart.savings": "Objective saving ({unit})",
  "chart.investment": "Investment ({currency})",
  "chart.empty": "No feasible combinations to plot.",
  "chart.aria": "Bars of the objective saving and the investment of {n} feasible combinations.",
  "chart.limited": "The first {n} combinations of the ranking are shown.",

  "assumptions.title": "Assumptions",
  "assumptions.note": "Simulator and optimizer assumptions, as returned by the backend (in Spanish).",
  "assumptions.local.discrete": "Only the non-empty combinations of the given candidates are evaluated (exhaustive search of a discrete set).",
  "assumptions.local.money": "Amounts are in {currency}; the backend does not convert currencies.",

  "save.name": "Optimizer · {scenario}",
  "save.done": "Scenario \"{scenario}\" saved in the Simulation of the {scope} scope.",
  "save.failed": "The scenario could not be saved in the Simulation.",
  "save.invalid": "The simulator returned an unexpected response; nothing was saved.",
  "save.goToSimulation": "Go to Simulation",

  "error.invalidResponse": "The optimizer response does not have the expected format; nothing is shown.",
};

/** Both dictionaries; `en` has the same keys as `es`. */
export const optimizerTranslations: Readonly<Record<Language, Readonly<Record<OptimizerKey, string>>>> = { es, en };

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/**
 * Text of `key` in `lang`, with its `{name}` placeholders filled from
 * `params`; an unknown language falls back to Spanish.
 */
export function tOpt(key: OptimizerKey, lang: Language, params?: OptimizerParams): string {
  const dictionary = optimizerTranslations[lang] ?? optimizerTranslations.es;
  // A key sent by the backend that this version does not know is shown as is.
  const text: string = (hasOwn(dictionary, key) ? dictionary[key] : undefined) ?? (hasOwn(es, key) ? es[key] : key);
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (placeholder: string, name: string) =>
    hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}
