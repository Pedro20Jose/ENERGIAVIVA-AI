"""
Generador de conjuntos de datos sintéticos reproducibles (Demo_Generator, Req 16.1-16.3).

Lo comparten el modo demo (GET /api/demo/dataset, tarea 5.2) y el experimento
comparativo (backend/experiments/compare_detectors.py, tarea 12.1). Cada escenario
se construye con un modelo físico sencillo y documentado; la verdad fundamental
se guarda aparte y nunca se entrega a los detectores.

Contrato (claves de nivel superior, en este orden):
    metadata      procedencia: synthetic=True, data_source="demo", semilla, perfil,
                  versión del generador, período y advertencia bilingüe.
    installations instalaciones residencial, comercial e industrial.
    equipment     campos de EquipmentContext (app/models/schemas_ehde.py) +
                  installation_id, name_en y serial_number.
    readings      campos de EhdeReading + reading_id, equipment_id e installation_id.
                  Ordenadas por equipo y, dentro de cada equipo, por marca temporal.
                  Una variable opcional ausente no aparece: no se escribe None ni un
                  valor inventado.
    events        eventos declarados: campos de ContextEvent + event_id,
                  equipment_id, installation_id y description_en.
    ground_truth  verdad fundamental SEPARADA (Req 16.3): 'labels' (reading_id →
                  categoría, exactamente una por lectura), 'categories' (definición
                  de cada categoría), 'equipment' (escenario y parámetros inyectados
                  por equipo) y 'usage'.

Las lecturas no llevan etiquetas ni pistas de la verdad fundamental: las
categorías no declaradas (consumo excesivo, valores atípicos, pérdida de
eficiencia) tienen el mismo contexto declarado que las lecturas normales del
mismo equipo. El dataset no incluye resultados de detección: la persona usuaria
ejecuta los algoritmos (Req 16.4).

Perfiles: PROFILES ("full", "compact") son los perfiles completos, con las tres
instalaciones y todas las categorías. SCENARIO_PROFILES ("commercial",
"residential", tarea 15.2) son opcionales: una sola instalación propia con equipos
y flujos aleatorios propios y solo algunas categorías, con las mismas reglas de
verdad fundamental; no alteran los perfiles completos.

Determinismo: misma semilla y perfil ⇒ mismo dataset byte a byte. Cada componente
usa su propio generador numpy.random.default_rng([seed, STREAM_ID]), sembrado por
la semilla y un identificador fijo, de modo que añadir un equipo no cambia los
demás. Las marcas temporales derivan de la fecha base constante BASE_DATE (lunes
2026-05-04 00:00, hora local sin zona horaria), nunca de la hora actual.

Unidades: potencias en W (aparente en VA), corriente en A, resistencia en Ω,
temperatura en °C, duración en h y nivel de carga en fracción de la nominal.

Coherencia física por construcción: P_activa ≤ S (factor de potencia ≤ 1),
P_útil ≤ P_medida (eficiencia ≤ 1), P_max ≥ P_medida y potencias finitas ≥ 0. El
factor de potencia, la corriente y la salida útil solo se informan con carga
> PF_REPORTING_MIN_LOAD (corte de baja carga del medidor sintético). La potencia
medida es la potencia activa de entrada (misma convención que physics.py).

Funciones puras: no hay estado global mutable; cada llamada devuelve objetos nuevos.
"""

import copy
import math
import numbers
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from types import MappingProxyType
from typing import Any, Literal, get_args

import numpy as np

from app.config import MAX_READINGS

# ============================================================
# Identidad, calendario y perfiles
# ============================================================

GENERATOR_NAME = "energiaviva-demo-generator"
GENERATOR_VERSION = "1.0.0"

# Fecha base constante: lunes 2026-05-04 00:00, hora local sin zona horaria.
BASE_DATE = datetime(2026, 5, 4)
INTERVAL_H = 1.0  # lecturas horarias; cada marca temporal es el inicio de la lectura

DEFAULT_SEED = 42
MAX_SEED = 2**32 - 1

# Perfiles completos: cada uno contiene todas las categorías de CATEGORIES (los usa
# el experimento comparativo 12.1).
CoreProfileName = Literal["full", "compact"]
# Perfiles opcionales de un solo caso (tarea 15.2): una instalación, algunas
# categorías y equipos propios con flujos aleatorios propios; no alteran los
# perfiles completos.
ScenarioProfileName = Literal["commercial", "residential"]
ProfileName = Literal["full", "compact", "commercial", "residential"]
PROFILES: tuple[str, ...] = get_args(CoreProfileName)
SCENARIO_PROFILES: tuple[str, ...] = get_args(ScenarioProfileName)
ALL_PROFILES: tuple[str, ...] = PROFILES + SCENARIO_PROFILES
assert ALL_PROFILES == get_args(ProfileName), "ProfileName debe listar todos los perfiles"
DEFAULT_PROFILE: ProfileName = "full"

# ============================================================
# Vocabularios del contrato
# ============================================================

CategoryCode = Literal[
    "normal",
    "legitimate_variation",
    "regime_change",
    "excess_consumption",
    "outlier",
    "maintenance_test",
    "efficiency_loss",
    "insufficient_data",
]
CATEGORIES: tuple[str, ...] = get_args(CategoryCode)

# Estados operativos declarados que pueden aparecer en las lecturas. Son contexto
# declarado por la persona operadora, no etiquetas de la verdad fundamental.
OperatingStateCode = Literal["normal", "extra_shift", "high_load", "maintenance"]
DECLARED_OPERATING_STATES: tuple[str, ...] = get_args(OperatingStateCode)

EfficiencyScenarioCode = Literal[
    "not_measured", "efficiency_degradation", "high_power_factor", "low_power_factor"
]
EFFICIENCY_SCENARIOS: tuple[str, ...] = get_args(EfficiencyScenarioCode)

InstallationTypeCode = Literal["residential", "commercial", "industrial"]
INSTALLATION_TYPES: tuple[str, ...] = get_args(InstallationTypeCode)

EquipmentTypeCode = Literal["compressor", "pump", "motor", "hvac", "refrigeration", "water_heater"]
EQUIPMENT_TYPES: tuple[str, ...] = get_args(EquipmentTypeCode)

# Definición de cada categoría: (is_anomaly, requires_review, declared, es, en)
#   is_anomaly      el generador alteró la lectura respecto del modelo normal del equipo
#   requires_review problema energético o físico real que la plataforma debe reportar
#   declared        el contexto declarado (operating_state, load_level,
#                   maintenance_event o un evento) explica la desviación
_CATEGORY_SPECS: Mapping[str, tuple[bool, bool, bool, str, str]] = MappingProxyType({
    "normal": (
        False, False, False,
        "Comportamiento normal con variación realista: ciclos diarios, días laborables y "
        "fines de semana, clima y ruido de medida.",
        "Normal behaviour with realistic variation: daily cycles, weekdays and weekends, "
        "weather and measurement noise.",
    ),
    "legitimate_variation": (
        True, False, True,
        "Variación operativa temporal declarada (turno extra con operating_state y "
        "load_level, más un evento schedule_change): el contexto la explica; no es un problema.",
        "Declared temporary operating variation (extra shift with operating_state and "
        "load_level, plus a schedule_change event): the context explains it; not a problem.",
    ),
    "regime_change": (
        True, False, True,
        "Cambio de régimen persistente declarado (vitrinas nuevas conectadas: operating_state "
        "'high_load' y evento load_change): el contexto lo explica; no es un problema.",
        "Declared persistent regime change (new display cases connected: operating_state "
        "'high_load' and a load_change event): the context explains it; not a problem.",
    ),
    "excess_consumption": (
        True, True, False,
        "Consumo excesivo sostenido no declarado: fuga de aire comprimido que obliga al "
        "compresor a funcionar fuera de horario y sube la carga en turno.",
        "Undeclared sustained excess consumption: a compressed-air leak keeps the compressor "
        "running off-hours and raises the on-shift load.",
    ),
    "outlier": (
        True, True, False,
        "Valor atípico puntual no declarado. En el compresor supera la nominal más la "
        "tolerancia (posible error de medición); en la bomba queda por debajo de la nominal.",
        "Undeclared point outlier. On the compressor it exceeds nominal plus tolerance "
        "(possible metering error); on the pump it stays below nominal.",
    ),
    "maintenance_test": (
        True, False, True,
        "Anomalía estadística que no es un problema físico: parada y prueba de arranque a "
        "velocidad máxima durante un mantenimiento declarado, dentro de la tolerancia sobre "
        "la nominal.",
        "Statistical anomaly that is not a physical problem: stop and full-speed start-up "
        "test during declared maintenance, within the tolerance over nominal.",
    ),
    "efficiency_loss": (
        True, True, False,
        "Pérdida de eficiencia no declarada (desgaste del rodete): baja la salida útil con "
        "una potencia de entrada similar; casi invisible en la serie de potencia.",
        "Undeclared efficiency loss (impeller wear): useful output drops with a similar input "
        "power; almost invisible in the power series.",
    ),
    "insufficient_data": (
        False, False, False,
        "Lecturas de un equipo con menos muestras que el mínimo de los detectores: ningún "
        "método puede estimarse.",
        "Readings of an equipment with fewer samples than the detectors' minimum: no method "
        "can be estimated.",
    ),
})

# Vista de solo lectura de las banderas de cada categoría (para el experimento 12.1).
CATEGORY_FLAGS: Mapping[str, Mapping[str, bool]] = MappingProxyType({
    code: MappingProxyType({"is_anomaly": spec[0], "requires_review": spec[1], "declared": spec[2]})
    for code, spec in _CATEGORY_SPECS.items()
})

# ============================================================
# Identificadores y campos del contrato
# ============================================================

INDUSTRIAL_INSTALLATION_ID = "demo-inst-industrial"
COMMERCIAL_INSTALLATION_ID = "demo-inst-commercial"
RESIDENTIAL_INSTALLATION_ID = "demo-inst-residential"

COMPRESSOR_ID = "demo-eq-compressor"      # caso industrial detallado (Req 16.2)
PUMP_ID = "demo-eq-pump"
MOTOR_ID = "demo-eq-motor"                # caso de datos insuficientes
HVAC_ID = "demo-eq-hvac"
REFRIGERATION_ID = "demo-eq-refrigeration"
WATER_HEATER_ID = "demo-eq-water-heater"

# Perfiles opcionales (tarea 15.2): instalaciones y equipos propios
SHOP_INSTALLATION_ID = "demo-inst-shop"
HOME_INSTALLATION_ID = "demo-inst-home"
SHOP_HVAC_ID = "demo-eq-shop-hvac"
SHOP_REFRIGERATION_ID = "demo-eq-shop-refrigeration"
HOME_WATER_HEATER_ID = "demo-eq-home-water-heater"
HOME_HVAC_ID = "demo-eq-home-hvac"

