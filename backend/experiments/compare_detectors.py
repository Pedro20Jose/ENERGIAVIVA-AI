"""
Experimento comparativo de detectores (tarea 12.1, Req 17.3-17.7; revisión científica).

Compara sobre los datasets sintéticos del Demo_Generator (app/services/demo_generator.py):

    zscore            detect_zscore            (app/services/anomaly.py)
    iqr               detect_iqr               (app/services/anomaly.py)
    isolation_forest  detect_isolation_forest  (app/services/anomaly.py)
    ehde_<V>_<R>      analyze(payload, rules=V) (app/services/ehde.py, análisis híbrido completo)
                      V = versión de las reglas de fusión del EHDE (fusion.FUSION_RULES)
                      R = regla de evaluación de sus clasificaciones (EVALUATION_RULES)

        ehde_original_original    EHDE original + regla de evaluación original. Reproduce el
                                  método 'ehde' de la versión 1.0.0 del experimento
                                  (resultados_baseline.json, semillas 100-129).
        ehde_original_revised     EHDE original + regla de evaluación revisada
        ehde_corrected_original   EHDE corregido + regla de evaluación original
        ehde_corrected_revised    EHDE corregido + regla de evaluación revisada

Uso (desde backend/):

    .\\venv\\Scripts\\python.exe experiments\\compare_detectors.py --seeds 130-159 --json resultados_corregido.json
    .\\venv\\Scripts\\python.exe experiments\\compare_detectors.py --seeds 100-129 --check-baseline resultados_baseline.json

REGLA DE VERDAD FUNDAMENTAL (GROUND_TRUTH_RULE, sin cambios)
    Una lectura es POSITIVA si la categoría que le asigna ground_truth["labels"] tiene
    requires_review = True en ground_truth["categories"]: excess_consumption, outlier y
    efficiency_loss. Todas las demás son NEGATIVAS: normal, legitimate_variation,
    regime_change, maintenance_test e insufficient_data. Se lee de las banderas del
    dataset, no de una lista fija. Los detectores nunca reciben las etiquetas.

VERSIONES DEL EHDE (fusion.FUSION_RULES_DESCRIPTION)
    original   clasificación anterior a la revisión.
    corrected  (a) un factor de potencia bajo en más de la mitad de las lecturas es una
               condición persistente del equipo: se informa en 'equipment_conditions' y
               no clasifica cada lectura; (b) la eficiencia se compara con su línea base
               robusta; (c) un régimen declarado distinto del de referencia explica la
               operación fuera del horario declarado (operating_regime_change).

REGLAS DE EVALUACIÓN DEL EHDE (EVALUATION_RULE_TEXT)
    original  positiva si classification no es 'normal' ni 'insufficient_information'.
    revised   positiva si classification es statistical_anomaly, physical_deviation o
              possible_inefficiency; 'operating_regime_change' es una clasificación
              informativa (el EHDE atribuye la desviación a un régimen declarado) y cuenta
              como negativa, igual que 'normal'.
    En ambas, 'insufficient_information' es una lectura NO EVALUADA. Los detectores
    estadísticos no clasifican: su predicción (índice marcado) no depende de la regla.
    Niveles de la salida del EHDE (EHDE_CLASSIFICATION_LEVELS):
        informative           operating_regime_change (régimen declarado, también el
                              mantenimiento declarado en operating_state) y las condiciones
                              persistentes conocidas ('equipment_conditions', fuera de la
                              clasificación por lectura): negativas en la regla revisada.
        statistical_anomaly   statistical_anomaly: positiva (requiere revisión técnica).
        energy_problem        physical_deviation y possible_inefficiency: positivas.
    Motivo del cambio: la regla original contaba como "problema" la clasificación con la
    que el EHDE dice que el contexto declarado explica la desviación, que es justo la
    distinción que miden las categorías declaradas de la verdad fundamental (Req 17.5).

COMPARACIONES (COMPARISONS; diferencias de recuentos y métricas, sin conclusiones)
    methodological_effect           ehde_original_revised   − ehde_original_original
    algorithm_effect_rule_original  ehde_corrected_original − ehde_original_original
    algorithm_effect_rule_revised   ehde_corrected_revised  − ehde_original_revised
    combined_effect                 ehde_corrected_revised  − ehde_original_original

SEMILLAS (conjuntos disjuntos)
    CALIBRATION_SEEDS = 0-9      reservadas; no se usan (no se calibra ningún parámetro).
    EVALUATION_SEEDS  = 100-129  evaluación de la versión 1.0.0. Sus resultados con el EHDE
                                 original guiaron la corrección: para el EHDE corregido no
                                 son independientes (DIAGNOSIS_SEEDS).
    HOLDOUT_SEEDS     = 130-159  evaluación final independiente; valor por defecto.
    La salida indica si las semillas evaluadas pertenecen a los conjuntos de calibración
    o de diagnóstico.

MÉTRICAS (compute_metrics)
    TP, FP, TN, FN sobre lecturas evaluadas; n = TP + FP + TN + FN.
    precision = TP / (TP + FP)   None si TP + FP = 0
    recall    = TP / (TP + FN)   None si TP + FN = 0
    F1        = 2·P·R / (P + R)  None si P o R es None; 0.0 si P + R = 0
    Agregación: se suman las matrices de confusión (micro-promedio). Por método, en total
    y por equipo: cobertura (lecturas evaluadas / lecturas), motivos de no evaluación,
    lecturas marcadas por categoría verdadera ('by_category'; en una categoría negativa
    son falsos positivos, 'fp_by_category') y, para el EHDE, recuento de clasificaciones
    por categoría verdadera ('classification_by_category').

LÍNEA BASE
    --check-baseline RUTA compara (solo lectura) los recuentos con un JSON de la versión
    1.0.0: zscore, iqr e isolation_forest con los mismos nombres y 'ehde' con
    ehde_original_original. Solo tiene sentido con las mismas semillas y el mismo perfil.

El script añade backend/ (no app/services, que contiene statistics.py y ocultaría el
módulo estándar) a sys.path. No usa la red ni escribe nada salvo el archivo de --json.
Imprime números y limitaciones; no afirma que un método o una versión sea mejor.
"""

