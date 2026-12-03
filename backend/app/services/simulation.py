"""
Servicio del Simulador de escenarios (Simulator, Req 11).

Compara un escenario base contra un escenario alternativo o contra el base más un
conjunto de medidas de mejora, y estima el impacto energético, económico y
ambiental. Funciones puras sin estado, para favorecer las pruebas de propiedad.

Todos los resultados son PROYECTADOS: cada respuesta lleva data_source="simulated"
y NUNCA se mezclan con datos observados (Req 11.6).

Modelo físico (rigor nivel 3)
-----------------------------
La energía de un escenario sobre un período es, en kWh:

    E = potencia(W) × horas/día × días / 1000

(se reutiliza energy_math.calc_energy con tiempo total = horas/día × días). El costo
es E × tarifa y las emisiones son E × factor_de_emisión (energy_math.calc_cost y
calc_carbon). Todas las magnitudes proyectadas son lineales en `period_days`
(Property 14): no hay términos fijos por período; los cargos por demanda y las
penalizaciones reactivas se expresan como tasas por día.

Las medidas se dividen en dos corrientes que nunca se confunden:

- Medidas que reducen la ENERGÍA ACTIVA del equipo (multiplicativas sobre el
  consumo remanente): `replace_equipment`, `improve_efficiency`, `reduce_power`,
  `reduce_hours` y `add_renewable` (esta última como aporte que descuenta del
  remanente, limitado al autoconsumo).
- Medidas que solo afectan el COSTO (no la energía activa): `change_tariff`,
  `change_schedule`, `optimize_load` y `power_factor_correction`.

Orden canónico de combinación (Req 11.2 — sin doble conteo)
-----------------------------------------------------------
Las medidas se aplican SIEMPRE en este orden sobre el estado acumulado, de modo
que una misma reducción nunca se descuenta dos veces; la contribución incremental
de cada medida es `energía_antes − energía_después` de su paso y la suma de las
contribuciones es exactamente el ahorro total (serie telescópica):

    1. replace_equipment   (sustitución: nueva potencia y/o eficiencia del equipo)
    2. improve_efficiency  (misma salida útil: E_nueva = E_base × η_actual/η_nueva)
    3. reduce_power        (reducción de potencia operativa, en W)
    4. reduce_hours        (reducción de horas de funcionamiento, en h/día)
    5. optimize_load       (reducción de pico: solo costo por demanda)
    6. add_renewable       (FV: descuenta del consumo remanente, sin excedentes salvo que se informe)
    7. power_factor_correction (NO reduce la energía activa; solo costo reactivo/pérdidas)
    8. change_schedule     (cambio de franja horaria: la energía no cambia, cambia el costo)
    9. change_tariff       (cambio de tarifa: solo precio por kWh)

Reglas de compatibilidad (Req 11 — combinaciones)
-------------------------------------------------
- `replace_equipment` e `improve_efficiency` sobre el mismo equipo son
  INCOMPATIBLES (ambas cambian la energía por unidad de salida útil): si aparecen
  juntas se rechaza con ValueError.
- Cada tipo de medida aparece a lo sumo una vez.
- Una medida de reducción nunca puede aumentar el consumo (p. ej. sustituir por un
  equipo de mayor potencia, o "mejorar" a una eficiencia menor): se rechaza con
  ValueError. Así el ahorro de energía cumple 0 ≤ savings ≤ base (Property 12).

Validación (Req 11, 19.1): números finitos y no negativos; horas en (0, 24];
eficiencias y factores de potencia en (0, 1]; períodos > 0.
"""

from app.services.energy_math import calc_carbon, calc_cost, calc_energy, calc_joule_losses
from app.services.units import ensure_finite

# Procedencia de todo resultado del simulador (Req 11.6).
DATA_SOURCE = "simulated"

# Variación relativa por defecto del análisis de sensibilidad (±10 %).
DEFAULT_SENSITIVITY_VARIATION = 0.10

# Días por año para anualizar el ahorro en el retorno simple.
DAYS_PER_YEAR = 365.0

# Tipos de medida admitidos (Req 11.1). Coinciden con SimulationMeasureType del
# contrato de frontend (frontend/src/lib/types.ts).
MEASURE_TYPES = (
    "reduce_hours",
    "reduce_power",
    "replace_equipment",
    "improve_efficiency",
    "change_schedule",
    "change_tariff",
    "optimize_load",
    "power_factor_correction",
    "add_renewable",
)

# Medidas que reducen la energía activa (multiplicativas sobre el remanente).
ENERGY_MEASURES = frozenset(
    {"replace_equipment", "improve_efficiency", "reduce_power", "reduce_hours", "add_renewable"}
)

# Orden canónico de aplicación (ver docstring del módulo).
CANONICAL_ORDER = (
    "replace_equipment",
    "improve_efficiency",
    "reduce_power",
    "reduce_hours",
    "optimize_load",
    "add_renewable",
    "power_factor_correction",
    "change_schedule",
    "change_tariff",
)

MAX_HOURS_PER_DAY = 24.0


