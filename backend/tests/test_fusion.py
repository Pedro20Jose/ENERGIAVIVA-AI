"""
Pruebas del módulo de fusión del EHDE (Fusion_Module, app/services/fusion.py).

Cubre la normalización anclada al umbral de cada método (Req 8.1), los pesos como
hipótesis validadas y renormalizadas (Req 8.2), la evaluación de calidad de datos
(Req 8.3, 8.6), la clasificación única con su precedencia (Req 8.4, 7.3), el nivel
de evidencia (Req 8.5), la ausencia de fallas confirmadas (Req 8.7), la trazabilidad
(Req 8.8) y el recuento de métodos concordantes (Req 5.5), con ejemplos calculados a
mano y las Properties 5, 8, 9, 10 y 11 del diseño V7.

Las señales se construyen con los detectores y módulos reales (detect_zscore,
detect_iqr, detect_isolation_forest, robust_zscores, assess_reading y build_context).
"""

import math
from datetime import datetime, timedelta
from functools import lru_cache

import numpy as np
import pytest

from app.services.anomaly import detect_iqr, detect_isolation_forest, detect_zscore
from app.services.context import build_context
from app.services.fusion import (
    CLASSIFICATIONS,
    DEFAULT_PARAMS,
    DEFAULT_WEIGHTS,
    DETECTION_METHODS,
    EVIDENCE_LEVELS,
    FAMILIES,
    FINDING_CLASSIFICATIONS,
    NO_FINDING,
    NORMALIZATION_METHODS,
    PRECEDENCE_ORDER,
    QUALITY_LEVELS,
    REVIEW_NOTICE,
    assess_data_quality,
    fuse,
    normalize_score,
    resolve_weights,
)
from app.services.physics import assess_reading
from app.services.statistics import robust_zscores

START = datetime(2024, 1, 3, 0, 0, 0)  # miércoles
SPIKE_SERIES = [100.0] * 11 + [200.0]
SPIKE = 11

# |z| de detect_zscore (desviación poblacional) en una serie con n − 1 valores
# iguales y uno distinto: √(n − 1) para el distinto y 1/√(n − 1) para el resto.
Z_SPIKE = math.sqrt(11)
Z_OTHER = 1.0 / math.sqrt(11)
N_SPIKE = Z_SPIKE / (Z_SPIKE + 3.0)      # 0.52506...
N_OTHER = Z_OTHER / (Z_OTHER + 3.0)      # 0.09132...


# ============================================================
# Ayudantes: señales reales
# ============================================================

def _detectors(series, *, include=("zscore", "iqr", "robust_zscore", "isolation_forest"),
               zscore_threshold=3.0, iqr_multiplier=1.5, robust_threshold=3.5, contamination=0.05) -> dict:
    """Salidas reales de los detectores sobre la misma serie."""
    values = list(series)
    signals = {"readings": values}
    if "zscore" in include:
        signals["zscore"] = detect_zscore(values, threshold=zscore_threshold)
    if "iqr" in include:
        signals["iqr"] = detect_iqr(values, multiplier=iqr_multiplier)
    if "robust_zscore" in include:
        signals["robust_zscore"] = robust_zscores(values, threshold=robust_threshold)
    if "isolation_forest" in include:
        signals["isolation_forest"] = detect_isolation_forest(values, contamination=contamination)
    return signals


def _physics(series, nominal_w, *, limits=None, extra=None) -> list[dict]:
    """assess_reading por lectura, con 1 h de duración y campos extra opcionales por índice."""
    extra = extra or {}
    return [
        assess_reading(
            {"measured_power_w": value, "duration_h": 1.0, **extra.get(index, {})},
            {"nominal_power_w": nominal_w},
            limits,
        )
        for index, value in enumerate(series)
    ]


def _context(series, *, regimes=None, timestamps=None, schedule=None, events=None) -> dict:
    """build_context sobre las mismas lecturas (una por hora desde START si no se indican marcas)."""
    readings = []
    for index, value in enumerate(series):
        stamp = timestamps[index] if timestamps else (START + timedelta(hours=index)).isoformat()
        reading = {"timestamp": stamp, "power_w": value}
        if regimes is not None:
            reading["regime"] = regimes[index]
        readings.append(reading)
    equipment = {"equipment_id": "E1"}
    if schedule is not None:
        equipment["schedule"] = schedule
    return build_context(equipment=equipment, readings=readings, events=events)


def _family(result: dict, index: int, family: str) -> dict:
    return result["readings"][index]["families"][family]


# ============================================================
# normalize_score: ejemplos calculados a mano (Req 8.1)
# ============================================================

