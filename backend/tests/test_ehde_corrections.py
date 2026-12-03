"""
Pruebas de regresión de la revisión científica del EHDE (tarea 12.1, Req 17).

Cada prueba fija un defecto confirmado en el diagnóstico del experimento
comparativo y comprueba las dos versiones de las reglas de fusión
(fusion.FUSION_RULES): "original" reproduce el comportamiento anterior y
"corrected" (por defecto) el corregido.

1. Factor de potencia bajo persistente (central de frío): no genera un hallazgo
   por lectura, pero sí una condición a nivel de equipo.
2. Operación fuera del horario declarado con un régimen declarado distinto del de
   referencia (turno extra): cambio de régimen, no posible ineficiencia.
3. Mantenimiento declarado: clasificación informativa con la explicación de
   mantenimiento en el Finding.
4. Pérdida de eficiencia: la eficiencia se compara con su línea base.

Las señales se construyen con los módulos reales; los casos del generador usan la
semilla de ejemplo 42, que no pertenece a ningún conjunto de semillas del
experimento.
"""

from datetime import datetime, timedelta

import pytest

from app.services.context import build_context
from app.services.demo_generator import (
    COMPRESSOR_ID,
    PUMP_ID,
    REFRIGERATION_ID,
    build_ehde_payload,
    equipment_reading_ids,
    generate_dataset,
)
from app.services.ehde import analyze
from app.services.fusion import NO_FINDING, fuse
from app.services.physics import assess_reading

START = datetime(2024, 1, 3, 0, 0, 0)  # miércoles
EXAMPLE_SEED = 42
PROBLEM_CLASSIFICATIONS = {"statistical_anomaly", "physical_deviation", "possible_inefficiency"}


def _physics(series, nominal_w, extra=None) -> list[dict]:
    extra = extra or {}
    equipment = {"nominal_power_w": nominal_w}
    return [
        assess_reading({"measured_power_w": value, "duration_h": 1.0, **extra.get(index, {})}, equipment)
        for index, value in enumerate(series)
    ]


def _context(series, *, hours, states=None, schedule=None) -> dict:
    readings = []
    for index, value in enumerate(series):
        reading = {"timestamp": (START + timedelta(hours=hours[index])).isoformat(), "power_w": value}
        if states is not None:
            reading["operating_state"] = states[index]
        readings.append(reading)
    equipment = {"equipment_id": "E1"}
    if schedule is not None:
        equipment["schedule"] = schedule
    return build_context(equipment=equipment, readings=readings)


def _classes(result: dict) -> list[str]:
    return [reading["classification"] for reading in result["readings"]]


@pytest.fixture(scope="module")
def demo() -> dict:
    """Dataset compacto de ejemplo y resultados del EHDE por equipo con las dos versiones de reglas."""
    dataset = generate_dataset(EXAMPLE_SEED, "compact")
    results = {}
    for equipment_id in (COMPRESSOR_ID, PUMP_ID, REFRIGERATION_ID):
        payload = build_ehde_payload(dataset, equipment_id)
        labels = dataset["ground_truth"]["labels"]
        results[equipment_id] = {
            "payload": payload,
            "categories": [labels[reading_id] for reading_id in equipment_reading_ids(dataset, equipment_id)],
            "original": analyze(payload, rules="original"),
            "corrected": analyze(payload),
        }
    return results


def _finding_covering(result: dict, index: int) -> dict | None:
    for finding in result["findings"]:
        if finding["period"]["start_index"] <= index <= finding["period"]["end_index"]:
            return finding
    return None


# ============================================================
# 1. Factor de potencia bajo persistente
# ============================================================

