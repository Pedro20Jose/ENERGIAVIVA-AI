"""
Orquestador del EHDE (ENERGIAVIVA Hybrid Energy Discovery Engine), Req 5, 7.2, 9.2 y 10.

analyze(request) analiza las lecturas de UN equipo con el pipeline del diseño:

    1. Calidad de datos de la entrada: validación con EhdeAnalyzeRequest
       (app/models/schemas_ehde.py), marcas temporales, duraciones y cobertura de
       variables opcionales.
    2. Statistics_Module: summarize, robust_zscores, trend_slope y baseline, esta
       última sobre la serie completa y sobre cada grupo del mismo equipo, magnitud y
       régimen declarado (Req 7.2).
    3. Detectores sobre la MISMA serie: detect_zscore, detect_iqr y
       detect_isolation_forest del Anomaly_Detector (Isolation Forest con
       random_state=42 fijo en anomaly.py, Req 5.1 y 5.4) y el Z robusto; comparación
       de los índices marcados y desacuerdo entre métodos (Req 5.2 y 5.3).
    4. Physics_Module: assess_reading por lectura (Req 6).
    5. Context_Module: build_context con el contexto declarado (Req 7).
    6. Fusion_Module: fuse, que clasifica cada lectura con nivel de evidencia y
       trazabilidad (Req 8).
    7. Findings: las lecturas consecutivas con la misma clasificación forman un
       episodio, y cada episodio es un Finding con los campos de explicabilidad del
       Req 10.1 y textos bilingües {es, en} generados con plantillas (Req 10.3).

Reglas:
- Determinista: la misma entrada produce la misma salida. No hay azar fuera de la
  semilla fija de Isolation Forest, ni reloj, ni estado global, ni IA generativa.
- Ningún dato aceptado por el esquema lanza una excepción: los problemas de datos
  se informan en 'data_quality' y en 'limitations'. Las claves de peso que no son
  familias del Fusion_Module se ignoran y se informan; si todos los pesos efectivos
  son 0, el resultado es 'insufficient_information' (ninguna familia habilitada).
- Ningún hallazgo es una falla confirmada: 'confirmed_fault' es siempre False y
  'demonstrated_causes' siempre [], porque el análisis no recibe evidencia
  independiente (Req 8.7 y 10.2).
- Las causas se redactan como posibilidades e indican el dato que confirmaría cada
  hipótesis; las acciones son verificaciones. Las intervenciones eléctricas, en
  circuitos frigoríficos o en sistemas a presión llevan un aviso de personal
  cualificado.
- La salida es JSON estricto: sin NaN ni infinitos, solo dict, list, str, int,
  float, bool y None.
- Reglas de fusión (fusion.FUSION_RULES): el endpoint usa "corrected"; analyze(...,
  rules="original") reproduce la clasificación anterior a la revisión de la tarea
  12.1 para el experimento comparativo. Una condición persistente del equipo (factor
  de potencia bajo en más de la mitad de las lecturas) se informa una vez en
  'equipment_conditions', no como hallazgo de cada lectura.

La forma exacta de la salida se documenta en analyze().
"""

from __future__ import annotations

import inspect
import math
import unicodedata
from bisect import bisect_left, bisect_right
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import numpy as np

from app.models.schemas_ehde import AnalysisConfig, EhdeAnalyzeRequest, EhdeReading, EquipmentContext
from app.services.anomaly import detect_iqr, detect_isolation_forest, detect_zscore
from app.services.context import MAINTENANCE_PROXIMITY_HOURS, REGIME_KEYS, build_context
from app.services.fusion import (
    CLASSIFICATIONS,
    DEFAULT_FUSION_RULES,
    DEFAULT_WEIGHTS,
    EVIDENCE_LEVELS,
    FAMILIES,
    FINDING_CLASSIFICATIONS,
    FUSION_RULES,
    NO_FINDING,
    PERSISTENT_CONDITION_MIN_READINGS,
    fuse,
)
from app.services.physics import assess_reading
from app.services.statistics import (
    MIN_SAMPLES_BASELINE,
    ROBUST_Z_THRESHOLD,
    baseline,
    robust_zscores,
    summarize,
    trend_slope,
)

# ============================================================
# Constantes del orquestador
# ============================================================

EHDE_METHOD = "ehde"
EHDE_VERSION = "v7"
GENERATED_BY = "deterministic_rules"

# Métodos que se comparan sobre la serie (Req 5.2): los tres del Anomaly_Detector
# y el Z robusto del Statistics_Module. Solo entran en la comparación los que el
# Fusion_Module declara aplicables a la serie (data_quality.methods[m].applicable).
COMPARED_METHODS: tuple[str, ...] = ("zscore", "iqr", "robust_zscore", "isolation_forest")

# Mínimo de lecturas válidas del análisis híbrido cuando AnalysisConfig.min_samples
# es None: el mínimo de la línea base y del Z robusto del Statistics_Module (4). Con
# menos lecturas no hay comparación estadística posible y el resultado es
# 'insufficient_information'. Hipótesis configurable, no parámetro validado.
DEFAULT_MIN_SAMPLES = MIN_SAMPLES_BASELINE

# Máximo de Findings detallados por análisis: con más episodios se devuelven los de
# mayor evidencia y puntuación, y el resto queda en 'per_reading' (limitación
# FINDINGS_TRUNCATED). Acota el tamaño de la respuesta con MAX_READINGS lecturas.
MAX_FINDINGS = 200
# Eventos de mantenimiento derivados de maintenance_event = True (uno por racha de
# lecturas consecutivas) que se pasan al Context_Module.
MAX_SYNTHESIZED_MAINTENANCE_EVENTS = 100
# Eventos declarados que se listan como cercanos en cada Finding
MAX_EVENTS_PER_FINDING = 10
# Ventana de cercanía entre un evento declarado y un episodio, en h (la misma que
# usa el Context_Module para el mantenimiento).
EVENT_PROXIMITY_HOURS = MAINTENANCE_PROXIMITY_HOURS

# Magnitud analizada: la potencia medida de cada lectura
MAGNITUDE = "measured_power_w"
MAGNITUDE_UNIT = "W"

# Variables opcionales de EhdeReading cuya cobertura se informa en la calidad de datos
OPTIONAL_READING_FIELDS: tuple[str, ...] = (
    "active_power_w",
    "apparent_power_va",
    "peak_power_w",
    "current_a",
    "resistance_ohm",
    "useful_output_w",
    "operating_state",
    "load_level",
    "ambient_temperature_c",
    "maintenance_event",
    "notes",
)

# Tolerancia para comparar marcas temporales (huecos, solapes, equiespaciado)
_TIME_TOLERANCE = timedelta(seconds=1)

# Severidades del Physics_Module, de menor a mayor
_SEVERITY_RANK: dict[str, int] = {"none": 0, "info": 1, "warning": 2, "review_required": 3}


def _t(es: str, en: str) -> dict[str, str]:
    """Texto bilingüe {es, en}."""
    return {"es": es, "en": en}


# ============================================================
# Avisos y etiquetas bilingües
# ============================================================

NOTICE = _t(
    "Patrones inusuales que requieren revisión técnica, no fallas confirmadas.",
    "Unusual patterns that require technical review, not confirmed faults.",
)
FINDING_NOTICE = _t(
    "Patrón inusual que requiere revisión técnica; no es una falla confirmada.",
    "Unusual pattern that requires technical review; it is not a confirmed fault.",
)
INSUFFICIENT_NOTICE = _t(
    "Información insuficiente: no se emite ninguna conclusión.",
    "Insufficient information: no conclusion is issued.",
)
NO_FINDING_NOTICE = _t(
    "Sin hallazgos con la evidencia disponible; no certifica el funcionamiento correcto del equipo.",
    "No findings with the available evidence; this does not certify that the equipment works correctly.",
)
COUNT_NOTE = _t(
    "El número de métodos que coinciden es un recuento de evidencia, no una probabilidad de falla.",
    "The number of agreeing methods is an evidence count, not a probability of fault.",
)
DISAGREEMENT_DEFINITION = _t(
    "Desacuerdo: índices marcados por al menos uno de los métodos comparados pero no por todos "
    "(unión menos intersección, igual a la unión de las diferencias simétricas de cada par). Solo "
    "se comparan los métodos aplicables a la serie; con menos de dos no hay comparación.",
    "Disagreement: indices flagged by at least one of the compared methods but not by all of them "
    "(union minus intersection, equal to the union of the pairwise symmetric differences). Only the "
    "methods applicable to the series are compared; with fewer than two there is no comparison.",
)
WEIGHTS_NOTE = _t(
    "Los pesos de fusión son hipótesis de trabajo, no parámetros validados; solo importan sus "
    "proporciones y se renormalizan sobre las familias disponibles en cada lectura.",
    "Fusion weights are working hypotheses, not validated parameters; only their proportions "
    "matter and they are renormalised over the families available at each reading.",
)
TREND_NOTE = _t(
    "Pendiente de regresión lineal simple sobre el índice de lectura; supone lecturas equiespaciadas.",
    "Simple linear-regression slope over the reading index; it assumes equally spaced readings.",
)

CLASSIFICATION_LABELS: dict[str, dict[str, str]] = {
    "statistical_anomaly": _t("Anomalía estadística", "Statistical anomaly"),
    "physical_deviation": _t("Desviación física", "Physical deviation"),
    "operating_regime_change": _t("Cambio de régimen de operación", "Operating regime change"),
    "possible_inefficiency": _t("Posible ineficiencia", "Possible inefficiency"),
    "insufficient_information": _t("Información insuficiente", "Insufficient information"),
    NO_FINDING: _t("Sin hallazgo", "No finding"),
}
EVIDENCE_LABELS: dict[str, dict[str, str]] = {
    "insufficient": _t("insuficiente", "insufficient"),
    "low": _t("baja", "low"),
    "medium": _t("media", "medium"),
    "high": _t("alta", "high"),
}
FAMILY_LABELS: dict[str, dict[str, str]] = {
    "statistical": _t("estadística", "statistical"),
    "machine_learning": _t("aprendizaje automático", "machine learning"),
    "physical": _t("física", "physical"),
    "context": _t("contexto", "context"),
}
METHOD_LABELS: dict[str, dict[str, str]] = {
    "zscore": _t("Z-score", "Z-score"),
    "iqr": _t("IQR", "IQR"),
    "robust_zscore": _t("Z robusto", "robust Z"),
    "isolation_forest": _t("Isolation Forest", "Isolation Forest"),
    "physics": _t("criterio físico de sobrecarga", "physical overload criterion"),
    "physics_over_nominal": _t("sobrecarga frente a la nominal", "overload against nominal"),
    "physics_power_factor": _t("factor de potencia", "power factor"),
    "physics_load_level": _t("carga medida frente a la declarada", "measured against declared load"),
    "physics_efficiency": _t("eficiencia frente a su línea base", "efficiency against its baseline"),
    "context_regime": _t("régimen declarado", "declared regime"),
    "context_schedule": _t("horario declarado", "declared schedule"),
}
MAGNITUDE_LABEL = _t("Potencia medida", "Measured power")
BASIS_LABELS: dict[str, dict[str, str]] = {
    "regime_group": _t("línea base de su régimen declarado", "baseline of its declared regime"),
    "full_series": _t("línea base de la serie completa", "baseline of the full series"),
}

# Avisos de seguridad por tipo de intervención (Req 13.5 aplicado a las acciones)
SAFETY_NOTICES: dict[str, dict[str, str]] = {
    "electrical": _t(
        "Intervención eléctrica: debe realizarla personal cualificado, con el equipo "
        "desenergizado y bloqueado cuando corresponda.",
        "Electrical work: it must be carried out by qualified personnel, with the equipment "
        "de-energised and locked out where applicable.",
    ),
    "refrigerant": _t(
        "Intervención en el circuito frigorífico y eléctrica: debe realizarla personal "
        "cualificado y certificado para manipular refrigerantes.",
        "Refrigerant-circuit and electrical work: it must be carried out by qualified personnel "
        "certified to handle refrigerants.",
    ),
    "pressure": _t(
        "Intervención en un sistema a presión: debe realizarla personal cualificado, con el "
        "sistema despresurizado y bloqueado.",
        "Work on a pressurised system: it must be carried out by qualified personnel, with the "
        "system depressurised and locked out.",
    ),
}

# ============================================================
# Categorías de equipo para las plantillas de causas y acciones
# ============================================================

EQUIPMENT_CATEGORIES: tuple[str, ...] = (
    "compressor",
    "motor",
    "pump",
    "hvac",
    "refrigeration",
    "domestic_commercial",
    "generic",
)
CATEGORY_LABELS: dict[str, dict[str, str]] = {
    "compressor": _t("compresor", "compressor"),
    "motor": _t("motor", "motor"),
    "pump": _t("bomba", "pump"),
    "hvac": _t("climatización (HVAC)", "HVAC"),
    "refrigeration": _t("refrigeración", "refrigeration"),
    "domestic_commercial": _t("doméstico o comercial", "domestic or commercial"),
    "generic": _t("genérico", "generic"),
}
# Tipos completos (normalizados) que no se resuelven bien por palabras sueltas
_CATEGORY_ALIASES: dict[str, str] = {
    "heat_pump": "hvac",
    "bomba_de_calor": "hvac",
    "aire_acondicionado": "hvac",
    "air_conditioning": "hvac",
    "air_conditioner": "hvac",
    "camara_frigorifica": "refrigeration",
    "cold_room": "refrigeration",
    "water_heater": "domestic_commercial",
    "calentador_de_agua": "domestic_commercial",
    "termo_electrico": "domestic_commercial",
}
# Palabras clave por categoría, en orden de prioridad (un "compresor de
# refrigeración" es refrigeración; una "bomba de calor" se resuelve por alias).
_CATEGORY_KEYWORDS: tuple[tuple[str, frozenset[str]], ...] = (
    ("refrigeration", frozenset({
        "refrigeration", "refrigeracion", "refrigerador", "refrigerator", "fridge", "freezer",
        "congelador", "nevera", "frigorifico", "frigorifica",
    })),
    ("hvac", frozenset({
        "hvac", "climatizacion", "climatizador", "aircon", "chiller", "split", "rooftop",
        "calefaccion", "heating",
    })),
    ("compressor", frozenset({"compressor", "compresor"})),
    ("pump", frozenset({"pump", "bomba"})),
    ("motor", frozenset({"motor", "conveyor", "cinta", "fan", "ventilador", "blower", "soplante"})),
    ("domestic_commercial", frozenset({
        "lighting", "iluminacion", "light", "lights", "luminaria", "lamp", "lampara", "heater",
        "calentador", "termo", "appliance", "electrodomestico", "home", "household", "domestic",
        "domestico", "residential", "residencial", "commercial", "comercial", "shop", "store",
        "tienda", "comercio", "office", "oficina", "computer", "ordenador", "oven", "horno",
    })),
)


def _normalize_type(text: str) -> str:
    """Tipo en minúsculas, sin acentos y con '_' entre palabras ("Compresor de aire" → "compresor_de_aire")."""
    folded = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    for separator in ("-", "/", "."):
        folded = folded.replace(separator, " ")
    return "_".join(folded.lower().replace("_", " ").split())


def equipment_category(equipment_type: Any) -> str:
    """
    Categoría de plantilla de un tipo de equipo de texto libre (EquipmentContext.type).

    Returns:
        Una de EQUIPMENT_CATEGORIES; "generic" si el tipo no se reconoce.
    """
    if not isinstance(equipment_type, str) or not equipment_type.strip():
        return "generic"
    normalized = _normalize_type(equipment_type)
    if normalized in _CATEGORY_ALIASES:
        return _CATEGORY_ALIASES[normalized]
    tokens = set(normalized.split("_"))
    for category, keywords in _CATEGORY_KEYWORDS:
        if tokens & keywords:
            return category
    return "generic"


# ============================================================
# Catálogo de causas posibles y acciones sugeridas (plantillas deterministas)
# ============================================================

