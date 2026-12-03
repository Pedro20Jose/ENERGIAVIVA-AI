"""
Pruebas del Recommendation_Engine (app/services/recommendations.py, Req 13.1-13.4, 13.6).

Cubren ejemplos por dominio, entradas vacías, Findings de información insuficiente y
'normal', recomendaciones cuantificadas por simulaciones, avisos de personal
cualificado, validación de entradas y la Property 17 (integridad y prioridad).
Sin dobles de prueba: las causas y acciones de los Findings se construyen con las
funciones reales de app/services/ehde.py.
"""

import numpy as np
import pytest

from app.services.ehde import possible_causes, suggested_actions
from app.services.fusion import CLASSIFICATIONS, EVIDENCE_LEVELS
from app.services.recommendations import (
    CATALOG_MEASURES,
    CORRECTIVE_CLASSIFICATIONS,
    DEFAULT_CATALOG,
    DOMAINS,
    FALLBACK_DOMAIN,
    PRIORITIES,
    generate,
    priority_from_score,
    priority_score,
    resolve_domain,
    sort_key,
)
from app.services.simulation import MEASURE_TYPES


def _finding(finding_id="finding-0-3", classification="possible_inefficiency", evidence="high", equipment_type="hvac"):
    """Finding con la forma de ehde.analyze (campos usados por el motor)."""
    return {
        "id": finding_id,
        "classification": classification,
        "evidence_level": evidence,
        "equipment": {"type": equipment_type, "nominal_power_w": 1000.0},
        "possible_causes": possible_causes(classification, "generic"),
        "suggested_actions": suggested_actions(classification, "generic"),
        "deviation": {"absolute_w": 200.0, "relative_pct": 20.0, "direction": "above", "outside_expected_range": True},
    }


def _simulation(sim_id="sim-a", equipment_type="home", contributions=None, **overrides):
    """ScenarioResult: base 300 kWh, 60 USD, 150 kg CO₂ en 30 días."""
    if contributions is None:
        contributions = [{
            "type": "reduce_hours", "energy_savings_kwh": 60.0, "cost_savings_usd": 12.0,
            "co2_savings_kg": 30.0, "investment_usd": 0.0, "status": "applied", "note": "",
        }]
    result = {
        "id": sim_id,
        "equipment_type": equipment_type,
        "base_energy_kwh": 300.0, "base_cost_usd": 60.0, "base_co2_kg": 150.0,
        "savings_kwh": sum(c["energy_savings_kwh"] for c in contributions),
        "savings_usd": sum(c["cost_savings_usd"] for c in contributions),
        "savings_co2_kg": sum(c["co2_savings_kg"] for c in contributions),
        "investment_usd": sum(c["investment_usd"] for c in contributions),
        "simple_payback_years": None,
        "measure_contributions": contributions,
        "assumptions": ["supuesto"],
        "parameters": {"period_days": 30},
        "data_source": "simulated",
    }
    result.update(overrides)
    return result


# ============================================================
# Catálogo y dominios
# ============================================================

def test_catalog_covers_eight_domains_and_fallback_covers_everything():
    assert {entry["domain"] for entry in DEFAULT_CATALOG} == set(DOMAINS)
    assert len({entry["id"] for entry in DEFAULT_CATALOG}) == len(DEFAULT_CATALOG)
    fallback = [e for e in DEFAULT_CATALOG if e["domain"] == FALLBACK_DOMAIN]
    for classification in CORRECTIVE_CLASSIFICATIONS:
        assert any(classification in e["responds_to_classifications"] for e in fallback)
    for measure in CATALOG_MEASURES:
        assert any(measure in e["responds_to_measures"] for e in fallback)
    for entry in DEFAULT_CATALOG:
        assert entry["title"]["es"] and entry["title"]["en"]
        assert entry["confirming_information"]
        assert entry["requires_qualified_professional"] == (entry["hazard"] is not None)


@pytest.mark.parametrize(
    "equipment_type, domain",
    [
        ("home appliance", "home"),
        ("shop lighting", "shop"),
        ("motor", "motor"),
        ("bomba", "pump"),
        ("Compresor de aire", "compressor"),
        ("nevera", "refrigeration"),
        ("hvac", "hvac"),
        ("prensa", "industrial"),
    ],
)
def test_finding_examples_per_domain(equipment_type, domain):
    assert resolve_domain(equipment_type) == domain
    result = generate([_finding(equipment_type=equipment_type)], [])
    recs = result["recommendations"]
    assert recs and result["count"] == len(recs)
    for rec in recs:
        assert rec["domain"] == domain
        assert rec["source_finding_ids"] == ["finding-0-3"] and rec["source_ref"] == "finding-0-3"
        assert rec["source_simulation_ids"] == []
        assert rec["energy_impact"] == rec["economic_impact"] == rec["environmental_impact"] == "not_quantified"
        assert rec["energy_savings_kwh"] is None and rec["cost_savings_usd"] is None
        assert "finding-0-3" in rec["rationale"]["es"] and rec["rationale"]["en"]
        assert rec["confirming_information"]
        assert rec["automated_action"] is False
        assert rec["evidence_level"] == "high"


