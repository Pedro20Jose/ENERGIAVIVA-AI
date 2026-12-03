"""
Pruebas del experimento comparativo (backend/experiments/compare_detectors.py,
tarea 12.1, Req 17.3-17.7).

Cubre compute_metrics con ejemplos calculados a mano (incluidos los denominadores
cero), la Property 20 del diseño V7 (100 casos con pytest.mark.parametrize; cada
caso obtiene sus datos con numpy.random.default_rng y una semilla fija), la regla
de verdad fundamental, el análisis de --seeds y una prueba de humo del
experimento con una semilla y el perfil 'compact'.
"""

import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.demo_generator import CATEGORY_FLAGS, INSUFFICIENT_READINGS, MOTOR_ID, generate_dataset  # noqa: E402
from experiments.compare_detectors import (  # noqa: E402
    CALIBRATION_SEEDS,
    COMPARISONS,
    EHDE_METHODS,
    EVALUATION_SEEDS,
    HOLDOUT_SEEDS,
    METHODS,
    STATISTICAL_DETECTORS,
    check_baseline,
    compute_metrics,
    ehde_positive,
    ground_truth_positive,
    main,
    parse_seeds,
    run_experiment,
)

# ============================================================
# compute_metrics: ejemplos a mano
# ============================================================


def test_metrics_mixed_example():
    # pares (verdad, predicción): TP, TP, FP, TN, TN, TN, FN
    y_true = [1, 1, 0, 0, 0, 0, 1]
    y_pred = [1, 1, 1, 0, 0, 0, 0]
    result = compute_metrics(y_true, y_pred)
    assert (result["tp"], result["fp"], result["tn"], result["fn"], result["n"]) == (2, 1, 3, 1, 7)
    assert result["precision"] == pytest.approx(2 / 3)
    assert result["recall"] == pytest.approx(2 / 3)
    assert result["f1"] == pytest.approx(2 / 3)
    assert result["notes"] == []


def test_metrics_perfect_prediction():
    result = compute_metrics([True, False, True, False], [True, False, True, False])
    assert (result["tp"], result["fp"], result["tn"], result["fn"]) == (2, 0, 2, 0)
    assert result["precision"] == 1.0
    assert result["recall"] == 1.0
    assert result["f1"] == 1.0


def test_metrics_unequal_precision_and_recall():
    # TP=1, FP=3, FN=0 → P = 0.25, R = 1, F1 = 2·0.25·1 / 1.25 = 0.4
    result = compute_metrics([1, 0, 0, 0], [1, 1, 1, 1])
    assert result["precision"] == pytest.approx(0.25)
    assert result["recall"] == pytest.approx(1.0)
    assert result["f1"] == pytest.approx(0.4)


def test_metrics_no_positive_predictions_precision_is_none():
    # TP + FP = 0: precisión indefinida; recall = 0 / 2 = 0
    result = compute_metrics([1, 1, 0], [0, 0, 0])
    assert (result["tp"], result["fp"], result["tn"], result["fn"]) == (0, 0, 1, 2)
    assert result["precision"] is None
    assert result["recall"] == 0.0
    assert result["f1"] is None
    assert any("precision undefined" in note for note in result["notes"])
    assert any("f1 undefined" in note for note in result["notes"])


def test_metrics_no_actual_positives_recall_is_none():
    # TP + FN = 0: recall indefinido; precisión = 0 / 1 = 0
    result = compute_metrics([0, 0, 0], [1, 0, 0])
    assert result["precision"] == 0.0
    assert result["recall"] is None
    assert result["f1"] is None
    assert any("recall undefined" in note for note in result["notes"])


def test_metrics_all_negative_both_undefined():
    result = compute_metrics([0, 0], [0, 0])
    assert (result["tn"], result["n"]) == (2, 2)
    assert result["precision"] is None and result["recall"] is None and result["f1"] is None


