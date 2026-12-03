"""
Módulo de fusión del EHDE (Fusion_Module, Req 8.1-8.8 y 5.5).

Combina, lectura por lectura, las señales de los módulos anteriores en una
clasificación única, un nivel de evidencia y una traza de factores contribuyentes:

    detect_zscore / detect_iqr / robust_zscores   → familia "statistical"
    detect_isolation_forest                        → familia "machine_learning"
    physics.assess_reading (una por lectura)       → familia "physical"
    context.build_context                          → familia "context"

Rigor (reglas del módulo):
1. Nunca se combinan puntuaciones crudas. normalize_score lleva cada método a
   [0, 1] con una transformación monótona anclada a SU umbral de decisión
   (N = 0.5 exactamente en el umbral; N > 0.5 si y solo si el método supera su
   umbral, salvo escalas degeneradas documentadas). Ver NORMALIZATION_FORMULAS.
   En Isolation Forest el ancla es s = 0.5, el umbral del método original, y no
   la cuota de contaminación de detect_isolation_forest (que no se expone): una
   lectura marcada solo por la cuota puede tener N < 0.5. Ver
   ISOLATION_FOREST_REFERENCE_SCORE.
2. Los pesos por familia (DEFAULT_WEIGHTS) son HIPÓTESIS iniciales, no parámetros
   validados. Se validan (finitos y >= 0) y se renormalizan sobre las familias
   disponibles en cada lectura: una familia sin datos no cuenta como evidencia en
   contra. Peso 0 = familia excluida de la fusión (ni puntuación ni clasificación).
3. assess_data_quality decide qué métodos son aplicables (muestras frente al
   mínimo de cada método, valores inválidos, escalas degeneradas, ambigüedad de
   contexto, banderas de calidad física). Sin evidencia suficiente el resultado
   es explícitamente 'insufficient_information' con evidencia 'insufficient'.
4. 'agreeing_methods' es un RECUENTO de métodos de detección que marcan la
   lectura; nunca una probabilidad de falla. El índice de desacuerdo se define
   en DISAGREEMENT_DEFINITION.
5. Una sola clasificación por lectura, con la precedencia de PRECEDENCE.
6. 'evidence_level' es ordinal (familias independientes concordantes y calidad
   de datos), no una probabilidad.
7. Ninguna salida declara una falla: el texto dice "patrón inusual que requiere
   revisión técnica"; 'confirmed_fault' es siempre False y 'demonstrated_causes'
   siempre [] porque el MVP no recibe evidencia independiente (Req 8.7).
8. Trazabilidad: por lectura, contribución de cada familia (puntuación
   normalizada × peso efectivo), método que la produjo y fundamento.
9. Dos versiones de reglas (FUSION_RULES), elegidas con el argumento 'rules' de
   fuse y assess_data_quality: "original" reproduce la clasificación anterior a la
   revisión de la tarea 12.1 y "corrected" (por defecto) añade las tres reglas de
   FUSION_RULES_DESCRIPTION: (a) un factor de potencia bajo en más de la mitad de
   las lecturas es una condición persistente del equipo, que se informa en
   'series_conditions' y no clasifica cada lectura; (b) la eficiencia de cada
   lectura se compara con la línea base robusta de la eficiencia del equipo; (c) un
   régimen declarado distinto del de referencia explica también la operación fuera
   del horario declarado (cambio de régimen, no posible ineficiencia).

Contrato de 'signals' (lo construye el orquestador, tarea 3.4):
    "readings":         list[float]  serie analizada (W), la MISMA que recibieron los
                                     detectores, en el mismo orden.
    "zscore":           salida de detect_zscore(readings, threshold) o None
    "iqr":              salida de detect_iqr(readings, multiplier) o None
    "robust_zscore":    salida de statistics.robust_zscores(readings, threshold=...) o None
    "isolation_forest": salida de detect_isolation_forest(readings, contamination) o None
    "physics":          list con una salida de physics.assess_reading por lectura
                        (None en la posición de una lectura sin evaluación) o None
    "context":          salida de context.build_context(...) sobre esas mismas
                        lecturas (mismo orden e índices) o None
    "min_samples":      int >= 1 opcional (AnalysisConfig.min_samples): mínimo de
                        lecturas válidas para no declarar información insuficiente.
Los umbrales de cada método se leen de la propia salida del detector
(threshold_applied, cuartiles y vallas, threshold, limits_applied): son los que el
detector usó realmente. Una inconsistencia entre señales (longitudes distintas,
salida de otro método, índices fuera de rango) es un error de programación y
lanza ValueError/TypeError; los problemas de los DATOS nunca lanzan excepción.

ADVERTENCIA: toda clasificación distinta de 'normal' describe un patrón inusual
que requiere revisión técnica, no una falla confirmada.
"""

from __future__ import annotations

import math
import numbers
from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import Any

from app.services.physics import DEFAULT_LIMITS as PHYSICS_DEFAULT_LIMITS
from app.services.physics import LIMIT_MAX, LIMIT_MIN
from app.services.statistics import MIN_SAMPLES_BASELINE, MIN_SAMPLES_ROBUST_Z, ROBUST_Z_THRESHOLD, baseline
from app.services.units import ensure_finite

# ============================================================
# Versiones de las reglas de fusión (tarea 12.1, revisión científica)
# ============================================================

FUSION_RULES: tuple[str, ...] = ("original", "corrected")
DEFAULT_FUSION_RULES = "corrected"

FUSION_RULES_DESCRIPTION: Mapping[str, str] = MappingProxyType({
    "original": (
        "Reglas anteriores a la revisión de la tarea 12.1: un factor de potencia bajo clasifica "
        "cada lectura como posible ineficiencia aunque sea el estado habitual del equipo; la "
        "eficiencia (P_útil / P_entrada) se calcula pero no interviene en la clasificación; la "
        "operación fuera del horario declarado es posible ineficiencia aunque la lectura declare "
        "un régimen distinto del de referencia."
    ),
    "corrected": (
        "Reglas revisadas: (a) si más de la mitad de las lecturas con factor de potencia "
        "calculable (al menos MIN_SAMPLES_BASELINE) lo tienen por debajo del umbral, es una "
        "condición persistente del equipo: se informa en 'series_conditions' y no clasifica "
        "cada lectura; (b) una eficiencia por debajo de la línea base robusta de la eficiencia "
        "del equipo (mediana − k × MAD / 0.6745, k = umbral del Z robusto) es un indicador de "
        "posible ineficiencia; (c) la operación fuera del horario declarado en una lectura con "
        "un régimen declarado distinto del de referencia es un cambio de régimen de operación, "
        "no una posible ineficiencia."
    ),
})

# Condición persistente: el indicador de la lectura es el estado habitual del equipo
# (su línea base), no una desviación de él. "Más de la mitad" equivale a que la mediana
# del factor de potencia quede por debajo del umbral. Convención, no parámetro calibrado.
PERSISTENT_CONDITION_MIN_READINGS = MIN_SAMPLES_BASELINE
PERSISTENT_CONDITION_MIN_SHARE = 0.5  # se exige una proporción estrictamente mayor
PERSISTENT_CONDITION_RULE = (
    "Factor de potencia bajo persistente: más de la mitad de las lecturas con factor de potencia "
    f"calculable (mínimo {PERSISTENT_CONDITION_MIN_READINGS}) están por debajo del umbral. Es una "
    "condición del equipo, no una anomalía de cada lectura: se informa a nivel de equipo. "
    "Convención, no parámetro calibrado."
)
EFFICIENCY_BASELINE_RULE = (
    "Eficiencia η = P_útil / P_entrada de cada lectura frente a la línea base robusta de la "
    "eficiencia del equipo en la serie analizada (statistics.baseline: mediana ± k × MAD / 0.6745, "
    "k = umbral del Z robusto). Solo cuenta la desviación por debajo. Requiere al menos "
    f"{MIN_SAMPLES_BASELINE} lecturas con eficiencia calculable y MAD > 0. Si la degradación cubre "
    "una parte grande de la serie, la MAD crece y la mediana se desplaza: el criterio pierde "
    "sensibilidad, y el inicio de una degradación gradual no se marca."
)

# ============================================================
# Familias y pesos (hipótesis, no parámetros validados)
# ============================================================

FAMILIES: tuple[str, ...] = ("statistical", "machine_learning", "physical", "context")
# Familias capaces de DETECTAR una desviación. El contexto solo la sitúa: sin al
# menos una de estas familias no hay evidencia para concluir.
DETECTION_FAMILIES: tuple[str, ...] = ("statistical", "machine_learning", "physical")

DEFAULT_WEIGHTS: Mapping[str, float] = MappingProxyType({
    "statistical": 0.30,
    "machine_learning": 0.20,
    "physical": 0.35,
    "context": 0.15,
})

WEIGHT_RATIONALE: Mapping[str, str] = MappingProxyType({
    "statistical": (
        "Hipótesis inicial 0.30: tres estimadores con umbrales de referencia conocidos "
        "(Z-score, IQR, Z robusto) que solo comparan la lectura con la propia serie."
    ),
    "machine_learning": (
        "Hipótesis inicial 0.20: en una serie univariada Isolation Forest repite buena parte "
        "de la información estadística y marca una cuota fija de lecturas (contaminación)."
    ),
    "physical": (
        "Hipótesis inicial 0.35: criterios anclados a datos de placa y límites físicos del "
        "equipo, no a la distribución de la serie."
    ),
    "context": (
        "Hipótesis inicial 0.15: indicadores binarios de condiciones declaradas (no medidas)."
    ),
})

WEIGHTS_NOTE = (
    "Los pesos son hipótesis iniciales, no parámetros validados: deben calibrarse con "
    "semillas de calibración separadas de las de evaluación (experimento comparativo). "
    "Solo importan sus proporciones; se renormalizan sobre las familias disponibles."
)

# ============================================================
# Métodos y normalización
# ============================================================

# Métodos de detección que votan en la comparación de algoritmos (agreeing_methods).
# "physics" es el criterio de sobrecarga del Physics_Module (physical_deviation).
DETECTION_METHODS: tuple[str, ...] = ("zscore", "iqr", "robust_zscore", "isolation_forest", "physics")
STATISTICAL_METHODS: tuple[str, ...] = ("zscore", "iqr", "robust_zscore")
# "physics_efficiency" solo existe con las reglas "corrected" (eficiencia frente a su línea
# base); se normaliza con la transformación de robust_zscore, por eso no figura en
# NORMALIZATION_METHODS.
PHYSICS_CRITERIA: tuple[str, ...] = (
    "physics_over_nominal", "physics_power_factor", "physics_load_level", "physics_efficiency",
)
CONTEXT_CRITERIA: tuple[str, ...] = ("context_regime", "context_schedule")

