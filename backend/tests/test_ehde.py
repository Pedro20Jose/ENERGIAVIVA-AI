"""
Pruebas del orquestador EHDE (app.services.ehde.analyze).

- Ejemplos: serie normal, outlier claro, sobrecarga física, cambio de régimen
  declarado, datos insuficientes, factor de potencia bajo, operación fuera de
  horario, confirmed_fault siempre False y textos bilingües.
- Property 3: comparación de métodos y desacuerdo correctos.
- Property 4: determinismo del análisis híbrido.

Las propiedades usan pytest.mark.parametrize con semillas fijas y
numpy.random.default_rng (>= 100 iteraciones), sin Hypothesis.
"""

from datetime import datetime, timedelta

import numpy as np
import pytest

from app.models.schemas_ehde import EhdeAnalyzeRequest
from app.services.anomaly import detect_iqr, detect_isolation_forest, detect_zscore
from app.services.ehde import COMPARED_METHODS, analyze
from app.services.statistics import robust_zscores

BASE_TIME = datetime(2026, 5, 4, 0, 0)  # lunes, sin zona horaria
STEADY_8 = [1000.0, 1004.0, 998.0, 1002.0, 996.0, 1001.0, 999.0, 1003.0]


# ============================================================
# Utilidades
# ============================================================

def _cycle(n: int, center: float) -> list[float]:
    """Serie estable de n lecturas que alterna center-5, center, center+5 (W)."""
    offsets = (-5.0, 0.0, 5.0)
    return [center + offsets[i % 3] for i in range(n)]


def _request(
    values,
    nominal_power_w,
    *,
    timestamps=None,
    states=None,
    extra=None,
    schedule=None,
    equipment_type="motor",
) -> dict:
    """Payload de EhdeAnalyzeRequest con lecturas horarias (duration_h = 1)."""
    if timestamps is None:
        timestamps = [BASE_TIME + timedelta(hours=i) for i in range(len(values))]
    readings = []
    for i, value in enumerate(values):
        reading = {
            "timestamp": timestamps[i].isoformat(),
            "measured_power_w": float(value),
            "duration_h": 1.0,
        }
        if states is not None:
            reading["operating_state"] = states[i]
        if extra is not None:
            reading.update(extra[i])
        readings.append(reading)
    equipment = {"equipment_id": "eq-1", "name": "Equipo de prueba", "type": equipment_type,
                 "nominal_power_w": float(nominal_power_w)}
    if schedule is not None:
        equipment["declared_schedule"] = schedule
    return {"readings": readings, "equipment": equipment}


def _bilingual(text) -> bool:
    return (
        isinstance(text, dict)
        and isinstance(text.get("es"), str) and text["es"].strip() != ""
        and isinstance(text.get("en"), str) and text["en"].strip() != ""
    )


def _assert_never_confirmed(result: dict) -> None:
    assert result["confirmed_fault"] is False
    assert result["demonstrated_causes"] == []
    for finding in result["findings"]:
        assert finding["confirmed_fault"] is False
        assert finding["demonstrated_causes"] == []


def _finding_covering(result: dict, index: int) -> dict | None:
    for finding in result["findings"]:
        if finding["period"]["start_index"] <= index <= finding["period"]["end_index"]:
            return finding
    return None


# ============================================================
# Ejemplos
# ============================================================

def test_steady_series_has_no_findings():
    result = analyze(_request(STEADY_8, 2000.0))
    assert result["status"] == "completed"
    assert result["overall"]["classification"] == "normal"
    assert result["findings"] == []
    assert result["summary"]["n_findings"] == 0
    assert result["per_reading"]["classification"] == ["normal"] * len(STEADY_8)
    _assert_never_confirmed(result)


def test_clear_outlier_is_statistical_anomaly():
    values = _cycle(20, 2000.0)
    values[10] = 4000.0  # 0.89 de la nominal: sin desviación física
    result = analyze(_request(values, 4500.0))
    assert result["status"] == "completed"
    assert result["per_reading"]["classification"][10] == "statistical_anomaly"
    finding = _finding_covering(result, 10)
    assert finding is not None
    assert finding["classification"] == "statistical_anomaly"
    assert finding["requires_technical_review"] is True
    assert finding["observed_value_w"] == 4000.0
    assert 10 in result["method_comparison"]["union_indices"]
    _assert_never_confirmed(result)


def test_overload_is_physical_deviation():
    values = _cycle(12, 800.0)
    values[6] = 1500.0  # +50 % sobre la nominal (tolerancia por defecto 10 %)
    result = analyze(_request(values, 1000.0))
    assert result["per_reading"]["classification"][6] == "physical_deviation"
    finding = _finding_covering(result, 6)
    assert finding is not None
    assert finding["classification"] == "physical_deviation"
    _assert_never_confirmed(result)


