"""
Pruebas del módulo físico (Physics_Module) y de los esquemas compartidos del EHDE.
Verifica la relación de carga, la energía, el factor de potencia, las pérdidas
Joule, la eficiencia y el factor de carga (Req 6.1-6.4), el marcado
'not_computable' sin valores inventados (Req 6.5), los indicadores de calidad de
datos sin excepción, la advertencia al superar la nominal (Req 6.6), la validación
de app/models/schemas_ehde.py y las Properties 6 y 7 del diseño V7.
"""

import math

import numpy as np
import pytest
from pydantic import ValidationError

from app.config import MAX_READINGS
from app.models.schemas_ehde import (
    AnalysisConfig,
    DeclaredSchedule,
    EhdeAnalyzeRequest,
    EhdeReading,
)
from app.services.energy_math import (
    calc_energy,
    calc_joule_losses,
    calc_load_factor,
    calc_power_factor,
)
from app.services.physics import (
    DEFAULT_LIMITS,
    LOAD_STATUSES,
    REQUIRED_VARIABLES,
    SEVERITIES,
    assess_reading,
    resolve_limits,
)

EQUIPMENT = {"type": "motor", "nominal_power_w": 1000.0}
BASE_READING = {"timestamp": "2026-05-01T08:00:00", "measured_power_w": 800.0, "duration_h": 2.0}
OPTIONAL_MAGNITUDES = ("power_factor", "joule_losses_w", "efficiency", "load_factor", "expected_power_w")


def _reading(**fields) -> dict:
    """BASE_READING con campos añadidos o sustituidos."""
    return {**BASE_READING, **fields}


def _not_computable(result: dict) -> dict:
    """Entradas 'not_computable' indexadas por magnitud."""
    return {entry["magnitude"]: entry for entry in result["not_computable"]}


def _flag_codes(result: dict) -> list[str]:
    return [flag["code"] for flag in result["data_quality_flags"]]


def _observation(result: dict, code: str) -> dict:
    return next(obs for obs in result["observations"] if obs["code"] == code)


