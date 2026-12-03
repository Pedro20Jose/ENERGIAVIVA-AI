"""
Esquemas Pydantic para validación de datos en la API
"""

from pydantic import BaseModel, Field
from typing import Dict, Any

# ============================================================
# Esquemas para el motor matemático
# ============================================================

class EnergyCalculationRequest(BaseModel):
    """Validación para POST /api/calculations/energy"""
    power_w: float = Field(..., gt=0, description="Potencia en vatios (W)")
    time_hours: float = Field(..., gt=0, description="Tiempo en horas (h)")


class EnergyCalculationResponse(BaseModel):
    """Respuesta de cálculo de energía"""
    result: float = Field(..., description="Consumo energético en kWh")
    formula_str: str
    units: Dict[str, str]


class CostCalculationRequest(BaseModel):
    """Validación para POST /api/calculations/cost"""
    energy_kwh: float = Field(..., ge=0, description="Energía en kWh")
    tariff_usd_kwh: float = Field(..., gt=0, description="Tarifa en USD/kWh")


class CostCalculationResponse(BaseModel):
    """Respuesta de cálculo de costo"""
    result: float = Field(..., description="Costo en USD")
    formula_str: str
    units: Dict[str, str]


class CarbonCalculationRequest(BaseModel):
    """Validación para POST /api/calculations/carbon"""
    energy_kwh: float = Field(..., ge=0, description="Energía en kWh")
    emission_factor: float = Field(..., ge=0, description="Factor de emisión en kg CO₂/kWh")


class CarbonCalculationResponse(BaseModel):
    """Respuesta de cálculo de huella de carbono"""
    result: float = Field(..., description="Huella de carbono en kg CO₂")
    formula_str: str
    units: Dict[str, str]


class PowerFactorRequest(BaseModel):
    """Validación para POST /api/calculations/power-factor"""
    active_power_w: float = Field(..., ge=0, description="Potencia activa en W")
    apparent_power_va: float = Field(..., gt=0, description="Potencia aparente en VA")


class PowerFactorResponse(BaseModel):
    """Respuesta de cálculo de factor de potencia"""
    result: float = Field(..., ge=0, le=1, description="Factor de potencia (0-1)")
    formula_str: str
    units: Dict[str, str]


class LoadFactorRequest(BaseModel):
    """Validación para POST /api/calculations/load-factor"""
    energy_kwh: float = Field(..., ge=0, description="Energía en kWh")
    peak_power_kw: float = Field(..., gt=0, description="Potencia máxima en kW")
    hours: float = Field(..., gt=0, description="Tiempo en horas")


class LoadFactorResponse(BaseModel):
    """Respuesta de cálculo de factor de carga"""
    result: float = Field(..., description="Factor de carga (adimensional)")
    formula_str: str
    units: Dict[str, str]


class JouleLossesRequest(BaseModel):
    """Validación para POST /api/calculations/joule-losses"""
    current_a: float = Field(..., ge=0, description="Corriente en amperios (A)")
    resistance_ohm: float = Field(..., ge=0, description="Resistencia en ohmios (Ω)")


class JouleLossesResponse(BaseModel):
    """Respuesta de cálculo de pérdidas Joule"""
    result: float = Field(..., ge=0, description="Pérdidas en vatios (W)")
    formula_str: str
    units: Dict[str, str]


# ============================================================
# Esquemas para detección de anomalías
# ============================================================

class AnomalyDetectionRequest(BaseModel):
    """Validación para POST /api/anomalies/detect"""
    readings: list[float] = Field(..., min_length=1, description="Serie de lecturas")
    method: str = Field("zscore", pattern="^(zscore|iqr|isolation_forest)$")
    threshold: float = Field(3.0, gt=0, description="Umbral de detección")
    contamination: float = Field(0.05, ge=0.01, le=0.5, description="Parámetro para Isolation Forest")


class Anomaly(BaseModel):
    """Representa una anomalía detectada"""
    index: int
    value: float
    score: float
    severity: str = Field(..., pattern="^(low|medium|high)$")
    description: str


class AnomalyDetectionResponse(BaseModel):
    """Respuesta de detección de anomalías"""
    anomalies: list[Anomaly]
    statistics: Dict[str, Any]
    warning: str | None = None
    method: str


class ErrorResponse(BaseModel):
    """Respuesta de error estándar"""
    detail: str
    error_code: str | None = None


# ============================================================
# Esquemas para simulación (Fase 1)
# ============================================================

class SimulationRequest(BaseModel):
    """Validación para simulación de escenarios"""
    base_power_w: float = Field(..., gt=0)
    modified_power_w: float = Field(..., gt=0)
    daily_hours: float = Field(..., gt=0, le=24)
    tariff_usd_kwh: float = Field(..., gt=0)
    emission_factor: float = Field(..., ge=0)
    period_days: int = Field(..., gt=0)


class SimulationResults(BaseModel):
    """Resultados de simulación"""
    base_energy_kwh: float
    simulated_energy_kwh: float
    base_cost_usd: float
    simulated_cost_usd: float
    base_co2_kg: float
    simulated_co2_kg: float
    savings_kwh: float
    savings_usd: float
    savings_co2_kg: float
    data_source: str = "simulated"
