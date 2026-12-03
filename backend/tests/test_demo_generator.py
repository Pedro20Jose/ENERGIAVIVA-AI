"""
Pruebas del generador demo (Demo_Generator, Req 16.1-16.3) y de sus esquemas
(app/models/schemas_demo.py).

Cubre la API de generate_dataset (semilla y perfil), el contrato del dataset
(claves, metadatos sintéticos, validación Pydantic, compatibilidad con los
esquemas del EHDE), la firma con la que se construyó cada categoría de la verdad
fundamental, la coherencia física de todas las lecturas y las Properties 18 y 19
del diseño V7. Las pruebas de propiedad recorren 100 casos con
pytest.mark.parametrize; cada caso obtiene su semilla con numpy.random.default_rng.
"""

import copy
import json
import re
from datetime import datetime

import numpy as np
import pytest
from pydantic import ValidationError

from app.config import MAX_READINGS
from app.models.schemas_demo import DemoDataset, DemoDatasetQuery
from app.models.schemas_ehde import ContextEvent, EhdeAnalyzeRequest, EhdeReading, EquipmentContext
from app.services.anomaly import detect_iqr, detect_isolation_forest, detect_zscore
from app.services.demo_generator import (
    ALL_PROFILES,
    CATEGORIES,
    COMPRESSOR_ID,
    DECLARED_OPERATING_STATES,
    DEFAULT_PROFILE,
    DEFAULT_SEED,
    EQUIPMENT_EXTRA_FIELDS,
    EVENT_EXTRA_FIELDS,
    HOME_HVAC_ID,
    HOME_INSTALLATION_ID,
    HOME_WATER_HEATER_ID,
    HVAC_ID,
    INSUFFICIENT_READINGS,
    MAX_SEED,
    MIN_DETECTOR_SAMPLES,
    MOTOR_ID,
    PROFILES,
    PUMP_ID,
    READING_ID_FIELDS,
    REFRIGERATION_ID,
    SCENARIO_PROFILES,
    WATER_HEATER_ID,
    SHOP_HVAC_ID,
    SHOP_INSTALLATION_ID,
    SHOP_REFRIGERATION_ID,
    build_ehde_payload,
    equipment_reading_ids,
    generate_dataset,
)
from app.services.physics import DEFAULT_LIMITS, assess_reading
from app.services.statistics import robust_zscores

EXAMPLE_SEED = 42
TOP_LEVEL_KEYS = ["metadata", "installations", "equipment", "readings", "events", "ground_truth"]
EHDE_READING_KEYS = frozenset(EhdeReading.model_fields)
READING_KEYS = EHDE_READING_KEYS | frozenset(READING_ID_FIELDS)
EQUIPMENT_CONTEXT_KEYS = frozenset(EquipmentContext.model_fields)
CONTEXT_EVENT_KEYS = frozenset(ContextEvent.model_fields)
PLANT_SHIFT = (6, 22)  # horario declarado de la planta: lunes a viernes
NORMAL_CONTEXT = ("normal", None, None, None)

# Claves que delatarían etiquetas o resultados de detección fuera de ground_truth
FORBIDDEN_KEYS = frozenset({
    "ground_truth", "truth", "label", "labels", "category", "categories", "is_anomaly",
    "anomaly", "anomalies", "requires_review", "declared", "scenario", "findings",
    "detections", "detected", "results",
})
# Fragmentos de texto que delatarían una categoría no declarada
HINT_WORDS = (
    "anomal", "atípic", "atipic", "outlier", "fuga", "leak", "falla", "fault", "excesiv",
    "excess", "ineficien", "inefficien", "pérdida de eficiencia", "efficiency loss",
    "verdad", "truth", "etiqueta", "label",
)
# Cada fragmento debe empezar palabra: no puede ir precedido de letra o dígito (sí de
# '_', espacio o puntuación). Así "centrífuga" (tipo de bomba) no cuenta como "fuga",
# pero "fuga", "fugas", "excess_consumption" o "ground_truth" siguen detectándose.
HINT_PATTERN = re.compile(
    r"(?<![^\W_])(?:" + "|".join(re.escape(word) for word in HINT_WORDS) + r")",
    re.IGNORECASE,
)


@pytest.fixture(scope="module")
def datasets() -> dict[str, dict]:
    """Un dataset por perfil (incluidos los opcionales) con la semilla de ejemplo. Las pruebas no los modifican."""
    return {profile: generate_dataset(EXAMPLE_SEED, profile) for profile in ALL_PROFILES}


def _readings(dataset: dict, equipment_id: str) -> list[dict]:
    return [reading for reading in dataset["readings"] if reading["equipment_id"] == equipment_id]


def _equipment(dataset: dict, equipment_id: str) -> dict:
    return next(item for item in dataset["equipment"] if item["equipment_id"] == equipment_id)


def _labels(dataset: dict, readings: list[dict]) -> list[str]:
    return [dataset["ground_truth"]["labels"][reading["reading_id"]] for reading in readings]


def _labelled(dataset: dict, equipment_id: str, category: str) -> list[tuple[int, dict]]:
    """(posición en la serie del equipo, lectura) de las lecturas con esa categoría."""
    readings = _readings(dataset, equipment_id)
    return [
        (position, reading)
        for position, (reading, label) in enumerate(zip(readings, _labels(dataset, readings)))
        if label == category
    ]


def _moment(record: dict) -> datetime:
    return datetime.fromisoformat(record["timestamp"])


def _off_plant_shift(record: dict) -> bool:
    moment = _moment(record)
    return moment.weekday() >= 5 or not PLANT_SHIFT[0] <= moment.hour < PLANT_SHIFT[1]