NORMALIZATION_METHODS: tuple[str, ...] = (
    "zscore",
    "iqr",
    "robust_zscore",
    "isolation_forest",
    "physics_over_nominal",
    "physics_power_factor",
    "physics_load_level",
    "context",
)

METHOD_FAMILY: Mapping[str, str] = MappingProxyType({
    "zscore": "statistical",
    "iqr": "statistical",
    "robust_zscore": "statistical",
    "isolation_forest": "machine_learning",
    "physics": "physical",
    "physics_over_nominal": "physical",
    "physics_power_factor": "physical",
    "physics_load_level": "physical",
    "physics_efficiency": "physical",
    "context": "context",
    "context_regime": "context",
    "context_schedule": "context",
})

# Umbral de referencia de Isolation Forest en la puntuación de anomalía del artículo
# original, s(x, n) = 2^(-E[h(x)] / c(n)) ∈ (0, 1] (Liu, Ting y Zhou, 2008): s = 0.5
# es su umbral de decisión, el mismo que usa scikit-learn con contamination="auto"
# (offset_ = -0.5). detect_isolation_forest usa contamination=0.05, que marca una
# cuota fija de lecturas y no expone su umbral; por eso el ancla es s = 0.5.
ISOLATION_FOREST_REFERENCE_SCORE = 0.5

DEFAULT_PARAMS: Mapping[str, Mapping[str, float]] = MappingProxyType({
    "zscore": MappingProxyType({"threshold": 3.0}),            # default de detect_zscore
    "iqr": MappingProxyType({"multiplier": 1.5}),              # default de detect_iqr (Tukey)
    "robust_zscore": MappingProxyType({"threshold": ROBUST_Z_THRESHOLD}),
    "isolation_forest": MappingProxyType({"threshold": ISOLATION_FOREST_REFERENCE_SCORE}),
    "physics_over_nominal": MappingProxyType(
        {"over_nominal_limit": PHYSICS_DEFAULT_LIMITS["over_nominal_limit"]}
    ),
    "physics_power_factor": MappingProxyType(
        {"low_power_factor_threshold": PHYSICS_DEFAULT_LIMITS["low_power_factor_threshold"]}
    ),
    "physics_load_level": MappingProxyType(
        {"load_level_tolerance": PHYSICS_DEFAULT_LIMITS["load_level_tolerance"]}
    ),
    "context": MappingProxyType({}),
})

NORMALIZATION_FORMULAS: Mapping[str, str] = MappingProxyType({
    "zscore": "raw = |z| = |x − μ| / σ; N = 1 − T / (raw + T), T = umbral |z| (3.0)",
    "iqr": (
        "raw = d = distancia al cuartil más cercano en IQR ((x − Q3)/IQR sobre Q3, "
        "(Q1 − x)/IQR bajo Q1, 0 entre ambos); N = 1 − m / (d + m), m = multiplicador (1.5)"
    ),
    "robust_zscore": "raw = |Z robusto| = |0.6745 (x − mediana) / MAD|; N = 1 − T / (raw + T), T = 3.5",
    "isolation_forest": (
        "raw = s = −score (score = score_samples de scikit-learn, negativo); "
        "N = 0.5 s / s* si s <= s*, 0.5 + 0.5 (s − s*) / (1 − s*) si s > s*, s* = 0.5 (N = s)"
    ),
    "physics_over_nominal": (
        "raw = L = P_medida / P_nominal; e = max(L − 1, 0); N = e / (e + t), t = tolerancia de "
        "sobrecarga (0.10); con t = 0, N = 1 si e > 0 y 0 si e = 0"
    ),
    "physics_power_factor": (
        "raw = 1 − FP; a = 1 − umbral de FP bajo (0.90); N = 0.5 raw / a si raw <= a, "
        "0.5 + 0.5 (raw − a) / (1 − a) si raw > a"
    ),
    "physics_load_level": (
        "raw = L − nivel de carga declarado; e = max(raw, 0); N = e / (e + τ), τ = tolerancia "
        "(0.15); con τ = 0, N = 1 si e > 0 y 0 si e = 0"
    ),
    "context": "raw ∈ [0, 1] (indicador de regla declarada: 0 = no se cumple, 1 = se cumple); N = raw",
    "physics_efficiency": (
        "Solo con las reglas 'corrected': raw = max(mediana − η, 0) / dispersión robusta de la "
        "eficiencia del equipo; N = 1 − k / (raw + k), k = umbral del Z robusto (3.5), la misma "
        "transformación que robust_zscore"
    ),
})

# Mínimo de lecturas de cada método: el que aplica cada detector (anomaly.py y
# statistics.py). Z-score exige además poder superar su umbral: ver _parse_zscore.
MIN_SAMPLES: Mapping[str, int] = MappingProxyType({
    "zscore": 4,
    "iqr": 4,
    "robust_zscore": MIN_SAMPLES_ROBUST_Z,
    "isolation_forest": 10,
})

# Nombre del campo 'method' que devuelve cada detector (guarda contra salidas cruzadas)
_DETECTOR_METHOD_NAMES: Mapping[str, str] = MappingProxyType({
    "zscore": "zscore",
    "iqr": "iqr",
    "robust_zscore": "robust_zscore",
    "isolation_forest": "isolation_forest",
})

# ============================================================
# Clasificación, evidencia y calidad
# ============================================================

NO_FINDING = "normal"
FINDING_CLASSIFICATIONS: tuple[str, ...] = (
    "statistical_anomaly",
    "physical_deviation",
    "operating_regime_change",
    "possible_inefficiency",
    "insufficient_information",
)
CLASSIFICATIONS: tuple[str, ...] = FINDING_CLASSIFICATIONS + (NO_FINDING,)

# Ordinal, de menor a mayor. 'insufficient' solo acompaña a insufficient_information.
EVIDENCE_LEVELS: tuple[str, ...] = ("insufficient", "low", "medium", "high")
# De peor a mejor
QUALITY_LEVELS: tuple[str, ...] = ("insufficient", "limited", "sufficient")

# Reglas de clasificación en orden de precedencia: gana la primera que se cumple.
PRECEDENCE: tuple[tuple[str, str], ...] = (
    (
        "insufficient_information",
        "Calidad de datos insuficiente o ninguna familia de detección disponible para la "
        "lectura: no se emite ninguna conclusión.",
    ),
    (
        "physical_deviation",
        "La potencia medida supera la nominal más la tolerancia configurada (criterio físico "
        "del Physics_Module). Tiene precedencia sobre el contexto: un régimen declarado no "
        "vuelve aceptable superar el límite físico.",
    ),
    (
        "operating_regime_change",
        "Una desviación medida (familia estadística o de aprendizaje automático) coincide con "
        "un cambio declarado de régimen: se clasifica como cambio de régimen y no como "
        "anomalía estadística (Req 7.3). Con las reglas 'corrected', también la operación "
        "fuera del horario declarado en una lectura con un régimen declarado distinto del de "
        "referencia. Es una clasificación informativa: el contexto declarado la explica.",
    ),
    (
        "statistical_anomaly",
        "Desviación medida respecto a la propia serie (familia estadística o de aprendizaje "
        "automático) sin desviación física ni cambio de régimen declarado que la explique.",
    ),
    (
        "possible_inefficiency",
        "Sin desviación de consumo en la serie, pero con un indicador de posible "
        "ineficiencia: factor de potencia bajo, carga medida superior a la declarada u "
        "operación fuera del horario declarado con el equipo en marcha. Con las reglas "
        "'corrected': el factor de potencia bajo cuenta solo si no es una condición persistente "
        "del equipo (que se informa a nivel de equipo), la operación fuera de horario solo si "
        "ningún régimen declarado la explica, y se añade la eficiencia por debajo de su línea base.",
    ),
    (
        NO_FINDING,
        "Sin hallazgo: ninguna familia disponible supera su umbral. No certifica el "
        "funcionamiento correcto del equipo.",
    ),
)
PRECEDENCE_ORDER: tuple[str, ...] = tuple(rule for rule, _ in PRECEDENCE)
_RULE_TEXT: Mapping[str, str] = MappingProxyType(dict(PRECEDENCE))

DISAGREEMENT_DEFINITION = (
    "Índice de desacuerdo por lectura: D = min(k, m − k) / ⌊m / 2⌋, con m = métodos de "
    "detección evaluados en la lectura y k = métodos que la marcan. D = 0 si todos coinciden "
    "(k = 0 o k = m) y D = 1 en el reparto más equilibrado posible; None si m < 2."
)

EVIDENCE_RULE = (
    "Nivel de evidencia ordinal (no es una probabilidad): 1 familia independiente concordante "
    "con la clasificación → low, 2 → medium, 3 o más → high; se rebaja un escalón (mínimo "
    "low) por valores inválidos en la serie, por contexto ausente o ambiguo (salvo en "
    "operating_regime_change, que exige contexto declarado) y por indicadores de calidad "
    "física en la lectura cuando la familia física es concordante."
)

REVIEW_NOTICE = "Patrón inusual que requiere revisión técnica; no es una falla confirmada."
INSUFFICIENT_NOTICE = "Información insuficiente: no se emite ninguna conclusión."
NO_FINDING_NOTICE = (
    "Sin hallazgo con la evidencia disponible; no certifica el funcionamiento correcto del equipo."
)

# Códigos de calidad de datos de la fusión
DATA_QUALITY_CODES: Mapping[str, str] = MappingProxyType({
    "EMPTY_SERIES": "EMPTY_SERIES",
    "INVALID_VALUES": "INVALID_VALUES",
    "BELOW_MIN_SAMPLES": "BELOW_MIN_SAMPLES",
    "METHOD_NOT_PROVIDED": "METHOD_NOT_PROVIDED",
    "METHOD_NOT_APPLICABLE": "METHOD_NOT_APPLICABLE",
    "PHYSICS_NOT_PROVIDED": "PHYSICS_NOT_PROVIDED",
    "PHYSICS_NOT_COMPUTABLE": "PHYSICS_NOT_COMPUTABLE",
    "PHYSICS_DATA_QUALITY": "PHYSICS_DATA_QUALITY",
    "CONTEXT_NOT_PROVIDED": "CONTEXT_NOT_PROVIDED",
    "CONTEXT_AMBIGUOUS": "CONTEXT_AMBIGUOUS",
    "CONTEXT_INVALID_TIMESTAMPS": "CONTEXT_INVALID_TIMESTAMPS",
    "NO_DETECTION_FAMILY": "NO_DETECTION_FAMILY",
    "CALLER_QUALITY_OVERRIDE": "CALLER_QUALITY_OVERRIDE",
})

