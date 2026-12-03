"""
Esquemas Pydantic v2 del Recommendation_Engine (Req 13), POST /api/recommendations/generate.

Entrada:
- findings: Findings tal como los devuelve POST /api/ehde/analyze ('findings'). Solo
  se validan los campos que usa el motor; el resto se admite (extra="allow") para
  que el frontend pueda reenviar el Finding completo.
- simulations: ScenarioResult de POST /api/simulation/*, con 'id' y
  'equipment_type' opcionales. Los campos extra (sensitivity, etc.) se admiten.

Todos los números son finitos (allow_inf_nan=False). Las listas se acotan con
max_length (Pydantic v2 usa max_length, no max_items); el tamaño total del cuerpo
lo limita además RequestSizeLimitMiddleware (app/main.py).
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

MAX_FINDINGS: int = 500
MAX_SIMULATIONS: int = 500
MAX_CONTRIBUTIONS: int = 20
MAX_ID_LENGTH: int = 200
MAX_TEXT_LENGTH: int = 4000
MAX_LIST_ITEMS: int = 100

Classification = Literal[
    "statistical_anomaly",
    "physical_deviation",
    "operating_regime_change",
    "possible_inefficiency",
    "insufficient_information",
    "normal",
]
EvidenceLevel = Literal["insufficient", "low", "medium", "high"]
MeasureType = Literal[
    "reduce_hours",
    "reduce_power",
    "replace_equipment",
    "improve_efficiency",
    "change_schedule",
    "change_tariff",
    "optimize_load",
    "power_factor_correction",
    "add_renewable",
]
Domain = Literal["home", "shop", "motor", "pump", "compressor", "refrigeration", "hvac", "industrial"]
Level = Literal["low", "medium", "high"]
ImpactLevel = Literal["none", "low", "medium", "high", "not_quantified"]
Kind = Literal["corrective", "improvement", "data_collection"]


class BilingualText(BaseModel):
    """Texto {es, en}."""

    es: str = Field(..., max_length=MAX_TEXT_LENGTH)
    en: str = Field(..., max_length=MAX_TEXT_LENGTH)


# ============================================================
# Entrada
# ============================================================

class FindingEquipment(BaseModel):
    """Equipo del Finding; 'type' fija el dominio del catálogo."""

    model_config = ConfigDict(extra="allow")

    type: str | None = Field(None, max_length=MAX_ID_LENGTH, description="Tipo de equipo, texto libre")


class FindingCause(BaseModel):
    """Causa posible del Finding; 'confirming_data' se añade a la información que confirmaría la recomendación."""

    model_config = ConfigDict(extra="allow")

    code: str | None = Field(None, max_length=MAX_ID_LENGTH)
    text: BilingualText | None = None
    confirming_data: BilingualText | None = None


class FindingAction(BaseModel):
    """Acción sugerida del Finding."""

    model_config = ConfigDict(extra="allow")

    code: str | None = Field(None, max_length=MAX_ID_LENGTH)
    text: BilingualText | None = None


class FindingInput(BaseModel):
    """Finding del EHDE (campos usados por el motor)."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(..., min_length=1, max_length=MAX_ID_LENGTH, description="Id del Finding")
    classification: Classification
    evidence_level: EvidenceLevel
    equipment: FindingEquipment | None = None
    possible_causes: list[FindingCause] = Field(default_factory=list, max_length=MAX_LIST_ITEMS)
    suggested_actions: list[FindingAction] = Field(default_factory=list, max_length=MAX_LIST_ITEMS)
    deviation: dict[str, Any] | None = None


class ContributionInput(BaseModel):
    """Contribución por medida de una simulación (MeasureContribution)."""

    model_config = ConfigDict(extra="allow")

    type: MeasureType
    energy_savings_kwh: float = Field(..., allow_inf_nan=False)
    cost_savings_usd: float = Field(..., allow_inf_nan=False)
    co2_savings_kg: float = Field(..., allow_inf_nan=False)
    investment_usd: float = Field(0.0, ge=0, allow_inf_nan=False)
    status: Literal["applied", "not_computable"] = "applied"