class TestComputedMagnitudes:
    """Req 6.1-6.4: magnitudes calculadas con el Calculation_Engine cuando hay datos"""

    def test_load_ratio_and_energy(self):
        """Caso: 800 W sobre 1000 W nominales durante 2 h → relación 0.8 y 1.6 kWh (calc_energy)"""
        result = assess_reading(BASE_READING, EQUIPMENT)
        assert result["magnitudes"]["load_ratio"]["value"] == pytest.approx(0.8)
        energy = result["magnitudes"]["energy_kwh"]
        engine = calc_energy(800.0, 2.0)
        assert energy["value"] == pytest.approx(1.6)
        assert energy["formula_str"] == engine["formula_str"]
        assert energy["units"] == engine["units"]
        assert energy["unit"] == "kWh"
        assert result["operating_context"]["duration_h"] == 2.0
        assert result["data_quality_flags"] == []

    def test_power_factor_uses_engine(self):
        """Caso (Req 6.2): P = 800 W y S = 1000 VA → FP = 0.8, misma fórmula que calc_power_factor"""
        result = assess_reading(_reading(active_power_w=800.0, apparent_power_va=1000.0), EQUIPMENT)
        power_factor = result["magnitudes"]["power_factor"]
        assert power_factor["value"] == pytest.approx(0.8)
        assert power_factor["formula_str"] == calc_power_factor(800.0, 1000.0)["formula_str"]
        assert "power_factor" not in _not_computable(result)

    def test_joule_losses_per_conductor(self):
        """Caso (Req 6.3): I = 10 A y R = 0.5 Ω → 50 W por conductor, con la nota del número de conductores"""
        result = assess_reading(_reading(current_a=10.0, resistance_ohm=0.5), EQUIPMENT)
        losses = result["magnitudes"]["joule_losses_w"]
        assert losses["value"] == pytest.approx(calc_joule_losses(10.0, 0.5)["result"])
        assert losses["value"] == pytest.approx(50.0)
        assert losses["unit"] == "W"
        assert "conductor" in losses["note"]
        assert "trifásico" in losses["note"]

    def test_efficiency(self):
        """Caso (Req 6.4): 720 W útiles con 800 W de entrada → η = 0.9"""
        result = assess_reading(_reading(useful_output_w=720.0), EQUIPMENT)
        efficiency = result["magnitudes"]["efficiency"]
        assert efficiency["value"] == pytest.approx(0.9)
        assert "P_útil / P_entrada" in efficiency["formula_str"]

    def test_load_factor_uses_engine(self):
        """Caso: 1.6 kWh con P_max = 1 kW durante 2 h → FC = 0.8 (calc_load_factor)"""
        result = assess_reading(_reading(peak_power_w=1000.0), EQUIPMENT)
        load_factor = result["magnitudes"]["load_factor"]
        assert load_factor["value"] == pytest.approx(calc_load_factor(1.6, 1.0, 2.0)["result"])
        assert load_factor["value"] == pytest.approx(0.8)

    def test_constant_load_gives_load_factor_one_without_flags(self):
        """Caso límite: P_max = P_medida → FC = 1, sin indicador de inconsistencia"""
        result = assess_reading(_reading(peak_power_w=800.0), EQUIPMENT)
        assert result["magnitudes"]["load_factor"]["value"] == pytest.approx(1.0)
        assert result["data_quality_flags"] == []

    def test_expected_power_matches_declared_load_level(self):
        """Caso (Req 6.1): nivel de carga 0.8 → P_esperada = 800 W y desviación 0, sin advertencia"""
        result = assess_reading(_reading(load_level=0.8, operating_state=" normal "), EQUIPMENT)
        assert result["magnitudes"]["expected_power_w"]["value"] == pytest.approx(800.0)
        context = result["operating_context"]
        assert context["load_level"] == 0.8
        assert context["load_level_deviation"] == pytest.approx(0.0)
        assert context["operating_state"] == "normal"
        assert result["observations"] == []

    def test_load_level_mismatch_is_a_warning(self):
        """Caso: carga declarada 0.4 y medida 0.8 → diferencia 0.4 > 0.15 → advertencia, no falla"""
        result = assess_reading(_reading(load_level=0.4), EQUIPMENT)
        mismatch = _observation(result, "LOAD_LEVEL_MISMATCH")
        assert mismatch["severity"] == "warning"
        assert mismatch["values"]["load_level_deviation"] == pytest.approx(0.4)
        assert mismatch["values"]["expected_power_w"] == pytest.approx(400.0)
        assert result["is_fault"] is False

    def test_low_power_factor_is_a_warning(self):
        """Caso: FP = 0.7 < 0.9 (umbral por defecto) → advertencia fundamentada"""
        result = assess_reading(_reading(active_power_w=700.0, apparent_power_va=1000.0), EQUIPMENT)
        warning = _observation(result, "LOW_POWER_FACTOR")
        assert warning["severity"] == "warning"
        assert warning["values"]["power_factor"] == pytest.approx(0.7)
        assert result["max_severity"] == "warning"


class TestNotComputable:
    """Req 6.5: variable ausente → magnitud 'not_computable' con la lista de faltantes, sin valor"""

    def test_minimal_reading(self):
        """Caso: solo potencia y duración → las magnitudes opcionales quedan sin calcular"""
        result = assess_reading(BASE_READING, EQUIPMENT)
        pending = _not_computable(result)
        assert set(pending) == set(OPTIONAL_MAGNITUDES)
        for magnitude in OPTIONAL_MAGNITUDES:
            assert magnitude not in result["magnitudes"]
            assert pending[magnitude]["reason_code"] == "MISSING_VARIABLES"
            assert "value" not in pending[magnitude]
        assert pending["power_factor"]["missing_variables"] == ["active_power_w", "apparent_power_va"]
        assert pending["joule_losses_w"]["missing_variables"] == ["current_a", "resistance_ohm"]
        assert pending["efficiency"]["missing_variables"] == ["useful_output_w"]
        assert pending["load_factor"]["missing_variables"] == ["peak_power_w"]
        assert pending["expected_power_w"]["missing_variables"] == ["load_level"]
        assert result["data_quality_flags"] == []

    @pytest.mark.parametrize(
        "fields, magnitude, missing",
        [
            ({"active_power_w": 800.0}, "power_factor", ["apparent_power_va"]),
            ({"active_power_w": None, "apparent_power_va": 1000.0}, "power_factor", ["active_power_w"]),
            ({"current_a": 10.0, "resistance_ohm": None}, "joule_losses_w", ["resistance_ohm"]),
        ],
        ids=["falta_S", "P_None", "R_None"],
    )
    def test_partial_pairs_list_only_the_missing_variable(self, fields, magnitude, missing):
        """Caso: una variable del par ausente (o None) → solo esa figura como faltante"""
        result = assess_reading(_reading(**fields), EQUIPMENT)
        assert magnitude not in result["magnitudes"]
        assert _not_computable(result)[magnitude]["missing_variables"] == missing

    def test_missing_nominal_power(self):
        """Caso: equipo sin potencia nominal → sin relación de carga ni comparación con la nominal"""
        result = assess_reading(BASE_READING, {"type": "motor"})
        assert _not_computable(result)["load_ratio"]["missing_variables"] == ["nominal_power_w"]
        assert result["load_assessment"]["status"] == "not_computable"
        assert result["load_assessment"]["severity"] == "none"
        assert "energy_kwh" in result["magnitudes"]

    def test_none_inputs_are_empty(self):
        """Caso límite: lectura y equipo None → todo sin calcular, sin excepción"""
        result = assess_reading(None, None)
        assert result["magnitudes"] == {}
        assert set(_not_computable(result)) == set(REQUIRED_VARIABLES)


