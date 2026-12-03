"""
Pruebas del módulo de contexto (Context_Module, Req 7).

Cubre, con ejemplos y casos de borde:
- comparison_group: agrupación por equipo, magnitud y régimen (Req 7.2).
- compare_regime: cambio de régimen declarado => pista regime_change (Req 7.3);
  sin contexto => ambigüedad en calidad de datos (Req 7.4).
- build_context: sin contexto, un solo régimen, régimen cambiado, mantenimiento
  cercano, operación fuera de horario, intensidad energética, temperatura
  ambiente, notas conservadas sin interpretar, y marcas de tiempo inválidas
  manejadas sin excepción.

Rigor nivel 3: el contexto produce pistas con fundamento y nivel de evidencia;
nunca confirma una causa. Estas pruebas verifican esa forma, no un diagnóstico.

La persona propietaria las ejecuta con:
    backend\\venv\\Scripts\\python.exe -m pytest tests/test_context.py -q   (desde backend/)
"""

import pytest

from app.services.context import (
    CONTEXT_AMBIGUOUS,
    EVIDENCE_INSUFFICIENT,
    EVIDENCE_LOW,
    EVIDENCE_MEDIUM,
    HINT_ENERGY_INTENSITY,
    HINT_MAINTENANCE,
    HINT_OFF_HOURS,
    HINT_REGIME_CHANGE,
    INVALID_TIMESTAMP,
    build_context,
    compare_regime,
    comparison_group,
)


def _reading(timestamp, power_w, **extra):
    """Construye una lectura con los campos obligatorios más los opcionales dados."""
    reading = {"timestamp": timestamp, "power_w": power_w}
    reading.update(extra)
    return reading


# ============================================================
# comparison_group (Req 7.2)
# ============================================================

class TestComparisonGroup:
    """El grupo de comparación depende de equipo, magnitud y régimen, no de la medida."""

    def test_default_magnitude_and_regime(self):
        """Sin magnitud declarada, la magnitud es power_w; el régimen es el declarado"""
        group = comparison_group(_reading("2024-01-03T10:00:00", 100.0, regime="day"))
        assert group["magnitude"] == "power_w"
        assert group["regime"] == {"regime": "day"}

    def test_same_regime_shares_key_regardless_of_value(self):
        """Dos lecturas del mismo régimen comparten grupo aunque difieran en potencia"""
        a = comparison_group(_reading("2024-01-03T10:00:00", 100.0, regime="day"))
        b = comparison_group(_reading("2024-01-03T11:00:00", 90.0, regime="day"))
        assert a["key"] == b["key"]

    def test_different_regime_changes_key(self):
        """Un régimen distinto produce un grupo de comparación distinto"""
        day = comparison_group(_reading("2024-01-03T10:00:00", 100.0, regime="day"))
        night = comparison_group(_reading("2024-01-04T02:00:00", 100.0, regime="night"))
        assert day["key"] != night["key"]

    def test_equipment_id_falls_back_to_argument(self):
        """Si la lectura no trae equipo, se usa el equipment_id del argumento"""
        group = comparison_group(_reading("2024-01-03T10:00:00", 100.0), equipment_id="E1")
        assert group["equipment_id"] == "E1"

    def test_non_dict_reading_is_tolerated(self):
        """Una lectura no-dict no rompe: se trata como lectura vacía"""
        group = comparison_group(None)
        assert group["magnitude"] == "power_w"
        assert group["regime"] == {}


# ============================================================
# compare_regime (Req 7.3, 7.4)
# ============================================================