def _strip(record: dict, fields) -> dict:
    return {key: value for key, value in record.items() if key not in fields}


def _physics(reading: dict, equipment: dict) -> dict:
    return assess_reading(_strip(reading, READING_ID_FIELDS), equipment)


def _context(reading: dict) -> tuple:
    """Contexto declarado de una lectura: régimen, nivel de carga, mantenimiento y notas."""
    return tuple(reading.get(key) for key in ("operating_state", "load_level", "maintenance_event", "notes"))


def _powers(readings: list[dict]) -> list[float]:
    return [reading["measured_power_w"] for reading in readings]


def _iqr_flagged(readings: list[dict]) -> set[int]:
    return {anomaly["index"] for anomaly in detect_iqr(_powers(readings))["anomalies"]}


def _forbidden_keys(value) -> set[str]:
    """Claves prohibidas en cualquier nivel de diccionarios y listas anidados."""
    found: set[str] = set()
    if isinstance(value, dict):
        for key, item in value.items():
            if key in FORBIDDEN_KEYS:
                found.add(key)
            found |= _forbidden_keys(item)
    elif isinstance(value, list):
        for item in value:
            found |= _forbidden_keys(item)
    return found


def _strings(value) -> list[str]:
    """Todos los valores de texto de diccionarios y listas anidados."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in _strings(item)]
    if isinstance(value, list):
        return [text for item in value for text in _strings(item)]
    return []


def _case_seed(property_number: int, case: int) -> int:
    """Semilla del caso, derivada con numpy.random.default_rng (reproducible)."""
    return int(np.random.default_rng([property_number, case]).integers(0, MAX_SEED, endpoint=True))


# ============================================================
# API de generate_dataset
# ============================================================

class TestGenerateDataset:
    """Semilla, perfil y valores por defecto"""

    def test_default_profile_is_full(self, datasets):
        assert DEFAULT_PROFILE == "full"
        assert generate_dataset(EXAMPLE_SEED) == datasets["full"]

    @pytest.mark.parametrize("seed", [-1, MAX_SEED + 1, 1.5, "7", True, None])
    def test_invalid_seed_raises(self, seed):
        with pytest.raises(ValueError):
            generate_dataset(seed, "compact")

    @pytest.mark.parametrize("profile", ["", "FULL", "large", None])
    def test_invalid_profile_raises(self, profile):
        with pytest.raises(ValueError):
            generate_dataset(EXAMPLE_SEED, profile)

    def test_seed_changes_values_not_structure(self):
        first, second = generate_dataset(1, "compact"), generate_dataset(2, "compact")
        assert [r["reading_id"] for r in first["readings"]] == [r["reading_id"] for r in second["readings"]]
        assert _powers(first["readings"]) != _powers(second["readings"])

    def test_query_schema_defaults_and_limits(self):
        query = DemoDatasetQuery()
        assert (query.seed, query.profile) == (DEFAULT_SEED, DEFAULT_PROFILE)
        for bad in ({"seed": -1}, {"seed": MAX_SEED + 1}, {"profile": "large"}):
            with pytest.raises(ValidationError):
                DemoDatasetQuery.model_validate(bad)


# ============================================================
# Contrato y esquemas
# ============================================================

class TestContract:
    """Claves, metadatos sintéticos y validación con schemas_demo.py"""

    @pytest.mark.parametrize("profile", ALL_PROFILES)
    def test_top_level_keys_and_synthetic_metadata(self, datasets, profile):
        dataset = datasets[profile]
        assert list(dataset) == TOP_LEVEL_KEYS  # sin resultados de detección precargados
        metadata = dataset["metadata"]
        assert (metadata["synthetic"], metadata["data_source"]) == (True, "demo")
        assert (metadata["seed"], metadata["profile"]) == (EXAMPLE_SEED, profile)
        assert "SINTÉTICOS" in metadata["warning"]["es"] and "SYNTHETIC" in metadata["warning"]["en"]
        assert metadata["period"]["start"] == "2026-05-04T00:00:00"
        assert metadata["counts"] == {
            key: len(dataset[key]) for key in ("installations", "equipment", "readings", "events")
        }

    @pytest.mark.parametrize("profile", ALL_PROFILES)
    def test_schema_validates_generated_dataset(self, datasets, profile):
        model = DemoDataset.model_validate(datasets[profile])
        assert len(model.readings) == len(datasets[profile]["readings"]) <= MAX_READINGS
        assert model.readings[0].to_ehde_reading().measured_power_w == model.readings[0].measured_power_w

    @pytest.mark.parametrize("seed", [0, MAX_SEED])
    def test_extreme_seeds_produce_valid_datasets(self, seed):
        DemoDataset.model_validate(generate_dataset(seed, "compact"))

    def test_schema_rejects_a_label_inside_a_reading(self, datasets):
        dataset = copy.deepcopy(datasets["compact"])
        dataset["readings"][0]["is_anomaly"] = True
        with pytest.raises(ValidationError):
            DemoDataset.model_validate(dataset)

    @pytest.mark.parametrize(
        "breakage", ["unknown_equipment", "unlabelled_reading", "duplicate_reading", "unsorted_readings"]
    )
    def test_schema_rejects_broken_integrity(self, datasets, breakage):
        dataset = copy.deepcopy(datasets["compact"])
        readings = dataset["readings"]
        if breakage == "unknown_equipment":
            readings[0]["equipment_id"] = "demo-eq-unknown"
        elif breakage == "unlabelled_reading":
            del dataset["ground_truth"]["labels"][readings[0]["reading_id"]]
        elif breakage == "duplicate_reading":
            readings[1]["reading_id"] = readings[0]["reading_id"]
        else:
            readings[0], readings[1] = readings[1], readings[0]
        with pytest.raises(ValidationError):
            DemoDataset.model_validate(dataset)

    @pytest.mark.parametrize("profile", ALL_PROFILES)
    def test_identifiers_are_demo_scoped(self, datasets, profile):
        """El Storage_Layer real nunca guarda ids "demo-": los datos demo no se mezclan con los reales"""
        dataset = datasets[profile]
        ids = (
            [item["installation_id"] for item in dataset["installations"]]
            + [item["equipment_id"] for item in dataset["equipment"]]
            + [item["reading_id"] for item in dataset["readings"]]
            + [item["event_id"] for item in dataset["events"]]
        )
        assert len(ids) == len(set(ids))
        assert all(identifier.startswith("demo-") for identifier in ids)


class TestEhdeCompatibility:
    """Las entidades son entradas válidas de los esquemas del EHDE (schemas_ehde.py)"""

    @pytest.mark.parametrize("profile", ALL_PROFILES)
    def test_entities_validate_with_ehde_schemas(self, datasets, profile):
        dataset = datasets[profile]
        for reading in dataset["readings"]:
            assert set(reading) <= READING_KEYS
            EhdeReading.model_validate(_strip(reading, READING_ID_FIELDS))
        for equipment in dataset["equipment"]:
            EquipmentContext.model_validate(_strip(equipment, EQUIPMENT_EXTRA_FIELDS))
        for event in dataset["events"]:
            ContextEvent.model_validate(_strip(event, EVENT_EXTRA_FIELDS))

    def test_payload_is_aligned_and_independent(self, datasets):
        dataset = datasets["compact"]
        for equipment in dataset["equipment"]:
            equipment_id = equipment["equipment_id"]
            readings = _readings(dataset, equipment_id)
            payload = build_ehde_payload(dataset, equipment_id)
            assert equipment_reading_ids(dataset, equipment_id) == [r["reading_id"] for r in readings]
            assert [r["timestamp"] for r in payload["readings"]] == [r["timestamp"] for r in readings]
        payload = build_ehde_payload(dataset, COMPRESSOR_ID)
        payload["equipment"]["declared_schedule"]["days"].append(5)
        assert _equipment(dataset, COMPRESSOR_ID)["declared_schedule"]["days"] == [0, 1, 2, 3, 4]

    def test_payload_rejects_unknown_equipment(self, datasets):
        with pytest.raises(ValueError):
            build_ehde_payload(datasets["compact"], "demo-eq-unknown")
        with pytest.raises(ValueError):
            equipment_reading_ids(datasets["compact"], "demo-eq-unknown")


# ============================================================
# Catálogo y categorías (Req 16.1, 16.2)
# ============================================================

class TestCatalogAndCategories:
    """Cada categoría tiene la firma física, estadística o de contexto con la que se construyó"""

    @pytest.mark.parametrize("profile", PROFILES)
    def test_installations_equipment_and_categories(self, datasets, profile):
        dataset = datasets[profile]
        installation_type = {item["installation_id"]: item["type"] for item in dataset["installations"]}
        assert set(installation_type.values()) == {"residential", "commercial", "industrial"}
        by_type = {item["type"]: item for item in dataset["equipment"]}
        assert set(by_type) == {"compressor", "pump", "motor", "hvac", "refrigeration", "water_heater"}
        assert installation_type[by_type["compressor"]["installation_id"]] == "industrial"
        assert installation_type[by_type["hvac"]["installation_id"]] == "commercial"
        assert installation_type[by_type["water_heater"]["installation_id"]] == "residential"
        truth = dataset["ground_truth"]
        assert list(truth["categories"]) == list(CATEGORIES)
        assert set(truth["labels"].values()) == set(CATEGORIES)
        for equipment in dataset["equipment"]:
            present = set(_labels(dataset, _readings(dataset, equipment["equipment_id"])))
            listed = truth["equipment"][equipment["equipment_id"]]["categories"]
            assert listed == [code for code in CATEGORIES if code in present]

    @pytest.mark.parametrize("profile, days", [("full", 21), ("compact", 7)])
    def test_industrial_case_is_detailed(self, datasets, profile, days):
        dataset = datasets[profile]
        readings = _readings(dataset, COMPRESSOR_ID)
        moments = [_moment(reading) for reading in readings]
        assert len(readings) == days * 24 >= MIN_DETECTOR_SAMPLES
        assert all((later - earlier).total_seconds() == 3600 for earlier, later in zip(moments, moments[1:]))
        assert {moment.weekday() for moment in moments} == set(range(7))
        assert set(_labels(dataset, readings)) == {
            "normal", "legitimate_variation", "excess_consumption", "outlier"
        }
        assert dataset["ground_truth"]["equipment"][COMPRESSOR_ID]["sufficient_samples"] is True

    def test_normal_behaviour_follows_daily_weekly_and_weather_cycles(self, datasets):
        dataset = datasets["full"]
        normal = [reading for _, reading in _labelled(dataset, COMPRESSOR_ID, "normal")]
        on_shift = _powers([r for r in normal if not _off_plant_shift(r)])
        weekend = _powers([r for r in normal if _moment(r).weekday() >= 5])
        assert np.mean(on_shift) > 10 * np.mean(weekend)
        hvac = [r for r in _readings(dataset, HVAC_ID) if 7 <= _moment(r).hour < 21]
        temperatures = [r["ambient_temperature_c"] for r in hvac]
        assert np.corrcoef(temperatures, _powers(hvac))[0, 1] > 0.5

    @pytest.mark.parametrize("profile", PROFILES)
    def test_legitimate_variation_is_a_declared_extra_shift(self, datasets, profile):
        dataset = datasets[profile]
        compressor = _equipment(dataset, COMPRESSOR_ID)
        nominal = compressor["nominal_power_w"]
        shift = _labelled(dataset, COMPRESSOR_ID, "legitimate_variation")
        positions = [position for position, _ in shift]
        assert 6 <= len(shift) <= 8 and positions == list(range(positions[0], positions[0] + len(shift)))
        for _, reading in shift:
            assert _moment(reading).weekday() == 5
            assert (reading["operating_state"], reading["load_level"]) == ("extra_shift", 0.75)
            assert reading["measured_power_w"] >= 0.5 * nominal
            deviation = _physics(reading, compressor)["operating_context"]["load_level_deviation"]
            assert abs(deviation) <= DEFAULT_LIMITS["load_level_tolerance"]
        saturday = [r for _, r in _labelled(dataset, COMPRESSOR_ID, "normal") if _moment(r).weekday() == 5]
        assert max(_powers(saturday)) < 0.05 * nominal
        events = [event for event in dataset["events"] if event["equipment_id"] == COMPRESSOR_ID]
        assert [(e["type"], e["timestamp"]) for e in events] == [("schedule_change", shift[0][1]["timestamp"])]

    @pytest.mark.parametrize("profile", PROFILES)
    def test_excess_consumption_is_sustained_undeclared_off_hours_load(self, datasets, profile):
        dataset = datasets[profile]
        readings = _readings(dataset, COMPRESSOR_ID)
        labels = _labels(dataset, readings)
        first = labels.index("excess_consumption")
        assert set(labels[first:]) == {"excess_consumption"}  # sostenido hasta el final
        excess = readings[first:]
        normal = [reading for reading, label in zip(readings, labels) if label == "normal"]
        assert {_context(r) for r in excess} == {_context(r) for r in normal} == {NORMAL_CONTEXT}
        excess_off = _powers([r for r in excess if _off_plant_shift(r)])
        normal_off = _powers([r for r in normal if _off_plant_shift(r)])
        assert excess_off and min(excess_off) > max(normal_off)
        assert np.mean(excess_off) > 5 * np.mean(normal_off)
        excess_on = _powers([r for r in excess if not _off_plant_shift(r)])
        if excess_on:  # en 'compact' la fuga empieza el domingo
            assert np.mean(excess_on) > 1.03 * np.mean(_powers([r for r in normal if not _off_plant_shift(r)]))

    @pytest.mark.parametrize("profile", PROFILES)
    def test_outliers_are_isolated_and_undeclared(self, datasets, profile):
        dataset = datasets[profile]
        for equipment_id in (COMPRESSOR_ID, PUMP_ID):
            readings = _readings(dataset, equipment_id)
            labels = _labels(dataset, readings)
            positions = [position for position, label in enumerate(labels) if label == "outlier"]
            parameters = dataset["ground_truth"]["equipment"][equipment_id]["parameters"]
            assert len(positions) == parameters["outlier_count"] >= 2
            for position in positions:
                neighbours = labels[max(position - 1, 0):position] + labels[position + 1:position + 2]
                assert "outlier" not in neighbours
                assert _context(readings[position]) == NORMAL_CONTEXT
        compressor = _equipment(dataset, COMPRESSOR_ID)
        for _, reading in _labelled(dataset, COMPRESSOR_ID, "outlier"):
            result = _physics(reading, compressor)
            assert result["physical_deviation"] is True and result["is_fault"] is False
        pump_outliers = {position for position, _ in _labelled(dataset, PUMP_ID, "outlier")}
        assert pump_outliers <= _iqr_flagged(_readings(dataset, PUMP_ID))

    @pytest.mark.parametrize("profile", PROFILES)
    def test_maintenance_test_is_statistical_but_not_physical(self, datasets, profile):
        dataset = datasets[profile]
        pump = _equipment(dataset, PUMP_ID)
        nominal = pump["nominal_power_w"]
        window = _labelled(dataset, PUMP_ID, "maintenance_test")
        positions = [position for position, _ in window]
        assert positions == list(range(positions[0], positions[0] + 3))
        (_, stop), *tests = window
        assert (stop["measured_power_w"], stop["load_level"]) == (0.0, 0.0)
        assert _physics(stop, pump)["load_assessment"]["status"] == "off_or_standby"
        for _, reading in window:
            assert (reading["operating_state"], reading["maintenance_event"]) == ("maintenance", True)
        for _, reading in tests:
            assert reading["load_level"] == 1.0
            assert nominal < reading["measured_power_w"] <= nominal * (1 + DEFAULT_LIMITS["over_nominal_limit"])
            result = _physics(reading, pump)
            assert result["load_assessment"]["status"] == "over_nominal_within_limit"
            assert result["physical_deviation"] is False and result["is_fault"] is False
        assert set(positions) <= _iqr_flagged(_readings(dataset, PUMP_ID))
        events = [event for event in dataset["events"] if event["equipment_id"] == PUMP_ID]
        assert [(e["type"], e["timestamp"]) for e in events] == [("maintenance", stop["timestamp"])]

    @pytest.mark.parametrize("profile", PROFILES)
    def test_regime_change_is_declared_and_persistent(self, datasets, profile):
        dataset = datasets[profile]
        readings = _readings(dataset, REFRIGERATION_ID)
        labels = _labels(dataset, readings)
        first = labels.index("regime_change")
        assert set(labels[:first]) == {"normal"} and set(labels[first:]) == {"regime_change"}
        # Menos de la mitad: "normal" sigue siendo el régimen de referencia del Context_Module
        assert len(readings) - first < len(readings) / 2
        assert {r["operating_state"] for r in readings[:first]} == {"normal"}
        assert {r["operating_state"] for r in readings[first:]} == {"high_load"}
        assert np.mean(_powers(readings[first:])) > 1.10 * np.mean(_powers(readings[:first]))
        events = [event for event in dataset["events"] if event["equipment_id"] == REFRIGERATION_ID]
        assert [(e["type"], e["timestamp"]) for e in events] == [("load_change", readings[first]["timestamp"])]

    @pytest.mark.parametrize("profile", PROFILES)
    def test_efficiency_scenarios_differ(self, datasets, profile):
        dataset = datasets[profile]
        scenarios = {key: item["efficiency_scenario"] for key, item in dataset["ground_truth"]["equipment"].items()}
        assert (scenarios[PUMP_ID], scenarios[REFRIGERATION_ID], scenarios[HVAC_ID]) == (
            "efficiency_degradation", "low_power_factor", "high_power_factor"
        )
        pump = _readings(dataset, PUMP_ID)
        labels = _labels(dataset, pump)
        assert all("useful_output_w" in r for r in pump if r["measured_power_w"] > 0)
        normal = [r["useful_output_w"] / r["measured_power_w"] for r, label in zip(pump, labels) if label == "normal"]
        degraded = [r["useful_output_w"] / r["measured_power_w"] for r in pump[-24:]]  # rampa completa
        assert set(labels[-24:]) == {"efficiency_loss"}
        assert np.mean(degraded) < 0.92 * np.mean(normal)
        threshold = DEFAULT_LIMITS["low_power_factor_threshold"]
        cold = [r["active_power_w"] / r["apparent_power_va"] for r in _readings(dataset, REFRIGERATION_ID)]
        hvac = [r["active_power_w"] / r["apparent_power_va"] for r in _readings(dataset, HVAC_ID) if "apparent_power_va" in r]
        assert max(cold) < threshold <= min(hvac)

    @pytest.mark.parametrize("profile", PROFILES)
    def test_insufficient_data_case(self, datasets, profile):
        dataset = datasets[profile]
        readings = _readings(dataset, MOTOR_ID)
        assert len(readings) == INSUFFICIENT_READINGS < 4 < MIN_DETECTOR_SAMPLES
        assert set(_labels(dataset, readings)) == {"insufficient_data"}
        assert dataset["ground_truth"]["equipment"][MOTOR_ID]["sufficient_samples"] is False
        series = _powers(readings)
        for detector in (detect_zscore, detect_iqr, detect_isolation_forest):
            assert detector(series)["warning_code"] == "INSUFFICIENT_DATA"
        assert robust_zscores(series)["warning_code"] == "INSUFFICIENT_DATA"
        others = [item["equipment_id"] for item in dataset["equipment"] if item["equipment_id"] != MOTOR_ID]
        assert all(len(_readings(dataset, other)) >= MIN_DETECTOR_SAMPLES for other in others)


class TestPhysicalCoherence:
    """Magnitudes físicamente coherentes: P_activa ≤ S, η ≤ 1, P_max ≥ P_medida"""

    @pytest.mark.parametrize("profile", ALL_PROFILES)
    def test_every_reading_is_physically_coherent(self, datasets, profile):
        dataset = datasets[profile]
        equipment = {item["equipment_id"]: item for item in dataset["equipment"]}
        for reading in dataset["readings"]:
            if "apparent_power_va" in reading:
                assert reading["active_power_w"] <= reading["apparent_power_va"]
            if "useful_output_w" in reading:
                assert reading["useful_output_w"] <= reading["measured_power_w"]
            if "peak_power_w" in reading:
                assert reading["peak_power_w"] >= reading["measured_power_w"]
            result = _physics(reading, equipment[reading["equipment_id"]])
            assert result["data_quality_flags"] == [], reading["reading_id"]
            assert result["is_fault"] is False
            for magnitude in ("power_factor", "efficiency", "load_factor"):
                if magnitude in result["magnitudes"]:
                    assert 0.0 <= result["magnitudes"][magnitude]["value"] <= 1.0


# ============================================================
# Perfiles opcionales 'commercial' y 'residential' (tarea 15.2, Req 16.1, 16.2)
# ============================================================

SCENARIO_DAYS = 14
# Perfiles completos: 5 equipos con lecturas horarias en todo el período + el motor
CORE_READING_COUNTS = {
    "full": 5 * 21 * 24 + INSUFFICIENT_READINGS,
    "compact": 5 * 7 * 24 + INSUFFICIENT_READINGS,
}
CORE_EQUIPMENT_IDS = [COMPRESSOR_ID, PUMP_ID, MOTOR_ID, HVAC_ID, REFRIGERATION_ID, WATER_HEATER_ID]
SCENARIO_EQUIPMENT_IDS = {SHOP_HVAC_ID, SHOP_REFRIGERATION_ID, HOME_WATER_HEATER_ID, HOME_HVAC_ID}
# perfil → (instalación, tipo, {equipo: categorías esperadas})
SCENARIO_CATALOG = {
    "commercial": (SHOP_INSTALLATION_ID, "commercial", {
        SHOP_HVAC_ID: {"normal", "legitimate_variation", "excess_consumption"},
        SHOP_REFRIGERATION_ID: {"normal", "excess_consumption", "outlier"},
    }),
    "residential": (HOME_INSTALLATION_ID, "residential", {
        HOME_WATER_HEATER_ID: {"normal", "regime_change"},
        HOME_HVAC_ID: {"normal", "outlier"},
    }),
}


def _off_shop_hvac_schedule(record: dict) -> bool:
    """Fuera del horario declarado de la climatización del local (lunes a sábado, 08:00-20:00)."""
    moment = _moment(record)
    return moment.weekday() == 6 or not 8 <= moment.hour < 20


def _shop_closed(record: dict) -> bool:
    """Local cerrado (abre de lunes a sábado de 09:00 a 20:00)."""
    moment = _moment(record)
    return moment.weekday() == 6 or not 9 <= moment.hour < 20


def _core_signature(dataset: dict) -> tuple:
    """Número de lecturas, ids y suma de potencias medidas de un dataset."""
    return (
        len(dataset["readings"]),
        [r["reading_id"] for r in dataset["readings"]],
        [item["equipment_id"] for item in dataset["equipment"]],
        [item["installation_id"] for item in dataset["installations"]],
        [event["event_id"] for event in dataset["events"]],
        round(sum(_powers(dataset["readings"])), 2),
    )


class TestScenarioProfiles:
    """Perfiles opcionales: deterministas, coherentes, con verdad separada y sin alterar full ni compact"""

    def test_profile_lists(self):
        assert PROFILES == ("full", "compact")
        assert SCENARIO_PROFILES == ("commercial", "residential")
        assert ALL_PROFILES == PROFILES + SCENARIO_PROFILES
        for profile in ALL_PROFILES:
            assert DemoDatasetQuery(profile=profile).profile == profile

    @pytest.mark.parametrize("profile", SCENARIO_PROFILES)
    @pytest.mark.parametrize("seed", [0, 7, MAX_SEED])
    def test_scenario_profiles_are_deterministic(self, profile, seed):
        first, second = generate_dataset(seed, profile), generate_dataset(seed, profile)
        assert json.dumps(first) == json.dumps(second)
        other = generate_dataset(seed - 1 if seed == MAX_SEED else seed + 1, profile)
        assert [r["reading_id"] for r in other["readings"]] == [r["reading_id"] for r in first["readings"]]
        assert _powers(other["readings"]) != _powers(first["readings"])

    @pytest.mark.parametrize("profile", PROFILES)
    def test_core_profiles_are_unchanged(self, profile):
        before = _core_signature(generate_dataset(EXAMPLE_SEED, profile))
        for scenario in SCENARIO_PROFILES:
            generate_dataset(EXAMPLE_SEED, scenario)
        after = _core_signature(generate_dataset(EXAMPLE_SEED, profile))
        assert before == after
        count, reading_ids, equipment_ids, installation_ids, _, _ = before
        assert count == CORE_READING_COUNTS[profile]
        assert equipment_ids == CORE_EQUIPMENT_IDS
        assert not {SHOP_INSTALLATION_ID, HOME_INSTALLATION_ID} & set(installation_ids)
        scenario_codes = ("-shvac-", "-sref-", "-hwh-", "-hhvac-")
        assert not [rid for rid in reading_ids if any(code in rid for code in scenario_codes)]

    @pytest.mark.parametrize("profile", SCENARIO_PROFILES)
    def test_scenario_catalog_and_ground_truth(self, datasets, profile):
        dataset = datasets[profile]
        installation_id, installation_type, expected = SCENARIO_CATALOG[profile]
        assert [(i["installation_id"], i["type"]) for i in dataset["installations"]] == [
            (installation_id, installation_type)
        ]
        assert [item["equipment_id"] for item in dataset["equipment"]] == list(expected)
        assert {item["installation_id"] for item in dataset["equipment"]} == {installation_id}
        assert dataset["metadata"]["period"]["days"] == SCENARIO_DAYS
        truth = dataset["ground_truth"]
        assert list(truth["labels"]) == [r["reading_id"] for r in dataset["readings"]]
        assert truth["categories"] == datasets["full"]["ground_truth"]["categories"]  # mismas reglas
        for equipment_id, categories in expected.items():
            readings = _readings(dataset, equipment_id)
            assert len(readings) == SCENARIO_DAYS * 24 >= MIN_DETECTOR_SAMPLES
            assert set(_labels(dataset, readings)) == categories
            item = truth["equipment"][equipment_id]
            assert item["categories"] == [code for code in CATEGORIES if code in categories]
            assert item["sufficient_samples"] is True

    def test_scenario_efficiency_scenarios(self, datasets):
        threshold = DEFAULT_LIMITS["low_power_factor_threshold"]
        commercial, residential = datasets["commercial"], datasets["residential"]
        scenarios = {
            **{k: v["efficiency_scenario"] for k, v in commercial["ground_truth"]["equipment"].items()},
            **{k: v["efficiency_scenario"] for k, v in residential["ground_truth"]["equipment"].items()},
        }
        assert scenarios == {
            SHOP_HVAC_ID: "high_power_factor", SHOP_REFRIGERATION_ID: "low_power_factor",
            HOME_WATER_HEATER_ID: "not_measured", HOME_HVAC_ID: "high_power_factor",
        }

        def factors(dataset, equipment_id):
            return [r["active_power_w"] / r["apparent_power_va"]
                    for r in _readings(dataset, equipment_id) if "apparent_power_va" in r]

        assert max(factors(commercial, SHOP_REFRIGERATION_ID)) < threshold
        assert min(factors(commercial, SHOP_HVAC_ID)) >= threshold
        assert min(factors(residential, HOME_HVAC_ID)) >= threshold

    def test_commercial_late_opening_is_declared(self, datasets):
        dataset = datasets["commercial"]
        hvac = _equipment(dataset, SHOP_HVAC_ID)
        shift = _labelled(dataset, SHOP_HVAC_ID, "legitimate_variation")
        positions = [position for position, _ in shift]
        assert positions == list(range(positions[0], positions[0] + 3))
        for _, reading in shift:
            moment = _moment(reading)
            assert moment.weekday() < 5 and 20 <= moment.hour < 23
            assert (reading["operating_state"], reading["load_level"]) == ("extra_shift", 0.40)
            deviation = _physics(reading, hvac)["operating_context"]["load_level_deviation"]
            assert abs(deviation) <= DEFAULT_LIMITS["load_level_tolerance"]
        events = [(e["equipment_id"], e["type"], e["timestamp"]) for e in dataset["events"]]
        assert events == [(SHOP_HVAC_ID, "schedule_change", shift[0][1]["timestamp"])]

    def test_commercial_night_operation_is_undeclared_excess(self, datasets):
        dataset = datasets["commercial"]
        # Climatización: deja de apagarse fuera de horario, sostenido hasta el final
        readings = _readings(dataset, SHOP_HVAC_ID)
        labels = _labels(dataset, readings)
        first = labels.index("excess_consumption")
        excess = [r for r, label in zip(readings, labels) if label == "excess_consumption"]
        normal = [r for r, label in zip(readings, labels) if label == "normal"]
        assert all(_off_shop_hvac_schedule(r) for r in excess)
        assert all(label == "excess_consumption"
                   for r, label in zip(readings[first:], labels[first:]) if _off_shop_hvac_schedule(r))
        assert min(_powers(excess)) > max(_powers([r for r in normal if _off_shop_hvac_schedule(r)]))
        assert {_context(r) for r in excess} == {_context(r) for r in normal} == {NORMAL_CONTEXT}

        # Vitrinas: cortinas sin bajar con el local cerrado; picos puntuales antes
        readings = _readings(dataset, SHOP_REFRIGERATION_ID)
        labels = _labels(dataset, readings)
        nominal = _equipment(dataset, SHOP_REFRIGERATION_ID)["nominal_power_w"]
        first = labels.index("excess_consumption")
        excess = [r for r, label in zip(readings, labels) if label == "excess_consumption"]
        closed_normal = [r for r, label in zip(readings, labels) if label == "normal" and _shop_closed(r)]
        assert all(_shop_closed(r) for r in excess)
        assert np.mean(_powers(excess)) > 1.15 * np.mean(_powers(closed_normal))
        assert {_context(r) for r in readings} == {NORMAL_CONTEXT}
        positions = [position for position, label in enumerate(labels) if label == "outlier"]
        parameters = dataset["ground_truth"]["equipment"][SHOP_REFRIGERATION_ID]["parameters"]
        assert len(positions) == parameters["outlier_count"] == 2
        assert max(positions) < first - 24
        others = max(p for p, label in zip(_powers(readings), labels) if label != "outlier")
        for position in positions:
            assert others < readings[position]["measured_power_w"] < nominal

    def test_residential_habit_change_is_declared_and_persistent(self, datasets):
        dataset = datasets["residential"]
        readings = _readings(dataset, HOME_WATER_HEATER_ID)
        labels = _labels(dataset, readings)
        first = labels.index("regime_change")
        assert set(labels[:first]) == {"normal"} and set(labels[first:]) == {"regime_change"}
        assert _moment(readings[first]).hour == 0
        assert len(readings) - first < len(readings) / 2
        assert {r["operating_state"] for r in readings[:first]} == {"normal"}
        assert {r["operating_state"] for r in readings[first:]} == {"high_load"}
        assert np.mean(_powers(readings[first:])) > 1.15 * np.mean(_powers(readings[:first]))
        # Uso al mediodía todos los días del hábito nuevo (≥ 900 W); antes, ≤ 750 W
        for day in range(SCENARIO_DAYS):
            midday = max(r["measured_power_w"] for r in readings[day * 24 + 13:day * 24 + 16])
            if day * 24 >= first:
                assert midday >= 900.0
            else:
                assert midday <= 750.0
        assert max(_powers(readings)) <= _equipment(dataset, HOME_WATER_HEATER_ID)["nominal_power_w"]
        events = [(e["equipment_id"], e["type"], e["timestamp"]) for e in dataset["events"]]
        assert events == [(HOME_WATER_HEATER_ID, "load_change", readings[first]["timestamp"])]

    def test_residential_outliers_are_isolated_and_undeclared(self, datasets):
        dataset = datasets["residential"]
        readings = _readings(dataset, HOME_HVAC_ID)
        labels = _labels(dataset, readings)
        nominal = _equipment(dataset, HOME_HVAC_ID)["nominal_power_w"]
        positions = [position for position, label in enumerate(labels) if label == "outlier"]
        parameters = dataset["ground_truth"]["equipment"][HOME_HVAC_ID]["parameters"]
        assert len(positions) == parameters["outlier_count"] == 2
        others = max(p for p, label in zip(_powers(readings), labels) if label != "outlier")
        for position in positions:
            assert 15 <= _moment(readings[position]).hour < 23
            assert others < readings[position]["measured_power_w"] < nominal
            assert _context(readings[position]) == NORMAL_CONTEXT
            neighbours = labels[max(position - 1, 0):position] + labels[position + 1:position + 2]
            assert "outlier" not in neighbours
        assert set(positions) <= _iqr_flagged(readings)
        assert {_context(r) for r in readings} == {NORMAL_CONTEXT}


# ============================================================
# Pruebas de propiedad (100 casos cada una)
# ============================================================

PROPERTY_CASES = range(100)


# Feature: energiaviva-v7-competition, Property 18: Generador demo determinista y completo
@pytest.mark.parametrize("case", PROPERTY_CASES)
def test_property_18_demo_generator_is_deterministic_and_complete(case):
    """
    Para toda semilla, dos generaciones con la misma semilla y perfil producen datasets
    idénticos byte a byte, y cada perfil contiene todas las categorías requeridas
    (normal, variación legítima, cambio de régimen, consumo excesivo, valores atípicos,
    prueba de mantenimiento, pérdida de eficiencia, datos insuficientes), escenarios de
    eficiencia distintos, un equipo con datos insuficientes y al menos un caso
    industrial (compresor o motor) con muestras suficientes, por debajo de MAX_READINGS.

    **Validates: Requirements 16.1, 16.2**
    """
    seed = _case_seed(18, case)
    for profile in PROFILES:
        first = generate_dataset(seed, profile)
        second = generate_dataset(seed, profile)
        assert json.dumps(first) == json.dumps(second), f"seed={seed}, profile={profile}"
        context = f"seed={seed}, profile={profile}"

        readings, truth = first["readings"], first["ground_truth"]
        assert list(truth["labels"]) == [r["reading_id"] for r in readings], context
        assert set(truth["labels"].values()) == set(CATEGORIES), context
        assert set(truth["categories"]) == set(CATEGORIES), context
        assert len(readings) <= MAX_READINGS, context
        assert (first["metadata"]["synthetic"], first["metadata"]["seed"]) == (True, seed), context

        installation_type = {item["installation_id"]: item["type"] for item in first["installations"]}
        by_equipment: dict[str, list[dict]] = {}
        for reading in readings:
            by_equipment.setdefault(reading["equipment_id"], []).append(reading)
        industrial_cases = [
            item for item in first["equipment"]
            if item["type"] in ("compressor", "motor")
            and installation_type[item["installation_id"]] == "industrial"
            and len(by_equipment[item["equipment_id"]]) >= MIN_DETECTOR_SAMPLES
            and truth["equipment"][item["equipment_id"]]["sufficient_samples"]
        ]
        assert industrial_cases, context
        assert any(len(series) < 4 for series in by_equipment.values()), context

        scenarios = {item["efficiency_scenario"] for item in truth["equipment"].values()}
        assert {"efficiency_degradation", "low_power_factor", "high_power_factor"} <= scenarios, context
        assert any("useful_output_w" in r for r in readings), context


# Feature: energiaviva-v7-competition, Property 19: Separación de la verdad fundamental
@pytest.mark.parametrize("case", PROPERTY_CASES)
def test_property_19_ground_truth_is_kept_apart(case):
    """
    Para todo dataset demo, la verdad fundamental reside solo en la clave separada
    'ground_truth': ninguna otra sección contiene claves de etiqueta ni textos que
    delaten una categoría no declarada; las lecturas solo tienen campos de EhdeReading
    e identificadores; las categorías no declaradas comparten el contexto declarado de
    las lecturas normales del mismo equipo; y la carga que se entrega a los detectores
    (build_ehde_payload) es una EhdeAnalyzeRequest válida sin rastro de etiquetas.

    **Validates: Requirements 16.3**
    """
    seed = _case_seed(19, case)
    for profile in ALL_PROFILES:  # incluidos los perfiles opcionales (tarea 15.2)
        dataset = generate_dataset(seed, profile)
        context = f"seed={seed}, profile={profile}"
        truth = dataset["ground_truth"]
        assert "ground_truth" in dataset and set(truth["labels"]) == {r["reading_id"] for r in dataset["readings"]}

        exposed = {key: value for key, value in dataset.items() if key != "ground_truth"}
        assert not _forbidden_keys(exposed), context
        visible_text = _strings([dataset["installations"], dataset["equipment"], dataset["readings"], dataset["events"]])
        assert not [text for text in visible_text if HINT_PATTERN.search(text)], context

        undeclared = {code for code, item in truth["categories"].items() if item["is_anomaly"] and not item["declared"]}
        for equipment in dataset["equipment"]:
            readings = _readings(dataset, equipment["equipment_id"])
            labels = _labels(dataset, readings)
            assert all(set(r) <= READING_KEYS and "notes" not in r for r in readings), context
            assert {r.get("operating_state") for r in readings} <= set(DECLARED_OPERATING_STATES) | {None}, context
            normal_context = {_context(r) for r, label in zip(readings, labels) if label == "normal"}
            hidden_context = {_context(r) for r, label in zip(readings, labels) if label in undeclared}
            assert len(normal_context) <= 1 and hidden_context <= normal_context, context

            payload = build_ehde_payload(dataset, equipment["equipment_id"])
            assert set(payload) == {"readings", "equipment", "context"}, context
            assert not _forbidden_keys(payload), context
            assert all(set(r) <= EHDE_READING_KEYS for r in payload["readings"]), context
            assert set(payload["equipment"]) <= EQUIPMENT_CONTEXT_KEYS, context
            assert all(set(e) <= CONTEXT_EVENT_KEYS for e in payload["context"]["events"]), context
            request = EhdeAnalyzeRequest.model_validate(payload)
            assert len(request.readings) == len(equipment_reading_ids(dataset, equipment["equipment_id"])), context
