"""
Pruebas del Optimizador (Req 12).

Cubren:
- Ejemplos calculados a mano: ranking por energía y por costo, escenarios
  conservador, equilibrado y de máximo ahorro, y sus desempates.
- Presupuesto cero (con y sin candidatas gratuitas) y presupuesto inclusivo.
- Candidatas incompatibles o repetidas y candidatas que el simulador rechaza: la
  combinación es inviable con su motivo, nunca una excepción.
- Sin solución factible: status no_feasible_solution con los motivos.
- Límites de operación (horas y potencia mínimas), número máximo de medidas,
  retorno simple máximo y candidatas not_computable.
- Validación de entradas del servicio y de los esquemas, incluidos los topes de
  plausibilidad de schemas_simulation.py que hereda la petición del optimizador
  (se prueban aquí para no modificar test_simulation.py ni test_simulation_api.py).
- Contrato del resultado con OptimizeResult, supuestos y data_source.
- Properties 15 y 16 del diseño V7 (≥ 100 iteraciones con semilla fija cada una,
  pytest.mark.parametrize + numpy.random.default_rng, sin Hypothesis).
"""

import itertools
import math
from typing import get_args

import numpy as np
import pytest
from pydantic import ValidationError

from app.models.schemas_optimization import (
    InfeasibilityCode,
    Objective,
    OptimizeRequest,
    OptimizeResult,
)
from app.models.schemas_simulation import ScenarioRequest, ScenarioResult, SimulationMeasure
from app.services.optimization import OBJECTIVES, REASON_CODES, optimize
from app.services.simulation import apply_measures

# Escenario base común: 1000 W × 10 h/día × 30 días / 1000 = 300 kWh; costo
# 300 × 0.2 = 60 USD; emisiones 300 × 0.5 = 150 kg CO₂.
BASE = {"power_w": 1000.0, "daily_hours": 10.0}
PERIOD = 30
TARIFF = 0.2
EF = 0.5
SCENARIO = {"base": BASE, "period_days": PERIOD, "tariff_usd_kwh": TARIFF, "emission_factor": EF}

# Candidatas de los ejemplos a mano:
# 0: reduce_power 200 W (1000 → 800 W), 100 USD.
# 1: reduce_hours 5 h/día (10 → 5 h), 150 USD.
# 2: change_tariff a 0.15 USD/kWh, 0 USD (no cambia la energía).
C_POWER = {"type": "reduce_power", "value": 200.0, "investment_usd": 100.0}
C_HOURS = {"type": "reduce_hours", "value": 5.0, "investment_usd": 150.0}
C_TARIFF = {"type": "change_tariff", "tariff_usd_kwh": 0.15, "investment_usd": 0.0}
HAND = [C_POWER, C_HOURS, C_TARIFF]

SCENARIO_NAMES = ("conservative", "balanced", "max_savings")


def _run(candidates: list, objective: str, constraints: dict) -> dict:
    """optimize() sobre el escenario base común."""
    return optimize(candidates, objective, constraints, **SCENARIO)


def _indices(result: dict) -> list:
    """Índices de candidatas de cada puesto del ranking, en orden."""
    return [entry["candidate_indices"] for entry in result["ranking"]]


def _solution(result: dict, name: str) -> dict | None:
    return result["scenarios"][name]["solution"]


def _infeasible_by_combo(result: dict) -> dict:
    return {tuple(item["candidate_indices"]): item for item in result["infeasible_combinations"]}


# ============================================================
# Ejemplos calculados a mano
# ============================================================

