"""
Recommendation_Engine (Req 13): recomendaciones accionables derivadas de los
Findings del EHDE (app/services/ehde.py) y de los resultados del Simulator
(app/services/simulation.py, ScenarioResult).

generate(findings, simulations, catalog=None) -> dict

Reglas:
- Toda recomendación referencia al menos un Finding o una simulación de la entrada
  (source_finding_ids / source_simulation_ids; source_ref es el primero de ellos) y
  explica por qué se propone a partir de esa evidencia (Req 13.1, 13.4). Sin
  evidencia no hay recomendación.
- Los Findings 'normal' no generan recomendaciones. Los 'insufficient_information'
  no generan recomendaciones correctivas: como mucho UNA recomendación de recopilar
  más datos, que referencia a todos ellos.
- Los impactos energético, económico y ambiental solo tienen valor numérico cuando
  provienen de una simulación (datos simulados, no medidos); si no, el nivel es
  'not_quantified' y las cifras son None (Req 13.2).
- Las intervenciones eléctricas, en circuitos frigoríficos o en sistemas a presión
  llevan requires_qualified_professional = True y su aviso (Req 13.5). El motor
  nunca ejecuta cambios físicos: solo propone (automated_action siempre False,
  Req 13.6).
- Determinista: sin azar, reloj ni estado global.

Correspondencia con las entradas:
- Finding (salida de ehde.analyze, clave 'findings'): se usan 'id',
  'classification', 'evidence_level', 'equipment.type', 'possible_causes[].
  confirming_data' y, para la información insuficiente, 'suggested_actions[].text'.
- Simulación (ScenarioResult): 'base_*', 'savings_*', 'investment_usd',
  'measure_contributions', 'parameters.period_days' y 'data_source' ("simulated").
  Campos opcionales propios: 'id' (si falta se asigna "simulation-<n>", 1-based) y
  'equipment_type' (dominio del catálogo). Una simulación sin contribuciones por
  medida y con ahorro (resultado de /compare) cuenta como la pseudo-medida
  'scenario_change'.

Regla de prioridad (PRIORITY_RULE):
    puntuación = puntos(impacto energético) + puntos(impacto económico)
                 + puntos(impacto ambiental) + 2 × puntos(evidencia)
                 + facilidad(complejidad) + facilidad(inversión típica)
    impacto: none 0, low 1, not_quantified 1, medium 2, high 3
    evidencia: nivel del Finding (insufficient 0, low 1, medium 2, high 3); una
      simulación aporta 1 (proyección, no medición); se toma el máximo.
    facilidad: low 2, medium 1, high 0
    prioridad: high si puntuación >= 12, medium si >= 8, low en otro caso.
    Orden: puntuación descendente, después puntos de evidencia descendentes y,
    como desempate final, id ascendente.
Niveles de impacto numérico: ahorro relativo a la base de la simulación;
>= 20 % high, >= 5 % medium, > 0 % low, <= 0 none.
"""

from __future__ import annotations

import copy
import math
import unicodedata
from collections.abc import Mapping, Sequence
from typing import Any

from app.services.ehde import CLASSIFICATION_LABELS, EVIDENCE_LABELS, SAFETY_NOTICES, equipment_category
from app.services.fusion import CLASSIFICATIONS, EVIDENCE_LEVELS, NO_FINDING
from app.services.simulation import MEASURE_TYPES

# ============================================================
# Constantes
# ============================================================

DOMAINS: tuple[str, ...] = ("home", "shop", "motor", "pump", "compressor", "refrigeration", "hvac", "industrial")
FALLBACK_DOMAIN = "industrial"
INSUFFICIENT = "insufficient_information"
CORRECTIVE_CLASSIFICATIONS: tuple[str, ...] = tuple(
    c for c in CLASSIFICATIONS if c not in (INSUFFICIENT, NO_FINDING)
)
# Pseudo-medida de una simulación sin contribuciones por medida (POST /compare)
SCENARIO_CHANGE = "scenario_change"
CATALOG_MEASURES: tuple[str, ...] = tuple(MEASURE_TYPES) + (SCENARIO_CHANGE,)

LEVELS: tuple[str, ...] = ("low", "medium", "high")
IMPACT_LEVELS: tuple[str, ...] = ("none", "low", "medium", "high", "not_quantified")
PRIORITIES: tuple[str, ...] = ("low", "medium", "high")
HAZARDS: tuple[str, ...] = tuple(SAFETY_NOTICES)
KINDS: tuple[str, ...] = ("corrective", "improvement", "data_collection")

IMPACT_POINTS: dict[str, int] = {"none": 0, "low": 1, "not_quantified": 1, "medium": 2, "high": 3}
EVIDENCE_POINTS: dict[str, int] = {"insufficient": 0, "low": 1, "medium": 2, "high": 3}
SIMULATION_EVIDENCE_POINTS = 1
EASE_POINTS: dict[str, int] = {"high": 0, "medium": 1, "low": 2}
EVIDENCE_WEIGHT = 2
HIGH_PRIORITY_MIN_SCORE = 12
MEDIUM_PRIORITY_MIN_SCORE = 8
HIGH_IMPACT_MIN_PCT = 20.0
MEDIUM_IMPACT_MIN_PCT = 5.0

DATA_COLLECTION_ID = "collect-more-data"
MAX_RATIONALE_IDS = 5
MAX_CONFIRMING_ITEMS = 10
DAYS_PER_YEAR = 365.0

_SHOP_KEYWORDS = frozenset({
    "commercial", "comercial", "shop", "store", "tienda", "comercio", "office", "oficina", "retail",
    "restaurant", "restaurante", "supermarket", "supermercado",
})
_CATEGORY_TO_DOMAIN: dict[str, str] = {
    "compressor": "compressor",
    "motor": "motor",
    "pump": "pump",
    "hvac": "hvac",
    "refrigeration": "refrigeration",
    "generic": "industrial",
}


def _t(es: str, en: str) -> dict[str, str]:
    """Texto bilingüe {es, en}."""
    return {"es": es, "en": en}