from __future__ import annotations

import argparse
import inspect
import json
import sys
import time
from collections import Counter
from collections.abc import Callable, Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.anomaly import detect_iqr, detect_isolation_forest, detect_zscore  # noqa: E402
from app.services.demo_generator import (  # noqa: E402
    PROFILES,
    build_ehde_payload,
    equipment_reading_ids,
    generate_dataset,
)
from app.services.ehde import analyze  # noqa: E402
from app.services.fusion import CLASSIFICATIONS, FUSION_RULES, FUSION_RULES_DESCRIPTION, NO_FINDING  # noqa: E402

# ============================================================
# Configuración documentada del experimento
# ============================================================

EXPERIMENT_NAME = "compare_detectors"
EXPERIMENT_VERSION = "1.1.0"

CALIBRATION_SEEDS: tuple[int, ...] = tuple(range(0, 10))
EVALUATION_SEEDS: tuple[int, ...] = tuple(range(100, 130))
# Las semillas de evaluación de la versión 1.0.0 sirvieron para diagnosticar el EHDE
# original: no son independientes para el EHDE corregido.
DIAGNOSIS_SEEDS: tuple[int, ...] = EVALUATION_SEEDS
HOLDOUT_SEEDS: tuple[int, ...] = tuple(range(130, 160))
assert not set(CALIBRATION_SEEDS) & set(EVALUATION_SEEDS), "Los conjuntos de semillas deben ser disjuntos"
assert not set(CALIBRATION_SEEDS) & set(HOLDOUT_SEEDS), "Los conjuntos de semillas deben ser disjuntos"
assert not set(EVALUATION_SEEDS) & set(HOLDOUT_SEEDS), "Los conjuntos de semillas deben ser disjuntos"
DEFAULT_SEEDS: tuple[int, ...] = HOLDOUT_SEEDS

DEFAULT_EXPERIMENT_PROFILE = "compact"

STATISTICAL_DETECTORS: Mapping[str, Callable[..., dict]] = {
    "zscore": detect_zscore,
    "iqr": detect_iqr,
    "isolation_forest": detect_isolation_forest,
}
STATISTICAL_METHODS: tuple[str, ...] = tuple(STATISTICAL_DETECTORS)

EHDE_VERSIONS: tuple[str, ...] = FUSION_RULES  # ("original", "corrected")
EVALUATION_RULES: tuple[str, ...] = ("original", "revised")
# Nombre de método → (versión de las reglas de fusión del EHDE, regla de evaluación)
EHDE_METHODS: Mapping[str, tuple[str, str]] = {
    f"ehde_{version}_{rule}": (version, rule) for version in EHDE_VERSIONS for rule in EVALUATION_RULES
}
METHODS: tuple[str, ...] = STATISTICAL_METHODS + tuple(EHDE_METHODS)

# warning_code con los que un detector estadístico no evalúa la serie
NOT_EVALUATED_WARNING_CODES: frozenset[str] = frozenset({"INSUFFICIENT_DATA", "EMPTY_SERIES", "INVALID_VALUES"})

# Clasificaciones del EHDE según la regla de evaluación
EHDE_NEGATIVE_CLASSIFICATION = NO_FINDING  # "normal"
EHDE_NOT_EVALUATED_CLASSIFICATION = "insufficient_information"
EHDE_PROBLEM_CLASSIFICATIONS: tuple[str, ...] = ("statistical_anomaly", "physical_deviation", "possible_inefficiency")
EHDE_INFORMATIVE_CLASSIFICATIONS: tuple[str, ...] = ("operating_regime_change",)
assert set(EHDE_PROBLEM_CLASSIFICATIONS) | set(EHDE_INFORMATIVE_CLASSIFICATIONS) | {
    EHDE_NEGATIVE_CLASSIFICATION, EHDE_NOT_EVALUATED_CLASSIFICATION
} == set(CLASSIFICATIONS), "Toda clasificación del EHDE debe tener un papel en la regla de evaluación revisada"
# Niveles de la salida del EHDE; las condiciones persistentes se informan a nivel de
# equipo ('equipment_conditions') y no entran en la evaluación por lectura.
EHDE_CLASSIFICATION_LEVELS: Mapping[str, tuple[str, ...]] = {
    "informative": EHDE_INFORMATIVE_CLASSIFICATIONS,
    "statistical_anomaly": ("statistical_anomaly",),
    "energy_problem": ("physical_deviation", "possible_inefficiency"),
}
_REVIEW_LEVELS = EHDE_CLASSIFICATION_LEVELS["statistical_anomaly"] + EHDE_CLASSIFICATION_LEVELS["energy_problem"]
assert set(_REVIEW_LEVELS) == set(EHDE_PROBLEM_CLASSIFICATIONS), "Los niveles deben cubrir las clasificaciones positivas"