# ============================================================
# Validación de entradas (sin inventar valores; ValueError si no es válido)
# ============================================================

def _finite(value: float, name: str) -> float:
    """Valida que un valor sea finito (delega en units.ensure_finite)."""
    return ensure_finite(value, name)


def _non_negative(value: float, name: str) -> float:
    """Valida un valor finito y >= 0."""
    number = _finite(value, name)
    if number < 0:
        raise ValueError(f"{name} no puede ser negativo")
    return number


def _positive(value: float, name: str) -> float:
    """Valida un valor finito y > 0."""
    number = _finite(value, name)
    if number <= 0:
        raise ValueError(f"{name} debe ser positivo")
    return number


def _hours(value: float, name: str) -> float:
    """Valida horas/día en (0, 24]."""
    number = _positive(value, name)
    if number > MAX_HOURS_PER_DAY:
        raise ValueError(f"{name} no puede superar {MAX_HOURS_PER_DAY:g} h/día")
    return number


def _efficiency(value: float, name: str) -> float:
    """Valida una eficiencia o factor de potencia en (0, 1]."""
    number = _positive(value, name)
    if number > 1.0:
        raise ValueError(f"{name} debe estar en (0, 1]")
    return number


def _state(state: dict, label: str) -> tuple[float, float]:
    """
    Valida un escenario {power_w, daily_hours} y devuelve (power_w, daily_hours).

    power_w > 0; daily_hours en (0, 24].
    """
    if not isinstance(state, dict):
        raise ValueError(f"{label} debe ser un objeto con 'power_w' y 'daily_hours'")
    power_w = _positive(state.get("power_w"), f"{label}: potencia (W)")
    daily_hours = _hours(state.get("daily_hours"), f"{label}: horas/día")
    return power_w, daily_hours


def _opt(measure: dict, key: str) -> float | None:
    """Lee un campo numérico opcional de una medida; None si falta."""
    value = measure.get(key)
    return None if value is None else value


def _measures_by_type(measures) -> dict:
    """
    Valida la lista de medidas y la indexa por tipo.

    Reglas: cada tipo aparece a lo sumo una vez; tipo admitido; `replace_equipment`
    e `improve_efficiency` son incompatibles entre sí.
    """
    if measures is None:
        return {}
    by_type: dict[str, dict] = {}
    for measure in measures:
        if not isinstance(measure, dict):
            raise ValueError("Cada medida debe ser un objeto con al menos el campo 'type'")
        mtype = measure.get("type")
        if mtype not in MEASURE_TYPES:
            raise ValueError(
                f"Tipo de medida no admitido: {mtype!r}. Use uno de: {', '.join(MEASURE_TYPES)}"
            )
        if mtype in by_type:
            raise ValueError(f"La medida '{mtype}' aparece más de una vez")
        by_type[mtype] = measure
    if "replace_equipment" in by_type and "improve_efficiency" in by_type:
        raise ValueError(
            "Medidas incompatibles: 'replace_equipment' e 'improve_efficiency' actúan "
            "sobre la misma energía por unidad de salida útil del mismo equipo"
        )
    return by_type


def _investment_total(by_type: dict) -> float:
    """Suma la inversión de todas las medidas (USD, >= 0)."""
    total = 0.0
    for measure in by_type.values():
        raw = _opt(measure, "investment_usd")
        if raw is not None:
            total += _non_negative(raw, "La inversión (USD)")
    return total


# ============================================================
# Núcleo de proyección
# ============================================================

def _gross_energy(power_w: float, daily_hours: float, eff_mult: float, period_days: float) -> float:
    """Energía bruta del equipo en kWh: E = P × (h/día × días) / 1000 × factor_eficiencia."""
    total_hours = daily_hours * period_days
    return calc_energy(power_w, total_hours)["result"] * eff_mult