# Motivos por los que un método no es aplicable
REASON_CODES: Mapping[str, str] = MappingProxyType({
    "NOT_PROVIDED": "NOT_PROVIDED",
    "EMPTY_SERIES": "EMPTY_SERIES",
    "INVALID_VALUES": "INVALID_VALUES",
    "INSUFFICIENT_DATA": "INSUFFICIENT_DATA",
    "NO_VARIATION": "NO_VARIATION",
    "ZSCORE_CANNOT_FLAG": "ZSCORE_CANNOT_FLAG",
    "IQR_ZERO_SPREAD": "IQR_ZERO_SPREAD",
    "NUMERIC_OVERFLOW": "NUMERIC_OVERFLOW",
})

# Indicadores de calidad que rebajan la evidencia (fiabilidad, no disponibilidad)
_RELIABILITY_CODES = ("INVALID_VALUES", "CONTEXT_AMBIGUOUS")


# ============================================================
# Normalización (API pública)
# ============================================================

def _resolve_params(method: str, params: Mapping[str, Any] | None) -> dict[str, float]:
    """Combina params con DEFAULT_PARAMS[method] y valida su dominio; lanza ValueError."""
    defaults = DEFAULT_PARAMS[method]
    resolved = dict(defaults)
    if params is not None:
        if not isinstance(params, Mapping):
            raise ValueError(f"Los parámetros de {method} deben ser un diccionario")
        for key, raw in params.items():
            if key not in defaults:
                allowed = ", ".join(defaults) or "ninguno"
                raise ValueError(f"Parámetro desconocido {key!r} para {method}. Admitidos: {allowed}")
            if raw is None:
                continue
            resolved[key] = ensure_finite(raw, f"El parámetro {key} de {method}")
    for key, value in resolved.items():
        if method in ("zscore", "robust_zscore", "iqr"):
            if value <= 0.0:
                raise ValueError(f"El parámetro {key} de {method} debe ser mayor que 0")
        elif method == "isolation_forest":
            if not 0.0 < value < 1.0:
                raise ValueError("El umbral s* de isolation_forest debe estar en (0, 1)")
        elif not LIMIT_MIN <= value <= LIMIT_MAX:
            raise ValueError(
                f"El parámetro {key} de {method} debe estar entre {LIMIT_MIN:g} y {LIMIT_MAX:g}"
            )
    return resolved


def _saturating(excess: float, scale: float) -> float:
    """
    N = 1 − scale / (excess + scale) = excess / (excess + scale), con excess >= 0.

    Vale 0 en excess = 0, 0.5 en excess = scale (el umbral) y tiende a 1. La forma
    1 − scale / (excess + scale) es monótona también en coma flotante (cada operación
    redondeada es monótona). Con scale = 0 (escala degenerada) devuelve 1 si excess > 0
    y 0 si excess = 0, que es el límite de la fórmula cuando scale → 0⁺.
    """
    if scale == 0.0:
        return 1.0 if excess > 0.0 else 0.0
    return 1.0 - scale / (excess + scale)


def _piecewise_linear(raw: float, anchor: float) -> float:
    """
    Puntuación acotada raw ∈ [0, 1] con ancla anchor ∈ [0, 1]:
        N = 0.5 × raw / anchor                       si raw <= anchor
        N = 0.5 + 0.5 × (raw − anchor) / (1 − anchor)  si raw > anchor
    Continua, monótona, N(0) = 0, N(anchor) = 0.5 y N(1) = 1 (anchor = 0 → N(0) = 0).
    """
    if raw <= anchor:
        return 0.0 if anchor == 0.0 else 0.5 * (raw / anchor)
    return 0.5 + 0.5 * ((raw - anchor) / (1.0 - anchor))


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def normalize_score(method: str, raw: float, params: Mapping[str, Any] | None = None) -> float:
    """
    Lleva la puntuación cruda de un método a la escala común [0, 1] (Req 8.1).

    Cada transformación es monótona no decreciente en 'raw', vale 0.5 exactamente en
    el umbral de decisión del propio método y supera 0.5 solo por encima de él (ver
    NORMALIZATION_FORMULAS). 'raw' debe estar orientada "mayor = más inusual":
        zscore            |z| (campo 'score' de detect_zscore), >= 0; params threshold
        iqr               d, IQR por encima de Q3 o por debajo de Q1 (0 entre ambos), >= 0;
                          params multiplier. Ojo: el 'score' de detect_iqr es d − multiplier
        robust_zscore     |Z robusto| (campo 'score' de robust_zscores), >= 0; params threshold
        isolation_forest  s = −score, en [0, 1]. El 'score' de detect_isolation_forest es
                          score_samples de scikit-learn (negativo; más negativo = más
                          anómalo): pasar ese valor sin cambiar el signo lanza ValueError
        physics_over_nominal  L = P_medida / P_nominal, >= 0; params over_nominal_limit
        physics_power_factor  1 − FP, en [0, 1]; params low_power_factor_threshold
        physics_load_level    L − nivel de carga declarado (con signo); params load_level_tolerance
        context           indicador en [0, 1] (0 = la regla no se cumple, 1 = se cumple)

    Args:
        method: Uno de NORMALIZATION_METHODS.
        raw: Puntuación cruda finita, en el dominio indicado.
        params: Umbrales a sustituir sobre DEFAULT_PARAMS[method]; None usa los valores
            por defecto, que son los de cada detector.

    Returns:
        Puntuación normalizada en [0, 1] (adimensional; no es una probabilidad).

    Raises:
        ValueError: Método desconocido, raw no finito o fuera de su dominio, o
            parámetros desconocidos o fuera de rango
    """
    if not isinstance(method, str) or method not in DEFAULT_PARAMS:
        raise ValueError(f"Método de normalización desconocido. Use uno de: {', '.join(NORMALIZATION_METHODS)}")
    resolved = _resolve_params(method, params)
    value = ensure_finite(raw, f"La puntuación cruda de {method}")

    if method in ("zscore", "robust_zscore"):
        _require(value >= 0.0, f"La puntuación de {method} es un valor absoluto (>= 0)")
        return _saturating(value, resolved["threshold"])
    if method == "iqr":
        _require(value >= 0.0, "La distancia IQR al cuartil más cercano debe ser >= 0")
        return _saturating(value, resolved["multiplier"])
    if method == "isolation_forest":
        _require(
            0.0 <= value <= 1.0,
            "isolation_forest espera s = −score en [0, 1]; el campo 'score' de "
            "detect_isolation_forest es negativo (score_samples): cambie su signo",
        )
        return _piecewise_linear(value, resolved["threshold"])
    if method == "physics_over_nominal":
        _require(value >= 0.0, "La relación de carga debe ser >= 0")
        return _saturating(max(value - 1.0, 0.0), resolved["over_nominal_limit"])
    if method == "physics_power_factor":
        _require(0.0 <= value <= 1.0, "physics_power_factor espera 1 − FP en [0, 1]")
        return _piecewise_linear(value, 1.0 - resolved["low_power_factor_threshold"])
    if method == "physics_load_level":
        return _saturating(max(value, 0.0), resolved["load_level_tolerance"])
    _require(0.0 <= value <= 1.0, "El indicador de contexto debe estar en [0, 1]")
    return value


def resolve_weights(weights: Mapping[str, Any] | None = None) -> dict[str, float]:
    """
    Combina los pesos indicados con DEFAULT_WEIGHTS y los valida (Req 8.2).

    Args:
        weights: Pesos por familia (subconjunto de FAMILIES). None, o una clave con
            None, conserva el valor por defecto.

    Returns:
        dict nuevo con los cuatro pesos (float >= 0), sin renormalizar.

    Raises:
        ValueError: Clave desconocida, valor no finito, no numérico o negativo, o
            todos los pesos en 0
    """
    resolved = dict(DEFAULT_WEIGHTS)
    if weights is not None:
        if not isinstance(weights, Mapping):
            raise ValueError("Los pesos de fusión deben ser un diccionario")
        for key, raw in weights.items():
            if key not in DEFAULT_WEIGHTS:
                raise ValueError(f"Familia de peso desconocida: {key!r}. Use una de: {', '.join(FAMILIES)}")
            if raw is None:
                continue
            value = ensure_finite(raw, f"El peso {key}")
            if value < 0.0:
                raise ValueError(f"El peso {key} no puede ser negativo")
            resolved[key] = value
    if not any(value > 0.0 for value in resolved.values()):
        raise ValueError("Al menos un peso de fusión debe ser mayor que 0")
    return resolved


# ============================================================
# Lectura de señales (interna)
# ============================================================

def _is_index(value: Any) -> bool:
    return isinstance(value, numbers.Integral) and not isinstance(value, bool)


def _check_index(value: Any, n: int, source: str) -> int:
    if not _is_index(value) or not 0 <= value < n:
        raise ValueError(f"Índice de lectura inválido en {source}: {value!r} (serie de {n} lecturas)")
    return int(value)


def _finite_or_none(value: Any) -> float | None:
    try:
        return ensure_finite(value, "valor")
    except ValueError:
        return None


def _method_status(method: str, output: Any, n: int, invalid: int) -> dict:
    """Estado común de un detector: si se proporcionó, si es aplicable y por qué no."""
    status = {
        "method": method,
        "family": METHOD_FAMILY[method],
        "provided": output is not None,
        "applicable": False,
        "min_samples": MIN_SAMPLES[method],
        "warning_code": None,
        "reason_code": None,
        "reason": None,
        "params": None,
    }
    if output is None:
        status["reason_code"] = REASON_CODES["NOT_PROVIDED"]
        status["reason"] = f"No se proporcionó la salida de {method}."
        return status
    if not isinstance(output, Mapping):
        raise TypeError(f"La salida de {method} debe ser un diccionario")
    if output.get("method") != _DETECTOR_METHOD_NAMES[method]:
        raise ValueError(
            f"La señal '{method}' contiene la salida de otro método ({output.get('method')!r})"
        )
    reported_n = output.get("n") if method == "robust_zscore" else (output.get("statistics") or {}).get("n")
    if reported_n is not None and reported_n != n:
        raise ValueError(
            f"La salida de {method} corresponde a {reported_n} lecturas y 'readings' tiene {n}"
        )
    if method == "robust_zscore" and _is_index(output.get("min_samples")):
        status["min_samples"] = int(output["min_samples"])
    status["warning_code"] = output.get("warning_code")

    if n == 0:
        status["reason_code"] = REASON_CODES["EMPTY_SERIES"]
        status["reason"] = "Serie vacía."
    elif invalid:
        status["reason_code"] = REASON_CODES["INVALID_VALUES"]
        status["reason"] = (
            f"La serie contiene {invalid} valor(es) no finito(s): el detector no calcula "
            "sobre datos corruptos."
        )
    elif n < status["min_samples"]:
        status["reason_code"] = REASON_CODES["INSUFFICIENT_DATA"]
        status["reason"] = f"{method} requiere al menos {status['min_samples']} lecturas y hay {n}."
    elif status["warning_code"] is not None:
        code = status["warning_code"]
        status["reason_code"] = REASON_CODES.get(code, code)
        status["reason"] = output.get("warning") or f"El detector devolvió {code}."
    else:
        status["applicable"] = True
    return status