DOMAIN_LABELS: dict[str, dict[str, str]] = {
    "home": _t("hogar", "home"),
    "shop": _t("comercio", "shop"),
    "motor": _t("motor eléctrico", "electric motor"),
    "pump": _t("bomba", "pump"),
    "compressor": _t("compresor", "compressor"),
    "refrigeration": _t("refrigeración", "refrigeration"),
    "hvac": _t("climatización (HVAC)", "HVAC"),
    "industrial": _t("equipo industrial general", "general industrial equipment"),
}
MEASURE_LABELS: dict[str, dict[str, str]] = {
    "reduce_hours": _t("reducir horas de operación", "reduce operating hours"),
    "reduce_power": _t("reducir potencia", "reduce power"),
    "replace_equipment": _t("sustituir el equipo", "replace the equipment"),
    "improve_efficiency": _t("mejorar la eficiencia", "improve efficiency"),
    "change_schedule": _t("cambiar el horario", "change the schedule"),
    "change_tariff": _t("cambiar la tarifa", "change the tariff"),
    "optimize_load": _t("optimizar la carga", "optimise the load"),
    "power_factor_correction": _t("corregir el factor de potencia", "correct the power factor"),
    "add_renewable": _t("añadir generación renovable", "add renewable generation"),
    SCENARIO_CHANGE: _t("cambiar potencia u horas del escenario", "change scenario power or hours"),
}

NOTICE = _t(
    "Recomendaciones orientativas derivadas de hallazgos y simulaciones; ninguna se aplica "
    "automáticamente. Verifíquelas antes de actuar; las cifras proceden de simulaciones, no de mediciones.",
    "Advisory recommendations derived from findings and simulations; none is applied automatically. "
    "Verify them before acting; figures come from simulations, not measurements.",
)
RECOMMENDATION_NOTICE = _t(
    "Propuesta para revisión; el sistema no ejecuta cambios físicos.",
    "Proposal for review; the system does not perform physical changes.",
)
PRIORITY_RULE = _t(
    "Puntuación = impactos energético + económico + ambiental (none 0, low 1, no cuantificado 1, "
    "medium 2, high 3) + 2 × evidencia (nivel del hallazgo: insuficiente 0, baja 1, media 2, alta 3; "
    "una simulación aporta 1; se toma el máximo) + facilidad de complejidad e inversión (baja 2, "
    "media 1, alta 0). Prioridad alta si la puntuación es >= 12, media si es >= 8, baja en otro caso. "
    "Orden: puntuación, evidencia y luego id.",
    "Score = energy + economic + environmental impact (none 0, low 1, not quantified 1, medium 2, "
    "high 3) + 2 × evidence (finding level: insufficient 0, low 1, medium 2, high 3; a simulation "
    "counts 1; the maximum is used) + ease of complexity and investment (low 2, medium 1, high 0). "
    "High priority if the score is >= 12, medium if >= 8, low otherwise. Order: score, evidence, then id.",
)
ASSUMPTIONS: list[str] = [
    "Las recomendaciones solo se derivan de los hallazgos y simulaciones recibidos.",
    "Los impactos numéricos provienen de simulaciones (datos simulados); sin simulación el impacto "
    "es 'not_quantified'.",
    "Con varias simulaciones para la misma recomendación, las cifras son las de la simulación con "
    "mayor ahorro económico; no se suman entre simulaciones.",
    "La inversión cualitativa es típica del catálogo; investment_usd solo existe si la declara la simulación.",
    "Los hallazgos 'normal' no generan recomendaciones y los de información insuficiente solo una de "
    "recopilar más datos.",
]


# ============================================================
# Catálogo determinista (Req 13.3)
# ============================================================

def _entry(
    entry_id: str,
    domain: str,
    title: tuple[str, str],
    description: tuple[str, str],
    classifications: tuple[str, ...],
    measures: tuple[str, ...],
    complexity: str,
    investment: str,
    confirming: tuple[tuple[str, str], ...],
    hazard: str | None = None,
) -> dict:
    """Entrada del catálogo."""
    return {
        "id": entry_id,
        "domain": domain,
        "title": _t(*title),
        "description": _t(*description),
        "responds_to_classifications": list(classifications),
        "responds_to_measures": list(measures),
        "complexity": complexity,
        "typical_investment": investment,
        "confirming_information": [_t(*item) for item in confirming],
        "hazard": hazard,
        "requires_qualified_professional": hazard is not None,
    }


_SCHEDULE_CLS = ("statistical_anomaly", "operating_regime_change", "possible_inefficiency")
_SCHEDULE_MEASURES = ("reduce_hours", "change_schedule", "optimize_load", SCENARIO_CHANGE)
_HOURLY_READINGS = (
    "Lecturas horarias de al menos una semana, incluidas noches y fines de semana.",
    "Hourly readings over at least one week, including nights and weekends.",
)