class TestDataQuality:
    """Datos inconsistentes o inválidos → indicador de calidad de datos, sin excepción"""

    def test_active_exceeds_apparent_captures_engine_error(self):
        """Caso: P = 1200 W > S = 1000 VA → el ValueError de calc_power_factor se convierte en indicador"""
        result = assess_reading(_reading(active_power_w=1200.0, apparent_power_va=1000.0), EQUIPMENT)
        assert "power_factor" not in result["magnitudes"]
        entry = _not_computable(result)["power_factor"]
        assert entry["reason_code"] == "PHYSICALLY_INCONSISTENT"
        assert entry["missing_variables"] == []
        flag = next(f for f in result["data_quality_flags"] if f["code"] == "ACTIVE_EXCEEDS_APPARENT")
        assert flag["magnitude"] == "power_factor"
        assert "físicamente imposible" in flag["message"]
        assert "energy_kwh" in result["magnitudes"]

    @pytest.mark.parametrize(
        "fields, magnitude, code",
        [
            ({"useful_output_w": 900.0}, "efficiency", "EFFICIENCY_ABOVE_ONE"),
            ({"measured_power_w": 0.0, "useful_output_w": 50.0}, "efficiency", "EFFICIENCY_ABOVE_ONE"),
            ({"peak_power_w": 500.0}, "load_factor", "PEAK_BELOW_AVERAGE"),
        ],
        ids=["eta_mayor_que_1", "salida_sin_entrada", "pico_menor_que_media"],
    )
    def test_physically_inconsistent_values(self, fields, magnitude, code):
        """Caso: η > 1 o P_max < P_medida → magnitud sin calcular e indicador de calidad"""
        result = assess_reading(_reading(**fields), EQUIPMENT)
        assert magnitude not in result["magnitudes"]
        assert _not_computable(result)[magnitude]["reason_code"] == "PHYSICALLY_INCONSISTENT"
        assert code in _flag_codes(result)

    def test_zero_input_and_output_efficiency_is_undefined(self):
        """Caso límite: 0 W de entrada y 0 W útiles → η = 0/0 no definida, sin indicador"""
        result = assess_reading(_reading(measured_power_w=0.0, useful_output_w=0.0), EQUIPMENT)
        assert _not_computable(result)["efficiency"]["reason_code"] == "UNDEFINED"
        assert result["data_quality_flags"] == []

    @pytest.mark.parametrize(
        "variable, bad_value, magnitude",
        [
            ("current_a", float("nan"), "joule_losses_w"),
            ("current_a", float("inf"), "joule_losses_w"),
            ("resistance_ohm", -1.0, "joule_losses_w"),
            ("apparent_power_va", 0.0, "power_factor"),
            ("peak_power_w", "abc", "load_factor"),
            ("useful_output_w", True, "efficiency"),
        ],
        ids=["I_nan", "I_inf", "R_negativa", "S_cero", "Pmax_texto", "Putil_bool"],
    )
    def test_invalid_value_is_flagged_without_exception(self, variable, bad_value, magnitude):
        """Caso (Req 19.1): valor no finito, negativo o no numérico → INVALID_VALUE y magnitud sin calcular"""
        complete = {
            "active_power_w": 800.0, "apparent_power_va": 1000.0, "current_a": 10.0,
            "resistance_ohm": 0.5, "useful_output_w": 720.0, "peak_power_w": 1000.0,
        }
        result = assess_reading(_reading(**{**complete, variable: bad_value}), EQUIPMENT)
        flags = [f for f in result["data_quality_flags"] if f["code"] == "INVALID_VALUE"]
        assert [f["variables"] for f in flags] == [[variable]]
        entry = _not_computable(result)[magnitude]
        assert entry["reason_code"] == "INVALID_VALUES"
        assert entry["invalid_variables"] == [variable]
        assert magnitude not in result["magnitudes"]

    def test_invalid_measured_power_blocks_dependent_magnitudes(self):
        """Caso: potencia medida inválida → ninguna magnitud que la usa se calcula"""
        result = assess_reading(_reading(measured_power_w=-5.0, peak_power_w=1000.0), EQUIPMENT)
        pending = _not_computable(result)
        for magnitude in ("load_ratio", "energy_kwh", "load_factor"):
            assert pending[magnitude]["invalid_variables"] == ["measured_power_w"]
        assert result["load_assessment"]["status"] == "not_computable"

    def test_numeric_overflow_is_captured(self):
        """Caso límite: I = 1e200 A desborda I² (OverflowError) → indicador NUMERIC_ERROR, sin excepción"""
        result = assess_reading(_reading(current_a=1e200, resistance_ohm=1.0), EQUIPMENT)
        assert _not_computable(result)["joule_losses_w"]["reason_code"] == "NUMERIC_ERROR"
        assert "NUMERIC_ERROR" in _flag_codes(result)