class TestHandCalculatedExamples:
    """Las 7 combinaciones de HAND, con sus valores calculados a mano."""

    def test_energy_objective_ranking_and_scenarios(self):
        """
        Energía proyectada (kWh) e inversión (USD) de cada combinación:
        {0,1} 800 W × 5 h × 30 d = 120 / 250; {0,1,2} 120 / 250; {1} 150 / 150;
        {1,2} 150 / 150; {0} 240 / 100; {0,2} 240 / 100; {2} 300 / 0.
        Empates en energía: decide la inversión y, después, el número de medidas.
        """
        result = _run(HAND, "energy", {"budget_usd": 1000.0})
        assert result["status"] == "ok"
        assert result["objective_unit"] == "kWh"
        assert result["candidate_count"] == 3
        assert result["evaluated_combinations"] == 7
        assert result["feasible_combinations"] == 7
        assert result["infeasible_combinations"] == []
        assert _indices(result) == [[0, 1], [0, 1, 2], [1], [1, 2], [0], [0, 2], [2]]
        assert [e["objective_value"] for e in result["ranking"]] == pytest.approx([120, 120, 150, 150, 240, 240, 300])
        assert [e["position"] for e in result["ranking"]] == [1, 2, 3, 4, 5, 6, 7]

        top = result["ranking"][0]
        assert top["measure_types"] == ["reduce_power", "reduce_hours"]
        assert top["measure_count"] == 2
        assert top["objective_savings"] == pytest.approx(180.0)
        assert top["energy_savings_kwh"] == pytest.approx(180.0)
        assert top["cost_savings_usd"] == pytest.approx(36.0)  # 60 − 120 × 0.2
        assert top["co2_savings_kg"] == pytest.approx(90.0)  # 150 − 120 × 0.5
        assert top["investment_usd"] == 250.0
        # Retorno simple: 250 USD / (36 USD × 365/30) = 250/438 años.
        assert top["simple_payback_years"] == pytest.approx(250.0 / 438.0)
        assert top["savings_per_usd"] == pytest.approx(180.0 / 250.0)
        assert top["power_w"] == pytest.approx(800.0)
        assert top["daily_hours"] == pytest.approx(5.0)
        assert top["not_computable_indices"] == []

        # Conservador: menor inversión (100 USD: {0} y {0,2}) y menos medidas ⇒ {0}.
        assert _solution(result, "conservative")["candidate_indices"] == [0]
        # Equilibrado: mayor kWh/USD (1.0 en {1} y {1,2}); empate ⇒ menos medidas ⇒ {1}.
        balanced = _solution(result, "balanced")
        assert balanced["candidate_indices"] == [1]
        assert balanced["savings_per_usd"] == pytest.approx(1.0)
        # Máximo ahorro: mejor energía dentro del presupuesto = primer puesto del ranking.
        assert _solution(result, "max_savings") == result["ranking"][0]
        for name in SCENARIO_NAMES:
            assert result["scenarios"][name]["criterion"]

    def test_cost_objective_ranking_and_scenarios(self):
        """
        Costo proyectado (USD): {0,1,2} 120 × 0.15 = 18; {1,2} 150 × 0.15 = 22.5;
        {0,1} 120 × 0.2 = 24; {1} 30; {0,2} 240 × 0.15 = 36; {2} 45; {0} 48.
        """
        result = _run(HAND, "cost", {"budget_usd": 1000.0})
        assert result["objective_unit"] == "USD"
        assert _indices(result) == [[0, 1, 2], [1, 2], [0, 1], [1], [0, 2], [2], [0]]
        assert [e["objective_value"] for e in result["ranking"]] == pytest.approx([18, 22.5, 24, 30, 36, 45, 48])
        assert [e["objective_savings"] for e in result["ranking"]] == pytest.approx([42, 37.5, 36, 30, 24, 15, 12])
        # {2} cuesta 0 USD y ahorra 15 USD: menor inversión y relación ilimitada.
        assert _solution(result, "conservative")["candidate_indices"] == [2]
        balanced = _solution(result, "balanced")
        assert balanced["candidate_indices"] == [2]
        assert balanced["savings_per_usd"] is None
        assert _solution(result, "max_savings")["candidate_indices"] == [0, 1, 2]

    def test_budget_is_inclusive_and_limits_max_savings(self):
        """Presupuesto 250 USD admite {0,1} (250 USD); con 249 USD, el máximo ahorro pasa a {1}."""
        assert _run(HAND, "energy", {"budget_usd": 250.0})["feasible_combinations"] == 7
        result = _run(HAND, "energy", {"budget_usd": 249.0})
        assert result["feasible_combinations"] == 5
        assert _indices(result) == [[1], [1, 2], [0], [0, 2], [2]]
        assert _solution(result, "max_savings")["candidate_indices"] == [1]
        assert _solution(result, "conservative")["candidate_indices"] == [0]
        assert _solution(result, "balanced")["candidate_indices"] == [1]
        over = _infeasible_by_combo(result)
        assert set(over) == {(0, 1), (0, 1, 2)}
        assert [r["code"] for r in over[(0, 1)]["reasons"]] == ["over_budget"]


# ============================================================
# Presupuesto cero
# ============================================================

class TestZeroBudget:
    def test_only_zero_investment_combinations_remain(self):
        """Presupuesto 0: solo {2} (0 USD) es factible; retorno 0 años."""
        result = _run(HAND, "cost", {"budget_usd": 0.0})
        assert result["status"] == "ok"
        assert _indices(result) == [[2]]
        entry = result["ranking"][0]
        assert entry["investment_usd"] == 0.0
        assert entry["objective_value"] == pytest.approx(45.0)
        assert entry["simple_payback_years"] == 0.0
        assert entry["savings_per_usd"] is None
        for name in SCENARIO_NAMES:
            assert _solution(result, name)["candidate_indices"] == [2]
        assert result["reason_counts"]["over_budget"] == 6

    def test_without_free_candidates_is_no_feasible_solution(self):
        """Presupuesto 0 y todas las candidatas con inversión > 0 ⇒ no_feasible_solution."""
        result = _run([C_POWER, C_HOURS], "energy", {"budget_usd": 0.0})
        assert result["status"] == "no_feasible_solution"
        assert result["ranking"] == []
        assert result["feasible_combinations"] == 0
        assert result["evaluated_combinations"] == 3
        assert all(result["scenarios"][name]["solution"] is None for name in SCENARIO_NAMES)
        assert result["reason_counts"]["over_budget"] == 3
        codes = {r["code"] for item in result["infeasible_combinations"] for r in item["reasons"]}
        assert codes == {"over_budget"}
        assert "no_feasible_solution" in result["message"]

    def test_feasible_without_savings_proposes_no_scenario(self):
        """Solo {2} cabe en el presupuesto y no ahorra energía: ranking sin escenarios."""
        result = _run(HAND, "energy", {"budget_usd": 0.0})
        assert result["status"] == "ok"
        assert _indices(result) == [[2]]
        assert result["ranking"][0]["objective_savings"] == 0.0
        assert all(result["scenarios"][name]["solution"] is None for name in SCENARIO_NAMES)
        assert "no se propone ningún escenario" in result["message"]


# ============================================================
# Candidatas incompatibles y combinaciones que el simulador rechaza
# ============================================================