DEFAULT_CATALOG: tuple[dict, ...] = (
    # ---------------- Hogares ----------------
    _entry(
        "home-usage-schedule", "home",
        ("Ajustar horarios de uso y consumos en espera", "Adjust usage schedules and standby loads"),
        ("Revisar qué aparatos funcionan fuera de las horas de uso y programar su apagado o su uso en "
         "horas más baratas.",
         "Check which appliances run outside usage hours and schedule switch-off or use in cheaper hours."),
        _SCHEDULE_CLS, _SCHEDULE_MEASURES, "low", "low",
        (_HOURLY_READINGS, ("Lista de aparatos conectados y sus horarios.", "List of connected appliances and their schedules.")),
    ),
    _entry(
        "home-efficient-appliances", "home",
        ("Sustituir aparatos poco eficientes", "Replace inefficient appliances"),
        ("Valorar la sustitución de los aparatos de mayor consumo por modelos de mejor clase energética.",
         "Assess replacing the highest-consumption appliances with better energy-class models."),
        ("possible_inefficiency",), ("replace_equipment", "improve_efficiency", "reduce_power"), "medium", "medium",
        (("Placa de características o etiqueta energética del aparato.", "Nameplate or energy label of the appliance."),
         ("Consumo medido por aparato con un medidor enchufable.", "Per-appliance consumption measured with a plug-in meter.")),
    ),
    _entry(
        "home-electrical-inspection", "home",
        ("Inspección de la instalación eléctrica", "Electrical installation inspection"),
        ("Pedir a un electricista que revise el circuito y el aparato con consumo fuera de lo esperado.",
         "Ask an electrician to check the circuit and the appliance drawing more than expected."),
        ("physical_deviation",), ("power_factor_correction",), "medium", "low",
        (("Medición de tensión y corriente por un profesional.", "Voltage and current measurement by a professional."),
         ("Estado de las protecciones del cuadro eléctrico.", "Condition of the distribution-board protections.")),
        "electrical",
    ),
    _entry(
        "home-solar-tariff", "home",
        ("Revisar tarifa y autoconsumo solar", "Review tariff and solar self-consumption"),
        ("Comparar tarifas y estudiar una instalación fotovoltaica de autoconsumo.",
         "Compare tariffs and study a self-consumption photovoltaic installation."),
        (), ("change_tariff", "add_renewable"), "high", "high",
        (("Facturas de los últimos 12 meses.", "Bills from the last 12 months."),
         ("Orientación, superficie y sombras del tejado.", "Roof orientation, area and shading.")),
        "electrical",
    ),
    # ---------------- Comercios ----------------
    _entry(
        "shop-opening-hours", "shop",
        ("Ajustar consumos al horario comercial", "Align loads with opening hours"),
        ("Programar iluminación, escaparates y equipos para que se apaguen fuera del horario de apertura.",
         "Schedule lighting, shop windows and equipment to switch off outside opening hours."),
        _SCHEDULE_CLS, _SCHEDULE_MEASURES, "low", "low",
        (_HOURLY_READINGS, ("Horario de apertura y de limpieza o reposición.", "Opening, cleaning and restocking hours.")),
    ),
    _entry(
        "shop-lighting-upgrade", "shop",
        ("Renovar iluminación y equipos", "Upgrade lighting and equipment"),
        ("Valorar luminarias LED y equipos de mayor eficiencia en las cargas principales.",
         "Assess LED luminaires and higher-efficiency equipment for the main loads."),
        ("possible_inefficiency",), ("replace_equipment", "improve_efficiency", "reduce_power"), "medium", "medium",
        (("Inventario de luminarias y potencias.", "Inventory of luminaires and their power."),
         ("Consumo por circuito o subcuadro.", "Consumption per circuit or sub-board.")),
        "electrical",
    ),
    _entry(
        "shop-electrical-review", "shop",
        ("Revisión eléctrica y del factor de potencia", "Electrical and power-factor review"),
        ("Revisar la instalación y, si procede, la compensación de energía reactiva.",
         "Review the installation and, where relevant, reactive-power compensation."),
        ("physical_deviation",), ("power_factor_correction",), "medium", "medium",
        (("Factor de potencia y penalizaciones de la factura.", "Power factor and penalties on the bill."),
         ("Medición de corriente por fase.", "Current measurement per phase.")),
        "electrical",
    ),
    _entry(
        "shop-tariff-renewables", "shop",
        ("Revisar tarifa y generación renovable", "Review tariff and renewable generation"),
        ("Ajustar la tarifa contratada al perfil de consumo y estudiar autoconsumo fotovoltaico.",
         "Match the contracted tariff to the load profile and study photovoltaic self-consumption."),
        (), ("change_tariff", "add_renewable"), "medium", "high",
        (("Facturas de los últimos 12 meses y potencia contratada.", "Last 12 months of bills and contracted power."),),
        "electrical",
    ),
    # ---------------- Motores eléctricos ----------------
    _entry(
        "motor-load-control", "motor",
        ("Ajustar la carga y el control del motor", "Adjust motor load and control"),
        ("Comprobar si el motor trabaja sobredimensionado o en vacío y valorar paradas automáticas o un "
         "variador de frecuencia.",
         "Check whether the motor is oversized or idling and assess automatic stops or a variable-frequency drive."),
        ("possible_inefficiency", "operating_regime_change"),
        ("reduce_hours", "change_schedule", "optimize_load", "reduce_power", "improve_efficiency", SCENARIO_CHANGE),
        "medium", "medium",
        (("Corriente y factor de potencia medidos frente a los nominales.", "Measured current and power factor against nameplate."),
         ("Perfil de carga de la máquina accionada.", "Load profile of the driven machine.")),
        "electrical",
    ),
    _entry(
        "motor-inspection", "motor",
        ("Inspección eléctrica y mecánica del motor", "Electrical and mechanical motor inspection"),
        ("Revisar alineación, rodamientos, ventilación y conexiones antes de que la desviación aumente.",
         "Check alignment, bearings, ventilation and connections before the deviation grows."),
        ("physical_deviation", "statistical_anomaly"), ("power_factor_correction",), "medium", "low",
        (("Termografía y análisis de vibraciones.", "Thermography and vibration analysis."),
         ("Historial de mantenimiento del motor.", "Motor maintenance history.")),
        "electrical",
    ),
    _entry(
        "motor-high-efficiency", "motor",
        ("Sustituir por un motor de alta eficiencia", "Replace with a high-efficiency motor"),
        ("Valorar un motor de clase de eficiencia superior dimensionado para la carga real.",
         "Assess a higher-efficiency-class motor sized for the actual load."),
        (), ("replace_equipment",), "high", "high",
        (("Clase de eficiencia y horas anuales de operación del motor actual.", "Efficiency class and annual operating hours of the current motor."),),
        "electrical",
    ),
    # ---------------- Bombas ----------------
    _entry(
        "pump-operating-point", "pump",
        ("Ajustar el punto de funcionamiento de la bomba", "Adjust the pump operating point"),
        ("Comprobar si la bomba trabaja lejos de su punto de mejor eficiencia y valorar regulación de "
         "velocidad o cambios de horario.",
         "Check whether the pump runs far from its best-efficiency point and assess speed control or schedule changes."),
        ("possible_inefficiency", "operating_regime_change"),
        ("reduce_hours", "change_schedule", "optimize_load", "reduce_power", SCENARIO_CHANGE), "medium", "medium",
        (("Caudal y presión medidos frente a la curva de la bomba.", "Measured flow and pressure against the pump curve."),
         ("Posición de válvulas de estrangulamiento.", "Throttling valve positions.")),
        "electrical",
    ),
    _entry(
        "pump-inspection", "pump",
        ("Inspección de la bomba y su motor", "Inspect the pump and its motor"),
        ("Revisar rodete, cierres, filtros y conexiones eléctricas.",
         "Check impeller, seals, strainers and electrical connections."),
        ("physical_deviation", "statistical_anomaly"), ("power_factor_correction",), "medium", "low",
        (("Presión de aspiración y de descarga.", "Suction and discharge pressure."),
         ("Historial de mantenimiento de la bomba.", "Pump maintenance history.")),
        "electrical",
    ),
    _entry(
        "pump-replacement", "pump",
        ("Sustituir o redimensionar la bomba", "Replace or resize the pump"),
        ("Valorar una bomba y un motor dimensionados para el punto de trabajo real.",
         "Assess a pump and motor sized for the actual duty point."),
        (), ("replace_equipment", "improve_efficiency"), "high", "high",
        (("Curva de demanda de caudal a lo largo del día.", "Flow demand curve over the day."),),
        "electrical",
    ),
    # ---------------- Compresores ----------------
    _entry(
        "compressor-leaks-schedule", "compressor",
        ("Programa de fugas y horario del compresor", "Leak programme and compressor schedule"),
        ("Detectar fugas de aire comprimido y apagar el compresor fuera de los turnos de producción.",
         "Detect compressed-air leaks and switch the compressor off outside production shifts."),
        _SCHEDULE_CLS, ("reduce_hours", "change_schedule", "reduce_power", SCENARIO_CHANGE), "low", "low",
        (("Prueba de fugas con la planta parada.", "Leak test with the plant idle."),
         ("Tiempo en carga y en vacío del compresor.", "Compressor loaded and unloaded time.")),
        "pressure",
    ),
    _entry(
        "compressor-pressure-control", "compressor",
        ("Ajustar presión y control del compresor", "Adjust compressor pressure and control"),
        ("Revisar la presión de consigna, el secador y los filtros, y la secuencia entre compresores.",
         "Review the pressure setpoint, dryer and filters, and the sequencing between compressors."),
        ("physical_deviation",), ("optimize_load", "improve_efficiency", "power_factor_correction"), "medium", "medium",
        (("Presión de red medida en varios puntos.", "Network pressure measured at several points."),
         ("Caída de presión en filtros y secador.", "Pressure drop across filters and dryer.")),
        "pressure",
    ),
    _entry(
        "compressor-vsd-replacement", "compressor",
        ("Compresor de velocidad variable", "Variable-speed compressor"),
        ("Valorar sustituir el compresor por uno de velocidad variable si la demanda fluctúa.",
         "Assess replacing the compressor with a variable-speed unit if demand fluctuates."),
        (), ("replace_equipment",), "high", "high",
        (("Perfil de demanda de aire durante una semana.", "Air demand profile over one week."),),
        "pressure",
    ),
    # ---------------- Refrigeración ----------------
    _entry(
        "refrigeration-operation-check", "refrigeration",
        ("Revisar uso, puertas y desescarches", "Check use, doors and defrost cycles"),
        ("Comprobar cierres de puertas, temperatura de consigna, carga de producto y programación de "
         "desescarches.",
         "Check door seals, setpoint temperature, product loading and defrost scheduling."),
        _SCHEDULE_CLS, _SCHEDULE_MEASURES, "low", "low",
        (("Registro de temperatura interior y de aperturas de puerta.", "Interior temperature and door-opening log."),
         ("Programación de desescarches.", "Defrost schedule.")),
    ),
    _entry(
        "refrigeration-circuit-service", "refrigeration",
        ("Revisión del circuito frigorífico", "Refrigerant circuit service"),
        ("Revisar condensador, evaporador, carga de refrigerante y ventiladores.",
         "Check condenser, evaporator, refrigerant charge and fans."),
        ("physical_deviation",), ("improve_efficiency", "power_factor_correction"), "medium", "medium",
        (("Presiones y temperaturas de evaporación y condensación.", "Evaporating and condensing pressures and temperatures."),
         ("Limpieza del condensador.", "Condenser cleanliness.")),
        "refrigerant",
    ),
    _entry(
        "refrigeration-replacement", "refrigeration",
        ("Sustituir el equipo de refrigeración", "Replace the refrigeration unit"),
        ("Valorar un equipo más eficiente con refrigerante de bajo impacto.",
         "Assess a more efficient unit with a low-impact refrigerant."),
        (), ("replace_equipment", "reduce_power"), "high", "high",
        (("Antigüedad, refrigerante y consumo anual del equipo actual.", "Age, refrigerant and annual consumption of the current unit."),),
        "refrigerant",
    ),
    # ---------------- Climatización (HVAC) ----------------
    _entry(
        "hvac-setpoints-schedule", "hvac",
        ("Ajustar consignas y horarios de climatización", "Adjust HVAC setpoints and schedules"),
        ("Revisar temperaturas de consigna, horarios de encendido y zonas sin ocupación.",
         "Review setpoint temperatures, start-up schedules and unoccupied zones."),
        _SCHEDULE_CLS, _SCHEDULE_MEASURES, "low", "low",
        (("Temperatura interior y exterior durante el período.", "Indoor and outdoor temperature over the period."),
         ("Horario de ocupación de los espacios.", "Occupancy schedule of the spaces.")),
    ),
    _entry(
        "hvac-maintenance", "hvac",
        ("Mantenimiento del equipo de climatización", "HVAC maintenance"),
        ("Limpiar filtros y baterías y revisar el equipo y su circuito.",
         "Clean filters and coils and check the unit and its circuit."),
        ("physical_deviation", "possible_inefficiency"), ("improve_efficiency", "power_factor_correction"),
        "medium", "medium",
        (("Estado de filtros y fecha del último mantenimiento.", "Filter condition and date of last maintenance."),
         ("Presiones de trabajo del circuito.", "Circuit operating pressures.")),
        "refrigerant",
    ),
    _entry(
        "hvac-replacement", "hvac",
        ("Sustituir el equipo de climatización", "Replace the HVAC unit"),
        ("Valorar una bomba de calor o un equipo de mayor eficiencia estacional.",
         "Assess a heat pump or a unit with higher seasonal efficiency."),
        (), ("replace_equipment", "reduce_power"), "high", "high",
        (("Eficiencia estacional y antigüedad del equipo actual.", "Seasonal efficiency and age of the current unit."),),
        "refrigerant",
    ),
    # ---------------- Equipo industrial general (respaldo) ----------------
    _entry(
        "industrial-operation-schedule", "industrial",
        ("Ajustar horarios y régimen de operación", "Adjust operating schedules and regime"),
        ("Comparar el funcionamiento con el turno declarado y apagar o reducir la carga fuera de él.",
         "Compare operation with the declared shift and switch off or reduce load outside it."),
        ("statistical_anomaly", "operating_regime_change"),
        ("reduce_hours", "change_schedule", SCENARIO_CHANGE), "low", "low",
        (_HOURLY_READINGS, ("Turnos de producción y paradas programadas.", "Production shifts and planned stops.")),
    ),
    _entry(
        "industrial-efficiency-audit", "industrial",
        ("Auditoría de eficiencia del equipo", "Equipment efficiency audit"),
        ("Medir la eficiencia real y valorar mejoras o sustitución del equipo.",
         "Measure actual efficiency and assess improvements or replacement of the equipment."),
        ("possible_inefficiency",), ("improve_efficiency", "replace_equipment", "reduce_power"), "medium", "medium",
        (("Potencia útil y potencia absorbida medidas.", "Measured useful and absorbed power."),
         ("Datos de placa del equipo.", "Equipment nameplate data.")),
        "electrical",
    ),
    _entry(
        "industrial-electrical-review", "industrial",
        ("Revisión eléctrica del equipo", "Electrical review of the equipment"),
        ("Revisar conexiones, protecciones y factor de potencia del equipo con consumo fuera de lo esperado.",
         "Check connections, protections and power factor of the equipment drawing more than expected."),
        ("physical_deviation",), ("power_factor_correction",), "medium", "medium",
        (("Corriente, tensión y factor de potencia medidos.", "Measured current, voltage and power factor."),
         ("Termografía del cuadro y de las conexiones.", "Thermography of the board and connections.")),
        "electrical",
    ),
    _entry(
        "industrial-load-tariff", "industrial",
        ("Gestionar picos de carga y tarifa", "Manage load peaks and tariff"),
        ("Escalonar arranques, desplazar cargas y ajustar la tarifa al perfil de demanda.",
         "Stagger start-ups, shift loads and match the tariff to the demand profile."),
        (), ("optimize_load", "change_tariff"), "medium", "low",
        (("Curva de demanda cuartohoraria.", "Quarter-hourly demand curve."),
         ("Estructura de la tarifa contratada.", "Contracted tariff structure.")),
    ),
    _entry(
        "industrial-renewables", "industrial",
        ("Generación renovable in situ", "On-site renewable generation"),
        ("Estudiar una instalación fotovoltaica dimensionada para el consumo diurno.",
         "Study a photovoltaic installation sized for daytime consumption."),
        (), ("add_renewable",), "high", "high",
        (("Consumo diurno y superficie disponible.", "Daytime consumption and available area."),),
        "electrical",
    ),
)

