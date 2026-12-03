"""
Esquemas Pydantic v2 compartidos del EHDE (POST /api/ehde/analyze, Req 9.2).

Módulo separado de schemas.py, que no se modifica. Define la ENTRADA del análisis:
- EhdeReading: un registro por lectura (marca temporal, potencia medida, duración
  y variables físicas y de contexto opcionales).
- EquipmentContext: tipo, potencia nominal y horario declarado del equipo.
- AnalysisContext: eventos declarados y notas del análisis.
- AnalysisConfig: umbrales de los detectores y límites físicos (hipótesis).
- EhdeAnalyzeRequest: cuerpo de la petición; 'weights' son los pesos de fusión.
La respuesta (EhdeAnalyzeResponse, al final del módulo) tipa solo las claves de
nivel superior; la forma exacta de los bloques anidados está documentada en
app/services/ehde.py (analyze).

Reglas de validación:
- Unidades en el nombre del campo: W, VA, A, Ω (ohm), h, °C (c) y fracciones
  adimensionales. Todas las potencias van en W (la aparente en VA).
- Se rechazan NaN e infinitos (allow_inf_nan=False), campos desconocidos
  (extra="forbid") y valores fuera de rango (Req 19.1); un rechazo es HTTP 422.
- Las cotas superiores (MAX_*) son de plausibilidad y evitan desbordamientos
  numéricos; no son límites físicos de ningún equipo. Las marcas temporales se
  acotan a los años MIN_TIMESTAMP_YEAR–MAX_TIMESTAMP_YEAR por el mismo motivo: la
  aritmética de fechas del análisis (duraciones, ventanas de cercanía, paso a UTC)
  nunca desborda el rango de datetime.
- La coherencia física ENTRE campos (P_activa <= S, P_útil <= P_medida,
  P_medida <= P_max) NO se valida aquí a propósito: una lectura incoherente se
  acepta y el Physics_Module la marca como indicador de calidad de datos, sin
  romper el análisis (Req 6.5).
- Una variable opcional ausente (None) nunca se sustituye por un valor por
  defecto: la magnitud que la necesita queda 'not_computable'.
- Los campos de AnalysisConfig valen None por defecto: None significa "usar el
  valor por defecto del servicio" (detect_zscore, detect_iqr,
  detect_isolation_forest, statistics.py o physics.DEFAULT_LIMITS), que sigue
  siendo la única fuente de esos valores.
"""

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    FiniteFloat,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.config import MAX_READINGS
from app.services.physics import DEFAULT_LIMITS, LIMIT_MAX, LIMIT_MIN, resolve_limits

# ============================================================
# Cotas de plausibilidad (no son límites físicos de ningún equipo)
# ============================================================

MAX_POWER_W = 1e12               # 1 TW: por encima de cualquier equipo individual
MAX_DURATION_H = 8784.0          # un año bisiesto, en horas
MAX_CURRENT_A = 1e6              # 1 MA
MAX_RESISTANCE_OHM = 1e9         # 1 GΩ
MAX_LOAD_LEVEL = 2.0             # 200 % de la carga nominal declarada
MIN_AMBIENT_TEMPERATURE_C = -100.0
MAX_AMBIENT_TEMPERATURE_C = 100.0
MAX_READING_NOTES_LENGTH = 500   # caracteres por lectura
MAX_ANALYSIS_NOTES_LENGTH = 2000  # caracteres por análisis
MAX_CONTEXT_EVENTS = 500
MAX_WEIGHT_KEYS = 16
# Años admitidos en las marcas temporales (plausibilidad; ver el docstring)
MIN_TIMESTAMP_YEAR = 1900
MAX_TIMESTAMP_YEAR = 2200

# Texto corto sin espacios sobrantes (tipos y estados)
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
# Identificador externo (p. ej. un UUID del frontend)
IdentifierText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]

# Clave de peso de fusión: identificador en minúsculas, p. ej. "zscore" o "physics"
WeightKey = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64, pattern=r"^[a-z][a-z0-9_]*$")
]
# Peso de fusión: adimensional, finito y >= 0 (hipótesis, Req 8.2)
WeightValue = Annotated[FiniteFloat, Field(ge=0)]

# Tipos de evento declarados (Req 7.1, 7.3)
ContextEventType = Literal[
    "maintenance",
    "schedule_change",
    "load_change",
    "production_change",
    "equipment_change",
    "ambient_change",
    "other",
]


def _is_aware(moment: datetime) -> bool:
    """True si la marca temporal lleva zona horaria (desfase respecto a UTC)."""
    return moment.tzinfo is not None and moment.utcoffset() is not None