GROUND_TRUTH_RULE = (
    "Positive = the reading's ground-truth category has requires_review=True "
    "(real energy/physical problems: excess_consumption, outlier, efficiency_loss). "
    "Negative = every other category, even if statistically unusual: normal, "
    "legitimate_variation (declared), regime_change (declared), maintenance_test "
    "(declared maintenance) and insufficient_data. The rule is read from "
    "ground_truth['categories'][code]['requires_review']; detectors never see labels."
)
EVALUATION_RULE_TEXT: Mapping[str, str] = {
    "original": (
        "EHDE positive if per_reading['classification'] is neither 'normal' nor "
        "'insufficient_information' (operating_regime_change counts as positive); "
        "'insufficient_information' readings are not evaluated. Rule of experiment v1.0.0."
    ),
    "revised": (
        "EHDE positive if per_reading['classification'] is statistical_anomaly, physical_deviation "
        "or possible_inefficiency; negative if 'normal' or 'operating_regime_change' (informative: "
        "the EHDE attributes the deviation to a declared regime); 'insufficient_information' "
        "readings are not evaluated."
    ),
}
EVALUATION_RULE_RATIONALE = (
    "The original rule scored as a 'problem' the classification with which the EHDE states that the "
    "declared context explains the deviation (operating_regime_change). The ground truth defines the "
    "declared categories (legitimate_variation, regime_change, maintenance_test) as explained by the "
    "context and not problems, so the original rule penalised the distinction Req 17.5 asks to measure. "
    "The revised rule scores only the classifications that report a deviation or an inefficiency. "
    "The statistical detectors are unaffected: they do not classify."
)
PREDICTION_RULES: Mapping[str, str] = {
    "zscore": "Positive if the reading index is in detect_zscore(...)['anomalies']; "
              "not evaluated if warning_code in INSUFFICIENT_DATA/EMPTY_SERIES/INVALID_VALUES.",
    "iqr": "Positive if the reading index is in detect_iqr(...)['anomalies']; "
           "not evaluated if warning_code in INSUFFICIENT_DATA/EMPTY_SERIES/INVALID_VALUES.",
    "isolation_forest": "Positive if the reading index is in detect_isolation_forest(...)['anomalies']; "
                        "not evaluated if warning_code in INSUFFICIENT_DATA/EMPTY_SERIES/INVALID_VALUES.",
    **{
        name: f"analyze(payload, rules='{version}'); evaluation rule '{rule}': {EVALUATION_RULE_TEXT[rule]}"
        for name, (version, rule) in EHDE_METHODS.items()
    },
}
METRIC_DEFINITIONS: Mapping[str, str] = {
    "precision": "TP / (TP + FP); None when TP + FP = 0 (no positive predictions).",
    "recall": "TP / (TP + FN); None when TP + FN = 0 (no actual positives).",
    "f1": "2*P*R / (P + R); None when precision or recall is None; 0.0 when P + R = 0.",
    "coverage": "n_evaluated / n_readings; None when there are no readings.",
    "fp_by_category": "Flagged readings of each negative ground-truth category (false positives).",
    "aggregation": "Confusion matrices are summed over seeds (and equipment for the total): micro-average.",
}
# Comparación → (método después, método antes, descripción)
COMPARISONS: Mapping[str, tuple[str, str, str]] = {
    "methodological_effect": (
        "ehde_original_revised", "ehde_original_original",
        "Original EHDE; revised evaluation rule minus original evaluation rule.",
    ),
    "algorithm_effect_rule_original": (
        "ehde_corrected_original", "ehde_original_original",
        "Original evaluation rule; corrected EHDE minus original EHDE.",
    ),
    "algorithm_effect_rule_revised": (
        "ehde_corrected_revised", "ehde_original_revised",
        "Revised evaluation rule; corrected EHDE minus original EHDE.",
    ),
    "combined_effect": (
        "ehde_corrected_revised", "ehde_original_original",
        "Corrected EHDE with the revised rule minus original EHDE with the original rule.",
    ),
}
CALIBRATION_NOTE = (
    "none: no parameter of any method was tuned on any seed set. The corrected EHDE rules reuse "
    "existing conventions (strict majority for a persistent condition with at least "
    "MIN_SAMPLES_BASELINE = 4 readings, robust Z threshold 3.5 for the efficiency baseline). "
    "Calibration seeds 0-9 remain unused."
)
LIMITATIONS: tuple[str, ...] = (
    "Synthetic data only: the generator's physical models and injected scenarios are "
    "hypotheses, not real measurements; results may not transfer to real installations.",
    "The corrected EHDE rules were designed after reading the original results on seeds 100-129 "
    "and the generator code that defines the scenarios. Seeds 100-129 are not independent for the "
    "corrected EHDE. Seeds 130-159 had not been run before the correction: they are independent of "
    "the results, not of the knowledge of the generator design.",
    "The ground-truth rule is a choice of this experiment: declared variations, declared "
    "regime changes and the maintenance test count as negatives. A different rule "
    "(e.g. any is_anomaly category as positive) would give different numbers.",
    "The revised evaluation rule counts operating_regime_change as negative: a real problem that "
    "coincided with a declared regime would be missed by it. The synthetic datasets place no "
    "positive reading under a declared regime, so this case is not measured.",
    "Persistent equipment conditions (corrected EHDE: low power factor in more than half of the "
    "readings) are reported at equipment level in 'equipment_conditions' and are not scored by "
    "this per-reading experiment.",
    "The efficiency criterion of the corrected EHDE compares each reading with the robust baseline "
    "of the same series: when the degradation covers a large part of the series the MAD grows and "
    "the median shifts, so sensitivity drops; the start of a gradual ramp is not flagged.",
    "Small sample: few equipment items per dataset and few positive readings per seed; "
    "per-equipment metrics rest on very few positives and no confidence intervals are computed.",
    "No method was calibrated: all use their function defaults. The EHDE receives declared "
    "context (schedule, operating state, events) that the statistical detectors do not.",
    "The EHDE runs the same statistical detectors internally, so the methods are not independent.",
    "Readings that a method cannot evaluate are excluded from its metrics; methods may "
    "therefore be evaluated on different numbers of readings (see coverage and n_not_evaluated).",
)

# ============================================================
# Métricas (función pura)
# ============================================================


def _as_label(value: Any, name: str, position: int) -> bool:
    """Etiqueta binaria: bool (de Python o numpy) o entero 0/1."""
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)) and int(value) in (0, 1):
        return bool(int(value))
    raise ValueError(f"{name}[{position}] debe ser booleano o 0/1, no {value!r}")


