"""
Pruebas del Simulador de escenarios (Req 11).

Cubren:
- compare_scenarios (firma compatible con SimulationRequest/SimulationResults).
- apply_measures: cada una de las 9 medidas con valores calculados a mano, el orden
  canónico sin doble conteo, los estados not_computable y las reglas de validación.
- compare_states (base vs alternativo explícito) e identidad (ahorro 0).
- La alineación del resultado con los esquemas Pydantic de schemas_simulation.py.
- Properties 12, 13 y 14 del diseño V7 (≥ 100 iteraciones con semilla fija cada una,
  sin Hypothesis).
"""

import numpy as np
import pytest

from app.models.schemas_simulation import ScenarioResult, SimulationMeasure
from app.services.simulation import (
    DATA_SOURCE,
    apply_measures,
    compare_scenarios,
    compare_states,
)

BASE = {"power_w": 1000.0, "daily_hours": 10.0}
TARIFF = 0.2
EF = 0.5
PERIOD = 30.0
# Energía base del escenario BASE sobre PERIOD días: 1000 W × 10 h × 30 d / 1000.
BASE_ENERGY = 300.0


# ============================================================
# compare_scenarios (legacy, Req 11.7 y compatibilidad de esquema)
# ============================================================

class TestCompareScenarios:
    """compare_scenarios(base_power_w, modified_power_w, daily_hours, tariff, ef, period_days)."""

    def test_known_values(self):
        """Caso a mano: 1500→1200 W, 8 h/día, 0.15 USD/kWh, 0.233 kg/kWh, 30 días."""
        result = compare_scenarios(1500, 1200, 8, 0.15, 0.233, 30)
        assert result["base_energy_kwh"] == pytest.approx(360.0)
        assert result["simulated_energy_kwh"] == pytest.approx(288.0)
        assert result["base_cost_usd"] == pytest.approx(54.0)
        assert result["simulated_cost_usd"] == pytest.approx(43.2)
        assert result["base_co2_kg"] == pytest.approx(83.88)
        assert result["simulated_co2_kg"] == pytest.approx(67.104)
        assert result["savings_kwh"] == pytest.approx(72.0)
        assert result["savings_usd"] == pytest.approx(10.8)
        assert result["savings_co2_kg"] == pytest.approx(16.776)
        assert result["data_source"] == "simulated"

    def test_identical_scenario_has_zero_savings(self):
        """Req 11.7: alternativa idéntica al base ⇒ ahorro cero."""
        result = compare_scenarios(1500, 1500, 8, 0.15, 0.233, 30)
        assert result["savings_kwh"] == 0.0
        assert result["savings_usd"] == 0.0
        assert result["savings_co2_kg"] == 0.0

    def test_result_has_exactly_simulationresults_fields(self):
        """La respuesta trae justo los campos de SimulationResults (schemas.py)."""
        result = compare_scenarios(1500, 1200, 8, 0.15, 0.233, 30)
        assert set(result) == {
            "base_energy_kwh", "simulated_energy_kwh", "base_cost_usd", "simulated_cost_usd",
            "base_co2_kg", "simulated_co2_kg", "savings_kwh", "savings_usd", "savings_co2_kg",
            "data_source",
        }

    @pytest.mark.parametrize(
        "kwargs",
        [
            {"base_power_w": 0},
            {"modified_power_w": -5},
            {"daily_hours": 25},
            {"tariff_usd_kwh": 0},
            {"emission_factor": -1},
            {"period_days": 0},
            {"base_power_w": float("nan")},
        ],
    )
    def test_invalid_inputs_raise(self, kwargs):
        """Entradas fuera de rango o no finitas se rechazan con ValueError."""
        args = {
            "base_power_w": 1500, "modified_power_w": 1200, "daily_hours": 8,
            "tariff_usd_kwh": 0.15, "emission_factor": 0.233, "period_days": 30,
        }
        args.update(kwargs)
        with pytest.raises(ValueError):
            compare_scenarios(**args)


# ============================================================
# apply_measures — cada medida con valores calculados a mano
# ============================================================