def test_metrics_zero_precision_and_recall_gives_zero_f1():
    # TP = 0 con FP > 0 y FN > 0: P = R = 0 definidos ⇒ F1 = 0.0 (no None)
    result = compute_metrics([1, 0], [0, 1])
    assert result["precision"] == 0.0
    assert result["recall"] == 0.0
    assert result["f1"] == 0.0


def test_metrics_empty_input():
    result = compute_metrics([], [])
    assert result["n"] == 0
    assert result["precision"] is None and result["recall"] is None and result["f1"] is None


def test_metrics_accepts_numpy_booleans():
    result = compute_metrics(np.array([True, False]), np.array([True, True]))
    assert (result["tp"], result["fp"]) == (1, 1)


@pytest.mark.parametrize(
    "y_true, y_pred",
    [([1, 0], [1]), ([2], [1]), ([1], ["yes"]), ([0.5], [1])],
)
def test_metrics_rejects_invalid_input(y_true, y_pred):
    with pytest.raises(ValueError):
        compute_metrics(y_true, y_pred)


# ============================================================
# Property 20: métricas de evaluación bien definidas
# ============================================================

# Feature: energiaviva-v7-competition, Property 20
# Para toda matriz de confusión, TP + FP + TN + FN == N y, cuando están definidas,
# precision, recall y F1 pertenecen a [0, 1]; F1 es coherente con precisión y recall.
# **Validates: Requirements 17.3**
PROPERTY_20_SEED = 20_260_520
PROPERTY_20_CASES = 100
# Probabilidades de positivo: incluye 0 y 1 para cubrir los denominadores cero
_PROBABILITIES = (0.0, 0.1, 0.5, 0.9, 1.0)


@pytest.mark.parametrize("case", range(PROPERTY_20_CASES))
def test_property_20_metrics_well_defined(case):
    rng = np.random.default_rng([PROPERTY_20_SEED, case])
    n = int(rng.integers(0, 61))
    p_true = float(rng.choice(_PROBABILITIES)) if rng.random() < 0.5 else float(rng.random())
    p_pred = float(rng.choice(_PROBABILITIES)) if rng.random() < 0.5 else float(rng.random())
    y_true = rng.random(n) < p_true
    y_pred = rng.random(n) < p_pred

    result = compute_metrics(y_true.tolist(), y_pred.tolist())
    tp, fp, tn, fn = result["tp"], result["fp"], result["tn"], result["fn"]

    # Partición completa y recuentos independientes con numpy
    assert tp + fp + tn + fn == result["n"] == n
    assert tp == int(np.sum(y_true & y_pred))
    assert fp == int(np.sum(~y_true & y_pred))
    assert fn == int(np.sum(y_true & ~y_pred))
    assert tn == int(np.sum(~y_true & ~y_pred))

    precision, recall, f1 = result["precision"], result["recall"], result["f1"]
    # None exactamente cuando el denominador es 0
    assert (precision is None) == (tp + fp == 0)
    assert (recall is None) == (tp + fn == 0)
    assert (f1 is None) == (precision is None or recall is None)
    for value in (precision, recall, f1):
        assert value is None or (math.isfinite(value) and 0.0 <= value <= 1.0)

    if precision is not None:
        assert precision == pytest.approx(tp / (tp + fp))
    if recall is not None:
        assert recall == pytest.approx(tp / (tp + fn))
    if f1 is not None:
        expected = 0.0 if precision + recall == 0 else 2 * precision * recall / (precision + recall)
        assert f1 == pytest.approx(expected)
        assert f1 == pytest.approx(2 * tp / (2 * tp + fp + fn))
        # media armónica: entre el mínimo y el máximo de precisión y recall
        assert min(precision, recall) - 1e-12 <= f1 <= max(precision, recall) + 1e-12


# ============================================================
# Configuración del experimento
# ============================================================


