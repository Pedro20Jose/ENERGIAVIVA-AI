"""
Pruebas del módulo estadístico (Statistics_Module).
Verifica media, mediana, desviación estándar, MAD, Z robusto, tendencia y línea
base (Req 4.1-4.3), la reutilización de detect_zscore/detect_iqr (Req 4.4), los
indicadores sin excepción para series vacías, insuficientes o no finitas
(Req 4.5, 4.6) y la Property 2 del diseño V7 (estadísticos finitos y bien formados).
"""

import math

import numpy as np
import pytest

import app.services.statistics as statistics_module
from app.services.anomaly import detect_iqr, detect_zscore
from app.services.statistics import (
    MAD_CONSISTENCY_CONSTANT,
    MIN_SAMPLES_BASELINE,
    MIN_SAMPLES_ROBUST_Z,
    MIN_SAMPLES_TREND,
    ROBUST_Z_THRESHOLD,
    baseline,
    detect_zscore_iqr,
    robust_zscores,
    summarize,
    trend_slope,
)

# Un valor extremo en el índice 6: mediana 11 y MAD 1
SERIES_WITH_OUTLIER = [10.0, 11.0, 12.0, 11.0, 10.0, 11.0, 100.0]
# Más de la mitad de las lecturas son idénticas: MAD = 0
MOSTLY_CONSTANT_SERIES = [5.0] * 6 + [9.0]

# Estimadores que cada función deja en None cuando no calcula
NOT_COMPUTED_FIELDS = {
    summarize: ("mean", "median", "std", "mad"),
    robust_zscores: ("median", "mad"),
    trend_slope: ("slope", "intercept"),
    baseline: ("center", "spread", "expected_low", "expected_high"),
}
ESTIMATORS = list(NOT_COMPUTED_FIELDS)
ESTIMATOR_IDS = [estimator.__name__ for estimator in ESTIMATORS]
INVALID_VALUES = [float("nan"), float("inf"), float("-inf"), None]


def _assert_not_computed(result: dict, estimator) -> None:
    """Comprueba que no se calculó ningún estimador (Req 4.6: nada sobre datos corruptos)."""
    for field in NOT_COMPUTED_FIELDS[estimator]:
        assert result[field] is None, field
    assert result.get("scores", []) == []
    assert result.get("anomalies", []) == []


class TestSummarize:
    """Pruebas de summarize: media, mediana, std poblacional y MAD = mediana(|x − mediana|)"""

    def test_known_values(self):
        """Caso (Req 4.1): [1, 2, 3, 4, 100] → media 22, mediana 3, std √1522, MAD 1"""
        result = summarize([1, 2, 3, 4, 100])
        assert result["warning_code"] is None
        assert result["n"] == 5
        assert result["mean"] == pytest.approx(22.0)
        assert result["median"] == 3.0
        assert result["std"] == pytest.approx(math.sqrt(1522))
        assert result["mad"] == 1.0

    def test_single_reading_is_well_defined(self):
        """Caso límite: una lectura → media = mediana = valor y std = MAD = 0"""
        result = summarize([42.0])
        assert result["warning_code"] is None
        assert [result[key] for key in ("mean", "median", "std", "mad")] == [42.0, 42.0, 0.0, 0.0]

    def test_numeric_overflow_returns_indicator(self):
        """Caso límite: valores finitos cuyo cuadrado desborda float64 → indicador, nunca inf/NaN"""
        result = summarize([1e308, -1e308])
        assert result["warning_code"] == "NUMERIC_OVERFLOW"
        _assert_not_computed(result, summarize)


class TestRobustZscores:
    """Pruebas de robust_zscores: Z = 0.6745 × (x − mediana) / MAD; marca |Z| > 3.5"""

    def test_formula_and_marked_index(self):
        """Caso (Req 4.1): mediana 11 y MAD 1; solo el valor 100 (índice 6) supera |Z| > 3.5"""
        result = robust_zscores(SERIES_WITH_OUTLIER)
        assert result["warning_code"] is None
        assert (result["median"], result["mad"]) == (11.0, 1.0)
        expected = [MAD_CONSISTENCY_CONSTANT * (x - 11.0) for x in SERIES_WITH_OUTLIER]
        assert result["scores"] == pytest.approx(expected)
        assert [a["index"] for a in result["anomalies"]] == [6]
        anomaly = result["anomalies"][0]
        assert anomaly["score"] == pytest.approx(MAD_CONSISTENCY_CONSTANT * 89.0)
        assert "patrón inusual" in anomaly["description"].lower()
        assert "revisión técnica" in anomaly["description"].lower()

    def test_single_extreme_value_does_not_hide_itself(self):
        """
        Caso: en [12, 11, 12, 46, 12, 11] el valor 46 infla la desviación estándar y
        el Z-score clásico no lo marca; la mediana (12) y la MAD (0.5) no se desplazan
        y el Z robusto sí lo marca (índice 3).
        """
        readings = [12.0, 11.0, 12.0, 46.0, 12.0, 11.0]
        assert detect_zscore(readings)["anomalies"] == []
        result = robust_zscores(readings)
        assert (result["median"], result["mad"]) == (12.0, 0.5)
        assert [a["index"] for a in result["anomalies"]] == [3]

    def test_zero_mad_returns_no_variation(self):
        """Caso límite: MAD = 0 → indicador NO_VARIATION, sin puntuaciones ni marcas"""
        result = robust_zscores(MOSTLY_CONSTANT_SERIES)
        assert result["warning_code"] == "NO_VARIATION"
        assert (result["median"], result["mad"]) == (5.0, 0.0)
        assert result["scores"] == []
        assert result["anomalies"] == []