def _apply_energy_measures(
    base_power_w: float,
    base_daily_hours: float,
    by_type: dict,
    period_days: float,
) -> tuple[float, dict, dict, dict, float]:
    """
    Aplica en orden canónico las medidas que reducen la energía activa.

    Returns:
        (projected_energy_kwh, energy_savings_por_tipo, status_por_tipo, note_por_tipo,
         export_surplus_kwh). `export_surplus_kwh` es la generación FV no autoconsumida.
    """
    power_w = base_power_w
    daily_hours = base_daily_hours
    eff_mult = 1.0
    energy_savings: dict[str, float] = {}
    status: dict[str, str] = {}
    note: dict[str, str] = {}
    export_surplus = 0.0

    # 1. Sustitución de equipo: nueva potencia (<= actual) y, opcionalmente, nueva eficiencia.
    if "replace_equipment" in by_type:
        measure = by_type["replace_equipment"]
        before = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        new_power = _non_negative(_require(measure, "new_power_w", "nueva potencia (W)"), "La nueva potencia (W)")
        if new_power > power_w:
            raise ValueError(
                "replace_equipment no puede aumentar la potencia: una sustitución que "
                "incrementa el consumo no es una medida de ahorro"
            )
        power_w = new_power
        current_eff = _opt(measure, "current_efficiency")
        new_eff = _opt(measure, "new_efficiency")
        if (current_eff is None) != (new_eff is None):
            raise ValueError(
                "replace_equipment con eficiencia requiere 'current_efficiency' y 'new_efficiency'"
            )
        if current_eff is not None:
            current_eff = _efficiency(current_eff, "La eficiencia actual")
            new_eff = _efficiency(new_eff, "La nueva eficiencia")
            if new_eff < current_eff:
                raise ValueError("replace_equipment: la nueva eficiencia no puede ser menor que la actual")
            eff_mult *= current_eff / new_eff
        after = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        energy_savings["replace_equipment"] = before - after
        status["replace_equipment"] = "applied"
        note["replace_equipment"] = "Sustitución de equipo: nueva potencia y/o eficiencia."

    # 2. Mejora de eficiencia (misma salida útil): E_nueva = E_base × η_actual/η_nueva.
    if "improve_efficiency" in by_type:
        measure = by_type["improve_efficiency"]
        before = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        current_eff = _efficiency(_require(measure, "current_efficiency", "eficiencia actual"), "La eficiencia actual")
        new_eff = _efficiency(_require(measure, "new_efficiency", "nueva eficiencia"), "La nueva eficiencia")
        if new_eff < current_eff:
            raise ValueError("improve_efficiency: la nueva eficiencia no puede ser menor que la actual")
        eff_mult *= current_eff / new_eff
        after = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        energy_savings["improve_efficiency"] = before - after
        status["improve_efficiency"] = "applied"
        note["improve_efficiency"] = "Misma salida útil con mejor eficiencia (E × η_actual/η_nueva)."

    # 3. Reducción de potencia operativa (W).
    if "reduce_power" in by_type:
        measure = by_type["reduce_power"]
        before = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        reduction = _non_negative(_require(measure, "value", "reducción de potencia (W)"), "La reducción de potencia (W)")
        power_w = max(0.0, power_w - reduction)
        after = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        energy_savings["reduce_power"] = before - after
        status["reduce_power"] = "applied"
        note["reduce_power"] = "Reducción de potencia operativa."

    # 4. Reducción de horas de funcionamiento (h/día).
    if "reduce_hours" in by_type:
        measure = by_type["reduce_hours"]
        before = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        reduction = _non_negative(_require(measure, "value", "reducción de horas (h/día)"), "La reducción de horas (h/día)")
        daily_hours = max(0.0, daily_hours - reduction)
        after = _gross_energy(power_w, daily_hours, eff_mult, period_days)
        energy_savings["reduce_hours"] = before - after
        status["reduce_hours"] = "applied"
        note["reduce_hours"] = "Reducción de horas de funcionamiento."

    # 6. Energía renovable (FV) — descuenta del consumo remanente (autoconsumo), sin
    #    excedentes salvo que se informe un precio de exportación. (El orden 5,
    #    optimize_load, no afecta la energía; se trata en la corriente de costo.)
    remaining = _gross_energy(power_w, daily_hours, eff_mult, period_days)
    if "add_renewable" in by_type:
        measure = by_type["add_renewable"]
        kwp = _opt(measure, "kwp")
        peak_sun_hours = _opt(measure, "peak_sun_hours")
        performance_ratio = _opt(measure, "performance_ratio")
        if kwp is None or peak_sun_hours is None or performance_ratio is None:
            energy_savings["add_renewable"] = 0.0
            status["add_renewable"] = "not_computable"
            note["add_renewable"] = (
                "Energía renovable no calculable: faltan 'kwp', 'peak_sun_hours' o "
                "'performance_ratio'."
            )
            projected_energy = remaining
        else:
            kwp = _non_negative(kwp, "La potencia FV instalada (kWp)")
            peak_sun_hours = _non_negative(peak_sun_hours, "Las horas solares pico")
            if peak_sun_hours > MAX_HOURS_PER_DAY:
                raise ValueError("Las horas solares pico no pueden superar 24 h/día")
            performance_ratio = _efficiency(performance_ratio, "El performance ratio")
            generation = kwp * peak_sun_hours * performance_ratio * period_days
            self_consumption = min(generation, remaining)
            export_surplus = generation - self_consumption
            energy_savings["add_renewable"] = self_consumption
            status["add_renewable"] = "applied"
            note["add_renewable"] = (
                "FV: E = kWp × horas solares pico × performance ratio × días; autoconsumo "
                "limitado al consumo remanente; sin crédito por excedentes salvo precio de exportación."
            )
            projected_energy = remaining - self_consumption
    else:
        projected_energy = remaining

    return projected_energy, energy_savings, status, note, export_surplus


def _require(measure: dict, key: str, name: str) -> float:
    """Lee un campo obligatorio de una medida; ValueError si falta."""
    value = measure.get(key)
    if value is None:
        raise ValueError(f"La medida '{measure.get('type')}' requiere '{key}' ({name})")
    return value