_REQUIRED_ENTRY_KEYS = (
    "id", "domain", "title", "description", "responds_to_classifications", "responds_to_measures",
    "complexity", "typical_investment", "confirming_information", "requires_qualified_professional",
)


# ============================================================
# Regla de prioridad
# ============================================================

def evidence_points(evidence_level: str | None, has_simulation: bool) -> int:
    """Puntos de evidencia: nivel del Finding (o 0) y 1 por simulación; el máximo."""
    finding_points = EVIDENCE_POINTS[evidence_level] if evidence_level is not None else 0
    return max(finding_points, SIMULATION_EVIDENCE_POINTS if has_simulation else 0)


def priority_score(
    *,
    energy_impact: str,
    economic_impact: str,
    environmental_impact: str,
    evidence_level: str | None,
    has_simulation: bool,
    complexity: str,
    investment: str,
) -> int:
    """Puntuación de prioridad documentada en PRIORITY_RULE (0 a 19)."""
    return (
        IMPACT_POINTS[energy_impact]
        + IMPACT_POINTS[economic_impact]
        + IMPACT_POINTS[environmental_impact]
        + EVIDENCE_WEIGHT * evidence_points(evidence_level, has_simulation)
        + EASE_POINTS[complexity]
        + EASE_POINTS[investment]
    )