# Campos que el dataset añade a los esquemas del EHDE; build_ehde_payload los quita.
READING_ID_FIELDS: tuple[str, ...] = ("reading_id", "equipment_id", "installation_id")
EQUIPMENT_EXTRA_FIELDS: tuple[str, ...] = ("installation_id", "name_en", "serial_number")
EVENT_EXTRA_FIELDS: tuple[str, ...] = ("event_id", "equipment_id", "installation_id", "description_en")

# Mínimos de muestras de los detectores existentes: detect_zscore, detect_iqr y
# statistics.robust_zscores requieren 4 lecturas; detect_isolation_forest, 10.
MIN_DETECTOR_SAMPLES = 10
# El equipo con datos insuficientes tiene menos lecturas que cualquiera de esos mínimos.
INSUFFICIENT_READINGS = 3

# ============================================================
# Constantes del modelo físico (hipótesis del generador, no datos reales)
# ============================================================

PF_REPORTING_MIN_LOAD = 0.05   # el medidor solo informa FP, corriente y salida útil por encima
LINE_VOLTAGE_V = 400.0         # tensión de línea trifásica
SQRT3 = math.sqrt(3.0)
OUTLIER_MIN_GAP_H = 6          # separación mínima entre valores atípicos puntuales
DECLARED_CONTEXT_MARGIN_H = 24  # los valores atípicos quedan a más de 24 h de lo declarado

# Turnos de la planta industrial: lunes a viernes de 06:00 a 22:00
PLANT_SHIFT_HOURS = (6, 22)
PLANT_DAYS = (0, 1, 2, 3, 4)
# Actividad relativa por día de la semana (lunes … domingo)
WEEKDAY_ACTIVITY = (0.97, 1.0, 1.0, 1.0, 0.95, 1.0, 1.0)

# Compresor de tornillo carga/vacío (fracciones de la nominal)
CMP_NOMINAL_W = 37_000.0
CMP_LOADED = 0.98
CMP_UNLOADED = 0.28
CMP_STANDBY = 0.025
# Demanda de aire en turno, fracción de la capacidad, por hora del día (0 fuera de turno)
CMP_DEMAND_BY_HOUR = (
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    0.55, 0.70, 0.74, 0.76, 0.76, 0.74, 0.58, 0.70, 0.64, 0.72, 0.75, 0.74, 0.72, 0.70, 0.66, 0.52,
    0.0, 0.0,
)
EXTRA_SHIFT_START_HOUR = 6
EXTRA_SHIFT_HOURS = (6, 8)
EXTRA_SHIFT_DEMAND = 0.70
EXTRA_SHIFT_DEMAND_RANGE = (0.60, 0.80)
EXTRA_SHIFT_LOAD_LEVEL = 0.75
LEAK_FRACTION = (0.12, 0.18)        # fuga, fracción de la capacidad de aire
LEAK_UNLOADED_RUN = (0.65, 0.95)    # parte del tiempo sin carga que sigue girando en vacío
CMP_OUTLIER_LOAD = (1.35, 1.60)

# Bomba centrífuga con variador, 24/7
PMP_NOMINAL_W = 15_000.0
PMP_LOAD_OFF = 0.47
PMP_LOAD_PRODUCTION = 0.56
PMP_POWER_FACTOR = (0.92, 0.95)
PMP_TEST_POWER_FACTOR = (0.93, 0.95)
PMP_EFFICIENCY = (0.64, 0.68)       # eficiencia "de la red al agua" P_hidráulica / P_eléctrica
PMP_TEST_LOAD = (1.01, 1.07)        # prueba a velocidad máxima: sobre la nominal, dentro del +10 %
PMP_OUTLIER_LOAD = (0.85, 0.95)
PMP_FEEDER_RESISTANCE_OHM = 0.0645  # un conductor de la acometida
MAINTENANCE_START_HOURS = (8, 12)
USEFUL_OUTPUT_DROP = (0.10, 0.15)
INPUT_POWER_RISE = (0.02, 0.05)

# Motor recién instalado (datos insuficientes)
MOT_NOMINAL_W = 7_500.0
MOT_LOAD = 0.70
MOT_START_HOURS = (8, 15)

# Clima del sitio comercial
T_BASE_C = 24.0
T_DAILY_AMPLITUDE_C = 5.0
T_PEAK_HOUR = 15
T_ANOMALY_LIMIT_C = 4.0
HOT_SPELL_DELTA_C = (4.0, 6.0)

# Climatización rooftop
HVAC_NOMINAL_W = 18_000.0
HVAC_SCHEDULE_HOURS = (7, 21)
HVAC_BALANCE_TEMP_C = 20.0
HVAC_BASE_LOAD = 0.12
HVAC_LOAD_PER_C = 0.045
HVAC_STANDBY = 0.02
HVAC_POWER_FACTOR = (0.94, 0.97)

# Central de frío 24/7
REF_NOMINAL_W = 12_000.0
REF_LOAD_CLOSED = 0.38
REF_LOAD_OPEN = 0.50
REF_STORE_HOURS = (8, 21)
REF_AMBIENT_SENSITIVITY = 0.010     # por °C respecto de T_BASE_C
REF_DEFROST_HOURS = (2, 8, 14, 20)
REF_RECOVERY_HOURS = (3, 9, 15, 21)
REF_DEFROST_FACTOR = 0.60
REF_RECOVERY_FACTOR = 1.18
REF_POWER_FACTOR = (0.74, 0.80)
REGIME_CHANGE_HOURS = (8, 10)
REGIME_LOAD_INCREASE = (0.30, 0.40)

# Calentador eléctrico de agua (carga resistiva, nunca supera la nominal)
WH_NOMINAL_W = 3_000.0
WH_STANDBY = 0.03
WH_MAX_LOAD = 0.98

# --- Perfil 'commercial': local comercial (tarea 15.2) ---
# Abre de lunes a sábado de 09:00 a 20:00; cierra el domingo.
SHOP_OPEN_HOURS = (9, 20)
SHOP_DAYS = (0, 1, 2, 3, 4, 5)
# Climatización del local: horario declarado de 08:00 (preacondicionamiento) a 20:00
SHOP_HVAC_NOMINAL_W = 9_000.0
SHOP_HVAC_SCHEDULE_HOURS = (8, 20)
LATE_OPENING_HOURS = (20, 23)          # apertura ampliada declarada, 3 h
LATE_OPENING_LOAD_LEVEL = 0.40
LATE_OPENING_LOAD_RANGE = (0.34, 0.46)
SHOP_HVAC_NIGHT_LOAD_RANGE = (0.10, 0.60)  # equipo sin apagar fuera de horario
# Vitrinas refrigeradas 24/7 con cortinas nocturnas (menos carga con el local cerrado)
SHOP_REF_NOMINAL_W = 4_000.0
SHOP_REF_LOAD_OPEN = 0.45
SHOP_REF_LOAD_CLOSED = 0.32
SHOP_REF_OUTLIER_LOAD = (0.88, 0.97)   # por debajo de la nominal

# --- Perfil 'residential': vivienda (tarea 15.2) ---
# Climatización split doméstica, horario declarado de 15:00 a 23:00 todos los días
HOME_HVAC_NOMINAL_W = 2_600.0
HOME_HVAC_SCHEDULE_HOURS = (15, 23)
HOME_HVAC_BALANCE_TEMP_C = 21.0
HOME_HVAC_BASE_LOAD = 0.15
HOME_HVAC_LOAD_PER_C = 0.035
HOME_HVAC_MAX_LOAD = 0.80
HOME_HVAC_OUTLIER_LOAD = (0.90, 0.98)  # por debajo de la nominal

# Flujos aleatorios por componente: el identificador nunca cambia.
_STREAM_IDS: Mapping[str, int] = MappingProxyType({
    "plant": 1,
    "weather": 2,
    "compressor": 3,
    "pump": 4,
    "motor": 5,
    "hvac": 6,
    "refrigeration": 7,
    "water_heater": 8,
    # Perfiles opcionales (tarea 15.2): flujos nuevos, solo en esos perfiles
    "shop_hvac": 9,
    "shop_refrigeration": 10,
    "home_water_heater": 11,
    "home_hvac": 12,
})

# ============================================================
# Textos
# ============================================================

SYNTHETIC_WARNING = MappingProxyType({
    "es": (
        "Datos SINTÉTICOS generados para demostración y validación: no son mediciones "
        "reales; instalaciones, equipos, ubicaciones y valores son ficticios."
    ),
    "en": (
        "SYNTHETIC data generated for demonstration and validation: these are not real "
        "measurements; installations, equipment, locations and values are fictitious."
    ),
})
_TIME_REFERENCE = MappingProxyType({
    "es": "Hora local de la instalación sin zona horaria (ISO 8601); cada marca temporal es el inicio de una lectura horaria.",
    "en": "Installation local time without time zone (ISO 8601); each timestamp is the start of an hourly reading.",
})
_GROUND_TRUTH_USAGE = MappingProxyType({
    "es": (
        "Verdad fundamental del generador: úsese solo para evaluar resultados después de "
        "ejecutar los detectores. Nunca se envía a los detectores ni al EHDE."
    ),
    "en": (
        "Generator ground truth: use it only to evaluate results after running the "
        "detectors. It is never sent to the detectors or to the EHDE."
    ),
})

_INSTALLATIONS: tuple[Mapping[str, str], ...] = (
    MappingProxyType({
        "installation_id": INDUSTRIAL_INSTALLATION_ID,
        "name": "Planta industrial demo",
        "name_en": "Demo industrial plant",
        "type": "industrial",
        "location": "Sitio sintético A (sin dirección real)",
        "location_en": "Synthetic site A (no real address)",
    }),
    MappingProxyType({
        "installation_id": COMMERCIAL_INSTALLATION_ID,
        "name": "Supermercado demo",
        "name_en": "Demo supermarket",
        "type": "commercial",
        "location": "Sitio sintético B (sin dirección real)",
        "location_en": "Synthetic site B (no real address)",
    }),
    MappingProxyType({
        "installation_id": RESIDENTIAL_INSTALLATION_ID,
        "name": "Vivienda demo",
        "name_en": "Demo home",
        "type": "residential",
        "location": "Sitio sintético C (sin dirección real)",
        "location_en": "Synthetic site C (no real address)",
    }),
)

_SHOP_INSTALLATION: Mapping[str, str] = MappingProxyType({
    "installation_id": SHOP_INSTALLATION_ID,
    "name": "Local comercial demo",
    "name_en": "Demo shop",
    "type": "commercial",
    "location": "Sitio sintético D (sin dirección real)",
    "location_en": "Synthetic site D (no real address)",
})
_HOME_INSTALLATION: Mapping[str, str] = MappingProxyType({
    "installation_id": HOME_INSTALLATION_ID,
    "name": "Vivienda demo con climatización",
    "name_en": "Demo home with air conditioning",
    "type": "residential",
    "location": "Sitio sintético E (sin dirección real)",
    "location_en": "Synthetic site E (no real address)",
})