def _cost_only_savings(
    by_type: dict,
    projected_energy: float,
    base_daily_hours: float,
    period_days: float,
    effective_tariff: float,
) -> tuple[dict, dict, dict, float]:
    """
    Calcula las medidas que solo afectan el costo.

    Returns:
        (cost_savings_por_tipo, status_por_tipo, note_por_tipo, avoided_loss_kwh).
    """
    cost: dict[str, float] = {}
    status: dict[str, str] = {}
    note: dict[str, str] = {}
    avoided_loss_kwh = 0.0

    # optimize_load: reducción de pico sobre cargo por demanda (prorrateado por día).
    if "optimize_load" in by_type:
        measure = by_type["optimize_load"]
        peak_reduction_kw = _opt(measure, "peak_reduction_kw")
        demand_charge = _opt(measure, "demand_charge_usd_per_kw_day")
        if peak_reduction_kw is None or demand_charge is None:
            cost["optimize_load"] = 0.0
            status["optimize_load"] = "not_computable"
            note["optimize_load"] = (
                "Optimización de carga no calculable: faltan 'peak_reduction_kw' o "
                "'demand_charge_usd_per_kw_day' (cargo por demanda)."
            )
        else:
            peak_reduction_kw = _non_negative(peak_reduction_kw, "La reducción de pico (kW)")
            demand_charge = _non_negative(demand_charge, "El cargo por demanda (USD/kW/día)")
            cost["optimize_load"] = peak_reduction_kw * demand_charge * period_days
            status["optimize_load"] = "applied"
            note["optimize_load"] = "Reducción de pico sobre el cargo por demanda (prorrateado por día)."

    # power_factor_correction: NO reduce la energía activa (Req 11.3, Property 13).
    if "power_factor_correction" in by_type:
        measure = by_type["power_factor_correction"]
        reactive_penalty = _opt(measure, "reactive_penalty_usd_per_day")
        current_pf = _opt(measure, "current_power_factor")
        target_pf = _opt(measure, "target_power_factor")
        current_a = _opt(measure, "current_a")
        resistance_ohm = _opt(measure, "resistance_ohm")
        reactive_savings = 0.0
        loss_savings = 0.0
        computed = False
        if reactive_penalty is not None:
            reactive_penalty = _non_negative(reactive_penalty, "La penalización reactiva (USD/día)")
            reactive_savings = reactive_penalty * period_days
            computed = True
        if (
            current_pf is not None
            and target_pf is not None
            and current_a is not None
            and resistance_ohm is not None
        ):
            current_pf = _efficiency(current_pf, "El factor de potencia actual")
            target_pf = _efficiency(target_pf, "El factor de potencia objetivo")
            if target_pf < current_pf:
                raise ValueError(
                    "power_factor_correction: el factor de potencia objetivo no puede ser "
                    "menor que el actual"
                )
            current_a = _non_negative(current_a, "La corriente (A)")
            resistance_ohm = _non_negative(resistance_ohm, "La resistencia (Ω)")
            # I ∝ P/(V·FP): corregir FP reduce la corriente en factor FP_actual/FP_objetivo;
            # las pérdidas I²R escalan con 1/FP² (pérdidas ∝ 1/FP²).
            ratio = current_pf / target_pf
            base_losses_w = calc_joule_losses(current_a, resistance_ohm)["result"]
            new_losses_w = calc_joule_losses(current_a * ratio, resistance_ohm)["result"]
            operating_hours = base_daily_hours * period_days
            avoided_loss_kwh = max(0.0, (base_losses_w - new_losses_w) * operating_hours / 1000.0)
            loss_savings = avoided_loss_kwh * effective_tariff
            computed = True
        if computed:
            cost["power_factor_correction"] = reactive_savings + loss_savings
            status["power_factor_correction"] = "applied"
            note["power_factor_correction"] = (
                "La corrección del factor de potencia NO reduce la energía activa; solo baja "
                "el cargo reactivo informado y las pérdidas I²R (I ∝ P/(V·FP), pérdidas ∝ 1/FP²)."
            )
        else:
            cost["power_factor_correction"] = 0.0
            status["power_factor_correction"] = "not_computable"
            note["power_factor_correction"] = (
                "Corrección de factor de potencia no calculable: sin penalización reactiva "
                "informada ni corriente/resistencia para estimar pérdidas I²R."
            )

    # change_schedule: solo con tarifa por franjas; la energía no cambia, cambia el costo.
    if "change_schedule" in by_type:
        measure = by_type["change_schedule"]
        shifted_fraction = _opt(measure, "value")
        peak_price = _opt(measure, "peak_price_usd_kwh")
        offpeak_price = _opt(measure, "offpeak_price_usd_kwh")
        if shifted_fraction is None or peak_price is None or offpeak_price is None:
            cost["change_schedule"] = 0.0
            status["change_schedule"] = "not_computable"
            note["change_schedule"] = (
                "Cambio de horario no calculable: requiere tarifa por franjas "
                "('peak_price_usd_kwh', 'offpeak_price_usd_kwh') y la fracción desplazada 'value'."
            )
        else:
            shifted_fraction = _efficiency_fraction(shifted_fraction, "La fracción de energía desplazada")
            peak_price = _non_negative(peak_price, "El precio en punta (USD/kWh)")
            offpeak_price = _non_negative(offpeak_price, "El precio en valle (USD/kWh)")
            if offpeak_price > peak_price:
                raise ValueError("change_schedule: el precio en valle no puede superar el de punta")
            cost["change_schedule"] = shifted_fraction * projected_energy * (peak_price - offpeak_price)
            status["change_schedule"] = "applied"
            note["change_schedule"] = (
                "Cambio de franja horaria: la energía no cambia; el ahorro proviene de mover "
                "una fracción del consumo de punta a valle."
            )

    return cost, status, note, avoided_loss_kwh