def compute_metrics(y_true: Sequence[Any], y_pred: Sequence[Any]) -> dict:
    """
    Matriz de confusión y métricas de una clasificación binaria.

    Args:
        y_true: Verdad fundamental por lectura (True/1 = positiva).
        y_pred: Predicción por lectura, alineada con y_true (True/1 = marcada).

    Returns:
        dict con tp, fp, tn, fn, n (= tp + fp + tn + fn), precision, recall y f1
        (float en [0, 1] o None si el denominador es 0, ver METRIC_DEFINITIONS) y
        'notes' (lista de textos que explican cada métrica no definida).

    Raises:
        ValueError: Si las longitudes difieren o una etiqueta no es booleana ni 0/1
    """
    truth = list(y_true)
    pred = list(y_pred)
    if len(truth) != len(pred):
        raise ValueError(f"y_true y y_pred tienen longitudes distintas: {len(truth)} != {len(pred)}")
    tp = fp = tn = fn = 0
    for position, (actual_raw, predicted_raw) in enumerate(zip(truth, pred)):
        actual = _as_label(actual_raw, "y_true", position)
        predicted = _as_label(predicted_raw, "y_pred", position)
        if actual and predicted:
            tp += 1
        elif predicted:
            fp += 1
        elif actual:
            fn += 1
        else:
            tn += 1

    notes: list[str] = []
    precision: float | None = None
    recall: float | None = None
    f1: float | None = None
    if tp + fp > 0:
        precision = tp / (tp + fp)
    else:
        notes.append("precision undefined (None): TP + FP = 0, no positive predictions")
    if tp + fn > 0:
        recall = tp / (tp + fn)
    else:
        notes.append("recall undefined (None): TP + FN = 0, no actual positives")
    if precision is not None and recall is not None:
        f1 = 0.0 if precision + recall == 0 else 2.0 * precision * recall / (precision + recall)
    else:
        notes.append("f1 undefined (None): precision or recall is undefined")
    return {
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "n": tp + fp + tn + fn,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "notes": notes,
    }


# ============================================================
# Parámetros (valores por defecto; nada se calibra)
# ============================================================


def _defaults(function: Callable[..., Any]) -> dict:
    """Parámetros con valor por defecto de una función, leídos de su firma."""
    return {
        name: parameter.default
        for name, parameter in inspect.signature(function).parameters.items()
        if parameter.default is not inspect.Parameter.empty
    }


def method_parameters() -> dict:
    """Parámetros efectivos de cada método: los valores por defecto de cada función."""
    parameters: dict[str, dict] = {name: _defaults(function) for name, function in STATISTICAL_DETECTORS.items()}
    for name, (version, rule) in EHDE_METHODS.items():
        parameters[name] = {
            "config": "default AnalysisConfig (request without 'config' or 'weights')",
            "fusion_rules": version,
            "evaluation_rule": rule,
        }
    return parameters


# ============================================================
# Predicciones por método (None = lectura no evaluada)
# ============================================================


def _run_statistical(method: str, values: Sequence[float]) -> tuple[list[bool | None], str | None]:
    """Predicción de un detector estadístico y motivo de no evaluación (warning_code) o None."""
    output = STATISTICAL_DETECTORS[method](list(values))
    code = output.get("warning_code")
    if code in NOT_EVALUATED_WARNING_CODES:
        return [None] * len(values), code
    flagged = {int(item["index"]) for item in output["anomalies"]}
    return [index in flagged for index in range(len(values))], None


def predict_statistical(method: str, values: Sequence[float]) -> list[bool | None]:
    """Predicción de un detector estadístico con sus parámetros por defecto."""
    return _run_statistical(method, values)[0]


def ehde_classifications(payload: Mapping[str, Any], version: str) -> list[str]:
    """per_reading['classification'] del EHDE completo con las reglas de fusión 'version'."""
    return list(analyze(payload, rules=version)["per_reading"]["classification"])


def ehde_positive(classification: str, rule: str) -> bool | None:
    """
    Predicción binaria de una clasificación del EHDE según la regla de evaluación.

    Returns:
        None si la lectura no se evalúa (insufficient_information); True o False en otro caso.

    Raises:
        ValueError: Clasificación o regla desconocidas
    """
    if classification not in CLASSIFICATIONS:
        raise ValueError(f"Clasificación del EHDE desconocida: {classification!r}")
    if classification == EHDE_NOT_EVALUATED_CLASSIFICATION:
        return None
    if rule == "original":
        return classification != EHDE_NEGATIVE_CLASSIFICATION
    if rule == "revised":
        return classification in EHDE_PROBLEM_CLASSIFICATIONS
    raise ValueError(f"Regla de evaluación desconocida: {rule!r}. Use una de: {', '.join(EVALUATION_RULES)}")


def predict_ehde(classifications: Sequence[str], rule: str) -> list[bool | None]:
    """Predicción del EHDE a partir de sus clasificaciones por lectura y la regla de evaluación."""
    return [ehde_positive(label, rule) for label in classifications]


def ground_truth_positive(dataset: Mapping[str, Any], reading_id: str) -> bool:
    """Regla de verdad fundamental: requires_review de la categoría de la lectura."""
    truth = dataset["ground_truth"]
    category = truth["labels"][reading_id]
    return bool(truth["categories"][category]["requires_review"])


