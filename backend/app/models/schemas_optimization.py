"""
Esquemas Pydantic v2 del Optimizador (POST /api/optimization/optimize, Req 12).

Módulo propio, separado de app/models/schemas.py (que no se modifica). Valida la
entrada y la salida de app.services.optimization.optimize; el router lo registra la
tarea 8.2 y el frontend adopta este contrato en las tareas 8.3 y 8.4
(frontend/src/lib/types.ts).

Entrada (OptimizeRequest):
- El escenario base del simulador (ScenarioParameters: base, period_days,
  tariff_usd_kwh y emission_factor), con los mismos rangos y topes de
  plausibilidad que POST /api/simulation/*.
- candidates: de 1 a MAX_CANDIDATES = 10 medidas (OptimizationCandidate =
  SimulationMeasure con investment_usd obligatoria). Con 10 candidatas se evalúan
  2^10 − 1 = 1023 combinaciones; con más, HTTP 422.
- objective ('energy', 'cost' o 'emissions') y constraints (budget_usd
  obligatoria; min_daily_hours, min_power_w, max_measures y max_payback_years
  opcionales: null o ausente = no se aplica).
Campos desconocidos ⇒ HTTP 422 (extra="forbid"), para que una errata no anule un
límite. Números finitos (allow_inf_nan=False) y acotados; listas con max_length
(Pydantic v2 no usa max_items).

Salida (OptimizeResult): HTTP 200 también sin solución factible
(status='no_feasible_solution'). Toda cifra es proyectada (data_source='simulated')
y el mejor resultado lo es solo dentro del conjunto evaluado
(optimality_scope='evaluated_set'), nunca un óptimo global (Req 12.7).
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.models.schemas_simulation import (
    MAX_INVESTMENT_USD,
    MAX_POWER_W,
    MeasureType,
    ScenarioParameters,
    SimulationMeasure,
)
from app.services.optimization import MAX_CANDIDATES, MAX_COMBINATIONS, REASON_CODES

# Presupuesto máximo declarable: la mayor suma posible de inversiones de
# MAX_CANDIDATES candidatas (10 × 1e12 USD).
MAX_BUDGET_USD: float = MAX_CANDIDATES * MAX_INVESTMENT_USD

# Tope de plausibilidad del retorno simple máximo declarable (años).
MAX_PAYBACK_LIMIT_YEARS: float = 100.0

# Supuestos de la respuesta: 3 del simulador base + 6 del optimizador + a lo sumo 17
# notas distintas del simulador por tipo de medida (1 por tipo, o 3 en los 4 tipos que
# pueden ser not_computable); 64 deja margen.
MAX_ASSUMPTIONS: int = 64

# Coinciden con OBJECTIVES y REASON_CODES de app.services.optimization.
Objective = Literal["energy", "cost", "emissions"]
OptimizationStatus = Literal["ok", "no_feasible_solution"]
InfeasibilityCode = Literal[
    "simulator_rejected",
    "non_finite_result",
    "over_budget",
    "too_many_measures",
    "below_min_daily_hours",
    "below_min_power",
    "payback_undefined",
    "payback_too_long",
]


# ============================================================
# Petición
# ============================================================

class OptimizationCandidate(SimulationMeasure):
    """
    Medida candidata: SimulationMeasure (mismos campos, rangos y topes) con la
    inversión obligatoria. Su posición en `candidates` (desde 0) es su índice en la
    respuesta. Dos candidatas del mismo tipo son alternativas excluyentes.
    """

    investment_usd: float = Field(
        ...,
        ge=0,
        le=MAX_INVESTMENT_USD,
        allow_inf_nan=False,
        description="Inversión de la candidata (USD, en [0, 1e12]); obligatoria para aplicar el "
        "presupuesto y calcular el retorno simple",
    )


class OptimizationConstraints(BaseModel):
    """Restricciones (Req 12.2). Solo budget_usd es obligatoria; null = no se aplica."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    budget_usd: float = Field(
        ..., ge=0, le=MAX_BUDGET_USD, description="Presupuesto máximo de inversión (USD, en [0, 1e13])"
    )
    min_daily_hours: float | None = Field(
        None, ge=0, le=24, description="Horas de operación diarias mínimas tras las medidas (h/día, en [0, 24])"
    )
    min_power_w: float | None = Field(
        None, ge=0, le=MAX_POWER_W, description="Potencia operativa mínima tras las medidas (W, en [0, 1e9])"
    )
    max_measures: int | None = Field(
        None, ge=1, le=MAX_CANDIDATES, description="Número máximo de medidas por combinación (entero en [1, 10])"
    )
    max_payback_years: float | None = Field(
        None,
        ge=0,
        le=MAX_PAYBACK_LIMIT_YEARS,
        description="Retorno simple máximo (años, en [0, 100]); exige ahorro económico positivo",
    )