class TestTrendSlope:
    """Pruebas de trend_slope: pendiente MCO sobre el índice t = 0..n−1 (Req 4.2)"""

    def test_exact_linear_series(self):
        """Caso: x = 3 + 2t → pendiente 2 e intercepto 3"""
        result = trend_slope([3.0 + 2.0 * t for t in range(10)])
        assert result["warning_code"] is None
        assert result["slope"] == pytest.approx(2.0)
        assert result["intercept"] == pytest.approx(3.0)

    @pytest.mark.parametrize(
        "readings, expected_slope",
        [([7.0] * 5, 0.0), ([10.0, 8.0, 6.0, 4.0], -2.0)],
        ids=["constante", "decreciente"],
    )
    def test_flat_and_decreasing_series(self, readings, expected_slope):
        """Caso: serie constante → pendiente 0; serie decreciente → pendiente negativa"""
        result = trend_slope(readings)
        assert result["warning_code"] is None
        assert result["slope"] == pytest.approx(expected_slope)


class TestBaseline:
    """Pruebas de baseline: centro = mediana, dispersión = MAD / 0.6745, rango = centro ± k × dispersión"""

    def test_center_spread_and_expected_range(self):
        """Caso (Req 4.3): rango 11 ± 3.5 / 0.6745; queda fuera solo la lectura que marca el Z robusto"""
        result = baseline(SERIES_WITH_OUTLIER)
        assert result["warning_code"] is None
        half_width = ROBUST_Z_THRESHOLD / MAD_CONSISTENCY_CONSTANT
        assert result["center"] == 11.0
        assert result["spread"] == pytest.approx(1.0 / MAD_CONSISTENCY_CONSTANT)
        assert result["expected_low"] == pytest.approx(11.0 - half_width)
        assert result["expected_high"] == pytest.approx(11.0 + half_width)
        outside = [
            index
            for index, value in enumerate(SERIES_WITH_OUTLIER)
            if not result["expected_low"] <= value <= result["expected_high"]
        ]
        marked = [a["index"] for a in robust_zscores(SERIES_WITH_OUTLIER)["anomalies"]]
        assert outside == marked == [6]

    def test_zero_spread_returns_no_variation_with_center(self):
        """Caso límite: MAD = 0 → indicador NO_VARIATION; el rango se reduce a la mediana"""
        result = baseline(MOSTLY_CONSTANT_SERIES)
        assert result["warning_code"] == "NO_VARIATION"
        assert result["center"] == 5.0
        assert result["spread"] == 0.0
        assert result["expected_low"] == result["expected_high"] == 5.0


class TestReuseOfAnomalyDetector:
    """Req 4.4: la detección Z-score e IQR delega en el Anomaly_Detector existente"""

    def test_module_reuses_existing_functions(self):
        """El módulo usa los mismos objetos función, no una reimplementación"""
        assert statistics_module.detect_zscore is detect_zscore
        assert statistics_module.detect_iqr is detect_iqr

    def test_results_and_parameters_pass_through_unchanged(self):
        """Los resultados coinciden con los detectores existentes y los parámetros se transmiten"""
        readings = [10.0] * 20 + [100.0]
        result = detect_zscore_iqr(readings, zscore_threshold=2.5, iqr_multiplier=3.0)
        assert result["zscore"] == detect_zscore(readings, threshold=2.5)
        assert result["iqr"] == detect_iqr(readings, multiplier=3.0)
        assert [a["index"] for a in result["iqr"]["anomalies"]] == [20]