class TestIncompatibleCandidates:
    def test_incompatible_and_repeated_types_are_infeasible_with_reason(self):
        """
        replace_equipment + improve_efficiency (incompatibles) y dos reduce_power
        (alternativas del mismo tipo) nunca se combinan; el resto sí.
        Energía (kWh): {0,3} 300 W → 90; {0,2} 500 W → 150; {1,3} 700 W × 0.8 → 168;
        {0} 600 W → 180; {3} 700 W → 210; {1,2} 900 W × 0.8 → 216; {1} 240; {2} 270.
        """
        candidates = [
            {"type": "replace_equipment", "new_power_w": 600.0, "investment_usd": 500.0},
            {"type": "improve_efficiency", "current_efficiency": 0.8, "new_efficiency": 1.0, "investment_usd": 300.0},
            {"type": "reduce_power", "value": 100.0, "investment_usd": 50.0},
            {"type": "reduce_power", "value": 300.0, "investment_usd": 120.0},
        ]
        result = _run(candidates, "energy", {"budget_usd": 10_000.0})
        assert result["status"] == "ok"
        assert result["evaluated_combinations"] == 15
        assert result["feasible_combinations"] == 8
        assert _indices(result) == [[0, 3], [0, 2], [1, 3], [0], [3], [1, 2], [1], [2]]
        assert [e["objective_value"] for e in result["ranking"]] == pytest.approx([90, 150, 168, 180, 210, 216, 240, 270])
        assert result["ranking"][0]["power_w"] == pytest.approx(300.0)

        infeasible = _infeasible_by_combo(result)
        expected = {
            combo
            for size in range(1, 5)
            for combo in itertools.combinations(range(4), size)
            if {0, 1} <= set(combo) or {2, 3} <= set(combo)
        }
        assert set(infeasible) == expected
        for item in infeasible.values():
            assert [r["code"] for r in item["reasons"]] == ["simulator_rejected"]
        assert "incompatibles" in infeasible[(0, 1)]["reasons"][0]["message"]
        assert "más de una vez" in infeasible[(2, 3)]["reasons"][0]["message"]

    def test_candidate_rejected_by_simulator_gives_no_feasible_solution(self):
        """Una sustitución que aumenta la potencia es inviable con el motivo del simulador."""
        candidate = {"type": "replace_equipment", "new_power_w": 2000.0, "investment_usd": 100.0}
        result = _run([candidate], "energy", {"budget_usd": 1000.0})
        assert result["status"] == "no_feasible_solution"
        assert result["evaluated_combinations"] == 1
        reasons = result["infeasible_combinations"][0]["reasons"]
        assert [r["code"] for r in reasons] == ["simulator_rejected"]
        assert "aumentar la potencia" in reasons[0]["message"]
        assert result["reason_counts"]["simulator_rejected"] == 1


# ============================================================
# Límites de operación, número de medidas y retorno simple
# ============================================================

class TestOperatingLimitsAndOtherConstraints:
    def test_min_daily_hours_and_min_power(self):
        """
        Mínimos 8 h/día y 700 W. Estado resultante: {0} 6 h; {1} 800 W; {2} 600 W;
        {1,2} 600 − 200 = 400 W. Solo {1} (800 W, 10 h) es factible.
        """
        candidates = [
            {"type": "reduce_hours", "value": 4.0, "investment_usd": 0.0},
            {"type": "reduce_power", "value": 200.0, "investment_usd": 0.0},
            {"type": "replace_equipment", "new_power_w": 600.0, "investment_usd": 0.0},
        ]
        constraints = {"budget_usd": 0.0, "min_daily_hours": 8.0, "min_power_w": 700.0}
        result = _run(candidates, "energy", constraints)
        assert result["status"] == "ok"
        assert _indices(result) == [[1]]
        assert result["ranking"][0]["power_w"] == pytest.approx(800.0)
        assert result["ranking"][0]["daily_hours"] == pytest.approx(10.0)

        infeasible = _infeasible_by_combo(result)
        assert [r["code"] for r in infeasible[(0,)]["reasons"]] == ["below_min_daily_hours"]
        assert "Horas/día resultantes 6" in infeasible[(0,)]["reasons"][0]["message"]
        assert [r["code"] for r in infeasible[(2,)]["reasons"]] == ["below_min_power"]
        assert [r["code"] for r in infeasible[(1, 2)]["reasons"]] == ["below_min_power"]
        assert "400" in infeasible[(1, 2)]["reasons"][0]["message"]
        assert [r["code"] for r in infeasible[(0, 2)]["reasons"]] == ["below_min_daily_hours", "below_min_power"]

    def test_max_measures(self):
        """Con máximo 1 medida, {0,1} queda fuera; ranking por energía: {1} 150, {0} 240."""
        result = _run([C_POWER, C_HOURS], "energy", {"budget_usd": 1000.0, "max_measures": 1})
        assert _indices(result) == [[1], [0]]
        reasons = _infeasible_by_combo(result)[(0, 1)]["reasons"]
        assert [r["code"] for r in reasons] == ["too_many_measures"]

    def test_max_payback(self):
        """
        Retorno simple = inversión / (ahorro USD × 365/30): {0} 100/146 ≈ 0.68 años;
        {1} 150/365 ≈ 0.41; {0,1} 250/438 ≈ 0.57. Con máximo 0.5 años solo queda {1}.
        """
        result = _run([C_POWER, C_HOURS], "cost", {"budget_usd": 1000.0, "max_payback_years": 0.5})
        assert _indices(result) == [[1]]
        assert result["ranking"][0]["simple_payback_years"] == pytest.approx(150.0 / 365.0)
        infeasible = _infeasible_by_combo(result)
        assert [r["code"] for r in infeasible[(0,)]["reasons"]] == ["payback_too_long"]
        assert [r["code"] for r in infeasible[(0, 1)]["reasons"]] == ["payback_too_long"]

    def test_not_computable_candidate(self):
        """optimize_load sin cargo por demanda: not_computable, ahorro 0 y retorno no definido."""
        candidate = {"type": "optimize_load", "peak_reduction_kw": 2.0, "investment_usd": 10.0}
        result = _run([candidate], "cost", {"budget_usd": 100.0})
        assert result["status"] == "ok"
        entry = result["ranking"][0]
        assert entry["not_computable_indices"] == [0]
        assert entry["cost_savings_usd"] == 0.0
        assert entry["simple_payback_years"] is None
        assert all(result["scenarios"][name]["solution"] is None for name in SCENARIO_NAMES)

        constrained = _run([candidate], "cost", {"budget_usd": 100.0, "max_payback_years": 5.0})
        assert constrained["status"] == "no_feasible_solution"
        reasons = constrained["infeasible_combinations"][0]["reasons"]
        assert [r["code"] for r in reasons] == ["payback_undefined"]


