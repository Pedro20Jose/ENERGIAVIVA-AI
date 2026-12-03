"""
Pruebas del endpoint POST /api/recommendations/generate (Req 13.7).

Usan TestClient sobre la aplicación real, sin dobles de prueba: la simulación de
ejemplo se obtiene del propio endpoint POST /api/simulation/scenario.
"""

from fastapi.testclient import TestClient

from app.main import app
from app.services.ehde import possible_causes, suggested_actions

client = TestClient(app)

URL = "/api/recommendations/generate"
SIMULATION_URL = "/api/simulation/scenario"

FINDING = {
    "id": "finding-0-5",
    "classification": "possible_inefficiency",
    "evidence_level": "medium",
    "equipment": {"type": "motor", "nominal_power_w": 1000.0},
    "possible_causes": possible_causes("possible_inefficiency", "motor"),
    "suggested_actions": suggested_actions("possible_inefficiency", "motor"),
    "deviation": {"absolute_w": 150.0, "relative_pct": 15.0, "direction": "above", "outside_expected_range": True},
    "confirmed_fault": False,
}


def _simulation() -> dict:
    """ScenarioResult real: 1000 W × 10 h/día × 30 días, reduce_hours 2 h/día (60 kWh)."""
    response = client.post(SIMULATION_URL, json={
        "base": {"power_w": 1000.0, "daily_hours": 10.0},
        "period_days": 30,
        "tariff_usd_kwh": 0.2,
        "emission_factor": 0.5,
        "measures": [{"type": "reduce_hours", "value": 2}],
    })
    assert response.status_code == 200
    return {**response.json(), "id": "sim-1", "equipment_type": "motor"}


def test_generate_with_finding_and_simulation_returns_200():
    response = client.post(URL, json={"findings": [FINDING], "simulations": [_simulation()]})
    assert response.status_code == 200
    body = response.json()
    assert body["count"] == len(body["recommendations"]) >= 1
    for rec in body["recommendations"]:
        sources = rec["source_finding_ids"] + rec["source_simulation_ids"]
        assert sources and set(sources) <= {"finding-0-5", "sim-1"}
        assert rec["source_ref"] == sources[0]
        assert rec["priority"] in ("low", "medium", "high")
        assert rec["automated_action"] is False
    merged = next(r for r in body["recommendations"] if r["catalog_id"] == "motor-load-control")
    assert merged["source_finding_ids"] == ["finding-0-5"] and merged["source_simulation_ids"] == ["sim-1"]
    assert merged["requires_qualified_professional"] is True
    assert merged["energy_savings_kwh"] > 0


def test_generate_with_empty_lists_returns_200():
    response = client.post(URL, json={"findings": [], "simulations": []})
    assert response.status_code == 200
    assert response.json()["recommendations"] == []
    assert client.post(URL, json={}).status_code == 200


def test_invalid_body_returns_422():
    assert client.post(URL, json={"findings": "no-list"}).status_code == 422
    missing = {key: value for key, value in FINDING.items() if key != "classification"}
    assert client.post(URL, json={"findings": [missing]}).status_code == 422
    assert client.post(URL, json={"findings": [], "extra": 1}).status_code == 422
    measured = {**_simulation(), "data_source": "measured"}
    assert client.post(URL, json={"simulations": [measured]}).status_code == 422
    small = {"id": "f", "classification": "normal", "evidence_level": "low"}
    assert client.post(URL, json={"findings": [small] * 501}).status_code == 422


def test_duplicate_ids_return_422_from_service():
    response = client.post(URL, json={"findings": [FINDING, FINDING]})
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)


def test_route_is_in_openapi():
    schema = client.get("/openapi.json").json()
    operation = schema["paths"][URL]["post"]
    assert "recommendations" in operation["tags"]
