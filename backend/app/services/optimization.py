"""
Servicio del Optimizador (Optimizer, Req 12).

Busca, dentro de un conjunto discreto de medidas candidatas, la combinación que
mejor cumple un objetivo (minimizar la energía, el costo o las emisiones del
período) sin violar las restricciones declaradas. Función pura sin estado. Cada
combinación se evalúa con el simulador real (simulation.apply_measures), así que
hereda su orden canónico, su regla sin doble conteo y sus incompatibilidades.

Todo resultado es PROYECTADO (data_source="simulated") y lleva los supuestos del
simulador más los del optimizador.

Modelo (rigor nivel 3)
----------------------
Entradas:
- Escenario base como en el simulador: base = {power_w, daily_hours},
  period_days, tariff_usd_kwh y emission_factor.
- Candidatas: medidas del simulador (SimulationMeasure), cada una con su
  `investment_usd` obligatoria (USD, >= 0). Dos candidatas del mismo tipo son
  alternativas excluyentes: el simulador rechaza los tipos repetidos.
- Objetivo (OBJECTIVES): 'energy', 'cost' o 'emissions'. Se minimiza el valor
  proyectado del período (simulated_energy_kwh, simulated_cost_usd o
  simulated_co2_kg). Como la base es fija, minimizarlo equivale a maximizar el
  ahorro de ese objetivo.
- Restricciones (CONSTRAINT_KEYS):
    budget_usd (obligatoria): inversión total <= presupuesto;
    min_daily_hours (si se declara): horas/día resultantes >= mínimo;
    min_power_w (si se declara): potencia operativa resultante >= mínimo;
    max_measures (si se declara): número de medidas <= máximo;
    max_payback_years (si se declara): retorno simple definido y <= máximo.

Búsqueda
--------
Enumeración exhaustiva de los 2^n − 1 subconjuntos no vacíos de las n
candidatas, por tamaño y, dentro de cada tamaño, en orden lexicográfico de
índices (itertools.combinations). El conjunto vacío no es una solución: el
escenario base es la referencia de los ahorros. Tope: MAX_CANDIDATES = 10 ⇒
como máximo 1023 combinaciones más 1 evaluación del escenario base = 1024
llamadas al simulador; con más candidatas se rechaza con ValueError (el esquema
responde 422). NumPy puntúa (máscaras de factibilidad y relación ahorro/inversión)
y ordena (np.lexsort con desempates deterministas). No se usa SciPy: el conjunto
es discreto y pequeño, y la enumeración completa es exacta dentro de él.

Alcance (Req 12.7): el mejor resultado lo es SOLO dentro del conjunto evaluado,
no es un óptimo global (otras medidas, tamaños o combinaciones no evaluados
podrían ser mejores). La respuesta lo declara con optimality_scope="evaluated_set"
y en `message`, junto con el número de combinaciones evaluadas.

Evaluación de una combinación
-----------------------------
1. apply_measures(base, medidas, ...). Un ValueError (tipos repetidos,
   replace_equipment con improve_efficiency, un dato que falta, una medida que
   aumenta el consumo) o un ArithmeticError vuelven la combinación INVIABLE con
   su motivo (código 'simulator_rejected'); la excepción nunca se propaga.
2. Un resultado no finito (inf/NaN; solo posible si se llama al servicio sin los
   topes del esquema) también la vuelve inviable ('non_finite_result').
3. Restricciones. La inversión es la suma exacta (math.fsum) de las inversiones
   declaradas de sus candidatas. El estado operativo resultante sigue las reglas
   del simulador: replace_equipment fija la potencia en new_power_w, reduce_power
   la resta y reduce_hours resta horas/día (mínimo 0); las mejoras de eficiencia,
   la FV y las medidas de costo no cambian la potencia ni las horas. El retorno
   simple es el del simulador (inversión / ahorro económico anualizado).

Ranking (Req 12.6)
------------------
Todas las combinaciones factibles, ordenadas por (1) valor del objetivo
ascendente; desempates: (2) menor inversión total, (3) menos medidas, (4) orden
lexicográfico de los índices de las candidatas. Dos combinaciones distintas nunca
empatan en (3) y (4), así que el orden es total y determinista.

Escenarios (Req 12.4)
---------------------
Solo con combinaciones evaluadas y factibles cuyo ahorro en el objetivo es
estrictamente positivo; pueden coincidir. Criterios en SCENARIO_CRITERIA:
- conservative: menor inversión; desempates: menos medidas, mejor objetivo, índices.
- balanced: mayor ahorro del objetivo por USD invertido (inversión 0 con ahorro
  positivo = relación ilimitada, la mejor); desempates: mejor objetivo, menor
  inversión, menos medidas, índices.
- max_savings: mejor valor del objetivo dentro del presupuesto; desempates:
  menor inversión, menos medidas, índices (= primer puesto del ranking).
Sin combinaciones factibles ⇒ status='no_feasible_solution' (HTTP 200 en el
router) con los motivos de cada combinación y su recuento por código.
"""