def test_declared_regime_change_is_not_statistical_anomaly():
    values = _cycle(20, 2000.0)
    states = ["normal"] * 20
    for i in (14, 15, 16):
        values[i] = 3500.0  # 0.78 de la nominal: sin desviación física
        states[i] = "high_load"
    result = analyze(_request(values, 4500.0, states=states))
    classifications = result["per_reading"]["classification"]
    for i in (14, 15, 16):
        assert classifications[i] == "operating_regime_change"
        finding = _finding_covering(result, i)
        assert finding is not None
        assert finding["classification"] == "operating_regime_change"
    assert all(
        finding["classification"] != "statistical_anomaly"
        or not (finding["period"]["start_index"] <= 16 and finding["period"]["end_index"] >= 14)
        for finding in result["findings"]
    )
    _assert_never_confirmed(result)


def test_too_few_readings_is_insufficient_information():
    result = analyze(_request([1000.0, 1010.0], 2000.0))
    assert result["status"] == "insufficient_information"
    assert result["overall"]["classification"] == "insufficient_information"
    assert result["data_quality"]["insufficient"] is True
    assert set(result["per_reading"]["classification"]) == {"insufficient_information"}
    for finding in result["findings"]:
        assert finding["classification"] == "insufficient_information"
        assert finding["requires_technical_review"] is False
    _assert_never_confirmed(result)


def test_occasional_low_power_factor_is_possible_inefficiency():
    """Factor de potencia bajo en una minoría de lecturas: posible ineficiencia en esas lecturas."""
    low = {2, 5}
    extra = [
        {"active_power_w": v, "apparent_power_va": v / (0.6 if i in low else 0.95)} for i, v in enumerate(STEADY_8)
    ]
    result = analyze(_request(STEADY_8, 2000.0, extra=extra))
    assert result["status"] == "completed"
    expected = ["possible_inefficiency" if i in low else "normal" for i in range(len(STEADY_8))]
    assert result["per_reading"]["classification"] == expected
    assert result["equipment_conditions"] == []
    _assert_never_confirmed(result)


def test_persistent_low_power_factor_is_an_equipment_condition():
    """
    Cambio intencionado (revisión de la tarea 12.1): un FP bajo en todas las lecturas es
    el estado habitual del equipo. Con las reglas corregidas no clasifica cada lectura,
    sino que se informa una vez a nivel de equipo; con las reglas "original" se
    reproduce el comportamiento anterior (posible ineficiencia en cada lectura).
    """
    extra = [{"active_power_w": v, "apparent_power_va": v / 0.6} for v in STEADY_8]  # FP = 0.6
    result = analyze(_request(STEADY_8, 2000.0, extra=extra))
    assert result["status"] == "completed"
    assert result["per_reading"]["classification"] == ["normal"] * len(STEADY_8)
    assert result["findings"] == []
    (condition,) = result["equipment_conditions"]
    assert condition["code"] == "PERSISTENT_LOW_POWER_FACTOR"
    assert condition["scope"] == "equipment"
    assert (condition["readings_evaluated"], condition["readings_affected"]) == (len(STEADY_8), len(STEADY_8))
    assert condition["median_power_factor"] == pytest.approx(0.6)
    assert condition["requires_technical_review"] is True and condition["confirmed_fault"] is False
    assert "PI_LOW_POWER_FACTOR" in {cause["code"] for cause in condition["possible_causes"]}
    assert "ACT_PF_COMPENSATION" in {action["code"] for action in condition["suggested_actions"]}
    assert _bilingual(condition["summary"]) and _bilingual(condition["label"])
    assert "equipment_conditions" in result["overall"]["summary"]["en"]
    _assert_never_confirmed(result)

    original = analyze(_request(STEADY_8, 2000.0, extra=extra), rules="original")
    assert original["per_reading"]["classification"] == ["possible_inefficiency"] * len(STEADY_8)
    assert original["overall"]["classification"] == "possible_inefficiency"
    assert original["equipment_conditions"] == []
    assert all(f["classification"] == "possible_inefficiency" for f in original["findings"])


def test_unknown_fusion_rules_raise():
    with pytest.raises(ValueError):
        analyze(_request(STEADY_8, 2000.0), rules="v0")


def test_operation_outside_declared_schedule_is_possible_inefficiency():
    hours = [10, 11, 12, 13, 22, 23, 24, 25]  # 4 dentro de 08–18 y 4 fuera (noche)
    timestamps = [BASE_TIME + timedelta(hours=h) for h in hours]
    schedule = {"start_hour": 8, "end_hour": 18}
    result = analyze(_request(STEADY_8, 2000.0, timestamps=timestamps, schedule=schedule))
    classifications = result["per_reading"]["classification"]
    assert classifications[:4] == ["normal"] * 4
    assert classifications[4:] == ["possible_inefficiency"] * 4
    finding = _finding_covering(result, 5)
    assert finding is not None
    assert finding["classification"] == "possible_inefficiency"
    _assert_never_confirmed(result)


