"""
Esquemas Pydantic v2 del modo demo (GET /api/demo/dataset, Req 16.1-16.4).

Módulo propio, separado de app/models/schemas.py (que no se modifica). Describe y
valida el dataset de app.services.demo_generator.generate_dataset y fija el
contrato que el frontend adopta en la tarea 6.5 (frontend/src/lib/types.ts).

Compatibilidad con el EHDE: cada entidad extiende un esquema de entrada del EHDE
(app/models/schemas_ehde.py) solo con identificadores y textos en inglés:
- DemoReading = EhdeReading + reading_id, equipment_id, installation_id.
- DemoEquipment = EquipmentContext + installation_id, name_en, serial_number.
- DemoEvent = ContextEvent + event_id, equipment_id, installation_id, description_en.
to_ehde_reading, to_equipment_context y to_context_event quitan esos campos;
demo_generator.build_ehde_payload hace lo mismo sobre diccionarios.

Separación de la verdad fundamental (Req 16.3): las etiquetas solo existen en
DemoDataset.ground_truth. Las entidades heredan extra="forbid", así que una
lectura con una clave de etiqueta (p. ej. "is_anomaly") se rechaza (HTTP 422).

Validación: Pydantic v2 usa max_length (no max_items) en listas y diccionarios;
las lecturas se acotan a MAX_READINGS (app.config). El validador de DemoDataset
comprueba la unicidad de los identificadores, la integridad referencial, el orden
cronológico por equipo, que las lecturas caigan en el período, que ground_truth
etiquete cada lectura exactamente una vez y los recuentos de metadata.

Serialización (tarea 5.2): las variables opcionales ausentes valen None en el
modelo. Con response_model=DemoDataset use response_model_exclude_none=True para
no enviar miles de null; es sin pérdida porque todos esos valores por defecto son
None (p. ej. declared_schedule.days ausente = todos los días).
"""

from datetime import datetime, timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.config import MAX_READINGS
from app.models.schemas_ehde import (
    MAX_CONTEXT_EVENTS,
    ContextEvent,
    EhdeReading,
    EquipmentContext,
    IdentifierText,
)
from app.services.demo_generator import (
    CATEGORIES,
    DEFAULT_PROFILE,
    DEFAULT_SEED,
    EQUIPMENT_EXTRA_FIELDS,
    EVENT_EXTRA_FIELDS,
    MAX_SEED,
    READING_ID_FIELDS,
    CategoryCode,
    EfficiencyScenarioCode,
    EquipmentTypeCode,
    InstallationTypeCode,
    OperatingStateCode,
    ProfileName,
)

# Cotas de plausibilidad de la respuesta (no son límites del generador)
MAX_DEMO_INSTALLATIONS = 16
MAX_DEMO_EQUIPMENT = 64
MAX_DEMO_EVENTS = MAX_CONTEXT_EVENTS
MAX_GROUND_TRUTH_PARAMETERS = 32

DisplayText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
EventText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
SerialText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
ParameterKey = Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r"^[a-z][a-z0-9_]*$")]
# Parámetro inyectado: número, marca temporal ISO 8601 o rango [mín, máx]
ParameterValue = int | float | str | list[float]


def _is_aware(moment: datetime) -> bool:
    """True si la marca temporal lleva zona horaria."""
    return moment.tzinfo is not None and moment.utcoffset() is not None