# ============================================================
# Validación de entradas del servicio
# ============================================================

@pytest.mark.parametrize(
    "candidates, objective, constraints, fragment",
    [
        pytest.param([C_POWER] * 11, "energy", {"budget_usd": 1.0}, "como máximo 10", id="mas_de_10_candidatas"),
        pytest.param([], "energy", {"budget_usd": 1.0}, "al menos una", id="sin_candidatas"),
        pytest.param(HAND, "carbon", {"budget_usd": 1.0}, "Objetivo no admitido", id="objetivo_desconocido"),
        pytest.param(HAND, "energy", {}, "budget_usd", id="sin_presupuesto"),
        pytest.param(HAND, "energy", {"budget_usd": 1.0, "budget": 5.0}, "no admitidas", id="restriccion_desconocida"),
        pytest.param(HAND, "energy", {"budget_usd": -1.0}, "negativo", id="presupuesto_negativo"),
        pytest.param(HAND, "energy", {"budget_usd": 1.0, "min_daily_hours": 25.0}, "24", id="horas_minimas_sobre_24"),
        pytest.param(HAND, "energy", {"budget_usd": 1.0, "max_measures": 0}, "entero >= 1", id="max_medidas_cero"),
        pytest.param(
            [{"type": "reduce_power", "value": 100.0}], "energy", {"budget_usd": 1.0}, "investment_usd",
            id="candidata_sin_inversion",
        ),
        pytest.param(
            [{"type": "teleport", "investment_usd": 0.0}], "energy", {"budget_usd": 1.0}, "no admitido",
            id="tipo_desconocido",
        ),
    ],
)
def test_invalid_inputs_raise_value_error(candidates, objective, constraints, fragment):
    """Entrada estructuralmente inválida ⇒ ValueError con mensaje claro (el router responderá 422)."""
    with pytest.raises(ValueError, match=fragment):
        _run(candidates, objective, constraints)


def test_invalid_base_scenario_raises_value_error():
    """Un escenario base inválido invalida la petición (lo valida el simulador)."""
    with pytest.raises(ValueError):
        optimize(
            HAND, "energy", {"budget_usd": 1.0},
            base={"power_w": 0.0, "daily_hours": 10.0}, period_days=PERIOD, tariff_usd_kwh=TARIFF, emission_factor=EF,
        )


# ============================================================
# Esquemas y contrato del resultado
# ============================================================

def _request(**overrides) -> dict:
    """Cuerpo válido de POST /api/optimization/optimize con los campos indicados sustituidos."""
    return {**SCENARIO, "candidates": HAND, "objective": "energy", "constraints": {"budget_usd": 1000.0}, **overrides}