class TestLoadAssessment:
    """Req 6.1 y 6.6: comparación con la nominal (1000 W) con los límites por defecto"""

    @pytest.mark.parametrize(
        "measured, status, severity",
        [
            (0.0, "off_or_standby", "info"),
            (50.0, "off_or_standby", "info"),
            (200.0, "low_load", "info"),
            (400.0, "normal", "none"),
            (1000.0, "normal", "none"),
            (1050.0, "over_nominal_within_limit", "warning"),
            (1200.0, "over_nominal_beyond_limit", "review_required"),
        ],
    )
    def test_status_bands(self, measured, status, severity):
        """Bandas: reposo <= 5 %, baja carga < 40 %, normal <= 100 %, tolerancia 10 %"""
        result = assess_reading(_reading(measured_power_w=measured), EQUIPMENT)
        assessment = result["load_assessment"]
        assert (assessment["status"], assessment["severity"]) == (status, severity)
        assert assessment["is_fault"] is False
        assert result["is_fault"] is False

    def test_exact_upper_limit_is_within_limit(self):
        """Caso límite: P_medida = P_nominal × (1 + límite) → todavía advertencia"""
        upper = 1000.0 * (1.0 + DEFAULT_LIMITS["over_nominal_limit"])
        result = assess_reading(_reading(measured_power_w=upper), EQUIPMENT)
        assert result["load_assessment"]["status"] == "over_nominal_within_limit"
        assert result["physical_deviation"] is False

    def test_within_limit_warning_is_grounded(self):
        """La advertencia cita los valores medidos, la nominal y la tolerancia, y no la llama falla"""
        result = assess_reading(_reading(measured_power_w=1050.0), EQUIPMENT)
        warning = _observation(result, "OVER_NOMINAL_WITHIN_LIMIT")
        assert warning["severity"] == "warning"
        assert "1050.00 W" in warning["message"]
        assert "1000.00 W" in warning["message"]
        assert "10.0%" in warning["message"]
        assert "no indica una falla" in warning["message"]

    def test_beyond_limit_requires_review_but_is_not_a_fault(self):
        """Por encima del límite: desviación física que requiere revisión técnica, nunca falla"""
        result = assess_reading(_reading(measured_power_w=1200.0), EQUIPMENT)
        deviation = _observation(result, "OVER_NOMINAL_BEYOND_LIMIT")
        assert deviation["severity"] == "review_required"
        assert "requiere revisión técnica" in deviation["message"]
        assert "no es una falla confirmada" in deviation["message"]
        assert result["physical_deviation"] is True
        assert result["is_fault"] is False

    @pytest.mark.parametrize(
        "limit, measured, status",
        [(0.3, 1200.0, "over_nominal_within_limit"), (0.0, 1001.0, "over_nominal_beyond_limit")],
    )
    def test_limit_is_configurable(self, limit, measured, status):
        """La tolerancia de sobrecarga es configurable"""
        result = assess_reading(_reading(measured_power_w=measured), EQUIPMENT, {"over_nominal_limit": limit})
        assert result["load_assessment"]["status"] == status
        assert result["limits_applied"]["over_nominal_limit"] == limit