class _StrictModel(BaseModel):
    """Base común: rechaza campos desconocidos, NaN e infinitos; recorta espacios."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


class LocalizedText(_StrictModel):
    """Texto en español (idioma principal) y en inglés."""

    es: LongText
    en: LongText


# ============================================================
# Petición
# ============================================================

class DemoDatasetQuery(_StrictModel):
    """Parámetros de consulta de GET /api/demo/dataset."""

    seed: int = Field(
        DEFAULT_SEED, ge=0, le=MAX_SEED,
        description="Semilla del generador, entero en [0, 2^32 - 1]: misma semilla y perfil ⇒ mismo dataset.",
    )
    profile: ProfileName = Field(
        DEFAULT_PROFILE,
        description="Perfil: 'full' (3 semanas horarias, por defecto) o 'compact' (1 semana, respuesta rápida).",
    )


# ============================================================
# Metadatos e instalaciones
# ============================================================

class DemoPeriod(_StrictModel):
    """Período del dataset: [start, end), lecturas cada interval_h horas."""

    start: datetime = Field(..., description="Inicio del período (incluido), hora local sin zona horaria.")
    end: datetime = Field(..., description="Fin del período (excluido): start + days.")
    days: int = Field(..., ge=1, le=366, description="Duración del período, en días.")
    interval_h: float = Field(..., gt=0, le=24, description="Intervalo entre lecturas, en h.")

    @model_validator(mode="after")
    def _check_period(self) -> "DemoPeriod":
        if _is_aware(self.start) != _is_aware(self.end):
            raise ValueError("start y end deben ir los dos con zona horaria o los dos sin ella")
        if self.end - self.start != timedelta(days=self.days):
            raise ValueError("end debe ser start + days")
        return self


class DemoCounts(_StrictModel):
    """Número de registros de cada lista del dataset."""

    installations: int = Field(..., ge=0)
    equipment: int = Field(..., ge=0)
    readings: int = Field(..., ge=0, le=MAX_READINGS)
    events: int = Field(..., ge=0)


class DemoMetadata(_StrictModel):
    """Procedencia del dataset (Req 16.4): siempre sintético."""

    synthetic: Literal[True] = Field(..., description="Siempre True: todos los datos son sintéticos.")
    data_source: Literal["demo"] = Field(..., description="Procedencia de las lecturas (DataSource 'demo').")
    generator: DisplayText
    generator_version: DisplayText
    seed: int = Field(..., ge=0, le=MAX_SEED)
    profile: ProfileName
    period: DemoPeriod
    time_reference: LocalizedText
    warning: LocalizedText = Field(..., description="Advertencia bilingüe de datos sintéticos para la interfaz.")
    counts: DemoCounts


class DemoInstallation(_StrictModel):
    """Instalación sintética (Installation)."""

    installation_id: IdentifierText
    name: DisplayText
    name_en: DisplayText
    type: InstallationTypeCode
    location: DisplayText
    location_en: DisplayText


# ============================================================
# Equipos, lecturas y eventos (extienden los esquemas del EHDE)
# ============================================================

class DemoEquipment(EquipmentContext):
    """Equipo sintético: EquipmentContext + installation_id, name_en y serial_number."""

    equipment_id: IdentifierText = Field(..., description="Identificador del equipo (Equipment.id).")
    installation_id: IdentifierText = Field(..., description="Instalación del equipo (Installation.id).")
    name: DisplayText = Field(..., description="Nombre visible, en español.")
    name_en: DisplayText = Field(..., description="Nombre visible, en inglés.")
    type: EquipmentTypeCode = Field(..., description="Tipo de equipo.")
    serial_number: SerialText = Field(..., description="Número de serie sintético.")

    def to_equipment_context(self) -> EquipmentContext:
        """El equipo como EquipmentContext del EHDE (sin los campos añadidos)."""
        return EquipmentContext.model_validate(self.model_dump(exclude=set(EQUIPMENT_EXTRA_FIELDS)))


class DemoReading(EhdeReading):
    """
    Lectura sintética: EhdeReading + reading_id, equipment_id e installation_id. Sin
    etiquetas: la categoría de cada lectura solo está en ground_truth.labels.
    """

    reading_id: IdentifierText = Field(..., description="Identificador de la lectura (EnergyReading.id).")
    equipment_id: IdentifierText = Field(..., description="Equipo medido (Equipment.id).")
    installation_id: IdentifierText = Field(..., description="Instalación del equipo (Installation.id).")
    operating_state: OperatingStateCode | None = Field(
        None, description="Régimen declarado: normal, extra_shift, high_load o maintenance; None si no se declara."
    )

    def to_ehde_reading(self) -> EhdeReading:
        """La lectura como EhdeReading del EHDE (sin identificadores ni campos ausentes)."""
        return EhdeReading.model_validate(
            self.model_dump(exclude=set(READING_ID_FIELDS), exclude_none=True)
        )


class DemoEvent(ContextEvent):
    """Evento declarado: ContextEvent + event_id, equipment_id, installation_id y description_en."""

    event_id: IdentifierText
    equipment_id: IdentifierText
    installation_id: IdentifierText
    description: EventText = Field(..., description="Descripción del evento, en español.")
    description_en: EventText = Field(..., description="Descripción del evento, en inglés.")

    def to_context_event(self) -> ContextEvent:
        """El evento como ContextEvent del EHDE (sin los campos añadidos)."""
        return ContextEvent.model_validate(self.model_dump(exclude=set(EVENT_EXTRA_FIELDS)))


# ============================================================
# Verdad fundamental (separada; nunca se entrega a los detectores)
# ============================================================

class GroundTruthCategory(_StrictModel):
    """Definición de una categoría de la verdad fundamental."""

    is_anomaly: bool = Field(..., description="El generador alteró la lectura respecto del modelo normal.")
    requires_review: bool = Field(..., description="Problema real que la plataforma debe reportar.")
    declared: bool = Field(..., description="El contexto declarado explica la desviación.")
    description: LocalizedText


class GroundTruthEquipment(_StrictModel):
    """Escenario inyectado en un equipo."""

    scenario: LocalizedText
    categories: list[CategoryCode] = Field(..., min_length=1, max_length=len(CATEGORIES))
    efficiency_scenario: EfficiencyScenarioCode
    sufficient_samples: bool = Field(
        ..., description="True si el equipo tiene al menos el mínimo de muestras de todos los detectores."
    )
    parameters: dict[ParameterKey, ParameterValue] = Field(
        default_factory=dict, max_length=MAX_GROUND_TRUTH_PARAMETERS
    )


class DemoGroundTruth(_StrictModel):
    """Verdad fundamental: etiqueta por lectura, definición de categorías y escenarios."""

    usage: LocalizedText
    categories: dict[CategoryCode, GroundTruthCategory]
    labels: dict[IdentifierText, CategoryCode] = Field(
        ..., min_length=1, max_length=MAX_READINGS, description="reading_id → categoría."
    )
    equipment: dict[IdentifierText, GroundTruthEquipment] = Field(
        ..., min_length=1, max_length=MAX_DEMO_EQUIPMENT
    )

    @model_validator(mode="after")
    def _check_categories(self) -> "DemoGroundTruth":
        if set(self.categories) != set(CATEGORIES):
            raise ValueError("ground_truth.categories debe definir todas las categorías")
        return self


# ============================================================
# Dataset
# ============================================================

def _unique(values: list[str], name: str) -> set[str]:
    seen: set[str] = set()
    for value in values:
        if value in seen:
            raise ValueError(f"{name} repetido: {value}")
        seen.add(value)
    return seen


class DemoDataset(_StrictModel):
    """Respuesta de GET /api/demo/dataset: dataset sintético con la verdad fundamental aparte."""

    metadata: DemoMetadata
    installations: list[DemoInstallation] = Field(..., min_length=1, max_length=MAX_DEMO_INSTALLATIONS)
    equipment: list[DemoEquipment] = Field(..., min_length=1, max_length=MAX_DEMO_EQUIPMENT)
    readings: list[DemoReading] = Field(..., min_length=1, max_length=MAX_READINGS)
    events: list[DemoEvent] = Field(default_factory=list, max_length=MAX_DEMO_EVENTS)
    ground_truth: DemoGroundTruth

    @model_validator(mode="after")
    def _check_integrity(self) -> "DemoDataset":
        installation_ids = _unique([item.installation_id for item in self.installations], "installation_id")
        _unique([item.equipment_id for item in self.equipment], "equipment_id")
        owners: dict[str, str] = {}
        for equipment in self.equipment:
            if equipment.installation_id not in installation_ids:
                raise ValueError(f"Instalación desconocida en el equipo {equipment.equipment_id}")
            owners[equipment.equipment_id] = equipment.installation_id

        period = self.metadata.period
        moments = [period.start] + [r.timestamp for r in self.readings] + [e.timestamp for e in self.events]
        if len({_is_aware(moment) for moment in moments}) > 1:
            raise ValueError("Las marcas temporales deben ir todas con zona horaria o todas sin ella")

        reading_ids: set[str] = set()
        last_seen: dict[str, datetime] = {}
        for reading in self.readings:
            if reading.reading_id in reading_ids:
                raise ValueError(f"reading_id repetido: {reading.reading_id}")
            reading_ids.add(reading.reading_id)
            if owners.get(reading.equipment_id) != reading.installation_id:
                raise ValueError(f"Equipo o instalación incoherente en la lectura {reading.reading_id}")
            if not period.start <= reading.timestamp < period.end:
                raise ValueError(f"La lectura {reading.reading_id} cae fuera del período")
            previous = last_seen.get(reading.equipment_id)
            if previous is not None and reading.timestamp < previous:
                raise ValueError(f"Lecturas fuera de orden cronológico en {reading.equipment_id}")
            last_seen[reading.equipment_id] = reading.timestamp

        _unique([event.event_id for event in self.events], "event_id")
        for event in self.events:
            if owners.get(event.equipment_id) != event.installation_id:
                raise ValueError(f"Equipo o instalación incoherente en el evento {event.event_id}")

        if set(self.ground_truth.labels) != reading_ids:
            raise ValueError("ground_truth.labels debe etiquetar cada lectura exactamente una vez")
        if set(self.ground_truth.equipment) != set(owners):
            raise ValueError("ground_truth.equipment debe describir cada equipo")
        counts = self.metadata.counts
        actual = (len(self.installations), len(self.equipment), len(self.readings), len(self.events))
        if (counts.installations, counts.equipment, counts.readings, counts.events) != actual:
            raise ValueError("metadata.counts no coincide con el dataset")
        return self