def _efficiency_fraction(value: float, name: str) -> float:
    """Valida una fracción en [0, 1]."""
    number = _non_negative(value, name)
    if number > 1.0:
        raise ValueError(f"{name} debe estar en [0, 1]")
    return number


def _effective_tariff(by_type: dict, base_tariff: float) -> float:
    """Devuelve la tarifa efectiva por kWh: la nueva de change_tariff si existe, si no la base."""
    if "change_tariff" not in by_type:
        return base_tariff
    measure = by_type["change_tariff"]
    new_tariff = measure.get("tariff_usd_kwh")
    if new_tariff is None:
        new_tariff = measure.get("value")
    return _positive(_require({"type": "change_tariff", "value": new_tariff}, "value", "nueva tarifa (USD/kWh)"), "La nueva tarifa (USD/kWh)")


def _project(
    base_power_w: float,
    base_daily_hours: float,
    by_type: dict,
    period_days: float,
    base_tariff: float,
    emission_factor: float,
) -> dict:
    """
    Proyecta un escenario (base + medidas) y devuelve el desglose completo.

    No valida rangos de la entrada (eso lo hacen las funciones públicas antes de
    llamar aquí); sí aplica el orden canónico y evita el doble conteo.
    """
    base_energy = _gross_energy(base_power_w, base_daily_hours, 1.0, period_days)
    base_cost = calc_cost(base_energy, base_tariff)["result"]
    base_co2 = calc_carbon(base_energy, emission_factor)["result"]

    effective_tariff = _effective_tariff(by_type, base_tariff)

    projected_energy, energy_savings, energy_status, energy_note, export_surplus = _apply_energy_measures(
        base_power_w, base_daily_hours, by_type, period_days
    )
    cost_savings, cost_status, cost_note, avoided_loss_kwh = _cost_only_savings(
        by_type, projected_energy, base_daily_hours, period_days, effective_tariff
    )

    # Crédito por excedentes FV exportados (0 salvo que se informe un precio de exportación).
    export_credit = 0.0
    if "add_renewable" in by_type and export_surplus > 0.0:
        export_price = _opt(by_type["add_renewable"], "export_price_usd_kwh")
        if export_price is not None:
            export_price = _non_negative(export_price, "El precio de exportación (USD/kWh)")
            export_credit = export_surplus * export_price

    other_savings = sum(cost_savings.values()) + export_credit
    projected_cost = projected_energy * effective_tariff - other_savings
    projected_co2 = calc_carbon(projected_energy, emission_factor)["result"]

    # Contribuciones incrementales por medida (suman el total; Req 11.2).
    contributions = []
    for mtype in CANONICAL_ORDER:
        if mtype not in by_type:
            continue
        energy_delta = energy_savings.get(mtype, 0.0)
        if mtype in ENERGY_MEASURES:
            cost_delta = energy_delta * base_tariff
            co2_delta = energy_delta * emission_factor
            if mtype == "add_renewable":
                cost_delta += export_credit
            mstatus = energy_status.get(mtype, "applied")
            mnote = energy_note.get(mtype, "")
        elif mtype == "change_tariff":
            cost_delta = projected_energy * (base_tariff - effective_tariff)
            co2_delta = 0.0
            mstatus = "applied"
            mnote = "Cambio de tarifa: solo cambia el precio por kWh de la energía proyectada."
        else:
            cost_delta = cost_savings.get(mtype, 0.0)
            co2_delta = 0.0
            mstatus = cost_status.get(mtype, "applied")
            mnote = cost_note.get(mtype, "")
        investment = _opt(by_type[mtype], "investment_usd")
        contributions.append(
            {
                "type": mtype,
                "energy_savings_kwh": energy_delta,
                "cost_savings_usd": cost_delta,
                "co2_savings_kg": co2_delta,
                "investment_usd": _non_negative(investment, "La inversión (USD)") if investment is not None else 0.0,
                "status": mstatus,
                "note": mnote,
            }
        )

    return {
        "base_energy_kwh": base_energy,
        "base_cost_usd": base_cost,
        "base_co2_kg": base_co2,
        "projected_energy_kwh": projected_energy,
        "projected_cost_usd": projected_cost,
        "projected_co2_kg": projected_co2,
        "effective_tariff_usd_kwh": effective_tariff,
        "avoided_loss_energy_kwh": avoided_loss_kwh,
        "export_surplus_kwh": export_surplus,
        "contributions": contributions,
    }