def _not_applicable(status: dict, code: str, reason: str) -> dict:
    status["applicable"] = False
    status["reason_code"] = code
    status["reason"] = reason
    return status


def _detector_flags(output: Mapping, n: int, method: str) -> tuple[list[bool], dict[int, float]]:
    """Banderas por lectura y 'score' reportado de cada lectura marcada por el detector."""
    flags = [False] * n
    scores: dict[int, float] = {}
    for anomaly in output.get("anomalies") or []:
        if not isinstance(anomaly, Mapping):
            raise ValueError(f"Anomalía mal formada en {method}")
        index = _check_index(anomaly.get("index"), n, method)
        flags[index] = True
        score = _finite_or_none(anomaly.get("score"))
        if score is not None:
            scores[index] = score
    return flags, scores


def _with_scores(status: dict, raw: list, normalized: list, flags: list, available: list) -> dict:
    status.update(raw=raw, normalized=normalized, detector_flags=flags, magnitude_available=available)
    return status


def _parse_zscore(output: Any, values: list, n: int, invalid: int) -> dict:
    status = _method_status("zscore", output, n, invalid)
    flags = _detector_flags(output, n, "zscore")[0] if status["provided"] else None
    status["detector_flags"] = flags
    if not status["applicable"]:
        return status
    stats = output.get("statistics") or {}
    mean, std = _finite_or_none(stats.get("mean")), _finite_or_none(stats.get("std"))
    threshold = _finite_or_none(stats.get("threshold_applied"))
    if mean is None or std is None or threshold is None or std <= 0.0:
        return _not_applicable(status, REASON_CODES["NO_VARIATION"], "Z-score sin media, desviación o umbral válidos.")
    params = _resolve_params("zscore", {"threshold": threshold})
    status["params"] = params
    # Con desviación poblacional (ddof = 0), |z| <= √(n − 1) para cualquier serie: si
    # esa cota no supera el umbral, el método no puede marcar ninguna lectura y su
    # puntuación no discrimina (con T = 3, Z-score necesita al menos 11 lecturas).
    bound = math.sqrt(n - 1)
    if bound <= params["threshold"]:
        return _not_applicable(
            status,
            REASON_CODES["ZSCORE_CANNOT_FLAG"],
            f"Con {n} lecturas |z| <= √(n − 1) = {bound:.3f}, que no supera el umbral "
            f"{params['threshold']:g}: Z-score no puede marcar ninguna lectura.",
        )
    raw = [abs(value - mean) / std for value in values]
    if not all(math.isfinite(score) for score in raw):
        return _not_applicable(status, REASON_CODES["NUMERIC_OVERFLOW"], "Desbordamiento al recalcular |z|.")
    normalized = [normalize_score("zscore", score, params) for score in raw]
    return _with_scores(status, raw, normalized, flags, [True] * n)


def _parse_iqr(output: Any, values: list, n: int, invalid: int) -> dict:
    status = _method_status("iqr", output, n, invalid)
    flags = _detector_flags(output, n, "iqr")[0] if status["provided"] else None
    status["detector_flags"] = flags
    if not status["applicable"]:
        return status
    stats = output.get("statistics") or {}
    q1, q3 = _finite_or_none(stats.get("q1")), _finite_or_none(stats.get("q3"))
    spread, lower = _finite_or_none(stats.get("iqr")), _finite_or_none(stats.get("lower_bound"))
    if q1 is None or q3 is None or spread is None or lower is None or spread <= 0.0:
        return _not_applicable(
            status,
            REASON_CODES["IQR_ZERO_SPREAD"],
            "IQR = 0: las vallas de Tukey colapsan en un punto y toda lectura distinta del "
            "valor central queda marcada sin importar su distancia; la marca no es interpretable.",
        )
    multiplier = (q1 - lower) / spread
    if not math.isfinite(multiplier) or multiplier <= 0.0:
        return _not_applicable(status, REASON_CODES["IQR_ZERO_SPREAD"], "Vallas IQR degeneradas (multiplicador <= 0).")
    params = _resolve_params("iqr", {"multiplier": multiplier})
    status["params"] = params
    raw = []
    for value in values:
        if value > q3:
            raw.append((value - q3) / spread)
        elif value < q1:
            raw.append((q1 - value) / spread)
        else:
            raw.append(0.0)
    if not all(math.isfinite(score) for score in raw):
        return _not_applicable(status, REASON_CODES["NUMERIC_OVERFLOW"], "Desbordamiento al recalcular la distancia IQR.")
    normalized = [normalize_score("iqr", score, params) for score in raw]
    return _with_scores(status, raw, normalized, flags, [True] * n)


def _parse_robust(output: Any, n: int, invalid: int) -> dict:
    status = _method_status("robust_zscore", output, n, invalid)
    flags = _detector_flags(output, n, "robust_zscore")[0] if status["provided"] else None
    status["detector_flags"] = flags
    if not status["applicable"]:
        return status
    scores = output.get("scores") or []
    threshold = _finite_or_none(output.get("threshold"))
    if len(scores) != n or threshold is None:
        return _not_applicable(status, REASON_CODES["NO_VARIATION"], "Z robusto sin puntuaciones por lectura.")
    params = _resolve_params("robust_zscore", {"threshold": threshold})
    status["params"] = params
    raw = [_finite_or_none(score) for score in scores]
    if any(score is None for score in raw):
        return _not_applicable(status, REASON_CODES["NUMERIC_OVERFLOW"], "Z robusto con puntuaciones no finitas.")
    raw = [abs(score) for score in raw]
    normalized = [normalize_score("robust_zscore", score, params) for score in raw]
    return _with_scores(status, raw, normalized, flags, [True] * n)


def _parse_isolation_forest(output: Any, n: int, invalid: int) -> dict:
    status = _method_status("isolation_forest", output, n, invalid)
    if not status["provided"]:
        status["detector_flags"] = None
        return status
    flags, scores = _detector_flags(output, n, "isolation_forest")
    status["detector_flags"] = flags
    if not status["applicable"]:
        return status
    params = _resolve_params("isolation_forest", None)
    status["params"] = params
    raw: list[float | None] = [None] * n
    normalized = [0.0] * n
    available = [False] * n
    for index, score in scores.items():
        anomaly_score = -score  # s = −score_samples: puntuación del artículo original
        if not 0.0 <= anomaly_score <= 1.0:
            raise ValueError(
                f"Puntuación de Isolation Forest fuera de [−1, 0] en la lectura {index}: {score!r}"
            )
        raw[index] = anomaly_score
        normalized[index] = normalize_score("isolation_forest", anomaly_score, params)
        available[index] = True
    # Las lecturas no marcadas no traen puntuación en la salida del detector: se usa
    # 0 (cota conservadora, nunca a favor de un hallazgo) y se indica en la traza.
    return _with_scores(status, raw, normalized, flags, available)


def _magnitude_value(magnitudes: Mapping, name: str) -> float | None:
    entry = magnitudes.get(name)
    if not isinstance(entry, Mapping):
        return None
    return _finite_or_none(entry.get("value"))


def _parse_physics_reading(entry: Any, index: int) -> dict | None:
    """Criterios físicos de una lectura a partir de assess_reading, o None si no hay evaluación."""
    if entry is None:
        return None
    if not isinstance(entry, Mapping):
        raise TypeError(f"La evaluación física de la lectura {index} debe ser un diccionario")
    magnitudes = entry.get("magnitudes") or {}
    limits = {**PHYSICS_DEFAULT_LIMITS, **(entry.get("limits_applied") or {})}
    observations = [obs for obs in entry.get("observations") or [] if isinstance(obs, Mapping)]
    codes = {obs.get("code") for obs in observations}
    criteria: dict[str, dict] = {}

    load_ratio = _magnitude_value(magnitudes, "load_ratio")
    if load_ratio is not None and load_ratio >= 0.0:
        limit = limits["over_nominal_limit"]
        params = _resolve_params("physics_over_nominal", {"over_nominal_limit": limit})
        criteria["physics_over_nominal"] = {
            "raw": load_ratio,
            "threshold": 1.0 + params["over_nominal_limit"],
            "normalized": normalize_score("physics_over_nominal", load_ratio, params),
            "flag": bool(entry.get("physical_deviation")),
            "basis": (
                f"Relación de carga {load_ratio:.3f} frente al límite 1 + {limit:g} "
                "(tolerancia de sobrecarga, hipótesis)."
            ),
        }

    power_factor = _magnitude_value(magnitudes, "power_factor")
    if power_factor is not None and 0.0 <= power_factor <= 1.0:
        threshold = limits["low_power_factor_threshold"]
        params = _resolve_params("physics_power_factor", {"low_power_factor_threshold": threshold})
        criteria["physics_power_factor"] = {
            "raw": 1.0 - power_factor,
            "threshold": 1.0 - threshold,
            "normalized": normalize_score("physics_power_factor", 1.0 - power_factor, params),
            "flag": "LOW_POWER_FACTOR" in codes,
            "basis": f"Factor de potencia {power_factor:.3f} frente al umbral {threshold:g} (hipótesis).",
            # Para la condición persistente de la serie (_series_conditions)
            "power_factor": power_factor,
            "power_factor_threshold": threshold,
        }

    operating = entry.get("operating_context") or {}
    deviation = _finite_or_none(operating.get("load_level_deviation"))
    if deviation is not None:
        tolerance = limits["load_level_tolerance"]
        params = _resolve_params("physics_load_level", {"load_level_tolerance": tolerance})
        criteria["physics_load_level"] = {
            "raw": deviation,
            "threshold": tolerance,
            "normalized": normalize_score("physics_load_level", deviation, params),
            # Solo una carga medida SUPERIOR a la declarada sugiere ineficiencia
            "flag": deviation > tolerance and "LOAD_LEVEL_MISMATCH" in codes,
            "basis": (
                f"Carga medida menos declarada = {deviation:+.3f} (fracción de la nominal) "
                f"frente a la tolerancia {tolerance:g} (hipótesis)."
            ),
        }

    efficiency = _magnitude_value(magnitudes, "efficiency")
    status = (entry.get("load_assessment") or {}).get("status")
    return {
        "criteria": criteria,
        # Eficiencia calculada por el Physics_Module; solo la usa la línea base de la
        # serie con las reglas "corrected" (_series_conditions)
        "efficiency": efficiency if efficiency is not None and 0.0 <= efficiency <= 1.0 else None,
        # Códigos de condiciones persistentes de la serie que afectan a la lectura
        "persistent_conditions": [],
        "standby": status == "off_or_standby",
        "load_status": status,
        "data_quality_flags": [
            flag.get("code") for flag in entry.get("data_quality_flags") or [] if isinstance(flag, Mapping)
        ],
        "observations": [
            {"code": obs.get("code"), "severity": obs.get("severity"), "message": obs.get("message")}
            for obs in observations
        ],
        "max_severity": entry.get("max_severity"),
    }