class _StrictModel(BaseModel):
    """Base común: rechaza campos desconocidos, NaN e infinitos; recorta espacios."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


# ============================================================
# Lectura
# ============================================================

class EhdeReading(_StrictModel):
    """
    Una lectura de consumo de un equipo (Energy_Reading, Req 3.3, 6.1, 7.1).

    Solo timestamp, measured_power_w y duration_h son obligatorios. Cada variable
    opcional habilita una magnitud física (physics.REQUIRED_VARIABLES):
    factor de potencia (active_power_w + apparent_power_va), pérdidas Joule
    (current_a + resistance_ohm), eficiencia (useful_output_w), factor de carga
    (peak_power_w) y potencia esperada (load_level).
    """

    timestamp: datetime = Field(
        ...,
        description=(
            "Inicio de la lectura, ISO 8601. Use la hora local de la instalación (con su "
            "desfase, p. ej. 2026-05-01T08:00:00-05:00, o sin zona): el horario declarado "
            "se compara con la hora de reloj de cada marca temporal."
        ),
    )
    measured_power_w: float = Field(
        ..., ge=0, le=MAX_POWER_W,
        description="Measured_Power: potencia media medida durante la lectura, en W (0 = apagado).",
    )
    duration_h: float = Field(
        ..., gt=0, le=MAX_DURATION_H, description="Duración de la lectura, en h (> 0)."
    )
    active_power_w: float | None = Field(
        None, ge=0, le=MAX_POWER_W,
        description="Active_Power, en W. Con apparent_power_va habilita el factor de potencia (Req 6.2).",
    )
    apparent_power_va: float | None = Field(
        None, gt=0, le=MAX_POWER_W, description="Potencia aparente S, en VA (> 0)."
    )
    peak_power_w: float | None = Field(
        None, gt=0, le=MAX_POWER_W,
        description=(
            "Potencia máxima (demanda máxima) registrada durante el intervalo de la lectura, "
            "en W (> 0). Habilita el factor de carga."
        ),
    )
    current_a: float | None = Field(
        None, ge=0, le=MAX_CURRENT_A,
        description="Corriente eficaz de un conductor, en A. Con resistance_ohm habilita las pérdidas Joule (Req 6.3).",
    )
    resistance_ohm: float | None = Field(
        None, ge=0, le=MAX_RESISTANCE_OHM,
        description=(
            "Resistencia del conductor, en Ω. Las pérdidas I² × R se calculan con los datos "
            "tal como se informan (por conductor, o del lazo completo si se informa así)."
        ),
    )
    useful_output_w: float | None = Field(
        None, ge=0, le=MAX_POWER_W,
        description="Potencia útil de salida, en W. Habilita la eficiencia η = P_útil / P_medida (Req 6.4).",
    )
    operating_state: ShortText | None = Field(
        None,
        description=(
            "Régimen o estado operativo declarado, texto libre (p. ej. 'normal', 'startup', "
            "'standby', 'high_load', 'maintenance')."
        ),
    )
    load_level: float | None = Field(
        None, ge=0, le=MAX_LOAD_LEVEL,
        description=(
            "Nivel de carga declarado, fracción de la carga nominal (1 = 100 %; > 1 = "
            "sobrecarga declarada)."
        ),
    )
    ambient_temperature_c: float | None = Field(
        None, ge=MIN_AMBIENT_TEMPERATURE_C, le=MAX_AMBIENT_TEMPERATURE_C,
        description="Temperatura ambiente durante la lectura, en °C.",
    )
    maintenance_event: bool | None = Field(
        None,
        description=(
            "True si hubo un evento de mantenimiento en esta lectura; False si se declara que "
            "no lo hubo; None si no se informa."
        ),
    )
    notes: str | None = Field(
        None, max_length=MAX_READING_NOTES_LENGTH, description="Notas de la persona usuaria sobre la lectura."
    )


# ============================================================
# Equipo y contexto
# ============================================================

class DeclaredSchedule(_StrictModel):
    """
    Horario de operación declarado (no medido), en hora local de la instalación.

    Si end_hour <= start_hour, el horario cruza la medianoche (p. ej. 22 → 6).
    Para operación continua use start_hour = 0 y end_hour = 24.
    """

    start_hour: float = Field(..., ge=0, lt=24, description="Hora de inicio, h decimal (8.5 = 08:30).")
    end_hour: float = Field(..., gt=0, le=24, description="Hora de fin, h decimal (18 = 18:00).")
    days: list[Annotated[int, Field(ge=0, le=6)]] | None = Field(
        None, min_length=1, max_length=7,
        description="Días de operación, 0 = lunes … 6 = domingo (datetime.weekday). None = todos.",
    )

    @model_validator(mode="after")
    def _check_schedule(self) -> "DeclaredSchedule":
        if self.start_hour == self.end_hour:
            raise ValueError(
                "start_hour y end_hour no pueden coincidir; para operación continua use 0 y 24"
            )
        if self.days is not None and len(set(self.days)) != len(self.days):
            raise ValueError("days no puede repetir días")
        return self

    @property
    def hours_per_day(self) -> float:
        """Horas de operación declaradas por día de operación, en h."""
        if self.end_hour > self.start_hour:
            return self.end_hour - self.start_hour
        return 24.0 - self.start_hour + self.end_hour


class EquipmentContext(_StrictModel):
    """Equipo analizado (Equipment): tipo, potencia nominal y horario declarado."""

    equipment_id: IdentifierText | None = Field(
        None, description="Identificador del equipo (Equipment.id), para el Finding."
    )
    name: str | None = Field(None, min_length=1, max_length=200, description="Nombre visible del equipo.")
    type: ShortText = Field(
        ...,
        description=(
            "Tipo de equipo, texto libre (valores sugeridos: motor, pump, compressor, "
            "refrigeration, hvac, lighting, other)."
        ),
    )
    nominal_power_w: float = Field(
        ..., gt=0, le=MAX_POWER_W, description="Nominal_Power (dato de placa), en W (> 0)."
    )
    operation_factor: float | None = Field(
        None, ge=0, le=1, description="Factor de operación esperado declarado, fracción en [0, 1]."
    )
    declared_schedule: DeclaredSchedule | None = Field(
        None, description="Horario de operación declarado; None si no se informa."
    )


class ContextEvent(_StrictModel):
    """Evento o cambio de condiciones declarado por la persona usuaria (Req 7.1, 7.3)."""

    timestamp: datetime = Field(..., description="Momento del evento, ISO 8601 (misma referencia que las lecturas).")
    type: ContextEventType = Field(..., description="Tipo de evento.")
    description: str | None = Field(None, min_length=1, max_length=500, description="Descripción del evento.")


class AnalysisContext(_StrictModel):
    """Contexto declarado del análisis: eventos y notas (Req 7.1)."""

    events: list[ContextEvent] = Field(default_factory=list, max_length=MAX_CONTEXT_EVENTS)
    notes: str | None = Field(None, max_length=MAX_ANALYSIS_NOTES_LENGTH)


# ============================================================
# Configuración
# ============================================================

class AnalysisConfig(_StrictModel):
    """
    Umbrales de los detectores y límites físicos del análisis. Todos son opcionales:
    None usa el valor por defecto del servicio correspondiente. Los límites físicos
    son hipótesis configurables (physics.LIMIT_DESCRIPTIONS), no parámetros validados.
    """

    min_samples: int | None = Field(
        None, ge=1, le=MAX_READINGS,
        description="Mínimo de lecturas válidas para no declarar información insuficiente (Req 4.5).",
    )
    zscore_threshold: float | None = Field(None, gt=0, description="Umbral |z| de detect_zscore (por defecto 3.0).")
    iqr_multiplier: float | None = Field(None, gt=0, description="Multiplicador IQR de detect_iqr (por defecto 1.5).")
    contamination: float | None = Field(
        None, ge=0.01, le=0.5, description="Contaminación de detect_isolation_forest (por defecto 0.05)."
    )
    robust_z_threshold: float | None = Field(
        None, gt=0, description="Umbral |Z robusto| de statistics.robust_zscores (por defecto 3.5)."
    )
    over_nominal_limit: float | None = Field(
        None, ge=LIMIT_MIN, le=LIMIT_MAX,
        description="Tolerancia de sobrecarga, fracción sobre la nominal (0.1 = +10 %) (Req 6.6).",
    )
    low_load_threshold: float | None = Field(
        None, ge=LIMIT_MIN, le=LIMIT_MAX, description="Umbral de baja carga, fracción de la nominal."
    )
    standby_threshold: float | None = Field(
        None, ge=LIMIT_MIN, le=LIMIT_MAX,
        description="Umbral de reposo, fracción de la nominal (<= low_load_threshold efectivo).",
    )
    low_power_factor_threshold: float | None = Field(
        None, ge=LIMIT_MIN, le=LIMIT_MAX, description="Umbral de factor de potencia bajo."
    )
    load_level_tolerance: float | None = Field(
        None, ge=LIMIT_MIN, le=LIMIT_MAX,
        description="Diferencia admitida entre carga medida y declarada, fracción de la nominal.",
    )

    def physics_limits(self) -> dict[str, float]:
        """Límites físicos indicados (sin los None), listos para physics.assess_reading."""
        return {
            name: getattr(self, name) for name in DEFAULT_LIMITS if getattr(self, name) is not None
        }

    @model_validator(mode="after")
    def _check_physics_limits(self) -> "AnalysisConfig":
        # Misma validación que el Physics_Module sobre los límites combinados con los
        # valores por defecto (p. ej. standby_threshold <= low_load_threshold): una
        # configuración aceptada aquí nunca lanza ValueError en assess_reading.
        resolve_limits(self.physics_limits())
        return self


# ============================================================
# Petición
# ============================================================

class EhdeAnalyzeRequest(_StrictModel):
    """
    Cuerpo de POST /api/ehde/analyze: lecturas de UN equipo en orden cronológico.

    Las marcas temporales deben ir todas con zona horaria o todas sin ella, y en
    orden no decreciente: los índices que devuelven los detectores se refieren a
    la posición de cada lectura en esta lista.
    """

    readings: list[EhdeReading] = Field(..., min_length=1, max_length=MAX_READINGS)
    equipment: EquipmentContext
    context: AnalysisContext | None = None
    weights: dict[WeightKey, WeightValue] | None = Field(
        None, max_length=MAX_WEIGHT_KEYS,
        description=(
            "Pesos de fusión por señal, adimensionales y >= 0 (hipótesis, Req 8.2). Claves y "
            "valores por defecto: los del Fusion_Module. None usa los valores por defecto."
        ),
    )
    config: AnalysisConfig | None = None

    @model_validator(mode="after")
    def _check_timestamps(self) -> "EhdeAnalyzeRequest":
        moments = [reading.timestamp for reading in self.readings]
        if self.context is not None:
            moments += [event.timestamp for event in self.context.events]
        if len({_is_aware(moment) for moment in moments}) > 1:
            raise ValueError(
                "Las marcas temporales deben ir todas con zona horaria o todas sin ella"
            )
        for index in range(1, len(self.readings)):
            if self.readings[index].timestamp < self.readings[index - 1].timestamp:
                raise ValueError(
                    f"Las lecturas deben estar en orden cronológico: la lectura {index} es "
                    f"anterior a la lectura {index - 1}"
                )
        return self


# ============================================================
# Respuesta
# ============================================================

class EhdeAnalyzeResponse(BaseModel):
    """
    Respuesta de POST /api/ehde/analyze (tarea 3.5).

    Modelo ligero: tipa solo las claves de nivel superior que devuelve
    app.services.ehde.analyze para que aparezcan en /docs. Los bloques anidados
    (Findings, comparación de métodos, estadísticas, calidad de datos…) se
    devuelven tal cual como dict/list; su forma detallada está documentada en el
    docstring de analyze. extra="allow" conserva cualquier clave adicional del
    servicio. Todo hallazgo es un patrón inusual que requiere revisión técnica,
    nunca una falla confirmada (confirmed_fault = False).
    """

    model_config = ConfigDict(extra="allow")

    method: str = Field(..., description="Método de análisis ('ehde').")
    version: str = Field(..., description="Versión del motor EHDE.")
    generated_by: str = Field(..., description="Origen del texto explicativo ('deterministic_rules').")
    status: str = Field(..., description="'completed' o 'insufficient_information'.")
    notice: dict[str, Any] = Field(
        ..., description="Aviso {es, en}: patrones inusuales que requieren revisión técnica, no fallas confirmadas."
    )
    equipment: dict[str, Any] = Field(..., description="Equipo analizado: id, nombre, tipo, categoría, potencia nominal (W).")
    period: dict[str, Any] = Field(..., description="Primera y última marca temporal (ISO 8601) y número de lecturas.")
    overall: dict[str, Any] = Field(..., description="Resultado de la serie: clasificación, nivel de evidencia, hallazgo principal.")
    summary: dict[str, Any] = Field(..., description="Recuentos de hallazgos y lecturas por clasificación y evidencia.")
    findings: list[dict[str, Any]] = Field(..., description="Findings en orden cronológico (máximo 200).")
    method_comparison: dict[str, Any] = Field(..., description="Comparación de los detectores sobre la misma serie.")
    per_reading: dict[str, Any] = Field(..., description="Listas alineadas con las lecturas.")
    statistics: dict[str, Any] = Field(..., description="Resumen estadístico, Z robusto, tendencia y líneas base.")
    weights: dict[str, Any] = Field(..., description="Pesos de fusión aplicados (hipótesis).")
    config: dict[str, Any] = Field(..., description="Umbrales efectivos y límites físicos aplicados.")
    data_quality: dict[str, Any] = Field(..., description="Calidad de los datos del análisis.")
    traceability: dict[str, Any] = Field(..., description="Trazabilidad: etapas, normalización y reglas de fusión.")
    limitations: list[dict[str, Any]] = Field(..., description="Limitaciones del análisis [{code, text}].")
    demonstrated_causes: list[Any] = Field(..., description="Causas demostradas: siempre vacía.")
    confirmed_fault: bool = Field(..., description="Siempre False: ningún hallazgo es una falla confirmada.")