class TestCompareRegime:
    """Cambio de régimen => pista; sin contexto => ambigüedad."""

    def test_changed_regime_flags_regime_change(self):
        """Caso (Req 7.3): régimen distinto al de referencia => regime_change, no ambiguo"""
        history = [_reading(f"2024-01-0{i}T10:00:00", 100.0, regime="day") for i in range(1, 4)]
        result = compare_regime(_reading("2024-01-05T02:00:00", 160.0, regime="night"), history)
        assert result["classification_hint"] == HINT_REGIME_CHANGE
        assert result["regime_changed"] is True
        assert result["evidence_level"] == EVIDENCE_MEDIUM
        assert result["reference_regime"] == {"regime": "day"}
        assert result["data_quality"]["ambiguous"] is False

    def test_same_regime_is_not_a_change(self):
        """Caso: mismo régimen que el de referencia => sin pista y sin ambigüedad"""
        history = [_reading(f"2024-01-0{i}T10:00:00", 100.0, regime="day") for i in range(1, 4)]
        result = compare_regime(_reading("2024-01-05T10:00:00", 105.0, regime="day"), history)
        assert result["classification_hint"] is None
        assert result["regime_changed"] is False
        assert result["evidence_level"] == EVIDENCE_LOW
        assert result["data_quality"]["ambiguous"] is False

    def test_no_declared_context_is_ambiguous(self):
        """Caso (Req 7.4): sin régimen declarado => contexto ambiguo, evidencia insuficiente"""
        history = [_reading(f"2024-01-0{i}T10:00:00", 100.0) for i in range(1, 4)]
        result = compare_regime(_reading("2024-01-05T10:00:00", 300.0), history)
        assert result["classification_hint"] is None
        assert result["data_quality"]["ambiguous"] is True
        assert result["evidence_level"] == EVIDENCE_INSUFFICIENT

    def test_load_level_change_is_detected(self):
        """Caso: el nivel de carga también define el régimen (valor numérico)"""
        history = [_reading(f"2024-01-0{i}T10:00:00", 100.0, load_level=0.9) for i in range(1, 4)]
        result = compare_regime(_reading("2024-01-05T10:00:00", 40.0, load_level=0.3), history)
        assert result["classification_hint"] == HINT_REGIME_CHANGE
        assert result["current_regime"] == {"load_level": 0.3}

    def test_empty_history_is_ambiguous(self):
        """Caso de borde: sin historial no hay referencia => ambiguo, sin excepción"""
        result = compare_regime(_reading("2024-01-05T10:00:00", 100.0, regime="day"), [])
        assert result["data_quality"]["ambiguous"] is True


# ============================================================
# build_context: sin contexto y un solo régimen
# ============================================================

class TestBuildContextRegime:
    """Ambigüedad sin contexto; serie de un solo régimen; régimen cambiado."""

    def test_no_context_marks_ambiguous_quality(self):
        """Caso de borde (Req 7.4): lecturas sin régimen => data_quality ambigua"""
        readings = [_reading(f"2024-01-0{i}T10:00:00", 100.0 + i) for i in range(1, 5)]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        quality = context["data_quality"]
        assert quality["ambiguous"] is True
        assert CONTEXT_AMBIGUOUS in quality["flags"]
        assert quality["warning_code"] == CONTEXT_AMBIGUOUS
        assert context["regime"]["has_declared_regime"] is False
        assert context["regime"]["regime_changes"] == []

    def test_single_regime_has_no_changes(self):
        """Caso de borde: todas las lecturas del mismo régimen => single_regime, sin cambios"""
        readings = [_reading(f"2024-01-0{i}T10:00:00", 100.0, regime="day") for i in range(1, 5)]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        regime = context["regime"]
        assert regime["single_regime"] is True
        assert regime["reference_regime"] == {"regime": "day"}
        assert regime["regime_changes"] == []
        assert context["data_quality"]["ambiguous"] is False

    def test_changed_regime_produces_hint(self):
        """Caso (Req 7.3): una lectura con régimen distinto => pista regime_change"""
        readings = [
            _reading("2024-01-01T10:00:00", 100.0, regime="day"),
            _reading("2024-01-02T10:00:00", 102.0, regime="day"),
            _reading("2024-01-03T10:00:00", 98.0, regime="day"),
            _reading("2024-01-04T02:00:00", 170.0, regime="night"),
        ]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        changes = context["regime"]["regime_changes"]
        assert [c["index"] for c in changes] == [3]
        assert changes[0]["evidence_level"] == EVIDENCE_MEDIUM
        regime_hints = [h for h in context["hints"] if h["kind"] == HINT_REGIME_CHANGE]
        assert len(regime_hints) == 1
        assert regime_hints[0]["reading_index"] == 3

    def test_groups_split_by_regime(self):
        """Los grupos de comparación separan lecturas por régimen (Req 7.2)"""
        readings = [
            _reading("2024-01-01T10:00:00", 100.0, regime="day"),
            _reading("2024-01-02T10:00:00", 101.0, regime="day"),
            _reading("2024-01-03T02:00:00", 160.0, regime="night"),
        ]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        sizes = sorted(group["n"] for group in context["groups"])
        assert sizes == [1, 2]


# ============================================================
# build_context: mantenimiento
# ============================================================