def test_seed_sets_are_disjoint():
    assert CALIBRATION_SEEDS and EVALUATION_SEEDS
    assert not set(CALIBRATION_SEEDS) & set(EVALUATION_SEEDS)


def test_parse_seeds():
    assert parse_seeds("100-103") == (100, 101, 102, 103)
    assert parse_seeds("5, 0-2,1") == (5, 0, 1, 2)
    for text in ("", "3-1", "a", "-1"):
        with pytest.raises(ValueError):
            parse_seeds(text)


def test_ground_truth_rule_uses_requires_review():
    dataset = generate_dataset(EVALUATION_SEEDS[0], "compact")
    labels = dataset["ground_truth"]["labels"]
    for reading_id, category in labels.items():
        assert ground_truth_positive(dataset, reading_id) is bool(CATEGORY_FLAGS[category]["requires_review"])
    positives = {code for code, flags in CATEGORY_FLAGS.items() if flags["requires_review"]}
    assert positives == {"excess_consumption", "outlier", "efficiency_loss"}
    # las anomalías estadísticas explicadas por el contexto son negativas (Req 17.5)
    for code in ("legitimate_variation", "regime_change", "maintenance_test"):
        assert CATEGORY_FLAGS[code]["is_anomaly"] and not CATEGORY_FLAGS[code]["requires_review"]


# ============================================================
# Prueba de humo: una semilla, perfil compact, salida JSON
# ============================================================


def test_experiment_smoke_one_seed(tmp_path, capsys):
    seed = EVALUATION_SEEDS[0]
    json_path = tmp_path / "results.json"
    assert main(["--seeds", str(seed), "--profile", "compact", "--json", str(json_path)]) == 0

    printed = capsys.readouterr().out
    assert "GROUND TRUTH RULE" in printed and "LIMITATIONS" in printed
    for method in METHODS:
        assert f"METHOD {method}" in printed

    results = json.loads(json_path.read_text(encoding="utf-8"))
    assert results["seeds"] == [seed]
    assert results["profile"] == "compact"
    assert results["seeds_overlapping_calibration"] == []
    assert results["positive_categories"] == ["efficiency_loss", "excess_consumption", "outlier"]

    dataset = generate_dataset(seed, "compact")
    n_readings = len(dataset["readings"])
    n_positive = sum(ground_truth_positive(dataset, reading["reading_id"]) for reading in dataset["readings"])
    assert n_positive > 0
    equipment_ids = [item["equipment_id"] for item in dataset["equipment"]]
    for method in METHODS:
        block = results["methods"][method]
        aggregate = block["aggregate"]
        assert aggregate["tp"] + aggregate["fp"] + aggregate["tn"] + aggregate["fn"] == aggregate["n_evaluated"]
        assert aggregate["n_evaluated"] + aggregate["n_not_evaluated"] == n_readings
        assert list(block["by_equipment"]) == equipment_ids
        for key in ("tp", "fp", "tn", "fn", "n_evaluated", "n_not_evaluated"):
            assert sum(report[key] for report in block["by_equipment"].values()) == aggregate[key]
        for value in (aggregate["precision"], aggregate["recall"], aggregate["f1"]):
            assert value is None or 0.0 <= value <= 1.0
    # el motor tiene menos lecturas que el mínimo de los detectores estadísticos
    for method in STATISTICAL_DETECTORS:
        motor = results["methods"][method]["by_equipment"][MOTOR_ID]
        assert motor["n_not_evaluated"] == INSUFFICIENT_READINGS
        assert motor["n_evaluated"] == 0


# ============================================================
# Revisión científica (tarea 12.1): reglas de evaluación, versiones y comparaciones
# ============================================================


def test_holdout_seeds_are_disjoint_from_the_other_sets():
    assert HOLDOUT_SEEDS == tuple(range(130, 160))
    assert not set(HOLDOUT_SEEDS) & (set(CALIBRATION_SEEDS) | set(EVALUATION_SEEDS))