class TestNormalizeScoreExamples:
    """Cada transformación vale 0.5 exactamente en el umbral de su método"""

    @pytest.mark.parametrize("method, raw, params, expected", [
        ("zscore", 3.0, None, 0.5),                       # |z| = T
        ("zscore", 6.0, None, 6.0 / 9.0),                 # 6 / (6 + 3)
        ("zscore", 0.0, None, 0.0),
        ("robust_zscore", 3.5, None, 0.5),
        ("robust_zscore", 7.0, None, 7.0 / 10.5),
        ("iqr", 1.5, None, 0.5),                          # en la valla de Tukey
        ("iqr", 4.5, None, 4.5 / 6.0),
        ("iqr", 2.0, {"multiplier": 3.0}, 2.0 / 5.0),
        ("isolation_forest", 0.5, None, 0.5),             # s = 0.5, umbral del método original
        ("isolation_forest", 0.7, None, 0.7),             # con s* = 0.5, N = s
        ("isolation_forest", 0.3, {"threshold": 0.6}, 0.25),   # 0.5 × 0.3 / 0.6
        ("isolation_forest", 0.8, {"threshold": 0.6}, 0.75),   # 0.5 + 0.5 × 0.2 / 0.4
        ("physics_over_nominal", 1.1, None, 0.5),         # P = P_nominal × (1 + 0.10)
        ("physics_over_nominal", 1.3, None, 0.75),        # e = 0.3 → 0.3 / 0.4
        ("physics_over_nominal", 0.8, None, 0.0),         # por debajo de la nominal
        ("physics_over_nominal", 1.0, {"over_nominal_limit": 0.0}, 0.0),
        ("physics_over_nominal", 1.01, {"over_nominal_limit": 0.0}, 1.0),
        ("physics_power_factor", 0.1, None, 0.5),         # FP = 0.90 (umbral)
        ("physics_power_factor", 0.2, None, 0.5 + 0.5 * 0.1 / 0.9),  # FP = 0.80
        ("physics_power_factor", 0.05, None, 0.25),       # FP = 0.95
        ("physics_load_level", 0.15, None, 0.5),
        ("physics_load_level", 0.45, None, 0.75),
        ("physics_load_level", -0.3, None, 0.0),          # carga menor que la declarada
        ("context", 0.0, None, 0.0),
        ("context", 1.0, None, 1.0),
    ])
    def test_hand_computed_values(self, method, raw, params, expected):
        assert normalize_score(method, raw, params) == pytest.approx(expected, rel=1e-12, abs=1e-15)

    def test_threshold_anchor_is_exactly_one_half(self):
        """Ancla: N(umbral) = 0.5 para todo umbral no degenerado"""
        assert normalize_score("zscore", 2.5, {"threshold": 2.5}) == 0.5
        assert normalize_score("iqr", 3.0, {"multiplier": 3.0}) == 0.5
        assert normalize_score("isolation_forest", 0.62, {"threshold": 0.62}) == 0.5
        assert normalize_score("physics_load_level", 0.2, {"load_level_tolerance": 0.2}) == 0.5

    def test_isolation_forest_rejects_raw_detector_sign(self):
        """El 'score' de detect_isolation_forest es negativo: sin cambiar el signo se rechaza"""
        with pytest.raises(ValueError, match="cambie su signo"):
            normalize_score("isolation_forest", -0.62)

    @pytest.mark.parametrize("method, raw, params", [
        ("zscore", -1.0, None),                    # |z| no puede ser negativo
        ("zscore", float("nan"), None),
        ("iqr", float("inf"), None),
        ("zscore", 1.0, {"threshold": 0.0}),       # umbral degenerado
        ("isolation_forest", 0.5, {"threshold": 1.0}),
        ("physics_over_nominal", 1.2, {"over_nominal_limit": 1.5}),
        ("physics_power_factor", 1.2, None),       # 1 − FP fuera de [0, 1]
        ("context", 2.0, None),
        ("zscore", 1.0, {"umbral": 3.0}),          # parámetro desconocido
        ("desconocido", 1.0, None),
        (3.2, "zscore", None),                     # orden de argumentos invertido
    ])
    def test_invalid_inputs_raise(self, method, raw, params):
        with pytest.raises(ValueError):
            normalize_score(method, raw, params)


# ============================================================
# Pesos (Req 8.2)
# ============================================================

class TestWeights:
    def test_defaults_are_documented_hypotheses(self):
        assert resolve_weights() == dict(DEFAULT_WEIGHTS)
        assert set(DEFAULT_WEIGHTS) == set(FAMILIES)
        result = fuse(_detectors(SPIKE_SERIES, include=("zscore",)))
        assert result["weights"]["status"] == "hypothesis"
        assert "no parámetros validados" in result["weights"]["note"]

    def test_partial_override_keeps_defaults(self):
        weights = resolve_weights({"context": 0.0, "statistical": None})
        assert weights["context"] == 0.0
        assert weights["statistical"] == DEFAULT_WEIGHTS["statistical"]

    @pytest.mark.parametrize("weights", [
        {"statistics": 1.0},                        # familia desconocida
        {"physical": -0.1},
        {"physical": float("nan")},
        {"physical": float("inf")},
        {"physical": True},
        {"physical": "0.3"},
        {family: 0.0 for family in FAMILIES},       # ningún peso positivo
        [("physical", 1.0)],
    ])
    def test_invalid_weights_raise(self, weights):
        with pytest.raises(ValueError):
            resolve_weights(weights)

    def test_zero_weight_excludes_family_from_fusion(self):
        """Peso 0: la familia no puntúa ni clasifica; las demás se renormalizan"""
        signals = _detectors(SPIKE_SERIES, include=("zscore",))
        signals["physics"] = _physics(SPIKE_SERIES, 150.0)  # la punta supera la nominal + 10 %
        result = fuse(signals, weights={"physical": 0.0})
        spike = result["readings"][SPIKE]
        assert spike["families"]["physical"]["excluded_by_weight"] is True
        assert spike["families"]["physical"]["available"] is False
        assert spike["method_flags"]["physics"] is None
        assert spike["classification"] == "statistical_anomaly"
        assert spike["fused_score"] == pytest.approx(N_SPIKE, rel=1e-9)  # solo queda la estadística