class OptimizeRequest(ScenarioParameters):
    """Cuerpo de POST /api/optimization/optimize: escenario base, candidatas, objetivo y restricciones."""

    model_config = ConfigDict(extra="forbid")

    candidates: list[OptimizationCandidate] = Field(
        ...,
        min_length=1,
        max_length=MAX_CANDIDATES,
        description="De 1 a 10 medidas candidatas; se evalúan sus 2^n − 1 combinaciones no vacías con el simulador",
    )
    objective: Objective = Field(
        ..., description="Magnitud proyectada del período que se minimiza: energía, costo o emisiones"
    )
    constraints: OptimizationConstraints = Field(..., description="Presupuesto y límites de operación")


# ============================================================
# Respuesta
# ============================================================

class _ResultModel(BaseModel):
    """Base de la respuesta: nunca se emiten NaN ni infinitos."""

    model_config = ConfigDict(allow_inf_nan=False)


class InfeasibilityReason(_ResultModel):
    """Motivo por el que una combinación evaluada no es factible."""

    code: InfeasibilityCode = Field(..., description="Código del motivo")
    message: str = Field(..., description="Explicación en español con los valores comparados")


class InfeasibleCombination(_ResultModel):
    """Combinación evaluada que no cumple alguna restricción o que el simulador rechaza."""

    candidate_indices: list[int] = Field(..., min_length=1, max_length=MAX_CANDIDATES, description="Índices (desde 0) de las candidatas")
    measure_types: list[MeasureType] = Field(..., min_length=1, max_length=MAX_CANDIDATES, description="Tipos, en el orden de los índices")
    investment_usd: float = Field(..., ge=0, description="Inversión total de la combinación, USD")
    reasons: list[InfeasibilityReason] = Field(
        ..., min_length=1, max_length=len(REASON_CODES), description="Todos los motivos que aplican"
    )


class RankedCombination(_ResultModel):
    """Entrada explicable del ranking; también es la solución de cada escenario."""

    position: int = Field(..., ge=1, le=MAX_COMBINATIONS, description="Puesto en el ranking (1 = mejor)")
    candidate_indices: list[int] = Field(..., min_length=1, max_length=MAX_CANDIDATES, description="Índices (desde 0) de las candidatas incluidas")
    measure_types: list[MeasureType] = Field(..., min_length=1, max_length=MAX_CANDIDATES, description="Tipos, en el orden de los índices")
    measure_count: int = Field(..., ge=1, le=MAX_CANDIDATES, description="Número de medidas (desempate 2)")
    objective_value: float = Field(..., description="Valor proyectado del objetivo en el período (kWh, USD o kg CO₂); criterio 1")
    objective_savings: float = Field(..., description="Ahorro del objetivo respecto de la base (misma unidad)")
    energy_savings_kwh: float = Field(..., description="Energía ahorrada en el período, kWh")
    cost_savings_usd: float = Field(..., description="Ahorro económico en el período, USD")
    co2_savings_kg: float = Field(..., description="Emisiones evitadas en el período, kg CO₂")
    investment_usd: float = Field(..., ge=0, description="Inversión total, USD (desempate 1)")
    simple_payback_years: float | None = Field(None, description="Retorno simple del simulador, años; null si el ahorro económico <= 0")
    savings_per_usd: float | None = Field(
        None, description="Ahorro del objetivo por USD invertido (criterio del escenario equilibrado); null si la inversión es 0"
    )
    power_w: float = Field(..., ge=0, description="Potencia operativa resultante, W")
    daily_hours: float = Field(..., ge=0, le=24, description="Horas de operación diarias resultantes, h/día")
    not_computable_indices: list[int] = Field(
        default_factory=list,
        max_length=MAX_CANDIDATES,
        description="Candidatas incluidas que el simulador marcó not_computable (aportan 0)",
    )


