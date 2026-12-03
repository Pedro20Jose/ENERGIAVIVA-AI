"""
Pruebas de los endpoints del Simulador de escenarios (POST /api/simulation/*, Req 11.8).

Cubren:
- 200 en /scenario y /compare con payload válido: data_source == "simulated",
  assumptions no vacío (Req 11.5, 11.6) y cifras calculadas a mano.
- 422 con campos inválidos (validación Pydantic de schemas_simulation.py), con
  números no finitos y con medidas incompatibles, repetidas o sin los datos que
  necesitan (ValueError del servicio traducido a 422 con mensaje en español).
- Registro del router en app.main: rutas en el esquema OpenAPI (/docs) con el tag
  "simulation" y response_model ScenarioResult; las rutas existentes siguen ahí.
- No regresión: /api/calculations/energy responde exactamente lo que calcula el
  Calculation_Engine y /api/anomalies/detect sigue respondiendo 200.

Usan TestClient sobre la aplicación real, sin dobles de prueba.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.energy_math import calc_energy

client = TestClient(app)

SCENARIO_URL = "/api/simulation/scenario"
COMPARE_URL = "/api/simulation/compare"

# Escenario base común: 1000 W × 10 h/día × 30 días / 1000 = 300 kWh; costo
# 300 kWh × 0.2 USD/kWh = 60 USD; emisiones 300 kWh × 0.5 kg CO₂/kWh = 150 kg CO₂.
BASE = {"power_w": 1000.0, "daily_hours": 10.0}
COMMON = {"base": BASE, "period_days": 30, "tariff_usd_kwh": 0.2, "emission_factor": 0.5}

# Alternativo de /compare: 800 W × 8 h/día × 30 días / 1000 = 192 kWh.
ALTERNATIVE = {"power_w": 800.0, "daily_hours": 8.0}

# Entero válido para JSON que no cabe en un float: no debe provocar un 500.
UNREPRESENTABLE_PERIOD = 10**400


def _scenario(**overrides) -> dict:
    """Cuerpo válido de /scenario (sin medidas) con los campos indicados sustituidos."""
    return {**COMMON, "measures": [], **overrides}


def _compare(**overrides) -> dict:
    """Cuerpo válido de /compare (alternativo ALTERNATIVE) con los campos indicados sustituidos."""
    return {**COMMON, "alternative": ALTERNATIVE, **overrides}


def _without(payload: dict, key: str) -> dict:
    """Copia de payload sin la clave indicada (campo ausente)."""
    return {name: value for name, value in payload.items() if name != key}


# ============================================================
# POST /api/simulation/scenario
# ============================================================

class TestScenarioEndpoint:
    """Base más medidas combinadas (apply_measures)."""

    def test_valid_payload_returns_projection(self):
        """
        Medidas combinadas en orden canónico, sin doble conteo (Req 11.2).

        reduce_power 200 W: 1000→800 W ⇒ 300→240 kWh (60 kWh).
        reduce_hours 2 h/día: 10→8 h ⇒ 240→192 kWh (48 kWh).
        Total 108 kWh (36 %), no los 120 kWh que sumarían las medidas aisladas;
        21.6 USD y 54 kg CO₂ evitados.
        """
        measures = [
            {"type": "reduce_hours", "value": 2},
            {"type": "reduce_power", "value": 200, "investment_usd": 100},
        ]
        response = client.post(SCENARIO_URL, json=_scenario(measures=measures))
        assert response.status_code == 200
        body = response.json()
        assert body["data_source"] == "simulated"
        assert body["assumptions"]
        assert all(isinstance(item, str) and item for item in body["assumptions"])
        assert body["base_energy_kwh"] == pytest.approx(300.0)
        assert body["simulated_energy_kwh"] == pytest.approx(192.0)
        assert body["savings_kwh"] == pytest.approx(108.0)
        assert body["savings_pct"] == pytest.approx(36.0)
        assert body["savings_usd"] == pytest.approx(21.6)
        assert body["savings_co2_kg"] == pytest.approx(54.0)
        assert body["investment_usd"] == pytest.approx(100.0)
        contributions = body["measure_contributions"]
        assert [c["type"] for c in contributions] == ["reduce_power", "reduce_hours"]
        assert [c["energy_savings_kwh"] for c in contributions] == pytest.approx([60.0, 48.0])

    def test_without_measures_has_zero_savings(self):
        """Sin la clave 'measures' (lista vacía por defecto) el proyectado es el base."""
        response = client.post(SCENARIO_URL, json=_without(_scenario(), "measures"))
        assert response.status_code == 200
        body = response.json()
        assert body["savings_kwh"] == 0.0
        assert body["savings_usd"] == 0.0
        assert body["measure_contributions"] == []
        assert body["data_source"] == "simulated"
        assert body["assumptions"]

    @pytest.mark.parametrize(
        "payload",
        [
            pytest.param(_scenario(base={"power_w": 0, "daily_hours": 10}), id="potencia_cero"),
            pytest.param(_scenario(base={"power_w": 1000, "daily_hours": 25}), id="mas_de_24_horas"),
            pytest.param(_scenario(period_days=0), id="periodo_cero"),
            pytest.param(_scenario(emission_factor=-0.1), id="factor_emision_negativo"),
            pytest.param(_without(_scenario(), "tariff_usd_kwh"), id="sin_tarifa"),
            pytest.param(
                _scenario(measures=[{"type": "apagar_todo", "value": 1}]),
                id="tipo_de_medida_desconocido",
            ),
            pytest.param(
                _scenario(measures=[{"type": "reduce_power", "value": 100, "potencia": 5}]),
                id="campo_extra_en_medida",
            ),
            pytest.param(
                _scenario(
                    measures=[{"type": "improve_efficiency", "current_efficiency": 0.8, "new_efficiency": 1.2}]
                ),
                id="eficiencia_mayor_que_1",
            ),
        ],
    )
    def test_invalid_fields_return_422(self, payload):
        """Campos ausentes, fuera de rango o desconocidos: 422 de validación (Req 19.1)."""
        response = client.post(SCENARIO_URL, json=payload)
        assert response.status_code == 422
        # Error de validación de Pydantic: FastAPI devuelve la lista de errores.
        assert isinstance(response.json()["detail"], list)

    @pytest.mark.parametrize(
        "measures, fragment",
        [
            pytest.param(
                [
                    {"type": "replace_equipment", "new_power_w": 600},
                    {"type": "improve_efficiency", "current_efficiency": 0.8, "new_efficiency": 0.9},
                ],
                "Medidas incompatibles",
                id="sustitucion_y_eficiencia_incompatibles",
            ),
            pytest.param(
                [{"type": "reduce_power", "value": 100}, {"type": "reduce_power", "value": 50}],
                "aparece más de una vez",
                id="medida_repetida",
            ),
            pytest.param(
                [{"type": "reduce_power"}],
                "requiere 'value'",
                id="medida_sin_su_dato",
            ),
            pytest.param(
                [{"type": "replace_equipment", "new_power_w": 2000}],
                "no puede aumentar la potencia",
                id="sustitucion_que_aumenta_la_potencia",
            ),
        ],
    )
    def test_service_rejection_returns_422_with_spanish_message(self, measures, fragment):
        """ValueError del servicio (medidas incompatibles o datos inválidos): 422 con su mensaje."""
        response = client.post(SCENARIO_URL, json=_scenario(measures=measures))
        assert response.status_code == 422
        detail = response.json()["detail"]
        # Mensaje del servicio (texto), no la lista de errores de Pydantic.
        assert isinstance(detail, str)
        assert fragment in detail


# ============================================================
# POST /api/simulation/compare
# ============================================================

class TestCompareEndpoint:
    """Base contra un alternativo explícito (compare_states)."""

    def test_valid_payload_returns_projection(self):
        """
        Base 300 kWh contra alternativo 192 kWh en 30 días: ahorro 108 kWh (36 %),
        21.6 USD y 54 kg CO₂, sin medidas ni inversión.
        """
        response = client.post(COMPARE_URL, json=_compare())
        assert response.status_code == 200
        body = response.json()
        assert body["data_source"] == "simulated"
        assert body["assumptions"]
        assert all(isinstance(item, str) and item for item in body["assumptions"])
        assert body["base_energy_kwh"] == pytest.approx(300.0)
        assert body["simulated_energy_kwh"] == pytest.approx(192.0)
        assert body["savings_kwh"] == pytest.approx(108.0)
        assert body["savings_pct"] == pytest.approx(36.0)
        assert body["savings_usd"] == pytest.approx(21.6)
        assert body["savings_co2_kg"] == pytest.approx(54.0)
        assert body["investment_usd"] == 0.0
        assert body["measure_contributions"] == []

    def test_identical_alternative_has_zero_savings(self):
        """Alternativo idéntico al base ⇒ ahorro 0 en energía, costo y CO₂ (Req 11.7)."""
        response = client.post(COMPARE_URL, json=_compare(alternative=dict(BASE)))
        assert response.status_code == 200
        body = response.json()
        assert body["savings_kwh"] == 0.0
        assert body["savings_usd"] == 0.0
        assert body["savings_co2_kg"] == 0.0
        assert body["data_source"] == "simulated"

    @pytest.mark.parametrize(
        "payload",
        [
            pytest.param(
                _compare(alternative={"power_w": -100, "daily_hours": 8}),
                id="potencia_alternativa_negativa",
            ),
            pytest.param(
                _compare(alternative={"power_w": 800, "daily_hours": 0}),
                id="horas_alternativas_cero",
            ),
            pytest.param(_compare(tariff_usd_kwh=0), id="tarifa_cero"),
            pytest.param(_without(_compare(), "alternative"), id="sin_alternativo"),
        ],
    )
    def test_invalid_fields_return_422(self, payload):
        """Campos ausentes o fuera de rango: 422 de validación (Req 19.1)."""
        response = client.post(COMPARE_URL, json=payload)
        assert response.status_code == 422
        assert isinstance(response.json()["detail"], list)


# ============================================================
# Casos comunes a ambos endpoints
# ============================================================

@pytest.mark.parametrize(
    "url, body",
    [
        pytest.param(
            SCENARIO_URL,
            '{"base": {"power_w": NaN, "daily_hours": 10}, "period_days": 30, '
            '"tariff_usd_kwh": 0.2, "emission_factor": 0.5}',
            id="scenario_nan",
        ),
        pytest.param(
            COMPARE_URL,
            '{"base": {"power_w": 1000, "daily_hours": 10}, '
            '"alternative": {"power_w": Infinity, "daily_hours": 8}, "period_days": 30, '
            '"tariff_usd_kwh": 0.2, "emission_factor": 0.5}',
            id="compare_infinito",
        ),
    ],
)
def test_non_finite_numbers_return_422(url, body):
    """NaN e Infinity (literales que json.loads acepta) se rechazan con 422 (Req 19.1)."""
    response = client.post(url, content=body, headers={"Content-Type": "application/json"})
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)


@pytest.mark.parametrize(
    "url, payload",
    [
        pytest.param(SCENARIO_URL, _scenario(period_days=UNREPRESENTABLE_PERIOD), id="scenario"),
        pytest.param(COMPARE_URL, _compare(period_days=UNREPRESENTABLE_PERIOD), id="compare"),
    ],
)
def test_unrepresentable_period_returns_422_not_500(url, payload):
    """Un período entero fuera del rango de float es un dato inválido: 422, nunca 500."""
    response = client.post(url, json=payload)
    assert response.status_code == 422


def test_simulation_routes_registered_in_openapi():
    """
    Router registrado con prefijo /api/simulation y tag "simulation" (visible en
    /docs), con ScenarioResult como respuesta; las rutas existentes siguen presentes.
    """
    paths = app.openapi()["paths"]
    for path in (SCENARIO_URL, COMPARE_URL):
        operation = paths[path]["post"]
        assert operation["tags"] == ["simulation"]
        schema_ref = operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        assert "ScenarioResult" in schema_ref
    for path in ("/api/calculations/energy", "/api/anomalies/detect", "/health", "/"):
        assert path in paths


# ============================================================
# No regresión de los endpoints existentes (Req 2.5)
# ============================================================

class TestExistingEndpointsUnchanged:
    """Registrar el simulador no altera los endpoints existentes."""

    def test_energy_endpoint_matches_calculation_engine(self):
        """POST /api/calculations/energy devuelve exactamente {result, formula_str, units}."""
        response = client.post("/api/calculations/energy", json={"power_w": 1500.0, "time_hours": 8.0})
        assert response.status_code == 200
        assert response.json() == calc_energy(1500.0, 8.0)
        assert response.json()["result"] == pytest.approx(12.0)

    def test_anomalies_endpoint_still_responds(self):
        """POST /api/anomalies/detect sigue respondiendo 200 con su contrato."""
        response = client.post(
            "/api/anomalies/detect",
            json={"readings": [10.0, 11.0, 10.5, 10.2, 10.8, 11.1, 10.4, 95.0], "method": "iqr"},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["method"] == "iqr"
        assert set(body) == {"anomalies", "statistics", "warning", "method"}