# ============================================================
# Ensamblado del resultado y sensibilidad
# ============================================================

def _simple_payback_years(investment_usd: float, savings_usd: float, period_days: float) -> float | None:
    """
    Retorno simple = inversión / ahorro anualizado. None si el ahorro anualizado <= 0.

    El ahorro del período se anualiza con 365/period_days.
    """
    annualized = savings_usd * (DAYS_PER_YEAR / period_days)
    if annualized <= 0:
        return None
    return investment_usd / annualized


def _assemble(
    projection: dict,
    investment_usd: float,
    period_days: float,
    sensitivity: dict,
    assumptions: list,
    parameters: dict,
    contributions: list,
) -> dict:
    """Construye el diccionario de resultado (compatible con ScenarioResult)."""
    base_energy = projection["base_energy_kwh"]
    projected_energy = projection["projected_energy_kwh"]
    base_cost = projection["base_cost_usd"]
    projected_cost = projection["projected_cost_usd"]
    base_co2 = projection["base_co2_kg"]
    projected_co2 = projection["projected_co2_kg"]

    savings_kwh = base_energy - projected_energy
    savings_usd = base_cost - projected_cost
    savings_co2 = base_co2 - projected_co2
    savings_pct = (savings_kwh / base_energy * 100.0) if base_energy > 0 else 0.0

    return {
        "base_energy_kwh": base_energy,
        "simulated_energy_kwh": projected_energy,
        "savings_kwh": savings_kwh,
        "savings_pct": savings_pct,
        "base_cost_usd": base_cost,
        "simulated_cost_usd": projected_cost,
        "savings_usd": savings_usd,
        "base_co2_kg": base_co2,
        "simulated_co2_kg": projected_co2,
        "savings_co2_kg": savings_co2,
        "avoided_loss_energy_kwh": projection["avoided_loss_energy_kwh"],
        "investment_usd": investment_usd,
        "simple_payback_years": _simple_payback_years(investment_usd, savings_usd, period_days),
        "sensitivity": sensitivity,
        "measure_contributions": contributions,
        "assumptions": assumptions,
        "parameters": parameters,
        "data_source": DATA_SOURCE,
    }


def _savings_usd_measures(
    base_power_w: float,
    base_daily_hours: float,
    by_type: dict,
    period_days: float,
    base_tariff: float,
    emission_factor: float,
) -> float:
    """Ahorro económico (USD) de un escenario de medidas, para la sensibilidad."""
    projection = _project(base_power_w, base_daily_hours, by_type, period_days, base_tariff, emission_factor)
    return projection["base_cost_usd"] - projection["projected_cost_usd"]


def _scale_efficiency(by_type: dict, factor: float) -> dict:
    """
    Copia las medidas escalando la nueva eficiencia de improve_efficiency y
    replace_equipment por `factor`, acotada a [eficiencia_actual, 1].
    """
    scaled = {mtype: dict(measure) for mtype, measure in by_type.items()}
    for mtype in ("improve_efficiency", "replace_equipment"):
        measure = scaled.get(mtype)
        if not measure:
            continue
        new_eff = measure.get("new_efficiency")
        current_eff = measure.get("current_efficiency")
        if new_eff is None or current_eff is None:
            continue
        candidate = new_eff * factor
        candidate = min(1.0, max(current_eff, candidate))
        measure["new_efficiency"] = candidate
    return scaled


def _sensitivity_measures(
    base_power_w: float,
    base_daily_hours: float,
    by_type: dict,
    period_days: float,
    base_tariff: float,
    emission_factor: float,
    variation: float = DEFAULT_SENSITIVITY_VARIATION,
) -> dict:
    """
    Sensibilidad del ahorro económico a ±`variation` en tarifa, horas y eficiencia.

    Cada entrada trae el ahorro (USD) con el parámetro bajado ('low') y subido ('high').
    """
    low = 1.0 - variation
    high = 1.0 + variation

    tariff_low = _savings_usd_measures(base_power_w, base_daily_hours, by_type, period_days, base_tariff * low, emission_factor)
    tariff_high = _savings_usd_measures(base_power_w, base_daily_hours, by_type, period_days, base_tariff * high, emission_factor)

    hours_low = _savings_usd_measures(base_power_w, max(1e-9, base_daily_hours * low), by_type, period_days, base_tariff, emission_factor)
    hours_high = _savings_usd_measures(base_power_w, min(MAX_HOURS_PER_DAY, base_daily_hours * high), by_type, period_days, base_tariff, emission_factor)

    eff_low = _savings_usd_measures(base_power_w, base_daily_hours, _scale_efficiency(by_type, low), period_days, base_tariff, emission_factor)
    eff_high = _savings_usd_measures(base_power_w, base_daily_hours, _scale_efficiency(by_type, high), period_days, base_tariff, emission_factor)

    return {
        "variation_pct": variation * 100.0,
        "unit": "USD",
        "tariff_usd_kwh": {"low": tariff_low, "high": tariff_high},
        "daily_hours": {"low": hours_low, "high": hours_high},
        "efficiency": {"low": eff_low, "high": eff_high},
    }