# Causa: código → (texto es, texto en, dato que la confirmaría es, en). Todas se
# redactan como posibilidades: ninguna es una causa demostrada (Req 10.2).
_CAUSES: dict[str, tuple[str, str, str, str]] = {
    "SA_MEASUREMENT": (
        "Posible error de medición, de registro o de transmisión del dato.",
        "Possible metering, logging or data-transmission error.",
        "Contrastar la lectura con el contador principal o con un registro independiente del mismo período.",
        "Cross-check the reading against the main meter or an independent log for the same period.",
    ),
    "SA_UNDECLARED_OPERATION": (
        "Posible cambio de operación no declarado (carga, producción, turno u horario).",
        "Possible undeclared change of operation (load, production, shift or schedule).",
        "Registros de producción y de turnos del período; si fue una operación legítima, declarar el "
        "régimen (operating_state) en las lecturas.",
        "Production and shift records for the period; if the operation was legitimate, declare the "
        "regime (operating_state) in the readings.",
    ),
    "SA_TRANSIENT": (
        "Posible transitorio (arranque, parada o pico breve de demanda) promediado en la lectura.",
        "Possible transient (start-up, stop or brief demand peak) averaged into the reading.",
        "Datos de mayor resolución temporal (por ejemplo, de 1 minuto) alrededor de la lectura.",
        "Higher-resolution data (for example, 1-minute data) around the reading.",
    ),
    "SA_LOW_CONSUMPTION": (
        "Posible parada, operación parcial o menor demanda durante la lectura.",
        "Possible stop, partial operation or lower demand during the reading.",
        "Registro de marcha y paro del equipo en el período.",
        "Run/stop log of the equipment for the period.",
    ),
    "CMP_AIR_DEMAND": (
        "Posible variación de la demanda de aire comprimido o fuga de aire.",
        "Possible change in compressed-air demand or an air leak.",
        "Caudal de aire y horas en carga y en vacío del controlador; prueba de fugas con la red sin consumo.",
        "Air flow and loaded/unloaded hours from the controller; leak test with the network at zero demand.",
    ),
    "MOT_MECHANICAL_LOAD": (
        "Posible variación de la carga mecánica accionada (atasco, rozamiento o cambio de proceso).",
        "Possible change in the driven mechanical load (jam, friction or process change).",
        "Corriente por fase, velocidad y par del motor en el período.",
        "Per-phase current, speed and torque of the motor for the period.",
    ),
    "PMP_HYDRAULIC_POINT": (
        "Posible cambio del punto de operación hidráulico (válvulas, filtros obstruidos o demanda de caudal).",
        "Possible change in the hydraulic operating point (valves, clogged filters or flow demand).",
        "Caudal y presiones de aspiración e impulsión frente a la curva de la bomba.",
        "Flow and suction/discharge pressures against the pump curve.",
    ),
    "HVAC_CONDITIONS": (
        "Posible cambio de la temperatura exterior, de la ocupación o de las consignas.",
        "Possible change in outdoor temperature, occupancy or setpoints.",
        "Temperatura exterior, ocupación y consignas del período.",
        "Outdoor temperature, occupancy and setpoints for the period.",
    ),
    "REF_THERMAL_LOAD": (
        "Posibles aperturas de puertas, entrada de producto o ciclo de desescarche.",
        "Possible door openings, product loading or a defrost cycle.",
        "Registro de desescarches y temperatura de la cámara o del mueble frigorífico.",
        "Defrost log and cold-room or display-case temperature.",
    ),
    "DOM_USAGE": (
        "Posible uso puntual de aparatos adicionales o cambio de hábitos de uso.",
        "Possible occasional use of extra appliances or a change in usage habits.",
        "Registro de uso u ocupación del período.",
        "Usage or occupancy log for the period.",
    ),
    "PD_OVERLOAD": (
        "Posible sobrecarga del equipo por encima de su potencia nominal.",
        "Possible overload of the equipment above its nominal power.",
        "Corriente por fase frente a la corriente nominal de placa y temperatura del equipo durante la lectura.",
        "Per-phase current against the nameplate current and the equipment temperature during the reading.",
    ),
    "PD_NOMINAL_DATA": (
        "Posible potencia nominal registrada incorrecta o equipo distinto del registrado.",
        "Possibly incorrect registered nominal power or a different equipment than the registered one.",
        "Placa de características del equipo instalado.",
        "Nameplate of the installed equipment.",
    ),
    "PD_METERING": (
        "Posible error de medición (transformador de corriente, escala o medidor compartido con otras cargas).",
        "Possible metering error (current transformer, scaling or a meter shared with other loads).",
        "Medición simultánea con un analizador de redes calibrado.",
        "Simultaneous measurement with a calibrated power analyser.",
    ),
    "PD_SUPPLY": (
        "Posible problema de alimentación (tensión baja o desequilibrio entre fases) que aumenta la corriente.",
        "Possible supply problem (low voltage or phase imbalance) that increases the current.",
        "Tensión por fase y desequilibrio durante la lectura.",
        "Per-phase voltage and imbalance during the reading.",
    ),
    "CMP_PRESSURE": (
        "Posible presión de trabajo superior a la de diseño, filtros o separador obstruidos o "
        "refrigeración deficiente del compresor.",
        "Possible working pressure above design, clogged filters or separator, or poor compressor cooling.",
        "Presión de descarga, presión diferencial de los filtros y temperatura de descarga.",
        "Discharge pressure, filter differential pressure and discharge temperature.",
    ),
    "MOT_MECHANICAL_CONDITION": (
        "Posible sobrecarga mecánica, rodamientos dañados o desalineación.",
        "Possible mechanical overload, damaged bearings or misalignment.",
        "Vibraciones, temperatura de los rodamientos y corriente por fase.",
        "Vibration, bearing temperature and per-phase current.",
    ),
    "PMP_OFF_DESIGN": (
        "Posible operación fuera del punto de diseño (caudal excesivo), rodete dañado u obstrucción.",
        "Possible operation away from the design point (excess flow), a damaged impeller or an obstruction.",
        "Caudal y altura frente a la curva de la bomba.",
        "Flow and head against the pump curve.",
    ),
    "HVAC_HEAT_REJECTION": (
        "Posible condensador sucio, carga de refrigerante incorrecta o temperatura exterior extrema.",
        "Possible dirty condenser, incorrect refrigerant charge or extreme outdoor temperature.",
        "Presiones de alta y de baja del circuito y temperatura exterior.",
        "High- and low-side circuit pressures and outdoor temperature.",
    ),
    "REF_HEAT_REJECTION": (
        "Posible condensador sucio, exceso de carga térmica o desescarche fallido.",
        "Possible dirty condenser, excess thermal load or a failed defrost.",
        "Presión de condensación y temperatura de la cámara.",
        "Condensing pressure and cold-room temperature.",
    ),
    "DOM_EXTRA_LOADS": (
        "Posibles cargas adicionales conectadas al mismo circuito o medidor.",
        "Possible extra loads connected to the same circuit or meter.",
        "Inventario de las cargas del circuito medido.",
        "Inventory of the loads on the metered circuit.",
    ),
    "RC_DECLARED_REGIME": (
        "Posible efecto del cambio de régimen declarado en las lecturas: explicación compatible, no demostrada.",
        "Possible effect of the regime change declared in the readings: a compatible explanation, not a "
        "demonstrated one.",
        "Registro del cambio declarado (inicio, fin y condiciones de operación).",
        "Record of the declared change (start, end and operating conditions).",
    ),
    "RC_MASKED_DEVIATION": (
        "Posible desviación adicional enmascarada por el cambio de régimen.",
        "Possible additional deviation masked by the regime change.",
        "Comparación con lecturas anteriores del mismo régimen.",
        "Comparison with earlier readings of the same regime.",
    ),
    "PI_LOW_POWER_FACTOR": (
        "Posible carga inductiva sin compensación suficiente o batería de condensadores fuera de servicio.",
        "Possible inductive load without enough compensation or a capacitor bank out of service.",
        "Potencia reactiva, armónicos y estado de la batería de condensadores.",
        "Reactive power, harmonics and condition of the capacitor bank.",
    ),
    "PI_LOW_LOAD_POWER_FACTOR": (
        "Posible operación a baja carga, que reduce el factor de potencia de los motores.",
        "Possible low-load operation, which lowers the power factor of motors.",
        "Nivel de carga del motor (corriente frente a la nominal) en el período.",
        "Motor load level (current against nominal) for the period.",
    ),
    "PI_EFFICIENCY_LOSS": (
        "Posible pérdida de eficiencia (desgaste, suciedad o rozamiento): más potencia de la esperada para "
        "la carga declarada.",
        "Possible efficiency loss (wear, fouling or friction): more power than expected for the declared load.",
        "Medición de la salida útil (caudal, presión o producción) junto con la potencia.",
        "Measurement of the useful output (flow, pressure or production) together with power.",
    ),
    "PI_EFFICIENCY_DROP": (
        "Posible pérdida de eficiencia (desgaste, suciedad, rozamiento o cambio del punto de operación): la "
        "eficiencia medida (P_útil / P_entrada) queda por debajo de la línea base del propio equipo.",
        "Possible efficiency loss (wear, fouling, friction or a change of operating point): the measured "
        "efficiency (useful output / input power) falls below the equipment's own baseline.",
        "Medición independiente de la salida útil y de la potencia de entrada, comparada con la curva del "
        "fabricante y con lecturas anteriores del mismo régimen.",
        "Independent measurement of the useful output and the input power, compared with the manufacturer's "
        "curve and with earlier readings of the same regime.",
    ),
    "PI_DECLARED_LOAD": (
        "Posible nivel de carga declarado inexacto.",
        "Possibly inaccurate declared load level.",
        "Registro del proceso que fija la carga real.",
        "Process record that sets the actual load.",
    ),
    "PI_OFF_HOURS": (
        "Posible equipo en marcha fuera del horario declarado (olvido, temporizador o programación incorrecta).",
        "Possible equipment running outside the declared schedule (left on, timer or wrong programming).",
        "Registro real de marcha (temporizador, BMS o controlador) en esas horas.",
        "Actual run log (timer, BMS or controller) for those hours.",
    ),
    "PI_SCHEDULE_OUTDATED": (
        "Posible horario declarado incompleto o desactualizado.",
        "Possibly incomplete or outdated declared schedule.",
        "Horario de operación vigente de la instalación.",
        "Current operating schedule of the site.",
    ),
    "PI_CMP_LEAK": (
        "Posible fuga de aire comprimido que obliga al compresor a funcionar sin demanda.",
        "Possible compressed-air leak forcing the compressor to run without demand.",
        "Prueba de fugas fuera de horario con todos los consumos cerrados.",
        "Off-hours leak test with all air consumers closed.",
    ),
    "PI_STANDBY_LOADS": (
        "Posibles consumos en espera o equipos que no se apagan al cierre.",
        "Possible standby consumption or equipment not switched off at closing time.",
        "Recorrido de cierre o medición del consumo base fuera de horario.",
        "Closing walk-through or measurement of the off-hours base load.",
    ),
    "CTX_MAINTENANCE": (
        "Posible efecto de la intervención de mantenimiento declarada cerca del episodio.",
        "Possible effect of the maintenance declared near the episode.",
        "Parte de trabajo del mantenimiento (qué se hizo, cuándo empezó y cuándo terminó).",
        "Maintenance work order (what was done, when it started and when it ended).",
    ),
    "CTX_DECLARED_EVENT": (
        "Posible relación con un evento declarado cerca del episodio.",
        "Possible relation to an event declared near the episode.",
        "Detalle del evento y si cambió las condiciones de operación; en ese caso, declararlo en "
        "operating_state o load_level de las lecturas.",
        "Details of the event and whether it changed the operating conditions; if so, declare it in the "
        "readings' operating_state or load_level.",
    ),
}

# Acción: código → (texto es, texto en, tipo de intervención peligrosa o None).
# El tipo selecciona el aviso de SAFETY_NOTICES (personal cualificado).
_ACTIONS: dict[str, tuple[str, str, str | None]] = {
    "ACT_VERIFY_READING": (
        "Verificar la lectura frente al contador o a un registro independiente.",
        "Verify the reading against the meter or an independent log.",
        None,
    ),
    "ACT_REVIEW_OPERATION_LOG": (
        "Revisar el registro de operación del período y, si fue una operación legítima, declarar el "
        "régimen en las lecturas.",
        "Review the operation log for the period and, if the operation was legitimate, declare the "
        "regime in the readings.",
        None,
    ),
    "ACT_HIGHER_RESOLUTION": (
        "Si el patrón se repite, registrar datos con mayor resolución temporal para caracterizarlo.",
        "If the pattern repeats, log higher-resolution data to characterise it.",
        None,
    ),
    "ACT_CMP_LEAK_TEST": (
        "Verificar fugas de aire (detector ultrasónico o prueba de caída de presión con la red sin consumo).",
        "Check for air leaks (ultrasonic detector or pressure-decay test with the network at zero demand).",
        "pressure",
    ),
    "ACT_MOT_CHECK_DRIVEN_LOAD": (
        "Verificar la carga accionada y el estado mecánico de la transmisión.",
        "Check the driven load and the mechanical condition of the transmission.",
        "electrical",
    ),
    "ACT_PMP_CHECK_HYDRAULICS": (
        "Verificar válvulas, filtros y el punto de operación de la bomba.",
        "Check valves, filters and the pump operating point.",
        None,
    ),
    "ACT_HVAC_CHECK_SETPOINTS": (
        "Verificar consignas, horarios y la temperatura exterior registrada.",
        "Check setpoints, schedules and the recorded outdoor temperature.",
        None,
    ),
    "ACT_REF_CHECK_DOORS_DEFROST": (
        "Verificar el cierre de puertas, la carga de producto y la programación de desescarches.",
        "Check door closing, product loading and the defrost schedule.",
        None,
    ),
    "ACT_DOM_CHECK_USAGE": (
        "Verificar qué aparatos estaban en uso durante el período.",
        "Check which appliances were in use during the period.",
        None,
    ),
    "ACT_CHECK_NAMEPLATE": (
        "Verificar la placa de características y la potencia nominal registrada.",
        "Check the nameplate and the registered nominal power.",
        None,
    ),
    "ACT_MEASURE_ELECTRICAL": (
        "Medir corriente, tensión y factor de potencia con un analizador de redes calibrado.",
        "Measure current, voltage and power factor with a calibrated power analyser.",
        "electrical",
    ),
    "ACT_THERMAL_INSPECTION": (
        "Verificar el estado térmico del equipo y de su cuadro (termografía) y el ajuste de las protecciones.",
        "Check the thermal condition of the equipment and its panel (thermography) and the protection settings.",
        "electrical",
    ),
    "ACT_PLAN_TECHNICAL_REVIEW": (
        "Si la desviación se repite, programar una revisión técnica antes de seguir operando por encima "
        "de la nominal.",
        "If the deviation repeats, schedule a technical review before operating above nominal again.",
        None,
    ),
    "ACT_CMP_CHECK_PRESSURE": (
        "Verificar la presión de consigna y el estado de filtros y separador.",
        "Check the pressure setpoint and the condition of filters and separator.",
        "pressure",
    ),
    "ACT_MOT_CHECK_MECHANICS": (
        "Verificar rodamientos, alineación y la carga accionada.",
        "Check bearings, alignment and the driven load.",
        "electrical",
    ),
    "ACT_PMP_CHECK_OPERATING_POINT": (
        "Verificar el punto de operación frente a la curva de la bomba y el estado del rodete.",
        "Check the operating point against the pump curve and the impeller condition.",
        "electrical",
    ),
    "ACT_HVAC_CHECK_CONDENSER": (
        "Verificar la limpieza del condensador y la carga de refrigerante.",
        "Check condenser cleanliness and refrigerant charge.",
        "refrigerant",
    ),
    "ACT_REF_CHECK_CONDENSER": (
        "Verificar la limpieza del condensador, la carga térmica y los ciclos de desescarche.",
        "Check condenser cleanliness, thermal load and defrost cycles.",
        "refrigerant",
    ),
    "ACT_DOM_CHECK_CIRCUIT": (
        "Verificar qué cargas comparten el circuito o el medidor.",
        "Check which loads share the circuit or the meter.",
        "electrical",
    ),
    "ACT_CONFIRM_REGIME": (
        "Verificar que el régimen y el período declarados coinciden con la operación real.",
        "Check that the declared regime and period match the actual operation.",
        None,
    ),
    "ACT_REGIME_BASELINE": (
        "Acumular lecturas del nuevo régimen para estimar su propia línea base.",
        "Collect readings of the new regime to estimate its own baseline.",
        None,
    ),
    "ACT_REVIEW_IF_UNEXPLAINED": (
        "Si el régimen declarado no explica la magnitud observada, revisar el episodio como anomalía estadística.",
        "If the declared regime does not explain the observed magnitude, review the episode as a "
        "statistical anomaly.",
        None,
    ),
    "ACT_PF_COMPENSATION": (
        "Evaluar la compensación de energía reactiva (batería de condensadores o filtro) y el estado de "
        "la existente.",
        "Assess reactive-power compensation (capacitor bank or filter) and the condition of any existing one.",
        "electrical",
    ),
    "ACT_PF_TARIFF": (
        "Verificar en la factura si se penaliza la energía reactiva.",
        "Check the bill for reactive-energy penalties.",
        None,
    ),
    "ACT_MEASURE_OUTPUT": (
        "Medir la salida útil (caudal, presión o producción) para estimar la eficiencia real.",
        "Measure the useful output (flow, pressure or production) to estimate the actual efficiency.",
        None,
    ),
    "ACT_VERIFY_DECLARED_LOAD": (
        "Verificar el nivel de carga declarado en las lecturas.",
        "Check the load level declared in the readings.",
        None,
    ),
    "ACT_CHECK_TIMERS": (
        "Revisar la programación de temporizadores, BMS o controladores.",
        "Review the programming of timers, BMS or controllers.",
        None,
    ),
    "ACT_UPDATE_SCHEDULE": (
        "Verificar que el horario declarado del equipo está actualizado.",
        "Check that the equipment's declared schedule is up to date.",
        None,
    ),
    "ACT_MORE_READINGS": (
        "Registrar más lecturas del equipo: al menos {min_samples} para el análisis híbrido y 10 para "
        "Isolation Forest.",
        "Log more readings of the equipment: at least {min_samples} for the hybrid analysis and 10 for "
        "Isolation Forest.",
        None,
    ),
    "ACT_DECLARE_CONTEXT": (
        "Declarar el régimen de operación, el horario y los eventos para distinguir cambios legítimos.",
        "Declare the operating regime, schedule and events to tell legitimate changes apart.",
        None,
    ),
    "ACT_ADD_PHYSICAL_VARIABLES": (
        "Registrar, cuando estén disponibles, variables físicas (potencia activa y aparente, corriente, "
        "salida útil).",
        "Record physical variables when available (active and apparent power, current, useful output).",
        None,
    ),
}