def evaluate_equipment(dataset: Mapping[str, Any], equipment_id: str) -> dict:
    """
    Ejecuta todos los métodos sobre un equipo de un dataset.

    Returns:
        dict con 'reading_ids', 'categories', 'y_true' (GROUND_TRUTH_RULE),
        'predictions' {método: lista alineada de True/False/None (no evaluada)},
        'not_evaluated_reasons' {método: lista alineada de motivo o None} y
        'classifications' {versión del EHDE: clasificación por lectura}. Los detectores
        solo reciben build_ehde_payload (sin ground_truth).
    """
    payload = build_ehde_payload(dataset, equipment_id)
    reading_ids = equipment_reading_ids(dataset, equipment_id)
    n = len(reading_ids)
    values = [float(reading["measured_power_w"]) for reading in payload["readings"]]
    predictions: dict[str, list[bool | None]] = {}
    reasons: dict[str, list[str | None]] = {}
    for method in STATISTICAL_METHODS:
        predicted, reason = _run_statistical(method, values)
        predictions[method] = predicted
        reasons[method] = [reason if item is None else None for item in predicted]
    classifications = {version: ehde_classifications(payload, version) for version in EHDE_VERSIONS}
    for name, (version, rule) in EHDE_METHODS.items():
        predictions[name] = predict_ehde(classifications[version], rule)
        reasons[name] = [
            EHDE_NOT_EVALUATED_CLASSIFICATION if item is None else None for item in predictions[name]
        ]
    labels = dataset["ground_truth"]["labels"]
    assert all(len(items) == n for items in predictions.values()), "Predicciones desalineadas"
    return {
        "reading_ids": reading_ids,
        "categories": [labels[reading_id] for reading_id in reading_ids],
        "y_true": [ground_truth_positive(dataset, reading_id) for reading_id in reading_ids],
        "predictions": predictions,
        "not_evaluated_reasons": reasons,
        "classifications": classifications,
    }


# ============================================================
# Experimento
# ============================================================


class _Accumulator:
    """Lecturas evaluadas y no evaluadas, recuentos por categoría y clasificaciones de un ámbito."""

    def __init__(self) -> None:
        self.y_true: list[bool] = []
        self.y_pred: list[bool] = []
        self.n_readings = 0
        self.n_not_evaluated = 0
        self.not_evaluated_reasons: Counter = Counter()
        self.by_category: dict[str, dict[str, Any]] = {}
        self.classification_by_category: dict[str, Counter] = {}

    def add(
        self,
        actual: bool,
        predicted: bool | None,
        category: str,
        *,
        reason: str | None = None,
        classification: str | None = None,
    ) -> None:
        counts = self.by_category.setdefault(
            category, {"positive": bool(actual), "n_readings": 0, "n_evaluated": 0, "n_flagged": 0}
        )
        counts["n_readings"] += 1
        self.n_readings += 1
        if classification is not None:
            self.classification_by_category.setdefault(category, Counter())[classification] += 1
        if predicted is None:
            self.n_not_evaluated += 1
            self.not_evaluated_reasons[reason or "unknown"] += 1
            return
        counts["n_evaluated"] += 1
        counts["n_flagged"] += int(predicted)
        self.y_true.append(actual)
        self.y_pred.append(predicted)

    def report(self) -> dict:
        metrics = compute_metrics(self.y_true, self.y_pred)
        by_category = {code: dict(counts) for code, counts in sorted(self.by_category.items())}
        report = {
            **metrics,
            "n_readings": self.n_readings,
            "n_evaluated": metrics["n"],
            "n_not_evaluated": self.n_not_evaluated,
            "coverage": metrics["n"] / self.n_readings if self.n_readings else None,
            "not_evaluated_reasons": dict(sorted(self.not_evaluated_reasons.items())),
            "by_category": by_category,
            "fp_by_category": {
                code: counts["n_flagged"] for code, counts in by_category.items() if not counts["positive"]
            },
        }
        if self.classification_by_category:
            report["classification_by_category"] = {
                code: {name: counter[name] for name in CLASSIFICATIONS if counter[name]}
                for code, counter in sorted(self.classification_by_category.items())
            }
        return report


def parse_seeds(text: str) -> tuple[int, ...]:
    """
    Semillas desde texto: lista separada por comas de enteros o rangos inclusivos,
    p. ej. "100-129" o "0,3,5-7". Elimina duplicados conservando el orden.

    Raises:
        ValueError: Si el texto no tiene ese formato o queda vacío
    """
    seeds: list[int] = []
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            start_text, _, end_text = part.partition("-")
            start, end = int(start_text), int(end_text)
            if end < start:
                raise ValueError(f"Rango de semillas vacío: {part!r}")
            candidates: Iterable[int] = range(start, end + 1)
        else:
            candidates = (int(part),)
        for seed in candidates:
            if seed < 0:
                raise ValueError(f"Semilla negativa: {seed}")
            if seed not in seeds:
                seeds.append(seed)
    if not seeds:
        raise ValueError("No se indicó ninguna semilla")
    return tuple(seeds)


def _difference(after: Any, before: Any) -> Any:
    if after is None or before is None:
        return None
    return after - before


def compare_reports(after: Mapping[str, Any], before: Mapping[str, Any]) -> dict:
    """
    Diferencias 'after − before' entre dos informes de _Accumulator.report (mismo ámbito).

    Returns:
        dict con las diferencias de tp, fp, tn, fn, n_evaluated, n_not_evaluated,
        precision, recall y f1 (None si alguno de los dos valores es None) y
        'fp_by_category' (diferencia por categoría negativa).
    """
    keys = ("tp", "fp", "tn", "fn", "n_evaluated", "n_not_evaluated", "precision", "recall", "f1")
    deltas = {key: _difference(after.get(key), before.get(key)) for key in keys}
    categories = sorted(set(after.get("fp_by_category", {})) | set(before.get("fp_by_category", {})))
    deltas["fp_by_category"] = {
        code: after.get("fp_by_category", {}).get(code, 0) - before.get("fp_by_category", {}).get(code, 0)
        for code in categories
    }
    return deltas