def priority_from_score(score: int) -> str:
    """Prioridad a partir de la puntuación."""
    if score >= HIGH_PRIORITY_MIN_SCORE:
        return "high"
    if score >= MEDIUM_PRIORITY_MIN_SCORE:
        return "medium"
    return "low"


def impact_level(value: float, base: float) -> str:
    """Nivel de impacto numérico: ahorro relativo a la base de la simulación."""
    if value <= 0:
        return "none"
    if base <= 0:
        return "low"
    pct = 100.0 * value / base
    if pct >= HIGH_IMPACT_MIN_PCT:
        return "high"
    if pct >= MEDIUM_IMPACT_MIN_PCT:
        return "medium"
    return "low"


# ============================================================
# Dominio del equipo
# ============================================================

def resolve_domain(equipment_type: Any) -> str:
    """Dominio del catálogo de un tipo de equipo de texto libre; 'industrial' si no se reconoce."""
    category = equipment_category(equipment_type)
    if category == "domestic_commercial":
        folded = unicodedata.normalize("NFKD", str(equipment_type)).encode("ascii", "ignore").decode("ascii")
        for separator in ("-", "/", ".", "_"):
            folded = folded.replace(separator, " ")
        return "shop" if set(folded.lower().split()) & _SHOP_KEYWORDS else "home"
    return _CATEGORY_TO_DOMAIN.get(category, FALLBACK_DOMAIN)


# ============================================================
# Validación de entradas (también para diccionarios crudos)
# ============================================================