# ============================================================
# Casos límite
# ============================================================

def test_empty_inputs_produce_no_recommendations():
    result = generate([], [])
    assert result["recommendations"] == [] and result["count"] == 0
    assert result["priority_rule"]["es"] and result["assumptions"]
    assert generate(None, None)["count"] == 0


def test_insufficient_information_only_yields_data_collection():
    findings = [
        _finding("f-2", "insufficient_information", "insufficient", "motor"),
        _finding("f-1", "insufficient_information", "insufficient", "motor"),
        _finding("f-3", "normal", "low", "motor"),
    ]
    recs = generate(findings, [])["recommendations"]
    assert len(recs) == 1
    rec = recs[0]
    assert rec["kind"] == "data_collection"
    assert rec["source_finding_ids"] == ["f-1", "f-2"]
    assert rec["domain"] == "motor"
    assert rec["priority"] == "low"
    assert rec["requires_qualified_professional"] is False


def test_normal_findings_generate_nothing():
    assert generate([_finding("f-1", "normal", "low")], [])["count"] == 0


# ============================================================
# Simulaciones
# ============================================================

def test_simulation_quantifies_impacts_and_priority():
    recs = generate([], [_simulation()])["recommendations"]
    assert len(recs) == 1
    rec = recs[0]
    assert rec["catalog_id"] == "home-usage-schedule" and rec["kind"] == "improvement"
    assert rec["source_simulation_ids"] == ["sim-a"] and rec["source_ref"] == "sim-a"
    assert rec["energy_savings_kwh"] == pytest.approx(60.0)
    assert rec["cost_savings_usd"] == pytest.approx(12.0)
    assert rec["co2_savings_kg"] == pytest.approx(30.0)
    # 20 % de la base en las tres magnitudes: impacto alto
    assert rec["energy_impact"] == rec["economic_impact"] == rec["environmental_impact"] == "high"
    assert rec["simple_payback_years"] == pytest.approx(0.0)
    # 3 + 3 + 3 + 2 × 1 (simulación) + 2 (complejidad baja) + 2 (inversión baja) = 15
    assert rec["priority_score"] == 15 and rec["priority"] == "high"
    assert rec["evidence_level"] is None


def test_not_computable_and_non_positive_contributions_are_ignored():
    contributions = [
        {"type": "add_renewable", "energy_savings_kwh": 0.0, "cost_savings_usd": 0.0,
         "co2_savings_kg": 0.0, "investment_usd": 0.0, "status": "not_computable"},
        {"type": "change_tariff", "energy_savings_kwh": 0.0, "cost_savings_usd": -5.0,
         "co2_savings_kg": 0.0, "investment_usd": 0.0, "status": "applied"},
    ]
    assert generate([], [_simulation(contributions=contributions)])["count"] == 0


def test_compare_result_without_contributions_maps_to_scenario_change():
    sim = _simulation(contributions=[], equipment_type=None)
    sim.update(savings_kwh=108.0, savings_usd=21.6, savings_co2_kg=54.0)
    recs = generate([], [sim])["recommendations"]
    assert [r["catalog_id"] for r in recs] == ["industrial-operation-schedule"]
    assert recs[0]["source_measure_types"] == ["scenario_change"]


def test_finding_and_simulation_merge_and_qualified_notice():
    sim = _simulation(equipment_type="hvac", contributions=[{
        "type": "improve_efficiency", "energy_savings_kwh": 30.0, "cost_savings_usd": 6.0,
        "co2_savings_kg": 15.0, "investment_usd": 500.0, "status": "applied",
    }])
    recs = generate([_finding(equipment_type="hvac")], [sim])["recommendations"]
    merged = next(r for r in recs if r["catalog_id"] == "hvac-maintenance")
    assert merged["source_finding_ids"] == ["finding-0-3"] and merged["source_simulation_ids"] == ["sim-a"]
    assert merged["requires_qualified_professional"] is True and merged["safety_notice"]["es"]
    assert merged["investment_usd"] == pytest.approx(500.0)
    # 500 USD / (6 USD × 365 / 30 días)
    assert merged["simple_payback_years"] == pytest.approx(500.0 / (6.0 * 365.0 / 30.0))


def test_physical_deviation_in_motor_requires_qualified_professional():
    recs = generate([_finding(classification="physical_deviation", equipment_type="motor")], [])["recommendations"]
    assert [r["catalog_id"] for r in recs] == ["motor-inspection"]
    assert recs[0]["requires_qualified_professional"] is True


def test_invalid_inputs_raise_value_error():
    with pytest.raises(ValueError):
        generate([_finding("dup"), _finding("dup")], [])
    with pytest.raises(ValueError):
        generate([_finding("x")], [_simulation("x")])
    with pytest.raises(ValueError):
        generate([], [_simulation(data_source="measured")])
    with pytest.raises(ValueError):
        generate([{"id": "f", "classification": "bad", "evidence_level": "low"}], [])
    with pytest.raises(ValueError):
        generate([], [_simulation(base_energy_kwh=float("nan"))])