# ============================================================
# Estructuras internas
# ============================================================

@dataclass(frozen=True)
class _ProfileSpec:
    """Ventanas de los escenarios de un perfil: días o horas desde BASE_DATE, [mín, máx]."""

    days: int
    extra_shift_saturdays: tuple[int, ...]
    leak_start_hours: tuple[int, int]
    compressor_outliers: int
    maintenance_days: tuple[int, int]
    efficiency_loss_hours: tuple[int, int]
    efficiency_ramp_hours: int
    pump_outliers: int
    regime_change_days: tuple[int, int]
    hot_spell_days: tuple[int, int]
    hot_spell_length_days: tuple[int, int]


# full: 3 semanas (el caso industrial con lecturas horarias de varias semanas).
# compact: 1 semana con todas las categorías, para respuestas rápidas.
_PROFILE_SPECS: Mapping[str, _ProfileSpec] = MappingProxyType({
    "full": _ProfileSpec(
        days=21,
        extra_shift_saturdays=(5, 12),
        leak_start_hours=(13 * 24, 15 * 24 + 23),
        compressor_outliers=3,
        maintenance_days=(2, 9),
        efficiency_loss_hours=(12 * 24, 14 * 24 + 23),
        efficiency_ramp_hours=36,
        pump_outliers=3,
        regime_change_days=(13, 15),
        hot_spell_days=(3, 13),
        hot_spell_length_days=(3, 4),
    ),
    "compact": _ProfileSpec(
        days=7,
        extra_shift_saturdays=(5,),
        leak_start_hours=(6 * 24, 6 * 24 + 6),
        compressor_outliers=2,
        maintenance_days=(1, 1),
        efficiency_loss_hours=(4 * 24, 4 * 24 + 12),
        efficiency_ramp_hours=12,
        pump_outliers=2,
        regime_change_days=(4, 5),
        hot_spell_days=(1, 3),
        hot_spell_length_days=(2, 3),
    ),
})


@dataclass(frozen=True)
class _ScenarioSpec:
    """Ventanas de los perfiles opcionales: días desde BASE_DATE, [mín, máx]."""

    days: int
    hot_spell_days: tuple[int, int]
    hot_spell_length_days: tuple[int, int]
    late_opening_days: tuple[int, int]
    shop_hvac_night_days: tuple[int, int]
    shop_refrigeration_night_days: tuple[int, int]
    shop_refrigeration_outliers: int
    habit_change_days: tuple[int, int]
    home_hvac_outliers: int


# commercial y residential: 2 semanas horarias. La apertura ampliada declarada cae de
# martes a viernes de la primera semana; lo no declarado empieza la segunda semana, a
# más de DECLARED_CONTEXT_MARGIN_H de lo declarado. El cambio de hábito empieza el día
# 8-10: el régimen nuevo cubre menos de la mitad de la serie.
_SCENARIO_SPEC = _ScenarioSpec(
    days=14,
    hot_spell_days=(2, 9),
    hot_spell_length_days=(2, 3),
    late_opening_days=(1, 4),
    shop_hvac_night_days=(7, 9),
    shop_refrigeration_night_days=(8, 10),
    shop_refrigeration_outliers=2,
    habit_change_days=(8, 10),
    home_hvac_outliers=2,
)


@dataclass(frozen=True, eq=False)
class _Calendar:
    """Eje temporal horario del perfil."""

    days: int
    index: np.ndarray        # horas desde BASE_DATE
    hour_of_day: np.ndarray
    day: np.ndarray
    weekday: np.ndarray      # 0 = lunes … 6 = domingo
    plant_on: np.ndarray     # dentro de los turnos de la planta industrial
    timestamps: tuple[str, ...]

    @property
    def hours(self) -> int:
        return self.days * 24


@dataclass(frozen=True, eq=False)
class _Weather:
    """Temperatura ambiente horaria del sitio comercial y la ola de calor inyectada."""

    temperature_c: np.ndarray
    hot_spell_start_day: int
    hot_spell_days: int
    hot_spell_delta_c: float


@dataclass(frozen=True, eq=False)
class _Series:
    """Resultado de un equipo: catálogo, lecturas sin ids, etiquetas, eventos y verdad."""

    code: str
    equipment: dict
    rows: list
    labels: list
    events: list
    truth: dict


# ============================================================
# Utilidades
# ============================================================

def _validate_seed(seed: Any) -> int:
    """Valida la semilla: entero (no bool) en [0, MAX_SEED]."""
    if isinstance(seed, bool) or not isinstance(seed, numbers.Integral):
        raise ValueError(f"La semilla debe ser un entero entre 0 y {MAX_SEED}")
    value = int(seed)
    if not 0 <= value <= MAX_SEED:
        raise ValueError(f"La semilla debe ser un entero entre 0 y {MAX_SEED}")
    return value


def _profile_spec(profile: Any) -> _ProfileSpec:
    if not isinstance(profile, str) or profile not in _PROFILE_SPECS:
        raise ValueError(f"Perfil no admitido. Use uno de: {', '.join(ALL_PROFILES)}")
    return _PROFILE_SPECS[profile]


def _rng(seed: int, stream: str) -> np.random.Generator:
    """Generador propio de un componente: default_rng sembrado por (semilla, flujo)."""
    return np.random.default_rng([seed, _STREAM_IDS[stream]])


def _calendar(days: int) -> _Calendar:
    index = np.arange(days * 24)
    hour_of_day = index % 24
    day = index // 24
    weekday = day % 7  # BASE_DATE es lunes
    plant_on = (
        np.isin(weekday, PLANT_DAYS)
        & (hour_of_day >= PLANT_SHIFT_HOURS[0])
        & (hour_of_day < PLANT_SHIFT_HOURS[1])
    )
    timestamps = tuple((BASE_DATE + timedelta(hours=int(hour))).isoformat() for hour in index)
    return _Calendar(days, index, hour_of_day, day, weekday, plant_on, timestamps)


def _rounded(values: np.ndarray, decimals: int) -> list[float]:
    """Valores redondeados como float de Python (representación JSON estable)."""
    return np.round(np.asarray(values, dtype=float), decimals).tolist()


def _present(values: Sequence[Any], mask: np.ndarray) -> list[Any]:
    """El valor donde la variable se informa; None (se omite) donde no."""
    return [value if flag else None for value, flag in zip(values, mask.tolist())]


def _rows(columns: Mapping[str, Sequence[Any]]) -> list[dict]:
    """Filas de lectura en el orden de las columnas; omite los None (variable ausente)."""
    names = tuple(columns)
    return [
        {name: value for name, value in zip(names, values) if value is not None}
        for values in zip(*(columns[name] for name in names))
    ]


def _pick_separated(
    rng: np.random.Generator, candidates: np.ndarray, count: int, min_gap: int = OUTLIER_MIN_GAP_H
) -> list[int]:
    """Elige 'count' posiciones de 'candidates' separadas al menos 'min_gap' horas."""
    pool = [int(candidate) for candidate in candidates]
    chosen: list[int] = []
    for _ in range(count):
        if not pool:
            # Error de configuración de un perfil, no de los datos.
            raise RuntimeError("La ventana de valores atípicos no tiene candidatos suficientes")
        pick = pool[int(rng.integers(len(pool)))]
        chosen.append(pick)
        pool = [candidate for candidate in pool if abs(candidate - pick) >= min_gap]
    return sorted(chosen)


def _event(timestamp: str, event_type: str, description_es: str, description_en: str) -> dict:
    return {
        "timestamp": timestamp,
        "type": event_type,
        "description": description_es,
        "description_en": description_en,
    }


def _plant_schedule() -> dict:
    return {
        "start_hour": float(PLANT_SHIFT_HOURS[0]),
        "end_hour": float(PLANT_SHIFT_HOURS[1]),
        "days": list(PLANT_DAYS),
    }


def _continuous_schedule() -> dict:
    return {"start_hour": 0.0, "end_hour": 24.0}


def _text(es: str, en: str) -> dict:
    return {"es": es, "en": en}


# ============================================================
# Componentes compartidos
# ============================================================

def _plant_day_factors(seed: int, calendar: _Calendar) -> np.ndarray:
    """Factor de producción diario de la planta (volumen de pedidos y día de la semana)."""
    rng = _rng(seed, "plant")
    noise = np.clip(1.0 + 0.03 * rng.standard_normal(calendar.days), 0.92, 1.08)
    activity = np.asarray(WEEKDAY_ACTIVITY)[np.arange(calendar.days) % 7]
    return noise * activity


def _weather(seed: int, spec: "_ProfileSpec | _ScenarioSpec", calendar: _Calendar) -> _Weather:
    """
    Temperatura ambiente horaria: media diaria AR(1) acotada a ±4 °C, ola de calor
    de 4 a 6 °C, ciclo diario con máximo a las 15:00 y ruido de 0.4 °C.
    """
    rng = _rng(seed, "weather")
    steps = rng.standard_normal(calendar.days)
    hourly_noise = rng.standard_normal(calendar.hours)
    start = int(rng.integers(spec.hot_spell_days[0], spec.hot_spell_days[1] + 1))
    length = int(rng.integers(spec.hot_spell_length_days[0], spec.hot_spell_length_days[1] + 1))
    delta = float(rng.uniform(*HOT_SPELL_DELTA_C))

    anomaly = np.empty(calendar.days)
    anomaly[0] = 1.2 * steps[0]
    for day in range(1, calendar.days):
        anomaly[day] = 0.6 * anomaly[day - 1] + steps[day]
    anomaly = np.clip(anomaly, -T_ANOMALY_LIMIT_C, T_ANOMALY_LIMIT_C)
    anomaly[start:start + length] += delta

    centers = np.arange(calendar.days) * 24.0 + 12.0
    daily_mean = np.interp(calendar.index.astype(float), centers, T_BASE_C + anomaly)
    cycle = T_DAILY_AMPLITUDE_C * np.cos(2.0 * np.pi * (calendar.hour_of_day - T_PEAK_HOUR) / 24.0)
    temperature = np.round(daily_mean + cycle + 0.4 * hourly_noise, 1)
    return _Weather(temperature, start, length, round(delta, 2))


# ============================================================
# Equipos
# ============================================================

def _load_unload(demand: np.ndarray) -> np.ndarray:
    """Potencia media horaria carga/vacío: d × P_carga + (1 − d) × P_vacío (fracción de la nominal)."""
    return demand * CMP_LOADED + (1.0 - demand) * CMP_UNLOADED