# Selección por clasificación (causas y acciones generales)
_BASE_CAUSES: dict[str, tuple[str, ...]] = {
    "statistical_anomaly": ("SA_MEASUREMENT", "SA_UNDECLARED_OPERATION", "SA_TRANSIENT"),
    "physical_deviation": ("PD_OVERLOAD", "PD_NOMINAL_DATA", "PD_METERING", "PD_SUPPLY"),
    "operating_regime_change": ("RC_DECLARED_REGIME", "RC_MASKED_DEVIATION"),
    "possible_inefficiency": (),
    "insufficient_information": (),
}
# Anomalía estadística por debajo del valor esperado
_BELOW_EXPECTED_CAUSES: tuple[str, ...] = ("SA_MEASUREMENT", "SA_LOW_CONSUMPTION", "SA_UNDECLARED_OPERATION")
_BASE_ACTIONS: dict[str, tuple[str, ...]] = {
    "statistical_anomaly": ("ACT_VERIFY_READING", "ACT_REVIEW_OPERATION_LOG", "ACT_HIGHER_RESOLUTION"),
    "physical_deviation": (
        "ACT_CHECK_NAMEPLATE", "ACT_MEASURE_ELECTRICAL", "ACT_THERMAL_INSPECTION", "ACT_PLAN_TECHNICAL_REVIEW",
    ),
    "operating_regime_change": ("ACT_CONFIRM_REGIME", "ACT_REGIME_BASELINE", "ACT_REVIEW_IF_UNEXPLAINED"),
    "possible_inefficiency": (),
    "insufficient_information": ("ACT_MORE_READINGS", "ACT_DECLARE_CONTEXT", "ACT_ADD_PHYSICAL_VARIABLES"),
}
# Selección por clasificación y categoría de equipo
_CATEGORY_CAUSES: dict[str, dict[str, tuple[str, ...]]] = {
    "statistical_anomaly": {
        "compressor": ("CMP_AIR_DEMAND",),
        "motor": ("MOT_MECHANICAL_LOAD",),
        "pump": ("PMP_HYDRAULIC_POINT",),
        "hvac": ("HVAC_CONDITIONS",),
        "refrigeration": ("REF_THERMAL_LOAD",),
        "domestic_commercial": ("DOM_USAGE",),
    },
    "physical_deviation": {
        "compressor": ("CMP_PRESSURE",),
        "motor": ("MOT_MECHANICAL_CONDITION",),
        "pump": ("PMP_OFF_DESIGN",),
        "hvac": ("HVAC_HEAT_REJECTION",),
        "refrigeration": ("REF_HEAT_REJECTION",),
        "domestic_commercial": ("DOM_EXTRA_LOADS",),
    },
}
_CATEGORY_ACTIONS: dict[str, dict[str, tuple[str, ...]]] = {
    "statistical_anomaly": {
        "compressor": ("ACT_CMP_LEAK_TEST",),
        "motor": ("ACT_MOT_CHECK_DRIVEN_LOAD",),
        "pump": ("ACT_PMP_CHECK_HYDRAULICS",),
        "hvac": ("ACT_HVAC_CHECK_SETPOINTS",),
        "refrigeration": ("ACT_REF_CHECK_DOORS_DEFROST",),
        "domestic_commercial": ("ACT_DOM_CHECK_USAGE",),
    },
    "physical_deviation": {
        "compressor": ("ACT_CMP_CHECK_PRESSURE",),
        "motor": ("ACT_MOT_CHECK_MECHANICS",),
        "pump": ("ACT_PMP_CHECK_OPERATING_POINT",),
        "hvac": ("ACT_HVAC_CHECK_CONDENSER",),
        "refrigeration": ("ACT_REF_CHECK_CONDENSER",),
        "domestic_commercial": ("ACT_DOM_CHECK_CIRCUIT",),
    },
}
# Selección por indicador de posible ineficiencia (códigos de fusion.indicators)
_INDICATOR_CAUSES: dict[str, tuple[str, ...]] = {
    "LOW_POWER_FACTOR": ("PI_LOW_POWER_FACTOR",),
    "LOAD_LEVEL_MISMATCH": ("PI_EFFICIENCY_LOSS", "PI_DECLARED_LOAD"),
    "EFFICIENCY_BELOW_BASELINE": ("PI_EFFICIENCY_DROP",),
    "off_hours_operation": ("PI_OFF_HOURS", "PI_SCHEDULE_OUTDATED"),
}
_INDICATOR_ACTIONS: dict[str, tuple[str, ...]] = {
    "LOW_POWER_FACTOR": ("ACT_PF_COMPENSATION", "ACT_PF_TARIFF"),
    "LOAD_LEVEL_MISMATCH": ("ACT_MEASURE_OUTPUT", "ACT_VERIFY_DECLARED_LOAD"),
    "EFFICIENCY_BELOW_BASELINE": ("ACT_MEASURE_OUTPUT",),
    "off_hours_operation": ("ACT_CHECK_TIMERS", "ACT_UPDATE_SCHEDULE"),
}
_INDICATOR_CATEGORY_CAUSES: dict[tuple[str, str], tuple[str, ...]] = {
    ("LOW_POWER_FACTOR", "motor"): ("PI_LOW_LOAD_POWER_FACTOR",),
    ("LOW_POWER_FACTOR", "pump"): ("PI_LOW_LOAD_POWER_FACTOR",),
    ("LOW_POWER_FACTOR", "compressor"): ("PI_LOW_LOAD_POWER_FACTOR",),
    ("EFFICIENCY_BELOW_BASELINE", "pump"): ("PMP_OFF_DESIGN",),
    ("off_hours_operation", "compressor"): ("PI_CMP_LEAK",),
    ("off_hours_operation", "domestic_commercial"): ("PI_STANDBY_LOADS",),
}
_INDICATOR_CATEGORY_ACTIONS: dict[tuple[str, str], tuple[str, ...]] = {
    ("EFFICIENCY_BELOW_BASELINE", "pump"): ("ACT_PMP_CHECK_OPERATING_POINT",),
    ("off_hours_operation", "compressor"): ("ACT_CMP_LEAK_TEST",),
}
# Indicadores de posible ineficiencia, en el orden en que se explican.
# EFFICIENCY_BELOW_BASELINE solo aparece con las reglas de fusión "corrected".
INEFFICIENCY_INDICATORS: tuple[str, ...] = (
    "LOW_POWER_FACTOR", "LOAD_LEVEL_MISMATCH", "EFFICIENCY_BELOW_BASELINE", "off_hours_operation",
)

# Condiciones persistentes del equipo (fusion 'series_conditions'): se informan a nivel
# de equipo en 'equipment_conditions', no como hallazgos de cada lectura.
EQUIPMENT_CONDITION_LABELS: dict[str, dict[str, str]] = {
    "PERSISTENT_LOW_POWER_FACTOR": _t("Factor de potencia bajo persistente", "Persistent low power factor"),
}
EQUIPMENT_CONDITION_RULE = _t(
    f"Más de la mitad de las lecturas con factor de potencia calculable (al menos "
    f"{PERSISTENT_CONDITION_MIN_READINGS}) lo tienen por debajo del umbral: es el estado habitual del equipo, no "
    "una desviación de cada lectura. Convención, no parámetro calibrado.",
    f"More than half of the readings with a computable power factor (at least "
    f"{PERSISTENT_CONDITION_MIN_READINGS}) are below the threshold: it is the equipment's usual state, not a "
    "deviation of each reading. A convention, not a calibrated parameter.",
)


def _unique(codes: list[str]) -> list[str]:
    """Códigos sin repetir, en el orden de su primera aparición."""
    seen: set[str] = set()
    ordered = []
    for code in codes:
        if code not in seen:
            seen.add(code)
            ordered.append(code)
    return ordered


def _cause(code: str) -> dict:
    """Causa posible del catálogo: texto y dato que la confirmaría."""
    es, en, confirm_es, confirm_en = _CAUSES[code]
    return {"code": code, "text": _t(es, en), "confirming_data": _t(confirm_es, confirm_en)}


def _action(code: str, min_samples: int) -> dict:
    """Acción sugerida del catálogo, con su aviso de personal cualificado si corresponde."""
    es, en, hazard = _ACTIONS[code]
    if code == "ACT_MORE_READINGS":
        es, en = es.format(min_samples=min_samples), en.format(min_samples=min_samples)
    return {
        "code": code,
        "text": _t(es, en),
        "requires_qualified_personnel": hazard is not None,
        "hazard": hazard,
        "safety_notice": None if hazard is None else dict(SAFETY_NOTICES[hazard]),
    }


def possible_causes(
    classification: str,
    category: str,
    *,
    indicators: tuple[str, ...] | list[str] = (),
    direction: str | None = None,
    maintenance_nearby: bool = False,
    declared_event_nearby: bool = False,
) -> list[dict]:
    """
    Causas posibles de un Finding según su clasificación, la categoría del equipo,
    los indicadores de posible ineficiencia y el contexto cercano. Deterministas.

    Returns:
        Lista de {'code', 'text' {es, en}, 'confirming_data' {es, en}}; vacía para
        'insufficient_information' (sin evidencia no se formulan hipótesis).
    """
    if classification == "insufficient_information":
        return []
    if classification == "statistical_anomaly" and direction == "below":
        codes = list(_BELOW_EXPECTED_CAUSES)
    else:
        codes = list(_BASE_CAUSES.get(classification, ()))
    codes += _CATEGORY_CAUSES.get(classification, {}).get(category, ())
    if classification == "possible_inefficiency":
        for indicator in INEFFICIENCY_INDICATORS:
            if indicator in indicators:
                codes += _INDICATOR_CAUSES[indicator]
                codes += _INDICATOR_CATEGORY_CAUSES.get((indicator, category), ())
    if maintenance_nearby:
        codes.append("CTX_MAINTENANCE")
    if declared_event_nearby:
        codes.append("CTX_DECLARED_EVENT")
    return [_cause(code) for code in _unique(codes)]


def suggested_actions(
    classification: str,
    category: str,
    *,
    indicators: tuple[str, ...] | list[str] = (),
    min_samples: int = DEFAULT_MIN_SAMPLES,
) -> list[dict]:
    """
    Acciones sugeridas de un Finding según su clasificación, la categoría del equipo y
    los indicadores de posible ineficiencia. Deterministas; nunca ejecutan cambios.

    Returns:
        Lista de {'code', 'text' {es, en}, 'requires_qualified_personnel', 'hazard',
        'safety_notice' ({es, en} o None)}.
    """
    codes = list(_BASE_ACTIONS.get(classification, ()))
    codes += _CATEGORY_ACTIONS.get(classification, {}).get(category, ())
    if classification == "possible_inefficiency":
        for indicator in INEFFICIENCY_INDICATORS:
            if indicator in indicators:
                codes += _INDICATOR_ACTIONS[indicator]
                codes += _INDICATOR_CATEGORY_ACTIONS.get((indicator, category), ())
    return [_action(code, min_samples) for code in _unique(codes)]


def equipment_conditions(
    series_conditions: Mapping[str, Any] | None, category: str, *, min_samples: int = DEFAULT_MIN_SAMPLES
) -> list[dict]:
    """
    Condiciones persistentes del equipo a partir de fusion 'series_conditions'.

    Una condición persistente (hoy solo el factor de potencia bajo en más de la mitad
    de las lecturas) es un hallazgo a nivel de equipo: requiere revisión técnica, pero
    no es una anomalía de cada lectura, así que no genera Findings por lectura.

    Returns:
        Lista de {'code', 'scope' ("equipment"), 'label' {es, en}, 'summary' {es, en},
        'readings_evaluated', 'readings_affected', 'share', 'median_power_factor',
        'low_power_factor_threshold', 'rule' {es, en}, 'possible_causes',
        'suggested_actions', 'demonstrated_causes' ([]), 'requires_technical_review'
        (True), 'confirmed_fault' (False), 'notice' {es, en}}; vacía si no hay ninguna.
    """
    power_factor = (series_conditions or {}).get("low_power_factor") or {}
    if not power_factor.get("persistent"):
        return []
    evaluated, affected = power_factor["readings_evaluated"], power_factor["readings_low"]
    median = _finite(power_factor.get("median_power_factor"))
    threshold = _finite(power_factor.get("low_power_factor_threshold"))
    median_es = f"; mediana {median:.3f}" if median is not None else ""
    median_en = f"; median {median:.3f}" if median is not None else ""
    threshold_text = f"{threshold:.2f}" if threshold is not None else "-"
    causes = list(_INDICATOR_CAUSES["LOW_POWER_FACTOR"])
    causes += _INDICATOR_CATEGORY_CAUSES.get(("LOW_POWER_FACTOR", category), ())
    actions = list(_INDICATOR_ACTIONS["LOW_POWER_FACTOR"])
    actions += _INDICATOR_CATEGORY_ACTIONS.get(("LOW_POWER_FACTOR", category), ())
    code = power_factor["code"]
    return [{
        "code": code,
        "scope": "equipment",
        "label": dict(EQUIPMENT_CONDITION_LABELS[code]),
        "summary": _t(
            f"Condición persistente del equipo: factor de potencia por debajo del umbral {threshold_text} "
            f"(hipótesis) en {affected} de {evaluated} lecturas con factor de potencia calculable{median_es}. Se "
            "informa a nivel de equipo y no como anomalía de cada lectura. Requiere revisión técnica; no es una "
            "falla confirmada.",
            f"Persistent equipment condition: power factor below the {threshold_text} threshold (hypothesis) in "
            f"{affected} of {evaluated} readings with a computable power factor{median_en}. It is reported at "
            "equipment level, not as an anomaly of each reading. It requires technical review; it is not a "
            "confirmed fault.",
        ),
        "readings_evaluated": evaluated,
        "readings_affected": affected,
        "share": power_factor.get("share_low"),
        "median_power_factor": median,
        "low_power_factor_threshold": threshold,
        "rule": dict(EQUIPMENT_CONDITION_RULE),
        "possible_causes": [_cause(item) for item in _unique(causes)],
        "suggested_actions": [_action(item, min_samples) for item in _unique(actions)],
        "demonstrated_causes": [],
        "requires_technical_review": True,
        "confirmed_fault": False,
        "notice": dict(FINDING_NOTICE),
    }]


# ============================================================
# Utilidades de formato y salida
# ============================================================