def run_experiment(seeds: Sequence[int] = DEFAULT_SEEDS, profile: str = DEFAULT_EXPERIMENT_PROFILE) -> dict:
    """
    Ejecuta el experimento sobre las semillas y el perfil dados.

    Returns:
        dict serializable en JSON con la configuración (semillas, reglas, parámetros,
        limitaciones), 'methods' (por método, 'aggregate' y 'by_equipment' con las
        métricas de compute_metrics, cobertura, motivos de no evaluación, 'by_category',
        'fp_by_category' y, para el EHDE, 'classification_by_category') y
        'comparisons' (COMPARISONS, en total y por equipo).
    """
    seeds = tuple(int(seed) for seed in seeds)
    if not seeds:
        raise ValueError("Se necesita al menos una semilla")
    if profile not in PROFILES:
        raise ValueError(f"Perfil no admitido. Use uno de: {', '.join(PROFILES)}")

    totals = {method: _Accumulator() for method in METHODS}
    per_equipment: dict[str, dict[str, _Accumulator]] = {method: {} for method in METHODS}
    equipment_order: list[str] = []
    requires_review: dict[str, bool] = {}
    started = time.perf_counter()
    for seed in seeds:
        dataset = generate_dataset(seed, profile)
        for code, flags in dataset["ground_truth"]["categories"].items():
            requires_review[code] = bool(flags["requires_review"])
        for equipment in dataset["equipment"]:
            equipment_id = equipment["equipment_id"]
            if equipment_id not in equipment_order:
                equipment_order.append(equipment_id)
            evaluation = evaluate_equipment(dataset, equipment_id)
            for method in METHODS:
                scope = per_equipment[method].setdefault(equipment_id, _Accumulator())
                version = EHDE_METHODS[method][0] if method in EHDE_METHODS else None
                labels = evaluation["classifications"][version] if version else None
                for position, (actual, predicted, category) in enumerate(zip(
                    evaluation["y_true"], evaluation["predictions"][method], evaluation["categories"]
                )):
                    extra = {
                        "reason": evaluation["not_evaluated_reasons"][method][position],
                        "classification": None if labels is None else labels[position],
                    }
                    scope.add(actual, predicted, category, **extra)
                    totals[method].add(actual, predicted, category, **extra)
    elapsed = time.perf_counter() - started

    methods = {
        method: {
            "aggregate": totals[method].report(),
            "by_equipment": {
                equipment_id: per_equipment[method][equipment_id].report() for equipment_id in equipment_order
            },
        }
        for method in METHODS
    }
    comparisons = {
        name: {
            "after": after,
            "before": before,
            "description": description,
            "aggregate": compare_reports(methods[after]["aggregate"], methods[before]["aggregate"]),
            "by_equipment": {
                equipment_id: compare_reports(
                    methods[after]["by_equipment"][equipment_id], methods[before]["by_equipment"][equipment_id]
                )
                for equipment_id in equipment_order
            },
        }
        for name, (after, before, description) in COMPARISONS.items()
    }
    return {
        "experiment": EXPERIMENT_NAME,
        "version": EXPERIMENT_VERSION,
        "synthetic_data": True,
        "profile": profile,
        "seeds": list(seeds),
        "calibration_seeds": list(CALIBRATION_SEEDS),
        "evaluation_seeds": list(EVALUATION_SEEDS),
        "diagnosis_seeds": list(DIAGNOSIS_SEEDS),
        "holdout_seeds": list(HOLDOUT_SEEDS),
        "seeds_overlapping_calibration": sorted(set(seeds) & set(CALIBRATION_SEEDS)),
        "seeds_overlapping_diagnosis": sorted(set(seeds) & set(DIAGNOSIS_SEEDS)),
        "calibration": CALIBRATION_NOTE,
        "parameters": method_parameters(),
        "ground_truth_rule": GROUND_TRUTH_RULE,
        "positive_categories": sorted(code for code, flag in requires_review.items() if flag),
        "negative_categories": sorted(code for code, flag in requires_review.items() if not flag),
        "ehde_versions": {version: FUSION_RULES_DESCRIPTION[version] for version in EHDE_VERSIONS},
        "evaluation_rules": dict(EVALUATION_RULE_TEXT),
        "evaluation_rule_rationale": EVALUATION_RULE_RATIONALE,
        "ehde_classification_levels": {level: list(codes) for level, codes in EHDE_CLASSIFICATION_LEVELS.items()},
        "ehde_methods": {
            name: {"ehde_version": version, "evaluation_rule": rule} for name, (version, rule) in EHDE_METHODS.items()
        },
        "prediction_rules": dict(PREDICTION_RULES),
        "metric_definitions": dict(METRIC_DEFINITIONS),
        "methods": methods,
        "comparisons": comparisons,
        "elapsed_s": round(elapsed, 3),
        "limitations": list(LIMITATIONS),
    }


# ============================================================
# Comparación con una línea base guardada (versión 1.0.0)
# ============================================================

# Método de la versión 1.0.0 → método de esta versión con el mismo comportamiento
BASELINE_METHOD_MAP: Mapping[str, str] = {
    "zscore": "zscore",
    "iqr": "iqr",
    "isolation_forest": "isolation_forest",
    "ehde": "ehde_original_original",
}
BASELINE_KEYS: tuple[str, ...] = ("tp", "fp", "tn", "fn", "n_not_evaluated")


def check_baseline(results: Mapping[str, Any], baseline: Mapping[str, Any], path: str = "") -> dict:
    """
    Compara los recuentos de 'results' con los de un JSON de la versión 1.0.0.

    Returns:
        dict con 'path', 'same_seeds_and_profile' y 'rows' (una por método de
        BASELINE_METHOD_MAP: 'match' y los valores de BASELINE_KEYS en total y por equipo).
        'match' solo es significativo con las mismas semillas y el mismo perfil.
    """
    same = list(baseline.get("seeds") or []) == list(results["seeds"]) and baseline.get("profile") == results["profile"]
    rows = []
    for old_name, new_name in BASELINE_METHOD_MAP.items():
        old_block = (baseline.get("methods") or {}).get(old_name)
        new_block = results["methods"][new_name]
        if not isinstance(old_block, Mapping) or not isinstance(old_block.get("aggregate"), Mapping):
            rows.append({"baseline_method": old_name, "method": new_name, "match": None, "mismatches": ["missing"]})
            continue
        scopes = [("ALL", old_block["aggregate"], new_block["aggregate"])]
        for equipment_id, report in (old_block.get("by_equipment") or {}).items():
            scopes.append((equipment_id, report, new_block["by_equipment"].get(equipment_id) or {}))
        mismatches = [
            f"{scope}.{key}: baseline {old.get(key)} vs current {new.get(key)}"
            for scope, old, new in scopes
            for key in BASELINE_KEYS
            if old.get(key) != new.get(key)
        ]
        rows.append({
            "baseline_method": old_name,
            "method": new_name,
            "match": not mismatches,
            "mismatches": mismatches,
            "aggregate": {key: {"baseline": old_block["aggregate"].get(key), "current": new_block["aggregate"].get(key)}
                          for key in BASELINE_KEYS},
        })
    return {"path": path, "same_seeds_and_profile": same, "rows": rows}