def _air_compressor(seed: int, spec: _ProfileSpec, calendar: _Calendar, plant: np.ndarray) -> _Series:
    """
    Caso industrial detallado (Req 16.2): compresor de tornillo carga/vacío de 37 kW.
    Normal: demanda en turno con ciclo diario y factor de producción; parado fuera de
    turno (controlador y secador). Inyecta un turno extra declarado, una fuga de aire
    no declarada (sostenida hasta el final) y picos puntuales no declarados.
    """
    rng = _rng(seed, "compressor")
    n = calendar.hours
    demand_noise = rng.standard_normal(n)
    standby_noise = rng.standard_normal(n)
    leak_noise = rng.standard_normal(n)
    loaded_peak = rng.uniform(0.99, 1.03, n)
    standby_peak = rng.uniform(1.05, 1.30, n)
    saturday = int(rng.choice(spec.extra_shift_saturdays))
    shift_hours = int(rng.integers(EXTRA_SHIFT_HOURS[0], EXTRA_SHIFT_HOURS[1] + 1))
    leak_start = int(rng.integers(spec.leak_start_hours[0], spec.leak_start_hours[1] + 1))
    leak_fraction = float(rng.uniform(*LEAK_FRACTION))
    leak_run = float(rng.uniform(*LEAK_UNLOADED_RUN))

    hour = calendar.hour_of_day
    on = calendar.plant_on
    demand = np.asarray(CMP_DEMAND_BY_HOUR)[hour] * plant[calendar.day] * (1.0 + 0.05 * demand_noise)
    demand = np.clip(demand, 0.05, 0.97)
    standby = np.clip(CMP_STANDBY * (1.0 + 0.12 * standby_noise), 0.012, 0.045)
    load = np.where(on, _load_unload(demand), standby)
    running = on.copy()
    labels = ["normal"] * n
    states = ["normal"] * n
    levels: list[float | None] = [None] * n

    # Variación legítima declarada: turno extra del sábado
    shift_start = saturday * 24 + EXTRA_SHIFT_START_HOUR
    shift = np.arange(shift_start, shift_start + shift_hours)
    shift_demand = np.clip(
        EXTRA_SHIFT_DEMAND * (1.0 + 0.05 * demand_noise[shift]), *EXTRA_SHIFT_DEMAND_RANGE
    )
    load[shift] = _load_unload(shift_demand)
    running[shift] = True
    for i in shift.tolist():
        labels[i] = "legitimate_variation"
        states[i] = "extra_shift"
        levels[i] = EXTRA_SHIFT_LOAD_LEVEL

    # Consumo excesivo sostenido no declarado: fuga de aire desde leak_start hasta el final.
    # En turno la fuga suma demanda; fuera de turno el compresor ya no puede pararse.
    leak = calendar.index >= leak_start
    leak_on = leak & on
    leak_off = leak & ~on
    load[leak_on] = _load_unload(np.minimum(demand[leak_on] + leak_fraction, 0.97))
    off_load = (
        leak_fraction * CMP_LOADED
        + (1.0 - leak_fraction) * leak_run * CMP_UNLOADED
        + (1.0 - leak_fraction) * (1.0 - leak_run) * CMP_STANDBY
    )
    load[leak_off] = off_load * np.clip(1.0 + 0.06 * leak_noise[leak_off], 0.85, 1.15)
    running |= leak
    for i in np.flatnonzero(leak).tolist():
        labels[i] = "excess_consumption"

    # Picos puntuales no declarados en turno, al menos un día antes de la fuga
    candidates = np.flatnonzero(
        on & (hour >= 7) & (hour <= 20) & (calendar.index <= leak_start - DECLARED_CONTEXT_MARGIN_H - 1)
    )
    outliers = _pick_separated(rng, candidates, spec.compressor_outliers)
    load[outliers] = rng.uniform(*CMP_OUTLIER_LOAD, len(outliers))
    for i in outliers:
        labels[i] = "outlier"

    # Demanda máxima del intervalo: en marcha, al menos la potencia en carga; nunca < media
    peak = np.where(running, np.maximum(load * 1.01, CMP_LOADED * loaded_peak), load * standby_peak)

    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": _rounded(load * CMP_NOMINAL_W, 2),
        "duration_h": [INTERVAL_H] * n,
        "peak_power_w": _rounded(peak * CMP_NOMINAL_W, 2),
        "operating_state": states,
        "load_level": levels,
    })
    shift_end = EXTRA_SHIFT_START_HOUR + shift_hours
    shift_date = calendar.timestamps[shift_start][:10]
    level_pct = round(EXTRA_SHIFT_LOAD_LEVEL * 100)
    events = [_event(
        calendar.timestamps[shift_start],
        "schedule_change",
        f"Turno extra declarado: producción el sábado {shift_date} de "
        f"{EXTRA_SHIFT_START_HOUR:02d}:00 a {shift_end:02d}:00, con carga declarada del "
        f"{level_pct} % de la nominal.",
        f"Declared extra shift: production on Saturday {shift_date} from "
        f"{EXTRA_SHIFT_START_HOUR:02d}:00 to {shift_end:02d}:00, with a declared load of "
        f"{level_pct}% of nominal.",
    )]
    equipment = {
        "equipment_id": COMPRESSOR_ID,
        "installation_id": INDUSTRIAL_INSTALLATION_ID,
        "name": "Compresor de aire de tornillo 37 kW",
        "name_en": "Rotary screw air compressor 37 kW",
        "type": "compressor",
        "nominal_power_w": CMP_NOMINAL_W,
        "operation_factor": 0.75,
        "declared_schedule": _plant_schedule(),
        "serial_number": "DEMO-CMP-0001",
    }
    truth = {
        "scenario": _text(
            "Caso industrial detallado: compresor de tornillo carga/vacío con turnos de lunes a "
            "viernes de 06:00 a 22:00 y parado fuera de turno; incluye un turno extra declarado, "
            "una fuga de aire no declarada (más carga fuera de horario) y picos puntuales no "
            "declarados por encima de la nominal (posible error de medición).",
            "Detailed industrial case: load/unload screw compressor with Monday-Friday shifts "
            "from 06:00 to 22:00, stopped off-shift; includes a declared extra shift, an "
            "undeclared air leak (more off-hours load) and undeclared point spikes above nominal "
            "(possible metering error).",
        ),
        "efficiency_scenario": "not_measured",
        "parameters": {
            "extra_shift_start": calendar.timestamps[shift_start],
            "extra_shift_hours": shift_hours,
            "extra_shift_declared_load_level": EXTRA_SHIFT_LOAD_LEVEL,
            "leak_start": calendar.timestamps[leak_start],
            "leak_fraction_of_capacity": round(leak_fraction, 4),
            "leak_off_hours_load_fraction": round(off_load, 4),
            "outlier_count": len(outliers),
        },
    }
    return _Series("cmp", equipment, rows, labels, events, truth)


def _cooling_pump(seed: int, spec: _ProfileSpec, calendar: _Calendar) -> _Series:
    """
    Bomba centrífuga de 15 kW con variador, 24/7; su carga sigue a la producción con
    1 h de retraso. Informa FP, corriente de línea, resistencia de un conductor y
    salida útil hidráulica (eficiencia estimable). Inyecta un mantenimiento declarado
    (parada y prueba a velocidad máxima), picos puntuales no declarados y una pérdida
    de eficiencia no declarada con rampa de efficiency_ramp_hours.
    """
    rng = _rng(seed, "pump")
    n = calendar.hours
    day_noise = rng.standard_normal(calendar.days)
    hour_noise = rng.standard_normal(n)
    power_factor = rng.uniform(*PMP_POWER_FACTOR, n)
    efficiency_noise = rng.standard_normal(n)
    base_efficiency = float(rng.uniform(*PMP_EFFICIENCY))
    maintenance_day = int(rng.integers(spec.maintenance_days[0], spec.maintenance_days[1] + 1))
    maintenance_hour = int(rng.integers(MAINTENANCE_START_HOURS[0], MAINTENANCE_START_HOURS[1] + 1))
    test_load = rng.uniform(*PMP_TEST_LOAD, 2)
    test_power_factor = rng.uniform(*PMP_TEST_POWER_FACTOR, 2)
    loss_start = int(rng.integers(spec.efficiency_loss_hours[0], spec.efficiency_loss_hours[1] + 1))
    useful_drop = float(rng.uniform(*USEFUL_OUTPUT_DROP))
    input_rise = float(rng.uniform(*INPUT_POWER_RISE))

    production = calendar.plant_on.astype(float)
    heat = 0.5 * production + 0.5 * np.concatenate((production[:1], production[:-1]))
    load = PMP_LOAD_OFF + (PMP_LOAD_PRODUCTION - PMP_LOAD_OFF) * heat
    load = load * (1.0 + 0.02 * day_noise[calendar.day]) * (1.0 + 0.025 * hour_noise)
    load = np.clip(load, 0.35, 0.72)
    efficiency = np.clip(base_efficiency + 0.006 * efficiency_noise, 0.55, 0.75)
    labels = ["normal"] * n
    states = ["normal"] * n
    levels: list[float | None] = [None] * n
    maintenance: list[bool | None] = [None] * n

    # Mantenimiento declarado: 1 h parada (0 W) y 2 h de prueba a velocidad máxima
    start = maintenance_day * 24 + maintenance_hour
    load[start] = 0.0
    load[start + 1:start + 3] = test_load
    power_factor[start + 1:start + 3] = test_power_factor
    for i, level in zip((start, start + 1, start + 2), (0.0, 1.0, 1.0)):
        labels[i] = "maintenance_test"
        states[i] = "maintenance"
        levels[i] = level
        maintenance[i] = True

    # Pérdida de eficiencia no declarada (desgaste del rodete): menos salida útil y un
    # poco más de potencia de entrada, con rampa lineal hasta el valor final
    progress = np.clip((calendar.index - loss_start + 1) / spec.efficiency_ramp_hours, 0.0, 1.0)
    load = load * (1.0 + input_rise * progress)
    efficiency = efficiency * (1.0 - useful_drop * progress) / (1.0 + input_rise * progress)
    for i in range(loss_start, n):
        labels[i] = "efficiency_loss"

    # Picos puntuales no declarados: antes de la pérdida y a más de 24 h del mantenimiento
    margin = DECLARED_CONTEXT_MARGIN_H + 1
    candidates = np.flatnonzero(
        (calendar.index <= loss_start - margin)
        & ((calendar.index <= start - margin) | (calendar.index >= start + 2 + margin))
    )
    outliers = _pick_separated(rng, candidates, spec.pump_outliers)
    load[outliers] = rng.uniform(*PMP_OUTLIER_LOAD, len(outliers))
    for i in outliers:
        labels[i] = "outlier"

    measured = load * PMP_NOMINAL_W
    reported = load > PF_REPORTING_MIN_LOAD
    apparent = measured / power_factor
    current = apparent / (SQRT3 * LINE_VOLTAGE_V)
    measured_column = _rounded(measured, 2)
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": measured_column,
        "duration_h": [INTERVAL_H] * n,
        "active_power_w": _present(measured_column, reported),
        "apparent_power_va": _present(_rounded(apparent, 2), reported),
        "current_a": _present(_rounded(current, 2), reported),
        "resistance_ohm": _present([PMP_FEEDER_RESISTANCE_OHM] * n, reported),
        "useful_output_w": _present(_rounded(efficiency * measured, 2), reported),
        "operating_state": states,
        "load_level": levels,
        "maintenance_event": maintenance,
    })
    events = [_event(
        calendar.timestamps[start],
        "maintenance",
        f"Mantenimiento preventivo declarado: parada de la bomba a las {maintenance_hour:02d}:00 "
        f"y prueba de arranque a velocidad máxima de {maintenance_hour + 1:02d}:00 a "
        f"{maintenance_hour + 3:02d}:00.",
        f"Declared preventive maintenance: pump stopped at {maintenance_hour:02d}:00 and "
        f"full-speed start-up test from {maintenance_hour + 1:02d}:00 to "
        f"{maintenance_hour + 3:02d}:00.",
    )]
    equipment = {
        "equipment_id": PUMP_ID,
        "installation_id": INDUSTRIAL_INSTALLATION_ID,
        "name": "Bomba centrífuga de agua de refrigeración 15 kW",
        "name_en": "Cooling water centrifugal pump 15 kW",
        "type": "pump",
        "nominal_power_w": PMP_NOMINAL_W,
        "operation_factor": 0.52,
        "declared_schedule": _continuous_schedule(),
        "serial_number": "DEMO-PMP-0001",
    }
    truth = {
        "scenario": _text(
            "Bomba con variador 24/7 cuya carga sigue a la producción; incluye un mantenimiento "
            "declarado con parada y prueba de arranque (anomalía estadística que no es un "
            "problema físico), picos puntuales no declarados y una pérdida de eficiencia no "
            "declarada (desgaste del rodete).",
            "Variable-speed pump running 24/7 whose load follows production; includes declared "
            "maintenance with a stop and a start-up test (statistical anomaly that is not a "
            "physical problem), undeclared point spikes and an undeclared efficiency loss "
            "(impeller wear).",
        ),
        "efficiency_scenario": "efficiency_degradation",
        "parameters": {
            "maintenance_start": calendar.timestamps[start],
            "maintenance_hours": 3,
            "efficiency_loss_start": calendar.timestamps[loss_start],
            "efficiency_ramp_hours": spec.efficiency_ramp_hours,
            "baseline_efficiency": round(base_efficiency, 4),
            "degraded_efficiency": round(base_efficiency * (1.0 - useful_drop) / (1.0 + input_rise), 4),
            "useful_output_drop": round(useful_drop, 4),
            "input_power_rise": round(input_rise, 4),
            "outlier_count": len(outliers),
            "power_factor_range": list(PMP_POWER_FACTOR),
        },
    }
    return _Series("pmp", equipment, rows, labels, events, truth)