class TestBuildContextMaintenance:
    """Un evento de mantenimiento cercano es una explicación contextual candidata."""

    def test_maintenance_within_window_is_candidate(self):
        """Caso: evento de mantenimiento a 2 h de una lectura => pista maintenance_nearby"""
        readings = [
            _reading("2024-01-03T10:00:00", 100.0, regime="day"),
            _reading("2024-01-03T14:00:00", 102.0, regime="day"),
        ]
        events = [{"timestamp": "2024-01-03T12:00:00", "type": "maintenance",
                   "description": "Cambio de rodamientos"}]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, events=events)
        match = context["maintenance"][0]
        assert match["within_window"] is True
        assert match["nearest_reading_index"] in (0, 1)
        assert match["delta_hours"] == pytest.approx(2.0)
        assert match["evidence_level"] == EVIDENCE_MEDIUM
        assert match["event"]["description"] == "Cambio de rodamientos"
        assert any(h["kind"] == HINT_MAINTENANCE for h in context["hints"])

    def test_maintenance_outside_window_is_weak(self):
        """Caso de borde: evento lejos de toda lectura => sin pista, evidencia baja"""
        readings = [_reading("2024-01-03T10:00:00", 100.0, regime="day")]
        events = [{"timestamp": "2024-02-15T12:00:00", "type": "maintenance"}]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, events=events)
        match = context["maintenance"][0]
        assert match["within_window"] is False
        assert match["evidence_level"] == EVIDENCE_LOW
        assert not any(h["kind"] == HINT_MAINTENANCE for h in context["hints"])

    def test_non_maintenance_events_are_ignored(self):
        """Caso: un evento que no es de mantenimiento no genera correlación"""
        readings = [_reading("2024-01-03T10:00:00", 100.0, regime="day")]
        events = [{"timestamp": "2024-01-03T11:00:00", "type": "inspection"}]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, events=events)
        assert context["maintenance"] == []


# ============================================================
# build_context: horario fuera de turno
# ============================================================

class TestBuildContextSchedule:
    """El horario declarado frente a la hora/día de la lectura => pista off_hours."""

    def test_reading_outside_hours_is_flagged(self):
        """Caso: lectura a las 23:30 con horario 8-18 => operación fuera de horario"""
        schedule = {"start_hour": 8, "end_hour": 18, "days": [0, 1, 2, 3, 4]}
        readings = [
            _reading("2024-01-03T10:00:00", 100.0, regime="day"),  # miércoles, en turno
            _reading("2024-01-03T23:30:00", 80.0, regime="day"),   # miércoles, fuera de turno
        ]
        context = build_context(
            equipment={"equipment_id": "E1", "schedule": schedule}, readings=readings
        )
        off = context["schedule"]["off_hours"]
        assert [o["index"] for o in off] == [1]
        assert off[0]["hour"] == 23
        assert off[0]["evidence_level"] == EVIDENCE_LOW
        assert any(h["kind"] == HINT_OFF_HOURS for h in context["hints"])

    def test_weekend_is_outside_declared_days(self):
        """Caso: lectura en sábado con días laborables L-V => fuera de horario por día"""
        schedule = {"start_hour": 0, "end_hour": 24, "days": [0, 1, 2, 3, 4]}
        readings = [_reading("2024-01-06T10:00:00", 100.0, regime="day")]  # sábado
        context = build_context(
            equipment={"equipment_id": "E1", "schedule": schedule}, readings=readings
        )
        assert [o["index"] for o in context["schedule"]["off_hours"]] == [0]
        assert context["schedule"]["off_hours"][0]["weekday"] == 5

    def test_no_schedule_infers_nothing(self):
        """Caso de borde (Req 7.1): sin horario declarado no se infiere fuera de horario"""
        readings = [_reading("2024-01-06T23:30:00", 100.0, regime="day")]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        assert context["schedule"]["declared"] is False
        assert context["schedule"]["off_hours"] == []
        assert not any(h["kind"] == HINT_OFF_HOURS for h in context["hints"])


# ============================================================
# build_context: productividad, ambiente y notas (solo si están disponibles)
# ============================================================

class TestBuildContextOptionalSignals:
    """Intensidad energética y temperatura solo si hay datos; notas sin interpretar."""

    def test_energy_intensity_when_production_present(self):
        """Caso: 2000 W × 3 h = 6 kWh y 6 unidades => intensidad 1.0 kWh/unidad"""
        readings = [
            _reading("2024-01-03T10:00:00", 2000.0, regime="run",
                     duration_h=3.0, production=6.0, production_unit="piezas"),
        ]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        intensity = context["energy_intensity"]
        assert intensity["available"] is True
        item = intensity["items"][0]
        assert item["energy_kwh"] == pytest.approx(6.0)
        assert item["energy_intensity_kwh_per_unit"] == pytest.approx(1.0)
        assert any(h["kind"] == HINT_ENERGY_INTENSITY for h in context["hints"])

    def test_no_production_infers_no_intensity(self):
        """Caso de borde (Req 7.1): sin producción declarada no se infiere intensidad"""
        readings = [_reading("2024-01-03T10:00:00", 2000.0, regime="run", duration_h=3.0)]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        assert context["energy_intensity"]["available"] is False

    def test_zero_production_is_skipped(self):
        """Caso de borde: producción 0 no produce una división inválida"""
        readings = [
            _reading("2024-01-03T10:00:00", 2000.0, regime="run", duration_h=3.0, production=0.0),
        ]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        assert context["energy_intensity"]["available"] is False

    def test_ambient_temperature_collected_when_present(self):
        """Caso: la temperatura ambiente se recoge solo de las lecturas que la traen"""
        readings = [
            _reading("2024-01-03T10:00:00", 100.0, regime="day", ambient_temp_c=25.5),
            _reading("2024-01-03T11:00:00", 101.0, regime="day"),
        ]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        ambient = context["ambient"]
        assert ambient["available"] is True
        assert [item["index"] for item in ambient["items"]] == [0]
        assert ambient["items"][0]["ambient_temp_c"] == pytest.approx(25.5)

    def test_notes_preserved_verbatim(self):
        """Caso (Req 7.1): las notas se conservan tal cual, sin interpretarse como pista"""
        note = "Ruido raro en el motor desde el martes; revisar correa."
        readings = [_reading("2024-01-03T10:00:00", 100.0, regime="day")]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, notes=note)
        assert context["notes"] == note
        assert "notes" in context["data_quality"]["available_context"]

    def test_blank_notes_become_none(self):
        """Caso de borde: notas vacías o en blanco se normalizan a None"""
        readings = [_reading("2024-01-03T10:00:00", 100.0, regime="day")]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, notes="   ")
        assert context["notes"] is None