class TestSchemasAndContract:
    def test_literals_match_service_constants(self):
        assert get_args(Objective) == OBJECTIVES
        assert get_args(InfeasibilityCode) == REASON_CODES

    def test_request_round_trip_matches_direct_call(self):
        """La petición validada y volcada da el mismo resultado que la llamada directa."""
        payload = OptimizeRequest.model_validate(_request()).model_dump()
        result = optimize(
            payload["candidates"],
            payload["objective"],
            payload["constraints"],
            base=payload["base"],
            period_days=payload["period_days"],
            tariff_usd_kwh=payload["tariff_usd_kwh"],
            emission_factor=payload["emission_factor"],
        )
        direct = _run(HAND, "energy", {"budget_usd": 1000.0})
        assert result["ranking"] == direct["ranking"]
        assert result["scenarios"] == direct["scenarios"]
        assert result["constraints"] == {
            "budget_usd": 1000.0,
            "min_daily_hours": None,
            "min_power_w": None,
            "max_measures": None,
            "max_payback_years": None,
        }

    def test_result_matches_schema_and_metadata(self):
        """El dict del servicio valida contra OptimizeResult, sin campos de más."""
        result = _run(HAND, "energy", {"budget_usd": 1000.0})
        model = OptimizeResult.model_validate(result)
        assert set(result) == set(OptimizeResult.model_fields)
        assert model.data_source == "simulated"
        assert model.optimality_scope == "evaluated_set"
        assert "No es un óptimo global" in result["message"]
        assert "conjunto evaluado" in result["message"]
        assert result["ranking_criterion"]
        assert result["tie_breakers"]
        # Supuestos: primero los del simulador base; después los del optimizador y las medidas.
        base_assumptions = apply_measures(BASE, [], PERIOD, TARIFF, EF)["assumptions"]
        assert result["assumptions"][: len(base_assumptions)] == base_assumptions
        assert any(item.startswith("[reduce_power]") for item in result["assumptions"])
        assert len(result["assumptions"]) == len(set(result["assumptions"]))

    def test_infeasible_result_matches_schema(self):
        result = _run([C_POWER, C_HOURS], "energy", {"budget_usd": 0.0})
        model = OptimizeResult.model_validate(result)
        assert model.status == "no_feasible_solution"
        assert model.reason_counts["over_budget"] == 3

    def test_result_is_deterministic(self):
        assert _run(HAND, "cost", {"budget_usd": 200.0}) == _run(HAND, "cost", {"budget_usd": 200.0})

    @pytest.mark.parametrize(
        "payload",
        [
            pytest.param(_request(candidates=[C_POWER] * 11), id="mas_de_10_candidatas"),
            pytest.param(_request(candidates=[]), id="sin_candidatas"),
            pytest.param(_request(candidates=[{"type": "reduce_power", "value": 100.0}]), id="candidata_sin_inversion"),
            pytest.param(_request(objective="carbon"), id="objetivo_desconocido"),
            pytest.param(_request(constraints={}), id="sin_presupuesto"),
            pytest.param(_request(constraints={"budget_usd": 1.0, "budget": 2.0}), id="restriccion_desconocida"),
            pytest.param(_request(constraints={"budget_usd": float("inf")}), id="presupuesto_infinito"),
            pytest.param(_request(constraints={"budget_usd": 1.0, "max_measures": 11}), id="max_medidas_sobre_10"),
            pytest.param(_request(extra_field=1), id="campo_desconocido"),
            pytest.param(_request(period_days=3651), id="periodo_sobre_el_tope"),
            pytest.param(
                _request(candidates=[{
                    "type": "power_factor_correction", "current_power_factor": 0.8, "target_power_factor": 1.0,
                    "current_a": 1e200, "resistance_ohm": 0.5, "investment_usd": 10.0,
                }]),
                id="corriente_1e200",
            ),
        ],
    )
    def test_request_schema_rejects_invalid_payloads(self, payload):
        """Campos ausentes, fuera de rango, no finitos o desconocidos ⇒ ValidationError (HTTP 422)."""
        with pytest.raises(ValidationError):
            OptimizeRequest.model_validate(payload)


# ============================================================
# Topes de plausibilidad de schemas_simulation.py (los hereda el optimizador)
# ============================================================

MEASURE_CAPS = [
    ("value", 1e9),
    ("investment_usd", 1e12),
    ("new_power_w", 1e9),
    ("kwp", 1e6),
    ("export_price_usd_kwh", 1e4),
    ("tariff_usd_kwh", 1e4),
    ("peak_reduction_kw", 1e6),
    ("demand_charge_usd_per_kw_day", 1e9),
    ("reactive_penalty_usd_per_day", 1e9),
    ("current_a", 1e5),
    ("resistance_ohm", 1e6),
    ("peak_price_usd_kwh", 1e4),
    ("offpeak_price_usd_kwh", 1e4),
]

SCENARIO_AT_CAPS = {
    "base": {"power_w": 1e9, "daily_hours": 24.0},
    "period_days": 3650,
    "tariff_usd_kwh": 1e4,
    "emission_factor": 10.0,
}