def _conveyor_motor(seed: int, calendar: _Calendar) -> _Series:
    """Motor recién instalado: solo INSUFFICIENT_READINGS lecturas el último día laborable."""
    rng = _rng(seed, "motor")
    noise = rng.standard_normal(INSUFFICIENT_READINGS)
    start_hour = int(rng.integers(MOT_START_HOURS[0], MOT_START_HOURS[1] + 1))
    last_weekday = max(day for day in range(calendar.days) if day % 7 in PLANT_DAYS)
    first = last_weekday * 24 + start_hour
    load = np.clip(MOT_LOAD * (1.0 + 0.04 * noise), 0.60, 0.80)
    rows = _rows({
        "timestamp": calendar.timestamps[first:first + INSUFFICIENT_READINGS],
        "measured_power_w": _rounded(load * MOT_NOMINAL_W, 2),
        "duration_h": [INTERVAL_H] * INSUFFICIENT_READINGS,
        "operating_state": ["normal"] * INSUFFICIENT_READINGS,
    })
    events = [_event(
        calendar.timestamps[first],
        "equipment_change",
        "Equipo nuevo declarado: puesta en marcha del motor; la medición empieza en este momento.",
        "Declared new equipment: motor commissioned; metering starts now.",
    )]
    equipment = {
        "equipment_id": MOTOR_ID,
        "installation_id": INDUSTRIAL_INSTALLATION_ID,
        "name": "Motor de cinta transportadora 7,5 kW (recién instalado)",
        "name_en": "Conveyor motor 7.5 kW (newly installed)",
        "type": "motor",
        "nominal_power_w": MOT_NOMINAL_W,
        "operation_factor": MOT_LOAD,
        "declared_schedule": _plant_schedule(),
        "serial_number": "DEMO-MOT-0001",
    }
    truth = {
        "scenario": _text(
            f"Motor recién instalado con solo {INSUFFICIENT_READINGS} lecturas: menos que el "
            "mínimo de los detectores (z-score, IQR y Z robusto: 4; Isolation Forest: 10).",
            f"Newly installed motor with only {INSUFFICIENT_READINGS} readings: fewer than the "
            "detectors' minimum (z-score, IQR and robust Z: 4; Isolation Forest: 10).",
        ),
        "efficiency_scenario": "not_measured",
        "parameters": {
            "first_reading": calendar.timestamps[first],
            "reading_count": INSUFFICIENT_READINGS,
        },
    }
    return _Series("mot", equipment, rows, ["insufficient_data"] * INSUFFICIENT_READINGS, events, truth)


def _rooftop_hvac(seed: int, calendar: _Calendar, weather: _Weather) -> _Series:
    """
    Climatización rooftop de 18 kW, de 07:00 a 21:00 todos los días; la potencia sigue a
    la temperatura ambiente (incluida la ola de calor, variación normal explicada por el
    clima). Factor de potencia alto. Sin anomalías inyectadas.
    """
    rng = _rng(seed, "hvac")
    n = calendar.hours
    noise = rng.standard_normal(n)
    standby_noise = rng.standard_normal(n)
    power_factor = rng.uniform(*HVAC_POWER_FACTOR, n)

    hour = calendar.hour_of_day
    on = (hour >= HVAC_SCHEDULE_HOURS[0]) & (hour < HVAC_SCHEDULE_HOURS[1])
    temperature = weather.temperature_c
    cooling = HVAC_BASE_LOAD + HVAC_LOAD_PER_C * np.maximum(temperature - HVAC_BALANCE_TEMP_C, 0.0)
    cooling = (
        cooling
        * np.where(hour == HVAC_SCHEDULE_HOURS[0], 0.85, 1.0)  # preacondicionamiento
        * np.where(calendar.weekday >= 5, 1.05, 1.0)            # más afluencia el fin de semana
    )
    running = np.clip(cooling * (1.0 + 0.05 * noise), 0.08, 0.95)
    standby = np.clip(HVAC_STANDBY * (1.0 + 0.10 * standby_noise), 0.01, 0.03)
    load = np.where(on, running, standby)

    measured = load * HVAC_NOMINAL_W
    reported = load > PF_REPORTING_MIN_LOAD
    measured_column = _rounded(measured, 2)
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": measured_column,
        "duration_h": [INTERVAL_H] * n,
        "active_power_w": _present(measured_column, reported),
        "apparent_power_va": _present(_rounded(measured / power_factor, 2), reported),
        "operating_state": ["normal"] * n,
        "ambient_temperature_c": temperature.tolist(),
    })
    equipment = {
        "equipment_id": HVAC_ID,
        "installation_id": COMMERCIAL_INSTALLATION_ID,
        "name": "Climatización rooftop 18 kW",
        "name_en": "Rooftop HVAC unit 18 kW",
        "type": "hvac",
        "nominal_power_w": HVAC_NOMINAL_W,
        "operation_factor": 0.45,
        "declared_schedule": {
            "start_hour": float(HVAC_SCHEDULE_HOURS[0]),
            "end_hour": float(HVAC_SCHEDULE_HOURS[1]),
        },
        "serial_number": "DEMO-HVAC-0001",
    }
    truth = {
        "scenario": _text(
            "Climatización de 07:00 a 21:00 cuya potencia sigue a la temperatura ambiente, "
            "incluida una ola de calor (variación normal explicada por el clima); factor de "
            "potencia alto.",
            "HVAC from 07:00 to 21:00 whose power follows the ambient temperature, including a "
            "heat wave (normal variation explained by the weather); high power factor.",
        ),
        "efficiency_scenario": "high_power_factor",
        "parameters": {
            "hot_spell_start": calendar.timestamps[weather.hot_spell_start_day * 24],
            "hot_spell_days": weather.hot_spell_days,
            "hot_spell_delta_c": weather.hot_spell_delta_c,
            "power_factor_range": list(HVAC_POWER_FACTOR),
        },
    }
    return _Series("hvac", equipment, rows, ["normal"] * n, [], truth)