import itertools
import math
from typing import Any

import numpy as np

from app.services.simulation import DATA_SOURCE, MEASURE_TYPES, apply_measures
from app.services.units import ensure_finite

# Objetivos admitidos (Req 12.1). Coinciden con Objective de schemas_optimization.py.
OBJECTIVES = ("energy", "cost", "emissions")

# Campo proyectado del simulador que se minimiza y su campo de ahorro (base − proyectado).
OBJECTIVE_RESULT_FIELDS = {
    "energy": "simulated_energy_kwh",
    "cost": "simulated_cost_usd",
    "emissions": "simulated_co2_kg",
}
SAVINGS_RESULT_FIELDS = {"energy": "savings_kwh", "cost": "savings_usd", "emissions": "savings_co2_kg"}
OBJECTIVE_UNITS = {"energy": "kWh", "cost": "USD", "emissions": "kg CO₂"}
_OBJECTIVE_PROJECTED = {
    "energy": "la energía proyectada del período",
    "cost": "el costo proyectado del período",
    "emissions": "las emisiones proyectadas del período",
}
_OBJECTIVE_NOUN = {"energy": "la energía", "cost": "el costo", "emissions": "las emisiones"}

# Tope de la búsqueda exhaustiva: 10 candidatas ⇒ 2^10 − 1 = 1023 combinaciones no vacías.
MAX_CANDIDATES = 10
MAX_COMBINATIONS = 2**MAX_CANDIDATES - 1

STATUS_OK = "ok"
STATUS_NO_FEASIBLE = "no_feasible_solution"
OPTIMALITY_SCOPE = "evaluated_set"

# Restricciones admitidas; solo budget_usd es obligatoria.
CONSTRAINT_KEYS = ("budget_usd", "min_daily_hours", "min_power_w", "max_measures", "max_payback_years")

MAX_HOURS_PER_DAY = 24.0

# Motivos de inviabilidad, en el orden en que se informan. Coinciden con
# InfeasibilityCode de schemas_optimization.py.
REASON_CODES = (
    "simulator_rejected",
    "non_finite_result",
    "over_budget",
    "too_many_measures",
    "below_min_daily_hours",
    "below_min_power",
    "payback_undefined",
    "payback_too_long",
)
_REASON_LABELS = {
    "simulator_rejected": "rechazo del simulador",
    "non_finite_result": "resultado no finito",
    "over_budget": "inversión por encima del presupuesto",
    "too_many_measures": "más medidas que el máximo",
    "below_min_daily_hours": "horas/día por debajo del mínimo",
    "below_min_power": "potencia operativa por debajo del mínimo",
    "payback_undefined": "retorno simple no definido",
    "payback_too_long": "retorno simple por encima del máximo",
}

# Desempates del ranking, tras el valor del objetivo (ascendente).
TIE_BREAKERS = (
    "1) menor inversión total (USD)",
    "2) menos medidas",
    "3) orden lexicográfico de los índices de las candidatas (0 = primera candidata de la petición)",
)