# ============================================================
# Salida en texto plano
# ============================================================

_COLUMNS = ("scope", "n_eval", "n_not_eval", "coverage", "TP", "FP", "TN", "FN", "precision", "recall", "F1")
_DELTA_COLUMNS = ("scope", "dTP", "dFP", "dTN", "dFN", "dPrecision", "dRecall", "dF1")


def _fmt(value: float | None) -> str:
    return "None" if value is None else f"{value:.3f}"


def _fmt_delta(value: Any) -> str:
    if value is None:
        return "None"
    if isinstance(value, int):
        return f"{value:+d}"
    return f"{value:+.3f}"


def _metrics_row(scope: str, report: Mapping[str, Any]) -> tuple[str, ...]:
    return (
        scope,
        str(report["n_evaluated"]),
        str(report["n_not_evaluated"]),
        _fmt(report["coverage"]),
        str(report["tp"]),
        str(report["fp"]),
        str(report["tn"]),
        str(report["fn"]),
        _fmt(report["precision"]),
        _fmt(report["recall"]),
        _fmt(report["f1"]),
    )


def _delta_row(scope: str, deltas: Mapping[str, Any]) -> tuple[str, ...]:
    return (scope,) + tuple(_fmt_delta(deltas[key]) for key in ("tp", "fp", "tn", "fn", "precision", "recall", "f1"))


def _table(header: Sequence[str], rows: Sequence[Sequence[str]]) -> list[str]:
    widths = [max(len(str(cell)) for cell in column) for column in zip(header, *rows)]
    lines = ["  ".join(cell.ljust(width) for cell, width in zip(header, widths))]
    lines.append("  ".join("-" * width for width in widths))
    lines.extend("  ".join(cell.ljust(width) for cell, width in zip(row, widths)) for row in rows)
    return lines


def _category_cells(report_of: Callable[[str], Mapping[str, Any] | None], code: str) -> list[str]:
    """Celdas 'marcadas/evaluadas' de una categoría verdadera para cada método."""
    cells = []
    for method in METHODS:
        report = report_of(method)
        counts = None if report is None else report["by_category"].get(code)
        cells.append("-" if counts is None else f"{counts['n_flagged']}/{counts['n_evaluated']}")
    return cells