def _cold_room(seed: int, spec: _ProfileSpec, calendar: _Calendar, weather: _Weather) -> _Series:
    """
    Central de frío de 12 kW, 24/7: más carga con la tienda abierta y con calor,
    desescarche cada 6 h (baja) y recuperación posterior (sube). Factor de potencia
    bajo. Inyecta un cambio de régimen persistente declarado (vitrinas nuevas).
    """
    rng = _rng(seed, "refrigeration")
    n = calendar.hours
    noise = rng.standard_normal(n)
    power_factor = rng.uniform(*REF_POWER_FACTOR, n)
    change_day = int(rng.integers(spec.regime_change_days[0], spec.regime_change_days[1] + 1))
    change_hour = int(rng.integers(REGIME_CHANGE_HOURS[0], REGIME_CHANGE_HOURS[1] + 1))
    increase = float(rng.uniform(*REGIME_LOAD_INCREASE))

    hour = calendar.hour_of_day
    store_open = ((hour >= REF_STORE_HOURS[0]) & (hour < REF_STORE_HOURS[1])).astype(float)
    door_load = 0.5 * store_open + 0.5 * np.concatenate((store_open[:1], store_open[:-1]))
    base = REF_LOAD_CLOSED + (REF_LOAD_OPEN - REF_LOAD_CLOSED) * door_load
    ambient = 1.0 + REF_AMBIENT_SENSITIVITY * (weather.temperature_c - T_BASE_C)
    cycle = np.where(
        np.isin(hour, REF_DEFROST_HOURS),
        REF_DEFROST_FACTOR,
        np.where(np.isin(hour, REF_RECOVERY_HOURS), REF_RECOVERY_FACTOR, 1.0),
    )
    load = base * ambient * cycle * (1.0 + 0.04 * noise)

    # Cambio de régimen declarado: vitrinas nuevas desde 'start' hasta el final
    start = change_day * 24 + change_hour
    changed = calendar.index >= start
    load = np.clip(np.where(changed, load * (1.0 + increase), load), 0.15, 0.95)
    changed_list = changed.tolist()

    measured = load * REF_NOMINAL_W
    reported = load > PF_REPORTING_MIN_LOAD
    measured_column = _rounded(measured, 2)
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": measured_column,
        "duration_h": [INTERVAL_H] * n,
        "active_power_w": _present(measured_column, reported),
        "apparent_power_va": _present(_rounded(measured / power_factor, 2), reported),
        "operating_state": ["high_load" if flag else "normal" for flag in changed_list],
        "ambient_temperature_c": weather.temperature_c.tolist(),
    })
    events = [_event(
        calendar.timestamps[start],
        "load_change",
        "Cambio de carga declarado: se conectan dos vitrinas nuevas al circuito de frío; "
        "régimen de carga alta desde este momento.",
        "Declared load change: two new display cases connected to the refrigeration circuit; "
        "high-load regime from now on.",
    )]
    equipment = {
        "equipment_id": REFRIGERATION_ID,
        "installation_id": COMMERCIAL_INSTALLATION_ID,
        "name": "Central de frío de cámaras y vitrinas 12 kW",
        "name_en": "Cold room and display case refrigeration unit 12 kW",
        "type": "refrigeration",
        "nominal_power_w": REF_NOMINAL_W,
        "operation_factor": 0.5,
        "declared_schedule": _continuous_schedule(),
        "serial_number": "DEMO-REF-0001",
    }
    truth = {
        "scenario": _text(
            "Central de frío 24/7 con desescarche cada 6 h, sensible al calor y con factor de "
            "potencia bajo; incluye un cambio de régimen persistente declarado (vitrinas nuevas).",
            "Refrigeration unit running 24/7 with defrost every 6 h, sensitive to heat and with a "
            "low power factor; includes a declared persistent regime change (new display cases).",
        ),
        "efficiency_scenario": "low_power_factor",
        "parameters": {
            "regime_change_start": calendar.timestamps[start],
            "load_increase_fraction": round(increase, 4),
            "power_factor_range": list(REF_POWER_FACTOR),
        },
    }
    labels = ["regime_change" if flag else "normal" for flag in changed_list]
    return _Series("ref", equipment, rows, labels, events, truth)


def _water_heater(seed: int, calendar: _Calendar) -> _Series:
    """
    Calentador eléctrico doméstico de 3 kW: recalentamiento en reposo, uso de mañana
    (más tarde el fin de semana), de noche y a veces al mediodía. Sin contexto
    declarado (ni régimen ni horario), para el caso de contexto ambiguo (Req 7.4).
    """
    rng = _rng(seed, "water_heater")
    n, days = calendar.hours, calendar.days
    standby_noise = rng.standard_normal(n)
    weekday_morning = rng.integers(6, 8, days)
    weekend_morning = rng.integers(8, 11, days)
    morning_peak = rng.uniform(0.55, 0.95, days)
    morning_tail = rng.uniform(0.20, 0.50, days)
    evening_hour = rng.integers(19, 22, days)
    evening_peak = rng.uniform(0.30, 0.70, days)
    evening_tail = rng.uniform(0.10, 0.30, days)
    midday_use = rng.random(days) < 0.4
    midday_hour = rng.integers(13, 15, days)
    midday_value = rng.uniform(0.10, 0.25, days)

    load = np.clip(WH_STANDBY * (1.0 + 0.35 * standby_noise), 0.01, 0.07)
    for day in range(days):
        base = day * 24
        morning = int(weekend_morning[day] if day % 7 >= 5 else weekday_morning[day])
        load[base + morning] = morning_peak[day]
        load[base + morning + 1] = morning_tail[day]
        evening = int(evening_hour[day])
        load[base + evening] = evening_peak[day]
        load[base + evening + 1] = evening_tail[day]
        if midday_use[day]:
            midday = base + int(midday_hour[day])
            load[midday] = max(load[midday], midday_value[day])
    load = np.minimum(load, WH_MAX_LOAD)

    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": _rounded(load * WH_NOMINAL_W, 2),
        "duration_h": [INTERVAL_H] * n,
    })
    equipment = {
        "equipment_id": WATER_HEATER_ID,
        "installation_id": RESIDENTIAL_INSTALLATION_ID,
        "name": "Calentador eléctrico de agua 3 kW",
        "name_en": "Electric water heater 3 kW",
        "type": "water_heater",
        "nominal_power_w": WH_NOMINAL_W,
        "serial_number": "DEMO-WH-0001",
    }
    truth = {
        "scenario": _text(
            "Calentador doméstico con consumos de mañana y de noche, sin contexto declarado (ni "
            "régimen ni horario): una desviación no puede distinguirse de un cambio legítimo.",
            "Domestic water heater with morning and evening use and no declared context (neither "
            "regime nor schedule): a deviation cannot be told apart from a legitimate change.",
        ),
        "efficiency_scenario": "not_measured",
        "parameters": {"standby_load_fraction": WH_STANDBY},
    }
    return _Series("wh", equipment, rows, ["normal"] * n, [], truth)


# ============================================================
# Equipos de los perfiles opcionales (tarea 15.2)
# ============================================================

def _shop_open(calendar: _Calendar) -> np.ndarray:
    """Horas con el local comercial abierto (lunes a sábado de 09:00 a 20:00)."""
    hour = calendar.hour_of_day
    return np.isin(calendar.weekday, SHOP_DAYS) & (hour >= SHOP_OPEN_HOURS[0]) & (hour < SHOP_OPEN_HOURS[1])


def _shop_hvac(seed: int, spec: _ScenarioSpec, calendar: _Calendar, weather: _Weather) -> _Series:
    """
    Perfil 'commercial': climatización del local de 9 kW, de lunes a sábado de 08:00
    a 20:00; la potencia sigue a la temperatura ambiente. Inyecta una apertura ampliada
    declarada (variación legítima) y, desde la segunda semana, la operación nocturna
    innecesaria no declarada: el equipo ya no se apaga fuera de horario.
    """
    rng = _rng(seed, "shop_hvac")
    n = calendar.hours
    noise = rng.standard_normal(n)
    standby_noise = rng.standard_normal(n)
    power_factor = rng.uniform(*HVAC_POWER_FACTOR, n)
    late_day = int(rng.integers(spec.late_opening_days[0], spec.late_opening_days[1] + 1))
    night_day = int(rng.integers(spec.shop_hvac_night_days[0], spec.shop_hvac_night_days[1] + 1))

    hour = calendar.hour_of_day
    scheduled = (
        np.isin(calendar.weekday, SHOP_DAYS)
        & (hour >= SHOP_HVAC_SCHEDULE_HOURS[0])
        & (hour < SHOP_HVAC_SCHEDULE_HOURS[1])
    )
    temperature = weather.temperature_c
    cooling = HVAC_BASE_LOAD + HVAC_LOAD_PER_C * np.maximum(temperature - HVAC_BALANCE_TEMP_C, 0.0)
    cooling = cooling * np.where(hour == SHOP_HVAC_SCHEDULE_HOURS[0], 0.85, 1.0)  # preacondicionamiento
    running = np.clip(cooling * (1.0 + 0.05 * noise), 0.08, 0.95)
    standby = np.clip(HVAC_STANDBY * (1.0 + 0.10 * standby_noise), 0.01, 0.03)
    load = np.where(scheduled, running, standby)
    labels = ["normal"] * n
    states = ["normal"] * n
    levels: list[float | None] = [None] * n

    # Variación legítima declarada: apertura ampliada de 20:00 a 23:00 un día laborable
    late_start = late_day * 24 + LATE_OPENING_HOURS[0]
    late = np.arange(late_start, late_day * 24 + LATE_OPENING_HOURS[1])
    load[late] = np.clip(LATE_OPENING_LOAD_LEVEL * (1.0 + 0.05 * noise[late]), *LATE_OPENING_LOAD_RANGE)
    for i in late.tolist():
        labels[i] = "legitimate_variation"
        states[i] = "extra_shift"
        levels[i] = LATE_OPENING_LOAD_LEVEL

    # Consumo excesivo no declarado: desde el cierre del día night_day el equipo sigue
    # climatizando fuera de horario (noches y domingos) hasta el final
    night_start = night_day * 24 + SHOP_HVAC_SCHEDULE_HOURS[1]
    night = (calendar.index >= night_start) & ~scheduled
    load[night] = np.clip(running[night], *SHOP_HVAC_NIGHT_LOAD_RANGE)
    for i in np.flatnonzero(night).tolist():
        labels[i] = "excess_consumption"

    measured = load * SHOP_HVAC_NOMINAL_W
    reported = load > PF_REPORTING_MIN_LOAD
    measured_column = _rounded(measured, 2)
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": measured_column,
        "duration_h": [INTERVAL_H] * n,
        "active_power_w": _present(measured_column, reported),
        "apparent_power_va": _present(_rounded(measured / power_factor, 2), reported),
        "operating_state": states,
        "load_level": levels,
        "ambient_temperature_c": temperature.tolist(),
    })
    late_date = calendar.timestamps[late_start][:10]
    level_pct = round(LATE_OPENING_LOAD_LEVEL * 100)
    events = [_event(
        calendar.timestamps[late_start],
        "schedule_change",
        f"Horario ampliado declarado: el local abre hasta las {LATE_OPENING_HOURS[1]:02d}:00 el "
        f"{late_date} por una promoción, con carga declarada de la climatización del "
        f"{level_pct} % de la nominal.",
        f"Declared extended hours: the shop stays open until {LATE_OPENING_HOURS[1]:02d}:00 on "
        f"{late_date} for a promotion, with a declared HVAC load of {level_pct}% of nominal.",
    )]
    equipment = {
        "equipment_id": SHOP_HVAC_ID,
        "installation_id": SHOP_INSTALLATION_ID,
        "name": "Climatización del local 9 kW",
        "name_en": "Shop HVAC unit 9 kW",
        "type": "hvac",
        "nominal_power_w": SHOP_HVAC_NOMINAL_W,
        "operation_factor": 0.4,
        "declared_schedule": {
            "start_hour": float(SHOP_HVAC_SCHEDULE_HOURS[0]),
            "end_hour": float(SHOP_HVAC_SCHEDULE_HOURS[1]),
            "days": list(SHOP_DAYS),
        },
        "serial_number": "DEMO-SHVAC-0001",
    }
    truth = {
        "scenario": _text(
            "Climatización de un local comercial de lunes a sábado de 08:00 a 20:00 que sigue a "
            "la temperatura ambiente; incluye una apertura ampliada declarada y, desde la segunda "
            "semana, operación nocturna innecesaria no declarada (el equipo no se apaga al cerrar).",
            "Shop HVAC from Monday to Saturday, 08:00 to 20:00, following the ambient temperature; "
            "includes declared extended opening hours and, from the second week, undeclared "
            "unnecessary night-time operation (the unit is not switched off at closing).",
        ),
        "efficiency_scenario": "high_power_factor",
        "parameters": {
            "late_opening_start": calendar.timestamps[late_start],
            "late_opening_hours": len(late),
            "late_opening_declared_load_level": LATE_OPENING_LOAD_LEVEL,
            "night_operation_start": calendar.timestamps[night_start],
            "night_load_range": list(SHOP_HVAC_NIGHT_LOAD_RANGE),
            "hot_spell_start": calendar.timestamps[weather.hot_spell_start_day * 24],
            "hot_spell_days": weather.hot_spell_days,
            "power_factor_range": list(HVAC_POWER_FACTOR),
        },
    }
    return _Series("shvac", equipment, rows, labels, events, truth)