# Criterio de cada escenario (Req 12.4); se devuelve también en la respuesta.
_POOL = "Entre las combinaciones evaluadas que cumplen todas las restricciones y tienen ahorro positivo en el objetivo: "
SCENARIO_CRITERIA = {
    "conservative": _POOL + "la de menor inversión total; desempates: menos medidas, mejor valor del "
    "objetivo, orden lexicográfico de índices.",
    "balanced": _POOL + "la de mayor ahorro del objetivo por USD invertido (una inversión 0 cuenta como "
    "relación ilimitada, la mejor); desempates: mejor valor del objetivo, menor inversión, menos medidas, "
    "orden lexicográfico de índices.",
    "max_savings": _POOL + "la de mejor valor del objetivo (mayor ahorro) dentro del presupuesto; "
    "desempates: menor inversión, menos medidas, orden lexicográfico de índices. Es el primer puesto del "
    "ranking.",
}


# ============================================================
# Validación de entradas (ValueError si no es válida; el router responde 422)
# ============================================================

def _non_negative(value: Any, name: str) -> float:
    """Valida un número finito y >= 0 (delega en units.ensure_finite)."""
    number = ensure_finite(value, name)
    if number < 0:
        raise ValueError(f"{name} no puede ser negativo")
    return number


def _objective(objective: Any) -> str:
    """Valida el objetivo contra OBJECTIVES."""
    if not isinstance(objective, str) or objective not in OBJECTIVES:
        raise ValueError(f"Objetivo no admitido: {objective!r}. Use uno de: {', '.join(OBJECTIVES)}")
    return objective


def _constraints(constraints: Any) -> dict:
    """
    Valida las restricciones y devuelve las efectivas (None = no declarada).

    budget_usd es obligatoria (>= 0). Las demás son opcionales: min_daily_hours en
    [0, 24], min_power_w >= 0, max_measures entero >= 1 y max_payback_years >= 0.
    Una clave desconocida se rechaza para que una errata no anule un límite.
    """
    if not isinstance(constraints, dict):
        raise ValueError("Las restricciones deben ser un objeto con al menos 'budget_usd'")
    unknown = sorted(str(key) for key in constraints if key not in CONSTRAINT_KEYS)
    if unknown:
        raise ValueError(
            f"Restricciones no admitidas: {', '.join(unknown)}. Use: {', '.join(CONSTRAINT_KEYS)}"
        )

    budget = constraints.get("budget_usd")
    if budget is None:
        raise ValueError("Falta el presupuesto máximo de inversión 'budget_usd' (USD, >= 0)")
    budget = _non_negative(budget, "El presupuesto máximo de inversión (USD)")

    min_hours = constraints.get("min_daily_hours")
    if min_hours is not None:
        min_hours = _non_negative(min_hours, "Las horas diarias mínimas")
        if min_hours > MAX_HOURS_PER_DAY:
            raise ValueError(f"Las horas diarias mínimas no pueden superar {MAX_HOURS_PER_DAY:g} h/día")

    min_power = constraints.get("min_power_w")
    if min_power is not None:
        min_power = _non_negative(min_power, "La potencia operativa mínima (W)")

    max_measures = constraints.get("max_measures")
    if max_measures is not None:
        if isinstance(max_measures, bool) or not isinstance(max_measures, (int, np.integer)):
            raise ValueError("El número máximo de medidas debe ser un entero >= 1")
        if max_measures < 1:
            raise ValueError("El número máximo de medidas debe ser un entero >= 1")
        max_measures = int(max_measures)

    max_payback = constraints.get("max_payback_years")
    if max_payback is not None:
        max_payback = _non_negative(max_payback, "El retorno simple máximo (años)")

    return {
        "budget_usd": budget,
        "min_daily_hours": min_hours,
        "min_power_w": min_power,
        "max_measures": max_measures,
        "max_payback_years": max_payback,
    }