def _parse_physics(physics: Any, n: int) -> dict:
    if physics is None:
        return {"provided": False, "per_reading": [None] * n}
    if isinstance(physics, (str, bytes)) or not isinstance(physics, Sequence):
        raise TypeError("'physics' debe ser una lista con una evaluación por lectura")
    if len(physics) != n:
        raise ValueError(f"'physics' tiene {len(physics)} evaluaciones y 'readings' tiene {n} lecturas")
    return {
        "provided": True,
        "per_reading": [_parse_physics_reading(entry, index) for index, entry in enumerate(physics)],
    }


def _resolve_rules(rules: Any) -> str:
    """Versión de las reglas de fusión; una desconocida es un error de configuración."""
    if not isinstance(rules, str) or rules not in FUSION_RULES:
        raise ValueError(f"Reglas de fusión desconocidas: {rules!r}. Use una de: {', '.join(FUSION_RULES)}")
    return rules


def _median(values: list[float]) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2.0


def _efficiency_threshold(robust_output: Any) -> float:
    """k de la línea base de la eficiencia: el umbral del Z robusto del análisis (por defecto 3.5)."""
    if isinstance(robust_output, Mapping):
        value = _finite_or_none(robust_output.get("threshold"))
        if value is not None and value > 0.0:
            return value
    return ROBUST_Z_THRESHOLD


def _series_conditions(physics: dict, robust_output: Any, rules: str) -> dict:
    """
    Criterios físicos que dependen de la serie del equipo, no de una lectura aislada.

    Con las reglas "corrected":
    - Factor de potencia bajo persistente (PERSISTENT_CONDITION_RULE): las lecturas
      afectadas conservan su puntuación, pero su criterio deja de marcar y reciben el
      código en 'persistent_conditions'.
    - Eficiencia frente a su línea base (EFFICIENCY_BASELINE_RULE): añade el criterio
      "physics_efficiency" a cada lectura con eficiencia calculable.
    Con las reglas "original" solo se informa el recuento, sin cambiar ningún criterio.
    Modifica las entradas de physics["per_reading"] (creadas en este análisis).
    """
    per_reading = physics["per_reading"]
    corrected = rules == "corrected"

    evaluated = [
        index for index, entry in enumerate(per_reading)
        if entry is not None and "physics_power_factor" in entry["criteria"]
    ]
    low = [index for index in evaluated if per_reading[index]["criteria"]["physics_power_factor"]["flag"]]
    share = len(low) / len(evaluated) if evaluated else None
    persistent = (
        corrected
        and len(evaluated) >= PERSISTENT_CONDITION_MIN_READINGS
        and share is not None
        and share > PERSISTENT_CONDITION_MIN_SHARE
    )
    pf_threshold = (
        per_reading[evaluated[0]]["criteria"]["physics_power_factor"]["power_factor_threshold"] if evaluated else None
    )
    median_pf = _median([per_reading[index]["criteria"]["physics_power_factor"]["power_factor"] for index in evaluated])
    if persistent:
        note = (
            f"Condición persistente del equipo: factor de potencia bajo en {len(low)} de {len(evaluated)} "
            "lecturas con factor de potencia calculable (más de la mitad); se informa a nivel de equipo y "
            "no como hallazgo de la lectura."
        )
        for index in low:
            criterion = per_reading[index]["criteria"]["physics_power_factor"]
            criterion["flag"] = False
            criterion["basis"] = f"{criterion['basis']} {note}"
            per_reading[index]["persistent_conditions"].append("LOW_POWER_FACTOR")
    power_factor = {
        "code": "PERSISTENT_LOW_POWER_FACTOR",
        "applied": corrected,
        "readings_evaluated": len(evaluated),
        "readings_low": len(low),
        "share_low": share,
        "median_power_factor": median_pf,
        "low_power_factor_threshold": pf_threshold,
        "min_readings": PERSISTENT_CONDITION_MIN_READINGS,
        "share_must_exceed": PERSISTENT_CONDITION_MIN_SHARE,
        "persistent": persistent,
        "rule": PERSISTENT_CONDITION_RULE,
    }

    k = _efficiency_threshold(robust_output)
    values = [
        (index, entry["efficiency"]) for index, entry in enumerate(per_reading)
        if entry is not None and entry["efficiency"] is not None
    ]
    efficiency = {
        "applied": corrected,
        "n": len(values),
        "k": k,
        "center": None,
        "spread": None,
        "expected_low": None,
        "flagged_readings": 0,
        "reason_code": None,
        "rule": EFFICIENCY_BASELINE_RULE,
    }
    if not corrected:
        efficiency["reason_code"] = "RULES_ORIGINAL"
    elif len(values) < MIN_SAMPLES_BASELINE:
        efficiency["reason_code"] = "INSUFFICIENT_DATA"
    else:
        estimate = baseline([value for _, value in values], k=k)
        center, spread, lower = estimate["center"], estimate["spread"], estimate["expected_low"]
        if center is None or spread is None or lower is None:
            efficiency["reason_code"] = estimate["warning_code"] or "NOT_ESTIMABLE"
        elif spread <= 0.0:
            efficiency["reason_code"] = "NO_VARIATION"
        else:
            efficiency.update(center=center, spread=spread, expected_low=lower)
            flagged = 0
            for index, value in values:
                raw = max(center - value, 0.0) / spread
                if not math.isfinite(raw):
                    continue
                flag = raw > k
                flagged += int(flag)
                per_reading[index]["criteria"]["physics_efficiency"] = {
                    "raw": raw,
                    "threshold": k,
                    "normalized": normalize_score("robust_zscore", raw, {"threshold": k}),
                    "flag": flag,
                    "basis": (
                        f"Eficiencia {value:.3f} frente a la línea base robusta de la eficiencia del equipo "
                        f"(mediana {center:.3f}, dispersión {spread:.4f}; límite inferior {lower:.3f} = "
                        f"mediana − {k:g} × dispersión, hipótesis): {raw:.2f} dispersiones por debajo."
                    ),
                    "efficiency": value,
                }
            efficiency["flagged_readings"] = flagged
    return {"low_power_factor": power_factor, "efficiency": efficiency}


def _parse_context(context: Any, n: int) -> dict:
    parsed = {
        "provided": context is not None,
        "ambiguous": True,
        "invalid_timestamps": 0,
        "schedule_declared": False,
        "reference_declared": False,
        "declared_indices": set(),
        "hints": {},
    }
    if context is None:
        return parsed
    if not isinstance(context, Mapping):
        raise TypeError("'context' debe ser la salida de build_context (diccionario)")
    quality = context.get("data_quality") or {}
    parsed["ambiguous"] = bool(quality.get("ambiguous", True))
    invalid = quality.get("invalid_timestamps")
    parsed["invalid_timestamps"] = int(invalid) if _is_index(invalid) else 0
    parsed["schedule_declared"] = bool((context.get("schedule") or {}).get("declared"))
    parsed["reference_declared"] = bool((context.get("regime") or {}).get("reference_regime"))
    for group in context.get("groups") or []:
        if isinstance(group, Mapping) and group.get("regime"):
            for index in group.get("indices") or []:
                parsed["declared_indices"].add(_check_index(index, n, "context.groups"))
    for hint in context.get("hints") or []:
        if not isinstance(hint, Mapping):
            continue
        index = _check_index(hint.get("reading_index"), n, "context.hints")
        parsed["hints"].setdefault(index, []).append({
            "kind": hint.get("kind"),
            "evidence_level": hint.get("evidence_level"),
            "basis": hint.get("basis"),
        })
    return parsed


def _context_criteria(context: dict, index: int, physics: dict | None) -> tuple[dict, list[dict]]:
    """Criterios de contexto evaluables en la lectura e indicadores informativos."""
    hints = context["hints"].get(index, [])
    kinds = {hint["kind"] for hint in hints}
    criteria: dict[str, dict] = {}
    notes: list[dict] = []
    if context["reference_declared"] and index in context["declared_indices"]:
        changed = "regime_change" in kinds
        criteria["context_regime"] = {
            "raw": 1.0 if changed else 0.0,
            "threshold": 0.5,
            "normalized": normalize_score("context", 1.0 if changed else 0.0),
            "flag": changed,
            "basis": (
                "El régimen declarado difiere del de referencia." if changed
                else "El régimen declarado coincide con el de referencia."
            ),
        }
    off_hours = "off_hours_operation" in kinds
    schedule_evaluable = context["schedule_declared"] and (context["invalid_timestamps"] == 0 or off_hours)
    if schedule_evaluable:
        standby = physics is not None and physics["standby"]
        operating = off_hours and not standby
        if off_hours and standby:
            notes.append({
                "source": "context",
                "code": "off_hours_operation",
                "role": "informational",
                "basis": (
                    "Lectura fuera del horario declarado, pero la física indica equipo apagado o "
                    "en reposo: no se toma como operación fuera de horario."
                ),
            })
        criteria["context_schedule"] = {
            "raw": 1.0 if operating else 0.0,
            "threshold": 0.5,
            "normalized": normalize_score("context", 1.0 if operating else 0.0),
            "flag": operating,
            "basis": (
                "Operación fuera del horario declarado con el equipo en marcha." if operating
                else "Sin operación fuera del horario declarado."
            ),
        }
    for hint in hints:
        if hint["kind"] in ("maintenance_nearby", "energy_intensity"):
            notes.append({
                "source": "context",
                "code": hint["kind"],
                "role": "informational",
                "basis": hint["basis"],
            })
    return criteria, notes