def _number(value: Any, name: str) -> float:
    """Número finito; ValueError si no lo es."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"El campo '{name}' debe ser un número.")
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"El campo '{name}' debe ser un número finito.")
    return number


def _bilingual(value: Any) -> dict[str, str] | None:
    """{es, en} si value es un texto bilingüe válido; None en otro caso."""
    if isinstance(value, Mapping) and isinstance(value.get("es"), str) and isinstance(value.get("en"), str):
        return {"es": value["es"], "en": value["en"]}
    return None


def _normalize_finding(finding: Any, index: int) -> dict:
    """Campos del Finding que usa el motor."""
    if not isinstance(finding, Mapping):
        raise ValueError(f"El hallazgo {index + 1} debe ser un objeto.")
    finding_id = finding.get("id")
    if not isinstance(finding_id, str) or not finding_id.strip():
        raise ValueError(f"El hallazgo {index + 1} no tiene un 'id' válido.")
    classification = finding.get("classification")
    if classification not in CLASSIFICATIONS:
        raise ValueError(f"El hallazgo '{finding_id}' tiene una clasificación no válida.")
    evidence = finding.get("evidence_level")
    if evidence not in EVIDENCE_LEVELS:
        raise ValueError(f"El hallazgo '{finding_id}' tiene un nivel de evidencia no válido.")
    equipment = finding.get("equipment")
    equipment_type = equipment.get("type") if isinstance(equipment, Mapping) else None
    causes = finding.get("possible_causes") or []
    actions = finding.get("suggested_actions") or []
    confirming = [
        text for text in (
            _bilingual(cause.get("confirming_data")) for cause in causes if isinstance(cause, Mapping)
        ) if text is not None
    ]
    action_texts = [
        text for text in (
            _bilingual(action.get("text")) for action in actions if isinstance(action, Mapping)
        ) if text is not None
    ]
    return {
        "id": finding_id,
        "classification": classification,
        "evidence_level": evidence,
        "domain": resolve_domain(equipment_type),
        "confirming": confirming,
        "action_texts": action_texts,
    }


def _normalize_contribution(item: Any, simulation_id: str) -> dict:
    """Contribución por medida de una simulación."""
    if not isinstance(item, Mapping):
        raise ValueError(f"La simulación '{simulation_id}' tiene una contribución que no es un objeto.")
    measure = item.get("type")
    if measure not in MEASURE_TYPES:
        raise ValueError(f"La simulación '{simulation_id}' tiene una medida de tipo no válido.")
    return {
        "type": measure,
        "status": item.get("status", "applied"),
        "energy_savings_kwh": _number(item.get("energy_savings_kwh"), "energy_savings_kwh"),
        "cost_savings_usd": _number(item.get("cost_savings_usd"), "cost_savings_usd"),
        "co2_savings_kg": _number(item.get("co2_savings_kg"), "co2_savings_kg"),
        "investment_usd": _number(item.get("investment_usd", 0.0), "investment_usd"),
    }


def _normalize_simulation(simulation: Any, index: int) -> dict:
    """Campos del ScenarioResult que usa el motor."""
    if not isinstance(simulation, Mapping):
        raise ValueError(f"La simulación {index + 1} debe ser un objeto.")
    simulation_id = simulation.get("id")
    if simulation_id is None:
        simulation_id = f"simulation-{index + 1}"
    if not isinstance(simulation_id, str) or not simulation_id.strip():
        raise ValueError(f"La simulación {index + 1} no tiene un 'id' válido.")
    if simulation.get("data_source", "simulated") != "simulated":
        raise ValueError(f"La simulación '{simulation_id}' debe tener data_source = 'simulated'.")
    parameters = simulation.get("parameters")
    period = parameters.get("period_days") if isinstance(parameters, Mapping) else None
    period_days = None
    if period is not None and not isinstance(period, bool) and isinstance(period, (int, float)) and math.isfinite(period) and period > 0:
        period_days = float(period)
    contributions = simulation.get("measure_contributions") or []
    return {
        "id": simulation_id,
        "domain": resolve_domain(simulation.get("equipment_type")),
        "base_energy_kwh": _number(simulation.get("base_energy_kwh"), "base_energy_kwh"),
        "base_cost_usd": _number(simulation.get("base_cost_usd"), "base_cost_usd"),
        "base_co2_kg": _number(simulation.get("base_co2_kg"), "base_co2_kg"),
        "savings_kwh": _number(simulation.get("savings_kwh"), "savings_kwh"),
        "savings_usd": _number(simulation.get("savings_usd"), "savings_usd"),
        "savings_co2_kg": _number(simulation.get("savings_co2_kg"), "savings_co2_kg"),
        "investment_usd": _number(simulation.get("investment_usd", 0.0), "investment_usd"),
        "period_days": period_days,
        "contributions": [_normalize_contribution(item, simulation_id) for item in contributions],
    }


def _check_catalog(catalog: Sequence[Mapping[str, Any]]) -> list[dict]:
    """Valida un catálogo y devuelve una copia."""
    entries: list[dict] = []
    seen: set[str] = set()
    for entry in catalog:
        if not isinstance(entry, Mapping) or any(key not in entry for key in _REQUIRED_ENTRY_KEYS):
            raise ValueError("Una entrada del catálogo de recomendaciones está incompleta.")
        if entry["id"] in seen:
            raise ValueError(f"Id de catálogo repetido: '{entry['id']}'.")
        if entry["domain"] not in DOMAINS:
            raise ValueError(f"Dominio de catálogo no válido: '{entry['domain']}'.")
        if entry["complexity"] not in LEVELS or entry["typical_investment"] not in LEVELS:
            raise ValueError(f"Niveles no válidos en la entrada de catálogo '{entry['id']}'.")
        seen.add(entry["id"])
        entries.append(copy.deepcopy(dict(entry)))
    return entries


# ============================================================
# Selección del catálogo
# ============================================================

def _entries_for_classification(entries: list[dict], domain: str, classification: str) -> list[dict]:
    """Entradas del dominio que responden a la clasificación; si no hay, las del dominio de respaldo."""
    for candidate_domain in (domain, FALLBACK_DOMAIN):
        matches = [
            e for e in entries
            if e["domain"] == candidate_domain and classification in e["responds_to_classifications"]
        ]
        if matches:
            return matches
    return []


def _entry_for_measure(entries: list[dict], domain: str, measure: str) -> dict | None:
    """Primera entrada (orden del catálogo) del dominio que responde a la medida; si no, la de respaldo."""
    for candidate_domain in (domain, FALLBACK_DOMAIN):
        for e in entries:
            if e["domain"] == candidate_domain and measure in e["responds_to_measures"]:
                return e
    return None


def _effective_contributions(simulation: dict) -> list[dict]:
    """Contribuciones aplicadas con algún ahorro positivo; pseudo-medida si no hay contribuciones."""
    if not simulation["contributions"]:
        if simulation["savings_kwh"] > 0 or simulation["savings_usd"] > 0 or simulation["savings_co2_kg"] > 0:
            return [{
                "type": SCENARIO_CHANGE,
                "status": "applied",
                "energy_savings_kwh": simulation["savings_kwh"],
                "cost_savings_usd": simulation["savings_usd"],
                "co2_savings_kg": simulation["savings_co2_kg"],
                "investment_usd": simulation["investment_usd"],
            }]
        return []
    return [
        c for c in simulation["contributions"]
        if c["status"] == "applied"
        and (c["energy_savings_kwh"] > 0 or c["cost_savings_usd"] > 0 or c["co2_savings_kg"] > 0)
    ]


# ============================================================
# Construcción de recomendaciones
# ============================================================

def _id_list(ids: list[str]) -> str:
    """Ids para un texto: los primeros MAX_RATIONALE_IDS y el número restante."""
    shown = ", ".join(ids[:MAX_RATIONALE_IDS])
    rest = len(ids) - MAX_RATIONALE_IDS
    return shown if rest <= 0 else f"{shown} (+{rest})"


def _max_evidence(findings: list[dict]) -> str | None:
    """Mayor nivel de evidencia de los Findings; None sin Findings."""
    if not findings:
        return None
    return max((f["evidence_level"] for f in findings), key=EVIDENCE_LEVELS.index)


def _finding_sentences(findings: list[dict], domain: str) -> tuple[list[str], list[str]]:
    """Frases de justificación por clasificación (es, en)."""
    es: list[str] = []
    en: list[str] = []
    for classification in CLASSIFICATIONS:
        group = [f for f in findings if f["classification"] == classification]
        if not group:
            continue
        ids = _id_list([f["id"] for f in group])
        label = CLASSIFICATION_LABELS[classification]
        evidence = EVIDENCE_LABELS[_max_evidence(group)]
        es.append(
            f"Se propone porque el análisis clasificó {ids} como «{label['es']}» con evidencia "
            f"{evidence['es']} en un equipo de {DOMAIN_LABELS[domain]['es']}; esta medida responde a ese "
            "tipo de hallazgo, que es un patrón a revisar y no una falla confirmada."
        )
        en.append(
            f"Proposed because the analysis classified {ids} as \"{label['en']}\" with {evidence['en']} "
            f"evidence on {DOMAIN_LABELS[domain]['en']} equipment; this measure responds to that kind of "
            "finding, which is a pattern to review and not a confirmed fault."
        )
    return es, en


def _new_group(entry: dict) -> dict:
    """Acumulador de evidencia de una entrada del catálogo."""
    return {"entry": entry, "findings": [], "simulations": []}


def _build_recommendation(group: dict) -> dict:
    """Recomendación de una entrada del catálogo con toda su evidencia."""
    entry = group["entry"]
    findings = sorted(group["findings"], key=lambda f: f["id"])
    simulations = sorted(group["simulations"], key=lambda pair: pair[0]["id"])
    finding_ids = [f["id"] for f in findings]
    simulation_ids = [s["id"] for s, _ in simulations]
    evidence_level = _max_evidence(findings)
    rationale_es, rationale_en = _finding_sentences(findings, entry["domain"])

    energy = cost = co2 = investment_usd = payback = None
    energy_impact = economic_impact = environmental_impact = "not_quantified"
    quantified_by = None
    measure_types = sorted({c["type"] for _, cs in simulations for c in cs})
    if simulations:
        def totals(pair: tuple[dict, list[dict]]) -> tuple[float, float]:
            _, cs = pair
            return sum(c["cost_savings_usd"] for c in cs), sum(c["energy_savings_kwh"] for c in cs)

        best_sim, best_cs = min(simulations, key=lambda pair: (-totals(pair)[0], -totals(pair)[1], pair[0]["id"]))
        quantified_by = best_sim["id"]
        energy = sum(c["energy_savings_kwh"] for c in best_cs)
        cost = sum(c["cost_savings_usd"] for c in best_cs)
        co2 = sum(c["co2_savings_kg"] for c in best_cs)
        investment_usd = sum(c["investment_usd"] for c in best_cs)
        energy_impact = impact_level(energy, best_sim["base_energy_kwh"])
        economic_impact = impact_level(cost, best_sim["base_cost_usd"])
        environmental_impact = impact_level(co2, best_sim["base_co2_kg"])
        if best_sim["period_days"] is not None and cost > 0:
            payback = investment_usd / (cost * DAYS_PER_YEAR / best_sim["period_days"])
        measures = sorted({c["type"] for c in best_cs})
        rationale_es.append(
            f"La simulación {quantified_by} proyecta con {', '.join(MEASURE_LABELS[m]['es'] for m in measures)} "
            f"un ahorro de {energy:.2f} kWh, {cost:.2f} USD y {co2:.2f} kg CO₂ en el período simulado "
            "(datos simulados, no medidos)."
        )
        rationale_en.append(
            f"Simulation {quantified_by} projects with {', '.join(MEASURE_LABELS[m]['en'] for m in measures)} "
            f"savings of {energy:.2f} kWh, {cost:.2f} USD and {co2:.2f} kg CO₂ over the simulated period "
            "(simulated data, not measured)."
        )
        others = [sid for sid in simulation_ids if sid != quantified_by]
        if others:
            rationale_es.append(f"También la respaldan las simulaciones {_id_list(others)}.")
            rationale_en.append(f"Also supported by simulations {_id_list(others)}.")

    confirming: list[dict[str, str]] = [dict(item) for item in entry["confirming_information"]]
    for f in findings:
        confirming.extend(f["confirming"])
    unique_confirming: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in confirming:
        if item["es"] not in seen:
            seen.add(item["es"])
            unique_confirming.append(item)

    score = priority_score(
        energy_impact=energy_impact,
        economic_impact=economic_impact,
        environmental_impact=environmental_impact,
        evidence_level=evidence_level,
        has_simulation=bool(simulations),
        complexity=entry["complexity"],
        investment=entry["typical_investment"],
    )
    requires_professional = bool(entry["requires_qualified_professional"])
    hazard = entry.get("hazard")
    return {
        "id": f"rec-{entry['id']}",
        "catalog_id": entry["id"],
        "kind": "corrective" if findings else "improvement",
        "domain": entry["domain"],
        "title": dict(entry["title"]),
        "description": dict(entry["description"]),
        "source_ref": (finding_ids + simulation_ids)[0],
        "source_finding_ids": finding_ids,
        "source_simulation_ids": simulation_ids,
        "source_measure_types": measure_types,
        "rationale": _t(" ".join(rationale_es), " ".join(rationale_en)),
        "confirming_information": unique_confirming[:MAX_CONFIRMING_ITEMS],
        "energy_impact": energy_impact,
        "economic_impact": economic_impact,
        "environmental_impact": environmental_impact,
        "energy_savings_kwh": energy,
        "cost_savings_usd": cost,
        "co2_savings_kg": co2,
        "quantified_by_simulation_id": quantified_by,
        "investment": entry["typical_investment"],
        "investment_usd": investment_usd,
        "simple_payback_years": payback,
        "complexity": entry["complexity"],
        "evidence_level": evidence_level,
        "priority": priority_from_score(score),
        "priority_score": score,
        "requires_qualified_professional": requires_professional,
        "safety_notice": dict(SAFETY_NOTICES.get(hazard, SAFETY_NOTICES["electrical"])) if requires_professional else None,
        "automated_action": False,
        "notice": dict(RECOMMENDATION_NOTICE),
    }


def _data_collection(findings: list[dict]) -> dict:
    """Única recomendación de recopilar más datos para los Findings de información insuficiente."""
    findings = sorted(findings, key=lambda f: f["id"])
    ids = [f["id"] for f in findings]
    domains = {f["domain"] for f in findings}
    domain = domains.pop() if len(domains) == 1 else FALLBACK_DOMAIN
    confirming: list[dict[str, str]] = [_t(*_HOURLY_READINGS)]
    seen = {confirming[0]["es"]}
    for f in findings:
        for text in f["action_texts"]:
            if text["es"] not in seen:
                seen.add(text["es"])
                confirming.append(text)
    score = priority_score(
        energy_impact="not_quantified",
        economic_impact="not_quantified",
        environmental_impact="not_quantified",
        evidence_level="insufficient",
        has_simulation=False,
        complexity="low",
        investment="low",
    )
    return {
        "id": f"rec-{DATA_COLLECTION_ID}",
        "catalog_id": DATA_COLLECTION_ID,
        "kind": "data_collection",
        "domain": domain,
        "title": _t("Recopilar más datos antes de decidir", "Collect more data before deciding"),
        "description": _t(
            "Completar las lecturas y el contexto del equipo para poder evaluar medidas de mejora.",
            "Complete the readings and equipment context so that improvement measures can be assessed.",
        ),
        "source_ref": ids[0],
        "source_finding_ids": ids,
        "source_simulation_ids": [],
        "source_measure_types": [],
        "rationale": _t(
            f"Se propone porque {_id_list(ids)} no tiene información suficiente para concluir; no se "
            "formulan medidas correctivas sin evidencia.",
            f"Proposed because {_id_list(ids)} lacks enough information to conclude; no corrective "
            "measures are proposed without evidence.",
        ),
        "confirming_information": confirming[:MAX_CONFIRMING_ITEMS],
        "energy_impact": "not_quantified",
        "economic_impact": "not_quantified",
        "environmental_impact": "not_quantified",
        "energy_savings_kwh": None,
        "cost_savings_usd": None,
        "co2_savings_kg": None,
        "quantified_by_simulation_id": None,
        "investment": "low",
        "investment_usd": None,
        "simple_payback_years": None,
        "complexity": "low",
        "evidence_level": "insufficient",
        "priority": priority_from_score(score),
        "priority_score": score,
        "requires_qualified_professional": False,
        "safety_notice": None,
        "automated_action": False,
        "notice": dict(RECOMMENDATION_NOTICE),
    }


def sort_key(recommendation: Mapping[str, Any]) -> tuple:
    """Orden determinista: puntuación desc, evidencia desc, id asc."""
    points = evidence_points(
        recommendation["evidence_level"], bool(recommendation["source_simulation_ids"])
    )
    return (-recommendation["priority_score"], -points, recommendation["id"])


# ============================================================
# API pública
# ============================================================

def generate(
    findings: Sequence[Mapping[str, Any]] | None,
    simulations: Sequence[Mapping[str, Any]] | None,
    catalog: Sequence[Mapping[str, Any]] | None = None,
) -> dict:
    """
    Genera las recomendaciones priorizadas.

    Args:
        findings: Findings del EHDE (puede estar vacía).
        simulations: ScenarioResult del Simulator, con 'id' y 'equipment_type' opcionales
            (puede estar vacía).
        catalog: catálogo alternativo; DEFAULT_CATALOG si es None.

    Returns:
        {'recommendations': [...], 'count', 'priority_rule' {es, en}, 'notice' {es, en},
         'assumptions': [str]}

    Raises:
        ValueError: entrada mal formada, ids repetidos o catálogo no válido.
    """
    entries = _check_catalog(DEFAULT_CATALOG if catalog is None else catalog)
    normalized_findings = [_normalize_finding(f, i) for i, f in enumerate(findings or [])]
    normalized_sims = [_normalize_simulation(s, i) for i, s in enumerate(simulations or [])]

    all_ids = [f["id"] for f in normalized_findings] + [s["id"] for s in normalized_sims]
    if len(set(all_ids)) != len(all_ids):
        raise ValueError("Los ids de hallazgos y simulaciones deben ser únicos.")

    groups: dict[str, dict] = {}
    insufficient: list[dict] = []
    for finding in normalized_findings:
        classification = finding["classification"]
        if classification == INSUFFICIENT:
            insufficient.append(finding)
        elif classification in CORRECTIVE_CLASSIFICATIONS:
            for entry in _entries_for_classification(entries, finding["domain"], classification):
                groups.setdefault(entry["id"], _new_group(entry))["findings"].append(finding)

    for simulation in normalized_sims:
        per_entry: dict[str, list[dict]] = {}
        entry_by_id: dict[str, dict] = {}
        for contribution in _effective_contributions(simulation):
            entry = _entry_for_measure(entries, simulation["domain"], contribution["type"])
            if entry is not None:
                per_entry.setdefault(entry["id"], []).append(contribution)
                entry_by_id[entry["id"]] = entry
        for entry_id, contributions in per_entry.items():
            group = groups.setdefault(entry_id, _new_group(entry_by_id[entry_id]))
            group["simulations"].append((simulation, contributions))

    recommendations = [_build_recommendation(group) for group in groups.values()]
    if insufficient:
        recommendations.append(_data_collection(insufficient))
    recommendations.sort(key=sort_key)
    return {
        "recommendations": recommendations,
        "count": len(recommendations),
        "priority_rule": dict(PRIORITY_RULE),
        "notice": dict(NOTICE),
        "assumptions": list(ASSUMPTIONS),
    }