class TestResolveLimits:
    """Límites configurables: hipótesis con valores por defecto; configuración inválida → ValueError"""

    def test_defaults_and_overrides(self):
        """None conserva los valores por defecto; el resultado es una copia"""
        resolved = resolve_limits({"low_load_threshold": 0.3, "standby_threshold": None})
        assert resolved == {**DEFAULT_LIMITS, "low_load_threshold": 0.3}
        resolved["over_nominal_limit"] = 0.9
        assert DEFAULT_LIMITS["over_nominal_limit"] == 0.10
        assert resolve_limits() == dict(DEFAULT_LIMITS)

    @pytest.mark.parametrize(
        "limits",
        [
            {"over_nominal_limits": 0.1},
            {"over_nominal_limit": 1.5},
            {"low_load_threshold": -0.1},
            {"load_level_tolerance": float("nan")},
            {"standby_threshold": 0.5},
        ],
        ids=["clave_desconocida", "mayor_que_1", "negativo", "nan", "reposo_sobre_baja_carga"],
    )
    def test_invalid_configuration_raises(self, limits):
        """Una configuración inválida es un error de programación, no un problema de los datos"""
        with pytest.raises(ValueError):
            resolve_limits(limits)
        with pytest.raises(ValueError):
            assess_reading(BASE_READING, EQUIPMENT, limits)