def _candidates(candidates: Any) -> list[dict]:
    """
    Valida la estructura de las candidatas y devuelve copias.

    Cada candidata es un objeto con un `type` admitido y su `investment_usd`
    (finita, >= 0). El resto de campos los valida el simulador al evaluar cada
    combinación: un dato inválido vuelve inviables las combinaciones que la
    incluyen, con el motivo, sin invalidar la petición.
    """
    if not isinstance(candidates, (list, tuple)):
        raise ValueError("Las candidatas deben ser una lista de medidas del simulador")
    if not candidates:
        raise ValueError("Se necesita al menos una medida candidata")
    if len(candidates) > MAX_CANDIDATES:
        raise ValueError(
            f"Se admiten como máximo {MAX_CANDIDATES} medidas candidatas (2^{MAX_CANDIDATES} − 1 = "
            f"{MAX_COMBINATIONS} combinaciones evaluadas); se recibieron {len(candidates)}. "
            "Reduzca la lista de candidatas."
        )
    items = []
    for index, candidate in enumerate(candidates):
        if not isinstance(candidate, dict):
            raise ValueError(f"La candidata {index} debe ser un objeto con al menos 'type' e 'investment_usd'")
        mtype = candidate.get("type")
        if mtype not in MEASURE_TYPES:
            raise ValueError(
                f"La candidata {index} tiene un tipo de medida no admitido: {mtype!r}. "
                f"Use uno de: {', '.join(MEASURE_TYPES)}"
            )
        investment = candidate.get("investment_usd")
        if investment is None:
            raise ValueError(
                f"La candidata {index} ({mtype}) requiere 'investment_usd' (USD, >= 0): sin la "
                "inversión declarada no se puede aplicar el presupuesto"
            )
        item = dict(candidate)
        item["investment_usd"] = _non_negative(investment, f"La inversión de la candidata {index} (USD)")
        items.append(item)
    try:
        # Toda suma parcial es <= la total (inversiones >= 0): si la total es finita, todas lo son.
        math.fsum(item["investment_usd"] for item in items)
    except OverflowError as exc:
        raise ValueError("La suma de las inversiones de las candidatas no es representable") from exc
    return items


# ============================================================
# Evaluación de combinaciones
# ============================================================

def _enumerate_combinations(count: int) -> list[tuple[int, ...]]:
    """Subconjuntos no vacíos de range(count): por tamaño y, en cada tamaño, en orden lexicográfico."""
    return [combo for size in range(1, count + 1) for combo in itertools.combinations(range(count), size)]


def _operating_state(measures: list[dict], base_power_w: float, base_daily_hours: float) -> tuple[float, float]:
    """
    Potencia (W) y horas/día resultantes, con las mismas reglas de estado que el simulador.

    replace_equipment fija la potencia en new_power_w; después reduce_power la resta y
    reduce_hours resta horas/día, con mínimo 0. Se llama solo con combinaciones que el
    simulador aceptó, así que esos campos existen y son válidos.
    """
    by_type = {measure["type"]: measure for measure in measures}
    power_w = base_power_w
    if "replace_equipment" in by_type:
        power_w = float(by_type["replace_equipment"]["new_power_w"])
    if "reduce_power" in by_type:
        power_w = max(0.0, power_w - float(by_type["reduce_power"]["value"]))
    daily_hours = base_daily_hours
    if "reduce_hours" in by_type:
        daily_hours = max(0.0, daily_hours - float(by_type["reduce_hours"]["value"]))
    return power_w, daily_hours