# ============================================================
# build_context: robustez ante marcas de tiempo y tipos inválidos
# ============================================================

class TestBuildContextRobustness:
    """Marcas de tiempo inválidas y entradas inesperadas no deben lanzar excepción."""

    def test_invalid_timestamp_is_counted_without_raising(self):
        """Caso de borde: una marca de tiempo inválida se cuenta y no rompe el análisis"""
        readings = [
            _reading("no-es-una-fecha", 100.0, regime="day"),
            _reading("2024-01-03T10:00:00", 101.0, regime="day"),
        ]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        quality = context["data_quality"]
        assert quality["invalid_timestamps"] == 1
        assert INVALID_TIMESTAMP in quality["flags"]

    def test_invalid_timestamp_skipped_in_maintenance_and_schedule(self):
        """Caso de borde: la lectura con fecha inválida se omite en cercanía y horario"""
        schedule = {"start_hour": 8, "end_hour": 18, "days": [0, 1, 2, 3, 4]}
        readings = [
            _reading("fecha-mala", 100.0, regime="day"),
            _reading("2024-01-03T12:30:00", 101.0, regime="day"),
        ]
        events = [{"timestamp": "2024-01-03T12:00:00", "type": "maintenance"}]
        context = build_context(
            equipment={"equipment_id": "E1", "schedule": schedule},
            readings=readings,
            events=events,
        )
        # El evento se asocia a la lectura con fecha válida (índice 1), no a la inválida.
        assert context["maintenance"][0]["nearest_reading_index"] == 1
        # El horario solo evalúa la lectura con fecha válida.
        assert context["schedule"]["evaluated_readings"] == 1

    def test_event_with_invalid_timestamp_is_insufficient(self):
        """Caso de borde: evento de mantenimiento con fecha inválida => evidencia insuficiente"""
        readings = [_reading("2024-01-03T10:00:00", 100.0, regime="day")]
        events = [{"timestamp": "ayer", "type": "maintenance"}]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, events=events)
        match = context["maintenance"][0]
        assert match["within_window"] is False
        assert match["evidence_level"] == EVIDENCE_INSUFFICIENT
        assert match["nearest_reading_index"] is None

    def test_mixed_timezone_awareness_does_not_raise(self):
        """Caso de borde: mezclar fecha con zona y sin zona no lanza TypeError"""
        readings = [_reading("2024-01-03T10:00:00", 100.0, regime="day")]  # naive
        events = [{"timestamp": "2024-01-03T12:00:00+00:00", "type": "maintenance"}]  # aware
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings, events=events)
        assert context["maintenance"][0]["delta_hours"] is not None

    def test_z_suffix_timestamp_is_parsed(self):
        """Caso: una marca con sufijo Z (UTC) es válida y no cuenta como inválida"""
        readings = [_reading("2024-01-03T10:00:00Z", 100.0, regime="day")]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        assert context["data_quality"]["invalid_timestamps"] == 0

    def test_empty_inputs_return_structure_without_raising(self):
        """Caso de borde: sin lecturas ni eventos, la estructura es coherente y ambigua"""
        context = build_context()
        assert context["groups"] == []
        assert context["maintenance"] == []
        assert context["hints"] == []
        assert context["regime"]["has_declared_regime"] is False
        assert context["data_quality"]["ambiguous"] is True

    def test_non_dict_readings_are_tolerated(self):
        """Caso de borde: elementos no-dict en la serie no rompen el análisis"""
        readings = [None, 42, _reading("2024-01-03T10:00:00", 100.0, regime="day")]
        context = build_context(equipment={"equipment_id": "E1"}, readings=readings)
        # Solo la lectura válida define el régimen de referencia.
        assert context["regime"]["reference_regime"] == {"regime": "day"}