class TestEhdeSchemas:
    """app/models/schemas_ehde.py: registros por lectura, contexto del equipo y configuración"""

    @staticmethod
    def _payload(**overrides) -> dict:
        payload = {
            "readings": [
                {"timestamp": "2026-05-01T08:00:00-05:00", "measured_power_w": 800.0, "duration_h": 1.0},
                {
                    "timestamp": "2026-05-01T09:00:00-05:00", "measured_power_w": 1200.0, "duration_h": 1.0,
                    "active_power_w": 1300.0, "apparent_power_va": 1250.0, "operating_state": "high_load",
                    "load_level": 1.1, "ambient_temperature_c": 31.5, "maintenance_event": False,
                    "notes": "turno extra",
                },
            ],
            "equipment": {
                "equipment_id": "eq-1", "type": "compressor", "nominal_power_w": 1000.0,
                "declared_schedule": {"start_hour": 8, "end_hour": 18, "days": [0, 1, 2, 3, 4]},
            },
            "context": {"events": [{"timestamp": "2026-05-01T08:30:00-05:00", "type": "load_change"}]},
            "weights": {"zscore": 1.0, "physics": 2.0},
            "config": {"over_nominal_limit": 0.15, "min_samples": 2},
        }
        payload.update(overrides)
        return payload

    def test_valid_request_feeds_physics(self):
        """Una petición válida se valida y sus lecturas pasan tal cual a assess_reading"""
        request = EhdeAnalyzeRequest.model_validate(self._payload())
        assert request.readings[0].active_power_w is None
        assert request.equipment.declared_schedule.hours_per_day == 10
        limits = request.config.physics_limits()
        assert limits == {"over_nominal_limit": 0.15}
        result = assess_reading(
            request.readings[1].model_dump(), request.equipment.model_dump(), limits
        )
        # La incoherencia P > S se acepta en el esquema y la física la marca (Req 6.5)
        assert "ACTIVE_EXCEEDS_APPARENT" in _flag_codes(result)
        # 1200 W > 1000 W × (1 + 0.15): el límite configurado en la petición se aplica
        assert result["load_assessment"]["status"] == "over_nominal_beyond_limit"
        assert result["limits_applied"]["over_nominal_limit"] == 0.15

    def test_size_limit_uses_max_readings(self):
        """Req 19.4: hasta MAX_READINGS lecturas; una más → error de validación"""
        reading = {"timestamp": "2026-05-01T08:00:00", "measured_power_w": 800.0, "duration_h": 1.0}
        equipment = {"type": "motor", "nominal_power_w": 1000.0}
        accepted = EhdeAnalyzeRequest.model_validate(
            {"readings": [reading] * MAX_READINGS, "equipment": equipment}
        )
        assert len(accepted.readings) == MAX_READINGS
        with pytest.raises(ValidationError):
            EhdeAnalyzeRequest.model_validate({"readings": [reading] * (MAX_READINGS + 1), "equipment": equipment})
        with pytest.raises(ValidationError):
            EhdeAnalyzeRequest.model_validate({"readings": [], "equipment": equipment})

    @pytest.mark.parametrize(
        "field, value",
        [
            ("measured_power_w", float("nan")),
            ("measured_power_w", float("inf")),
            ("measured_power_w", -1.0),
            ("duration_h", 0.0),
            ("current_a", -2.0),
            ("unknown_field", 1.0),
        ],
        ids=["nan", "inf", "negativa", "duracion_cero", "corriente_negativa", "campo_desconocido"],
    )
    def test_invalid_reading_is_rejected(self, field, value):
        """Req 19.1: NaN, infinitos, negativos, duraciones inválidas y campos desconocidos → error"""
        with pytest.raises(ValidationError):
            EhdeReading.model_validate({**BASE_READING, field: value})

    @pytest.mark.parametrize(
        "readings",
        [
            [
                {"timestamp": "2026-05-01T09:00:00", "measured_power_w": 1.0, "duration_h": 1.0},
                {"timestamp": "2026-05-01T08:00:00", "measured_power_w": 1.0, "duration_h": 1.0},
            ],
            [
                {"timestamp": "2026-05-01T08:00:00", "measured_power_w": 1.0, "duration_h": 1.0},
                {"timestamp": "2026-05-01T09:00:00Z", "measured_power_w": 1.0, "duration_h": 1.0},
            ],
        ],
        ids=["desordenadas", "zona_horaria_mezclada"],
    )
    def test_timestamps_must_be_ordered_and_consistent(self, readings):
        """Lecturas en orden cronológico y todas con o todas sin zona horaria"""
        with pytest.raises(ValidationError):
            EhdeAnalyzeRequest.model_validate(
                {"readings": readings, "equipment": {"type": "motor", "nominal_power_w": 1000.0}}
            )

    def test_weights_are_finite_non_negative_identifiers(self):
        """Pesos de fusión: claves en minúsculas y valores finitos >= 0"""
        for weights in ({"zscore": float("inf")}, {"zscore": -1.0}, {"Bad-Key": 1.0}):
            with pytest.raises(ValidationError):
                EhdeAnalyzeRequest.model_validate(self._payload(weights=weights))

    def test_config_physics_limits_match_physics_module(self):
        """Cada límite físico es un campo de AnalysisConfig y se valida igual que en physics"""
        assert set(DEFAULT_LIMITS) <= set(AnalysisConfig.model_fields)
        assert AnalysisConfig().physics_limits() == {}
        with pytest.raises(ValidationError):
            AnalysisConfig(standby_threshold=0.5)  # supera low_load_threshold por defecto (0.40)
        with pytest.raises(ValidationError):
            AnalysisConfig(over_nominal_limit=1.5)

    def test_declared_schedule(self):
        """Horario declarado: cruza la medianoche si fin <= inicio; sin días repetidos"""
        assert DeclaredSchedule(start_hour=22, end_hour=6).hours_per_day == 8
        assert DeclaredSchedule(start_hour=0, end_hour=24).hours_per_day == 24
        for schedule in ({"start_hour": 8, "end_hour": 8}, {"start_hour": 8, "end_hour": 18, "days": [1, 1]}):
            with pytest.raises(ValidationError):
                DeclaredSchedule.model_validate(schedule)


# ============================================================
# Pruebas de propiedad (sin Hypothesis: semillas fijas + NumPy)
# ============================================================

PROPERTY_SEEDS = range(100)
READINGS_PER_SEED = 5
CORE_VARIABLES = ("measured_power_w", "duration_h", "nominal_power_w")
CORE_PRESENCE = 0.85
OPTIONAL_PRESENCE = 0.5
EXPLICIT_NONE = 0.3
REL_TOL = 1e-9

# Valor esperado de cada magnitud a partir de las variables generadas
EXPECTED_VALUE = {
    "load_ratio": lambda v: v["measured_power_w"] / v["nominal_power_w"],
    "energy_kwh": lambda v: v["measured_power_w"] * v["duration_h"] / 1000.0,
    "power_factor": lambda v: v["active_power_w"] / v["apparent_power_va"],
    "joule_losses_w": lambda v: v["current_a"] ** 2 * v["resistance_ohm"],
    "efficiency": lambda v: v["useful_output_w"] / v["measured_power_w"],
    "load_factor": lambda v: v["measured_power_w"] / v["peak_power_w"],
    "expected_power_w": lambda v: v["nominal_power_w"] * v["load_level"],
}
UNIT_INTERVAL_MAGNITUDES = ("power_factor", "efficiency", "load_factor")