def _base_assumptions() -> list:
    """Supuestos comunes a todo resultado del simulador."""
    return [
        "Energía (kWh) = potencia (W) × horas/día × días / 1000; costo = energía × tarifa; "
        "emisiones = energía × factor de emisión.",
        "Las magnitudes proyectadas son lineales en el período; los cargos por demanda y las "
        "penalizaciones reactivas se expresan como tasas por día.",
        "Resultados PROYECTADOS (data_source='simulated'); no se mezclan con datos observados.",
    ]


# ============================================================
# API pública
# ============================================================

def apply_measures(
    base: dict,
    measures: list,
    period_days: float,
    tariff_usd_kwh: float,
    emission_factor: float,
) -> dict:
    """
    Aplica un conjunto de medidas de mejora al escenario base (Req 11.1, 11.2).

    Las medidas se aplican en el orden canónico del módulo sobre el consumo
    remanente, sin doble conteo. Devuelve un resultado con energía/costo/CO₂ base y
    proyectado, diferencia, % de ahorro, inversión, retorno simple, sensibilidad,
    contribución incremental por medida, supuestos, parámetros y data_source.

    Args:
        base: {'power_w': float > 0, 'daily_hours': float en (0, 24]}.
        measures: lista de medidas; cada una {'type': str, ...}. Tipos en MEASURE_TYPES.
        period_days: período en días (> 0).
        tariff_usd_kwh: tarifa base (USD/kWh, > 0).
        emission_factor: factor de emisión (kg CO₂/kWh, >= 0).

    Raises:
        ValueError: entrada inválida (no finita, fuera de rango) o medidas incompatibles.
    """
    base_power_w, base_daily_hours = _state(base, "Escenario base")
    period = _positive(period_days, "El período (días)")
    base_tariff = _positive(tariff_usd_kwh, "La tarifa (USD/kWh)")
    ef = _non_negative(emission_factor, "El factor de emisión (kg CO₂/kWh)")
    by_type = _measures_by_type(measures)

    projection = _project(base_power_w, base_daily_hours, by_type, period, base_tariff, ef)
    investment = _investment_total(by_type)
    sensitivity = _sensitivity_measures(base_power_w, base_daily_hours, by_type, period, base_tariff, ef)

    assumptions = _base_assumptions()
    for contribution in projection["contributions"]:
        if contribution["note"]:
            assumptions.append(f"[{contribution['type']}] {contribution['note']}")
        if contribution["status"] == "not_computable":
            assumptions.append(
                f"[{contribution['type']}] No calculable con los datos provistos: contribución 0."
            )

    parameters = {
        "base_power_w": base_power_w,
        "base_daily_hours": base_daily_hours,
        "period_days": period,
        "tariff_usd_kwh": base_tariff,
        "effective_tariff_usd_kwh": projection["effective_tariff_usd_kwh"],
        "emission_factor": ef,
        "measures": [c["type"] for c in projection["contributions"]],
    }

    return _assemble(
        projection,
        investment_usd=investment,
        period_days=period,
        sensitivity=sensitivity,
        assumptions=assumptions,
        parameters=parameters,
        contributions=projection["contributions"],
    )