def _shop_refrigeration(seed: int, spec: _ScenarioSpec, calendar: _Calendar, weather: _Weather) -> _Series:
    """
    Perfil 'commercial': vitrinas refrigeradas de 4 kW, 24/7, con cortinas nocturnas
    (menos carga con el local cerrado), desescarche cada 6 h y factor de potencia bajo.
    Inyecta picos puntuales no declarados (por debajo de la nominal) y, desde la
    segunda semana, la operación nocturna innecesaria no declarada: las cortinas ya
    no se bajan y la carga con el local cerrado queda como con el local abierto.
    """
    rng = _rng(seed, "shop_refrigeration")
    n = calendar.hours
    noise = rng.standard_normal(n)
    power_factor = rng.uniform(*REF_POWER_FACTOR, n)
    night_day = int(rng.integers(
        spec.shop_refrigeration_night_days[0], spec.shop_refrigeration_night_days[1] + 1
    ))

    hour = calendar.hour_of_day
    store_open = _shop_open(calendar)
    base = np.where(store_open, SHOP_REF_LOAD_OPEN, SHOP_REF_LOAD_CLOSED)
    ambient = 1.0 + REF_AMBIENT_SENSITIVITY * (weather.temperature_c - T_BASE_C)
    cycle = np.where(
        np.isin(hour, REF_DEFROST_HOURS),
        REF_DEFROST_FACTOR,
        np.where(np.isin(hour, REF_RECOVERY_HOURS), REF_RECOVERY_FACTOR, 1.0),
    )
    factor = ambient * cycle * (1.0 + 0.04 * noise)
    load = base * factor
    labels = ["normal"] * n

    # Consumo excesivo no declarado: desde el cierre del día night_day, cortinas sin bajar
    night_start = night_day * 24 + SHOP_OPEN_HOURS[1]
    night = (calendar.index >= night_start) & ~store_open
    load[night] = SHOP_REF_LOAD_OPEN * factor[night]
    for i in np.flatnonzero(night).tolist():
        labels[i] = "excess_consumption"

    # Picos puntuales no declarados, al menos un día antes de la operación nocturna
    candidates = np.flatnonzero(calendar.index <= night_start - DECLARED_CONTEXT_MARGIN_H - 1)
    outliers = _pick_separated(rng, candidates, spec.shop_refrigeration_outliers)
    load[outliers] = rng.uniform(*SHOP_REF_OUTLIER_LOAD, len(outliers))
    for i in outliers:
        labels[i] = "outlier"
    load = np.clip(load, 0.15, 0.97)

    measured = load * SHOP_REF_NOMINAL_W
    reported = load > PF_REPORTING_MIN_LOAD
    measured_column = _rounded(measured, 2)
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": measured_column,
        "duration_h": [INTERVAL_H] * n,
        "active_power_w": _present(measured_column, reported),
        "apparent_power_va": _present(_rounded(measured / power_factor, 2), reported),
        "operating_state": ["normal"] * n,
        "ambient_temperature_c": weather.temperature_c.tolist(),
    })
    equipment = {
        "equipment_id": SHOP_REFRIGERATION_ID,
        "installation_id": SHOP_INSTALLATION_ID,
        "name": "Vitrinas refrigeradas del local 4 kW",
        "name_en": "Shop refrigerated display cases 4 kW",
        "type": "refrigeration",
        "nominal_power_w": SHOP_REF_NOMINAL_W,
        "operation_factor": 0.4,
        "declared_schedule": _continuous_schedule(),
        "serial_number": "DEMO-SREF-0001",
    }
    truth = {
        "scenario": _text(
            "Vitrinas refrigeradas 24/7 con cortinas nocturnas, desescarche cada 6 h y factor de "
            "potencia bajo; incluye picos puntuales no declarados por debajo de la nominal y, "
            "desde la segunda semana, operación nocturna innecesaria no declarada (cortinas sin "
            "bajar con el local cerrado).",
            "Refrigerated display cases running 24/7 with night blinds, defrost every 6 h and a "
            "low power factor; includes undeclared point spikes below nominal and, from the second "
            "week, undeclared unnecessary night-time operation (blinds left open while closed).",
        ),
        "efficiency_scenario": "low_power_factor",
        "parameters": {
            "night_operation_start": calendar.timestamps[night_start],
            "open_load_fraction": SHOP_REF_LOAD_OPEN,
            "closed_load_fraction": SHOP_REF_LOAD_CLOSED,
            "outlier_count": len(outliers),
            "power_factor_range": list(REF_POWER_FACTOR),
        },
    }
    return _Series("sref", equipment, rows, labels, [], truth)


def _home_water_heater(seed: int, spec: _ScenarioSpec, calendar: _Calendar) -> _Series:
    """
    Perfil 'residential': calentador eléctrico de 3 kW con usos de mañana y de noche
    (mismo modelo que el calentador del perfil completo). Inyecta un cambio de hábito
    declarado y persistente (regime_change): desde el día habit_change una persona
    teletrabaja, hay uso de agua caliente al mediodía y la ducha de la mañana se alarga.
    """
    rng = _rng(seed, "home_water_heater")
    n, days = calendar.hours, calendar.days
    standby_noise = rng.standard_normal(n)
    weekday_morning = rng.integers(6, 8, days)
    weekend_morning = rng.integers(8, 11, days)
    morning_peak = rng.uniform(0.55, 0.95, days)
    morning_tail = rng.uniform(0.20, 0.50, days)
    evening_hour = rng.integers(19, 22, days)
    evening_peak = rng.uniform(0.30, 0.70, days)
    evening_tail = rng.uniform(0.10, 0.30, days)
    midday_use = rng.random(days) < 0.4
    midday_hour = rng.integers(13, 15, days)
    midday_value = rng.uniform(0.10, 0.25, days)
    longer_shower = rng.uniform(0.25, 0.45, days)
    home_midday_peak = rng.uniform(0.30, 0.50, days)
    home_midday_tail = rng.uniform(0.10, 0.25, days)
    change_day = int(rng.integers(spec.habit_change_days[0], spec.habit_change_days[1] + 1))

    load = np.clip(WH_STANDBY * (1.0 + 0.35 * standby_noise), 0.01, 0.07)
    for day in range(days):
        base = day * 24
        morning = base + int(weekend_morning[day] if day % 7 >= 5 else weekday_morning[day])
        evening = base + int(evening_hour[day])
        midday = base + int(midday_hour[day])
        uses = [
            (morning, morning_peak[day]),
            (morning + 1, morning_tail[day]),
            (evening, evening_peak[day]),
            (evening + 1, evening_tail[day]),
        ]
        if day >= change_day:
            uses += [
                (morning + 2, longer_shower[day]),
                (midday, home_midday_peak[day]),
                (midday + 1, home_midday_tail[day]),
            ]
        elif midday_use[day]:
            uses.append((midday, midday_value[day]))
        for index, value in uses:
            load[index] = max(load[index], value)
    load = np.minimum(load, WH_MAX_LOAD)

    start = change_day * 24
    changed = (calendar.index >= start).tolist()
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": _rounded(load * WH_NOMINAL_W, 2),
        "duration_h": [INTERVAL_H] * n,
        "operating_state": ["high_load" if flag else "normal" for flag in changed],
    })
    events = [_event(
        calendar.timestamps[start],
        "load_change",
        "Cambio de hábito declarado: desde hoy una persona del hogar teletrabaja; hay uso de "
        "agua caliente al mediodía y la ducha de la mañana es más larga.",
        "Declared habit change: from today one household member works from home; hot water is "
        "used at midday and the morning shower is longer.",
    )]
    equipment = {
        "equipment_id": HOME_WATER_HEATER_ID,
        "installation_id": HOME_INSTALLATION_ID,
        "name": "Calentador eléctrico de agua 3 kW",
        "name_en": "Electric water heater 3 kW",
        "type": "water_heater",
        "nominal_power_w": WH_NOMINAL_W,
        "serial_number": "DEMO-HWH-0001",
    }
    truth = {
        "scenario": _text(
            "Calentador doméstico con usos de mañana y de noche; incluye un cambio de hábito "
            "declarado y persistente (teletrabajo: uso al mediodía y ducha más larga) con "
            "operating_state 'high_load' y un evento load_change.",
            "Domestic water heater with morning and evening use; includes a declared persistent "
            "habit change (working from home: midday use and a longer shower) with "
            "operating_state 'high_load' and a load_change event.",
        ),
        "efficiency_scenario": "not_measured",
        "parameters": {
            "habit_change_start": calendar.timestamps[start],
            "standby_load_fraction": WH_STANDBY,
        },
    }
    labels = ["regime_change" if flag else "normal" for flag in changed]
    return _Series("hwh", equipment, rows, labels, events, truth)