# ============================================================
# Fusión: ejemplos calculados a mano (Req 8.4, 8.5, 8.8, 5.5, 7.3)
# ============================================================

class TestFuseHandComputed:
    def test_statistical_anomaly_single_family(self):
        """
        [100 × 11, 200] sin Isolation Forest ni contexto: solo Z-score es aplicable
        (IQR = 0 y MAD = 0). |z| = √11 en la punta → N = √11 / (√11 + 3) ≈ 0.525 > 0.5.
        Con la física (nominal 1000 W, N = 0) y pesos 0.30 / 0.35, la puntuación
        fusionada es 0.30 × N / 0.65.
        """
        signals = _detectors(SPIKE_SERIES, include=("zscore", "iqr", "robust_zscore"))
        signals["physics"] = _physics(SPIKE_SERIES, 1000.0)
        result = fuse(signals)
        spike = result["readings"][SPIKE]

        assert result["data_quality"]["methods"]["iqr"]["reason_code"] == "IQR_ZERO_SPREAD"
        assert result["data_quality"]["methods"]["robust_zscore"]["reason_code"] == "NO_VARIATION"
        assert _family(result, SPIKE, "statistical")["normalized_score"] == pytest.approx(N_SPIKE, rel=1e-9)
        assert _family(result, SPIKE, "physical")["normalized_score"] == 0.0
        assert spike["fused_score"] == pytest.approx(0.30 * N_SPIKE / 0.65, rel=1e-9)
        assert spike["classification"] == "statistical_anomaly"
        assert spike["concordant_families"] == ["statistical"]
        assert spike["evidence_level"] == "low"
        assert spike["evidence_downgrades"] == ["CONTEXT_AMBIGUOUS"]
        assert spike["method_flags"] == {
            "zscore": True, "iqr": None, "robust_zscore": None, "isolation_forest": None, "physics": False,
        }
        assert (spike["agreeing_methods"], spike["methods_evaluated"]) == (1, 2)
        assert spike["disagreement_index"] == 1.0
        assert spike["message"] == REVIEW_NOTICE

        other = result["readings"][0]
        assert _family(result, 0, "statistical")["normalized_score"] == pytest.approx(N_OTHER, rel=1e-9)
        assert other["fused_score"] == pytest.approx(0.30 * N_OTHER / 0.65, rel=1e-9)
        assert other["classification"] == NO_FINDING
        assert other["evidence_level"] is None
        assert other["disagreement_index"] == 0.0
        assert result["finding_indices"] == [SPIKE]
        assert result["overall"]["classification"] == "statistical_anomaly"
        assert result["overall"]["top_finding_index"] == SPIKE

    def test_contributions_trace_each_family(self):
        """Trazabilidad (Req 8.8): contribución = N × peso efectivo y su suma es la fusionada"""
        signals = _detectors(SPIKE_SERIES, include=("zscore",))
        signals["physics"] = _physics(SPIKE_SERIES, 1000.0)
        spike = fuse(signals)["readings"][SPIKE]
        factors = {factor["family"]: factor for factor in spike["contributing_factors"]}
        assert set(factors) == {"statistical", "physical"}
        assert factors["statistical"]["method"] == "zscore"
        assert factors["statistical"]["effective_weight"] == pytest.approx(0.30 / 0.65)
        assert factors["physical"]["effective_weight"] == pytest.approx(0.35 / 0.65)
        assert factors["statistical"]["contribution"] == pytest.approx(N_SPIKE * 0.30 / 0.65, rel=1e-9)
        assert sum(f["contribution"] for f in factors.values()) == pytest.approx(spike["fused_score"])
        assert spike["contributing_factors"][0]["family"] == "statistical"   # ordenadas por contribución
        assert "zscore" in factors["statistical"]["basis"]

    def test_physical_deviation_takes_precedence(self):
        """
        Nominal 150 W: la punta de 200 W da L = 4/3 > 1.1 → e = 1/3, N = (1/3)/(1/3 + 0.1)
        = 10/13. Con régimen declarado y constante (contexto no ambiguo, N = 0): dos
        familias concordantes (estadística y física) → evidencia medium.
        """
        signals = _detectors(SPIKE_SERIES, include=("zscore",))
        signals["physics"] = _physics(SPIKE_SERIES, 150.0)
        signals["context"] = _context(SPIKE_SERIES, regimes=["normal"] * 12)
        result = fuse(signals)
        spike = result["readings"][SPIKE]

        assert _family(result, SPIKE, "physical")["normalized_score"] == pytest.approx(10.0 / 13.0, rel=1e-9)
        assert _family(result, SPIKE, "physical")["method"] == "physics_over_nominal"
        assert _family(result, SPIKE, "context")["normalized_score"] == 0.0
        expected = (0.30 * N_SPIKE + 0.35 * 10.0 / 13.0 + 0.15 * 0.0) / 0.80
        assert spike["fused_score"] == pytest.approx(expected, rel=1e-9)
        assert spike["classification"] == "physical_deviation"
        assert spike["matched_rules"] == ["physical_deviation", "statistical_anomaly"]
        assert spike["concordant_families"] == ["statistical", "physical"]
        assert spike["evidence_level"] == "medium"
        assert spike["evidence_downgrades"] == []
        assert (spike["agreeing_methods"], spike["methods_evaluated"]) == (2, 2)
        assert spike["disagreement_index"] == 0.0
        assert spike["confirmed_fault"] is False
        assert spike["demonstrated_causes"] == []

    def test_declared_regime_change_is_not_a_statistical_anomaly(self):
        """Req 7.3: la desviación coincide con un régimen declarado distinto → operating_regime_change"""
        signals = _detectors(SPIKE_SERIES, include=("zscore",))
        signals["physics"] = _physics(SPIKE_SERIES, 1000.0)
        signals["context"] = _context(SPIKE_SERIES, regimes=["normal"] * 11 + ["high_load"])
        result = fuse(signals)
        spike = result["readings"][SPIKE]

        assert spike["classification"] == "operating_regime_change"
        assert spike["matched_rules"] == ["operating_regime_change", "statistical_anomaly"]
        assert spike["concordant_families"] == ["statistical", "context"]
        assert spike["evidence_level"] == "medium"
        assert _family(result, SPIKE, "context")["normalized_score"] == 1.0
        expected = (0.30 * N_SPIKE + 0.35 * 0.0 + 0.15 * 1.0) / 0.80
        assert spike["fused_score"] == pytest.approx(expected, rel=1e-9)
        assert result["readings"][0]["classification"] == NO_FINDING

    def test_regime_change_without_deviation_is_not_a_finding(self):
        """Un régimen distinto sin desviación medida no es un hallazgo"""
        series = [100.0, 101.0, 99.0, 100.0, 102.0, 98.0, 100.0, 101.0, 99.0, 100.0, 101.0, 100.0]
        signals = _detectors(series, include=("zscore",))
        signals["context"] = _context(series, regimes=["normal"] * 11 + ["night"])
        reading = fuse(signals)["readings"][11]
        assert reading["classification"] == NO_FINDING
        assert reading["families"]["context"]["flagged"] is True

    def test_off_hours_operation_is_possible_inefficiency(self):
        """
        Sin detectores: física (500 W de 1000 W, N = 0) y horario 8-18 h. La lectura de las
        23 h con el equipo en marcha da el indicador de contexto (N = 1):
        fusionada = 0.15 × 1 / (0.35 + 0.15) = 0.3.
        """
        series = [500.0] * 5
        stamps = [f"2024-01-03T{hour:02d}:00:00" for hour in (9, 10, 11, 12, 23)]
        signals = {
            "readings": series,
            "physics": _physics(series, 1000.0),
            "context": _context(series, timestamps=stamps, schedule={"start_hour": 8, "end_hour": 18}),
        }
        result = fuse(signals)
        late = result["readings"][4]
        assert late["classification"] == "possible_inefficiency"
        assert late["concordant_families"] == ["context"]
        assert late["evidence_level"] == "low"
        assert late["fused_score"] == pytest.approx(0.3)
        assert {"source": "context", "code": "off_hours_operation", "role": "classification_driver"} in late["indicators"]
        assert result["readings"][0]["classification"] == NO_FINDING

    def test_off_hours_while_in_standby_is_not_inefficiency(self):
        """Fuera de horario pero en reposo (20 W de 1000 W): no es operación fuera de horario"""
        series = [500.0, 500.0, 500.0, 500.0, 20.0]
        stamps = [f"2024-01-03T{hour:02d}:00:00" for hour in (9, 10, 11, 12, 23)]
        signals = {
            "readings": series,
            "physics": _physics(series, 1000.0),
            "context": _context(series, timestamps=stamps, schedule={"start_hour": 8, "end_hour": 18}),
        }
        late = fuse(signals)["readings"][4]
        assert late["classification"] == NO_FINDING
        assert any(item["role"] == "informational" for item in late["indicators"])

    def test_low_power_factor_is_possible_inefficiency(self):
        """FP = 800 / 1000 = 0.8 < 0.9 → N = 0.5 + 0.5 × 0.1 / 0.9 ≈ 0.556 (máximo de la física)"""
        series = [800.0]
        signals = {
            "readings": series,
            "physics": _physics(series, 1000.0, extra={0: {"active_power_w": 800.0, "apparent_power_va": 1000.0}}),
        }
        reading = fuse(signals)["readings"][0]
        assert reading["classification"] == "possible_inefficiency"
        assert reading["families"]["physical"]["method"] == "physics_power_factor"
        assert reading["fused_score"] == pytest.approx(0.5 + 0.5 * 0.1 / 0.9, rel=1e-9)
        assert reading["concordant_families"] == ["physical"]
        assert reading["evidence_level"] == "low"

    def test_over_nominal_within_limit_is_not_a_finding(self):
        """Req 6.6: 105 W sobre 100 W nominales (tolerancia 10 %) no es desviación física"""
        series = [105.0]
        reading = fuse({"readings": series, "physics": _physics(series, 100.0)})["readings"][0]
        assert reading["classification"] == NO_FINDING
        assert reading["families"]["physical"]["normalized_score"] == pytest.approx(0.05 / 0.15)
        assert reading["method_flags"]["physics"] is False

    def test_isolation_forest_sign_is_inverted(self):
        """El ML usa s = −score de detect_isolation_forest; con s* = 0.5, N = s"""
        series = [100.0, 102.0, 98.0, 101.0, 99.0, 103.0, 97.0, 100.0, 102.0, 98.0, 101.0, 99.0, 180.0]
        signals = _detectors(series)
        result = fuse(signals)
        for anomaly in signals["isolation_forest"]["anomalies"]:
            entry = _family(result, anomaly["index"], "machine_learning")["methods"][0]
            assert entry["detector_flag"] is True
            assert entry["raw_score"] == pytest.approx(-anomaly["score"])
            assert entry["normalized_score"] == pytest.approx(-anomaly["score"])

    def test_flags_and_normalized_scores_are_consistent(self):
        """Con escala no degenerada: el detector marca ⇔ su N > 0.5"""
        series = [100.0, 102.0, 98.0, 101.0, 99.0, 103.0, 97.0, 100.0, 102.0, 98.0, 101.0, 99.0, 180.0]
        result = fuse(_detectors(series, include=("zscore", "iqr", "robust_zscore")))
        for reading in result["readings"]:
            for entry in reading["families"]["statistical"]["methods"]:
                assert entry["detector_flag"] == (entry["normalized_score"] > 0.5), entry