class SimulationInput(BaseModel):
    """Resultado del Simulator (ScenarioResult) con id y tipo de equipo opcionales."""

    model_config = ConfigDict(extra="allow")

    id: str | None = Field(
        None, min_length=1, max_length=MAX_ID_LENGTH, description="Id de la simulación; si falta, 'simulation-<n>' (1-based)"
    )
    equipment_type: str | None = Field(None, max_length=MAX_ID_LENGTH, description="Tipo de equipo simulado (dominio)")
    base_energy_kwh: float = Field(..., ge=0, allow_inf_nan=False)
    base_cost_usd: float = Field(..., ge=0, allow_inf_nan=False)
    base_co2_kg: float = Field(..., ge=0, allow_inf_nan=False)
    savings_kwh: float = Field(..., allow_inf_nan=False)
    savings_usd: float = Field(..., allow_inf_nan=False)
    savings_co2_kg: float = Field(..., allow_inf_nan=False)
    investment_usd: float = Field(0.0, ge=0, allow_inf_nan=False)
    simple_payback_years: float | None = Field(None, allow_inf_nan=False)
    measure_contributions: list[ContributionInput] = Field(default_factory=list, max_length=MAX_CONTRIBUTIONS)
    assumptions: list[str] = Field(default_factory=list, max_length=MAX_LIST_ITEMS)
    parameters: dict[str, Any] = Field(default_factory=dict)
    data_source: Literal["simulated"] = "simulated"


class RecommendationRequest(BaseModel):
    """Cuerpo de POST /api/recommendations/generate."""

    model_config = ConfigDict(extra="forbid")

    findings: list[FindingInput] = Field(default_factory=list, max_length=MAX_FINDINGS)
    simulations: list[SimulationInput] = Field(default_factory=list, max_length=MAX_SIMULATIONS)


# ============================================================
# Salida
# ============================================================

class Recommendation(BaseModel):
    """Una recomendación derivada de Findings y/o simulaciones (Req 13.1-13.6)."""

    id: str
    catalog_id: str
    kind: Kind
    domain: Domain
    title: BilingualText
    description: BilingualText
    source_ref: str = Field(..., description="Primer id de source_finding_ids + source_simulation_ids")
    source_finding_ids: list[str]
    source_simulation_ids: list[str]
    source_measure_types: list[str]
    rationale: BilingualText = Field(..., description="Por qué se propone (Req 13.4)")
    confirming_information: list[BilingualText] = Field(..., description="Información que la confirmaría (Req 13.4)")
    energy_impact: ImpactLevel
    economic_impact: ImpactLevel
    environmental_impact: ImpactLevel
    energy_savings_kwh: float | None = Field(None, description="kWh simulados; None sin simulación")
    cost_savings_usd: float | None = Field(None, description="USD simulados; None sin simulación")
    co2_savings_kg: float | None = Field(None, description="kg CO₂ simulados; None sin simulación")
    quantified_by_simulation_id: str | None = None
    investment: Level = Field(..., description="Inversión típica cualitativa del catálogo")
    investment_usd: float | None = Field(None, description="Inversión declarada en la simulación, USD")
    simple_payback_years: float | None = None
    complexity: Level
    evidence_level: EvidenceLevel | None = Field(None, description="Mayor nivel de los Findings; None sin Findings")
    priority: Level
    priority_score: int = Field(..., ge=0)
    requires_qualified_professional: bool
    safety_notice: BilingualText | None = None
    automated_action: Literal[False] = False
    notice: BilingualText


class RecommendationResponse(BaseModel):
    """Respuesta de POST /api/recommendations/generate."""

    recommendations: list[Recommendation]
    count: int
    priority_rule: BilingualText
    notice: BilingualText
    assumptions: list[str]