class TestPersistentLowPowerFactor:
    def test_fusion_reports_persistent_condition_instead_of_per_reading_findings(self):
        """FP = 0.75 en 6 de 6 lecturas: condición persistente; 'original' marca cada lectura"""
        series = [800.0] * 6
        extra = {index: {"active_power_w": 800.0, "apparent_power_va": 800.0 / 0.75} for index in range(6)}
        signals = {"readings": series, "physics": _physics(series, 1000.0, extra)}

        corrected = fuse(signals)
        assert _classes(corrected) == [NO_FINDING] * 6
        condition = corrected["series_conditions"]["low_power_factor"]
        assert condition["persistent"] is True
        assert (condition["readings_evaluated"], condition["readings_low"]) == (6, 6)
        for reading in corrected["readings"]:
            persistent = [item for item in reading["indicators"] if item["role"] == "persistent_condition"]
            assert [(item["source"], item["code"]) for item in persistent] == [("physics", "LOW_POWER_FACTOR")]
            # la puntuación se conserva como traza; solo deja de marcar
            assert reading["families"]["physical"]["normalized_score"] > 0.5
            assert reading["families"]["physical"]["flagged"] is False

        original = fuse(signals, rules="original")
        assert _classes(original) == ["possible_inefficiency"] * 6
        assert original["series_conditions"]["low_power_factor"]["persistent"] is False

    def test_too_few_readings_is_not_persistent(self):
        """Con menos de 4 lecturas con FP no se puede hablar de estado habitual: hallazgo por lectura"""
        series = [800.0] * 3
        extra = {index: {"active_power_w": 800.0, "apparent_power_va": 800.0 / 0.75} for index in range(3)}
        result = fuse({"readings": series, "physics": _physics(series, 1000.0, extra)})
        assert _classes(result) == ["possible_inefficiency"] * 3
        assert result["series_conditions"]["low_power_factor"]["persistent"] is False

    def test_api_returns_equipment_conditions(self):
        """POST /api/ehde/analyze conserva el campo opcional 'equipment_conditions'"""
        from fastapi.testclient import TestClient

        from app.main import app

        readings = [
            {
                "timestamp": (START + timedelta(hours=index)).isoformat(),
                "measured_power_w": 800.0,
                "duration_h": 1.0,
                "active_power_w": 800.0,
                "apparent_power_va": round(800.0 / 0.75, 3),
            }
            for index in range(8)
        ]
        body = {"readings": readings, "equipment": {"type": "refrigeration", "nominal_power_w": 1000.0}}
        response = TestClient(app).post("/api/ehde/analyze", json=body)
        assert response.status_code == 200, response.text
        conditions = response.json()["equipment_conditions"]
        assert [condition["code"] for condition in conditions] == ["PERSISTENT_LOW_POWER_FACTOR"]

    def test_refrigeration_low_power_factor_is_an_equipment_condition(self, demo):
        """Central de frío (FP 0.74-0.80 < 0.90 siempre): ninguna lectura es posible ineficiencia"""
        case = demo[REFRIGERATION_ID]
        n = len(case["categories"])
        corrected, original = case["corrected"], case["original"]
        assert "possible_inefficiency" not in corrected["per_reading"]["classification"]
        (condition,) = corrected["equipment_conditions"]
        assert condition["code"] == "PERSISTENT_LOW_POWER_FACTOR"
        assert condition["readings_evaluated"] == condition["readings_affected"] == n
        assert condition["confirmed_fault"] is False
        # Diagnóstico reproducido: con las reglas originales cada lectura es un hallazgo
        assert NO_FINDING not in original["per_reading"]["classification"]
        assert "insufficient_information" not in original["per_reading"]["classification"]
        assert original["equipment_conditions"] == []


# ============================================================
# 2. Régimen declarado fuera del horario declarado
# ============================================================

class TestDeclaredRegimeOffHours:
    HOURS = [9, 10, 11, 12, 23]
    SCHEDULE = {"start_hour": 8, "end_hour": 18}

    def _signals(self, states):
        series = [500.0] * 5
        return {
            "readings": series,
            "physics": _physics(series, 1000.0),
            "context": _context(series, hours=self.HOURS, states=states, schedule=self.SCHEDULE),
        }

    def test_declared_regime_explains_off_hours_operation(self):
        signals = self._signals(["normal"] * 4 + ["extra_shift"])
        late = fuse(signals)["readings"][4]
        assert late["classification"] == "operating_regime_change"
        assert late["concordant_families"] == ["context"]
        assert late["evidence_level"] == "low"
        assert fuse(signals, rules="original")["readings"][4]["classification"] == "possible_inefficiency"

    def test_off_hours_in_reference_regime_is_still_possible_inefficiency(self):
        signals = self._signals(["normal"] * 5)
        assert fuse(signals)["readings"][4]["classification"] == "possible_inefficiency"
        assert fuse(signals, rules="original")["readings"][4]["classification"] == "possible_inefficiency"

    def test_compressor_extra_shift_is_a_regime_change(self, demo):
        """Turno extra declarado en sábado (fuera de los días declarados): cambio de régimen, no un problema"""
        case = demo[COMPRESSOR_ID]
        positions = [i for i, code in enumerate(case["categories"]) if code == "legitimate_variation"]
        assert positions
        corrected = case["corrected"]["per_reading"]["classification"]
        original = case["original"]["per_reading"]["classification"]
        assert {corrected[i] for i in positions} == {"operating_regime_change"}
        assert {original[i] for i in positions} <= {"possible_inefficiency", "operating_regime_change"}

    def test_compressor_leak_off_hours_is_still_reported(self, demo):
        """La fuga no declarada (régimen de referencia) sigue siendo un hallazgo de problema"""
        case = demo[COMPRESSOR_ID]
        corrected = case["corrected"]["per_reading"]["classification"]
        original = case["original"]["per_reading"]["classification"]
        for i, code in enumerate(case["categories"]):
            if code == "excess_consumption" and original[i] in PROBLEM_CLASSIFICATIONS:
                assert corrected[i] in PROBLEM_CLASSIFICATIONS, i


