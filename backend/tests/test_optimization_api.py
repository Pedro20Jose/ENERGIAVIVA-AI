"""
Pruebas del endpoint del Optimizador (POST /api/optimization/optimize, Req 12).

Cubren:
- 200 con dos candidatas compatibles y presupuesto suficiente: status 'ok' y la
  combinación de ambas en primer lugar (cifras a mano).
- 200 con status 'no_feasible_solution' (presupuesto 0 y candidatas con inversión).
- 422 con 11 candidatas y con un campo desconocido.
- Registro del router en app.main: ruta en el esquema OpenAPI con el tag
  "optimization" y response_model OptimizeResult.

Usan TestClient sobre la aplicación real, sin dobles de prueba.
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

OPTIMIZE_URL = "/api/optimization/optimize"

# Base: 1000 W × 10 h/día × 30 días / 1000 = 300 kWh.
# reduce_power 200 W + reduce_hours 5 h/día: 800 W × 5 h × 30 d / 1000 = 120 kWh ⇒ ahorro 180 kWh.
C_POWER = {"type": "reduce_power", "value": 200.0, "investment_usd": 100.0}
C_HOURS = {"type": "reduce_hours", "value": 5.0, "investment_usd": 150.0}


def _request(**overrides) -> dict:
    """Cuerpo válido con los campos indicados sustituidos."""
    return {
        "base": {"power_w": 1000.0, "daily_hours": 10.0},
        "period_days": 30,
        "tariff_usd_kwh": 0.2,
        "emission_factor": 0.5,
        "candidates": [C_POWER, C_HOURS],
        "objective": "energy",
        "constraints": {"budget_usd": 1000.0},
        **overrides,
    }


def test_two_compatible_candidates_with_budget_return_200_ok():
    response = client.post(OPTIMIZE_URL, json=_request())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "ok"
    assert body["data_source"] == "simulated"
    assert body["optimality_scope"] == "evaluated_set"
    assert body["evaluated_combinations"] == 3
    assert body["feasible_combinations"] == 3
    top = body["ranking"][0]
    assert top["measure_types"] == ["reduce_power", "reduce_hours"]
    assert abs(top["objective_savings"] - 180.0) < 1e-6
    assert abs(top["investment_usd"] - 250.0) < 1e-9


def test_zero_budget_returns_200_no_feasible_solution():
    response = client.post(OPTIMIZE_URL, json=_request(constraints={"budget_usd": 0.0}))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "no_feasible_solution"
    assert body["ranking"] == []
    assert body["feasible_combinations"] == 0
    assert body["reason_counts"]["over_budget"] == 3


def test_eleven_candidates_return_422():
    response = client.post(OPTIMIZE_URL, json=_request(candidates=[C_POWER] * 11))
    assert response.status_code == 422


def test_unknown_field_returns_422():
    response = client.post(OPTIMIZE_URL, json=_request(unexpected_field=1))
    assert response.status_code == 422


def test_route_is_in_openapi_with_tag_and_response_model():
    schema = client.get("/openapi.json").json()
    operation = schema["paths"][OPTIMIZE_URL]["post"]
    assert "optimization" in operation["tags"]
    ref = operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
    assert ref.endswith("/OptimizeResult")