def _random_consistent_reading(rng: np.random.Generator) -> tuple[dict, dict, dict]:
    """
    Genera una lectura físicamente coherente con un subconjunto aleatorio de variables:
    P_medida > 0, P_activa < S, P_útil <= P_medida y P_max >= P_medida, con potencias
    de 10 W a 1 MW. Cada variable opcional está presente con probabilidad 0.5 (0.85
    para potencia medida, duración y nominal); algunas ausentes llegan como None
    explícito.

    Returns:
        (lectura, equipo, variables presentes con su valor)
    """
    nominal = float(10.0 ** rng.uniform(1.0, 6.0))
    measured = float(nominal * rng.uniform(0.02, 1.6))
    apparent = float(10.0 ** rng.uniform(1.0, 6.0))
    candidates = {
        "measured_power_w": measured,
        "duration_h": float(rng.uniform(0.01, 24.0)),
        "nominal_power_w": nominal,
        "active_power_w": float(apparent * rng.uniform(0.05, 1.0)),
        "apparent_power_va": apparent,
        "current_a": float(rng.uniform(0.0, 500.0)),
        "resistance_ohm": float(rng.uniform(0.0, 2.0)),
        "useful_output_w": float(measured * rng.uniform(0.0, 1.0)),
        "peak_power_w": float(measured * rng.uniform(1.0, 2.0)),
        "load_level": float(rng.uniform(0.0, 1.2)),
    }
    present = {}
    reading = {"timestamp": "2026-05-01T08:00:00"}
    equipment = {"type": "motor"}
    for name, value in candidates.items():
        probability = CORE_PRESENCE if name in CORE_VARIABLES else OPTIONAL_PRESENCE
        target = equipment if name == "nominal_power_w" else reading
        if rng.random() < probability:
            present[name] = value
            target[name] = value
        elif rng.random() < EXPLICIT_NONE:
            target[name] = None
    return reading, equipment, present


# Feature: energiaviva-v7-competition, Property 6: La física se calcula si y solo si están sus variables
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_6_physics_computed_iff_variables_present(seed):
    """
    Para toda lectura físicamente coherente, cada magnitud física (factor de potencia,
    pérdidas Joule, eficiencia, factor de carga y el resto de REQUIRED_VARIABLES)
    aparece calculada exactamente cuando están presentes todas sus variables, con el
    valor de su fórmula; en caso contrario se marca 'not_computable' con la lista
    exacta de variables faltantes y sin valor inventado.

    **Validates: Requirements 6.2, 6.3, 6.4, 6.5**
    """
    rng = np.random.default_rng(seed)
    for _ in range(READINGS_PER_SEED):
        reading, equipment, present = _random_consistent_reading(rng)
        result = assess_reading(reading, equipment)
        pending = _not_computable(result)
        context = f"seed={seed}, presentes={sorted(present)}"

        # Partición: cada magnitud está calculada o marcada, nunca ambas ni ninguna
        assert set(result["magnitudes"]) | set(pending) == set(REQUIRED_VARIABLES), context
        assert set(result["magnitudes"]).isdisjoint(pending), context
        # Datos coherentes y válidos: ningún indicador de calidad
        assert result["data_quality_flags"] == [], f"{context}: {result['data_quality_flags']}"

        for magnitude, required in REQUIRED_VARIABLES.items():
            absent = [name for name in required if name not in present]
            if absent:
                assert magnitude not in result["magnitudes"], f"{context}, {magnitude}"
                assert pending[magnitude]["reason_code"] == "MISSING_VARIABLES", f"{context}, {magnitude}"
                assert pending[magnitude]["missing_variables"] == absent, f"{context}, {magnitude}"
                assert "value" not in pending[magnitude], f"{context}, {magnitude}"
                continue
            value = result["magnitudes"][magnitude]["value"]
            assert isinstance(value, float) and math.isfinite(value), f"{context}, {magnitude}={value!r}"
            assert value == pytest.approx(EXPECTED_VALUE[magnitude](present), rel=REL_TOL), (
                f"{context}, {magnitude}"
            )
            assert value >= 0.0, f"{context}, {magnitude}={value!r}"
            if magnitude in UNIT_INTERVAL_MAGNITUDES:
                assert value <= 1.0, f"{context}, {magnitude}={value!r}"