def _check_min_samples(value: Any) -> int | None:
    if value is None:
        return None
    if not _is_index(value) or value < 1:
        raise ValueError("min_samples debe ser un entero >= 1")
    return int(value)


def _parse_signals(signals: Any, rules: str = DEFAULT_FUSION_RULES) -> dict:
    """Valida y normaliza todas las señales una sola vez (lo usan assess_data_quality y fuse)."""
    rules = _resolve_rules(rules)
    if signals is None:
        signals = {}
    if not isinstance(signals, Mapping):
        raise TypeError("'signals' debe ser un diccionario")
    readings = signals.get("readings")
    items = [] if readings is None else list(readings)
    n = len(items)
    values = [_finite_or_none(item) for item in items]
    invalid = sum(value is None for value in values)
    calc_values = [0.0 if value is None else value for value in values]
    physics = _parse_physics(signals.get("physics"), n)
    series_conditions = _series_conditions(physics, signals.get("robust_zscore"), rules)
    return {
        "n": n,
        "rules": rules,
        "values": values,
        "invalid_values": invalid,
        "min_samples": _check_min_samples(signals.get("min_samples")),
        "methods": {
            "zscore": _parse_zscore(signals.get("zscore"), calc_values, n, invalid),
            "iqr": _parse_iqr(signals.get("iqr"), calc_values, n, invalid),
            "robust_zscore": _parse_robust(signals.get("robust_zscore"), n, invalid),
            "isolation_forest": _parse_isolation_forest(signals.get("isolation_forest"), n, invalid),
        },
        "physics": physics,
        "series_conditions": series_conditions,
        "context": _parse_context(signals.get("context"), n),
    }


# ============================================================
# Calidad de datos (API pública)
# ============================================================

def _flag(code: str, message: str, **extra: Any) -> dict:
    return {"code": code, "message": message, **extra}


def _public_method_status(status: dict) -> dict:
    keys = ("method", "family", "provided", "applicable", "min_samples", "warning_code", "reason_code", "reason", "params")
    return {key: status.get(key) for key in keys}


def _quality_report(parsed: dict) -> dict:
    n, invalid = parsed["n"], parsed["invalid_values"]
    n_valid = n - invalid
    methods = parsed["methods"]
    physics, context = parsed["physics"], parsed["context"]
    flags: list[dict] = []

    if n == 0:
        flags.append(_flag(DATA_QUALITY_CODES["EMPTY_SERIES"], "Serie vacía: no hay lecturas que analizar."))
    if invalid:
        flags.append(_flag(
            DATA_QUALITY_CODES["INVALID_VALUES"],
            f"{invalid} lectura(s) no finita(s) o no numérica(s): los detectores no calculan sobre "
            "datos corruptos.",
            count=invalid,
        ))
    min_samples = parsed["min_samples"]
    below_min = min_samples is not None and n_valid < min_samples
    if below_min:
        flags.append(_flag(
            DATA_QUALITY_CODES["BELOW_MIN_SAMPLES"],
            f"Hay {n_valid} lecturas válidas y el mínimo configurado es {min_samples}.",
        ))
    for name, status in methods.items():
        if not status["applicable"]:
            code = "METHOD_NOT_PROVIDED" if not status["provided"] else "METHOD_NOT_APPLICABLE"
            flags.append(_flag(
                DATA_QUALITY_CODES[code], status["reason"], method=name, reason_code=status["reason_code"]
            ))

    per_reading = physics["per_reading"]
    computable = [index for index, entry in enumerate(per_reading) if entry is not None and entry["criteria"]]
    not_computable = [index for index, entry in enumerate(per_reading) if entry is None or not entry["criteria"]]
    with_flags = [index for index, entry in enumerate(per_reading) if entry is not None and entry["data_quality_flags"]]
    if not physics["provided"]:
        flags.append(_flag(DATA_QUALITY_CODES["PHYSICS_NOT_PROVIDED"], "No se proporcionó la evaluación física."))
    elif not_computable:
        flags.append(_flag(
            DATA_QUALITY_CODES["PHYSICS_NOT_COMPUTABLE"],
            f"Criterios físicos no calculables en {len(not_computable)} de {n} lecturas (faltan "
            "variables o son inválidas; no se inventan valores).",
            readings=not_computable,
        ))
    if with_flags:
        flags.append(_flag(
            DATA_QUALITY_CODES["PHYSICS_DATA_QUALITY"],
            "Indicadores de calidad física (valores inválidos o combinaciones imposibles) en "
            f"{len(with_flags)} lectura(s).",
            readings=with_flags,
        ))

    evaluable_context = [
        index for index in range(n)
        if (context["reference_declared"] and index in context["declared_indices"])
        or (context["schedule_declared"] and (context["invalid_timestamps"] == 0
                                              or "off_hours_operation" in {h["kind"] for h in context["hints"].get(index, [])}))
    ]
    if not context["provided"]:
        flags.append(_flag(
            DATA_QUALITY_CODES["CONTEXT_NOT_PROVIDED"],
            "Sin contexto operativo: una desviación no puede distinguirse de un cambio legítimo.",
        ))
    if context["ambiguous"]:
        flags.append(_flag(
            DATA_QUALITY_CODES["CONTEXT_AMBIGUOUS"],
            "Sin régimen/estado/nivel de carga declarado: una desviación no puede distinguirse de "
            "un cambio legítimo de condiciones (Req 7.4).",
        ))
    if context["invalid_timestamps"]:
        flags.append(_flag(
            DATA_QUALITY_CODES["CONTEXT_INVALID_TIMESTAMPS"],
            f"{context['invalid_timestamps']} marca(s) de tiempo no interpretables en el contexto.",
        ))

    applicable_methods = [name for name, status in methods.items() if status["applicable"]]
    families = {
        "statistical": {
            "available": any(methods[name]["applicable"] for name in STATISTICAL_METHODS),
            "methods": [name for name in STATISTICAL_METHODS if methods[name]["applicable"]],
        },
        "machine_learning": {
            "available": methods["isolation_forest"]["applicable"],
            "methods": ["isolation_forest"] if methods["isolation_forest"]["applicable"] else [],
        },
        "physical": {"available": bool(computable), "readings": len(computable)},
        "context": {"available": bool(evaluable_context), "readings": len(evaluable_context)},
    }
    detection_possible = n > 0 and (
        families["statistical"]["available"] or families["machine_learning"]["available"] or bool(computable)
    )
    if n > 0 and not detection_possible:
        flags.append(_flag(
            DATA_QUALITY_CODES["NO_DETECTION_FAMILY"],
            "Ninguna familia de detección (estadística, aprendizaje automático o física) es "
            "aplicable: no hay evidencia para concluir.",
        ))

    if n == 0 or below_min or not detection_possible:
        level = "insufficient"
    elif flags:
        level = "limited"
    else:
        level = "sufficient"

    reliability = [code for code in _RELIABILITY_CODES if any(flag["code"] == code for flag in flags)]
    if not context["provided"] and "CONTEXT_AMBIGUOUS" not in reliability:
        reliability.append("CONTEXT_AMBIGUOUS")
    insufficient_reason = None
    if level == "insufficient":
        insufficient_reason = next(
            flag["message"] for flag in flags
            if flag["code"] in ("EMPTY_SERIES", "BELOW_MIN_SAMPLES", "NO_DETECTION_FAMILY")
        )
    return {
        "level": level,
        "insufficient": level == "insufficient",
        "reason": insufficient_reason,
        "n_readings": n,
        "n_valid": n_valid,
        "invalid_values": invalid,
        "min_samples": min_samples,
        "methods": {name: _public_method_status(status) for name, status in methods.items()},
        "physics": {
            "provided": physics["provided"],
            "computable_readings": len(computable),
            "readings_with_quality_flags": with_flags,
        },
        "context": {
            "provided": context["provided"],
            "ambiguous": context["ambiguous"],
            "evaluable_readings": len(evaluable_context),
            "invalid_timestamps": context["invalid_timestamps"],
        },
        "families": families,
        "applicable_methods": applicable_methods,
        "available_families": [family for family in FAMILIES if families[family]["available"]],
        "context_ambiguous": context["ambiguous"],
        "reliability_issues": reliability,
        "flags": flags,
    }


def assess_data_quality(signals: Mapping[str, Any] | None, *, rules: str = DEFAULT_FUSION_RULES) -> dict:
    """
    Evalúa la disponibilidad y la calidad de los datos de un análisis (Req 8.3, 8.6).

    Considera: lecturas válidas frente al mínimo de cada método (MIN_SAMPLES y la
    cota √(n − 1) de Z-score) y al mínimo global 'min_samples'; valores no finitos;
    escalas degeneradas (desviación o MAD nulas, IQR = 0); criterios físicos
    calculables e indicadores de calidad física; y contexto ausente o ambiguo.

    Args:
        signals: Señales con el contrato descrito en el docstring del módulo.

    Returns:
        dict con 'level' ('insufficient' | 'limited' | 'sufficient'), 'insufficient',
        'reason' (motivo si es insuficiente), 'n_readings', 'n_valid', 'invalid_values',
        'min_samples', 'methods' (estado por detector: provided, applicable,
        min_samples, warning_code, reason_code, reason, params), 'physics', 'context',
        'families' (disponibilidad por familia), 'applicable_methods',
        'available_families', 'context_ambiguous', 'reliability_issues' (códigos que
        rebajan la evidencia) y 'flags' ({'code', 'message', ...}).
        'insufficient' implica que fuse devuelve insufficient_information.

    'rules' (FUSION_RULES) solo cambia qué criterios físicos existen: con "corrected" la
    eficiencia frente a su línea base puede hacer calculable la física de una lectura.

    Raises:
        TypeError / ValueError: Solo si las señales son inconsistentes entre sí
            (error de programación) o 'rules' es desconocida; los problemas de los
            datos no lanzan excepción.
    """
    return _quality_report(_parse_signals(signals, rules))


# ============================================================
# Fusión (API pública)
# ============================================================

def _family_entry(family: str, weight: float) -> dict:
    return {
        "family": family,
        "available": False,
        "excluded_by_weight": False,
        "flagged": None,
        "normalized_score": None,
        "weight": weight,
        "effective_weight": None,
        "contribution": None,
        "method": None,
        "methods": [],
        "basis": None,
    }