# ============================================================
# 3. Mantenimiento declarado
# ============================================================

def test_declared_maintenance_is_informative_with_maintenance_explanation(demo):
    """
    La parada y la prueba de arranque declaradas (operating_state 'maintenance' y
    maintenance_event) nunca son una anomalía estadística: cambio de régimen
    (o sin hallazgo) y, en el Finding, la causa CTX_MAINTENANCE.
    """
    case = demo[PUMP_ID]
    positions = [i for i, code in enumerate(case["categories"]) if code == "maintenance_test"]
    assert len(positions) == 3
    for version in ("original", "corrected"):
        result = case[version]
        for i in positions:
            classification = result["per_reading"]["classification"][i]
            assert classification in {"operating_regime_change", NO_FINDING}, (version, i, classification)
            if classification == "operating_regime_change":
                finding = _finding_covering(result, i)
                assert finding is not None
                assert "CTX_MAINTENANCE" in {cause["code"] for cause in finding["possible_causes"]}
                assert finding["context"]["maintenance"]["declared_in_readings"] >= 1


# ============================================================
# 4. Pérdida de eficiencia frente a su línea base
# ============================================================

class TestEfficiencyBaseline:
    def _signals(self):
        """24 lecturas con η ≈ 0.66 (±0.008) y 6 con η = 0.55, a potencia constante (1000 W de 2000 W)."""
        efficiencies = [0.66 + 0.004 * ((i % 5) - 2) for i in range(24)] + [0.55] * 6
        series = [1000.0] * len(efficiencies)
        extra = {i: {"useful_output_w": 1000.0 * eta} for i, eta in enumerate(efficiencies)}
        return {"readings": series, "physics": _physics(series, 2000.0, extra)}

    def test_efficiency_below_baseline_is_possible_inefficiency(self):
        result = fuse(self._signals())
        assert _classes(result) == [NO_FINDING] * 24 + ["possible_inefficiency"] * 6
        info = result["series_conditions"]["efficiency"]
        assert info["applied"] is True and info["flagged_readings"] == 6
        assert info["center"] == pytest.approx(0.656, abs=1e-9)
        degraded = result["readings"][-1]
        driver = {"source": "physics", "code": "EFFICIENCY_BELOW_BASELINE", "role": "classification_driver"}
        assert driver in degraded["indicators"]
        assert degraded["families"]["physical"]["method"] == "physics_efficiency"

    def test_original_rules_ignore_efficiency(self):
        result = fuse(self._signals(), rules="original")
        assert _classes(result) == [NO_FINDING] * 30
        assert result["series_conditions"]["efficiency"]["reason_code"] == "RULES_ORIGINAL"

    def test_pump_efficiency_criterion_flags_only_efficiency_loss_readings(self, demo):
        """Bomba del generador: toda lectura bajo el límite inferior es pérdida de eficiencia y es un problema"""
        case = demo[PUMP_ID]
        result = case["corrected"]
        info = result["statistics"]["series_conditions"]["efficiency"]
        readings = case["payload"]["readings"]
        with_output = [i for i, r in enumerate(readings) if "useful_output_w" in r and r["measured_power_w"] > 0]
        assert info["applied"] is True and info["n"] == len(with_output)
        assert info["expected_low"] is not None
        flagged = [
            i for i in with_output
            if readings[i]["useful_output_w"] / readings[i]["measured_power_w"] < info["expected_low"]
        ]
        assert len(flagged) == info["flagged_readings"]
        for i in flagged:
            assert case["categories"][i] == "efficiency_loss", i
            assert result["per_reading"]["classification"][i] in PROBLEM_CLASSIFICATIONS, i