def compare_states(
    base: dict,
    alternative: dict,
    period_days: float,
    tariff_usd_kwh: float,
    emission_factor: float,
) -> dict:
    """
    Compara el escenario base contra un escenario alternativo explícito (Req 11.1).

    Ambos escenarios comparten tarifa, factor de emisión y período; solo difieren en
    potencia y/o horas. Cuando el alternativo es idéntico al base, el ahorro es 0
    (Req 11.7). Devuelve el mismo resultado que apply_measures (sin medidas ni inversión).

    Args:
        base, alternative: {'power_w': float > 0, 'daily_hours': float en (0, 24]}.
        period_days: período en días (> 0).
        tariff_usd_kwh: tarifa (USD/kWh, > 0).
        emission_factor: factor de emisión (kg CO₂/kWh, >= 0).
    """
    base_power_w, base_daily_hours = _state(base, "Escenario base")
    alt_power_w, alt_daily_hours = _state(alternative, "Escenario alternativo")
    period = _positive(period_days, "El período (días)")
    base_tariff = _positive(tariff_usd_kwh, "La tarifa (USD/kWh)")
    ef = _non_negative(emission_factor, "El factor de emisión (kg CO₂/kWh)")

    base_energy = _gross_energy(base_power_w, base_daily_hours, 1.0, period)
    alt_energy = _gross_energy(alt_power_w, alt_daily_hours, 1.0, period)
    base_cost = calc_cost(base_energy, base_tariff)["result"]
    alt_cost = calc_cost(alt_energy, base_tariff)["result"]
    base_co2 = calc_carbon(base_energy, ef)["result"]
    alt_co2 = calc_carbon(alt_energy, ef)["result"]

    projection = {
        "base_energy_kwh": base_energy,
        "base_cost_usd": base_cost,
        "base_co2_kg": base_co2,
        "projected_energy_kwh": alt_energy,
        "projected_cost_usd": alt_cost,
        "projected_co2_kg": alt_co2,
        "effective_tariff_usd_kwh": base_tariff,
        "avoided_loss_energy_kwh": 0.0,
        "export_surplus_kwh": 0.0,
        "contributions": [],
    }

    # Sensibilidad: tarifa y horas escalan ambos escenarios; sin medidas de eficiencia.
    def savings_for(bp, bh, ap, ah, tariff):
        return (calc_cost(_gross_energy(bp, bh, 1.0, period), tariff)["result"]
                - calc_cost(_gross_energy(ap, ah, 1.0, period), tariff)["result"])

    low = 1.0 - DEFAULT_SENSITIVITY_VARIATION
    high = 1.0 + DEFAULT_SENSITIVITY_VARIATION
    sensitivity = {
        "variation_pct": DEFAULT_SENSITIVITY_VARIATION * 100.0,
        "unit": "USD",
        "tariff_usd_kwh": {
            "low": savings_for(base_power_w, base_daily_hours, alt_power_w, alt_daily_hours, base_tariff * low),
            "high": savings_for(base_power_w, base_daily_hours, alt_power_w, alt_daily_hours, base_tariff * high),
        },
        "daily_hours": {
            "low": savings_for(base_power_w, min(MAX_HOURS_PER_DAY, base_daily_hours * low), alt_power_w, min(MAX_HOURS_PER_DAY, alt_daily_hours * low), base_tariff),
            "high": savings_for(base_power_w, min(MAX_HOURS_PER_DAY, base_daily_hours * high), alt_power_w, min(MAX_HOURS_PER_DAY, alt_daily_hours * high), base_tariff),
        },
        "efficiency": {"low": base_cost - alt_cost, "high": base_cost - alt_cost},
    }

    assumptions = _base_assumptions()
    assumptions.append("Comparación directa base vs alternativo: ambos escenarios usan la misma tarifa y período.")

    parameters = {
        "base_power_w": base_power_w,
        "base_daily_hours": base_daily_hours,
        "alternative_power_w": alt_power_w,
        "alternative_daily_hours": alt_daily_hours,
        "period_days": period,
        "tariff_usd_kwh": base_tariff,
        "emission_factor": ef,
        "measures": [],
    }

    return _assemble(
        projection,
        investment_usd=0.0,
        period_days=period,
        sensitivity=sensitivity,
        assumptions=assumptions,
        parameters=parameters,
        contributions=[],
    )


def compare_scenarios(
    base_power_w: float,
    modified_power_w: float,
    daily_hours: float,
    tariff_usd_kwh: float,
    emission_factor: float,
    period_days: float,
) -> dict:
    """
    Compara un escenario base contra uno modificado que solo cambia la potencia.

    Firma compatible con SimulationRequest/SimulationResults de
    backend/app/models/schemas.py: devuelve exactamente esos campos (energía, costo y
    CO₂ base y simulado, sus ahorros y data_source="simulated").

    Args:
        base_power_w: potencia base (W, > 0).
        modified_power_w: potencia modificada (W, > 0).
        daily_hours: horas/día (en (0, 24]).
        tariff_usd_kwh: tarifa (USD/kWh, > 0).
        emission_factor: factor de emisión (kg CO₂/kWh, >= 0).
        period_days: período en días (> 0).

    Returns:
        dict con base_energy_kwh, simulated_energy_kwh, base_cost_usd,
        simulated_cost_usd, base_co2_kg, simulated_co2_kg, savings_kwh, savings_usd,
        savings_co2_kg y data_source.
    """
    base_power = _positive(base_power_w, "La potencia base (W)")
    modified_power = _positive(modified_power_w, "La potencia modificada (W)")
    hours = _hours(daily_hours, "Las horas/día")
    tariff = _positive(tariff_usd_kwh, "La tarifa (USD/kWh)")
    ef = _non_negative(emission_factor, "El factor de emisión (kg CO₂/kWh)")
    period = _positive(period_days, "El período (días)")

    total_hours = hours * period
    base_energy = calc_energy(base_power, total_hours)["result"]
    simulated_energy = calc_energy(modified_power, total_hours)["result"]
    base_cost = calc_cost(base_energy, tariff)["result"]
    simulated_cost = calc_cost(simulated_energy, tariff)["result"]
    base_co2 = calc_carbon(base_energy, ef)["result"]
    simulated_co2 = calc_carbon(simulated_energy, ef)["result"]

    return {
        "base_energy_kwh": base_energy,
        "simulated_energy_kwh": simulated_energy,
        "base_cost_usd": base_cost,
        "simulated_cost_usd": simulated_cost,
        "base_co2_kg": base_co2,
        "simulated_co2_kg": simulated_co2,
        "savings_kwh": base_energy - simulated_energy,
        "savings_usd": base_cost - simulated_cost,
        "savings_co2_kg": base_co2 - simulated_co2,
        "data_source": DATA_SOURCE,
    }