def _statistical_family(parsed: dict, index: int) -> dict | None:
    entries = []
    for name in STATISTICAL_METHODS:
        status = parsed["methods"][name]
        if not status["applicable"]:
            continue
        threshold = status["params"]["multiplier" if name == "iqr" else "threshold"]
        entries.append({
            "method": name,
            "raw_score": status["raw"][index],
            "threshold": threshold,
            "normalized_score": status["normalized"][index],
            "detector_flag": status["detector_flags"][index],
        })
    if not entries:
        return None
    score = sum(entry["normalized_score"] for entry in entries) / len(entries)
    top = max(entries, key=lambda entry: entry["normalized_score"])
    detail = "; ".join(
        f"{entry['method']} {entry['raw_score']:.3g} (umbral {entry['threshold']:.3g}, N = "
        f"{entry['normalized_score']:.3f})" for entry in entries
    )
    return {
        "score": score,
        "flagged": score > 0.5,
        "method": top["method"],
        "methods": entries,
        "basis": f"Media de {len(entries)} método(s) estadístico(s) normalizados: {detail}.",
    }


def _ml_family(parsed: dict, index: int) -> dict | None:
    status = parsed["methods"]["isolation_forest"]
    if not status["applicable"]:
        return None
    score = status["normalized"][index]
    known = status["magnitude_available"][index]
    if known:
        basis = (
            f"Isolation Forest marcó la lectura con s = {status['raw'][index]:.3f} frente al "
            f"umbral s* = {status['params']['threshold']:g} del método original (N = {score:.3f})."
        )
    else:
        basis = (
            "Isolation Forest no marcó la lectura; el detector no informa su puntuación, se "
            "usa N = 0 (cota conservadora)."
        )
    return {
        "score": score,
        "flagged": score > 0.5,
        "method": "isolation_forest",
        "methods": [{
            "method": "isolation_forest",
            "raw_score": status["raw"][index],
            "threshold": status["params"]["threshold"],
            "normalized_score": score,
            "detector_flag": status["detector_flags"][index],
            "magnitude_available": known,
        }],
        "basis": basis,
    }


def _criteria_family(criteria: dict[str, dict], order: tuple[str, ...], label: str) -> dict | None:
    """Familia de criterios distintos (física, contexto): basta uno; puntuación = máximo."""
    if not criteria:
        return None
    entries = [
        {
            "method": name,
            "raw_score": criteria[name]["raw"],
            "threshold": criteria[name]["threshold"],
            "normalized_score": criteria[name]["normalized"],
            "detector_flag": criteria[name]["flag"],
            "basis": criteria[name]["basis"],
        }
        for name in order if name in criteria
    ]
    top = max(entries, key=lambda entry: entry["normalized_score"])
    return {
        "score": top["normalized_score"],
        "flagged": any(entry["detector_flag"] for entry in entries),
        "method": top["method"],
        "methods": entries,
        "basis": f"{label}: máximo de {len(entries)} criterio(s). " + " ".join(entry["basis"] for entry in entries),
    }


