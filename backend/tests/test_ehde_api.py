"""
Pruebas del endpoint del EHDE (POST /api/ehde/analyze, Req 9.1, 9.3, 9.5).

Cubren:
- 200 con un payload válido de 15 lecturas: respuesta con las claves de nivel
  superior de EhdeAnalyzeResponse, confirmed_fault False y aviso presente.
- 422 con un campo desconocido, con NaN y con marcas temporales desordenadas.
- Registro del router en app.main: ruta en el esquema OpenAPI con el tag "ehde"
  y response_model EhdeAnalyzeResponse.
- No regresión: /health responde igual que antes.

Usan TestClient sobre la aplicación real, sin dobles de prueba.
"""

import copy
import json
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

ANALYZE_URL = "/api/ehde/analyze"

TOP_LEVEL_KEYS = {
    "method", "version", "generated_by", "status", "notice", "equipment", "period", "overall",
    "summary", "findings", "method_comparison", "per_reading", "statistics", "weights", "config",
    "data_quality", "traceability", "limitations", "demonstrated_causes", "confirmed_fault",
}

START = datetime(2026, 5, 1, 8, 0, 0)
N_READINGS = 15
# Potencias medidas (W): régimen estable cerca de 1000 W con un pico en la lectura 10.
POWERS_W = [1000.0, 1010.0, 990.0, 1005.0, 995.0, 1002.0, 998.0, 1008.0, 992.0, 1001.0,
            1600.0, 1003.0, 997.0, 1006.0, 994.0]


def _payload() -> dict:
    """Cuerpo válido: 15 lecturas horarias de un motor de 1500 W."""
    readings = []
    for index, power in enumerate(POWERS_W):
        readings.append({
            "timestamp": (START + timedelta(hours=index)).isoformat(),
            "measured_power_w": power,
            "duration_h": 1.0,
            "active_power_w": power,
            "apparent_power_va": round(power / 0.9, 3),
            "operating_state": "normal",
            "ambient_temperature_c": 25.0,
        })
    return {
        "readings": readings,
        "equipment": {
            "equipment_id": "motor-01",
            "name": "Motor de prueba",
            "type": "motor",
            "nominal_power_w": 1500.0,
            "declared_schedule": {"start_hour": 0, "end_hour": 24},
        },
    }


def test_valid_payload_returns_200_with_notice_and_no_confirmed_fault():
    assert len(POWERS_W) == N_READINGS
    response = client.post(ANALYZE_URL, json=_payload())
    assert response.status_code == 200, response.text
    body = response.json()
    assert TOP_LEVEL_KEYS <= set(body)
    assert body["method"] == "ehde"
    assert body["confirmed_fault"] is False
    assert body["demonstrated_causes"] == []
    assert body["notice"]
    assert body["status"] in {"completed", "insufficient_information"}
    assert body["period"]["n_readings"] == N_READINGS
    assert len(body["per_reading"]["measured_power_w"]) == N_READINGS
    for finding in body["findings"]:
        assert finding["confirmed_fault"] is False


def test_unknown_field_returns_422():
    payload = _payload()
    payload["readings"][0]["unexpected_field"] = 1
    response = client.post(ANALYZE_URL, json=payload)
    assert response.status_code == 422


def test_nan_returns_422():
    """NaN (literal que json.loads acepta) se rechaza con 422 (allow_inf_nan=False)."""
    payload = _payload()
    payload["readings"][3]["measured_power_w"] = "__NAN__"
    body = json.dumps(payload).replace('"__NAN__"', "NaN")
    response = client.post(ANALYZE_URL, content=body, headers={"Content-Type": "application/json"})
    assert response.status_code == 422


def test_unordered_timestamps_return_422():
    payload = _payload()
    readings = copy.deepcopy(payload["readings"])
    readings[0]["timestamp"], readings[1]["timestamp"] = readings[1]["timestamp"], readings[0]["timestamp"]
    payload["readings"] = readings
    response = client.post(ANALYZE_URL, json=payload)
    assert response.status_code == 422
    assert "orden cronológico" in json.dumps(response.json(), ensure_ascii=False)


def test_route_is_in_openapi_with_tag_and_response_model():
    schema = client.get("/openapi.json").json()
    operation = schema["paths"][ANALYZE_URL]["post"]
    assert "ehde" in operation["tags"]
    ref = operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
    assert ref.endswith("/EhdeAnalyzeResponse")
    assert "EhdeAnalyzeRequest" in schema["components"]["schemas"]


def test_health_unchanged():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": "1.0.0", "service": "ENERGIAVIVA AI Backend"}