class TestSimulationCaps:
    """Topes superiores añadidos a schemas_simulation.py (petición del simulador y del optimizador)."""

    @pytest.mark.parametrize("field, cap", MEASURE_CAPS)
    def test_measure_field_cap(self, field, cap):
        """El tope se admite; el doble se rechaza."""
        SimulationMeasure(type="reduce_power", **{field: cap})
        with pytest.raises(ValidationError):
            SimulationMeasure(type="reduce_power", **{field: cap * 2})

    def test_change_tariff_value_uses_tariff_cap(self):
        """En change_tariff, `value` es una tarifa: tope 1e4 USD/kWh."""
        SimulationMeasure(type="change_tariff", value=1e4)
        with pytest.raises(ValidationError):
            SimulationMeasure(type="change_tariff", value=2e4)

    @pytest.mark.parametrize(
        "overrides",
        [
            pytest.param({"base": {"power_w": 2e9, "daily_hours": 24.0}}, id="potencia"),
            pytest.param({"period_days": 3651}, id="periodo"),
            pytest.param({"tariff_usd_kwh": 2e4}, id="tarifa"),
            pytest.param({"emission_factor": 11.0}, id="factor_emision"),
        ],
    )
    def test_scenario_parameter_caps(self, overrides):
        ScenarioRequest.model_validate(SCENARIO_AT_CAPS)
        with pytest.raises(ValidationError):
            ScenarioRequest.model_validate({**SCENARIO_AT_CAPS, **overrides})

    def test_current_1e200_rejected_by_simulation_schema(self):
        """Regresión: current_a = 1e200 desbordaba I² en calc_joule_losses (HTTP 500); ahora es 422."""
        payload = {
            **SCENARIO,
            "measures": [{
                "type": "power_factor_correction", "current_power_factor": 0.8, "target_power_factor": 1.0,
                "current_a": 1e200, "resistance_ohm": 0.5,
            }],
        }
        with pytest.raises(ValidationError):
            ScenarioRequest.model_validate(payload)

    def test_simulator_and_optimizer_stay_finite_at_the_caps(self):
        """Con todas las magnitudes en su tope, ninguna cifra desborda a inf/NaN."""
        measures = [
            {"type": "replace_equipment", "new_power_w": 1e9, "investment_usd": 1e12},
            {"type": "optimize_load", "peak_reduction_kw": 1e6, "demand_charge_usd_per_kw_day": 1e9, "investment_usd": 1e12},
            {
                "type": "add_renewable", "kwp": 1e6, "peak_sun_hours": 24.0, "performance_ratio": 1.0,
                "export_price_usd_kwh": 1e4, "investment_usd": 1e12,
            },
            {
                "type": "power_factor_correction", "current_power_factor": 0.5, "target_power_factor": 1.0,
                "current_a": 1e5, "resistance_ohm": 1e6, "reactive_penalty_usd_per_day": 1e9, "investment_usd": 1e12,
            },
            {
                "type": "change_schedule", "value": 1.0, "peak_price_usd_kwh": 1e4, "offpeak_price_usd_kwh": 0.0,
                "investment_usd": 1e12,
            },
            {"type": "change_tariff", "tariff_usd_kwh": 1e4, "investment_usd": 1e12},
        ]
        request = ScenarioRequest.model_validate({**SCENARIO_AT_CAPS, "measures": measures}).model_dump()
        simulated = apply_measures(
            request["base"], request["measures"], request["period_days"],
            request["tariff_usd_kwh"], request["emission_factor"],
        )
        ScenarioResult.model_validate(simulated)
        numbers = [value for value in simulated.values() if isinstance(value, float)]
        numbers += [pair[side] for key in ("tariff_usd_kwh", "daily_hours", "efficiency")
                    for pair in [simulated["sensitivity"][key]] for side in ("low", "high")]
        assert numbers and all(math.isfinite(number) for number in numbers)

        result = optimize(measures, "cost", {"budget_usd": 1e13}, **SCENARIO_AT_CAPS)
        assert result["status"] == "ok"
        assert result["evaluated_combinations"] == 63
        OptimizeResult.model_validate(result)


# ============================================================
# Pruebas de propiedad (sin Hypothesis: semillas fijas + NumPy)
# ============================================================

PROPERTY_SEEDS = range(100)

BASELINE_FIELDS = {"energy": "energy_kwh", "cost": "cost_usd", "emissions": "co2_kg"}
SAVINGS_FIELDS = {"energy": "energy_savings_kwh", "cost": "cost_savings_usd", "emissions": "co2_savings_kg"}


def _random_scenario(rng: np.random.Generator) -> dict:
    """Escenario base reproducible: 100-5000 W, 1-24 h/día, 1-365 días."""
    return {
        "base": {"power_w": float(rng.uniform(100.0, 5000.0)), "daily_hours": float(rng.uniform(1.0, 24.0))},
        "period_days": int(rng.integers(1, 366)),
        "tariff_usd_kwh": float(rng.uniform(0.05, 0.5)),
        "emission_factor": float(rng.uniform(0.0, 1.0)),
    }


def _random_candidate(rng: np.random.Generator, base: dict) -> dict:
    """
    Una candidata de cualquiera de los 9 tipos (repetibles), con inversión 0 en el
    20 % de los casos. Incluye casos que el simulador rechaza (sustitución que sube
    la potencia) y casos not_computable (FV sin performance ratio, carga sin cargo
    por demanda).
    """
    kind = int(rng.integers(0, 9))
    power, hours = base["power_w"], base["daily_hours"]
    if kind == 0:
        candidate = {"type": "reduce_power", "value": float(rng.uniform(0.0, 0.8 * power))}
    elif kind == 1:
        candidate = {"type": "reduce_hours", "value": float(rng.uniform(0.0, 0.8 * hours))}
    elif kind == 2:
        factor = rng.uniform(1.05, 1.5) if rng.random() < 0.15 else rng.uniform(0.3, 1.0)
        candidate = {"type": "replace_equipment", "new_power_w": float(power * factor)}
        if rng.random() < 0.5:
            current = float(rng.uniform(0.5, 0.9))
            candidate.update(current_efficiency=current, new_efficiency=float(rng.uniform(current, 1.0)))
    elif kind == 3:
        current = float(rng.uniform(0.5, 0.9))
        candidate = {
            "type": "improve_efficiency",
            "current_efficiency": current,
            "new_efficiency": float(rng.uniform(current, 1.0)),
        }
    elif kind == 4:
        candidate = {
            "type": "add_renewable",
            "kwp": float(rng.uniform(0.0, 3.0)),
            "peak_sun_hours": float(rng.uniform(2.0, 7.0)),
        }
        if rng.random() < 0.75:
            candidate["performance_ratio"] = float(rng.uniform(0.6, 0.9))
    elif kind == 5:
        candidate = {"type": "optimize_load", "peak_reduction_kw": float(rng.uniform(0.0, 5.0))}
        if rng.random() < 0.7:
            candidate["demand_charge_usd_per_kw_day"] = float(rng.uniform(0.0, 1.0))
    elif kind == 6:
        candidate = {"type": "change_tariff", "tariff_usd_kwh": float(rng.uniform(0.05, 0.5))}
    elif kind == 7:
        peak = float(rng.uniform(0.1, 0.4))
        candidate = {
            "type": "change_schedule",
            "value": float(rng.uniform(0.0, 1.0)),
            "peak_price_usd_kwh": peak,
            "offpeak_price_usd_kwh": float(rng.uniform(0.0, peak)),
        }
    else:
        current_pf = float(rng.uniform(0.6, 0.9))
        candidate = {
            "type": "power_factor_correction",
            "current_power_factor": current_pf,
            "target_power_factor": float(rng.uniform(current_pf, 1.0)),
            "current_a": float(rng.uniform(0.0, 30.0)),
            "resistance_ohm": float(rng.uniform(0.0, 1.0)),
            "reactive_penalty_usd_per_day": float(rng.uniform(0.0, 2.0)),
        }
    candidate["investment_usd"] = 0.0 if rng.random() < 0.2 else round(float(rng.uniform(1.0, 2000.0)), 2)
    return candidate