class OptimizationScenario(_ResultModel):
    """Escenario construido solo con combinaciones evaluadas y factibles (Req 12.4)."""

    criterion: str = Field(..., description="Criterio de selección del escenario")
    solution: RankedCombination | None = Field(
        None, description="Combinación elegida; null si ninguna factible tiene ahorro positivo en el objetivo"
    )


class OptimizationScenarios(_ResultModel):
    """Escenarios conservador, equilibrado y de máximo ahorro (pueden coincidir)."""

    conservative: OptimizationScenario
    balanced: OptimizationScenario
    max_savings: OptimizationScenario


class OptimizationBaseline(_ResultModel):
    """Escenario base evaluado por el simulador: referencia de todos los ahorros."""

    energy_kwh: float = Field(..., description="Energía base en el período, kWh")
    cost_usd: float = Field(..., description="Costo base en el período, USD")
    co2_kg: float = Field(..., description="Emisiones base en el período, kg CO₂")
    power_w: float = Field(..., description="Potencia operativa base, W")
    daily_hours: float = Field(..., description="Horas de operación diarias base, h/día")


class OptimizeResult(_ResultModel):
    """Respuesta de POST /api/optimization/optimize (HTTP 200 también sin solución factible)."""

    status: OptimizationStatus = Field(..., description="'ok' o 'no_feasible_solution' (Req 12.5)")
    objective: Objective
    objective_unit: str = Field(..., description="Unidad del valor del objetivo: kWh, USD o kg CO₂")
    ranking_criterion: str = Field(..., description="Criterio de ordenación del ranking (Req 12.6)")
    tie_breakers: list[str] = Field(..., max_length=8, description="Desempates deterministas, en orden")
    ranking: list[RankedCombination] = Field(
        default_factory=list,
        max_length=MAX_COMBINATIONS,
        description="Todas las combinaciones factibles, de mejor a peor; vacío sin solución factible",
    )
    scenarios: OptimizationScenarios
    baseline: OptimizationBaseline
    constraints: OptimizationConstraints = Field(..., description="Restricciones aplicadas (null = no declarada)")
    candidate_count: int = Field(..., ge=1, le=MAX_CANDIDATES)
    evaluated_combinations: int = Field(..., ge=1, le=MAX_COMBINATIONS, description="Combinaciones no vacías evaluadas (2^n − 1)")
    feasible_combinations: int = Field(..., ge=0, le=MAX_COMBINATIONS)
    infeasible_combinations: list[InfeasibleCombination] = Field(default_factory=list, max_length=MAX_COMBINATIONS)
    reason_counts: dict[InfeasibilityCode, int] = Field(..., description="Combinaciones inviables por motivo")
    optimality_scope: Literal["evaluated_set"] = Field(
        "evaluated_set", description="El mejor resultado lo es solo dentro del conjunto evaluado (Req 12.7)"
    )
    message: str = Field(..., description="Resumen; declara que no es un óptimo global")
    assumptions: list[str] = Field(default_factory=list, max_length=MAX_ASSUMPTIONS, description="Supuestos del simulador y del optimizador")
    data_source: Literal["simulated"] = Field("simulated", description="Siempre 'simulated'")