# ============================================================
# Calidad de datos (Req 8.3, 8.6, 4.5, 7.4)
# ============================================================

class TestDataQuality:
    def test_sufficient_when_everything_is_available(self):
        series = [100.0 + (index % 5) for index in range(20)]
        signals = _detectors(series)
        signals["physics"] = _physics(series, 200.0)
        signals["context"] = _context(series, regimes=["normal"] * 20)
        quality = assess_data_quality(signals)
        assert quality["level"] == "sufficient", quality["flags"]
        assert quality["flags"] == []
        assert quality["applicable_methods"] == ["zscore", "iqr", "robust_zscore", "isolation_forest"]
        assert quality["available_families"] == list(FAMILIES)

    def test_empty_series_is_insufficient(self):
        quality = assess_data_quality({"readings": []})
        assert quality["level"] == "insufficient"
        assert quality["flags"][0]["code"] == "EMPTY_SERIES"
        result = fuse({"readings": []})
        assert result["readings"] == []
        assert result["overall"]["classification"] == "insufficient_information"
        assert result["overall"]["evidence_level"] == "insufficient"

    def test_three_readings_without_physics_are_insufficient(self):
        series = [100.0, 101.0, 180.0]
        quality = assess_data_quality(_detectors(series))
        assert quality["level"] == "insufficient"
        assert {flag["code"] for flag in quality["flags"]} >= {"METHOD_NOT_APPLICABLE", "NO_DETECTION_FAMILY"}
        assert all(not status["applicable"] for status in quality["methods"].values())

    def test_zscore_cannot_flag_with_ten_readings(self):
        """Con n = 10, |z| <= √9 = 3: Z-score (T = 3) no puede marcar nada → no aplicable"""
        series = [100.0] * 9 + [500.0]
        quality = assess_data_quality(_detectors(series, include=("zscore",)))
        assert quality["methods"]["zscore"]["reason_code"] == "ZSCORE_CANNOT_FLAG"

    def test_invalid_values_disable_series_methods(self):
        series = [100.0] * 11 + [float("nan")]
        signals = _detectors(series)
        signals["physics"] = _physics(series, 150.0)
        quality = assess_data_quality(signals)
        assert quality["invalid_values"] == 1
        assert quality["level"] == "limited"
        assert "INVALID_VALUES" in quality["reliability_issues"]
        assert not any(status["applicable"] for status in quality["methods"].values())
        result = fuse(signals, data_quality=quality)
        assert result["readings"][SPIKE]["classification"] == "insufficient_information"
        assert result["readings"][0]["classification"] == NO_FINDING

    def test_missing_context_is_reported_as_ambiguous(self):
        quality = assess_data_quality(_detectors(SPIKE_SERIES, include=("zscore",)))
        codes = {flag["code"] for flag in quality["flags"]}
        assert {"CONTEXT_NOT_PROVIDED", "CONTEXT_AMBIGUOUS"} <= codes
        assert quality["context_ambiguous"] is True

    def test_global_min_samples(self):
        signals = _detectors(SPIKE_SERIES, include=("zscore",))
        signals["min_samples"] = 20
        assert assess_data_quality(signals)["level"] == "insufficient"
        with pytest.raises(ValueError):
            assess_data_quality({**signals, "min_samples": 0})

    def test_caller_can_only_make_quality_more_conservative(self):
        signals = _detectors(SPIKE_SERIES, include=("zscore",))
        result = fuse(signals, data_quality={"level": "insufficient"})
        assert all(r["classification"] == "insufficient_information" for r in result["readings"])
        optimistic = fuse({"readings": [1.0, 2.0]}, data_quality={"level": "sufficient"})
        assert optimistic["data_quality"]["level"] == "insufficient"
        with pytest.raises(ValueError):
            fuse(signals, data_quality={"level": "excellent"})

    def test_inconsistent_signals_raise(self):
        signals = _detectors(SPIKE_SERIES, include=("zscore", "iqr"))
        with pytest.raises(ValueError):
            fuse({**signals, "readings": SPIKE_SERIES[:-1]})               # longitudes distintas
        with pytest.raises(ValueError):
            fuse({**signals, "zscore": signals["iqr"]})                    # salida de otro método
        with pytest.raises(ValueError):
            fuse({**signals, "physics": _physics(SPIKE_SERIES[:3], 100.0)})
        assert set(QUALITY_LEVELS) == {"insufficient", "limited", "sufficient"}