def _random_candidates(rng: np.random.Generator, base: dict) -> list:
    """De 1 a 6 candidatas (hasta 63 combinaciones)."""
    return [_random_candidate(rng, base) for _ in range(int(rng.integers(1, 7)))]


def _random_constraints(rng: np.random.Generator, candidates: list, base: dict) -> dict:
    """Presupuesto (a veces 0 o exactamente la inversión de un subconjunto) y límites opcionales."""
    investments = [candidate["investment_usd"] for candidate in candidates]
    roll = rng.random()
    if roll < 0.1:
        budget = 0.0
    elif roll < 0.25:
        budget = math.fsum(value for value in investments if rng.random() < 0.5)
    else:
        budget = float(rng.uniform(0.0, 1.2 * math.fsum(investments)))
    constraints = {"budget_usd": budget}
    if rng.random() < 0.4:
        constraints["min_daily_hours"] = float(rng.uniform(0.0, base["daily_hours"]))
    if rng.random() < 0.4:
        constraints["min_power_w"] = float(rng.uniform(0.0, base["power_w"]))
    if rng.random() < 0.4:
        constraints["max_measures"] = int(rng.integers(1, len(candidates) + 1))
    if rng.random() < 0.3:
        constraints["max_payback_years"] = float(rng.uniform(0.0, 5.0))
    return constraints


def _independent_check(candidates: list, indices: tuple, constraints: dict, scenario: dict) -> tuple:
    """
    Recalcula sin el optimizador si la combinación `indices` es factible.

    Returns:
        (violaciones, resultado del simulador o None, potencia W, horas/día).
        La potencia y las horas siguen las reglas de estado del simulador.
    """
    chosen = [dict(candidates[index]) for index in indices]
    try:
        simulation = apply_measures(
            scenario["base"], chosen, scenario["period_days"], scenario["tariff_usd_kwh"], scenario["emission_factor"]
        )
    except ValueError:
        return ["simulator_rejected"], None, None, None
    violations = []
    if math.fsum(candidate["investment_usd"] for candidate in chosen) > constraints["budget_usd"]:
        violations.append("over_budget")
    max_measures = constraints.get("max_measures")
    if max_measures is not None and len(indices) > max_measures:
        violations.append("too_many_measures")
    by_type = {candidate["type"]: candidate for candidate in chosen}
    power_w = scenario["base"]["power_w"]
    if "replace_equipment" in by_type:
        power_w = by_type["replace_equipment"]["new_power_w"]
    if "reduce_power" in by_type:
        power_w = max(0.0, power_w - by_type["reduce_power"]["value"])
    daily_hours = scenario["base"]["daily_hours"]
    if "reduce_hours" in by_type:
        daily_hours = max(0.0, daily_hours - by_type["reduce_hours"]["value"])
    if constraints.get("min_daily_hours") is not None and daily_hours < constraints["min_daily_hours"]:
        violations.append("below_min_daily_hours")
    if constraints.get("min_power_w") is not None and power_w < constraints["min_power_w"]:
        violations.append("below_min_power")
    max_payback = constraints.get("max_payback_years")
    if max_payback is not None:
        payback = simulation["simple_payback_years"]
        if payback is None or payback > max_payback:
            violations.append("payback")
    return violations, simulation, power_w, daily_hours


def _energy_follows_operating_state(candidates: list, indices: tuple) -> bool:
    """True si la energía proyectada es exactamente potencia × horas × días (sin eficiencia ni FV)."""
    chosen = [candidates[index] for index in indices]
    types = {candidate["type"] for candidate in chosen}
    if types & {"improve_efficiency", "add_renewable"}:
        return False
    return not any(c["type"] == "replace_equipment" and c.get("current_efficiency") is not None for c in chosen)