def _json_safe(value: Any) -> Any:
    """
    Copia profunda apta para JSON estricto: los float no finitos pasan a None, las
    tuplas a listas, los conjuntos a listas ordenadas, los escalares de NumPy a tipos
    nativos y las fechas a ISO 8601. Reconstruye cada contenedor, así que la salida
    nunca comparte objetos con las constantes del módulo.
    """
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, float):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, int):
        return int(value)
    if isinstance(value, np.generic):
        return _json_safe(value.item())
    if isinstance(value, Mapping):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if isinstance(value, (set, frozenset)):
        return [_json_safe(item) for item in sorted(value)]
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _finite(value: Any) -> float | None:
    """El valor como float si es un número finito (no bool); si no, None."""
    if isinstance(value, bool) or not isinstance(value, (int, float, np.integer, np.floating)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _w(value: float) -> str:
    """Potencia en W con un decimal, para los textos."""
    return f"{value:.1f} W"


def _pct(value: float) -> str:
    """Porcentaje con signo y un decimal, para los textos."""
    return f"{value:+.1f} %"


def _ts_text(moment: datetime) -> str:
    """Marca temporal legible para los textos (minutos, con su desfase si lo tiene)."""
    return moment.isoformat(sep=" ", timespec="minutes")


def _join(items: list[str], lang: str) -> str:
    """Une una enumeración en el idioma indicado ("A, B y C" / "A, B and C")."""
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    if lang == "es":
        last = items[-1]
        # "y" pasa a "e" ante palabras que empiezan por el sonido /i/ (IQR, Isolation…)
        conjunction = " e " if last[:1] in ("i", "I") or last[:2].lower() == "hi" else " y "
    else:
        conjunction = " and "
    return ", ".join(items[:-1]) + conjunction + items[-1]


def _labels(methods: list[str], lang: str) -> list[str]:
    """Nombres visibles de una lista de métodos en el idioma indicado."""
    return [METHOD_LABELS.get(method, _t(method, method))[lang] for method in methods]


def _regime_text(regime: Mapping[str, Any] | None, lang: str) -> str:
    """Descriptor de régimen legible ("operating_state = high_load")."""
    if not regime:
        return "sin declarar" if lang == "es" else "not declared"
    return ", ".join(f"{key} = {value}" for key, value in regime.items())


def _limitation(code: str, es: str, en: str) -> dict:
    """Limitación con código estable y texto bilingüe."""
    return {"code": code, "text": _t(es, en)}


def _default_of(function: Any, parameter: str) -> Any:
    """Valor por defecto de un parámetro de un detector (única fuente de esos valores)."""
    return inspect.signature(function).parameters[parameter].default


# ============================================================
# Entrada: configuración, contexto, física y calidad de datos
# ============================================================

def _coerce_request(request: Any) -> EhdeAnalyzeRequest:
    """EhdeAnalyzeRequest validado a partir del modelo o de su model_dump()."""
    if isinstance(request, EhdeAnalyzeRequest):
        return request
    if isinstance(request, Mapping):
        return EhdeAnalyzeRequest.model_validate(dict(request))
    raise TypeError("analyze espera un EhdeAnalyzeRequest o su model_dump() (diccionario)")


def _resolve_config(config: AnalysisConfig | None) -> dict:
    """Umbrales efectivos: los de la petición o, si faltan, los valores por defecto de cada servicio."""
    config = config if config is not None else AnalysisConfig()

    def pick(value: Any, default: Any) -> Any:
        return default if value is None else value

    return {
        "zscore_threshold": float(pick(config.zscore_threshold, _default_of(detect_zscore, "threshold"))),
        "iqr_multiplier": float(pick(config.iqr_multiplier, _default_of(detect_iqr, "multiplier"))),
        "contamination": float(pick(config.contamination, _default_of(detect_isolation_forest, "contamination"))),
        "robust_z_threshold": float(pick(config.robust_z_threshold, ROBUST_Z_THRESHOLD)),
        "min_samples": int(pick(config.min_samples, DEFAULT_MIN_SAMPLES)),
        "min_samples_source": "default" if config.min_samples is None else "request",
        "physics_limits": config.physics_limits(),
    }


def _weights_plan(weights: Mapping[str, float] | None) -> dict:
    """
    Pesos que se pasan al Fusion_Module. Solo se aplican las claves que son familias
    de fusión (FAMILIES); el resto se ignora y se informa. Si todos los pesos
    efectivos son 0, ninguna familia está habilitada.
    """
    requested = dict(weights) if weights else None
    applied = {key: float(value) for key, value in (weights or {}).items() if key in FAMILIES}
    ignored = sorted(key for key in (weights or {}) if key not in FAMILIES)
    effective = {**DEFAULT_WEIGHTS, **applied}
    return {
        "requested": requested,
        "applied": applied or None,
        "ignored_keys": ignored,
        "effective": effective,
        "all_zero": not any(value > 0.0 for value in effective.values()),
    }


def _hourly_schedule(start_hour: float, end_hour: float) -> tuple[int, int]:
    """
    Horario declarado en horas enteras para el Context_Module, que compara la hora de
    reloj de cada lectura: las horas parciales cuentan como dentro del horario
    (inicio hacia abajo, fin hacia arriba). Un horario nocturno que en horas enteras
    cubre el día entero se pasa como operación continua (0 → 24).
    """
    start = int(math.floor(start_hour))
    end = min(24, int(math.ceil(end_hour)))
    if end_hour <= start_hour and end >= start:
        return 0, 24
    return start, end


def _context_equipment(equipment: EquipmentContext) -> tuple[dict, dict | None]:
    """Equipo con las claves del Context_Module y descripción del horario evaluado."""
    item: dict[str, Any] = {"type": equipment.type, "nominal_power_w": equipment.nominal_power_w}
    if equipment.equipment_id is not None:
        item["equipment_id"] = equipment.equipment_id
    if equipment.operation_factor is not None:
        item["operation_factor"] = equipment.operation_factor
    schedule = equipment.declared_schedule
    if schedule is None:
        return item, None
    start, end = _hourly_schedule(schedule.start_hour, schedule.end_hour)
    item["schedule"] = {"start_hour": start, "end_hour": end}
    if schedule.days is not None:
        item["schedule"]["days"] = list(schedule.days)
    info = {
        "declared": True,
        "start_hour": schedule.start_hour,
        "end_hour": schedule.end_hour,
        "days": None if schedule.days is None else list(schedule.days),
        "evaluated_start_hour": start,
        "evaluated_end_hour": end,
        "adjusted_to_whole_hours": (float(start), float(end)) != (schedule.start_hour, schedule.end_hour),
    }
    return item, info


def _context_reading(reading: EhdeReading) -> dict:
    """Lectura con las claves del Context_Module (power_w, ambient_temp_c, régimen…)."""
    item: dict[str, Any] = {
        "timestamp": reading.timestamp.isoformat(),
        "power_w": reading.measured_power_w,
        "duration_h": reading.duration_h,
    }
    if reading.operating_state is not None:
        item["operating_state"] = reading.operating_state
    if reading.load_level is not None:
        item["load_level"] = reading.load_level
    if reading.ambient_temperature_c is not None:
        item["ambient_temp_c"] = reading.ambient_temperature_c
    if reading.notes is not None:
        item["notes"] = reading.notes
    return item


def _maintenance_events_from_flags(readings: list[EhdeReading]) -> tuple[list[dict], int]:
    """
    Un evento de mantenimiento por racha de lecturas consecutivas con
    maintenance_event = True, en la marca temporal de su primera lectura. Devuelve
    (eventos, rachas omitidas por superar MAX_SYNTHESIZED_MAINTENANCE_EVENTS).
    """
    events: list[dict] = []
    omitted = 0
    index, n = 0, len(readings)
    while index < n:
        if readings[index].maintenance_event is not True:
            index += 1
            continue
        end = index
        while end + 1 < n and readings[end + 1].maintenance_event is True:
            end += 1
        if len(events) < MAX_SYNTHESIZED_MAINTENANCE_EVENTS:
            events.append({
                "timestamp": readings[index].timestamp.isoformat(),
                "type": "maintenance",
                "description": f"maintenance_event = true (lecturas {index}-{end})",
            })
        else:
            omitted += 1
        index = end + 1
    return events, omitted


def _input_quality(readings: list[EhdeReading]) -> dict:
    """Marcas temporales (duplicados, huecos, solapes, equiespaciado), duraciones y cobertura de variables."""
    n = len(readings)
    duplicates = gaps = overlaps = 0
    deltas: list[timedelta] = []
    for index in range(1, n):
        previous, current = readings[index - 1], readings[index]
        delta = current.timestamp - previous.timestamp
        deltas.append(delta)
        if delta == timedelta(0):
            duplicates += 1
            continue
        expected_next = previous.timestamp + timedelta(hours=previous.duration_h)
        if current.timestamp > expected_next + _TIME_TOLERANCE:
            gaps += 1
        elif current.timestamp < expected_next - _TIME_TOLERANCE:
            overlaps += 1
    equispaced = (
        n >= 2
        and deltas[0] > timedelta(0)
        and all(abs(delta - deltas[0]) <= _TIME_TOLERANCE for delta in deltas)
    )
    durations = [reading.duration_h for reading in readings]
    return {
        "timestamps": {
            "first": readings[0].timestamp.isoformat() if n else None,
            "last": readings[-1].timestamp.isoformat() if n else None,
            "equispaced": equispaced,
            "interval_h": deltas[0].total_seconds() / 3600.0 if equispaced else None,
            "duplicates": duplicates,
            "gaps": gaps,
            "overlaps": overlaps,
        },
        "durations_h": {
            "min": min(durations) if durations else None,
            "max": max(durations) if durations else None,
            "distinct": len(set(durations)),
        },
        "variable_coverage": {
            name: sum(1 for reading in readings if getattr(reading, name) is not None)
            for name in OPTIONAL_READING_FIELDS
        },
    }


# ============================================================
# Línea base por régimen (Req 7.2) y comparación de métodos (Req 5.2, 5.3)
# ============================================================

def _expected_from(estimate: Mapping[str, Any]) -> dict:
    """Comportamiento esperado a partir de una salida de statistics.baseline con centro calculado."""
    return {
        "center_w": estimate["center"],
        "low_w": estimate["expected_low"],
        "high_w": estimate["expected_high"],
        "spread_w": estimate["spread"],
        "k": estimate["k"],
        "no_variation": estimate["warning_code"] == "NO_VARIATION",
    }


def _regime_baselines(
    values: list[float], groups: list[Mapping[str, Any]], full: Mapping[str, Any], min_group: int, k: float
) -> tuple[list[dict], list[dict]]:
    """
    Comportamiento esperado de cada lectura (Req 7.2): la línea base de su grupo del
    mismo equipo, magnitud y régimen declarado cuando el grupo tiene al menos
    min_group lecturas; si no, la de la serie completa, con el motivo del cambio.

    Returns:
        (resumen por grupo, información por lectura). La información por lectura es
        {'expected' (dict o None), 'basis' ('regime_group' | 'full_series' | None),
        'fallback_reason' (None | 'small_group' | 'undeclared_regime' |
        'group_not_estimable' | 'not_estimable'), 'regime', 'group_n'}.
    """
    n = len(values)
    full_expected = _expected_from(full) if full["center"] is not None else None
    per_reading: list[dict | None] = [None] * n
    summaries = []
    for group in groups:
        indices = [index for index in group.get("indices") or [] if 0 <= index < n]
        regime = dict(group.get("regime") or {})
        estimate = None
        if not regime:
            reason = "undeclared_regime"
        elif len(indices) < min_group:
            reason = "small_group"
        else:
            estimate = baseline([values[index] for index in indices], k=k)
            reason = None if estimate["center"] is not None else "group_not_estimable"
        if reason is None:
            info = {
                "expected": _expected_from(estimate),
                "basis": "regime_group",
                "fallback_reason": None,
            }
        elif full_expected is not None:
            info = {"expected": full_expected, "basis": "full_series", "fallback_reason": reason}
        else:
            info = {"expected": None, "basis": None, "fallback_reason": "not_estimable"}
        info.update(regime=regime, group_n=len(indices))
        for index in indices:
            per_reading[index] = info
        summaries.append({
            "regime": regime,
            "n": len(indices),
            "used": reason is None,
            "fallback_reason": reason,
            "center_w": None if estimate is None else estimate["center"],
            "low_w": None if estimate is None else estimate["expected_low"],
            "high_w": None if estimate is None else estimate["expected_high"],
            "spread_w": None if estimate is None else estimate["spread"],
            "warning_code": None if estimate is None else estimate["warning_code"],
        })
    # Toda lectura pertenece a un grupo del Context_Module; esto solo protege el contrato.
    fallback = {
        "expected": full_expected,
        "basis": "full_series" if full_expected is not None else None,
        "fallback_reason": "undeclared_regime" if full_expected is not None else "not_estimable",
        "regime": {},
        "group_n": 0,
    }
    return summaries, [info if info is not None else fallback for info in per_reading]


def _flagged_indices(output: Mapping[str, Any], n: int) -> list[int]:
    """Índices marcados por un detector, ordenados y sin repetir, dentro de [0, n)."""
    indices = set()
    for anomaly in output.get("anomalies") or []:
        index = anomaly.get("index") if isinstance(anomaly, Mapping) else None
        if isinstance(index, (int, np.integer)) and not isinstance(index, bool) and 0 <= index < n:
            indices.add(int(index))
    return sorted(indices)


def _method_comparison(outputs: Mapping[str, Mapping[str, Any]], quality_methods: Mapping[str, Any], n: int) -> dict:
    """
    Comparación de los índices marcados por cada método sobre la misma serie y
    desacuerdo entre los métodos aplicables (Req 5.2, 5.3). El recuento de métodos que
    coinciden es evidencia, no una probabilidad (Req 5.5).
    """
    methods: dict[str, dict] = {}
    sets: dict[str, set[int]] = {}
    for name in COMPARED_METHODS:
        output = outputs[name]
        status = quality_methods.get(name) or {}
        flagged = _flagged_indices(output, n)
        compared = bool(status.get("applicable"))
        methods[name] = {
            "family": status.get("family"),
            "label": dict(METHOD_LABELS[name]),
            "flagged_indices": flagged,
            "n_flagged": len(flagged),
            "compared": compared,
            "reason_code": None if compared else (status.get("reason_code") or "NOT_APPLICABLE"),
            "reason": None if compared else status.get("reason"),
            "warning_code": output.get("warning_code"),
            "params": status.get("params"),
        }
        if compared:
            sets[name] = set(flagged)

    compared_methods = [name for name in COMPARED_METHODS if name in sets]
    pairwise = []
    for position, first in enumerate(compared_methods):
        for second in compared_methods[position + 1:]:
            difference = sorted(sets[first] ^ sets[second])
            pairwise.append({
                "methods": [first, second],
                "symmetric_difference": difference,
                "n": len(difference),
                "only_first": sorted(sets[first] - sets[second]),
                "only_second": sorted(sets[second] - sets[first]),
            })

    union: set[int] = set().union(*sets.values()) if sets else set()
    comparable = len(compared_methods) >= 2
    if comparable:
        intersection = set.intersection(*(sets[name] for name in compared_methods))
        agreement = sorted(intersection)
        disagreement = sorted(union - intersection)
    else:
        agreement, disagreement = [], []

    per_reading = []
    for index in sorted(union):
        flags = {name: (index in sets[name]) if name in sets else None for name in COMPARED_METHODS}
        flagging = sum(1 for flag in flags.values() if flag)
        per_reading.append({
            "index": index,
            "flags": flags,
            "n_flagging": flagging,
            "n_compared": len(compared_methods),
            "agreement": "all" if flagging == len(compared_methods) else "partial",
        })

    return {
        "n_readings": n,
        "methods": methods,
        "compared_methods": compared_methods,
        "comparable": comparable,
        "pairwise": pairwise,
        "union_indices": sorted(union),
        "agreement_indices": agreement,
        "disagreement_indices": disagreement,
        "has_disagreement": bool(disagreement),
        "per_reading": per_reading,
        "definition": dict(DISAGREEMENT_DEFINITION),
        "count_note": dict(COUNT_NOTE),
    }


# ============================================================
# Findings: episodios, valores, evidencia y textos
# ============================================================

@dataclass
class _Analysis:
    """Estado compartido de un análisis (solo lectura una vez construido)."""

    request: EhdeAnalyzeRequest
    values: list[float]
    timestamps: list[datetime]
    config: dict
    category: str
    equipment_ref: dict
    physics: list[dict]
    results: list[dict]
    quality: dict
    baselines: list[dict]
    full_baseline: dict
    min_group: int
    descriptors: list[dict]
    reference_regime: dict
    context_ambiguous: bool
    off_hours: set[int]
    maintenance_by_index: dict[int, list[dict]]
    event_times: list[datetime]
    events_sorted: list[dict]
    schedule_info: dict | None
    analysis_notes: str | None
    insufficient_reason: dict | None
    efficiency_baseline: dict


def _episodes(results: list[dict]) -> list[tuple[str, int, int]]:
    """Rachas de lecturas consecutivas con hallazgo y la misma clasificación: (clase, inicio, fin)."""
    episodes: list[list] = []
    for result in results:
        if not result["is_finding"]:
            continue
        index = result["index"]
        if episodes and episodes[-1][0] == result["classification"] and episodes[-1][2] == index - 1:
            episodes[-1][2] = index
        else:
            episodes.append([result["classification"], index, index])
    return [(classification, start, end) for classification, start, end in episodes]


def _representative(state: _Analysis, start: int, end: int) -> int:
    """
    Lectura más representativa de un episodio: mayor puntuación fusionada; después,
    mayor severidad física, mayor distancia al valor esperado y menor índice.
    """
    best_index, best_key = start, None
    for index in range(start, end + 1):
        fused = state.results[index]["fused_score"]
        severity = _SEVERITY_RANK.get(state.physics[index]["max_severity"], 0)
        expected = state.baselines[index]["expected"]
        distance = abs(state.values[index] - expected["center_w"]) if expected is not None else -1.0
        key = (fused if fused is not None else -1.0, severity, distance, -index)
        if best_key is None or key > best_key:
            best_index, best_key = index, key
    return best_index


def _priority(state: _Analysis, start: int, representative: int) -> tuple:
    """Orden de importancia de un episodio: evidencia, puntuación fusionada e inicio."""
    result = state.results[representative]
    level = result["evidence_level"]
    rank = EVIDENCE_LEVELS.index(level) if level in EVIDENCE_LEVELS else -1
    fused = result["fused_score"] if result["fused_score"] is not None else -1.0
    return (-rank, -fused, start)


def _expected_block(info: Mapping[str, Any]) -> dict | None:
    """Comportamiento esperado de una lectura (centro y rango) o None si no es estimable."""
    expected = info["expected"]
    if expected is None:
        return None
    return {
        **expected,
        "basis": info["basis"],
        "basis_label": dict(BASIS_LABELS[info["basis"]]),
        "regime": dict(info["regime"]),
        "group_n": info["group_n"],
        "fallback_reason": info["fallback_reason"],
    }


def _deviation_block(observed: float, expected: Mapping[str, Any] | None) -> dict | None:
    """Desviación del valor observado respecto al centro esperado: en W y en %."""
    if expected is None:
        return None
    center = expected["center_w"]
    deviation = observed - center
    direction = "above" if deviation > 0 else ("below" if deviation < 0 else "equal")
    return {
        "absolute_w": deviation,
        "relative_pct": None if center == 0 else 100.0 * deviation / center,
        "direction": direction,
        "outside_expected_range": observed < expected["low_w"] or observed > expected["high_w"],
    }


def _full_series_reference(observed: float, full: Mapping[str, Any]) -> dict | None:
    """Referencia de la serie completa, útil cuando el valor esperado viene del régimen."""
    center = full["center"]
    if center is None:
        return None
    deviation = observed - center
    return {
        "center_w": center,
        "low_w": full["expected_low"],
        "high_w": full["expected_high"],
        "absolute_w": deviation,
        "relative_pct": None if center == 0 else 100.0 * deviation / center,
    }


def _algorithms(result: Mapping[str, Any]) -> list[dict]:
    """Métodos y criterios evaluados en la lectura, con su puntuación normalizada [0, 1] (Req 8.1)."""
    if result["classification"] == "insufficient_information":
        return []
    items = []
    for family in FAMILIES:
        entry = result["families"][family]
        if not entry["available"]:
            continue
        for method in entry["methods"]:
            name = method.get("method")
            items.append({
                "method": name,
                "family": family,
                "label": dict(METHOD_LABELS.get(name, _t(str(name), str(name)))),
                "raw_score": method.get("raw_score"),
                "threshold": method.get("threshold"),
                "normalized_score": method.get("normalized_score"),
                "flagged": bool(method.get("detector_flag")),
                "score_reported": bool(method.get("magnitude_available", True)),
            })
    return items


def _family_contributions(result: Mapping[str, Any]) -> list[dict]:
    """Contribución de cada familia a la puntuación fusionada (trazabilidad, Req 8.8)."""
    return [
        {
            "family": factor["family"],
            "label": dict(FAMILY_LABELS[factor["family"]]),
            "method": factor["method"],
            "normalized_score": factor["normalized_score"],
            "weight": factor["weight"],
            "effective_weight": factor["effective_weight"],
            "contribution": factor["contribution"],
            "flagged": factor["flagged"],
            "basis": factor["basis"],
        }
        for factor in result["contributing_factors"]
    ]


def _physical_evidence(state: _Analysis, start: int, end: int, representative: int) -> dict:
    """Evidencia física de la lectura representativa y resumen físico del episodio (Req 6)."""
    assessment = state.physics[representative]
    load = assessment["load_assessment"]
    episode = range(start, end + 1)
    ratios = [_finite(state.physics[index]["load_assessment"]["load_ratio"]) for index in episode]
    ratios = [ratio for ratio in ratios if ratio is not None]
    statuses = Counter(state.physics[index]["load_assessment"]["status"] for index in episode)
    low_power_factor = sum(
        1 for index in episode
        if any(observation["code"] == "LOW_POWER_FACTOR" for observation in state.physics[index]["observations"])
    )
    return {
        "reading_index": representative,
        "load_assessment": {
            key: load[key]
            for key in (
                "status", "severity", "is_fault", "load_ratio", "measured_power_w",
                "nominal_power_w", "upper_limit_w", "message",
            )
        },
        "magnitudes": {
            name: {"value": entry["value"], "unit": entry["unit"], "formula_str": entry["formula_str"]}
            for name, entry in assessment["magnitudes"].items()
        },
        "not_computable": [
            {
                "magnitude": entry["magnitude"],
                "reason_code": entry["reason_code"],
                "missing_variables": list(entry["missing_variables"]),
                "invalid_variables": list(entry["invalid_variables"]),
            }
            for entry in assessment["not_computable"]
        ],
        "observations": [
            {
                "code": observation["code"],
                "severity": observation["severity"],
                "magnitude": observation["magnitude"],
                "message": observation["message"],
            }
            for observation in assessment["observations"]
        ],
        "data_quality_flags": [
            {"code": flag["code"], "magnitude": flag["magnitude"], "variables": list(flag["variables"]), "message": flag["message"]}
            for flag in assessment["data_quality_flags"]
        ],
        "max_severity": assessment["max_severity"],
        "physical_deviation": bool(assessment["physical_deviation"]),
        "is_fault": False,
        "operating_context": dict(assessment["operating_context"]),
        "limits_applied": dict(assessment["limits_applied"]),
        "episode": {
            "max_load_ratio": max(ratios) if ratios else None,
            "readings_beyond_limit": statuses.get("over_nominal_beyond_limit", 0),
            "readings_over_nominal_within_limit": statuses.get("over_nominal_within_limit", 0),
            "readings_low_power_factor": low_power_factor,
        },
    }


def _nearby_events(state: _Analysis, start: int, end: int) -> list[dict]:
    """Eventos declarados en la petición dentro de la ventana de cercanía del episodio."""
    if not state.event_times:
        return []
    window = timedelta(hours=EVENT_PROXIMITY_HOURS)
    low = state.timestamps[start] - window
    high = state.timestamps[end] + timedelta(hours=state.request.readings[end].duration_h) + window
    first = bisect_left(state.event_times, low)
    last = bisect_right(state.event_times, high)
    return [dict(event) for event in state.events_sorted[first:last][:MAX_EVENTS_PER_FINDING]]


def _finding_context(state: _Analysis, start: int, end: int, representative: int) -> dict:
    """Contexto operativo del episodio (Req 7): régimen, pistas, horario, mantenimiento y notas."""
    descriptor = state.descriptors[representative]
    reference = state.reference_regime
    episode = range(start, end + 1)
    maintenance: list[dict] = []
    for index in episode:
        maintenance.extend(state.maintenance_by_index.get(index, []))
    reading = state.request.readings[representative]
    schedule = None
    if state.schedule_info is not None:
        schedule = {
            **state.schedule_info,
            "representative_off_hours": representative in state.off_hours,
            "off_hours_readings": sum(1 for index in episode if index in state.off_hours),
        }
    return {
        "ambiguous": state.context_ambiguous,
        "regime": {
            "current": dict(descriptor),
            "reference": dict(reference),
            "changed": bool(descriptor) and bool(reference) and descriptor != reference,
        },
        "hints": [
            {"kind": hint.get("kind"), "evidence_level": hint.get("evidence_level"), "basis": hint.get("basis")}
            for hint in state.results[representative]["context_hints"]
        ],
        "schedule": schedule,
        "maintenance": {
            "declared_in_readings": sum(
                1 for index in episode if state.request.readings[index].maintenance_event is True
            ),
            "nearby_events": maintenance[:MAX_EVENTS_PER_FINDING],
        },
        "declared_events": _nearby_events(state, start, end),
        "ambient_temperature_c": reading.ambient_temperature_c,
        "reading_notes": reading.notes,
        "analysis_notes": state.analysis_notes,
    }


def _finding_quality(state: _Analysis, representative: int) -> dict:
    """Calidad de datos aplicable al Finding (Req 8.3)."""
    result = state.results[representative]
    info = state.baselines[representative]
    reading_quality = result["reading_quality"]
    return {
        "level": state.quality["level"],
        "reading_issues": list(reading_quality["issues"]),
        "available_families": list(reading_quality["available_families"]),
        "detection_families": list(reading_quality["detection_families"]),
        "evidence_downgrades": list(result["evidence_downgrades"]),
        "baseline_basis": info["basis"],
        "baseline_fallback_reason": info["fallback_reason"],
        "context_ambiguous": state.context_ambiguous,
        "physics_flags": [flag["code"] for flag in state.physics[representative]["data_quality_flags"]],
    }


def _episode_indicators(state: _Analysis, start: int, end: int) -> list[str]:
    """Indicadores de posible ineficiencia que la fusión usó para clasificar alguna lectura del episodio."""
    codes = set()
    for index in range(start, end + 1):
        for indicator in state.results[index]["indicators"]:
            if indicator.get("role") == "classification_driver":
                codes.add(indicator.get("code"))
    return [code for code in INEFFICIENCY_INDICATORS if code in codes]


def _insufficient_text(state: _Analysis) -> dict:
    """Motivo bilingüe de información insuficiente (serie o lecturas)."""
    if state.insufficient_reason is not None:
        return state.insufficient_reason
    return _t(
        "ninguna familia de detección está disponible para estas lecturas (sin datos o excluidas por peso 0)",
        "no detection family is available for these readings (no data, or excluded by a zero weight)",
    )


# ============================================================
# Textos deterministas por plantillas (Req 10.3)
# ============================================================

def _period_phrase(state: _Analysis, start: int, end: int) -> dict:
    first = _ts_text(state.timestamps[start])
    if start == end:
        return _t(f"Lectura del {first}", f"Reading at {first}")
    last = _ts_text(state.timestamps[end])
    count = end - start + 1
    return _t(f"Período {first} – {last} ({count} lecturas)", f"Period {first} – {last} ({count} readings)")


def _observed_phrase(observed: float, expected: Mapping[str, Any] | None, deviation: Mapping[str, Any] | None) -> dict:
    if expected is None or deviation is None:
        return _t(
            f"potencia medida {_w(observed)}; no se pudo estimar un valor esperado",
            f"measured power {_w(observed)}; no expected value could be estimated",
        )
    basis = BASIS_LABELS[expected["basis"]]
    gap = f"{deviation['absolute_w']:+.1f} W"
    if deviation["relative_pct"] is not None:
        gap += f" ({_pct(deviation['relative_pct'])})"
    span = f"{_w(expected['low_w'])} – {_w(expected['high_w'])}"
    return _t(
        f"potencia medida {_w(observed)} frente a un valor esperado de {_w(expected['center_w'])} "
        f"(rango {span}, {basis['es']}); desviación {gap}",
        f"measured power {_w(observed)} against an expected value of {_w(expected['center_w'])} "
        f"(range {span}, {basis['en']}); deviation {gap}",
    )


def _methods_phrase(result: Mapping[str, Any]) -> dict:
    flagging = list(result["methods_flagging"])
    if not flagging:
        return _t("ningún método de detección la marca", "no detection method flags it")
    agreeing, evaluated = result["agreeing_methods"], result["methods_evaluated"]
    verb = "la marcan" if len(flagging) > 1 else "la marca"
    return _t(
        f"{verb} {_join(_labels(flagging, 'es'), 'es')} ({agreeing} de {evaluated} métodos evaluados; "
        "recuento, no probabilidad)",
        f"flagged by {_join(_labels(flagging, 'en'), 'en')} ({agreeing} of {evaluated} methods evaluated; "
        "a count, not a probability)",
    )


def _indicator_phrases(state: _Analysis, representative: int, indicators: list[str]) -> dict[str, list[str]]:
    assessment = state.physics[representative]
    limits = assessment["limits_applied"]
    es: list[str] = []
    en: list[str] = []
    for code in indicators:
        if code == "LOW_POWER_FACTOR":
            power_factor = _finite((assessment["magnitudes"].get("power_factor") or {}).get("value"))
            threshold = _finite(limits.get("low_power_factor_threshold"))
            if power_factor is not None and threshold is not None and power_factor < threshold:
                es.append(f"factor de potencia {power_factor:.3f} por debajo del umbral {threshold:.2f} (hipótesis)")
                en.append(f"power factor {power_factor:.3f} below the {threshold:.2f} threshold (hypothesis)")
            else:
                es.append("factor de potencia por debajo del umbral configurado en el episodio")
                en.append("power factor below the configured threshold within the episode")
        elif code == "LOAD_LEVEL_MISMATCH":
            ratio = _finite(assessment["load_assessment"]["load_ratio"])
            level = _finite(assessment["operating_context"].get("load_level"))
            if ratio is not None and level is not None:
                es.append(f"carga medida del {ratio * 100:.0f} % de la nominal frente a la declarada del {level * 100:.0f} %")
                en.append(f"measured load of {ratio * 100:.0f} % of nominal against the declared {level * 100:.0f} %")
            else:
                es.append("carga medida superior a la declarada en el episodio")
                en.append("measured load above the declared load within the episode")
        elif code == "EFFICIENCY_BELOW_BASELINE":
            efficiency = _finite((assessment["magnitudes"].get("efficiency") or {}).get("value"))
            lower = _finite(state.efficiency_baseline.get("expected_low"))
            center = _finite(state.efficiency_baseline.get("center"))
            if efficiency is not None and lower is not None and center is not None and efficiency < lower:
                es.append(
                    f"eficiencia {efficiency:.3f} por debajo del límite inferior {lower:.3f} de su línea base "
                    f"(mediana {center:.3f}; hipótesis)"
                )
                en.append(
                    f"efficiency {efficiency:.3f} below the lower limit {lower:.3f} of its baseline "
                    f"(median {center:.3f}; hypothesis)"
                )
            else:
                es.append("eficiencia por debajo de su línea base en el episodio")
                en.append("efficiency below its baseline within the episode")
        elif code == "off_hours_operation":
            info = state.schedule_info
            if info is not None:
                es.append(
                    f"operación fuera del horario declarado ({info['start_hour']:g}–{info['end_hour']:g} h) "
                    "con el equipo en marcha"
                )
                en.append(
                    f"operation outside the declared schedule ({info['start_hour']:g}–{info['end_hour']:g} h) "
                    "with the equipment running"
                )
            else:
                es.append("operación fuera del horario declarado con el equipo en marcha")
                en.append("operation outside the declared schedule with the equipment running")
    if not es:
        es, en = ["indicadores de posible ineficiencia"], ["possible inefficiency indicators"]
    return {"es": es, "en": en}


def _classification_sentence(state: _Analysis, classification: str, representative: int, indicators: list[str]) -> dict:
    if classification == "statistical_anomaly":
        return _t(
            "Anomalía estadística: desviación respecto a la propia serie sin desviación física ni cambio de "
            "régimen declarado que la explique.",
            "Statistical anomaly: a deviation from the series itself with no physical deviation or declared "
            "regime change that explains it.",
        )
    if classification == "physical_deviation":
        load = state.physics[representative]["load_assessment"]
        ratio, nominal = _finite(load["load_ratio"]), _finite(load["nominal_power_w"])
        limit = _finite(state.physics[representative]["limits_applied"].get("over_nominal_limit"))
        if ratio is None or nominal is None or limit is None:
            return _t(
                "Desviación física: la potencia medida supera la nominal más la tolerancia configurada.",
                "Physical deviation: the measured power exceeds nominal plus the configured tolerance.",
            )
        excess = (ratio - 1.0) * 100.0
        return _t(
            f"Desviación física: supera la nominal ({_w(nominal)}) en un {excess:.1f} %, por encima de la "
            f"tolerancia configurada del {limit * 100:.1f} % (hipótesis).",
            f"Physical deviation: it exceeds nominal ({_w(nominal)}) by {excess:.1f} %, above the configured "
            f"{limit * 100:.1f} % tolerance (hypothesis).",
        )
    if classification == "operating_regime_change":
        current = state.descriptors[representative]
        reference = state.reference_regime
        if state.results[representative]["concordant_families"] == ["context"]:
            # Reglas "corrected": sin desviación medida; el régimen declarado explica la
            # operación fuera del horario declarado.
            return _t(
                f"Cambio de régimen de operación: la operación fuera del horario declarado coincide con el "
                f"régimen declarado {_regime_text(current, 'es')} (referencia: {_regime_text(reference, 'es')}); "
                "no se clasifica como posible ineficiencia.",
                f"Operating regime change: the operation outside the declared schedule matches the declared "
                f"regime {_regime_text(current, 'en')} (reference: {_regime_text(reference, 'en')}); it is not "
                "classified as a possible inefficiency.",
            )
        return _t(
            f"Cambio de régimen de operación: la desviación coincide con el régimen declarado "
            f"{_regime_text(current, 'es')} (referencia: {_regime_text(reference, 'es')}); no se clasifica "
            "como anomalía estadística.",
            f"Operating regime change: the deviation matches the declared regime {_regime_text(current, 'en')} "
            f"(reference: {_regime_text(reference, 'en')}); it is not classified as a statistical anomaly.",
        )
    if classification == "possible_inefficiency":
        parts = _indicator_phrases(state, representative, indicators)
        return _t(
            "Posible ineficiencia sin desviación de consumo en la serie: " + _join(parts["es"], "es") + ".",
            "Possible inefficiency without a consumption deviation in the series: " + _join(parts["en"], "en") + ".",
        )
    reason = _insufficient_text(state)
    return _t(
        f"Información insuficiente para el análisis híbrido: {reason['es']}. No se emite ninguna conclusión.",
        f"Insufficient information for the hybrid analysis: {reason['en']}. No conclusion is issued.",
    )


def _summary(
    state: _Analysis,
    classification: str,
    start: int,
    end: int,
    representative: int,
    expected: Mapping[str, Any] | None,
    deviation: Mapping[str, Any] | None,
    indicators: list[str],
) -> dict:
    """Resumen bilingüe de una frase del Finding."""
    period = _period_phrase(state, start, end)
    sentence = _classification_sentence(state, classification, representative, indicators)
    if classification == "insufficient_information":
        es, en = f"{period['es']}: {sentence['es']}", f"{period['en']}: {sentence['en']}"
        beyond = sum(1 for index in range(start, end + 1) if state.physics[index]["physical_deviation"])
        if beyond:
            es += (
                f" Observación física: {beyond} lectura(s) superan la nominal más la tolerancia configurada y "
                "requieren revisión técnica, aunque no hay información suficiente para el análisis híbrido."
            )
            en += (
                f" Physical observation: {beyond} reading(s) exceed nominal plus the configured tolerance and "
                "require technical review, although there is not enough information for the hybrid analysis."
            )
        return _t(es, en)
    observed = _observed_phrase(state.values[representative], expected, deviation)
    methods = _methods_phrase(state.results[representative])
    lead_es = lead_en = ""
    if end > start:
        moment = _ts_text(state.timestamps[representative])
        lead_es = f"en la lectura más representativa ({moment}), "
        lead_en = f"at the most representative reading ({moment}), "
    return _t(
        f"{period['es']}: {lead_es}{observed['es']}; {methods['es']}. {sentence['es']} {FINDING_NOTICE['es']}",
        f"{period['en']}: {lead_en}{observed['en']}; {methods['en']}. {sentence['en']} {FINDING_NOTICE['en']}",
    )


def _physics_observation_text(observation: Mapping[str, Any]) -> dict:
    """Texto bilingüe de una observación del Physics_Module, con sus valores y límites."""
    code = observation.get("code")
    values = observation.get("values") or {}

    def number(key: str) -> float | None:
        return _finite(values.get(key))

    measured, nominal, ratio = number("measured_power_w"), number("nominal_power_w"), number("load_ratio")
    if code in ("OVER_NOMINAL_BEYOND_LIMIT", "OVER_NOMINAL_WITHIN_LIMIT"):
        limit, upper = number("over_nominal_limit"), number("upper_limit_w")
        if None not in (measured, nominal, ratio, limit, upper):
            excess = (ratio - 1.0) * 100.0
            if code == "OVER_NOMINAL_BEYOND_LIMIT":
                return _t(
                    f"La potencia medida ({_w(measured)}) supera la nominal ({_w(nominal)}) en un {excess:.1f} %, por "
                    f"encima de la tolerancia configurada del {limit * 100:.1f} % (límite {_w(upper)}; hipótesis): "
                    "desviación física que requiere revisión técnica, no una falla confirmada.",
                    f"The measured power ({_w(measured)}) exceeds nominal ({_w(nominal)}) by {excess:.1f} %, above "
                    f"the configured {limit * 100:.1f} % tolerance (limit {_w(upper)}; hypothesis): a physical "
                    "deviation that requires technical review, not a confirmed fault.",
                )
            return _t(
                f"La potencia medida ({_w(measured)}) supera la nominal en un {excess:.1f} %, dentro de la "
                f"tolerancia configurada del {limit * 100:.1f} %: advertencia informativa, no una falla.",
                f"The measured power ({_w(measured)}) exceeds nominal by {excess:.1f} %, within the configured "
                f"{limit * 100:.1f} % tolerance: an informative warning, not a fault.",
            )
    if code == "OFF_OR_STANDBY" and ratio is not None:
        return _t(
            f"La potencia medida es el {ratio * 100:.1f} % de la nominal: equipo apagado o en reposo durante la lectura.",
            f"The measured power is {ratio * 100:.1f} % of nominal: equipment off or in standby during the reading.",
        )
    if code == "LOW_LOAD" and ratio is not None and number("low_load_threshold") is not None:
        threshold = number("low_load_threshold")
        return _t(
            f"La potencia medida es el {ratio * 100:.1f} % de la nominal, por debajo del umbral de baja carga del "
            f"{threshold * 100:.1f} % (hipótesis): observación informativa.",
            f"The measured power is {ratio * 100:.1f} % of nominal, below the {threshold * 100:.1f} % low-load "
            "threshold (hypothesis): an informative observation.",
        )
    if code == "LOW_POWER_FACTOR":
        power_factor, threshold = number("power_factor"), number("low_power_factor_threshold")
        if power_factor is not None and threshold is not None:
            return _t(
                f"Factor de potencia {power_factor:.3f} por debajo del umbral configurado {threshold:.2f} (hipótesis).",
                f"Power factor {power_factor:.3f} below the configured {threshold:.2f} threshold (hypothesis).",
            )
    if code == "LOAD_LEVEL_MISMATCH":
        level, tolerance = number("load_level"), number("load_level_tolerance")
        if None not in (ratio, level, tolerance):
            return _t(
                f"La carga medida ({ratio * 100:.1f} % de la nominal) difiere de la declarada ({level * 100:.1f} %) "
                f"más que la tolerancia configurada ({tolerance * 100:.1f} puntos; hipótesis).",
                f"The measured load ({ratio * 100:.1f} % of nominal) differs from the declared load "
                f"({level * 100:.1f} %) by more than the configured tolerance ({tolerance * 100:.1f} points; "
                "hypothesis).",
            )
    message = str(observation.get("message") or code)
    return _t(message, f"Physics_Module observation {code}.")


def _baseline_reason(state: _Analysis, info: Mapping[str, Any]) -> dict:
    """Fundamento del valor esperado: grupo del régimen o serie completa (Req 7.2)."""
    regime_es, regime_en = _regime_text(info["regime"], "es"), _regime_text(info["regime"], "en")
    reason = info["fallback_reason"]
    if info["basis"] == "regime_group":
        return _t(
            f"Valor esperado calculado con las {info['group_n']} lecturas del mismo equipo, magnitud y régimen "
            f"({regime_es}).",
            f"Expected value computed from the {info['group_n']} readings of the same equipment, magnitude and "
            f"regime ({regime_en}).",
        )
    if reason == "small_group":
        return _t(
            f"Valor esperado calculado con la serie completa: el régimen {regime_es} tiene {info['group_n']} "
            f"lectura(s) y se requieren {state.min_group}.",
            f"Expected value computed from the full series: regime {regime_en} has {info['group_n']} reading(s) "
            f"and {state.min_group} are required.",
        )
    if reason == "undeclared_regime":
        return _t(
            "Valor esperado calculado con la serie completa: la lectura no declara régimen de operación.",
            "Expected value computed from the full series: the reading declares no operating regime.",
        )
    if reason == "group_not_estimable":
        return _t(
            f"Valor esperado calculado con la serie completa: la línea base del régimen {regime_es} no es estimable.",
            f"Expected value computed from the full series: the baseline of regime {regime_en} cannot be estimated.",
        )
    return _t(
        f"No se pudo estimar un valor esperado: la serie tiene menos de {MIN_SAMPLES_BASELINE} lecturas válidas.",
        f"No expected value could be estimated: the series has fewer than {MIN_SAMPLES_BASELINE} valid readings.",
    )


def _reasons(
    state: _Analysis,
    classification: str,
    representative: int,
    algorithms: list[dict],
    context_block: Mapping[str, Any],
) -> list[dict]:
    """Por qué se produjo el Finding: métodos que marcan, física, contexto, línea base y fusión."""
    reasons: list[dict] = []
    for item in algorithms:
        if not item["flagged"] or item["family"] not in ("statistical", "machine_learning"):
            continue
        raw, threshold, normalized = _finite(item["raw_score"]), _finite(item["threshold"]), _finite(item["normalized_score"])
        if None in (raw, threshold, normalized):
            continue
        reasons.append({"code": "METHOD_FLAG", "method": item["method"], "text": _t(
            f"{item['label']['es']} marca la lectura: puntuación cruda {raw:.3g} frente al umbral {threshold:.3g}; "
            f"puntuación normalizada {normalized:.2f} (escala común 0-1; 0.5 = umbral).",
            f"{item['label']['en']} flags the reading: raw score {raw:.3g} against the {threshold:.3g} threshold; "
            f"normalised score {normalized:.2f} (common 0-1 scale; 0.5 = threshold).",
        )})
    for observation in state.physics[representative]["observations"]:
        reasons.append({
            "code": f"PHYSICS_{observation['code']}",
            "method": None,
            "text": _physics_observation_text(observation),
        })
    regime = context_block["regime"]
    if regime["changed"]:
        reasons.append({"code": "CONTEXT_REGIME_CHANGE", "method": None, "text": _t(
            f"El régimen declarado de la lectura ({_regime_text(regime['current'], 'es')}) difiere del régimen de "
            f"referencia del equipo ({_regime_text(regime['reference'], 'es')}).",
            f"The declared regime of the reading ({_regime_text(regime['current'], 'en')}) differs from the "
            f"equipment's reference regime ({_regime_text(regime['reference'], 'en')}).",
        )})
    schedule = context_block["schedule"]
    if schedule is not None and schedule["representative_off_hours"]:
        reasons.append({"code": "CONTEXT_OFF_HOURS", "method": None, "text": _t(
            "La lectura cae fuera del horario declarado del equipo.",
            "The reading falls outside the equipment's declared schedule.",
        )})
    maintenance = context_block["maintenance"]
    if maintenance["nearby_events"] or maintenance["declared_in_readings"]:
        reasons.append({"code": "CONTEXT_MAINTENANCE", "method": None, "text": _t(
            "Hay un mantenimiento declarado en o cerca del episodio: explicación candidata, no demostrada.",
            "Maintenance is declared in or near the episode: a candidate explanation, not a demonstrated one.",
        )})
    declared = [event for event in context_block["declared_events"] if event.get("type") != "maintenance"]
    if declared:
        kinds = ", ".join(_unique([str(event.get("type")) for event in declared]))
        reasons.append({"code": "CONTEXT_DECLARED_EVENT", "method": None, "text": _t(
            f"Eventos declarados cerca del episodio: {kinds}. Se muestran como contexto; no cambian la clasificación.",
            f"Events declared near the episode: {kinds}. They are shown as context; they do not change the "
            "classification.",
        )})
    reasons.append({"code": "BASELINE", "method": None, "text": _baseline_reason(state, state.baselines[representative])})
    result = state.results[representative]
    fused = _finite(result["fused_score"])
    if classification != "insufficient_information" and fused is not None:
        level = EVIDENCE_LABELS.get(result["evidence_level"], _t("-", "-"))
        concordant = list(result["concordant_families"])
        families_es = _join([FAMILY_LABELS[family]["es"] for family in concordant], "es") or "ninguna"
        families_en = _join([FAMILY_LABELS[family]["en"] for family in concordant], "en") or "none"
        reasons.append({"code": "FUSION", "method": None, "text": _t(
            f"Puntuación fusionada {fused:.2f} con pesos de hipótesis; nivel de evidencia {level['es']} con "
            f"{len(concordant)} familia(s) concordante(s) ({families_es}). Nivel ordinal, no una probabilidad.",
            f"Fused score {fused:.2f} with hypothesis weights; {level['en']} evidence level with "
            f"{len(concordant)} concordant family(ies) ({families_en}). An ordinal level, not a probability.",
        )})
    return reasons


# ============================================================
# Limitaciones
# ============================================================

def _no_independent_evidence() -> dict:
    return _limitation(
        "NO_INDEPENDENT_EVIDENCE",
        "El análisis no recibe evidencia independiente (inspección o medición de referencia): ninguna causa "
        "está demostrada y las causas listadas son posibilidades.",
        "The analysis receives no independent evidence (inspection or reference measurement): no cause is "
        "demonstrated and the listed causes are possibilities.",
    )


def _finding_limitations(state: _Analysis, classification: str, start: int, end: int, representative: int) -> list[dict]:
    """Limitaciones de un Finding (Req 10.1)."""
    result = state.results[representative]
    info = state.baselines[representative]
    items = [_no_independent_evidence()]
    if classification == "insufficient_information":
        reason = _insufficient_text(state)
        items.append(_limitation(
            "INSUFFICIENT_INFORMATION",
            f"Información insuficiente: {reason['es']}.",
            f"Insufficient information: {reason['en']}.",
        ))
    elif len(result["concordant_families"]) <= 1:
        items.append(_limitation(
            "SINGLE_SOURCE_EVIDENCE",
            "La evidencia procede de una sola familia de señales; se requiere confirmación independiente.",
            "The evidence comes from a single signal family; independent confirmation is required.",
        ))
    if result["evidence_downgrades"]:
        codes = ", ".join(result["evidence_downgrades"])
        items.append(_limitation(
            "EVIDENCE_DOWNGRADED",
            f"Nivel de evidencia rebajado por: {codes}.",
            f"Evidence level downgraded because of: {codes}.",
        ))
    reason = info["fallback_reason"]
    regime_es, regime_en = _regime_text(info["regime"], "es"), _regime_text(info["regime"], "en")
    if reason == "small_group":
        items.append(_limitation(
            "BASELINE_FULL_SERIES",
            f"El comportamiento esperado se calculó sobre la serie completa porque el régimen {regime_es} tiene "
            f"{info['group_n']} lectura(s) y se requieren {state.min_group}; mezcla regímenes distintos.",
            f"The expected behaviour was computed over the full series because regime {regime_en} has "
            f"{info['group_n']} reading(s) and {state.min_group} are required; it mixes different regimes.",
        ))
    elif reason == "undeclared_regime":
        items.append(_limitation(
            "BASELINE_FULL_SERIES",
            "El comportamiento esperado se calculó sobre la serie completa porque la lectura no declara régimen "
            "de operación.",
            "The expected behaviour was computed over the full series because the reading declares no "
            "operating regime.",
        ))
    elif reason == "group_not_estimable":
        items.append(_limitation(
            "BASELINE_FULL_SERIES",
            f"El comportamiento esperado se calculó sobre la serie completa porque la línea base del régimen "
            f"{regime_es} no es estimable.",
            f"The expected behaviour was computed over the full series because the baseline of regime "
            f"{regime_en} cannot be estimated.",
        ))
    elif reason == "not_estimable":
        items.append(_limitation(
            "BASELINE_NOT_ESTIMABLE",
            f"No se pudo estimar el comportamiento esperado: hay menos de {MIN_SAMPLES_BASELINE} lecturas válidas.",
            f"The expected behaviour could not be estimated: there are fewer than {MIN_SAMPLES_BASELINE} valid "
            "readings.",
        ))
    expected = info["expected"]
    if expected is not None and expected["no_variation"]:
        items.append(_limitation(
            "BASELINE_NO_VARIATION",
            "Más de la mitad de las lecturas de referencia son idénticas (MAD = 0): el rango esperado se reduce "
            "a la mediana.",
            "More than half of the reference readings are identical (MAD = 0): the expected range collapses to "
            "the median.",
        ))
    if state.context_ambiguous:
        items.append(_limitation(
            "CONTEXT_AMBIGUOUS",
            "Sin régimen de operación declarado: una desviación no puede distinguirse de un cambio legítimo de "
            "condiciones.",
            "No operating regime declared: a deviation cannot be told apart from a legitimate change of "
            "conditions.",
        ))
    if end > start:
        items.append(_limitation(
            "EPISODE_REPRESENTATIVE",
            f"El episodio agrupa {end - start + 1} lecturas consecutivas con la misma clasificación; los valores "
            "detallados son los de la lectura más representativa (mayor puntuación fusionada).",
            f"The episode groups {end - start + 1} consecutive readings with the same classification; the "
            "detailed values are those of the most representative reading (highest fused score).",
        ))
    machine_learning = result["families"]["machine_learning"]
    if (
        classification != "insufficient_information"
        and machine_learning["available"]
        and machine_learning["methods"]
        and not machine_learning["methods"][0].get("magnitude_available", True)
    ):
        items.append(_limitation(
            "ISOLATION_FOREST_SCORE_NOT_REPORTED",
            "Isolation Forest no informa su puntuación en las lecturas que no marca; la fusión usa 0 como cota "
            "conservadora.",
            "Isolation Forest does not report its score for the readings it does not flag; the fusion uses 0 as "
            "a conservative bound.",
        ))
    missing = [
        entry["magnitude"]
        for entry in state.physics[representative]["not_computable"]
        if entry["reason_code"] == "MISSING_VARIABLES"
    ]
    if missing:
        names = ", ".join(missing)
        items.append(_limitation(
            "PHYSICS_NOT_COMPUTABLE",
            f"Magnitudes físicas no calculables por falta de variables: {names} (no se inventan valores).",
            f"Physical magnitudes not computable because variables are missing: {names} (no values are invented).",
        ))
    flags = _unique([flag["code"] for flag in state.physics[representative]["data_quality_flags"]])
    if flags:
        codes = ", ".join(flags)
        items.append(_limitation(
            "PHYSICS_DATA_QUALITY",
            f"Indicadores de calidad física en la lectura: {codes}.",
            f"Physical data-quality flags on the reading: {codes}.",
        ))
    return items


# ============================================================
# Finding
# ============================================================

def _build_finding(state: _Analysis, classification: str, start: int, end: int, representative: int) -> dict:
    """Finding de un episodio con los campos de explicabilidad del Req 10.1."""
    result = state.results[representative]
    info = state.baselines[representative]
    observed = state.values[representative]
    expected = _expected_block(info)
    deviation = _deviation_block(observed, expected)
    indicators = _episode_indicators(state, start, end)
    context_block = _finding_context(state, start, end, representative)
    algorithms = _algorithms(result)
    maintenance = context_block["maintenance"]
    episode_values = state.values[start:end + 1]
    evidence_level = result["evidence_level"]
    insufficient = classification == "insufficient_information"
    return {
        "id": f"finding-{start}-{end}",
        "equipment": dict(state.equipment_ref),
        "period": {
            "start": state.timestamps[start].isoformat(),
            "end": state.timestamps[end].isoformat(),
            "start_index": start,
            "end_index": end,
            "n_readings": end - start + 1,
        },
        "magnitude": {"name": MAGNITUDE, "unit": MAGNITUDE_UNIT, "label": dict(MAGNITUDE_LABEL)},
        "classification": classification,
        "classification_label": dict(CLASSIFICATION_LABELS[classification]),
        "evidence_level": evidence_level,
        "evidence_label": dict(EVIDENCE_LABELS[evidence_level]) if evidence_level in EVIDENCE_LABELS else None,
        "representative_index": representative,
        "representative_timestamp": state.timestamps[representative].isoformat(),
        "observed_value_w": observed,
        "observed_summary": {
            "min_w": min(episode_values),
            "max_w": max(episode_values),
            "mean_w": sum(episode_values) / len(episode_values),
        },
        "expected_behavior": expected,
        "deviation": deviation,
        "deviation_from_full_series": _full_series_reference(observed, state.full_baseline),
        "fused_score": result["fused_score"],
        "agreeing_methods": result["agreeing_methods"],
        "methods_evaluated": result["methods_evaluated"],
        "methods_flagging": list(result["methods_flagging"]),
        "method_flags": dict(result["method_flags"]),
        "disagreement_index": result["disagreement_index"],
        "contributing_algorithms": algorithms,
        "contributions_by_family": _family_contributions(result),
        "concordant_families": list(result["concordant_families"]),
        "physical_evidence": _physical_evidence(state, start, end, representative),
        "context": context_block,
        "data_quality": _finding_quality(state, representative),
        "possible_causes": possible_causes(
            classification,
            state.category,
            indicators=indicators,
            direction=None if deviation is None else deviation["direction"],
            maintenance_nearby=bool(maintenance["nearby_events"]) or maintenance["declared_in_readings"] > 0,
            declared_event_nearby=any(
                event.get("type") != "maintenance" for event in context_block["declared_events"]
            ),
        ),
        "demonstrated_causes": [],
        "suggested_actions": suggested_actions(
            classification, state.category, indicators=indicators, min_samples=state.config["min_samples"]
        ),
        "limitations": _finding_limitations(state, classification, start, end, representative),
        "explanation": {
            "summary": _summary(state, classification, start, end, representative, expected, deviation, indicators),
            "reasons": _reasons(state, classification, representative, algorithms, context_block),
            "indicators": indicators,
            "generated_by": GENERATED_BY,
        },
        "requires_technical_review": not insufficient,
        "confirmed_fault": False,
        "notice": dict(INSUFFICIENT_NOTICE if insufficient else FINDING_NOTICE),
    }


# ============================================================
# Resultado global
# ============================================================

def _global_insufficient_reason(quality: Mapping[str, Any], all_zero_weights: bool) -> dict | None:
    """Motivo bilingüe cuando la calidad de la serie es insuficiente; None si no lo es."""
    if quality["level"] != "insufficient":
        return None
    codes = {flag.get("code") for flag in quality["flags"]}
    if "EMPTY_SERIES" in codes:
        return _t("no hay lecturas", "there are no readings")
    if "BELOW_MIN_SAMPLES" in codes:
        return _t(
            f"hay {quality['n_valid']} lectura(s) válida(s) y el mínimo configurado es {quality['min_samples']}",
            f"there are {quality['n_valid']} valid reading(s) and the configured minimum is {quality['min_samples']}",
        )
    if "NO_DETECTION_FAMILY" in codes:
        return _t(
            "ninguna familia de detección (estadística, aprendizaje automático o física) es aplicable",
            "no detection family (statistical, machine learning or physical) is applicable",
        )
    if all_zero_weights:
        return _t(
            "todos los pesos de fusión son 0: ninguna familia de señales está habilitada",
            "all fusion weights are 0: no signal family is enabled",
        )
    return _t("la calidad de los datos es insuficiente", "data quality is insufficient")


def _quality_explanation(level: str, reason: Mapping[str, str] | None) -> dict:
    if level == "insufficient":
        reason = reason or _t("la calidad de los datos es insuficiente", "data quality is insufficient")
        return _t(
            f"Calidad de datos insuficiente: {reason['es']}. No se emite ninguna conclusión.",
            f"Insufficient data quality: {reason['en']}. No conclusion is issued.",
        )
    if level == "limited":
        return _t(
            "Calidad de datos limitada: el análisis se realiza, pero algunos métodos, variables o datos de "
            "contexto no están disponibles (ver 'fusion.flags').",
            "Limited data quality: the analysis runs, but some methods, variables or context data are not "
            "available (see 'fusion.flags').",
        )
    return _t(
        "Calidad de datos suficiente para todos los métodos y familias de señales.",
        "Data quality is sufficient for every method and signal family.",
    )


def _global_limitations(
    *,
    n: int,
    quality: Mapping[str, Any],
    config: Mapping[str, Any],
    input_quality: Mapping[str, Any],
    context_ambiguous: bool,
    group_summaries: list[dict],
    min_group: int,
    schedule_info: Mapping[str, Any] | None,
    declared_event_types: list[str],
    omitted_maintenance_runs: int,
    weights: Mapping[str, Any],
    truncated: bool,
) -> list[dict]:
    """Limitaciones del análisis completo (supuestos, métodos no aplicables, pesos y truncado)."""
    items = [
        _no_independent_evidence(),
        _limitation(
            "WEIGHTS_ARE_HYPOTHESES",
            "Los pesos de fusión y los umbrales físicos son hipótesis de trabajo configurables, no parámetros "
            "validados.",
            "Fusion weights and physical thresholds are configurable working hypotheses, not validated "
            "parameters.",
        ),
        _limitation(
            "UNIVARIATE_DETECTORS",
            "Los detectores estadísticos y de aprendizaje automático analizan solo la serie de potencia medida.",
            "The statistical and machine-learning detectors analyse only the measured-power series.",
        ),
    ]
    methods = quality["methods"]
    if methods["isolation_forest"]["applicable"]:
        contamination = config["contamination"]
        items.append(_limitation(
            "ISOLATION_FOREST_QUOTA",
            f"Isolation Forest marca una cuota fija de lecturas (contaminación {contamination:g}); una marca suya "
            "no implica por sí sola una anomalía.",
            f"Isolation Forest flags a fixed share of readings (contamination {contamination:g}); its flag alone "
            "does not imply an anomaly.",
        ))
    if methods["zscore"]["reason_code"] == "ZSCORE_CANNOT_FLAG":
        threshold = config["zscore_threshold"]
        items.append(_limitation(
            "ZSCORE_CANNOT_FLAG",
            f"Con {n} lecturas el Z-score no puede superar su umbral ({threshold:g}) y no participa en la "
            "comparación de métodos.",
            f"With {n} readings the Z-score cannot exceed its threshold ({threshold:g}) and does not take part "
            "in the method comparison.",
        ))
    if n >= 3 and not input_quality["timestamps"]["equispaced"]:
        items.append(_limitation(
            "TREND_NOT_EQUISPACED",
            "Las lecturas no están equiespaciadas: la tendencia se expresa por lectura y no por hora.",
            "The readings are not equally spaced: the trend is expressed per reading, not per hour.",
        ))
    if context_ambiguous:
        items.append(_limitation(
            "CONTEXT_AMBIGUOUS",
            "Sin régimen de operación declarado en las lecturas: el contexto es ambiguo y una desviación no "
            "puede distinguirse de un cambio legítimo de condiciones (Req 7.4).",
            "No operating regime declared in the readings: the context is ambiguous and a deviation cannot be "
            "told apart from a legitimate change of conditions (Req 7.4).",
        ))
    small_groups = [group for group in group_summaries if group["fallback_reason"] == "small_group"]
    if small_groups:
        items.append(_limitation(
            "BASELINE_FALLBACK_SMALL_GROUPS",
            f"{len(small_groups)} régimen(es) declarado(s) tienen menos de {min_group} lecturas: esas lecturas "
            "se comparan con la línea base de la serie completa.",
            f"{len(small_groups)} declared regime(s) have fewer than {min_group} readings: those readings are "
            "compared with the baseline of the full series.",
        ))
    if schedule_info is not None and schedule_info["adjusted_to_whole_hours"]:
        items.append(_limitation(
            "SCHEDULE_WHOLE_HOURS",
            f"El horario declarado se evalúa por horas enteras ({schedule_info['evaluated_start_hour']}–"
            f"{schedule_info['evaluated_end_hour']} h): las horas parciales cuentan como dentro del horario.",
            f"The declared schedule is evaluated in whole hours ({schedule_info['evaluated_start_hour']}–"
            f"{schedule_info['evaluated_end_hour']} h): partial hours count as within the schedule.",
        ))
    if any(kind != "maintenance" for kind in declared_event_types):
        items.append(_limitation(
            "DECLARED_EVENTS_INFORMATIONAL",
            "Los eventos declarados distintos de mantenimiento se muestran como contexto. Para que un cambio de "
            "condiciones se trate como cambio de régimen, declárelo en operating_state o load_level de las lecturas.",
            "Declared events other than maintenance are shown as context. For a change of conditions to be "
            "treated as a regime change, declare it in the readings' operating_state or load_level.",
        ))
    if omitted_maintenance_runs:
        items.append(_limitation(
            "MAINTENANCE_EVENTS_CAPPED",
            f"Solo las primeras {MAX_SYNTHESIZED_MAINTENANCE_EVENTS} rachas de lecturas con maintenance_event se "
            f"pasan como eventos de mantenimiento; se omitieron {omitted_maintenance_runs}.",
            f"Only the first {MAX_SYNTHESIZED_MAINTENANCE_EVENTS} runs of readings with maintenance_event are "
            f"passed as maintenance events; {omitted_maintenance_runs} were omitted.",
        ))
    if weights["ignored_keys"]:
        keys = ", ".join(weights["ignored_keys"])
        items.append(_limitation(
            "WEIGHT_KEYS_IGNORED",
            f"Claves de peso ignoradas: {keys}. Las familias de fusión son statistical, machine_learning, physical "
            "y context.",
            f"Ignored weight keys: {keys}. The fusion families are statistical, machine_learning, physical and "
            "context.",
        ))
    if weights["all_zero"]:
        items.append(_limitation(
            "WEIGHTS_ALL_ZERO",
            "Todos los pesos de fusión efectivos son 0: ninguna familia de señales está habilitada y no se "
            "emite ninguna conclusión.",
            "All effective fusion weights are 0: no signal family is enabled and no conclusion is issued.",
        ))
    if truncated:
        items.append(_limitation(
            "FINDINGS_TRUNCATED",
            f"Hay más de {MAX_FINDINGS} episodios: se detallan los {MAX_FINDINGS} de mayor evidencia y puntuación; "
            "el resto figura en 'per_reading'.",
            f"There are more than {MAX_FINDINGS} episodes: the {MAX_FINDINGS} with the highest evidence and score "
            "are detailed; the rest are listed in 'per_reading'.",
        ))
    return items


def _overall_block(
    state: _Analysis,
    fusion_overall: Mapping[str, Any],
    summary: Mapping[str, Any],
    findings: list[dict],
    top_id: str | None,
    conditions: list[dict] | None = None,
) -> dict:
    """Resultado de la serie: insuficiente, hallazgo principal o sin hallazgos; menciona las condiciones del equipo."""
    classification = fusion_overall["classification"]
    evidence_level = fusion_overall["evidence_level"]
    n = summary["n_readings"]
    if classification == "insufficient_information":
        if state.insufficient_reason is not None:
            reason = state.insufficient_reason
            text = _t(
                f"Información insuficiente para el análisis híbrido: {reason['es']}. No se emite ninguna conclusión.",
                f"Insufficient information for the hybrid analysis: {reason['en']}. No conclusion is issued.",
            )
        else:
            text = _t(
                "Ninguna lectura tiene evidencia concluyente y algunas no tienen información suficiente. No se "
                "emite ninguna conclusión.",
                "No reading has conclusive evidence and some lack sufficient information. No conclusion is issued.",
            )
    elif classification == NO_FINDING:
        text = _t(
            f"Sin hallazgos en {n} lecturas con la evidencia disponible; no certifica el funcionamiento correcto "
            "del equipo.",
            f"No findings in {n} readings with the available evidence; this does not certify that the equipment "
            "works correctly.",
        )
    else:
        counts = [(name, count) for name, count in summary["findings_by_classification"].items() if count]
        counts_es = "; ".join(f"{CLASSIFICATION_LABELS[name]['es']}: {count}" for name, count in counts)
        counts_en = "; ".join(f"{CLASSIFICATION_LABELS[name]['en']}: {count}" for name, count in counts)
        top = next((finding for finding in findings if finding["id"] == top_id), None)
        label = CLASSIFICATION_LABELS[classification]
        level = EVIDENCE_LABELS.get(evidence_level, _t("-", "-"))
        where_es = where_en = ""
        if top is not None:
            period = _period_phrase(state, top["period"]["start_index"], top["period"]["end_index"])
            where_es, where_en = f" ({period['es']})", f" ({period['en']})"
        text = _t(
            f"{summary['n_findings']} hallazgo(s) en {n} lecturas ({counts_es}). Principal: "
            f"{label['es'].lower()} con evidencia {level['es']}{where_es}. {NOTICE['es']}",
            f"{summary['n_findings']} finding(s) in {n} readings ({counts_en}). Main one: "
            f"{label['en'].lower()} with {level['en']} evidence{where_en}. {NOTICE['en']}",
        )
    if conditions and classification != "insufficient_information":
        names_es = _join([condition["label"]["es"].lower() for condition in conditions], "es")
        names_en = _join([condition["label"]["en"].lower() for condition in conditions], "en")
        text = _t(
            f"{text['es']} Condición persistente del equipo, informada a nivel de equipo y no por lectura: "
            f"{names_es} (ver 'equipment_conditions').",
            f"{text['en']} Persistent equipment condition, reported at equipment level and not per reading: "
            f"{names_en} (see 'equipment_conditions').",
        )
    return {
        "classification": classification,
        "classification_label": dict(CLASSIFICATION_LABELS[classification]),
        "evidence_level": evidence_level,
        "evidence_label": dict(EVIDENCE_LABELS[evidence_level]) if evidence_level in EVIDENCE_LABELS else None,
        "top_finding_id": top_id,
        "top_reading_index": fusion_overall["top_finding_index"],
        "summary": text,
    }


def _event_dict(event: Any) -> dict:
    """Evento declarado con las claves del Context_Module."""
    item = {"timestamp": event.timestamp.isoformat(), "type": event.type}
    if event.description is not None:
        item["description"] = event.description
    return item


# ============================================================
# API pública
# ============================================================

def analyze(
    request: EhdeAnalyzeRequest | Mapping[str, Any], *, rules: str = DEFAULT_FUSION_RULES
) -> dict:
    """
    Análisis híbrido EHDE de las lecturas de un equipo (Req 5, 7.2, 9.2, 10).

    Args:
        request: EhdeAnalyzeRequest o su model_dump() (modo Python o JSON). Un
            diccionario se valida con EhdeAnalyzeRequest.model_validate.
        rules: Reglas del Fusion_Module (fusion.FUSION_RULES). "corrected" (por
            defecto, la que usa POST /api/ehde/analyze) o "original", que reproduce la
            clasificación anterior a la revisión de la tarea 12.1 (la usa el
            experimento comparativo). No forma parte del contrato de la API.

    Returns:
        dict JSON estricto con:
        - 'method' ("ehde"), 'version', 'generated_by' ("deterministic_rules")
        - 'status': "insufficient_information" si el resultado de la serie es
          insuficiente; "completed" en otro caso (con o sin hallazgos)
        - 'notice' {es, en}: patrones inusuales que requieren revisión técnica, no
          fallas confirmadas
        - 'equipment': equipment_id, name, type, category (EQUIPMENT_CATEGORIES),
          category_label, nominal_power_w (W), operation_factor, declared_schedule
        - 'period': {'start', 'end'} (primera y última marca temporal, ISO 8601), 'n_readings'
        - 'overall': classification (fusion.CLASSIFICATIONS; "normal" = sin hallazgo),
          classification_label, evidence_level, evidence_label, top_finding_id,
          top_reading_index, summary {es, en}
        - 'summary': n_readings, n_findings (episodios), n_findings_returned,
          findings_truncated, n_readings_in_findings, findings_by_classification,
          findings_by_evidence_level, readings_by_classification
        - 'findings': lista cronológica de Findings (máximo MAX_FINDINGS), cada uno con
          id, equipment, period {start, end, start_index, end_index, n_readings},
          magnitude {name, unit, label}, classification, classification_label,
          evidence_level, evidence_label, representative_index,
          representative_timestamp, observed_value_w (W), observed_summary
          {min_w, max_w, mean_w}, expected_behavior ({center_w, low_w, high_w,
          spread_w, k, no_variation, basis, basis_label, regime, group_n,
          fallback_reason} o None), deviation ({absolute_w (W), relative_pct (%),
          direction, outside_expected_range} o None), deviation_from_full_series,
          fused_score ([0, 1] o None), agreeing_methods (recuento entero),
          methods_evaluated, methods_flagging, method_flags, disagreement_index,
          contributing_algorithms [{method, family, label, raw_score, threshold,
          normalized_score, flagged, score_reported}], contributions_by_family
          [{family, label, method, normalized_score, weight, effective_weight,
          contribution, flagged, basis}], concordant_families, physical_evidence,
          context, data_quality, possible_causes [{code, text {es, en},
          confirming_data {es, en}}], demonstrated_causes ([]), suggested_actions
          [{code, text {es, en}, requires_qualified_personnel, hazard,
          safety_notice}], limitations [{code, text {es, en}}], explanation
          {summary {es, en}, reasons [{code, method, text {es, en}}], indicators,
          generated_by}, requires_technical_review, confirmed_fault (False), notice
        - 'method_comparison': por método de COMPARED_METHODS {family, label,
          flagged_indices, n_flagged, compared, reason_code, reason, warning_code,
          params}; compared_methods, comparable, pairwise [{methods,
          symmetric_difference, n, only_first, only_second}], union_indices,
          agreement_indices, disagreement_indices (unión menos intersección de los
          métodos comparados), has_disagreement, per_reading [{index, flags,
          n_flagging, n_compared, agreement}], definition, count_note
        - 'per_reading': listas alineadas con las lecturas (timestamps,
          measured_power_w, classification, evidence_level, fused_score,
          agreeing_methods, methods_evaluated, disagreement_index, finding_id,
          expected_center_w, expected_low_w, expected_high_w, baseline_basis)
        - 'equipment_conditions': condiciones persistentes del equipo (ver
          equipment_conditions()), informadas a nivel de equipo y no por lectura; lista
          vacía si no hay ninguna, si la información es insuficiente o si la familia
          física tiene peso 0. Campo añadido en la revisión de la tarea 12.1.
        - 'statistics': summary, robust_zscore, trend, baseline, regime_baselines,
          regime_min_samples y series_conditions (fusion 'series_conditions': recuento
          del factor de potencia bajo y línea base de la eficiencia)
        - 'weights': configured, default, requested, ignored_keys, all_zero,
          status ("hypothesis"), rationale, note
        - 'config': umbrales efectivos y límites físicos aplicados
        - 'data_quality': level, insufficient, status_explanation, n_readings,
          min_samples, min_samples_source, input, fusion (assess_data_quality),
          physics, context, baseline, ambiguity
        - 'traceability': normalización, precedencia y reglas del Fusion_Module,
          incluida la versión de las reglas aplicada (fusion_rules)
        - 'limitations' [{code, text}], 'demonstrated_causes' ([]),
          'confirmed_fault' (False)

    Raises:
        pydantic.ValidationError: Si un diccionario no es un EhdeAnalyzeRequest válido
        TypeError: Si request no es un EhdeAnalyzeRequest ni un diccionario
        ValueError: Si rules no es una de fusion.FUSION_RULES
    """
    if rules not in FUSION_RULES:
        raise ValueError(f"Reglas de fusión desconocidas: {rules!r}. Use una de: {', '.join(FUSION_RULES)}")
    request = _coerce_request(request)
    readings = list(request.readings)
    n = len(readings)
    values = [float(reading.measured_power_w) for reading in readings]
    timestamps = [reading.timestamp for reading in readings]
    config = _resolve_config(request.config)
    weights = _weights_plan(request.weights)
    category = equipment_category(request.equipment.type)

    # 1) Calidad de datos de la entrada
    input_quality = _input_quality(readings)

    # 2) Statistics_Module
    summary_statistics = summarize(values)
    trend = trend_slope(values)
    full_baseline = baseline(values, k=config["robust_z_threshold"])

    # 3) Detectores sobre la misma serie (Req 5.1, 5.2)
    outputs = {
        "zscore": detect_zscore(values, threshold=config["zscore_threshold"]),
        "iqr": detect_iqr(values, multiplier=config["iqr_multiplier"]),
        "robust_zscore": robust_zscores(values, threshold=config["robust_z_threshold"]),
        "isolation_forest": detect_isolation_forest(values, contamination=config["contamination"]),
    }

    # 4) Physics_Module, una evaluación por lectura
    equipment_physics = {"nominal_power_w": request.equipment.nominal_power_w}
    limits = config["physics_limits"] or None
    physics = [assess_reading(reading.model_dump(), equipment_physics, limits) for reading in readings]

    # 5) Context_Module
    context_equipment, schedule_info = _context_equipment(request.equipment)
    context_readings = [_context_reading(reading) for reading in readings]
    declared_events = list(request.context.events) if request.context is not None else []
    declared_dicts = [_event_dict(event) for event in declared_events]
    synthesized_events, omitted_runs = _maintenance_events_from_flags(readings)
    analysis_notes = request.context.notes if request.context is not None else None
    context = build_context(
        context_equipment, context_readings, declared_dicts + synthesized_events, analysis_notes
    )

    # 6) Fusion_Module
    signals = {
        "readings": values,
        **outputs,
        "physics": physics,
        "context": context,
        "min_samples": config["min_samples"],
    }
    if weights["all_zero"]:
        fusion = fuse(signals, None, {
            "level": "insufficient",
            "reason": "Todos los pesos de fusión son 0: ninguna familia está habilitada.",
        }, rules=rules)
    else:
        fusion = fuse(signals, weights["applied"], rules=rules)
    quality = fusion["data_quality"]
    results = fusion["readings"]

    # Comparación por régimen (Req 7.2)
    min_group = max(MIN_SAMPLES_BASELINE, config["min_samples"])
    group_summaries, baselines = _regime_baselines(
        values, context["groups"], full_baseline, min_group, config["robust_z_threshold"]
    )

    # Índices de contexto
    descriptors = [
        {key: item[key] for key in REGIME_KEYS if item.get(key) is not None} for item in context_readings
    ]
    off_hours = {entry["index"] for entry in context["schedule"].get("off_hours", [])}
    maintenance_by_index: dict[int, list[dict]] = {}
    for match in context["maintenance"]:
        index = match.get("nearest_reading_index")
        if match.get("within_window") and isinstance(index, int):
            maintenance_by_index.setdefault(index, []).append({
                "event": dict(match.get("event") or {}),
                "delta_hours": match.get("delta_hours"),
                "evidence_level": match.get("evidence_level"),
            })
    event_order = sorted(range(len(declared_events)), key=lambda i: (declared_events[i].timestamp, i))

    equipment = request.equipment
    schedule = equipment.declared_schedule
    equipment_block = {
        "equipment_id": equipment.equipment_id,
        "name": equipment.name,
        "type": equipment.type,
        "category": category,
        "category_label": dict(CATEGORY_LABELS[category]),
        "nominal_power_w": equipment.nominal_power_w,
        "operation_factor": equipment.operation_factor,
        "declared_schedule": None if schedule is None else {
            "start_hour": schedule.start_hour,
            "end_hour": schedule.end_hour,
            "days": None if schedule.days is None else list(schedule.days),
        },
    }
    context_ambiguous = bool(context["data_quality"]["ambiguous"])
    state = _Analysis(
        request=request,
        values=values,
        timestamps=timestamps,
        config=config,
        category=category,
        equipment_ref={key: equipment_block[key] for key in ("equipment_id", "name", "type", "category")},
        physics=physics,
        results=results,
        quality=quality,
        baselines=baselines,
        full_baseline=full_baseline,
        min_group=min_group,
        descriptors=descriptors,
        reference_regime=dict(context["regime"]["reference_regime"] or {}),
        context_ambiguous=context_ambiguous,
        off_hours=off_hours,
        maintenance_by_index=maintenance_by_index,
        event_times=[declared_events[i].timestamp for i in event_order],
        events_sorted=[declared_dicts[i] for i in event_order],
        schedule_info=schedule_info,
        analysis_notes=analysis_notes,
        insufficient_reason=_global_insufficient_reason(quality, weights["all_zero"]),
        efficiency_baseline=dict(fusion["series_conditions"]["efficiency"]),
    )
    # Condiciones persistentes del equipo: solo con información suficiente y con la
    # familia física habilitada (peso > 0)
    conditions = []
    if quality["level"] != "insufficient" and weights["effective"].get("physical", 0.0) > 0.0:
        conditions = equipment_conditions(
            fusion["series_conditions"], category, min_samples=config["min_samples"]
        )

    # 7) Findings: episodios, priorizados si superan MAX_FINDINGS
    episodes = _episodes(results)
    representatives = [_representative(state, start, end) for _, start, end in episodes]
    ranked = sorted(range(len(episodes)), key=lambda i: _priority(state, episodes[i][1], representatives[i]))
    kept = sorted(ranked[:MAX_FINDINGS])
    findings = [_build_finding(state, *episodes[i], representatives[i]) for i in kept]
    finding_ids: list[str | None] = [None] * n
    for finding in findings:
        for index in range(finding["period"]["start_index"], finding["period"]["end_index"] + 1):
            finding_ids[index] = finding["id"]

    findings_by_classification = {name: 0 for name in FINDING_CLASSIFICATIONS}
    findings_by_evidence = {name: 0 for name in EVIDENCE_LEVELS}
    for (classification, _start, _end), representative in zip(episodes, representatives):
        findings_by_classification[classification] += 1
        level = results[representative]["evidence_level"]
        if level in findings_by_evidence:
            findings_by_evidence[level] += 1
    summary = {
        "n_readings": n,
        "n_findings": len(episodes),
        "n_findings_returned": len(findings),
        "findings_truncated": len(findings) < len(episodes),
        "n_readings_in_findings": sum(end - start + 1 for _, start, end in episodes),
        "findings_by_classification": findings_by_classification,
        "findings_by_evidence_level": findings_by_evidence,
        "readings_by_classification": {
            name: fusion["summary"]["classification_counts"].get(name, 0) for name in CLASSIFICATIONS
        },
    }

    fusion_overall = fusion["overall"]
    top_index = fusion_overall["top_finding_index"]
    top_id = finding_ids[top_index] if isinstance(top_index, int) and 0 <= top_index < n else None
    overall = _overall_block(state, fusion_overall, summary, findings, top_id, conditions)
    status = "insufficient_information" if overall["classification"] == "insufficient_information" else "completed"

    interval_h = input_quality["timestamps"]["interval_h"]
    slope = trend["slope"]
    robust = outputs["robust_zscore"]
    statistics_block = {
        "summary": summary_statistics,
        "robust_zscore": {
            "median": robust["median"],
            "mad": robust["mad"],
            "threshold": robust["threshold"],
            "scores": list(robust["scores"]),
            "flagged_indices": _flagged_indices(robust, n),
            "warning": robust["warning"],
            "warning_code": robust["warning_code"],
        },
        "trend": {
            "slope_w_per_reading": slope,
            "intercept_w": trend["intercept"],
            "slope_w_per_hour": slope / interval_h if slope is not None and interval_h else None,
            "equispaced": input_quality["timestamps"]["equispaced"],
            "warning": trend["warning"],
            "warning_code": trend["warning_code"],
            "note": TREND_NOTE,
        },
        "baseline": full_baseline,
        "regime_baselines": group_summaries,
        "regime_min_samples": min_group,
        "series_conditions": fusion["series_conditions"],
    }

    flag_counts = Counter(flag["code"] for item in physics for flag in item["data_quality_flags"])
    not_computable_counts = Counter(entry["magnitude"] for item in physics for entry in item["not_computable"])
    basis_counts = Counter(info["basis"] or "not_estimable" for info in baselines)
    data_quality = {
        "level": quality["level"],
        "insufficient": quality["level"] == "insufficient",
        "status_explanation": _quality_explanation(quality["level"], state.insufficient_reason),
        "n_readings": n,
        "min_samples": config["min_samples"],
        "min_samples_source": config["min_samples_source"],
        "input": input_quality,
        "fusion": quality,
        "physics": {
            "readings_with_quality_flags": sum(1 for item in physics if item["data_quality_flags"]),
            "flag_counts": dict(sorted(flag_counts.items())),
            "not_computable_counts": dict(sorted(not_computable_counts.items())),
        },
        "context": context["data_quality"],
        "baseline": {
            "regime_group_readings": basis_counts.get("regime_group", 0),
            "full_series_readings": basis_counts.get("full_series", 0),
            "not_estimable_readings": basis_counts.get("not_estimable", 0),
        },
        "ambiguity": None if not context_ambiguous else _t(
            "Sin régimen/estado/nivel de carga declarado: una desviación no puede distinguirse de un cambio "
            "legítimo de condiciones (Req 7.4).",
            "No declared regime, state or load level: a deviation cannot be told apart from a legitimate change "
            "of conditions (Req 7.4).",
        ),
    }

    result = {
        "method": EHDE_METHOD,
        "version": EHDE_VERSION,
        "generated_by": GENERATED_BY,
        "status": status,
        "notice": NOTICE,
        "equipment": equipment_block,
        "period": {"start": timestamps[0].isoformat(), "end": timestamps[-1].isoformat(), "n_readings": n},
        "overall": overall,
        "summary": summary,
        "findings": findings,
        "equipment_conditions": conditions,
        "method_comparison": _method_comparison(outputs, quality["methods"], n),
        "per_reading": {
            "timestamps": [moment.isoformat() for moment in timestamps],
            "measured_power_w": values,
            "classification": [item["classification"] for item in results],
            "evidence_level": [item["evidence_level"] for item in results],
            "fused_score": [item["fused_score"] for item in results],
            "agreeing_methods": [item["agreeing_methods"] for item in results],
            "methods_evaluated": [item["methods_evaluated"] for item in results],
            "disagreement_index": [item["disagreement_index"] for item in results],
            "finding_id": finding_ids,
            "expected_center_w": [None if info["expected"] is None else info["expected"]["center_w"] for info in baselines],
            "expected_low_w": [None if info["expected"] is None else info["expected"]["low_w"] for info in baselines],
            "expected_high_w": [None if info["expected"] is None else info["expected"]["high_w"] for info in baselines],
            "baseline_basis": [info["basis"] for info in baselines],
        },
        "statistics": statistics_block,
        "weights": {
            "configured": weights["effective"],
            "default": dict(DEFAULT_WEIGHTS),
            "requested": weights["requested"],
            "ignored_keys": weights["ignored_keys"],
            "all_zero": weights["all_zero"],
            "status": "hypothesis",
            "rationale": fusion["weights"]["rationale"],
            "note": WEIGHTS_NOTE,
        },
        "config": {
            **{
                key: config[key]
                for key in (
                    "zscore_threshold", "iqr_multiplier", "contamination", "robust_z_threshold",
                    "min_samples", "min_samples_source",
                )
            },
            "physics_limits": physics[0]["limits_applied"],
        },
        "data_quality": data_quality,
        "traceability": {
            "pipeline": [
                "data_quality", "statistics", "detectors", "method_comparison", "physics", "context",
                "fusion", "findings",
            ],
            "normalization": fusion["normalization"],
            "precedence": fusion["precedence"],
            "fusion_disagreement_definition": fusion["disagreement_definition"],
            "evidence_rule": fusion["evidence_rule"],
            "fusion_rules": fusion["rules"],
            "fusion_rules_description": fusion["rules_description"],
        },
        "limitations": _global_limitations(
            n=n,
            quality=quality,
            config=config,
            input_quality=input_quality,
            context_ambiguous=context_ambiguous,
            group_summaries=group_summaries,
            min_group=min_group,
            schedule_info=schedule_info,
            declared_event_types=[event.type for event in declared_events],
            omitted_maintenance_runs=omitted_runs,
            weights=weights,
            truncated=summary["findings_truncated"],
        ),
        "demonstrated_causes": [],
        "confirmed_fault": False,
    }
    return _json_safe(result)
