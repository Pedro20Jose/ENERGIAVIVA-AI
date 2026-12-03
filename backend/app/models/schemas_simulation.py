"""
Esquemas Pydantic v2 del Simulador de escenarios (Req 11).

Módulo propio, separado de app/models/schemas.py (que no se modifica). Define la
validación de entrada y salida de los endpoints POST /api/simulation/* (el router
lo registra la tarea 4.2) y fija el contrato que el frontend confirma en la tarea
6.3 (frontend/src/lib/types.ts). El optimizador (schemas_optimization.py) reutiliza
ScenarioParameters, ScenarioState y SimulationMeasure, con los mismos topes.

Validación (Req 11, 19.1): todos los números son finitos (allow_inf_nan=False),
no negativos; las horas están en (0, 24]; las eficiencias y los factores de
potencia en (0, 1]; el período es un entero > 0. Los límites de rango se declaran
aquí con Field; el servicio simulation.py vuelve a validar por si se le llama con
diccionarios crudos.

Topes superiores de plausibilidad: cada magnitud tiene además un máximo (constantes
MAX_* de este módulo). Sin ellos, current_a = 1e200 hace que calc_joule_losses
calcule I² = 1e400, Python lanza OverflowError y el endpoint responde 500; y
potencias, períodos, precios o factores enormes producen inf/NaN, que no se pueden
serializar en JSON. Un valor por encima de su tope responde HTTP 422.

Nota sobre límites: Pydantic v2 usa `max_length` (no `max_items`). La lista de
medidas se acota a MAX_MEASURES; no procesa series de lecturas, así que no aplica
el límite MAX_READINGS de app.config.
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

# Una medida por tipo como máximo (el servicio rechaza tipos repetidos); hay 9 tipos.
MAX_MEASURES: int = 9

# ============================================================
# Topes superiores de plausibilidad (Req 19.1)
# ============================================================
# No son límites físicos estrictos: acotan la entrada muy por encima de cualquier
# equipo o instalación real para que ningún cálculo del simulador desborde. Con
# estos topes, la mayor magnitud intermedia posible es del orden de 1e22 USD
# (pérdidas I²R evitadas: (1e5 A)² × 1e6 Ω × 24 h × 3650 d / 1000 × 1e4 USD/kWh
# = 8.76e21, +10 % en la sensibilidad), lejos del máximo de float (≈ 1.8e308); la
# energía no pasa de 1e9 W × 24 h × 3650 d / 1000 = 8.76e10 kWh.
MAX_POWER_W: float = 1e9  # 1 GW: potencia de escenario, new_power_w y `value` (W de reduce_power)
MAX_CURRENT_A: float = 1e5  # 100 kA (pérdidas I²R)
MAX_RESISTANCE_OHM: float = 1e6  # 1 MΩ (pérdidas I²R)
MAX_PERIOD_DAYS: int = 3650  # 10 años
MAX_KWP: float = 1e6  # 1 GWp de energía fotovoltaica
MAX_INVESTMENT_USD: float = 1e12  # inversión de una medida
MAX_PRICE_USD_KWH: float = 1e4  # tarifas y precios por kWh (base, nueva, punta, valle, exportación)
MAX_DAILY_CHARGE_USD: float = 1e9  # cargos y penalizaciones diarios (USD/kW/día y USD/día)
MAX_PEAK_REDUCTION_KW: float = 1e6  # reducción de pico, kW
# Factor de emisión: ≈ 8 veces el de una central de carbón (≈ 1.2 kg CO₂/kWh). También
# detecta un factor enviado por error en g CO₂/kWh (p. ej. 450).
MAX_EMISSION_FACTOR: float = 10.0  # kg CO₂/kWh

# Tipos de medida admitidos (Req 11.1). Coinciden con simulation.MEASURE_TYPES y con
# SimulationMeasureType de frontend/src/lib/types.ts.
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

MeasureStatus = Literal["applied", "not_computable"]


class ScenarioState(BaseModel):
    """Estado operativo de un escenario (base o alternativo)."""

    power_w: float = Field(
        ..., gt=0, le=MAX_POWER_W, allow_inf_nan=False, description="Potencia operativa en W, en (0, 1e9]"
    )
    daily_hours: float = Field(..., gt=0, le=24, allow_inf_nan=False, description="Horas de operación por día, en (0, 24]")


class SimulationMeasure(BaseModel):
    """
    Una medida de mejora aplicada al escenario base (Req 11.1).

    `type` fija el tipo; el resto de campos son opcionales y cada medida usa solo los
    suyos. `value` es la magnitud genérica en la unidad de lo que cambia (W, h/día,
    USD/kWh o una fracción 0-1, según el tipo). Las medidas que necesitan datos que
    faltan se marcan `not_computable` en la respuesta, sin inventar valores.
    """

    model_config = ConfigDict(extra="forbid")

    type: MeasureType = Field(..., description="Tipo de medida")
    value: float | None = Field(
        None,
        le=MAX_POWER_W,
        allow_inf_nan=False,
        description="Magnitud genérica: W (reduce_power), h/día (reduce_hours), USD/kWh "
        "(change_tariff) o fracción 0-1 (change_schedule), según el tipo. Tope 1e9 (el de "
        "la potencia); como tarifa de change_tariff, tope 1e4 USD/kWh",
    )
    investment_usd: float | None = Field(
        None, ge=0, le=MAX_INVESTMENT_USD, allow_inf_nan=False, description="Inversión de la medida (USD, en [0, 1e12])"
    )

    # Sustitución de equipo y mejora de eficiencia.
    new_power_w: float | None = Field(
        None, ge=0, le=MAX_POWER_W, allow_inf_nan=False, description="Nueva potencia tras la sustitución (W, en [0, 1e9])"
    )
    current_efficiency: float | None = Field(None, gt=0, le=1, allow_inf_nan=False, description="Eficiencia actual, en (0, 1]")
    new_efficiency: float | None = Field(None, gt=0, le=1, allow_inf_nan=False, description="Nueva eficiencia, en (0, 1]")

    # Energía renovable (FV).
    kwp: float | None = Field(
        None, ge=0, le=MAX_KWP, allow_inf_nan=False, description="Potencia FV instalada (kWp, en [0, 1e6])"
    )
    peak_sun_hours: float | None = Field(None, ge=0, le=24, allow_inf_nan=False, description="Horas solares pico por día, en [0, 24]")
    performance_ratio: float | None = Field(None, gt=0, le=1, allow_inf_nan=False, description="Performance ratio FV, en (0, 1]")
    export_price_usd_kwh: float | None = Field(
        None,
        ge=0,
        le=MAX_PRICE_USD_KWH,
        allow_inf_nan=False,
        description="Precio de excedentes exportados (USD/kWh, en [0, 1e4]); sin crédito si falta",
    )

    # Cambio de tarifa (nueva tarifa por kWh; alternativa a `value`).
    tariff_usd_kwh: float | None = Field(
        None,
        gt=0,
        le=MAX_PRICE_USD_KWH,
        allow_inf_nan=False,
        description="Nueva tarifa para change_tariff (USD/kWh, en (0, 1e4])",
    )

    # Optimización de carga / reducción de pico (solo con cargo por demanda).
    peak_reduction_kw: float | None = Field(
        None, ge=0, le=MAX_PEAK_REDUCTION_KW, allow_inf_nan=False, description="Reducción de pico (kW, en [0, 1e6])"
    )
    demand_charge_usd_per_kw_day: float | None = Field(
        None,
        ge=0,
        le=MAX_DAILY_CHARGE_USD,
        allow_inf_nan=False,
        description="Cargo por demanda (USD/kW/día, en [0, 1e9])",
    )

    # Corrección de factor de potencia (no reduce la energía activa).
    reactive_penalty_usd_per_day: float | None = Field(
        None,
        ge=0,
        le=MAX_DAILY_CHARGE_USD,
        allow_inf_nan=False,
        description="Penalización por energía reactiva (USD/día, en [0, 1e9])",
    )
    current_power_factor: float | None = Field(None, gt=0, le=1, allow_inf_nan=False, description="Factor de potencia actual, en (0, 1]")
    target_power_factor: float | None = Field(None, gt=0, le=1, allow_inf_nan=False, description="Factor de potencia objetivo, en (0, 1]")
    current_a: float | None = Field(
        None, ge=0, le=MAX_CURRENT_A, allow_inf_nan=False, description="Corriente para pérdidas I²R (A, en [0, 1e5])"
    )
    resistance_ohm: float | None = Field(
        None, ge=0, le=MAX_RESISTANCE_OHM, allow_inf_nan=False, description="Resistencia para pérdidas I²R (Ω, en [0, 1e6])"
    )

    # Cambio de horario entre franjas (solo con tarifa por franjas).
    peak_price_usd_kwh: float | None = Field(
        None, ge=0, le=MAX_PRICE_USD_KWH, allow_inf_nan=False, description="Precio en punta (USD/kWh, en [0, 1e4])"
    )
    offpeak_price_usd_kwh: float | None = Field(
        None, ge=0, le=MAX_PRICE_USD_KWH, allow_inf_nan=False, description="Precio en valle (USD/kWh, en [0, 1e4])"
    )

    @model_validator(mode="after")
    def _check_tariff_value_cap(self) -> "SimulationMeasure":
        """En change_tariff, `value` es una tarifa: mismo tope que tariff_usd_kwh (1e4 USD/kWh)."""
        if self.type == "change_tariff" and self.value is not None and self.value > MAX_PRICE_USD_KWH:
            raise ValueError(
                f"value (nueva tarifa de change_tariff) no puede superar {MAX_PRICE_USD_KWH:g} USD/kWh"
            )
        return self


class ScenarioParameters(BaseModel):
    """Parámetros compartidos por las peticiones de simulación y de optimización."""

    base: ScenarioState = Field(..., description="Escenario base")
    period_days: int = Field(..., gt=0, le=MAX_PERIOD_DAYS, description="Período simulado, en días (entero en [1, 3650])")
    tariff_usd_kwh: float = Field(
        ..., gt=0, le=MAX_PRICE_USD_KWH, allow_inf_nan=False, description="Tarifa eléctrica base (USD/kWh, en (0, 1e4])"
    )
    emission_factor: float = Field(
        ...,
        ge=0,
        le=MAX_EMISSION_FACTOR,
        allow_inf_nan=False,
        description="Factor de emisión (kg CO₂/kWh, en [0, 10])",
    )


class ScenarioRequest(ScenarioParameters):
    """Cuerpo de POST /api/simulation/scenario: base más medidas combinadas (Req 11.1, 11.2)."""

    measures: list[SimulationMeasure] = Field(
        default_factory=list,
        max_length=MAX_MEASURES,
        description="Medidas aplicadas sobre el consumo remanente, en orden canónico, sin doble conteo",
    )


class ScenarioCompareRequest(ScenarioParameters):
    """Cuerpo de POST /api/simulation/compare: base contra un alternativo explícito (Req 11.7)."""

    alternative: ScenarioState = Field(..., description="Escenario alternativo")


class SensitivityPair(BaseModel):
    """Ahorro económico (USD) con el parámetro bajado y subido."""

    low: float = Field(..., description="Ahorro con el parámetro reducido")
    high: float = Field(..., description="Ahorro con el parámetro aumentado")


class Sensitivity(BaseModel):
    """Sensibilidad del ahorro económico a tarifa, horas y eficiencia (Req 11.4)."""

    variation_pct: float = Field(..., description="Variación relativa aplicada a cada parámetro, en %")
    unit: str = Field("USD", description="Unidad de los valores de sensibilidad")
    tariff_usd_kwh: SensitivityPair
    daily_hours: SensitivityPair
    efficiency: SensitivityPair


class MeasureContribution(BaseModel):
    """Contribución incremental de una medida al ahorro total (Req 11.2)."""

    type: MeasureType
    energy_savings_kwh: float = Field(..., description="Energía ahorrada por esta medida, kWh")
    cost_savings_usd: float = Field(..., description="Costo ahorrado por esta medida, USD")
    co2_savings_kg: float = Field(..., description="Emisiones evitadas por esta medida, kg CO₂")
    investment_usd: float = Field(..., description="Inversión de la medida, USD")
    status: MeasureStatus = Field(..., description="'applied' o 'not_computable' por datos insuficientes")
    note: str = Field("", description="Supuesto o motivo asociado a la medida")


class ScenarioResult(BaseModel):
    """
    Respuesta de ambos endpoints del simulador. Toda cifra es Projected_Data
    (Req 11.4-11.6); nunca se mezcla con datos observados.
    """

    base_energy_kwh: float = Field(..., description="Energía base en el período, kWh")
    simulated_energy_kwh: float = Field(..., description="Energía proyectada en el período, kWh")
    savings_kwh: float = Field(..., description="Energía ahorrada (base − proyectada), kWh")
    savings_pct: float = Field(..., description="Ahorro de energía relativo a la base, %")
    base_cost_usd: float = Field(..., description="Costo base en el período, USD")
    simulated_cost_usd: float = Field(..., description="Costo proyectado en el período, USD")
    savings_usd: float = Field(..., description="Ahorro económico en el período, USD")
    base_co2_kg: float = Field(..., description="Emisiones base en el período, kg CO₂")
    simulated_co2_kg: float = Field(..., description="Emisiones proyectadas en el período, kg CO₂")
    savings_co2_kg: float = Field(..., description="Emisiones evitadas en el período, kg CO₂")
    avoided_loss_energy_kwh: float = Field(
        0.0,
        description="Pérdidas I²R evitadas por corrección de factor de potencia, kWh. Se informa "
        "aparte y NO se cuenta como ahorro de energía activa (Req 11.3).",
    )
    investment_usd: float = Field(..., description="Inversión total de las medidas, USD")
    simple_payback_years: float | None = Field(
        None, description="Retorno simple (inversión / ahorro anualizado); null si el ahorro <= 0"
    )
    sensitivity: Sensitivity = Field(..., description="Sensibilidad del ahorro a tarifa, horas y eficiencia")
    measure_contributions: list[MeasureContribution] = Field(
        default_factory=list, description="Contribución incremental por medida; suma el ahorro total"
    )
    assumptions: list[str] = Field(default_factory=list, description="Todos los supuestos aplicados (Req 11.5)")
    parameters: dict[str, Any] = Field(default_factory=dict, description="Parámetros efectivos de la simulación")
    data_source: Literal["simulated"] = Field("simulated", description="Siempre 'simulated' (Req 11.6)")