# Feature: energiaviva-v7-competition, Property 15: Factibilidad del optimizador
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_15_every_returned_solution_satisfies_all_constraints(seed):
    """
    Para toda lista de candidatas y restricciones, toda solución devuelta (ranking y
    escenarios) es aceptada por el simulador y respeta el presupuesto, los límites de
    operación, el número máximo de medidas y el retorno simple máximo; el conjunto
    factible coincide con un recálculo independiente por fuerza bruta; y el resultado
    es no_feasible_solution exactamente cuando ninguna combinación evaluada es factible.

    **Validates: Requirements 12.2, 12.5**
    """
    rng = np.random.default_rng(seed)
    scenario = _random_scenario(rng)
    candidates = _random_candidates(rng, scenario["base"])
    constraints = _random_constraints(rng, candidates, scenario["base"])
    objective = OBJECTIVES[int(rng.integers(0, len(OBJECTIVES)))]
    context = f"seed={seed}, objective={objective}, types={[c['type'] for c in candidates]}, constraints={constraints}"

    result = optimize(candidates, objective, constraints, **scenario)

    combos = [combo for size in range(1, len(candidates) + 1) for combo in itertools.combinations(range(len(candidates)), size)]
    feasible = {combo for combo in combos if not _independent_check(candidates, combo, constraints, scenario)[0]}
    assert result["evaluated_combinations"] == len(combos) == 2 ** len(candidates) - 1, context
    assert result["feasible_combinations"] == len(feasible), context
    assert {tuple(entry["candidate_indices"]) for entry in result["ranking"]} == feasible, context
    reported_infeasible = {tuple(item["candidate_indices"]) for item in result["infeasible_combinations"]}
    assert reported_infeasible == set(combos) - feasible, context
    assert all(item["reasons"] for item in result["infeasible_combinations"]), context

    solutions = list(result["ranking"]) + [
        result["scenarios"][name]["solution"] for name in SCENARIO_NAMES if result["scenarios"][name]["solution"]
    ]
    for solution in solutions:
        indices = tuple(solution["candidate_indices"])
        where = f"{context}, solution={indices}"
        violations, simulation, power_w, daily_hours = _independent_check(candidates, indices, constraints, scenario)
        assert violations == [], where
        assert solution["investment_usd"] <= constraints["budget_usd"], where
        assert solution["investment_usd"] == math.fsum(candidates[index]["investment_usd"] for index in indices), where
        if constraints.get("max_measures") is not None:
            assert solution["measure_count"] <= constraints["max_measures"], where
        if constraints.get("min_daily_hours") is not None:
            assert solution["daily_hours"] >= constraints["min_daily_hours"], where
        if constraints.get("min_power_w") is not None:
            assert solution["power_w"] >= constraints["min_power_w"], where
        if constraints.get("max_payback_years") is not None:
            assert solution["simple_payback_years"] is not None, where
            assert solution["simple_payback_years"] <= constraints["max_payback_years"], where
        # Lo devuelto es lo que calcula el simulador real para esa combinación.
        assert solution["power_w"] == pytest.approx(power_w), where
        assert solution["daily_hours"] == pytest.approx(daily_hours), where
        assert solution["energy_savings_kwh"] == pytest.approx(simulation["savings_kwh"], rel=1e-12, abs=1e-12), where
        assert solution["cost_savings_usd"] == pytest.approx(simulation["savings_usd"], rel=1e-12, abs=1e-12), where
        assert solution["co2_savings_kg"] == pytest.approx(simulation["savings_co2_kg"], rel=1e-12, abs=1e-12), where
        # El estado operativo con el que se comprueban los límites es el del simulador.
        if _energy_follows_operating_state(candidates, indices):
            expected = power_w * daily_hours * scenario["period_days"] / 1000.0
            assert simulation["simulated_energy_kwh"] == pytest.approx(expected, rel=1e-9, abs=1e-9), where

    if feasible:
        assert result["status"] == "ok", context
    else:
        assert result["status"] == "no_feasible_solution", context
        assert result["ranking"] == [], context
        assert all(result["scenarios"][name]["solution"] is None for name in SCENARIO_NAMES), context


# Feature: energiaviva-v7-competition, Property 16: Ranking monótono respecto al objetivo
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_16_ranking_is_monotone_in_the_objective(seed):
    """
    Para todo resultado del optimizador y cada objetivo (energía, costo, emisiones),
    el ranking está ordenado de forma monótona no decreciente según el valor del
    objetivo; los empates siguen los desempates documentados (menor inversión, menos
    medidas, índices en orden lexicográfico); las posiciones son 1..k; el valor del
    objetivo es la magnitud proyectada (base − ahorro) y el escenario de máximo ahorro
    es el primer puesto.

    **Validates: Requirements 12.6**
    """
    rng = np.random.default_rng(10_000 + seed)
    scenario = _random_scenario(rng)
    candidates = _random_candidates(rng, scenario["base"])
    # Todas las combinaciones caben en el presupuesto: rankings largos y con empates.
    constraints = {"budget_usd": math.fsum(candidate["investment_usd"] for candidate in candidates)}
    if rng.random() < 0.3:
        constraints["max_measures"] = int(rng.integers(1, len(candidates) + 1))

    for objective in OBJECTIVES:
        context = f"seed={seed}, objective={objective}, types={[c['type'] for c in candidates]}"
        result = optimize(candidates, objective, constraints, **scenario)
        ranking = result["ranking"]

        assert [entry["position"] for entry in ranking] == list(range(1, len(ranking) + 1)), context
        values = [entry["objective_value"] for entry in ranking]
        assert all(first <= second for first, second in zip(values, values[1:])), context
        keys = [
            (entry["objective_value"], entry["investment_usd"], entry["measure_count"], entry["candidate_indices"])
            for entry in ranking
        ]
        assert all(first < second for first, second in zip(keys, keys[1:])), context

        baseline = result["baseline"][BASELINE_FIELDS[objective]]
        for entry in ranking:
            assert entry["objective_savings"] == entry[SAVINGS_FIELDS[objective]], context
            assert entry["objective_value"] == pytest.approx(
                baseline - entry["objective_savings"], rel=1e-9, abs=1e-9
            ), context

        best = result["scenarios"]["max_savings"]["solution"]
        if best is not None:
            assert best == ranking[0], context