@pytest.mark.parametrize(
    "classification, original, revised",
    [
        ("normal", False, False),
        ("statistical_anomaly", True, True),
        ("physical_deviation", True, True),
        ("possible_inefficiency", True, True),
        # Informativa: la desviación se atribuye a un régimen declarado
        ("operating_regime_change", True, False),
        ("insufficient_information", None, None),
    ],
)
def test_ehde_evaluation_rules(classification, original, revised):
    assert ehde_positive(classification, "original") is original
    assert ehde_positive(classification, "revised") is revised


def test_ehde_evaluation_rules_reject_unknown_values():
    with pytest.raises(ValueError):
        ehde_positive("unknown_class", "revised")
    with pytest.raises(ValueError):
        ehde_positive("normal", "strict")


def test_ehde_methods_cover_both_versions_and_rules():
    assert set(EHDE_METHODS.values()) == {
        ("original", "original"), ("original", "revised"), ("corrected", "original"), ("corrected", "revised"),
    }
    assert set(EHDE_METHODS) <= set(METHODS)
    for after, before, _ in COMPARISONS.values():
        assert after in EHDE_METHODS and before in EHDE_METHODS


def test_comparisons_and_rule_invariants_one_seed():
    """Diferencias coherentes con las matrices y la regla revisada nunca añade positivos."""
    results = run_experiment((EVALUATION_SEEDS[0],), "compact")
    methods = results["methods"]
    for name, comparison in results["comparisons"].items():
        after = methods[comparison["after"]]["aggregate"]
        before = methods[comparison["before"]]["aggregate"]
        for key in ("tp", "fp", "tn", "fn"):
            assert comparison["aggregate"][key] == after[key] - before[key], (name, key)
    for version in ("original", "corrected"):
        original = methods[f"ehde_{version}_original"]["aggregate"]
        revised = methods[f"ehde_{version}_revised"]["aggregate"]
        # Mismas clasificaciones: mismas lecturas evaluadas y mismos positivos reales
        assert original["n_evaluated"] == revised["n_evaluated"]
        assert original["tp"] + original["fn"] == revised["tp"] + revised["fn"]
        # Los positivos de la regla revisada son un subconjunto de los de la original
        assert revised["tp"] <= original["tp"] and revised["fp"] <= original["fp"]
        assert original["classification_by_category"] == revised["classification_by_category"]
    for method in METHODS:
        aggregate = methods[method]["aggregate"]
        assert aggregate["coverage"] == pytest.approx(aggregate["n_evaluated"] / aggregate["n_readings"])
        assert set(aggregate["fp_by_category"]) <= set(results["negative_categories"])
        assert sum(aggregate["fp_by_category"].values()) == aggregate["fp"]


def test_check_baseline_compares_counts():
    report = {"tp": 1, "fp": 2, "tn": 3, "fn": 4, "n_not_evaluated": 0}
    results = {
        "seeds": [100],
        "profile": "compact",
        "methods": {
            name: {"aggregate": dict(report), "by_equipment": {"eq": dict(report)}}
            for name in ("zscore", "iqr", "isolation_forest", "ehde_original_original")
        },
    }
    baseline = {
        "seeds": [100],
        "profile": "compact",
        "methods": {
            name: {"aggregate": dict(report), "by_equipment": {"eq": dict(report)}}
            for name in ("zscore", "iqr", "isolation_forest", "ehde")
        },
    }
    baseline["methods"]["ehde"]["by_equipment"]["eq"]["fp"] = 5
    check = check_baseline(results, baseline, "baseline.json")
    assert check["same_seeds_and_profile"] is True
    status = {row["baseline_method"]: row["match"] for row in check["rows"]}
    assert status == {"zscore": True, "iqr": True, "isolation_forest": True, "ehde": False}
    assert check_baseline(results, {**baseline, "seeds": [101]})["same_seeds_and_profile"] is False