def format_report(results: Mapping[str, Any]) -> str:
    """Tablas en texto plano: métricas por método, categorías, clasificaciones del EHDE y comparaciones."""
    lines = [
        f"EXPERIMENT {results['experiment']} v{results['version']} (SYNTHETIC DATA)",
        f"profile: {results['profile']}",
        f"seeds evaluated ({len(results['seeds'])}): {results['seeds']}",
        f"calibration seeds (reserved, not used): {results['calibration_seeds']}",
        f"diagnosis seeds (v1.0.0 evaluation, used to diagnose the original EHDE): {results['diagnosis_seeds'][0]}-"
        f"{results['diagnosis_seeds'][-1]}",
        f"holdout seeds (final independent evaluation): {results['holdout_seeds'][0]}-{results['holdout_seeds'][-1]}",
        f"calibration: {results['calibration']}",
    ]
    if results["seeds_overlapping_calibration"]:
        lines.append(
            f"NOTE: these evaluated seeds belong to the calibration set: {results['seeds_overlapping_calibration']}"
        )
    if results["seeds_overlapping_diagnosis"]:
        lines.append(
            "NOTE: these evaluated seeds were used to diagnose the original EHDE; they are not independent "
            f"for the corrected EHDE: {results['seeds_overlapping_diagnosis']}"
        )
    lines += [
        "",
        "GROUND TRUTH RULE: " + results["ground_truth_rule"],
        f"positive categories: {results['positive_categories']}",
        f"negative categories: {results['negative_categories']}",
        "",
        "EHDE VERSIONS (fusion rules):",
    ]
    lines += [f"  {version}: {text}" for version, text in results["ehde_versions"].items()]
    lines.append("EVALUATION RULES (EHDE only):")
    lines += [f"  {rule}: {text}" for rule, text in results["evaluation_rules"].items()]
    lines.append("  rationale: " + results["evaluation_rule_rationale"])
    lines.append(
        "  EHDE output levels: "
        + "; ".join(f"{level} = {codes}" for level, codes in results["ehde_classification_levels"].items())
        + "; persistent equipment conditions are reported in 'equipment_conditions', outside this evaluation."
    )
    lines.append("PREDICTION RULES:")
    lines += [f"  {method}: {rule}" for method, rule in results["prediction_rules"].items()]
    lines.append("METRIC DEFINITIONS:")
    lines += [f"  {name}: {text}" for name, text in results["metric_definitions"].items()]

    methods = results["methods"]
    for method in METHODS:
        block = methods[method]
        parameters = ", ".join(f"{key}={value}" for key, value in results["parameters"][method].items())
        rows = [_metrics_row("ALL", block["aggregate"])]
        rows += [_metrics_row(equipment_id, report) for equipment_id, report in block["by_equipment"].items()]
        lines += ["", f"METHOD {method} ({parameters})"]
        lines += ["  " + line for line in _table(_COLUMNS, rows)]
        notes = block["aggregate"]["notes"]
        if notes:
            lines += [f"  note (ALL): {note}" for note in notes]
        reasons = block["aggregate"]["not_evaluated_reasons"]
        if reasons:
            lines.append("  not evaluated (ALL): " + ", ".join(f"{code}={count}" for code, count in reasons.items()))

    categories = sorted({code for method in METHODS for code in methods[method]["aggregate"]["by_category"]})
    lines += [
        "",
        "FLAGGED / EVALUATED READINGS BY GROUND-TRUTH CATEGORY (all seeds and equipment; "
        "in a negative category the flagged readings are false positives)",
    ]
    header = ("category", "positive") + METHODS
    rows = []
    for code in categories:
        cells = [code, "yes" if code in results["positive_categories"] else "no"]
        cells += _category_cells(lambda method: methods[method]["aggregate"], code)
        rows.append(tuple(cells))
    lines += ["  " + line for line in _table(header, rows)]

    equipment_ids = list(methods[METHODS[0]]["by_equipment"])
    lines += ["", "FLAGGED / EVALUATED READINGS BY EQUIPMENT AND GROUND-TRUTH CATEGORY"]
    header = ("equipment", "category", "positive") + METHODS
    rows = []
    for equipment_id in equipment_ids:
        codes = sorted({
            code for method in METHODS for code in methods[method]["by_equipment"][equipment_id]["by_category"]
        })
        for code in codes:
            cells = [equipment_id, code, "yes" if code in results["positive_categories"] else "no"]
            cells += _category_cells(lambda method, eq=equipment_id: methods[method]["by_equipment"][eq], code)
            rows.append(tuple(cells))
    lines += ["  " + line for line in _table(header, rows)]

    for version in EHDE_VERSIONS:
        name = f"ehde_{version}_{EVALUATION_RULES[0]}"
        lines += ["", f"EHDE CLASSIFICATIONS BY GROUND-TRUTH CATEGORY (fusion rules '{version}')"]
        header = ("equipment", "category") + CLASSIFICATIONS
        rows = []
        scopes = [("ALL", methods[name]["aggregate"])]
        scopes += list(methods[name]["by_equipment"].items())
        for scope, report in scopes:
            for code, counts in (report.get("classification_by_category") or {}).items():
                rows.append((scope, code) + tuple(str(counts.get(label, 0)) for label in CLASSIFICATIONS))
        lines += ["  " + line for line in _table(header, rows)]

    lines += ["", "COMPARISONS (after minus before; differences only, no conclusions)"]
    for name, comparison in results["comparisons"].items():
        lines.append(f"  {name}: {comparison['after']} - {comparison['before']}. {comparison['description']}")
        rows = [_delta_row("ALL", comparison["aggregate"])]
        rows += [_delta_row(equipment_id, deltas) for equipment_id, deltas in comparison["by_equipment"].items()]
        lines += ["    " + line for line in _table(_DELTA_COLUMNS, rows)]
        fp_deltas = comparison["aggregate"]["fp_by_category"]
        if fp_deltas:
            lines.append(
                "    dFP by negative category (ALL): "
                + ", ".join(f"{code}={_fmt_delta(delta)}" for code, delta in fp_deltas.items())
            )

    check = results.get("baseline_check")
    if check:
        lines += ["", f"BASELINE CHECK against {check['path']} (same seeds and profile: {check['same_seeds_and_profile']})"]
        for row in check["rows"]:
            status = "missing" if row["match"] is None else ("MATCH" if row["match"] else "MISMATCH")
            lines.append(f"  {row['baseline_method']} -> {row['method']}: {status}")
            for mismatch in row["mismatches"][:10]:
                lines.append(f"    {mismatch}")
        if not check["same_seeds_and_profile"]:
            lines.append("  NOTE: seeds or profile differ from the baseline file; the comparison is not meaningful.")

    lines += ["", f"elapsed: {results['elapsed_s']} s", "", "LIMITATIONS:"]
    lines += [f"  - {text}" for text in results["limitations"]]
    lines.append(
        "These numbers describe this synthetic experiment only; they do not establish that any method or "
        "version is better."
    )
    return "\n".join(lines)


# ============================================================
# Línea de órdenes
# ============================================================


def _seed_argument(text: str) -> tuple[int, ...]:
    try:
        return parse_seeds(text)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from error


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Compare zscore, iqr, isolation_forest and the EHDE (original and corrected fusion rules, "
            "original and revised evaluation rules) on synthetic demo datasets."
        ),
    )
    parser.add_argument(
        "--seeds",
        type=_seed_argument,
        default=DEFAULT_SEEDS,
        help="Seeds, e.g. '130-159' or '100,101,105-110'. Default: holdout seeds 130-159.",
    )
    parser.add_argument(
        "--profile",
        choices=PROFILES,
        default=DEFAULT_EXPERIMENT_PROFILE,
        help=f"Demo_Generator profile (default: {DEFAULT_EXPERIMENT_PROFILE}).",
    )
    parser.add_argument("--json", dest="json_path", type=Path, default=None, help="Write the results to this JSON file.")
    parser.add_argument(
        "--check-baseline",
        dest="baseline_path",
        type=Path,
        default=None,
        help="Read-only comparison with a results JSON of experiment v1.0.0 (e.g. resultados_baseline.json).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    baseline = None
    if args.baseline_path is not None:
        baseline = json.loads(args.baseline_path.read_text(encoding="utf-8"))
    results = run_experiment(args.seeds, args.profile)
    if baseline is not None:
        results["baseline_check"] = check_baseline(results, baseline, str(args.baseline_path))
    print(format_report(results))
    if args.json_path is not None:
        args.json_path.parent.mkdir(parents=True, exist_ok=True)
        args.json_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\nJSON written to {args.json_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
