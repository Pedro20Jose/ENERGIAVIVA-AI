"""
Pruebas del endpoint del modo demo (GET /api/demo/dataset, Req 16.1, 16.4).

Cubren:
- 200 con seed y profile=compact: el cuerpo es exactamente el dataset de
  generate_dataset, valida con DemoDataset y no lleva null
  (response_model_exclude_none); las semillas extremas 0 y 2^32 - 1 se aceptan.
- Metadatos sintéticos (synthetic: true, data_source "demo") y determinismo:
  misma semilla ⇒ misma respuesta byte a byte; otra semilla ⇒ otros valores.
- Sin resultados de detección precargados (Req 16.4): solo las seis claves del
  contrato y lecturas sin claves de anomalías, hallazgos ni etiquetas.
- ground_truth separado de las lecturas (Req 16.3): etiqueta cada reading_id.
- 422 con perfil o semilla inválidos y con un parámetro de consulta desconocido.
- Registro del router con prefijo /api/demo y tag "demo" (visible en /docs); las
  rutas existentes siguen ahí y /health responde lo mismo.

Usan TestClient sobre la aplicación real, sin dobles de prueba.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas_demo import DemoDataset
from app.models.schemas_ehde import EhdeReading
from app.services.demo_generator import MAX_SEED, READING_ID_FIELDS, generate_dataset

client = TestClient(app)

DATASET_URL = "/api/demo/dataset"
EXAMPLE_SEED = 42
EXAMPLE_PROFILE = "compact"
TOP_LEVEL_KEYS = {"metadata", "installations", "equipment", "readings", "events", "ground_truth"}
GROUND_TRUTH_KEYS = {"usage", "categories", "labels", "equipment"}
# Claves admitidas en una lectura: campos de EhdeReading más los identificadores del dataset
READING_KEYS = frozenset(EhdeReading.model_fields) | frozenset(READING_ID_FIELDS)
# Claves que delatarían resultados de detección o etiquetas de la verdad fundamental
DETECTION_KEYS = frozenset({
    "anomaly", "anomalies", "is_anomaly", "anomaly_score", "finding", "findings",
    "detections", "detected", "results", "severity", "label", "labels", "category",
    "ground_truth",
})


def _get_dataset(seed=EXAMPLE_SEED, profile=EXAMPLE_PROFILE):
    """GET /api/demo/dataset con la semilla y el perfil indicados."""
    return client.get(DATASET_URL, params={"seed": seed, "profile": profile})


def _powers(body: dict) -> list[float]:
    return [reading["measured_power_w"] for reading in body["readings"]]


def _contains_none(value) -> bool:
    """True si algún valor, en cualquier nivel de diccionarios y listas, es None (null)."""
    if value is None:
        return True
    if isinstance(value, dict):
        return any(_contains_none(item) for item in value.values())
    if isinstance(value, list):
        return any(_contains_none(item) for item in value)
    return False


@pytest.fixture(scope="module")
def example_response():
    """Respuesta de ejemplo (semilla 42, perfil compact); cada .json() devuelve una copia nueva."""
    response = _get_dataset()
    assert response.status_code == 200
    return response


# ============================================================
# GET /api/demo/dataset con parámetros válidos
# ============================================================

class TestDatasetEndpoint:
    """Dataset sintético, reproducible y sin detecciones precargadas"""

    @pytest.mark.parametrize("seed", [0, EXAMPLE_SEED, MAX_SEED])
    def test_returns_generator_dataset_without_nulls(self, seed):
        """
        200 con seed y profile=compact: el cuerpo es el dataset de generate_dataset sin
        cambios y valida con DemoDataset. Sin null: las variables opcionales ausentes no
        se envían (response_model_exclude_none).
        """
        response = _get_dataset(seed)
        assert response.status_code == 200
        body = response.json()
        assert not _contains_none(body)
        assert body == generate_dataset(seed, EXAMPLE_PROFILE)
        DemoDataset.model_validate(body)

    def test_metadata_is_synthetic(self, example_response):
        """Todo el dataset se declara sintético (Req 16.4), con la semilla y el perfil pedidos."""
        metadata = example_response.json()["metadata"]
        assert metadata["synthetic"] is True
        assert metadata["data_source"] == "demo"
        assert (metadata["seed"], metadata["profile"]) == (EXAMPLE_SEED, EXAMPLE_PROFILE)
        assert metadata["warning"]["es"] and metadata["warning"]["en"]

    def test_same_seed_gives_same_response(self, example_response):
        """Misma semilla y perfil ⇒ misma respuesta byte a byte; otra semilla cambia los valores (Req 16.1)."""
        again = _get_dataset()
        assert again.status_code == 200
        assert again.content == example_response.content
        other = _get_dataset(EXAMPLE_SEED + 1)
        assert other.status_code == 200
        assert other.json()["metadata"]["seed"] == EXAMPLE_SEED + 1
        assert _powers(other.json()) != _powers(example_response.json())

    def test_no_preloaded_detection_results(self, example_response):
        """
        Sin resultados de detección precargados (Req 16.4): solo las claves del contrato,
        y ninguna lectura lleva claves de anomalías, hallazgos o etiquetas.
        """
        body = example_response.json()
        assert set(body) == TOP_LEVEL_KEYS
        for reading in body["readings"]:
            keys = set(reading)
            assert not keys & DETECTION_KEYS, reading["reading_id"]
            assert keys <= READING_KEYS, reading["reading_id"]

    def test_ground_truth_is_separate_from_readings(self, example_response):
        """
        La verdad fundamental viaja en su propia clave (Req 16.3) y etiqueta cada lectura
        por su reading_id; las lecturas no la contienen (ver la prueba anterior).
        """
        body = example_response.json()
        ground_truth = body["ground_truth"]
        assert set(ground_truth) == GROUND_TRUTH_KEYS
        reading_ids = [reading["reading_id"] for reading in body["readings"]]
        assert len(set(reading_ids)) == len(reading_ids)
        assert set(ground_truth["labels"]) == set(reading_ids)
        assert set(ground_truth["equipment"]) == {item["equipment_id"] for item in body["equipment"]}


# ============================================================
# Parámetros inválidos
# ============================================================

@pytest.mark.parametrize(
    "params",
    [
        pytest.param({"seed": EXAMPLE_SEED, "profile": "large"}, id="perfil_desconocido"),
        pytest.param({"seed": EXAMPLE_SEED, "profile": "FULL"}, id="perfil_en_mayusculas"),
        pytest.param({"seed": -1, "profile": EXAMPLE_PROFILE}, id="semilla_negativa"),
        pytest.param({"seed": MAX_SEED + 1, "profile": EXAMPLE_PROFILE}, id="semilla_mayor_que_el_maximo"),
        pytest.param({"seed": "1.5", "profile": EXAMPLE_PROFILE}, id="semilla_decimal"),
        pytest.param({"seed": "abc", "profile": EXAMPLE_PROFILE}, id="semilla_no_numerica"),
        pytest.param(
            {"seed": EXAMPLE_SEED, "profile": EXAMPLE_PROFILE, "lang": "es"}, id="parametro_desconocido"
        ),
    ],
)
def test_invalid_query_returns_422(params):
    """Perfil desconocido, semilla fuera de [0, 2^32 - 1] o no entera, o parámetro extra: 422."""
    response = client.get(DATASET_URL, params=params)
    assert response.status_code == 422
    # Error de validación de DemoDatasetQuery: FastAPI devuelve la lista de errores.
    assert isinstance(response.json()["detail"], list)


# ============================================================
# Registro del router y no regresión
# ============================================================

def test_demo_route_registered_in_openapi():
    """
    Router registrado con prefijo /api/demo y tag "demo" (visible en /docs): GET con los
    parámetros de consulta seed y profile y DemoDataset como respuesta. Las rutas
    existentes siguen presentes.
    """
    paths = app.openapi()["paths"]
    operation = paths[DATASET_URL]["get"]
    assert operation["tags"] == ["demo"]
    assert {(item["name"], item["in"]) for item in operation["parameters"]} == {
        ("seed", "query"),
        ("profile", "query"),
    }
    schema_ref = operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
    assert "DemoDataset" in schema_ref
    for path in (
        "/api/calculations/energy",
        "/api/anomalies/detect",
        "/api/simulation/scenario",
        "/api/simulation/compare",
        "/health",
        "/",
    ):
        assert path in paths


def test_health_is_unchanged():
    """GET /health responde lo mismo que antes de registrar el router demo."""
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": "1.0.0", "service": "ENERGIAVIVA AI Backend"}