def test_generate_is_deterministic():
    findings = [_finding("f-1"), _finding("f-2", "physical_deviation", "medium", "pump")]
    sims = [_simulation(), _simulation("sim-b", "pump")]
    assert generate(findings, sims) == generate(findings, sims)


# ============================================================
# Property 17
# ============================================================

_EQUIPMENT_TYPES = (None, "home", "shop", "motor", "bomba", "compresor", "nevera", "hvac", "prensa")
_IMPACT_ORDER = ("none", "low", "medium", "high")
_EASE_ORDER = ("high", "medium", "low")  # de menos a más fácil
_EVIDENCE_ORDER = (None,) + tuple(EVIDENCE_LEVELS)


def _random_inputs(rng):
    """Findings y simulaciones aleatorios con ids únicos."""
    findings = []
    for k in range(int(rng.integers(0, 8))):
        findings.append({
            "id": f"f-{k}",
            "classification": str(rng.choice(CLASSIFICATIONS)),
            "evidence_level": str(rng.choice(EVIDENCE_LEVELS)),
            "equipment": {"type": _EQUIPMENT_TYPES[int(rng.integers(0, len(_EQUIPMENT_TYPES)))]},
        })
    simulations = []
    for k in range(int(rng.integers(0, 4))):
        base = float(rng.uniform(10.0, 1000.0))
        measures = rng.choice(MEASURE_TYPES, size=int(rng.integers(0, 4)), replace=False)
        contributions = [{
            "type": str(m),
            "energy_savings_kwh": float(rng.uniform(-5.0, 0.4 * base)),
            "cost_savings_usd": float(rng.uniform(-1.0, 0.08 * base)),
            "co2_savings_kg": float(rng.uniform(0.0, 0.2 * base)),
            "investment_usd": float(rng.uniform(0.0, 1000.0)),
            "status": str(rng.choice(["applied", "not_computable"])),
        } for m in measures]
        sim = _simulation(f"s-{k}", _EQUIPMENT_TYPES[int(rng.integers(0, len(_EQUIPMENT_TYPES)))], contributions)
        sim.update(base_energy_kwh=base, base_cost_usd=0.2 * base, base_co2_kg=0.5 * base)
        if not contributions:
            sim.update(savings_kwh=float(rng.uniform(-10.0, 0.5 * base)))
        simulations.append(sim)
    return findings, simulations


# Feature: energiaviva-v7-competition, Property 17: Integridad y prioridad de las recomendaciones
@pytest.mark.parametrize("seed", range(100))
def test_property_17_integrity_and_priority(seed):
    """**Validates: Requirements 13.1, 13.2**"""
    rng = np.random.default_rng(20250717 + seed)
    findings, simulations = _random_inputs(rng)
    by_finding = {f["id"]: f for f in findings}
    sim_ids = {s["id"] for s in simulations}
    result = generate(findings, simulations)
    recs = result["recommendations"]
    assert result["count"] == len(recs)
    assert len({r["id"] for r in recs}) == len(recs)
    assert recs == sorted(recs, key=sort_key)
    for rec in recs:
        sources = rec["source_finding_ids"] + rec["source_simulation_ids"]
        assert sources, "recomendación sin respaldo"
        assert rec["source_ref"] == sources[0]
        assert set(rec["source_finding_ids"]) <= set(by_finding)
        assert set(rec["source_simulation_ids"]) <= sim_ids
        classes = {by_finding[i]["classification"] for i in rec["source_finding_ids"]}
        assert "normal" not in classes
        if rec["kind"] == "data_collection":
            assert classes == {"insufficient_information"} and not rec["source_simulation_ids"]
        else:
            assert classes <= set(CORRECTIVE_CLASSIFICATIONS)
        assert rec["priority"] in PRIORITIES
        score = priority_score(
            energy_impact=rec["energy_impact"],
            economic_impact=rec["economic_impact"],
            environmental_impact=rec["environmental_impact"],
            evidence_level=rec["evidence_level"],
            has_simulation=bool(rec["source_simulation_ids"]),
            complexity=rec["complexity"],
            investment=rec["investment"],
        )
        assert rec["priority_score"] == score and rec["priority"] == priority_from_score(score)
        assert (rec["energy_savings_kwh"] is None) == (not rec["source_simulation_ids"])
        assert rec["automated_action"] is False

    # Monotonía: subir un factor nunca baja la puntuación ni la prioridad.
    factors = {
        "energy_impact": _IMPACT_ORDER, "economic_impact": _IMPACT_ORDER,
        "environmental_impact": _IMPACT_ORDER, "evidence_level": _EVIDENCE_ORDER,
        "complexity": _EASE_ORDER, "investment": _EASE_ORDER,
    }
    base_args = {name: order[int(rng.integers(0, len(order)))] for name, order in factors.items()}
    base_args["has_simulation"] = bool(rng.integers(0, 2))
    base_score = priority_score(**base_args)
    for name, order in factors.items():
        position = order.index(base_args[name])
        if position + 1 < len(order):
            better = priority_score(**{**base_args, name: order[position + 1]})
            assert better >= base_score
            assert PRIORITIES.index(priority_from_score(better)) >= PRIORITIES.index(priority_from_score(base_score))