def _random_within_limit_case(rng: np.random.Generator) -> tuple[dict, dict, dict | None, float, float]:
    """
    Genera una lectura con P_medida <= P_nominal × (1 + over_nominal_limit):
    un 15 % exactamente en la frontera, un 50 % entre la nominal y la frontera y un
    35 % por debajo de la nominal. En un 30 % de los casos se usa la tolerancia por
    defecto (limits=None); en el resto, una aleatoria en [0, 1], incluidos 0 y 1. A
    veces añade nivel de carga y factor de potencia coherentes, que pueden producir
    otras advertencias.

    Returns:
        (lectura, equipo, límites o None, potencia nominal, tolerancia efectiva)
    """
    nominal = float(10.0 ** rng.uniform(1.0, 6.0))
    if rng.random() < 0.3:
        limits = None
        limit = DEFAULT_LIMITS["over_nominal_limit"]
    else:
        limit = float(rng.choice([0.0, float(rng.uniform(0.0, 1.0)), 1.0]))
        limits = {"over_nominal_limit": limit}
    upper = nominal * (1.0 + limit)
    mode = rng.random()
    if mode < 0.15:
        measured = upper
    elif mode < 0.65:
        measured = float(rng.uniform(nominal, upper))
    else:
        measured = float(rng.uniform(0.0, nominal))
    reading = {"measured_power_w": measured, "duration_h": float(rng.uniform(0.1, 24.0))}
    if rng.random() < 0.5:
        reading["load_level"] = float(rng.uniform(0.0, 1.2))
    if rng.random() < 0.5:
        apparent = float(10.0 ** rng.uniform(1.0, 6.0))
        reading["apparent_power_va"] = apparent
        reading["active_power_w"] = float(apparent * rng.uniform(0.05, 1.0))
    return reading, {"type": "motor", "nominal_power_w": nominal}, limits, nominal, limit


# Feature: energiaviva-v7-competition, Property 7: Superar la nominal dentro del límite no es falla
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_7_over_nominal_within_limit_is_not_a_fault(seed):
    """
    Para toda lectura con measured_power_w <= nominal_power_w × (1 + over_nominal_limit),
    la clasificación física nunca es una falla ni una desviación física: a lo sumo
    es una advertencia fundamentada. Si además supera la nominal, se registra la
    advertencia OVER_NOMINAL_WITHIN_LIMIT con los valores y la tolerancia aplicados.

    **Validates: Requirements 6.6**
    """
    rng = np.random.default_rng(seed)
    for _ in range(READINGS_PER_SEED):
        reading, equipment, limits, nominal, limit = _random_within_limit_case(rng)
        measured = reading["measured_power_w"]
        result = assess_reading(reading, equipment, limits)
        assessment = result["load_assessment"]
        codes = [obs["code"] for obs in result["observations"]]
        context = f"seed={seed}, medida={measured!r}, nominal={nominal!r}, límite={limit!r}"

        assert result["is_fault"] is False, context
        assert assessment["is_fault"] is False, context
        assert result["physical_deviation"] is False, context
        assert assessment["status"] in LOAD_STATUSES, context
        assert assessment["status"] != "over_nominal_beyond_limit", context
        assert assessment["severity"] in ("none", "info", "warning"), context
        assert result["max_severity"] in ("none", "info", "warning"), context
        assert all(obs["severity"] in SEVERITIES for obs in result["observations"]), context
        assert "OVER_NOMINAL_BEYOND_LIMIT" not in codes, context
        assert result["limits_applied"]["over_nominal_limit"] == limit, context

        if measured > nominal:
            assert assessment["status"] == "over_nominal_within_limit", context
            assert assessment["severity"] == "warning", context
            warning = _observation(result, "OVER_NOMINAL_WITHIN_LIMIT")
            assert warning["severity"] == "warning", context
            assert warning["values"]["measured_power_w"] == measured, context
            assert warning["values"]["nominal_power_w"] == nominal, context
            assert warning["values"]["over_nominal_limit"] == limit, context
            assert "no indica una falla" in warning["message"], context
        else:
            assert "OVER_NOMINAL_WITHIN_LIMIT" not in codes, context