# ============================================================
# Pruebas de propiedad (sin Hypothesis: semillas fijas + NumPy)
# ============================================================

PROPERTY_SEEDS = range(100)
SAMPLES_PER_METHOD = 40


def _random_series(rng: np.random.Generator) -> list[float]:
    """Serie positiva con ruido, puntas, a veces un bloque constante y a veces un NaN."""
    mode = rng.random()
    if mode < 0.05:
        n = 0
    elif mode < 0.2:
        n = int(rng.integers(1, 11))
    else:
        n = int(rng.integers(11, 61))
    base = float(10.0 ** rng.uniform(1.0, 4.0))
    series = np.abs(base * (1.0 + rng.normal(0.0, 0.05, n)))
    if n and rng.random() < 0.6:
        count = min(n, int(rng.integers(1, n // 10 + 2)))
        spikes = rng.choice(n, size=count, replace=False)
        series[spikes] *= rng.uniform(1.5, 4.0, size=count)
    if n and rng.random() < 0.1:
        series[: max(1, (2 * n) // 3)] = base
    values = [float(value) for value in series]
    if n and rng.random() < 0.05:
        values[int(rng.integers(0, n))] = float("nan")
    return values


def _random_signals(rng: np.random.Generator) -> tuple[dict, dict | None]:
    """Señales reales con detectores, física y contexto presentes o ausentes al azar, y pesos."""
    series = _random_series(rng)
    n = len(series)
    include = tuple(m for m in ("zscore", "iqr", "robust_zscore", "isolation_forest") if rng.random() < 0.85)
    signals = _detectors(
        series,
        include=include,
        zscore_threshold=float(rng.uniform(2.0, 4.0)),
        iqr_multiplier=float(rng.uniform(1.0, 3.0)),
        robust_threshold=float(rng.uniform(2.5, 5.0)),
        contamination=float(rng.uniform(0.01, 0.2)),
    )
    finite = [value for value in series if math.isfinite(value)]
    reference = float(np.median(finite)) if finite else 100.0
    if rng.random() < 0.8:
        limits = None if rng.random() < 0.5 else {
            "over_nominal_limit": float(rng.choice([0.0, rng.uniform(0.0, 0.5)]))
        }
        extra = {}
        for index, value in enumerate(series):
            fields = {}
            if math.isfinite(value) and value > 0 and rng.random() < 0.3:
                fields.update(active_power_w=value, apparent_power_va=value / float(rng.uniform(0.6, 1.0)))
            if rng.random() < 0.3:
                fields["load_level"] = float(rng.uniform(0.0, 1.2))
            extra[index] = fields
        physics = _physics(series, reference * float(rng.uniform(0.6, 2.0)), limits=limits, extra=extra)
        for index in range(n):
            if rng.random() < 0.05:
                physics[index] = None
        signals["physics"] = physics
    if rng.random() < 0.7:
        regimes = None
        if rng.random() < 0.6:
            regimes = ["high_load" if rng.random() < 0.15 else "normal" for _ in range(n)]
        schedule = {"start_hour": 8, "end_hour": 18} if rng.random() < 0.5 else None
        events = None
        if n and rng.random() < 0.3:
            moment = START + timedelta(hours=int(rng.integers(0, n)))
            events = [{"timestamp": moment.isoformat(), "type": "maintenance", "description": "Revisión"}]
        signals["context"] = _context(series, regimes=regimes, schedule=schedule, events=events)
    if n and rng.random() < 0.1:
        signals["min_samples"] = int(rng.integers(1, 80))
    weights = None
    if rng.random() < 0.5:
        weights = {family: float(rng.choice([0.0, rng.uniform(0.0, 1.0)])) for family in FAMILIES}
        if not any(value > 0 for value in weights.values()):
            weights["statistical"] = 1.0
    return signals, weights


@lru_cache(maxsize=None)
def _random_case(seed: int) -> tuple[dict, dict]:
    """Caso aleatorio compartido por las Properties 5, 9, 10 y 11 (cada semilla se ajusta una vez)."""
    rng = np.random.default_rng(seed)
    signals, weights = _random_signals(rng)
    quality = assess_data_quality(signals)
    return quality, fuse(signals, weights=weights, data_quality=quality)


def _random_raws(rng: np.random.Generator, method: str, params: dict) -> list[float]:
    """Puntuaciones crudas en el dominio del método, con los extremos y el umbral incluidos."""
    if method in ("zscore", "robust_zscore", "iqr"):
        threshold = params["multiplier" if method == "iqr" else "threshold"]
        raws = list(10.0 ** rng.uniform(-6.0, 6.0, SAMPLES_PER_METHOD)) + [0.0, threshold]
    elif method == "physics_over_nominal":
        raws = list(10.0 ** rng.uniform(-3.0, 6.0, SAMPLES_PER_METHOD))
        raws += [0.0, 1.0, 1.0 + params["over_nominal_limit"]]
    elif method == "physics_load_level":
        raws = list(rng.uniform(-2.0, 2.0, SAMPLES_PER_METHOD)) + [0.0, params["load_level_tolerance"]]
    elif method == "isolation_forest":
        raws = list(rng.uniform(0.0, 1.0, SAMPLES_PER_METHOD)) + [0.0, 1.0, params["threshold"]]
    elif method == "physics_power_factor":
        raws = list(rng.uniform(0.0, 1.0, SAMPLES_PER_METHOD))
        raws += [0.0, 1.0, 1.0 - params["low_power_factor_threshold"]]
    else:
        raws = list(rng.uniform(0.0, 1.0, SAMPLES_PER_METHOD)) + [0.0, 1.0]
    return sorted(float(raw) for raw in raws)


def _random_params(rng: np.random.Generator, method: str) -> dict:
    """Parámetros válidos al azar, incluidas las fronteras admitidas (p. ej. tolerancia 0)."""
    if method in ("zscore", "robust_zscore"):
        return {"threshold": float(rng.uniform(0.1, 10.0))}
    if method == "iqr":
        return {"multiplier": float(rng.uniform(0.1, 5.0))}
    if method == "isolation_forest":
        return {"threshold": float(rng.uniform(0.01, 0.99))}
    if method == "context":
        return {}
    key = next(iter(DEFAULT_PARAMS[method]))
    return {key: float(rng.choice([0.0, rng.uniform(0.0, 1.0), 1.0]))}


# Feature: energiaviva-v7-competition, Property 8: Normalización de puntuaciones a escala común
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_8_normalized_scores_are_bounded_and_monotone(seed):
    """
    Para toda puntuación cruda de un método, normalize_score devuelve un valor en
    [0, 1] y es monótona no decreciente respecto a la puntuación cruda dentro de ese
    método, para umbrales al azar (incluidas las fronteras admitidas).

    **Validates: Requirements 8.1**
    """
    rng = np.random.default_rng(seed)
    for method in NORMALIZATION_METHODS:
        params = _random_params(rng, method)
        raws = _random_raws(rng, method, params)
        scores = [normalize_score(method, raw, params) for raw in raws]
        context = f"seed={seed}, method={method}, params={params}"
        assert all(isinstance(score, float) and 0.0 <= score <= 1.0 for score in scores), context
        for (raw_a, score_a), (raw_b, score_b) in zip(zip(raws, scores), zip(raws[1:], scores[1:])):
            assert score_a <= score_b, f"{context}: N({raw_a!r}) = {score_a!r} > N({raw_b!r}) = {score_b!r}"


# Feature: energiaviva-v7-competition, Property 5: El acuerdo entre métodos es un recuento, no una probabilidad
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_5_agreeing_methods_is_a_count(seed):
    """
    Para todo resultado de fuse, agreeing_methods es un entero (no bool ni float) con
    0 <= agreeing_methods <= methods_evaluated <= número de métodos de detección, y es
    exactamente el número de banderas True de los métodos evaluados.

    **Validates: Requirements 5.5**
    """
    _, result = _random_case(seed)
    for reading in result["readings"]:
        context = f"seed={seed}, lectura={reading['index']}"
        agreeing = reading["agreeing_methods"]
        flags = reading["method_flags"]
        assert type(agreeing) is int, context
        assert set(flags) == set(DETECTION_METHODS), context
        evaluated = [flag for flag in flags.values() if flag is not None]
        assert all(isinstance(flag, bool) for flag in evaluated), context
        assert 0 <= agreeing <= reading["methods_evaluated"] <= len(DETECTION_METHODS), context
        assert reading["methods_evaluated"] == len(evaluated), context
        assert agreeing == sum(evaluated) == len(reading["methods_flagging"]), context
        disagreement = reading["disagreement_index"]
        if reading["methods_evaluated"] < 2:
            assert disagreement is None, context
        else:
            assert 0.0 <= disagreement <= 1.0, context


# Feature: energiaviva-v7-competition, Property 9: Clasificación única y válida
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_9_single_valid_classification(seed):
    """
    Para todo Finding, classification pertenece al conjunto fijo de categorías y toma
    exactamente un valor: una sola cadena por lectura, la primera regla cumplida en el
    orden de precedencia, una de las cinco categorías del glosario si es hallazgo y
    'normal' (sin hallazgo) en otro caso.

    **Validates: Requirements 8.4**
    """
    _, result = _random_case(seed)
    readings = result["readings"]
    assert [reading["index"] for reading in readings] == list(range(len(readings))), f"seed={seed}"
    for reading in readings:
        classification = reading["classification"]
        context = f"seed={seed}, lectura={reading['index']}, clase={classification!r}"
        assert isinstance(classification, str) and classification in CLASSIFICATIONS, context
        assert reading["matched_rules"][0] == classification, context
        positions = [PRECEDENCE_ORDER.index(rule) for rule in reading["matched_rules"]]
        assert positions == sorted(set(positions)), context
        if reading["is_finding"]:
            assert classification in FINDING_CLASSIFICATIONS, context
            assert reading["evidence_level"] in EVIDENCE_LEVELS, context
        else:
            assert classification == NO_FINDING and reading["evidence_level"] is None, context
        assert (classification == "insufficient_information") == (reading["evidence_level"] == "insufficient"), context
    assert result["finding_indices"] == [r["index"] for r in readings if r["is_finding"]], f"seed={seed}"
    assert result["overall"]["classification"] in CLASSIFICATIONS, f"seed={seed}"
    assert sum(result["summary"]["classification_counts"].values()) == len(readings), f"seed={seed}"


def _random_insufficient_case(rng: np.random.Generator) -> tuple[dict, dict | None]:
    """Entradas con disponibilidad o calidad insuficiente, de cinco formas distintas."""
    mode = int(rng.integers(0, 5))
    if mode == 0:     # serie vacía
        return {**_detectors([]), "physics": [], "context": _context([])}, None
    if mode == 1:     # menos de 4 lecturas, sin física calculable (equipo sin nominal)
        series = [float(v) for v in rng.uniform(10.0, 1000.0, int(rng.integers(1, 4)))]
        physics = [assess_reading({"measured_power_w": v, "duration_h": 1.0}, {}) for v in series]
        return {**_detectors(series), "physics": physics if rng.random() < 0.5 else None}, None
    if mode == 2:     # todos los valores no finitos y sin física
        n = int(rng.integers(1, 30))
        series = [float(rng.choice([np.nan, np.inf, -np.inf])) for _ in range(n)]
        return _detectors(series), None
    series = [float(v) for v in rng.uniform(10.0, 1000.0, int(rng.integers(4, 25)))]
    signals = _detectors(series, include=("zscore", "iqr", "robust_zscore"))
    if mode == 3:     # menos lecturas válidas que el mínimo configurado
        signals["min_samples"] = len(series) + int(rng.integers(1, 20))
        return signals, None
    return signals, {"level": "insufficient"}  # mode 4: el llamador la declara insuficiente


# Feature: energiaviva-v7-competition, Property 10: Calidad insuficiente implica estado insuficiente
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_10_insufficient_quality_implies_insufficient_state(seed):
    """
    Para toda entrada cuya evaluación de disponibilidad o calidad de datos sea
    insuficiente, cada resultado tiene classification == insufficient_information y
    evidence_level == insufficient, sin puntuación fusionada; también el resultado de
    la serie ('overall'), incluso con una serie vacía. En los casos aleatorios
    generales, toda lectura sin familia de detección disponible es insuficiente.

    **Validates: Requirements 8.6**
    """
    rng = np.random.default_rng(seed)
    signals, caller_quality = _random_insufficient_case(rng)
    if caller_quality is None:
        assert assess_data_quality(signals)["level"] == "insufficient", f"seed={seed}"
    result = fuse(signals, data_quality=caller_quality)
    context = f"seed={seed}, n={len(signals.get('readings') or [])}"
    assert result["data_quality"]["level"] == "insufficient", context
    assert result["overall"]["classification"] == "insufficient_information", context
    assert result["overall"]["evidence_level"] == "insufficient", context
    for reading in result["readings"]:
        assert reading["classification"] == "insufficient_information", context
        assert reading["evidence_level"] == "insufficient", context
        assert reading["fused_score"] is None, context

    quality, general = _random_case(seed)
    for reading in general["readings"]:
        if quality["level"] == "insufficient" or not reading["reading_quality"]["detection_families"]:
            assert reading["classification"] == "insufficient_information", f"seed={seed}, {reading['index']}"
            assert reading["evidence_level"] == "insufficient", f"seed={seed}, {reading['index']}"


# Feature: energiaviva-v7-competition, Property 11: Sin causa demostrada sin evidencia independiente
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_11_no_demonstrated_cause_without_independent_evidence(seed):
    """
    Para todo Finding cuya evidencia proviene de una sola fuente (una familia
    concordante o ninguna), demonstrated_causes está vacía. Como el MVP no recibe
    evidencia independiente, además ninguna salida declara una falla confirmada:
    confirmed_fault es False en cada lectura y en la serie, y todo hallazgo
    concluyente usa el aviso de patrón inusual que requiere revisión técnica.

    **Validates: Requirements 8.7**
    """
    _, result = _random_case(seed)
    assert result["confirmed_fault"] is False and result["demonstrated_causes"] == [], f"seed={seed}"
    for reading in result["readings"]:
        context = f"seed={seed}, lectura={reading['index']}, clase={reading['classification']}"
        assert reading["confirmed_fault"] is False, context
        if reading["is_finding"] and len(reading["concordant_families"]) <= 1:
            assert reading["demonstrated_causes"] == [], context
        assert reading["demonstrated_causes"] == [], context
        if reading["is_finding"] and reading["classification"] != "insufficient_information":
            assert reading["message"] == REVIEW_NOTICE, context
            assert "requiere revisión técnica" in reading["message"], context