class TestApplyMeasuresEnergy:
    """Medidas que reducen la energía activa."""

    def test_reduce_power(self):
        """reduce_power 200 W: 1000→800 W ⇒ energía 240 kWh, ahorro 60 kWh (20 %)."""
        result = apply_measures(BASE, [{"type": "reduce_power", "value": 200}], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(240.0)
        assert result["savings_kwh"] == pytest.approx(60.0)
        assert result["savings_pct"] == pytest.approx(20.0)
        assert result["savings_usd"] == pytest.approx(12.0)
        assert result["savings_co2_kg"] == pytest.approx(30.0)
        assert result["data_source"] == DATA_SOURCE

    def test_reduce_hours(self):
        """reduce_hours 2 h/día: 10→8 h ⇒ energía 240 kWh, ahorro 60 kWh."""
        result = apply_measures(BASE, [{"type": "reduce_hours", "value": 2}], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(240.0)
        assert result["savings_kwh"] == pytest.approx(60.0)

    def test_improve_efficiency_same_useful_output(self):
        """improve_efficiency 0.8→1.0: E_nueva = 300 × 0.8/1.0 = 240 kWh."""
        measure = {"type": "improve_efficiency", "current_efficiency": 0.8, "new_efficiency": 1.0}
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(240.0)
        assert result["savings_kwh"] == pytest.approx(60.0)

    def test_replace_equipment_lower_power_with_payback(self):
        """replace_equipment 1000→600 W, inversión 500 USD ⇒ ahorro 120 kWh y payback finito."""
        measure = {"type": "replace_equipment", "new_power_w": 600, "investment_usd": 500}
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(180.0)
        assert result["savings_kwh"] == pytest.approx(120.0)
        assert result["investment_usd"] == pytest.approx(500.0)
        # ahorro 30 días = 24 USD; anualizado = 24 × 365/30; payback = 500 / anualizado.
        assert result["simple_payback_years"] == pytest.approx(500.0 / (24.0 * 365.0 / 30.0))

    def test_add_renewable_self_consumption_capped(self):
        """FV 1 kWp × 5 h × 0.8 × 30 d = 120 kWh autoconsumidos (< 300) ⇒ proyectada 180 kWh."""
        measure = {"type": "add_renewable", "kwp": 1.0, "peak_sun_hours": 5.0, "performance_ratio": 0.8}
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(180.0)
        assert result["savings_kwh"] == pytest.approx(120.0)

    def test_replace_increasing_power_rejected(self):
        """Una sustitución que sube la potencia no es ahorro: ValueError."""
        with pytest.raises(ValueError, match="aumentar la potencia"):
            apply_measures(BASE, [{"type": "replace_equipment", "new_power_w": 2000}], PERIOD, TARIFF, EF)


class TestApplyMeasuresCostOnly:
    """Medidas que solo afectan el costo (la energía activa no cambia)."""

    def test_change_tariff(self):
        """change_tariff 0.2→0.1: energía igual (300 kWh), costo 60→30 ⇒ ahorro 30 USD, 0 kWh."""
        result = apply_measures(BASE, [{"type": "change_tariff", "tariff_usd_kwh": 0.1}], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(BASE_ENERGY)
        assert result["savings_kwh"] == 0.0
        assert result["simulated_cost_usd"] == pytest.approx(30.0)
        assert result["savings_usd"] == pytest.approx(30.0)

    def test_optimize_load_demand_charge(self):
        """optimize_load 2 kW × 0.5 USD/kW/día × 30 d = 30 USD; energía sin cambio."""
        measure = {"type": "optimize_load", "peak_reduction_kw": 2, "demand_charge_usd_per_kw_day": 0.5}
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["savings_kwh"] == 0.0
        assert result["savings_usd"] == pytest.approx(30.0)

    def test_optimize_load_without_demand_charge_is_not_computable(self):
        """Req 11: sin datos de cargo por demanda ⇒ not_computable y contribución 0."""
        result = apply_measures(BASE, [{"type": "optimize_load", "peak_reduction_kw": 2}], PERIOD, TARIFF, EF)
        assert result["savings_usd"] == 0.0
        contribution = result["measure_contributions"][0]
        assert contribution["status"] == "not_computable"

    def test_change_schedule(self):
        """change_schedule: 50 % de 300 kWh movido de 0.3 a 0.1 ⇒ 0.5×300×0.2 = 30 USD; 0 kWh."""
        measure = {"type": "change_schedule", "value": 0.5, "peak_price_usd_kwh": 0.3, "offpeak_price_usd_kwh": 0.1}
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["savings_kwh"] == 0.0
        assert result["savings_usd"] == pytest.approx(30.0)

    def test_change_schedule_without_tiers_is_not_computable(self):
        """Req 11: sin tarifa por franjas ⇒ not_computable."""
        result = apply_measures(BASE, [{"type": "change_schedule", "value": 0.5}], PERIOD, TARIFF, EF)
        assert result["savings_usd"] == 0.0
        assert result["measure_contributions"][0]["status"] == "not_computable"

    def test_power_factor_reactive_and_losses(self):
        """
        power_factor_correction 0.8→1.0 con I=10 A, R=0.5 Ω y penalización 1 USD/día.
        Pérdidas base 50 W, nuevas 32 W; evitadas (18 W × 300 h)/1000 = 5.4 kWh.
        La energía activa NO cambia (Req 11.3): proyectada = base = 300 kWh.
        """
        measure = {
            "type": "power_factor_correction",
            "current_power_factor": 0.8, "target_power_factor": 1.0,
            "current_a": 10.0, "resistance_ohm": 0.5,
            "reactive_penalty_usd_per_day": 1.0,
        }
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(BASE_ENERGY)
        assert result["savings_kwh"] == 0.0
        assert result["avoided_loss_energy_kwh"] == pytest.approx(5.4)
        # Ahorro de costo: 30 USD reactiva + 5.4 kWh × 0.2 USD/kWh = 31.08 USD.
        assert result["savings_usd"] == pytest.approx(30.0 + 5.4 * TARIFF)

    def test_power_factor_without_data_is_not_computable(self):
        """Req 11: sin penalización reactiva ni corriente/resistencia ⇒ not_computable."""
        measure = {"type": "power_factor_correction", "current_power_factor": 0.8, "target_power_factor": 1.0}
        result = apply_measures(BASE, [measure], PERIOD, TARIFF, EF)
        assert result["savings_usd"] == 0.0
        assert result["measure_contributions"][0]["status"] == "not_computable"


class TestApplyMeasuresCombination:
    """Combinación de medidas en orden canónico, sin doble conteo (Req 11.2)."""

    def test_reduce_power_and_hours_incremental(self):
        """
        reduce_power 200 (1000→800) + reduce_hours 2 (10→8) ⇒ 800×8×30/1000 = 192 kWh.
        Contribuciones incrementales: reduce_power 60 kWh, reduce_hours 48 kWh; suman 108.
        """
        measures = [{"type": "reduce_hours", "value": 2}, {"type": "reduce_power", "value": 200}]
        result = apply_measures(BASE, measures, PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(192.0)
        assert result["savings_kwh"] == pytest.approx(108.0)
        by_type = {c["type"]: c for c in result["measure_contributions"]}
        # El orden canónico pone reduce_power antes que reduce_hours.
        assert by_type["reduce_power"]["energy_savings_kwh"] == pytest.approx(60.0)
        assert by_type["reduce_hours"]["energy_savings_kwh"] == pytest.approx(48.0)
        total = sum(c["energy_savings_kwh"] for c in result["measure_contributions"])
        assert total == pytest.approx(result["savings_kwh"])

    def test_replace_and_improve_are_incompatible(self):
        """Req 11: sustitución y mejora de eficiencia del mismo equipo se rechazan."""
        measures = [
            {"type": "replace_equipment", "new_power_w": 800},
            {"type": "improve_efficiency", "current_efficiency": 0.8, "new_efficiency": 1.0},
        ]
        with pytest.raises(ValueError, match="incompatibles"):
            apply_measures(BASE, measures, PERIOD, TARIFF, EF)

    def test_duplicate_measure_type_rejected(self):
        """Cada tipo de medida aparece a lo sumo una vez."""
        measures = [{"type": "reduce_power", "value": 100}, {"type": "reduce_power", "value": 50}]
        with pytest.raises(ValueError, match="más de una vez"):
            apply_measures(BASE, measures, PERIOD, TARIFF, EF)


class TestApplyMeasuresIdentityAndContract:
    """Identidad, metadatos y alineación con los esquemas Pydantic."""

    def test_no_measures_is_zero_savings(self):
        """Sin medidas ⇒ proyectada = base, ahorro 0 y payback None."""
        result = apply_measures(BASE, [], PERIOD, TARIFF, EF)
        assert result["simulated_energy_kwh"] == pytest.approx(BASE_ENERGY)
        assert result["savings_kwh"] == 0.0
        assert result["simple_payback_years"] is None

    def test_result_is_deterministic(self):
        """Misma entrada ⇒ mismo resultado."""
        measures = [{"type": "reduce_power", "value": 200}]
        assert apply_measures(BASE, measures, PERIOD, TARIFF, EF) == apply_measures(BASE, measures, PERIOD, TARIFF, EF)

    def test_result_matches_schema(self):
        """El dict del servicio valida contra ScenarioResult (contrato frontend/backend)."""
        measures = [
            {"type": "reduce_power", "value": 200, "investment_usd": 100},
            {"type": "change_tariff", "tariff_usd_kwh": 0.15},
        ]
        result = apply_measures(BASE, measures, PERIOD, TARIFF, EF)
        model = ScenarioResult.model_validate(result)
        assert model.data_source == "simulated"
        assert len(model.measure_contributions) == 2
        assert model.assumptions

    def test_metadata_present(self):
        """Todo resultado trae supuestos, parámetros y data_source."""
        result = apply_measures(BASE, [{"type": "reduce_power", "value": 100}], PERIOD, TARIFF, EF)
        assert result["assumptions"]
        assert result["parameters"]["base_power_w"] == 1000.0
        assert result["data_source"] == "simulated"


class TestApplyMeasuresValidation:
    """Validación de entradas (Req 11, 19.1)."""

    @pytest.mark.parametrize(
        "base, period, tariff, ef",
        [
            ({"power_w": 0, "daily_hours": 10}, PERIOD, TARIFF, EF),
            ({"power_w": 1000, "daily_hours": 25}, PERIOD, TARIFF, EF),
            ({"power_w": 1000, "daily_hours": 10}, 0, TARIFF, EF),
            ({"power_w": 1000, "daily_hours": 10}, PERIOD, 0, EF),
            ({"power_w": 1000, "daily_hours": 10}, PERIOD, TARIFF, -1),
            ({"power_w": float("inf"), "daily_hours": 10}, PERIOD, TARIFF, EF),
        ],
    )
    def test_invalid_base_or_params_raise(self, base, period, tariff, ef):
        with pytest.raises(ValueError):
            apply_measures(base, [], period, tariff, ef)

    def test_improve_efficiency_worse_rejected(self):
        """La nueva eficiencia no puede ser menor que la actual."""
        measure = {"type": "improve_efficiency", "current_efficiency": 0.9, "new_efficiency": 0.7}
        with pytest.raises(ValueError, match="no puede ser menor"):
            apply_measures(BASE, [measure], PERIOD, TARIFF, EF)

    def test_unknown_measure_type_rejected(self):
        with pytest.raises(ValueError, match="no admitido"):
            apply_measures(BASE, [{"type": "teleport"}], PERIOD, TARIFF, EF)


class TestCompareStates:
    """compare_states: base contra un alternativo explícito."""

    def test_lower_alternative_saves(self):
        """Alternativo de menor potencia ⇒ ahorro positivo acotado."""
        result = compare_states(BASE, {"power_w": 600, "daily_hours": 10}, PERIOD, TARIFF, EF)
        assert result["base_energy_kwh"] == pytest.approx(BASE_ENERGY)
        assert result["simulated_energy_kwh"] == pytest.approx(180.0)
        assert result["savings_kwh"] == pytest.approx(120.0)
        assert result["data_source"] == "simulated"

    def test_identical_alternative_zero_savings(self):
        """Req 11.7: alternativo idéntico al base ⇒ ahorro cero."""
        result = compare_states(BASE, dict(BASE), PERIOD, TARIFF, EF)
        assert result["savings_kwh"] == 0.0
        assert result["savings_usd"] == 0.0
        assert result["savings_co2_kg"] == 0.0


# ============================================================
# Esquemas Pydantic (validación de contrato)
# ============================================================

class TestSchemas:
    def test_measure_rejects_unknown_field(self):
        """SimulationMeasure prohíbe campos desconocidos (extra='forbid')."""
        with pytest.raises(ValueError):
            SimulationMeasure(type="reduce_power", value=100, bogus=1)

    def test_measure_rejects_non_finite(self):
        """allow_inf_nan=False: NaN/Inf se rechazan (Req 19.1)."""
        with pytest.raises(ValueError):
            SimulationMeasure(type="reduce_power", value=float("nan"))

    def test_measure_rejects_efficiency_out_of_range(self):
        """Eficiencias en (0, 1]."""
        with pytest.raises(ValueError):
            SimulationMeasure(type="improve_efficiency", current_efficiency=0.8, new_efficiency=1.5)


# ============================================================
# Pruebas de propiedad (sin Hypothesis: semillas fijas + NumPy)
# ============================================================

PROPERTY_SEEDS = range(100)
SCENARIOS_PER_SEED = 3
REL_TOL = 1e-9
ABS_TOL = 1e-6


def _random_base(rng: np.random.Generator) -> dict:
    """Escenario base reproducible: potencia 50-5000 W, horas 0.5-24 h/día."""
    return {
        "power_w": float(rng.uniform(50.0, 5000.0)),
        "daily_hours": float(rng.uniform(0.5, 24.0)),
    }


def _random_compatible_measures(rng: np.random.Generator, base: dict) -> list:
    """
    Subconjunto aleatorio de medidas compatibles y bien formadas (status 'applied').

    Nunca combina replace_equipment con improve_efficiency; cada tipo aparece una vez;
    cada medida de reducción se mantiene dentro de rango físico.
    """
    measures = []
    choice = rng.random()
    if choice < 0.33:
        current = float(rng.uniform(0.5, 0.95))
        measures.append({
            "type": "replace_equipment",
            "new_power_w": float(base["power_w"] * rng.uniform(0.3, 1.0)),
            "current_efficiency": current,
            "new_efficiency": float(rng.uniform(current, 1.0)),
            "investment_usd": float(rng.uniform(0.0, 1000.0)),
        })
    elif choice < 0.66:
        current = float(rng.uniform(0.5, 0.95))
        measures.append({
            "type": "improve_efficiency",
            "current_efficiency": current,
            "new_efficiency": float(rng.uniform(current, 1.0)),
            "investment_usd": float(rng.uniform(0.0, 1000.0)),
        })
    if rng.random() < 0.6:
        measures.append({"type": "reduce_power", "value": float(rng.uniform(0.0, base["power_w"]))})
    if rng.random() < 0.6:
        measures.append({"type": "reduce_hours", "value": float(rng.uniform(0.0, base["daily_hours"]))})
    if rng.random() < 0.5:
        measures.append({
            "type": "add_renewable",
            "kwp": float(rng.uniform(0.0, 3.0)),
            "peak_sun_hours": float(rng.uniform(0.0, 8.0)),
            "performance_ratio": float(rng.uniform(0.5, 0.95)),
        })
    if rng.random() < 0.4:
        measures.append({
            "type": "optimize_load",
            "peak_reduction_kw": float(rng.uniform(0.0, 5.0)),
            "demand_charge_usd_per_kw_day": float(rng.uniform(0.0, 1.0)),
        })
    if rng.random() < 0.4:
        current_pf = float(rng.uniform(0.6, 0.9))
        measures.append({
            "type": "power_factor_correction",
            "current_power_factor": current_pf,
            "target_power_factor": float(rng.uniform(current_pf, 1.0)),
            "current_a": float(rng.uniform(0.0, 20.0)),
            "resistance_ohm": float(rng.uniform(0.0, 1.0)),
            "reactive_penalty_usd_per_day": float(rng.uniform(0.0, 2.0)),
        })
    if rng.random() < 0.4:
        peak = float(rng.uniform(0.1, 0.4))
        measures.append({
            "type": "change_schedule",
            "value": float(rng.uniform(0.0, 1.0)),
            "peak_price_usd_kwh": peak,
            "offpeak_price_usd_kwh": float(rng.uniform(0.0, peak)),
        })
    if rng.random() < 0.4:
        measures.append({"type": "change_tariff", "tariff_usd_kwh": float(rng.uniform(0.05, 0.4))})
    rng.shuffle(measures)
    return measures


# Feature: energiaviva-v7-competition, Property 12: Cotas de ahorro del simulador
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_12_savings_bounds_identity_no_double_counting(seed):
    """
    Para todo escenario: 0 ≤ savings_kwh ≤ base_energy; la alternativa idéntica al
    base da ahorro 0; y las contribuciones incrementales por medida suman el ahorro
    total (sin descontar dos veces la misma reducción).

    **Validates: Requirements 11.2, 11.7**
    """
    rng = np.random.default_rng(seed)
    for _ in range(SCENARIOS_PER_SEED):
        base = _random_base(rng)
        tariff = float(rng.uniform(0.05, 0.5))
        ef = float(rng.uniform(0.0, 1.0))
        period = float(rng.uniform(1.0, 365.0))
        measures = _random_compatible_measures(rng, base)
        context = f"seed={seed}, base={base}, measures={[m['type'] for m in measures]}"

        result = apply_measures(base, measures, period, tariff, ef)
        base_energy = result["base_energy_kwh"]
        savings = result["savings_kwh"]

        # Cotas 0 ≤ savings ≤ base_energy.
        assert savings >= -ABS_TOL, context
        assert savings <= base_energy + ABS_TOL * max(1.0, base_energy), context

        # Sin doble conteo: las contribuciones de energía suman el ahorro total.
        total = sum(c["energy_savings_kwh"] for c in result["measure_contributions"])
        assert total == pytest.approx(savings, rel=REL_TOL, abs=ABS_TOL), context

        # Identidad: sin medidas, ahorro exactamente 0.
        identity = apply_measures(base, [], period, tariff, ef)
        assert identity["savings_kwh"] == 0.0, context
        # Identidad por comparación directa: alternativo idéntico al base ⇒ 0.
        same = compare_states(base, dict(base), period, tariff, ef)
        assert same["savings_kwh"] == 0.0, context


def _random_power_factor_measure(rng: np.random.Generator) -> dict:
    """Medida power_factor_correction aleatoria, con y sin datos de pérdidas."""
    current_pf = float(rng.uniform(0.6, 0.95))
    measure = {
        "type": "power_factor_correction",
        "current_power_factor": current_pf,
        "target_power_factor": float(rng.uniform(current_pf, 1.0)),
    }
    if rng.random() < 0.7:
        measure["current_a"] = float(rng.uniform(0.0, 30.0))
        measure["resistance_ohm"] = float(rng.uniform(0.0, 2.0))
    if rng.random() < 0.7:
        measure["reactive_penalty_usd_per_day"] = float(rng.uniform(0.0, 3.0))
    return measure


# Feature: energiaviva-v7-competition, Property 13: La corrección del factor de potencia no reduce la energía activa
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_13_power_factor_does_not_reduce_active_energy(seed):
    """
    Para todo escenario cuya única medida es power_factor_correction, la energía
    activa proyectada es igual a la energía activa base (el ahorro de energía es 0),
    aunque el costo pueda bajar por el cargo reactivo o las pérdidas I²R.

    **Validates: Requirements 11.3**
    """
    rng = np.random.default_rng(seed)
    for _ in range(SCENARIOS_PER_SEED):
        base = _random_base(rng)
        tariff = float(rng.uniform(0.05, 0.5))
        ef = float(rng.uniform(0.0, 1.0))
        period = float(rng.uniform(1.0, 365.0))
        measure = _random_power_factor_measure(rng)
        context = f"seed={seed}, base={base}, measure={measure}"

        result = apply_measures(base, [measure], period, tariff, ef)
        assert result["simulated_energy_kwh"] == pytest.approx(
            result["base_energy_kwh"], rel=REL_TOL, abs=ABS_TOL
        ), context
        assert abs(result["savings_kwh"]) <= ABS_TOL, context


# Feature: energiaviva-v7-competition, Property 14: Linealidad del período de simulación
@pytest.mark.parametrize("seed", PROPERTY_SEEDS)
def test_property_14_period_linearity(seed):
    """
    Para todo escenario y factor k > 0, escalar period_days por k escala la energía,
    el costo y las emisiones (base y proyectadas) por k.

    **Validates: Requirements 11.4**
    """
    rng = np.random.default_rng(seed)
    for _ in range(SCENARIOS_PER_SEED):
        base = _random_base(rng)
        tariff = float(rng.uniform(0.05, 0.5))
        ef = float(rng.uniform(0.0, 1.0))
        period = float(rng.uniform(1.0, 200.0))
        k = float(rng.uniform(0.1, 10.0))
        measures = _random_compatible_measures(rng, base)
        context = f"seed={seed}, k={k}, measures={[m['type'] for m in measures]}"

        base_result = apply_measures(base, measures, period, tariff, ef)
        scaled_result = apply_measures(base, measures, period * k, tariff, ef)

        for field in (
            "base_energy_kwh", "simulated_energy_kwh",
            "base_cost_usd", "simulated_cost_usd",
            "base_co2_kg", "simulated_co2_kg",
        ):
            expected = base_result[field] * k
            assert scaled_result[field] == pytest.approx(expected, rel=1e-7, abs=ABS_TOL), f"{context}, {field}"