def _evaluate(items: list[dict], combo: tuple[int, ...], scenario: dict, base_state: tuple[float, float]) -> dict:
    """
    Evalúa una combinación con el simulador real.

    Devuelve un registro con los índices, los tipos, el número de medidas, la
    inversión (math.fsum, exacta e independiente del orden) y, o bien `outcome`
    (métricas finitas), o bien `error` = (código, mensaje). Nunca lanza.
    """
    measures = [dict(items[index]) for index in combo]
    types = [measure["type"] for measure in measures]
    record: dict[str, Any] = {
        "indices": list(combo),
        "types": types,
        "count": len(combo),
        "investment": math.fsum(items[index]["investment_usd"] for index in combo),
        "outcome": None,
        "error": None,
    }
    try:
        result = apply_measures(
            scenario["base"],
            measures,
            scenario["period_days"],
            scenario["tariff_usd_kwh"],
            scenario["emission_factor"],
        )
    except (ValueError, ArithmeticError) as exc:
        detail = str(exc) or type(exc).__name__
        record["error"] = ("simulator_rejected", f"El simulador rechaza la combinación: {detail}")
        return record

    power_w, daily_hours = _operating_state(measures, *base_state)
    payback = result["simple_payback_years"]
    projected = {goal: result[field] for goal, field in OBJECTIVE_RESULT_FIELDS.items()}
    savings = {goal: result[field] for goal, field in SAVINGS_RESULT_FIELDS.items()}
    numbers = [*projected.values(), *savings.values(), power_w, daily_hours]
    if payback is not None:
        numbers.append(payback)
    if not all(math.isfinite(number) for number in numbers):
        record["error"] = (
            "non_finite_result",
            "El simulador devolvió magnitudes no finitas (inf/NaN) para esta combinación: alguna "
            "entrada está fuera de rango.",
        )
        return record

    status = {contribution["type"]: contribution["status"] for contribution in result["measure_contributions"]}
    record["outcome"] = {
        "projected": projected,
        "savings": savings,
        "payback": payback,
        "power_w": power_w,
        "daily_hours": daily_hours,
        # Tipos únicos en una combinación aceptada: el estado por tipo identifica a la candidata.
        "not_computable": [index for index, mtype in zip(combo, types) if status.get(mtype) == "not_computable"],
        "assumptions": result["assumptions"],
    }
    return record


# ============================================================
# Puntuación y orden (NumPy)
# ============================================================

def _column(records: list[dict], getter) -> np.ndarray:
    """Columna float de los registros evaluados; NaN donde no hay `outcome`."""
    return np.array(
        [getter(record["outcome"]) if record["outcome"] is not None else np.nan for record in records],
        dtype=float,
    )


def _best_first(indices: np.ndarray, *keys: np.ndarray) -> np.ndarray:
    """Ordena `indices` de forma ascendente por `keys` (la primera clave es la principal)."""
    if indices.size == 0:
        return indices
    return indices[np.lexsort(tuple(key[indices] for key in reversed(keys)))]


def _fmt(value: float) -> str:
    """Número legible para los mensajes (hasta 10 cifras significativas)."""
    return f"{value:.10g}"


def _combinations_text(count: int) -> str:
    return "1 combinación" if count == 1 else f"{count} combinaciones"


def _reasons(record: dict, k: int, masks: dict, values: dict, limits: dict) -> list[dict]:
    """Motivos de inviabilidad de la combinación k, en el orden de REASON_CODES."""
    reasons = []
    if record["error"] is not None:
        code, message = record["error"]
        reasons.append({"code": code, "message": message})
    if masks["over_budget"][k]:
        reasons.append({
            "code": "over_budget",
            "message": f"Inversión total {_fmt(record['investment'])} USD > presupuesto "
            f"{_fmt(limits['budget_usd'])} USD.",
        })
    if masks["too_many_measures"][k]:
        reasons.append({
            "code": "too_many_measures",
            "message": f"{record['count']} medidas > máximo {limits['max_measures']}.",
        })
    if masks["below_min_daily_hours"][k]:
        reasons.append({
            "code": "below_min_daily_hours",
            "message": f"Horas/día resultantes {_fmt(values['daily_hours'][k])} < mínimo "
            f"{_fmt(limits['min_daily_hours'])} h/día.",
        })
    if masks["below_min_power"][k]:
        reasons.append({
            "code": "below_min_power",
            "message": f"Potencia operativa resultante {_fmt(values['power_w'][k])} W < mínimo "
            f"{_fmt(limits['min_power_w'])} W.",
        })
    if masks["payback_undefined"][k]:
        reasons.append({
            "code": "payback_undefined",
            "message": "Sin ahorro económico positivo el retorno simple no está definido; no puede "
            f"cumplir el máximo de {_fmt(limits['max_payback_years'])} años.",
        })
    if masks["payback_too_long"][k]:
        reasons.append({
            "code": "payback_too_long",
            "message": f"Retorno simple {_fmt(values['payback'][k])} años > máximo "
            f"{_fmt(limits['max_payback_years'])} años.",
        })
    return reasons


