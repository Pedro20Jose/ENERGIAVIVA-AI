"""
Pruebas del módulo de unidades (Units_Module).
Verifica la conversión W/kW, el rechazo de valores no finitos, faltantes o no
numéricos, y la Property 1 del diseño V7 (normalización coherente y reversible).
"""

import numpy as np
import pytest

from app.services.units import ensure_finite, normalize_power_to_w, to_kw

NON_FINITE_VALUES = [float("nan"), float("inf"), float("-inf")]


class TestNormalizePowerToW:
    """Pruebas de normalize_power_to_w: P_W = P_kW × 1000 o P_W = P_W"""

    def test_kw_multiplies_by_1000(self):
        """Caso: 1.5 kW = 1500 W"""
        assert normalize_power_to_w(1.5, "kW") == pytest.approx(1500.0)

    def test_w_is_unchanged(self):
        """Caso: 1500 W se mantiene en 1500 W"""
        assert normalize_power_to_w(1500, "W") == 1500.0

    def test_zero_power(self):
        """Caso válido: equipo apagado (0 kW = 0 W)"""
        assert normalize_power_to_w(0, "kW") == 0.0

    def test_negative_power(self):
        """Caso inválido: potencia negativa"""
        with pytest.raises(ValueError, match="negativa"):
            normalize_power_to_w(-100, "W")

    @pytest.mark.parametrize("value", NON_FINITE_VALUES)
    def test_non_finite_power(self, value):
        """Caso inválido (Req 19.1): NaN e infinitos se rechazan antes de convertir"""
        with pytest.raises(ValueError, match="finito"):
            normalize_power_to_w(value, "kW")

    @pytest.mark.parametrize("unit", ["MW", "kw", "", None])
    def test_unsupported_unit(self, unit):
        """Caso inválido: solo se admiten 'W' y 'kW' (distingue mayúsculas)"""
        with pytest.raises(ValueError, match="Unidad"):
            normalize_power_to_w(100, unit)

    def test_overflow_after_conversion(self):
        """Caso límite: 1e308 kW desborda a infinito al pasar a W y se rechaza"""
        with pytest.raises(ValueError, match="finito"):
            normalize_power_to_w(1e308, "kW")


class TestToKw:
    """Pruebas de to_kw: P_kW = P_W / 1000"""

    def test_w_to_kw(self):
        """Caso: 1500 W = 1.5 kW"""
        assert to_kw(1500) == pytest.approx(1.5)

    def test_zero_power(self):
        """Caso válido: 0 W = 0 kW"""
        assert to_kw(0) == 0.0

    def test_negative_power(self):
        """Caso inválido: potencia negativa"""
        with pytest.raises(ValueError, match="negativa"):
            to_kw(-1500)

    @pytest.mark.parametrize("value", NON_FINITE_VALUES)
    def test_non_finite_power(self, value):
        """Caso inválido (Req 19.1): NaN e infinitos"""
        with pytest.raises(ValueError, match="finito"):
            to_kw(value)


class TestEnsureFinite:
    """Pruebas de ensure_finite: acepta solo números reales finitos"""

    @pytest.mark.parametrize(
        "value, expected",
        [(5, 5.0), (-3.5, -3.5), (0, 0.0), (np.float64(2.5), 2.5)],
    )
    def test_finite_values_returned_as_float(self, value, expected):
        """Caso válido: devuelve float nativo; el signo no se valida aquí"""
        result = ensure_finite(value, "La potencia")
        assert result == expected
        assert type(result) is float

    @pytest.mark.parametrize("value", NON_FINITE_VALUES)
    def test_non_finite_raises_with_name(self, value):
        """Caso inválido (Req 19.1): el mensaje nombra la magnitud"""
        with pytest.raises(ValueError, match="La corriente debe ser un número finito"):
            ensure_finite(value, "La corriente")

    @pytest.mark.parametrize("value", [None, "12.5", "abc", True])
    def test_missing_or_non_numeric_raises(self, value):
        """Caso inválido (Req 19.1): valor faltante, texto o booleano"""
        with pytest.raises(ValueError, match="debe ser un número"):
            ensure_finite(value, "La potencia")

    def test_integer_out_of_float_range(self):
        """Caso límite: un entero fuera del rango de float se rechaza con ValueError"""
        with pytest.raises(ValueError, match="finito"):
            ensure_finite(10 ** 400, "La potencia")


# ============================================================
# Pruebas de propiedad (sin Hypothesis: semillas fijas + NumPy)
# ============================================================

PROPERTY_1_SEEDS = range(100)
SAMPLES_PER_SEED = 10
REL_TOL = 1e-12


def _random_powers(seed: int) -> list[float]:
    """
    Genera potencias >= 0 reproducibles para una semilla: escala logarítmica
    entre 1e-3 y 1e7 (de 1 mW a 10 MW leídas en W; de 1 W a 10 GW leídas en kW)
    y alrededor de un 10 % de ceros para cubrir la frontera p = 0.
    """
    rng = np.random.default_rng(seed)
    powers = 10.0 ** rng.uniform(-3.0, 7.0, size=SAMPLES_PER_SEED)
    powers[rng.random(SAMPLES_PER_SEED) < 0.1] = 0.0
    return [float(p) for p in powers]


# Feature: energiaviva-v7-competition, Property 1: Normalización de potencia coherente y reversible
@pytest.mark.parametrize("seed", PROPERTY_1_SEEDS)
def test_property_1_power_normalization_is_coherent_and_reversible(seed):
    """
    Para toda potencia p >= 0, dentro de una tolerancia relativa de 1e-12:
    - Coherencia: normalize_power_to_w(p, "kW") == normalize_power_to_w(p * 1000, "W")
    - Reversibilidad kW -> W -> kW: to_kw(normalize_power_to_w(p, "kW")) == p
    - Reversibilidad W -> kW -> W: normalize_power_to_w(to_kw(p), "kW") == p

    **Validates: Requirements 3.4**
    """
    for p in _random_powers(seed):
        context = f"seed={seed}, p={p!r}"
        assert normalize_power_to_w(p, "kW") == pytest.approx(
            normalize_power_to_w(p * 1000, "W"), rel=REL_TOL
        ), context
        assert to_kw(normalize_power_to_w(p, "kW")) == pytest.approx(p, rel=REL_TOL), context
        assert normalize_power_to_w(to_kw(p), "kW") == pytest.approx(p, rel=REL_TOL), context