def _disagreement(flags: list[bool]) -> float | None:
    evaluated = len(flags)
    if evaluated < 2:
        return None
    flagged = sum(flags)
    return min(flagged, evaluated - flagged) / (evaluated // 2)


def _evidence_level(concordant: list[str], downgrade: bool) -> str:
    count = len(concordant)
    level = "low" if count <= 1 else ("medium" if count == 2 else "high")
    if downgrade and level != "low":
        level = EVIDENCE_LEVELS[EVIDENCE_LEVELS.index(level) - 1]
    return level


def _insufficient_result(index: int | None, value: float | None, reason: str) -> dict:
    return {
        "index": index,
        "value": value,
        "classification": "insufficient_information",
        "is_finding": True,
        "evidence_level": "insufficient",
        "fused_score": None,
        "matched_rules": ["insufficient_information"],
        "classification_basis": f"{_RULE_TEXT['insufficient_information']} Motivo: {reason}",
        "concordant_families": [],
        "evidence_basis": "Sin evidencia suficiente no se asigna un nivel de evidencia.",
        "evidence_downgrades": [],
        "contributing_factors": [],
        "indicators": [],
        "demonstrated_causes": [],
        "confirmed_fault": False,
        "message": INSUFFICIENT_NOTICE,
    }


def _fuse_reading(index: int, parsed: dict, weights: dict, quality: dict) -> dict:
    value = parsed["values"][index]
    physics = parsed["physics"]["per_reading"][index]
    builders = {
        "statistical": _statistical_family(parsed, index),
        "machine_learning": _ml_family(parsed, index),
        "physical": _criteria_family(physics["criteria"], PHYSICS_CRITERIA, "Física") if physics else None,
    }
    context_criteria, notes = _context_criteria(parsed["context"], index, physics)
    builders["context"] = _criteria_family(context_criteria, CONTEXT_CRITERIA, "Contexto")

    families = {family: _family_entry(family, weights[family]) for family in FAMILIES}
    available = []
    for family in FAMILIES:
        data = builders[family]
        entry = families[family]
        if data is None:
            entry["basis"] = "Sin datos para esta familia en la lectura: no cuenta como evidencia en contra."
            continue
        entry.update(
            flagged=data["flagged"], normalized_score=data["score"], method=data["method"],
            methods=data["methods"], basis=data["basis"],
        )
        if weights[family] == 0.0:
            entry["excluded_by_weight"] = True
            entry["basis"] = "Peso 0: familia excluida de la fusión. " + data["basis"]
            continue
        entry["available"] = True
        available.append(family)

    # Comparación de algoritmos: banderas binarias de los métodos de detección contados
    method_flags: dict[str, bool | None] = {name: None for name in DETECTION_METHODS}
    if families["statistical"]["available"]:
        for item in families["statistical"]["methods"]:
            method_flags[item["method"]] = bool(item["detector_flag"])
    if families["machine_learning"]["available"]:
        method_flags["isolation_forest"] = bool(families["machine_learning"]["methods"][0]["detector_flag"])
    if families["physical"]["available"] and "physics_over_nominal" in physics["criteria"]:
        method_flags["physics"] = physics["criteria"]["physics_over_nominal"]["flag"]
    counted = [flag for flag in method_flags.values() if flag is not None]
    comparison = {
        "method_flags": method_flags,
        "methods_evaluated": len(counted),
        "methods_flagging": [name for name, flag in method_flags.items() if flag],
        "agreeing_methods": int(sum(counted)),
        "disagreement_index": _disagreement(counted),
    }

    physics_issue = physics is not None and bool(physics["data_quality_flags"])
    reading_issues = list(quality["reliability_issues"])
    if physics_issue:
        reading_issues.append(DATA_QUALITY_CODES["PHYSICS_DATA_QUALITY"])
    detection_available = [family for family in available if family in DETECTION_FAMILIES]
    base = {
        "index": index,
        "value": value,
        **comparison,
        "families": families,
        "reading_quality": {
            "available_families": available,
            "detection_families": detection_available,
            "excluded_by_weight": [f for f in FAMILIES if families[f]["excluded_by_weight"]],
            "issues": reading_issues,
        },
        "physics_observations": [] if physics is None else physics["observations"],
        "context_hints": parsed["context"]["hints"].get(index, []),
    }

    if quality["level"] == "insufficient":
        return {**base, **_insufficient_result(index, value, quality["reason"] or "calidad de datos insuficiente")}
    if value is None:
        return {**base, **_insufficient_result(index, value, "la lectura no es un número finito")}
    if not detection_available:
        return {**base, **_insufficient_result(
            index, value, "ninguna familia de detección disponible (o todas excluidas por peso 0) en la lectura"
        )}

    # Fusión: media ponderada renormalizada sobre las familias disponibles
    total_weight = sum(weights[family] for family in available)
    fused = 0.0
    for family in available:
        entry = families[family]
        entry["effective_weight"] = weights[family] / total_weight
        entry["contribution"] = entry["normalized_score"] * entry["effective_weight"]
        fused += entry["contribution"]
    fused = min(max(fused, 0.0), 1.0)

    def flagged(family: str) -> bool:
        return families[family]["available"] and bool(families[family]["flagged"])

    def criterion_flag(family: str, criterion: str) -> bool:
        if not families[family]["available"]:
            return False
        return any(item["method"] == criterion and item["detector_flag"] for item in families[family]["methods"])

    stat, ml = flagged("statistical"), flagged("machine_learning")
    deviation = stat or ml
    physical_dev = criterion_flag("physical", "physics_over_nominal")
    # Con las reglas "corrected", un factor de potencia bajo persistente ya no marca
    # (_series_conditions) y la eficiencia frente a su línea base sí puede marcar; con
    # "original" el criterio de eficiencia no existe.
    power_factor_flag = criterion_flag("physical", "physics_power_factor")
    load_level_flag = criterion_flag("physical", "physics_load_level")
    efficiency_flag = criterion_flag("physical", "physics_efficiency")
    physical_ineff = power_factor_flag or load_level_flag or efficiency_flag
    regime = criterion_flag("context", "context_regime")
    schedule = criterion_flag("context", "context_schedule")
    measured = [family for family, hit in (("statistical", stat), ("machine_learning", ml)) if hit]

    if parsed["rules"] == "original":
        regime_rule = deviation and regime
        schedule_ineff = schedule
    else:
        # Un régimen declarado distinto del de referencia explica también la operación
        # fuera del horario declarado (p. ej. un turno extra declarado en sábado).
        regime_rule = regime and (deviation or schedule)
        schedule_ineff = schedule and not regime
    conditions = {
        "physical_deviation": physical_dev,
        "operating_regime_change": regime_rule,
        "statistical_anomaly": deviation,
        "possible_inefficiency": physical_ineff or schedule_ineff,
    }
    # Todas las reglas que se cumplen, en orden de precedencia; gana la primera
    matched = [rule for rule in PRECEDENCE_ORDER if conditions.get(rule, False)] or [NO_FINDING]
    classification = matched[0]

    if classification == "physical_deviation":
        concordant = ["physical"] + measured
    elif classification == "operating_regime_change":
        concordant = measured + ["context"]
    elif classification == "statistical_anomaly":
        concordant = measured
    elif classification == "possible_inefficiency":
        concordant = [family for family, hit in (("physical", physical_ineff), ("context", schedule_ineff)) if hit]
    else:
        concordant = []
    concordant = [family for family in FAMILIES if family in concordant]

    downgrade_reasons = []
    if classification != NO_FINDING:
        if "INVALID_VALUES" in quality["reliability_issues"]:
            downgrade_reasons.append("INVALID_VALUES")
        if "CONTEXT_AMBIGUOUS" in quality["reliability_issues"] and classification != "operating_regime_change":
            downgrade_reasons.append("CONTEXT_AMBIGUOUS")
        if physics_issue and "physical" in concordant:
            downgrade_reasons.append("PHYSICS_DATA_QUALITY")

    indicators = []
    if physical_dev:
        indicators.append({"source": "physics", "code": "OVER_NOMINAL_BEYOND_LIMIT", "role": "classification_driver"})
    if power_factor_flag:
        indicators.append({"source": "physics", "code": "LOW_POWER_FACTOR", "role": "classification_driver"})
    if load_level_flag:
        indicators.append({"source": "physics", "code": "LOAD_LEVEL_MISMATCH", "role": "classification_driver"})
    if efficiency_flag:
        indicators.append({"source": "physics", "code": "EFFICIENCY_BELOW_BASELINE", "role": "classification_driver"})
    if regime:
        indicators.append({"source": "context", "code": "regime_change", "role": "classification_driver"})
    if schedule:
        indicators.append({"source": "context", "code": "off_hours_operation", "role": "classification_driver"})
    persistent_codes: list[str] = []
    if physics is not None and families["physical"]["available"]:
        persistent_codes = physics["persistent_conditions"]
    for code in persistent_codes:
        indicators.append({
            "source": "physics",
            "code": code,
            "role": "persistent_condition",
            "basis": (
                "Condición persistente del equipo (más de la mitad de las lecturas): se informa a nivel "
                "de equipo en 'series_conditions' y no clasifica la lectura."
            ),
        })
    indicators += notes

    contributing = sorted(
        (
            {
                "family": family,
                "method": families[family]["method"],
                "normalized_score": families[family]["normalized_score"],
                "weight": families[family]["weight"],
                "effective_weight": families[family]["effective_weight"],
                "contribution": families[family]["contribution"],
                "flagged": families[family]["flagged"],
                "basis": families[family]["basis"],
            }
            for family in available
        ),
        key=lambda factor: (-factor["contribution"], FAMILIES.index(factor["family"])),
    )

    if classification == NO_FINDING:
        evidence, evidence_basis, message = None, "Sin hallazgo: no hay afirmación que respaldar.", NO_FINDING_NOTICE
    else:
        evidence = _evidence_level(concordant, bool(downgrade_reasons))
        evidence_basis = (
            f"{len(concordant)} familia(s) independiente(s) concordante(s): {', '.join(concordant)}"
            + (f"; rebajado por {', '.join(downgrade_reasons)}" if downgrade_reasons else "")
            + ". Nivel ordinal, no es una probabilidad."
        )
        message = REVIEW_NOTICE

    return {
        **base,
        "classification": classification,
        "is_finding": classification != NO_FINDING,
        "evidence_level": evidence,
        "fused_score": fused,
        "matched_rules": matched,
        "classification_basis": _RULE_TEXT[classification],
        "concordant_families": concordant,
        "evidence_basis": evidence_basis,
        "evidence_downgrades": downgrade_reasons,
        "contributing_factors": contributing,
        "indicators": indicators,
        "demonstrated_causes": [],
        "confirmed_fault": False,
        "message": message,
    }


def _overall(results: list[dict], quality: dict) -> dict:
    """Resultado de la serie: insuficiente, hallazgo principal o sin hallazgo."""
    if quality["level"] == "insufficient":
        return {
            "classification": "insufficient_information",
            "evidence_level": "insufficient",
            "top_finding_index": None,
            "basis": f"{INSUFFICIENT_NOTICE} Motivo: {quality['reason']}",
        }
    conclusive = [
        result for result in results
        if result["is_finding"] and result["classification"] != "insufficient_information"
    ]
    if conclusive:
        top = min(
            conclusive,
            key=lambda result: (
                -EVIDENCE_LEVELS.index(result["evidence_level"]),
                -result["fused_score"],
                result["index"],
            ),
        )
        return {
            "classification": top["classification"],
            "evidence_level": top["evidence_level"],
            "top_finding_index": top["index"],
            "basis": (
                f"Hallazgo principal en la lectura {top['index']} (mayor evidencia y luego mayor "
                f"puntuación fusionada). {REVIEW_NOTICE}"
            ),
        }
    if any(result["classification"] == "insufficient_information" for result in results):
        return {
            "classification": "insufficient_information",
            "evidence_level": "insufficient",
            "top_finding_index": None,
            "basis": "Solo hay lecturas sin evidencia suficiente. " + INSUFFICIENT_NOTICE,
        }
    return {
        "classification": NO_FINDING,
        "evidence_level": None,
        "top_finding_index": None,
        "basis": NO_FINDING_NOTICE,
    }


def fuse(
    signals: Mapping[str, Any] | None,
    weights: Mapping[str, Any] | None = None,
    data_quality: Mapping[str, Any] | None = None,
    *,
    rules: str = DEFAULT_FUSION_RULES,
) -> dict:
    """
    Fusiona las señales de un equipo en una clasificación por lectura (Req 8.1-8.8, 5.5).

    Pasos por lectura: (1) compuerta de calidad; (2) puntuación normalizada por
    familia (estadística = media de sus métodos; aprendizaje automático = Isolation
    Forest; física y contexto = máximo de sus criterios); (3) puntuación fusionada =
    Σ w_f N_f / Σ w_f sobre las familias disponibles; (4) banderas binarias,
    agreeing_methods y desacuerdo; (5) clasificación por PRECEDENCE; (6) nivel de
    evidencia por EVIDENCE_RULE.

    Args:
        signals: Señales con el contrato descrito en el docstring del módulo.
        weights: Pesos por familia (resolve_weights); None usa DEFAULT_WEIGHTS.
        data_quality: Resultado de assess_data_quality(signals), opcional. fuse siempre
            calcula su propia evaluación y solo acepta la recibida si es MÁS
            conservadora (un nivel peor nunca se ignora; uno mejor no se usa).
        rules: Versión de las reglas (FUSION_RULES, ver FUSION_RULES_DESCRIPTION).
            "original" reproduce la clasificación anterior a la revisión de la tarea
            12.1; "corrected" (por defecto) aplica las reglas revisadas.

    Returns:
        dict con:
        - 'readings': un resultado por lectura, en orden, con 'index', 'value',
          'classification' (CLASSIFICATIONS), 'is_finding', 'evidence_level'
          (EVIDENCE_LEVELS, o None si 'normal'), 'fused_score' ([0, 1], o None si
          es insuficiente), 'method_flags' (DETECTION_METHODS → True/False, None si
          no se evaluó), 'methods_evaluated', 'methods_flagging', 'agreeing_methods'
          (int, recuento), 'disagreement_index', 'families' (por familia: available,
          excluded_by_weight, flagged, normalized_score, weight, effective_weight,
          contribution, method, methods, basis), 'contributing_factors' (familias
          disponibles ordenadas por contribución), 'matched_rules',
          'classification_basis', 'concordant_families', 'evidence_basis',
          'evidence_downgrades', 'indicators', 'reading_quality',
          'physics_observations', 'context_hints', 'demonstrated_causes' ([]),
          'confirmed_fault' (False) y 'message'.
          En las lecturas insuficientes 'fused_score' es None y 'contributing_factors',
          'indicators' y 'evidence_downgrades' son listas vacías (no se combina
          evidencia insuficiente); 'families' conserva la traza de lo disponible.
        - 'finding_indices': índices de las lecturas con hallazgo (clasificación
          distinta de 'normal')
        - 'overall': {'classification', 'evidence_level', 'top_finding_index', 'basis'}
          de la serie (explícitamente insufficient_information si la calidad es
          insuficiente, también con una serie vacía)
        - 'series_conditions': criterios de la serie del equipo: 'low_power_factor'
          (recuento de lecturas con factor de potencia bajo, mediana, umbral y si es
          una condición persistente) y 'efficiency' (línea base robusta de la
          eficiencia y lecturas por debajo de su límite inferior)
        - 'rules' y 'rules_description': versión de las reglas aplicada
        - 'summary', 'data_quality', 'weights', 'normalization', 'precedence',
          'disagreement_definition', 'evidence_rule', 'demonstrated_causes' ([]),
          'confirmed_fault' (False), 'notice' y 'method' ("ehde_fusion")

    Raises:
        TypeError / ValueError: Señales inconsistentes, pesos inválidos, reglas
            desconocidas o un data_quality sin 'level' válido (errores de
            configuración o programación)
    """
    parsed = _parse_signals(signals, rules)
    resolved_weights = resolve_weights(weights)
    quality = _quality_report(parsed)
    if data_quality is not None:
        if not isinstance(data_quality, Mapping) or data_quality.get("level") not in QUALITY_LEVELS:
            raise ValueError(f"data_quality debe ser la salida de assess_data_quality ('level' en {QUALITY_LEVELS})")
        caller_level = data_quality["level"]
        if QUALITY_LEVELS.index(caller_level) < QUALITY_LEVELS.index(quality["level"]):
            message = f"El llamador fijó un nivel más conservador: {caller_level}."
            quality = {
                **quality,
                "level": caller_level,
                "insufficient": caller_level == "insufficient",
                "reason": quality["reason"] or (data_quality.get("reason") or message),
                "flags": quality["flags"] + [_flag(DATA_QUALITY_CODES["CALLER_QUALITY_OVERRIDE"], message)],
            }

    results = [_fuse_reading(index, parsed, resolved_weights, quality) for index in range(parsed["n"])]
    finding_indices = [result["index"] for result in results if result["is_finding"]]
    counts = {name: 0 for name in CLASSIFICATIONS}
    evidence_counts = {name: 0 for name in EVIDENCE_LEVELS}
    for result in results:
        counts[result["classification"]] += 1
        if result["evidence_level"] is not None:
            evidence_counts[result["evidence_level"]] += 1

    return {
        "method": "ehde_fusion",
        "rules": parsed["rules"],
        "rules_description": FUSION_RULES_DESCRIPTION[parsed["rules"]],
        "readings": results,
        "finding_indices": finding_indices,
        "series_conditions": parsed["series_conditions"],
        "overall": _overall(results, quality),
        "summary": {
            "n_readings": parsed["n"],
            "n_findings": len(finding_indices),
            "classification_counts": counts,
            "evidence_counts": evidence_counts,
        },
        "data_quality": quality,
        "weights": {
            "configured": resolved_weights,
            "default": dict(DEFAULT_WEIGHTS),
            "status": "hypothesis",
            "rationale": dict(WEIGHT_RATIONALE),
            "note": WEIGHTS_NOTE,
        },
        "normalization": {
            "formulas": dict(NORMALIZATION_FORMULAS),
            "params": {
                name: status["params"] for name, status in parsed["methods"].items() if status["params"]
            },
        },
        "precedence": list(PRECEDENCE_ORDER),
        "disagreement_definition": DISAGREEMENT_DEFINITION,
        "evidence_rule": EVIDENCE_RULE,
        "demonstrated_causes": [],
        "confirmed_fault": False,
        "notice": REVIEW_NOTICE,
    }