def _entry(record: dict, position: int, goal: str, investment: float, ratio: float) -> dict:
    """Entrada explicable del ranking (también es la solución de un escenario)."""
    outcome = record["outcome"]
    return {
        "position": position,
        "candidate_indices": list(record["indices"]),
        "measure_types": list(record["types"]),
        "measure_count": record["count"],
        "objective_value": outcome["projected"][goal],
        "objective_savings": outcome["savings"][goal],
        "energy_savings_kwh": outcome["savings"]["energy"],
        "cost_savings_usd": outcome["savings"]["cost"],
        "co2_savings_kg": outcome["savings"]["emissions"],
        "investment_usd": record["investment"],
        "simple_payback_years": outcome["payback"],
        "savings_per_usd": float(ratio) if investment > 0 and math.isfinite(ratio) else None,
        "power_w": outcome["power_w"],
        "daily_hours": outcome["daily_hours"],
        "not_computable_indices": list(outcome["not_computable"]),
    }


def _ranking_criterion(goal: str) -> str:
    return (
        f"Valor del objetivo = {_OBJECTIVE_PROJECTED[goal]} ({OBJECTIVE_UNITS[goal]}), de menor a mayor: "
        f"el puesto 1 es la combinación factible evaluada que más reduce {_OBJECTIVE_NOUN[goal]}."
    )


def _optimizer_assumptions(candidate_count: int, evaluated: int) -> list[str]:
    return [
        f"Búsqueda exhaustiva: se evaluaron las {evaluated} combinaciones no vacías (2^{candidate_count} − 1) "
        f"de las {candidate_count} candidatas, con un tope de {MAX_CANDIDATES} candidatas; el resultado es el "
        "mejor dentro de ese conjunto, no un óptimo global.",
        "Cada combinación se evalúa con el simulador (apply_measures): orden canónico y sin doble conteo; una "
        "combinación que el simulador rechaza (tipos repetidos, replace_equipment con improve_efficiency, un "
        "dato que falta o una medida que aumenta el consumo) es inviable.",
        "Inversión de una combinación = suma de las inversiones declaradas de sus candidatas (sin economías de "
        "escala ni costos de integración).",
        "Estado operativo resultante con las reglas del simulador: replace_equipment fija la potencia en "
        "new_power_w, reduce_power la resta y reduce_hours resta horas/día (mínimo 0); las mejoras de "
        "eficiencia, la FV y las medidas de costo no cambian la potencia ni las horas.",
        "Retorno simple = inversión / ahorro económico anualizado (365/período), como en el simulador; sin "
        "ahorro económico positivo no está definido.",
        "Solo las combinaciones factibles con ahorro estrictamente positivo en el objetivo pueden ser escenario "
        "conservador, equilibrado o de máximo ahorro; los escenarios pueden coincidir.",
    ]


# ============================================================
# API pública
# ============================================================

