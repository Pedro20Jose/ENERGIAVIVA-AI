"""
Módulo de contexto del EHDE (Context_Module).

Aporta la capa de contexto operativo del motor híbrido (Req 7). Su trabajo es
situar una desviación dentro de las condiciones declaradas del equipo para que la
capa de fusión (fusion.py, tarea 3.3) pueda ponderarla, NUNCA para confirmar una
causa. Rigor nivel 3: cada señal de contexto se emite como una *pista* con su
fundamento ('basis') y un nivel de evidencia ('evidence_level'); el contexto no
decide, solo informa.

Qué hace, en términos de los requisitos:
- Agrupa y compara lecturas del mismo equipo por magnitud y régimen operativo
  (comparison_group, Req 7.2).
- Marca como cambio de régimen una lectura cuyo régimen/estado/nivel de carga
  declarado difiere del grupo de referencia (compare_regime, Req 7.3), para
  distinguir una desviación estadística de un cambio legítimo de condiciones.
- Si no hay régimen declarado, reporta la ambigüedad en la calidad de datos
  (Req 7.4): una desviación no puede descartarse como cambio legítimo.
- Correlaciona eventos de mantenimiento cercanos a una lectura como explicación
  contextual candidata (Req 7.1).
- Compara el horario declarado con la hora/día de la lectura y señala operación
  fuera de horario como pista de posible ineficiencia, no como conclusión.
- Usa actividad productiva y temperatura ambiente solo si están disponibles
  (p. ej. intensidad energética kWh/unidad); si faltan, no infiere nada.
- Conserva las notas de la persona usuaria tal cual, sin interpretarlas.

Contrato de entrada (lo mapea el orquestador, tarea 3.4; aquí se opera sobre
dicts planos, sin depender de schemas_ehde.py). Una *lectura* es un dict con:
    timestamp         str   ISO 8601 (p. ej. "2024-01-03T23:30:00" o "...Z"). REQUERIDO.
    power_w           float potencia medida en vatios (W). REQUERIDO.
    duration_h        float duración de la lectura en horas (h).           opcional
    regime            str   régimen operativo declarado.                    opcional
    operating_state   str   estado de operación declarado.                  opcional
    load_level        str|float nivel de carga declarado.                   opcional
    ambient_temp_c    float temperatura ambiente en °C.                     opcional
    production        float producción asociada (unidades).                 opcional
    production_unit   str   unidad de la producción.                        opcional
    notes             str   notas por lectura (se conservan, no se interpretan). opcional
    magnitude         str   magnitud comparada (por defecto "power_w").     opcional
    equipment_id      str   identificador del equipo.                       opcional
Un *evento* (lista events) es un dict con 'timestamp', 'type' (p. ej.
"maintenance"/"mantenimiento") y 'description' (texto conservado literal).
El *equipment* es un dict con 'equipment_id', 'type', 'nominal_power_w',
'operation_factor' y 'schedule' = {'start_hour', 'end_hour', 'days', 'timezone'},
donde 'days' usa 0 = lunes … 6 = domingo (convención de datetime.weekday()).
Todos los campos salvo timestamp y power_w son opcionales.

Robustez (Req 7, manejo de errores del diseño): ninguna función lanza una
excepción por datos de contexto ausentes, de tipo inesperado o por marcas de
tiempo inválidas; esos casos se reportan en indicadores de calidad de datos. Una
marca de tiempo que no se puede interpretar se cuenta como 'invalid_timestamps' y
la lectura se omite de los cálculos que dependen del tiempo, sin romper el análisis.

Puede importar units.py y energy_math.py (servicios existentes) pero no los modifica.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Iterable
from datetime import datetime, timezone
from typing import Any, Optional, TypedDict

from app.services.energy_math import calc_energy
from app.services.units import ensure_finite

# ============================================================
# Constantes del módulo
# ============================================================

# Magnitud comparada por defecto: la potencia medida de la lectura.
DEFAULT_MAGNITUDE = "power_w"

# Campos de una lectura (o un evento) que describen el régimen operativo. El
# descriptor de régimen es el subconjunto declarado de estos campos.
REGIME_KEYS = ("regime", "operating_state", "load_level")

# Ventana por defecto (horas) para considerar un evento de mantenimiento "cercano"
# a una lectura. Es una convención configurable, no un umbral validado.
MAINTENANCE_PROXIMITY_HOURS = 24.0

# Tipos de evento que se tratan como mantenimiento (en minúsculas, sin acentos y
# con acentos para tolerar ambas escrituras).
MAINTENANCE_TYPES = frozenset(
    {"maintenance", "mantenimiento", "service", "servicio", "repair", "reparacion", "reparación"}
)

# Niveles de evidencia (coinciden con Evidence_Level del diseño). El contexto nunca
# emite evidencia por sí solo que confirme una causa: a lo sumo aporta pistas.
EVIDENCE_INSUFFICIENT = "insufficient"
EVIDENCE_LOW = "low"
EVIDENCE_MEDIUM = "medium"
EVIDENCE_HIGH = "high"

# Etiquetas de pista de clasificación que el contexto puede sugerir a la fusión.
HINT_REGIME_CHANGE = "regime_change"
HINT_MAINTENANCE = "maintenance_nearby"
HINT_OFF_HOURS = "off_hours_operation"
HINT_ENERGY_INTENSITY = "energy_intensity"

# Código de calidad de datos: sin régimen declarado, el contexto es ambiguo (Req 7.4).
CONTEXT_AMBIGUOUS = "CONTEXT_AMBIGUOUS"
# Código de calidad de datos: al menos una marca de tiempo no se pudo interpretar.
INVALID_TIMESTAMP = "INVALID_TIMESTAMP"


# ============================================================
# Contrato de entrada (TypedDict, solo documentación; se opera sobre dicts planos)
# ============================================================

class ReadingInput(TypedDict, total=False):
    """Lectura de un equipo. Solo 'timestamp' y 'power_w' son obligatorios."""

    timestamp: str
    power_w: float
    duration_h: float
    regime: str
    operating_state: str
    load_level: "str | float"
    ambient_temp_c: float
    production: float
    production_unit: str
    notes: str
    magnitude: str
    equipment_id: str


class EventInput(TypedDict, total=False):
    """Evento operativo declarado (p. ej. mantenimiento)."""

    timestamp: str
    type: str
    description: str


class ScheduleInput(TypedDict, total=False):
    """Horario declarado del equipo. 'days' usa 0 = lunes … 6 = domingo."""

    start_hour: int
    end_hour: int
    days: list[int]
    timezone: str


class EquipmentContext(TypedDict, total=False):
    """Contexto del equipo. Todos los campos son opcionales."""

    equipment_id: str
    type: str
    nominal_power_w: float
    operation_factor: float
    schedule: ScheduleInput


# ============================================================
# Utilidades internas
# ============================================================

def _is_number(value: Any) -> bool:
    """True si value es un número real finito (int o float, nunca bool)."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _parse_timestamp(value: Any) -> Optional[datetime]:
    """
    Interpreta una marca de tiempo ISO 8601 sin lanzar excepciones.

    Returns:
        El datetime correspondiente, o None si value no es una cadena, está vacía
        o no es una fecha ISO 8601 válida. Un sufijo "Z" (UTC) se admite siempre.
    """
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    if text[-1] in ("Z", "z"):
        text = text[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _to_comparable(dt: datetime) -> datetime:
    """
    Normaliza un datetime para poder restarlo con otro sin error de tz.

    Un datetime con zona horaria se convierte a UTC y se le quita la zona; uno sin
    zona se devuelve tal cual. Así dos marcas, aunque una traiga zona y otra no, se
    pueden comparar sin lanzar TypeError (la mezcla naive/aware es una condición de
    datos imperfectos que no debe romper el análisis).
    """
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _hours_between(a: datetime, b: datetime) -> float:
    """Diferencia absoluta en horas entre dos marcas de tiempo."""
    delta = _to_comparable(a) - _to_comparable(b)
    return abs(delta.total_seconds()) / 3600.0


def _regime_descriptor(source: Any) -> dict:
    """
    Descriptor de régimen de una lectura o evento: el subconjunto de REGIME_KEYS
    efectivamente declarado (valor no None). Un dict vacío significa "sin régimen
    declarado".
    """
    if not isinstance(source, dict):
        return {}
    descriptor = {}
    for key in REGIME_KEYS:
        value = source.get(key)
        if value is not None:
            descriptor[key] = value
    return descriptor


def _regime_key(descriptor: dict) -> tuple:
    """
    Clave hashable y estable de un descriptor de régimen, para agrupar y contar.
    Usa repr del valor para tolerar tipos no hashables sin perder el orden.
    """
    return tuple(sorted((key, repr(value)) for key, value in descriptor.items()))


def _most_common_regime(descriptors: Iterable[dict]) -> dict:
    """
    Régimen de referencia: el descriptor declarado más frecuente. Si no hay ninguno
    declarado, devuelve {} (sin referencia). Ante empate, conserva el primero visto.
    """
    counter: Counter = Counter()
    by_key: dict = {}
    for descriptor in descriptors:
        if not descriptor:
            continue
        key = _regime_key(descriptor)
        counter[key] += 1
        by_key.setdefault(key, descriptor)
    if not counter:
        return {}
    best_key, _ = counter.most_common(1)[0]
    return dict(by_key[best_key])


def _echo_event(event: dict) -> dict:
    """Copia los campos conocidos de un evento, conservando la descripción literal."""
    echoed = {}
    for key in ("timestamp", "type", "description"):
        if key in event:
            echoed[key] = event[key]
    return echoed


def _echo_equipment(equipment: dict) -> dict:
    """Copia los campos de contexto del equipo que se devuelven en el resultado."""
    echoed = {}
    for key in ("equipment_id", "type", "nominal_power_w", "operation_factor"):
        if key in equipment:
            echoed[key] = equipment[key]
    return echoed


def _is_maintenance_event(event: dict) -> bool:
    """True si el evento es de mantenimiento (por 'type' o bandera 'maintenance')."""
    etype = event.get("type")
    if isinstance(etype, str) and etype.strip().lower() in MAINTENANCE_TYPES:
        return True
    return bool(event.get("maintenance"))


# ============================================================
# API pública
# ============================================================

def comparison_group(reading: Any, equipment_id: Optional[str] = None) -> dict:
    """
    Devuelve el grupo de comparación de una lectura (Req 7.2): solo se comparan
    lecturas del mismo equipo, la misma magnitud y el mismo régimen operativo.

    Args:
        reading: Lectura (dict). Un valor no-dict se trata como lectura vacía.
        equipment_id: Identificador por defecto cuando la lectura no trae el suyo
            (el orquestador analiza un equipo por llamada).

    Returns:
        dict con:
        - 'equipment_id': identificador del equipo del grupo (o None)
        - 'magnitude': magnitud comparada (por defecto "power_w")
        - 'regime': descriptor de régimen declarado (dict; {} si no hay)
        - 'key': tupla hashable (equipment_id, magnitude, clave_de_régimen) que
          identifica el grupo; dos lecturas con la misma 'key' son comparables
    """
    source = reading if isinstance(reading, dict) else {}
    equipment = source.get("equipment_id", equipment_id)
    magnitude = source.get("magnitude", DEFAULT_MAGNITUDE)
    regime = _regime_descriptor(source)
    return {
        "equipment_id": equipment,
        "magnitude": magnitude,
        "regime": regime,
        "key": (equipment, magnitude, _regime_key(regime)),
    }


def compare_regime(current: Any, history: Any) -> dict:
    """
    Compara el régimen declarado de una lectura con el del grupo de referencia
    (Req 7.3, 7.4). Produce una pista, nunca una conclusión.

    - Si el régimen declarado de 'current' difiere del régimen de referencia del
      historial, sugiere la clasificación 'regime_change': la desviación es
      compatible con un cambio legítimo de condiciones (no solo una anomalía).
    - Si falta el régimen en la lectura o en el historial, marca el contexto como
      ambiguo en la calidad de datos: no puede descartarse un cambio legítimo.

    Args:
        current: Lectura a clasificar (dict).
        history: Lecturas de referencia del mismo equipo (iterable de dicts).

    Returns:
        dict con 'classification_hint' (HINT_REGIME_CHANGE o None), 'regime_changed'
        (bool), 'current_regime', 'reference_regime', 'evidence_level', 'basis'
        (fundamento legible) y 'data_quality' = {'declared_context', 'ambiguous',
        'reason'}.
    """
    current_regime = _regime_descriptor(current)
    history_items = list(history) if history else []
    declared_history = [_regime_descriptor(item) for item in history_items]
    reference_regime = _most_common_regime(declared_history)

    current_declared = bool(current_regime)
    reference_declared = bool(reference_regime)

    result = {
        "classification_hint": None,
        "regime_changed": False,
        "current_regime": current_regime,
        "reference_regime": reference_regime,
        "evidence_level": EVIDENCE_INSUFFICIENT,
        "basis": "",
        "data_quality": {
            "declared_context": current_declared or reference_declared,
            "ambiguous": False,
            "reason": "",
        },
    }

    if current_declared and reference_declared:
        if current_regime != reference_regime:
            result["regime_changed"] = True
            result["classification_hint"] = HINT_REGIME_CHANGE
            result["evidence_level"] = EVIDENCE_MEDIUM
            result["basis"] = (
                "El régimen declarado de la lectura difiere del régimen de referencia "
                "del equipo: la desviación es compatible con un cambio legítimo de "
                "condiciones, no necesariamente con una anomalía. Requiere revisión técnica."
            )
        else:
            result["evidence_level"] = EVIDENCE_LOW
            result["basis"] = (
                "El régimen declarado coincide con el de referencia: la comparación se "
                "hace entre lecturas del mismo régimen operativo."
            )
    else:
        missing = "la lectura" if not current_declared else "el historial de referencia"
        reason = (
            f"Sin régimen/estado/nivel de carga declarado en {missing}: una desviación "
            "no puede distinguirse de un cambio legítimo de condiciones."
        )
        result["data_quality"]["ambiguous"] = True
        result["data_quality"]["reason"] = reason
        result["basis"] = reason

    return result


def build_context(
    equipment: Any = None,
    readings: Any = None,
    events: Any = None,
    notes: Any = None,
    *,
    maintenance_window_hours: float = MAINTENANCE_PROXIMITY_HOURS,
) -> dict:
    """
    Construye el contexto operativo de una serie de lecturas de un equipo (Req 7).

    Reúne, como pistas con fundamento y nivel de evidencia: grupos de comparación
    (7.2), cambios de régimen declarados (7.3), eventos de mantenimiento cercanos,
    operación fuera del horario declarado, intensidad energética y temperatura
    ambiente cuando están disponibles, y las notas de la persona usuaria sin
    interpretarlas. Reporta la ambigüedad en la calidad de datos cuando no hay
    régimen declarado (7.4). No confirma causas.

    Args:
        equipment: Contexto del equipo (dict) con 'schedule', 'type', etc.
        readings: Serie de lecturas (iterable de dicts) en orden cronológico.
        events: Eventos operativos declarados (iterable de dicts), p. ej. mantenimiento.
        notes: Notas de la persona usuaria (str); se conservan literalmente.
        maintenance_window_hours: Ventana de cercanía evento-lectura, en horas.

    Returns:
        dict con 'equipment', 'groups', 'regime', 'maintenance', 'schedule',
        'energy_intensity', 'ambient', 'notes', 'hints' y 'data_quality'. Ver los
        ayudantes de cada sección para la forma exacta de cada campo.
    """
    equipment_dict = equipment if isinstance(equipment, dict) else {}
    reading_list = list(readings) if readings else []
    event_list = list(events) if events else []
    equipment_id = equipment_dict.get("equipment_id")

    groups = _build_groups(reading_list, equipment_id)
    regime_summary = _summarize_regimes(reading_list)
    maintenance = _match_maintenance(reading_list, event_list, maintenance_window_hours)
    schedule_result = _assess_schedule(equipment_dict.get("schedule"), reading_list)
    productivity = _assess_productivity(reading_list)
    ambient = _collect_ambient(reading_list)
    preserved_notes = notes if isinstance(notes, str) and notes.strip() else None

    hints = _collect_hints(regime_summary, maintenance, schedule_result, productivity)
    data_quality = _assess_data_quality(
        reading_list, regime_summary, schedule_result, productivity, ambient,
        maintenance, preserved_notes,
    )

    return {
        "equipment": _echo_equipment(equipment_dict),
        "groups": groups,
        "regime": regime_summary,
        "maintenance": maintenance,
        "schedule": schedule_result,
        "energy_intensity": productivity,
        "ambient": ambient,
        "notes": preserved_notes,
        "hints": hints,
        "data_quality": data_quality,
    }


# ============================================================
# Secciones de build_context
# ============================================================

def _build_groups(readings: list, equipment_id: Optional[str]) -> list:
    """Agrupa las lecturas por grupo de comparación (equipo, magnitud, régimen)."""
    buckets: dict = {}
    order: list = []
    for index, reading in enumerate(readings):
        group = comparison_group(reading, equipment_id)
        key = group["key"]
        if key not in buckets:
            buckets[key] = {
                "equipment_id": group["equipment_id"],
                "magnitude": group["magnitude"],
                "regime": group["regime"],
                "indices": [],
            }
            order.append(key)
        buckets[key]["indices"].append(index)
    groups = []
    for key in order:
        bucket = buckets[key]
        bucket["n"] = len(bucket["indices"])
        groups.append(bucket)
    return groups


def _summarize_regimes(readings: list) -> dict:
    """
    Resume el régimen de la serie frente a su régimen de referencia (el más
    frecuente). Marca cada lectura cuyo régimen declarado difiere del de referencia
    como pista 'regime_change' (Req 7.3).
    """
    descriptors = [
        (index, _regime_descriptor(reading))
        for index, reading in enumerate(readings)
        if isinstance(reading, dict)
    ]
    declared = [descriptor for _, descriptor in descriptors if descriptor]
    reference = _most_common_regime(declared)
    reference_declared = bool(reference)

    regime_changes = []
    declared_count = 0
    for index, descriptor in descriptors:
        if not descriptor:
            continue
        declared_count += 1
        if reference_declared and descriptor != reference:
            regime_changes.append({
                "index": index,
                "regime": descriptor,
                "classification_hint": HINT_REGIME_CHANGE,
                "evidence_level": EVIDENCE_MEDIUM,
                "basis": (
                    "El régimen declarado de esta lectura difiere del régimen de "
                    "referencia del equipo: una desviación aquí es compatible con un "
                    "cambio legítimo de condiciones."
                ),
            })

    return {
        "reference_regime": reference,
        "has_declared_regime": declared_count > 0,
        "declared_readings": declared_count,
        "total_readings": len(descriptors),
        "single_regime": reference_declared and declared_count > 0 and not regime_changes,
        "regime_changes": regime_changes,
    }


def _match_maintenance(readings: list, events: list, window_hours: float) -> list:
    """
    Correlaciona cada evento de mantenimiento con la lectura más cercana en el
    tiempo. Un evento dentro de la ventana es una explicación contextual candidata
    (pista, no causa demostrada).
    """
    reading_times = [
        (index, _parse_timestamp(reading.get("timestamp")))
        for index, reading in enumerate(readings)
        if isinstance(reading, dict)
    ]

    matches = []
    for event in events:
        if not isinstance(event, dict) or not _is_maintenance_event(event):
            continue
        event_dt = _parse_timestamp(event.get("timestamp"))
        if event_dt is None:
            matches.append({
                "event": _echo_event(event),
                "nearest_reading_index": None,
                "delta_hours": None,
                "within_window": False,
                "window_hours": window_hours,
                "classification_hint": HINT_MAINTENANCE,
                "evidence_level": EVIDENCE_INSUFFICIENT,
                "basis": (
                    "Evento de mantenimiento sin marca temporal válida: no puede "
                    "situarse respecto a las lecturas."
                ),
            })
            continue

        nearest_index = None
        nearest_delta = None
        for index, reading_dt in reading_times:
            if reading_dt is None:
                continue
            delta = _hours_between(event_dt, reading_dt)
            if nearest_delta is None or delta < nearest_delta:
                nearest_delta = delta
                nearest_index = index

        within = nearest_delta is not None and nearest_delta <= window_hours
        if nearest_delta is None:
            basis = (
                "Evento de mantenimiento declarado, pero ninguna lectura tiene marca "
                "temporal válida para situarlo."
            )
            evidence = EVIDENCE_INSUFFICIENT
        elif within:
            basis = (
                "Hay un evento de mantenimiento cercano a esta lectura: una desviación "
                "podría explicarse por la intervención. Es una explicación candidata, "
                "no una causa demostrada."
            )
            evidence = EVIDENCE_MEDIUM
        else:
            basis = (
                "El evento de mantenimiento más cercano queda fuera de la ventana de "
                "cercanía: su relación con las lecturas es débil."
            )
            evidence = EVIDENCE_LOW

        matches.append({
            "event": _echo_event(event),
            "nearest_reading_index": nearest_index,
            "delta_hours": nearest_delta,
            "within_window": within,
            "window_hours": window_hours,
            "classification_hint": HINT_MAINTENANCE,
            "evidence_level": evidence,
            "basis": basis,
        })
    return matches


def _is_off_hours(dt: datetime, start_hour: Any, end_hour: Any, days: Any) -> bool:
    """
    True si la marca de tiempo cae fuera del horario declarado, ya sea por día de
    la semana (si se declara 'days') o por hora (si se declaran 'start_hour' y
    'end_hour'). Una franja con start > end se interpreta como horario nocturno que
    cruza la medianoche.
    """
    if isinstance(days, (list, tuple)) and days:
        allowed = set()
        valid = True
        for day in days:
            if isinstance(day, bool) or not isinstance(day, int):
                valid = False
                break
            allowed.add(day)
        if valid and dt.weekday() not in allowed:
            return True

    if _is_number(start_hour) and _is_number(end_hour):
        start = int(start_hour)
        end = int(end_hour)
        hour = dt.hour
        if start <= end:
            in_window = start <= hour < end
        else:
            in_window = hour >= start or hour < end
        if not in_window:
            return True

    return False


def _assess_schedule(schedule: Any, readings: list) -> dict:
    """
    Compara el horario declarado con la hora/día de cada lectura. Sin horario
    declarado no se infiere nada (Req 7.1); con horario, las lecturas fuera de él
    son pistas de posible ineficiencia (no conclusiones).
    """
    if not isinstance(schedule, dict) or not schedule:
        return {
            "declared": False,
            "evaluated_readings": 0,
            "off_hours": [],
            "basis": "Sin horario declarado: no se infiere operación fuera de horario.",
        }

    start_hour = schedule.get("start_hour")
    end_hour = schedule.get("end_hour")
    days = schedule.get("days")

    off_hours = []
    evaluated = 0
    for index, reading in enumerate(readings):
        if not isinstance(reading, dict):
            continue
        dt = _parse_timestamp(reading.get("timestamp"))
        if dt is None:
            continue
        evaluated += 1
        if _is_off_hours(dt, start_hour, end_hour, days):
            off_hours.append({
                "index": index,
                "timestamp": reading.get("timestamp"),
                "hour": dt.hour,
                "weekday": dt.weekday(),
                "classification_hint": HINT_OFF_HOURS,
                "evidence_level": EVIDENCE_LOW,
                "basis": (
                    "La lectura cae fuera del horario declarado: es una pista de posible "
                    "ineficiencia (p. ej. equipo encendido fuera de turno), no una conclusión."
                ),
            })

    return {
        "declared": True,
        "schedule": {"start_hour": start_hour, "end_hour": end_hour, "days": days},
        "evaluated_readings": evaluated,
        "off_hours": off_hours,
    }


def _assess_productivity(readings: list) -> dict:
    """
    Calcula la intensidad energética (kWh por unidad producida) solo cuando la
    lectura trae producción (> 0), duración y potencia (Req 7.1). Si faltan, no se
    infiere nada. Reutiliza calc_energy del Calculation_Engine para la energía.
    """
    items = []
    for index, reading in enumerate(readings):
        if not isinstance(reading, dict):
            continue
        production = reading.get("production")
        duration = reading.get("duration_h")
        power = reading.get("power_w")
        if production is None or duration is None or power is None:
            continue
        try:
            production_value = ensure_finite(production, "La producción")
            power_value = ensure_finite(power, "La potencia")
            duration_value = ensure_finite(duration, "La duración")
            energy_kwh = calc_energy(power_value, duration_value)["result"]
        except ValueError:
            # Datos no válidos (negativos, NaN, inf): no se inventa intensidad.
            continue
        if production_value <= 0:
            continue
        items.append({
            "index": index,
            "energy_kwh": energy_kwh,
            "production": production_value,
            "production_unit": reading.get("production_unit"),
            "energy_intensity_kwh_per_unit": energy_kwh / production_value,
            "evidence_level": EVIDENCE_LOW,
            "basis": (
                "Intensidad energética (kWh por unidad producida) disponible porque hay "
                "producción y duración declaradas: es un contexto comparativo, no un diagnóstico."
            ),
        })

    if not items:
        return {
            "available": False,
            "items": [],
            "basis": "Sin actividad productiva declarada (o sin duración): no se infiere intensidad energética.",
        }
    return {"available": True, "items": items}


def _collect_ambient(readings: list) -> dict:
    """Recoge la temperatura ambiente solo de las lecturas que la declaran (Req 7.1)."""
    items = []
    for index, reading in enumerate(readings):
        if not isinstance(reading, dict):
            continue
        temp = reading.get("ambient_temp_c")
        if temp is None:
            continue
        try:
            temp_value = ensure_finite(temp, "La temperatura ambiente")
        except ValueError:
            continue
        items.append({"index": index, "ambient_temp_c": temp_value})

    if not items:
        return {
            "available": False,
            "items": [],
            "basis": "Sin temperatura ambiente declarada: no se infiere nada.",
        }
    return {"available": True, "items": items}


def _collect_hints(
    regime_summary: dict, maintenance: list, schedule_result: dict, productivity: dict
) -> list:
    """
    Reúne las pistas de clasificación de todas las secciones en una lista única y
    homogénea para la fusión (3.3). Cada pista trae 'kind', 'reading_index',
    'evidence_level', 'basis' y 'data'; ninguna confirma una causa.
    """
    hints = []

    for change in regime_summary["regime_changes"]:
        hints.append({
            "kind": HINT_REGIME_CHANGE,
            "reading_index": change["index"],
            "evidence_level": change["evidence_level"],
            "basis": change["basis"],
            "data": {
                "regime": change["regime"],
                "reference_regime": regime_summary["reference_regime"],
            },
        })

    for match in maintenance:
        if match["within_window"]:
            hints.append({
                "kind": HINT_MAINTENANCE,
                "reading_index": match["nearest_reading_index"],
                "evidence_level": match["evidence_level"],
                "basis": match["basis"],
                "data": {"event": match["event"], "delta_hours": match["delta_hours"]},
            })

    for off in schedule_result.get("off_hours", []):
        hints.append({
            "kind": HINT_OFF_HOURS,
            "reading_index": off["index"],
            "evidence_level": off["evidence_level"],
            "basis": off["basis"],
            "data": {"hour": off["hour"], "weekday": off["weekday"]},
        })

    if productivity.get("available"):
        for item in productivity["items"]:
            hints.append({
                "kind": HINT_ENERGY_INTENSITY,
                "reading_index": item["index"],
                "evidence_level": item["evidence_level"],
                "basis": item["basis"],
                "data": {
                    "energy_intensity_kwh_per_unit": item["energy_intensity_kwh_per_unit"],
                    "production_unit": item["production_unit"],
                },
            })

    return hints


def _count_invalid_timestamps(readings: list) -> int:
    """Cuenta las lecturas cuya marca de tiempo está presente pero no es interpretable."""
    count = 0
    for reading in readings:
        if not isinstance(reading, dict):
            continue
        timestamp = reading.get("timestamp")
        if timestamp is None:
            continue
        if _parse_timestamp(timestamp) is None:
            count += 1
    return count


def _assess_data_quality(
    readings: list,
    regime_summary: dict,
    schedule_result: dict,
    productivity: dict,
    ambient: dict,
    maintenance: list,
    notes: Optional[str],
) -> dict:
    """
    Evalúa la calidad y disponibilidad del contexto (Req 7.4). Marca el contexto
    como ambiguo cuando no hay régimen declarado: una desviación no puede
    distinguirse de un cambio legítimo. También señala marcas de tiempo inválidas.
    """
    available = []
    if regime_summary["has_declared_regime"]:
        available.append("regime")
    if schedule_result.get("declared"):
        available.append("schedule")
    if productivity.get("available"):
        available.append("production")
    if ambient.get("available"):
        available.append("ambient_temperature")
    if maintenance:
        available.append("maintenance_events")
    if notes:
        available.append("notes")

    ambiguous = not regime_summary["has_declared_regime"]
    invalid_timestamps = _count_invalid_timestamps(readings)

    flags = []
    warning = None
    warning_code = None
    if ambiguous:
        flags.append(CONTEXT_AMBIGUOUS)
        warning_code = CONTEXT_AMBIGUOUS
        warning = (
            "Sin régimen/estado/nivel de carga declarado: una desviación no puede "
            "distinguirse de un cambio legítimo de condiciones. El contexto es ambiguo."
        )
    if invalid_timestamps:
        flags.append(INVALID_TIMESTAMP)

    missing = [
        field
        for field in ("regime", "schedule", "production", "ambient_temperature")
        if field not in available
    ]

    return {
        "declared_context": bool(available),
        "ambiguous": ambiguous,
        "available_context": available,
        "missing_context": missing,
        "invalid_timestamps": invalid_timestamps,
        "flags": flags,
        "warning": warning,
        "warning_code": warning_code,
    }