class TestDataIndicators:
    """Req 4.5 y 4.6: series vacías, insuficientes o no finitas devuelven un indicador sin excepción"""

    @pytest.mark.parametrize("readings", [[], None], ids=["lista_vacia", "None"])
    @pytest.mark.parametrize("estimator", ESTIMATORS, ids=ESTIMATOR_IDS)
    def test_empty_series(self, estimator, readings):
        """Caso: serie vacía o ausente → EMPTY_SERIES"""
        result = estimator(readings)
        assert result["warning_code"] == "EMPTY_SERIES"
        assert result["n"] == 0
        _assert_not_computed(result, estimator)

    @pytest.mark.parametrize("bad_value", INVALID_VALUES)
    @pytest.mark.parametrize("estimator", ESTIMATORS, ids=ESTIMATOR_IDS)
    def test_non_finite_or_missing_value(self, estimator, bad_value):
        """Caso (Req 4.6): NaN, ±Inf o un valor faltante → INVALID_VALUES y ningún estimador calculado"""
        result = estimator([10.0, 11.0, bad_value, 12.0, 13.0])
        assert result["warning_code"] == "INVALID_VALUES"
        assert result["invalid_values"] == 1
        assert result["n"] == 5
        _assert_not_computed(result, estimator)

    @pytest.mark.parametrize(
        "estimator, kwargs, n",
        [
            (summarize, {"min_samples": 5}, 4),
            (robust_zscores, {}, MIN_SAMPLES_ROBUST_Z - 1),
            (trend_slope, {}, MIN_SAMPLES_TREND - 1),
            (baseline, {}, MIN_SAMPLES_BASELINE - 1),
        ],
        ids=ESTIMATOR_IDS,
    )
    def test_below_minimum_returns_insufficient_data(self, estimator, kwargs, n):
        """Caso (Req 4.5): menos lecturas que el mínimo configurado → INSUFFICIENT_DATA"""
        result = estimator([float(i) for i in range(n)], **kwargs)
        assert result["warning_code"] == "INSUFFICIENT_DATA"
        assert result["n"] == n
        assert "insuficientes" in result["warning"].lower()
        _assert_not_computed(result, estimator)

    @pytest.mark.parametrize(
        "estimator, kwargs",
        [
            (summarize, {"min_samples": 0}),
            (robust_zscores, {"threshold": 0.0}),
            (trend_slope, {"min_samples": 1}),
            (baseline, {"k": float("nan")}),
        ],
        ids=ESTIMATOR_IDS,
    )
    def test_invalid_configuration_raises_value_error(self, estimator, kwargs):
        """Una configuración inválida es un error de programación, no un problema de los datos"""
        with pytest.raises(ValueError):
            estimator([1.0, 2.0, 3.0, 4.0, 5.0], **kwargs)


# ============================================================
# Pruebas de propiedad (sin Hypothesis: semillas fijas + NumPy)
# ============================================================

PROPERTY_2_SEEDS = range(100)
SERIES_PER_SEED = 5
MAX_SERIES_LENGTH = 200


def _random_series(rng: np.random.Generator) -> list[float]:
    """
    Genera una serie finita no vacía y reproducible, con formas variadas:
    - longitud 1-5 (en torno a los mínimos y por debajo) en un 30 % de los casos
      y 6-200 en el resto
    - escala de 0.1 W a 1 GW y ruido relativo de 0, 1e-6, 1 % o 30 %
    - picos de 5 a 100 veces el valor en un 5 % de las lecturas
    - a veces, mayoría de lecturas idénticas (MAD = 0), ceros (equipo apagado)
      o signos negativos (inyección a red)
    """
    if rng.random() < 0.3:
        n = int(rng.integers(1, 6))
    else:
        n = int(rng.integers(6, MAX_SERIES_LENGTH + 1))
    base = 10.0 ** rng.uniform(-1.0, 9.0)
    relative_noise = rng.choice([0.0, 1e-6, 0.01, 0.3])
    series = base * (1.0 + relative_noise * rng.standard_normal(n))
    spikes = rng.random(n) < 0.05
    series[spikes] *= rng.uniform(5.0, 100.0, size=int(spikes.sum()))
    if rng.random() < 0.2:
        series[rng.random(n) < 0.7] = series[0]
    if rng.random() < 0.1:
        series[rng.random(n) < 0.2] = 0.0
    if rng.random() < 0.2:
        series *= rng.choice([-1.0, 1.0], size=n)
    return [float(x) for x in series]


# Feature: energiaviva-v7-competition, Property 2: Estadísticos finitos y bien formados
@pytest.mark.parametrize("seed", PROPERTY_2_SEEDS)
def test_property_2_statistics_are_finite_and_well_formed(seed):
    """
    Para toda serie finita no vacía:
    - summarize devuelve media, mediana, std y MAD finitas, con MAD >= 0
    - todo índice marcado por robust_zscores pertenece al rango [0, n)

    **Validates: Requirements 4.1**
    """
    rng = np.random.default_rng(seed)
    for _ in range(SERIES_PER_SEED):
        series = _random_series(rng)
        n = len(series)
        context = f"seed={seed}, n={n}"

        summary = summarize(series)
        assert summary["warning_code"] is None, f"{context}: {summary['warning']}"
        assert summary["n"] == n, context
        for key in ("mean", "median", "std", "mad"):
            value = summary[key]
            assert isinstance(value, float) and math.isfinite(value), f"{context}, {key}={value!r}"
        assert summary["mad"] >= 0.0, context

        marked = [anomaly["index"] for anomaly in robust_zscores(series)["anomalies"]]
        assert all(isinstance(i, int) and 0 <= i < n for i in marked), f"{context}, índices={marked}"