def optimize(
    candidates: list[dict],
    objective: str,
    constraints: dict,
    *,
    base: dict,
    period_days: float,
    tariff_usd_kwh: float,
    emission_factor: float,
) -> dict:
    """
    Optimiza una combinación de medidas candidatas según el objetivo, dentro de las
    restricciones (Req 12.1-12.7). Ver el docstring del módulo para el modelo completo.

    Args:
        candidates: 1 a MAX_CANDIDATES medidas del simulador ({'type', 'investment_usd', ...}).
        objective: 'energy', 'cost' o 'emissions' (se minimiza el valor proyectado del período).
        constraints: {'budget_usd' (obligatoria), 'min_daily_hours', 'min_power_w',
            'max_measures', 'max_payback_years'}; None o ausente = no declarada.
        base: escenario base {'power_w': W > 0, 'daily_hours': h/día en (0, 24]}.
        period_days: período en días (> 0).
        tariff_usd_kwh: tarifa base (USD/kWh, > 0).
        emission_factor: factor de emisión (kg CO₂/kWh, >= 0).

    Returns:
        dict compatible con OptimizeResult (schemas_optimization.py): status, ranking,
        escenarios con su criterio, combinaciones inviables con motivos, supuestos y
        data_source="simulated". Sin solución factible, status='no_feasible_solution'.

    Raises:
        ValueError: entrada inválida (objetivo, restricciones, candidatas o escenario
            base). Una combinación que el simulador rechaza NO lanza: es inviable.
    """
    goal = _objective(objective)
    limits = _constraints(constraints)
    items = _candidates(candidates)
    scenario = {
        "base": base,
        "period_days": period_days,
        "tariff_usd_kwh": tariff_usd_kwh,
        "emission_factor": emission_factor,
    }

    # Escenario base: referencia de los ahorros. Si no es válido, la petición tampoco.
    try:
        reference = apply_measures(base, [], period_days, tariff_usd_kwh, emission_factor)
    except ArithmeticError as exc:
        raise ValueError("El escenario base no es representable: revise las magnitudes") from exc
    baseline = {
        "energy_kwh": reference["base_energy_kwh"],
        "cost_usd": reference["base_cost_usd"],
        "co2_kg": reference["base_co2_kg"],
        "power_w": reference["parameters"]["base_power_w"],
        "daily_hours": reference["parameters"]["base_daily_hours"],
    }
    if not all(math.isfinite(value) for value in baseline.values()):
        raise ValueError("El escenario base produce magnitudes no finitas: revise las magnitudes")
    base_state = (baseline["power_w"], baseline["daily_hours"])

    records = [_evaluate(items, combo, scenario, base_state) for combo in _enumerate_combinations(len(items))]
    size = len(records)

    # --- Puntuación vectorizada -------------------------------------------------
    ordinal = np.arange(size)
    investment = np.array([record["investment"] for record in records], dtype=float)
    count = np.array([record["count"] for record in records], dtype=int)
    evaluated_ok = np.array([record["outcome"] is not None for record in records], dtype=bool)
    objective_value = _column(records, lambda outcome: outcome["projected"][goal])
    objective_savings = _column(records, lambda outcome: outcome["savings"][goal])
    values = {
        "power_w": _column(records, lambda outcome: outcome["power_w"]),
        "daily_hours": _column(records, lambda outcome: outcome["daily_hours"]),
        "payback": _column(records, lambda outcome: np.nan if outcome["payback"] is None else outcome["payback"]),
    }
    none = np.zeros(size, dtype=bool)

    with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
        masks = {
            "over_budget": investment > limits["budget_usd"],
            "too_many_measures": (
                count > limits["max_measures"] if limits["max_measures"] is not None else none
            ),
            "below_min_daily_hours": (
                evaluated_ok & (values["daily_hours"] < limits["min_daily_hours"])
                if limits["min_daily_hours"] is not None
                else none
            ),
            "below_min_power": (
                evaluated_ok & (values["power_w"] < limits["min_power_w"])
                if limits["min_power_w"] is not None
                else none
            ),
            "payback_undefined": (
                evaluated_ok & np.isnan(values["payback"]) if limits["max_payback_years"] is not None else none
            ),
            "payback_too_long": (
                evaluated_ok & (values["payback"] > limits["max_payback_years"])
                if limits["max_payback_years"] is not None
                else none
            ),
        }
        violated = np.logical_or.reduce(list(masks.values()))
        feasible = evaluated_ok & ~violated
        # Ahorro del objetivo por USD invertido; inversión 0 = relación ilimitada (+inf).
        ratio = np.where(investment > 0, objective_savings / investment, np.inf)
        pool = feasible & (objective_savings > 0)

    # --- Ranking y escenarios ---------------------------------------------------
    order = _best_first(np.flatnonzero(feasible), objective_value, investment, count, ordinal)
    entries = {
        int(k): _entry(records[k], rank, goal, float(investment[k]), float(ratio[k]))
        for rank, k in enumerate(order.tolist(), start=1)
    }
    ranking = [entries[int(k)] for k in order.tolist()]

    pool_idx = np.flatnonzero(pool)
    picks = {"conservative": None, "balanced": None, "max_savings": None}
    if pool_idx.size:
        picks["conservative"] = int(_best_first(pool_idx, investment, count, objective_value, ordinal)[0])
        picks["balanced"] = int(_best_first(pool_idx, -ratio, objective_value, investment, count, ordinal)[0])
        picks["max_savings"] = int(_best_first(pool_idx, objective_value, investment, count, ordinal)[0])
    scenarios = {
        name: {"criterion": SCENARIO_CRITERIA[name], "solution": entries[k] if k is not None else None}
        for name, k in picks.items()
    }

    # --- Combinaciones inviables y sus motivos ----------------------------------
    infeasible = []
    reason_counts = dict.fromkeys(REASON_CODES, 0)
    for k in np.flatnonzero(~feasible).tolist():
        record = records[k]
        reasons = _reasons(record, k, masks, values, limits)
        for reason in reasons:
            reason_counts[reason["code"]] += 1
        infeasible.append({
            "candidate_indices": list(record["indices"]),
            "measure_types": list(record["types"]),
            "investment_usd": record["investment"],
            "reasons": reasons,
        })

    feasible_count = int(feasible.sum())
    candidate_count = len(items)
    scope = (
        f"candidatas: {candidate_count}; combinaciones no vacías evaluadas: {size}; "
        f"factibles: {feasible_count}"
    )
    if feasible_count:
        status = STATUS_OK
        message = (
            f"Mejor resultado dentro del conjunto evaluado ({scope}). No es un óptimo global: medidas, "
            "tamaños o combinaciones no evaluados podrían dar un resultado mejor."
        )
        if not pool_idx.size:
            message += (
                f" Ninguna combinación factible reduce {_OBJECTIVE_NOUN[goal]}: no se propone ningún escenario."
            )
    else:
        status = STATUS_NO_FEASIBLE
        summary = "; ".join(
            f"{_REASON_LABELS[code]}: {_combinations_text(total)}"
            for code, total in reason_counts.items()
            if total
        )
        message = (
            f"{STATUS_NO_FEASIBLE}: ninguna combinación evaluada cumple todas las restricciones ({scope}). "
            f"Motivos (una combinación puede tener varios): {summary}."
        )

    # Supuestos: los del simulador (base y medidas de las combinaciones factibles) y los del optimizador.
    assumptions = list(reference["assumptions"]) + _optimizer_assumptions(candidate_count, size)
    for k in order.tolist():
        assumptions.extend(records[k]["outcome"]["assumptions"])
    assumptions = list(dict.fromkeys(assumptions))

    return {
        "status": status,
        "objective": goal,
        "objective_unit": OBJECTIVE_UNITS[goal],
        "ranking_criterion": _ranking_criterion(goal),
        "tie_breakers": list(TIE_BREAKERS),
        "ranking": ranking,
        "scenarios": scenarios,
        "baseline": baseline,
        "constraints": limits,
        "candidate_count": candidate_count,
        "evaluated_combinations": size,
        "feasible_combinations": feasible_count,
        "infeasible_combinations": infeasible,
        "reason_counts": reason_counts,
        "optimality_scope": OPTIMALITY_SCOPE,
        "message": message,
        "assumptions": assumptions,
        "data_source": DATA_SOURCE,
    }