def _home_hvac(seed: int, spec: _ScenarioSpec, calendar: _Calendar, weather: _Weather) -> _Series:
    """
    Perfil 'residential': climatización split de 2,6 kW de 15:00 a 23:00 todos los días;
    la potencia sigue a la temperatura ambiente (más el fin de semana). Factor de
    potencia alto. Inyecta picos puntuales no declarados por debajo de la nominal.
    """
    rng = _rng(seed, "home_hvac")
    n = calendar.hours
    noise = rng.standard_normal(n)
    standby_noise = rng.standard_normal(n)
    power_factor = rng.uniform(*HVAC_POWER_FACTOR, n)

    hour = calendar.hour_of_day
    on = (hour >= HOME_HVAC_SCHEDULE_HOURS[0]) & (hour < HOME_HVAC_SCHEDULE_HOURS[1])
    temperature = weather.temperature_c
    cooling = HOME_HVAC_BASE_LOAD + HOME_HVAC_LOAD_PER_C * np.maximum(
        temperature - HOME_HVAC_BALANCE_TEMP_C, 0.0
    )
    cooling = cooling * np.where(calendar.weekday >= 5, 1.05, 1.0)
    running = np.clip(cooling * (1.0 + 0.05 * noise), 0.10, HOME_HVAC_MAX_LOAD)
    standby = np.clip(HVAC_STANDBY * (1.0 + 0.10 * standby_noise), 0.01, 0.03)
    load = np.where(on, running, standby)
    labels = ["normal"] * n

    # Picos puntuales no declarados dentro del horario
    outliers = _pick_separated(rng, np.flatnonzero(on), spec.home_hvac_outliers)
    load[outliers] = rng.uniform(*HOME_HVAC_OUTLIER_LOAD, len(outliers))
    for i in outliers:
        labels[i] = "outlier"

    measured = load * HOME_HVAC_NOMINAL_W
    reported = load > PF_REPORTING_MIN_LOAD
    measured_column = _rounded(measured, 2)
    rows = _rows({
        "timestamp": calendar.timestamps,
        "measured_power_w": measured_column,
        "duration_h": [INTERVAL_H] * n,
        "active_power_w": _present(measured_column, reported),
        "apparent_power_va": _present(_rounded(measured / power_factor, 2), reported),
        "operating_state": ["normal"] * n,
        "ambient_temperature_c": temperature.tolist(),
    })
    equipment = {
        "equipment_id": HOME_HVAC_ID,
        "installation_id": HOME_INSTALLATION_ID,
        "name": "Climatización split doméstica 2,6 kW",
        "name_en": "Domestic split air conditioner 2.6 kW",
        "type": "hvac",
        "nominal_power_w": HOME_HVAC_NOMINAL_W,
        "operation_factor": 0.3,
        "declared_schedule": {
            "start_hour": float(HOME_HVAC_SCHEDULE_HOURS[0]),
            "end_hour": float(HOME_HVAC_SCHEDULE_HOURS[1]),
        },
        "serial_number": "DEMO-HHVAC-0001",
    }
    truth = {
        "scenario": _text(
            "Climatización split doméstica de 15:00 a 23:00 que sigue a la temperatura ambiente, "
            "incluida una ola de calor; factor de potencia alto; incluye picos puntuales no "
            "declarados por debajo de la nominal.",
            "Domestic split air conditioner from 15:00 to 23:00 following the ambient temperature, "
            "including a heat wave; high power factor; includes undeclared point spikes below "
            "nominal.",
        ),
        "efficiency_scenario": "high_power_factor",
        "parameters": {
            "hot_spell_start": calendar.timestamps[weather.hot_spell_start_day * 24],
            "hot_spell_days": weather.hot_spell_days,
            "outlier_count": len(outliers),
            "power_factor_range": list(HVAC_POWER_FACTOR),
        },
    }
    return _Series("hhvac", equipment, rows, labels, [], truth)


# ============================================================
# API pública
# ============================================================

def generate_dataset(seed: int, profile: str = DEFAULT_PROFILE) -> dict:
    """
    Genera el dataset demo sintético y reproducible (Req 16.1-16.3).

    Args:
        seed: Semilla entera en [0, MAX_SEED]. Misma semilla y perfil ⇒ mismo dataset.
        profile: Uno de ALL_PROFILES.
            - "full" (3 semanas horarias, por defecto) y "compact" (1 semana): las tres
              instalaciones; ambos contienen todas las categorías de CATEGORIES.
            - "commercial" (2 semanas, opcional): local comercial con climatización y
              vitrinas refrigeradas; apertura ampliada declarada, operación nocturna
              innecesaria no declarada y picos puntuales.
            - "residential" (2 semanas, opcional): vivienda con calentador de agua y
              climatización split; cambio de hábito declarado y picos puntuales.
            Los perfiles opcionales usan equipos y flujos aleatorios propios: no alteran
            "full" ni "compact".

    Returns:
        dict con las claves metadata, installations, equipment, readings, events y
        ground_truth (ver el docstring del módulo). Todo es nuevo en cada llamada.

    Raises:
        ValueError: Si la semilla no es un entero en [0, MAX_SEED] o el perfil no existe
    """
    seed = _validate_seed(seed)
    if isinstance(profile, str) and profile in SCENARIO_PROFILES:
        scenario = _SCENARIO_SPEC
        calendar = _calendar(scenario.days)
        weather = _weather(seed, scenario, calendar)
        if profile == "commercial":
            installations: tuple[Mapping[str, str], ...] = (_SHOP_INSTALLATION,)
            series: tuple[_Series, ...] = (
                _shop_hvac(seed, scenario, calendar, weather),
                _shop_refrigeration(seed, scenario, calendar, weather),
            )
        else:
            installations = (_HOME_INSTALLATION,)
            series = (
                _home_water_heater(seed, scenario, calendar),
                _home_hvac(seed, scenario, calendar, weather),
            )
        return _assemble(seed, profile, scenario.days, installations, series)

    spec = _profile_spec(profile)
    calendar = _calendar(spec.days)
    plant = _plant_day_factors(seed, calendar)
    weather = _weather(seed, spec, calendar)
    series = (
        _air_compressor(seed, spec, calendar, plant),
        _cooling_pump(seed, spec, calendar),
        _conveyor_motor(seed, calendar),
        _rooftop_hvac(seed, calendar, weather),
        _cold_room(seed, spec, calendar, weather),
        _water_heater(seed, calendar),
    )
    return _assemble(seed, profile, spec.days, _INSTALLATIONS, series)


def _assemble(
    seed: int,
    profile: str,
    days: int,
    installation_specs: Sequence[Mapping[str, str]],
    series: Sequence[_Series],
) -> dict:
    """Ensambla el dataset (ids, eventos, metadatos y verdad fundamental) a partir de las series."""
    readings: list[dict] = []
    labels: dict[str, str] = {}
    pending_events: list[tuple[str, int, str, str, dict]] = []
    equipment_truth: dict[str, dict] = {}
    for order, item in enumerate(series):
        equipment_id = item.equipment["equipment_id"]
        installation_id = item.equipment["installation_id"]
        for position, (row, label) in enumerate(zip(item.rows, item.labels)):
            reading_id = f"demo-rd-{item.code}-{position:04d}"
            readings.append({
                "reading_id": reading_id,
                "equipment_id": equipment_id,
                "installation_id": installation_id,
                **row,
            })
            labels[reading_id] = label
        for event in item.events:
            pending_events.append((event["timestamp"], order, equipment_id, installation_id, event))
        present = set(item.labels)
        equipment_truth[equipment_id] = {
            "scenario": item.truth["scenario"],
            "categories": [code for code in CATEGORIES if code in present],
            "efficiency_scenario": item.truth["efficiency_scenario"],
            "sufficient_samples": len(item.rows) >= MIN_DETECTOR_SAMPLES,
            "parameters": item.truth["parameters"],
        }
    if len(readings) > MAX_READINGS:
        raise RuntimeError("El perfil supera MAX_READINGS lecturas")

    # Marcas ISO con el mismo formato: el orden lexicográfico es el cronológico
    pending_events.sort(key=lambda entry: (entry[0], entry[1]))
    events = [
        {"event_id": f"demo-ev-{number:02d}", "equipment_id": equipment_id,
         "installation_id": installation_id, **event}
        for number, (_, _, equipment_id, installation_id, event) in enumerate(pending_events, start=1)
    ]
    installations = [dict(item) for item in installation_specs]
    equipment = [item.equipment for item in series]
    metadata = {
        "synthetic": True,
        "data_source": "demo",
        "generator": GENERATOR_NAME,
        "generator_version": GENERATOR_VERSION,
        "seed": seed,
        "profile": profile,
        "period": {
            "start": BASE_DATE.isoformat(),
            "end": (BASE_DATE + timedelta(days=days)).isoformat(),
            "days": days,
            "interval_h": INTERVAL_H,
        },
        "time_reference": dict(_TIME_REFERENCE),
        "warning": dict(SYNTHETIC_WARNING),
        "counts": {
            "installations": len(installations),
            "equipment": len(equipment),
            "readings": len(readings),
            "events": len(events),
        },
    }
    ground_truth = {
        "usage": dict(_GROUND_TRUTH_USAGE),
        "categories": {
            code: {
                "is_anomaly": is_anomaly,
                "requires_review": requires_review,
                "declared": declared,
                "description": _text(description_es, description_en),
            }
            for code, (is_anomaly, requires_review, declared, description_es, description_en)
            in _CATEGORY_SPECS.items()
        },
        "labels": labels,
        "equipment": equipment_truth,
    }
    return {
        "metadata": metadata,
        "installations": installations,
        "equipment": equipment,
        "readings": readings,
        "events": events,
        "ground_truth": ground_truth,
    }


def _find_equipment(dataset: Mapping[str, Any], equipment_id: str) -> Mapping[str, Any]:
    for equipment in dataset["equipment"]:
        if equipment["equipment_id"] == equipment_id:
            return equipment
    raise ValueError(f"Equipo desconocido en el dataset: {equipment_id!r}")


def build_ehde_payload(dataset: Mapping[str, Any], equipment_id: str) -> dict:
    """
    Cuerpo de POST /api/ehde/analyze (EhdeAnalyzeRequest) para un equipo del dataset.

    Solo usa readings, equipment y events: nunca lee ground_truth. Quita los campos
    que el dataset añade a los esquemas del EHDE (READING_ID_FIELDS,
    EQUIPMENT_EXTRA_FIELDS y EVENT_EXTRA_FIELDS). Las lecturas conservan el orden
    del dataset (cronológico); equipment_reading_ids da sus ids en el mismo orden.

    Raises:
        ValueError: Si el equipo no existe en el dataset
    """
    equipment = _find_equipment(dataset, equipment_id)
    readings = [
        {key: value for key, value in reading.items() if key not in READING_ID_FIELDS}
        for reading in dataset["readings"]
        if reading["equipment_id"] == equipment_id
    ]
    events = [
        {key: value for key, value in event.items() if key not in EVENT_EXTRA_FIELDS}
        for event in dataset["events"]
        if event["equipment_id"] == equipment_id
    ]
    return {
        "readings": readings,
        "equipment": copy.deepcopy(
            {key: value for key, value in equipment.items() if key not in EQUIPMENT_EXTRA_FIELDS}
        ),
        "context": {"events": events},
    }


def equipment_reading_ids(dataset: Mapping[str, Any], equipment_id: str) -> list[str]:
    """
    reading_id de las lecturas de un equipo, alineados con los índices de
    build_ehde_payload(dataset, equipment_id)["readings"] (para cruzar los índices que
    devuelven los detectores con ground_truth["labels"]).

    Raises:
        ValueError: Si el equipo no existe en el dataset
    """
    _find_equipment(dataset, equipment_id)
    return [
        reading["reading_id"] for reading in dataset["readings"] if reading["equipment_id"] == equipment_id
    ]