def test_bilingual_texts_are_present():
    values = _cycle(20, 2000.0)
    values[10] = 4000.0
    result = analyze(_request(values, 4500.0))
    assert _bilingual(result["notice"])
    assert _bilingual(result["overall"]["summary"])
    assert _bilingual(result["overall"]["classification_label"])
    assert result["findings"]
    for finding in result["findings"]:
        assert _bilingual(finding["classification_label"])
        assert _bilingual(finding["notice"])
        assert _bilingual(finding["explanation"]["summary"])
        for reason in finding["explanation"]["reasons"]:
            assert _bilingual(reason["text"])
        for cause in finding["possible_causes"]:
            assert _bilingual(cause["text"])
        for action in finding["suggested_actions"]:
            assert _bilingual(action["text"])
        for limitation in finding["limitations"]:
            assert _bilingual(limitation["text"])


def test_dict_and_model_inputs_are_equivalent():
    payload = _request(STEADY_8, 2000.0)
    assert analyze(payload) == analyze(EhdeAnalyzeRequest.model_validate(payload))


# ============================================================
# Generador de series para las propiedades
# ============================================================

def _random_payload(seed: int) -> tuple[dict, list[float]]:
    """Serie corta (12–24 lecturas) con ruido y 0–2 outliers; contexto variable."""
    rng = np.random.default_rng(seed)
    n = int(rng.integers(12, 25))
    base = float(rng.uniform(500.0, 3000.0))
    values = base + rng.normal(0.0, base * 0.02, n)
    for index in rng.choice(n, size=int(rng.integers(0, 3)), replace=False):
        values[index] = base * float(rng.uniform(1.5, 3.0))
    values = [round(max(0.0, float(v)), 3) for v in values]
    nominal = round(base * float(rng.uniform(1.2, 3.0)), 3)
    states = None
    if rng.random() < 0.5:
        states = [str(rng.choice(["normal", "high_load"], p=[0.8, 0.2])) for _ in range(n)]
    schedule = {"start_hour": 6, "end_hour": 20} if rng.random() < 0.3 else None
    return _request(values, nominal, states=states, schedule=schedule), values


# ============================================================
# Property 3
# ============================================================

# Feature: energiaviva-v7-competition, Property 3: Comparación de métodos y desacuerdo correctos
# **Validates: Requirements 5.2, 5.3**
@pytest.mark.parametrize("seed", range(100))
def test_property_3_method_comparison_and_disagreement(seed):
    payload, values = _random_payload(seed)
    n = len(values)
    result = analyze(payload)
    comparison = result["method_comparison"]
    assert result["per_reading"]["measured_power_w"] == values

    # Índices de cada método, en [0, n), ordenados y sin repetir
    independent = {
        "zscore": detect_zscore(values),
        "iqr": detect_iqr(values),
        "robust_zscore": robust_zscores(values),
        "isolation_forest": detect_isolation_forest(values),
    }
    for name in COMPARED_METHODS:
        method = comparison["methods"][name]
        indices = method["flagged_indices"]
        assert all(isinstance(i, int) and 0 <= i < n for i in indices)
        assert indices == sorted(set(indices))
        assert method["n_flagged"] == len(indices)
        assert set(indices) == {a["index"] for a in independent[name]["anomalies"]}

    compared = comparison["compared_methods"]
    assert compared == [name for name in COMPARED_METHODS if comparison["methods"][name]["compared"]]
    sets = {name: set(comparison["methods"][name]["flagged_indices"]) for name in compared}
    union = set().union(*sets.values()) if sets else set()
    assert comparison["union_indices"] == sorted(union)
    assert comparison["comparable"] == (len(compared) >= 2)

    if len(compared) >= 2:
        intersection = set.intersection(*sets.values())
        assert comparison["agreement_indices"] == sorted(intersection)
        assert comparison["disagreement_indices"] == sorted(union - intersection)
    else:
        assert comparison["disagreement_indices"] == []
    assert comparison["has_disagreement"] == bool(comparison["disagreement_indices"])

    # Desacuerdo por pares = diferencia simétrica exacta
    expected_pairs = [(a, b) for i, a in enumerate(compared) for b in compared[i + 1:]]
    assert [tuple(pair["methods"]) for pair in comparison["pairwise"]] == expected_pairs
    for pair in comparison["pairwise"]:
        first, second = (sets[name] for name in pair["methods"])
        assert pair["symmetric_difference"] == sorted(first ^ second)
        assert pair["n"] == len(first ^ second)
        assert pair["only_first"] == sorted(first - second)
        assert pair["only_second"] == sorted(second - first)

    _assert_never_confirmed(result)


# ============================================================
# Property 4
# ============================================================

# Feature: energiaviva-v7-competition, Property 4: Determinismo del análisis híbrido
# **Validates: Requirements 5.4**
@pytest.mark.parametrize("seed", range(100))
def test_property_4_analysis_is_deterministic(seed):
    payload, _ = _random_payload(seed)
    first = analyze(payload)
    second = analyze(EhdeAnalyzeRequest.model_validate(payload).model_dump(mode="json"))
    assert first == second
    assert first["findings"] == second["findings"]
