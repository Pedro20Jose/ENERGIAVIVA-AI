"""
Módulo físico del EHDE (Physics_Module, Req 6).

Relaciona cada lectura de un equipo con su potencia nominal, las horas que cubre
la lectura, el régimen declarado y el nivel de carga declarado (Req 6.1), y
calcula las magnitudes físicas para las que hay datos:

    relación de carga      = P_medida / P_nominal                      (adimensional)
    energía                E_kWh = P_W × t_h / 1000                    (kWh, calc_energy)
    factor de potencia     FP = P_activa / S, FP ∈ [0, 1]              (calc_power_factor, Req 6.2)
    pérdidas Joule         P_J = I² × R, por conductor                 (W, calc_joule_losses, Req 6.3)
    eficiencia             η = P_útil / P_entrada, η ∈ [0, 1]          (adimensional, Req 6.4)
    factor de carga        FC = E_kWh / (P_max_kW × t_h), FC ∈ [0, 1]  (calc_load_factor)
    potencia esperada      P_esperada = P_nominal × nivel_de_carga     (W, modelo lineal)

Unidades: potencias en W (aparente en VA), energía en kWh, tiempo en h, corriente
en A y resistencia en Ω. Las fórmulas del Calculation_Engine
(app/services/energy_math.py) y la validación de unidades (app/services/units.py)
se reutilizan sin modificarlas.

Reglas de datos (Req 6.5):
- Una magnitud se calcula solo si están todas sus variables (REQUIRED_VARIABLES).
  Si falta alguna, queda en 'not_computable' con la lista de variables faltantes:
  nunca se sustituye por cero ni por un valor inventado.
- Un valor presente pero no numérico, no finito o fuera de su dominio (p. ej. una
  corriente negativa) y una combinación físicamente imposible (P_activa > S,
  P_útil > P_entrada, P_medida > P_max) no lanzan excepción: la magnitud queda
  sin calcular y se añade un indicador de calidad de datos. El ValueError del
  Calculation_Engine se captura y se convierte en ese indicador.
- Una configuración de límites inválida sí lanza ValueError (resolve_limits): es
  un error de programación, no un problema de los datos (mismo criterio que
  app/services/statistics.py).

Superar la nominal (Req 6.6):
- P_nominal < P_medida ≤ P_nominal × (1 + over_nominal_limit): advertencia
  informativa y fundamentada; NO es una falla.
- P_medida > P_nominal × (1 + over_nominal_limit): desviación física que requiere
  revisión técnica; tampoco es una falla confirmada.
Este módulo nunca declara una falla: 'is_fault' es siempre False, porque una
lectura aislada no es evidencia independiente (Req 8.7).

Pérdidas Joule: P_J = I² × R con la corriente y la resistencia tal como se
informan, es decir, la pérdida de UN conductor con resistencia R. La pérdida total
depende de cuántos conductores llevan corriente: en monofásico, fase y neutro
(2 × I² × R si R es la de un conductor); en trifásico equilibrado, las tres fases
(3 × I² × R, con el neutro casi sin corriente). El modelo no multiplica por el
número de conductores: si se informa la resistencia del lazo completo, el
resultado ya es la pérdida total.

Los límites de DEFAULT_LIMITS son HIPÓTESIS de trabajo configurables, no
parámetros validados para ningún equipo concreto.
"""

from collections.abc import Callable, Mapping
from types import MappingProxyType
from typing import Any

from app.services.energy_math import (
    calc_energy,
    calc_joule_losses,
    calc_load_factor,
    calc_power_factor,
)
from app.services.units import ensure_finite, normalize_power_to_w, to_kw

# ============================================================
# Límites configurables (hipótesis, no parámetros validados)
# ============================================================

# Todos los límites son fracciones adimensionales dentro de [LIMIT_MIN, LIMIT_MAX].
LIMIT_MIN = 0.0
LIMIT_MAX = 1.0

DEFAULT_LIMITS: Mapping[str, float] = MappingProxyType({
    # Tolerancia de sobrecarga: exceso sobre la nominal que se registra solo como
    # advertencia (0.10 = hasta un 10 % por encima de la nominal).
    "over_nominal_limit": 0.10,
    # Umbral de baja carga: por debajo de esta fracción de la nominal (y por encima
    # del umbral de reposo) se anota una observación de baja carga.
    "low_load_threshold": 0.40,
    # Umbral de reposo: en o por debajo de esta fracción de la nominal se considera
    # el equipo apagado o en reposo durante la lectura.
    "standby_threshold": 0.05,
    # Umbral de factor de potencia bajo: por debajo se anota una advertencia.
    "low_power_factor_threshold": 0.90,
    # Tolerancia entre la carga medida y la declarada, en fracción de la nominal
    # (0.15 = 15 puntos porcentuales).
    "load_level_tolerance": 0.15,
})

LIMIT_DESCRIPTIONS: Mapping[str, str] = MappingProxyType({
    "over_nominal_limit": (
        "Tolerancia de sobrecarga (fracción sobre la nominal). Hasta ese exceso, superar "
        "la nominal es una advertencia informativa; por encima, una desviación física "
        "que requiere revisión técnica. Hipótesis, no parámetro validado."
    ),
    "low_load_threshold": (
        "Umbral de baja carga (fracción de la nominal). En motores y equipos rotativos la "
        "eficiencia y el factor de potencia suelen empeorar a cargas bajas. Hipótesis, "
        "no parámetro validado."
    ),
    "standby_threshold": (
        "Umbral de reposo (fracción de la nominal). En o por debajo se considera el equipo "
        "apagado o en reposo. Hipótesis, no parámetro validado."
    ),
    "low_power_factor_threshold": (
        "Umbral de factor de potencia bajo. Muchas tarifas penalizan factores de potencia "
        "bajos, con umbrales que varían según el país y la tarifa. Hipótesis, no parámetro "
        "validado."
    ),
    "load_level_tolerance": (
        "Diferencia admitida entre la carga medida y la declarada, en fracción de la "
        "nominal. Hipótesis, no parámetro validado."
    ),
})

# Supuestos de modelado que el orquestador puede listar como limitaciones (Req 10.1).
HYPOTHESES: tuple[str, ...] = (
    "Los límites físicos (DEFAULT_LIMITS) son hipótesis configurables, no parámetros validados.",
    "La potencia medida se toma como la potencia eléctrica activa de entrada del equipo (P_entrada).",
    "La potencia esperada escala linealmente con el nivel de carga declarado "
    "(P_esperada = P_nominal × nivel de carga); en motores, las pérdidas en vacío hacen "
    "que la relación real no sea lineal a cargas bajas.",
    "Las pérdidas Joule son I² × R de un conductor con los datos tal como se informan; "
    "la pérdida total depende del número de conductores con corriente.",
    "El factor de carga de una lectura usa la potencia máxima registrada durante su propio intervalo.",
)

# ============================================================
# Magnitudes y variables
# ============================================================

# Variables requeridas por cada magnitud. 'nominal_power_w' sale del equipo; el
# resto, de la lectura. Una magnitud se calcula si y solo si todas están presentes
# y son válidas.
REQUIRED_VARIABLES: Mapping[str, tuple[str, ...]] = MappingProxyType({
    "load_ratio": ("measured_power_w", "nominal_power_w"),
    "energy_kwh": ("measured_power_w", "duration_h"),
    "power_factor": ("active_power_w", "apparent_power_va"),
    "joule_losses_w": ("current_a", "resistance_ohm"),
    "efficiency": ("useful_output_w", "measured_power_w"),
    "load_factor": ("measured_power_w", "duration_h", "peak_power_w"),
    "expected_power_w": ("nominal_power_w", "load_level"),
})

MAGNITUDE_UNITS: Mapping[str, str] = MappingProxyType({
    "load_ratio": "adimensional",
    "energy_kwh": "kWh",
    "power_factor": "adimensional [0-1]",
    "joule_losses_w": "W",
    "efficiency": "adimensional [0-1]",
    "load_factor": "adimensional [0-1]",
    "expected_power_w": "W",
})

# Estado de la comparación con la nominal y severidades, de menor a mayor. No existe
# ninguna severidad de "falla": el módulo nunca la declara.
LOAD_STATUSES: tuple[str, ...] = (
    "off_or_standby",
    "low_load",
    "normal",
    "over_nominal_within_limit",
    "over_nominal_beyond_limit",
    "not_computable",
)
SEVERITIES: tuple[str, ...] = ("none", "info", "warning", "review_required")

# Motivos por los que una magnitud queda sin calcular
REASON_CODES = {
    "MISSING_VARIABLES": "MISSING_VARIABLES",
    "INVALID_VALUES": "INVALID_VALUES",
    "PHYSICALLY_INCONSISTENT": "PHYSICALLY_INCONSISTENT",
    "UNDEFINED": "UNDEFINED",
    "NUMERIC_ERROR": "NUMERIC_ERROR",
}

# Códigos de los indicadores de calidad de datos
DATA_QUALITY_CODES = {
    "INVALID_VALUE": "INVALID_VALUE",
    "ACTIVE_EXCEEDS_APPARENT": "ACTIVE_EXCEEDS_APPARENT",
    "EFFICIENCY_ABOVE_ONE": "EFFICIENCY_ABOVE_ONE",
    "PEAK_BELOW_AVERAGE": "PEAK_BELOW_AVERAGE",
    "NUMERIC_ERROR": "NUMERIC_ERROR",
}

# Dominio de cada variable: nombre → (etiqueta, unidad, regla)
#   power: potencia finita >= 0 (validada con normalize_power_to_w)
#   positive_power: potencia finita > 0
#   positive: número finito > 0
#   non_negative: número finito >= 0
_VARIABLE_SPECS: Mapping[str, tuple[str, str, str]] = MappingProxyType({
    "measured_power_w": ("La potencia medida", "W", "power"),
    "nominal_power_w": ("La potencia nominal", "W", "positive_power"),
    "active_power_w": ("La potencia activa", "W", "power"),
    "useful_output_w": ("La salida útil", "W", "power"),
    "peak_power_w": ("La potencia máxima", "W", "positive_power"),
    "apparent_power_va": ("La potencia aparente", "VA", "positive"),
    "duration_h": ("La duración de la lectura", "h", "positive"),
    "current_a": ("La corriente", "A", "non_negative"),
    "resistance_ohm": ("La resistencia", "Ω", "non_negative"),
    "load_level": ("El nivel de carga declarado", "fracción de la nominal", "non_negative"),
})

# Variables que se leen del equipo; el resto se lee de la lectura
_EQUIPMENT_VARIABLES = frozenset({"nominal_power_w"})

JOULE_NOTE = (
    "Pérdida de un conductor con la corriente y la resistencia informadas. La pérdida "
    "total depende del número de conductores con corriente (p. ej. 3 × I² × R en "
    "trifásico equilibrado); el modelo usa los datos tal como se informan."
)


# ============================================================
# Configuración
# ============================================================

def resolve_limits(limits: Mapping[str, Any] | None = None) -> dict[str, float]:
    """
    Combina los límites indicados con DEFAULT_LIMITS y los valida.

    Args:
        limits: Límites a sustituir (subconjunto de las claves de DEFAULT_LIMITS).
            Las claves con valor None conservan el valor por defecto. None equivale
            a no sustituir ninguno.

    Returns:
        dict nuevo con los cinco límites efectivos (float).

    Raises:
        ValueError: Si hay una clave desconocida, un valor no finito o fuera de
            [LIMIT_MIN, LIMIT_MAX], o standby_threshold > low_load_threshold
    """
    resolved = dict(DEFAULT_LIMITS)
    if limits is None:
        return resolved
    if not isinstance(limits, Mapping):
        raise ValueError("Los límites físicos deben ser un diccionario")
    for key, raw in limits.items():
        if key not in DEFAULT_LIMITS:
            raise ValueError(
                f"Límite físico desconocido: {key!r}. Use una de: {', '.join(DEFAULT_LIMITS)}"
            )
        if raw is None:
            continue
        value = ensure_finite(raw, f"El límite {key}")
        if not LIMIT_MIN <= value <= LIMIT_MAX:
            raise ValueError(f"El límite {key} debe estar entre {LIMIT_MIN:g} y {LIMIT_MAX:g}")
        resolved[key] = value
    if resolved["standby_threshold"] > resolved["low_load_threshold"]:
        raise ValueError("standby_threshold no puede superar a low_load_threshold")
    return resolved


# ============================================================
# Validación de variables
# ============================================================

def _validate_variable(name: str, raw: Any) -> float:
    """Valida una variable presente según su dominio; lanza ValueError con un mensaje claro."""
    label, _unit, rule = _VARIABLE_SPECS[name]
    if rule in ("power", "positive_power"):
        try:
            value = normalize_power_to_w(raw, "W")
        except ValueError as exc:
            raise ValueError(f"{label}: {exc}") from exc
        if rule == "positive_power" and value == 0.0:
            raise ValueError(f"{label} debe ser mayor que 0")
        return value
    value = ensure_finite(raw, label)
    if rule == "positive" and value <= 0.0:
        raise ValueError(f"{label} debe ser mayor que 0")
    if rule == "non_negative" and value < 0.0:
        raise ValueError(f"{label} no puede ser menor que 0")
    return value


def _flag(code: str, variables: list[str], message: str, magnitude: str | None = None) -> dict:
    """Indicador de calidad de datos."""
    return {"code": code, "magnitude": magnitude, "variables": variables, "message": message}


def _collect_inputs(
    reading: Mapping[str, Any], equipment: Mapping[str, Any]
) -> tuple[dict[str, float], dict[str, str], list[dict]]:
    """
    Lee y valida las variables físicas, sin lanzar excepciones por los datos.

    Returns:
        (valores válidos, {variable inválida: mensaje}, indicadores INVALID_VALUE).
        Una variable ausente (clave inexistente o None) no aparece en ninguno.
    """
    values: dict[str, float] = {}
    invalid: dict[str, str] = {}
    flags: list[dict] = []
    for name in _VARIABLE_SPECS:
        source = equipment if name in _EQUIPMENT_VARIABLES else reading
        raw = source.get(name)
        if raw is None:
            continue
        try:
            values[name] = _validate_variable(name, raw)
        except ValueError as exc:
            invalid[name] = str(exc)
            flags.append(_flag(DATA_QUALITY_CODES["INVALID_VALUE"], [name], str(exc)))
    return values, invalid, flags


# ============================================================
# Entradas de magnitud
# ============================================================

def _computed(magnitude: str, result: dict, inputs: dict[str, float], note: str | None = None) -> dict:
    """Magnitud calculada, con la fórmula y las unidades del cálculo."""
    entry = {
        "value": result["result"],
        "unit": MAGNITUDE_UNITS[magnitude],
        "formula_str": result["formula_str"],
        "units": result["units"],
        "inputs": inputs,
    }
    if note is not None:
        entry["note"] = note
    return entry


def _not_computable(
    magnitude: str,
    reason_code: str,
    reason: str,
    missing: list[str] | None = None,
    invalid: list[str] | None = None,
) -> dict:
    """Magnitud sin calcular: sin valor, con el motivo y las variables afectadas."""
    return {
        "magnitude": magnitude,
        "unit": MAGNITUDE_UNITS[magnitude],
        "reason_code": reason_code,
        "reason": reason,
        "missing_variables": list(missing or []),
        "invalid_variables": list(invalid or []),
    }


def _unmet_requirements(magnitude: str, values: dict, invalid: dict) -> dict | None:
    """Entrada 'not_computable' si falta o es inválida alguna variable requerida; si no, None."""
    required = REQUIRED_VARIABLES[magnitude]
    missing = [name for name in required if name not in values and name not in invalid]
    bad = [name for name in required if name in invalid]
    if missing:
        return _not_computable(
            magnitude,
            REASON_CODES["MISSING_VARIABLES"],
            "Faltan variables requeridas: " + ", ".join(missing) + ". No se inventa un valor.",
            missing=missing,
            invalid=bad,
        )
    if bad:
        return _not_computable(
            magnitude,
            REASON_CODES["INVALID_VALUES"],
            "Variables con valores inválidos: " + ", ".join(bad) + ".",
            invalid=bad,
        )
    return None


def _run_engine(func: Callable[..., dict], *args: float) -> tuple[dict | None, str | None, str | None]:
    """
    Ejecuta una función del Calculation_Engine sin dejar escapar sus excepciones.

    Returns:
        (resultado, None, None) si el resultado es finito; (None, tipo, mensaje) si
        falla, con tipo "value" para un ValueError del motor (datos físicamente
        imposibles) o "numeric" para desbordamientos y resultados no finitos.
    """
    try:
        result = func(*args)
    except ValueError as exc:
        return None, "value", str(exc)
    except ArithmeticError as exc:
        return None, "numeric", f"Error numérico en el cálculo: {exc}"
    try:
        result["result"] = ensure_finite(result["result"], "El resultado")
    except ValueError as exc:
        return None, "numeric", str(exc)
    return result, None, None


def _numeric_failure(magnitude: str, variables: list[str], message: str, flags: list[dict]) -> dict:
    """Registra un error numérico (desbordamiento) como indicador y deja la magnitud sin calcular."""
    flags.append(_flag(DATA_QUALITY_CODES["NUMERIC_ERROR"], variables, message, magnitude))
    return _not_computable(magnitude, REASON_CODES["NUMERIC_ERROR"], message)


def _inconsistency(
    magnitude: str, code: str, variables: list[str], message: str, flags: list[dict]
) -> dict:
    """Registra una combinación físicamente imposible como indicador de calidad de datos."""
    flags.append(_flag(code, variables, message, magnitude))
    return _not_computable(magnitude, REASON_CODES["PHYSICALLY_INCONSISTENT"], message)


# ============================================================
# Cálculo de cada magnitud: devuelve (entrada calculada | None, entrada no calculable | None)
# ============================================================

def _load_ratio(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    measured, nominal = values["measured_power_w"], values["nominal_power_w"]
    inputs = {"measured_power_w": measured, "nominal_power_w": nominal}
    ratio = measured / nominal
    try:
        ratio = ensure_finite(ratio, "La relación de carga")
    except ValueError as exc:
        return None, _numeric_failure("load_ratio", list(inputs), str(exc), flags)
    result = {
        "result": ratio,
        "formula_str": (
            f"Relación de carga = P_medida / P_nominal = {measured} W / {nominal} W = {ratio:.3f}"
        ),
        "units": {"measured_power_w": "W", "nominal_power_w": "W", "load_ratio": "adimensional"},
    }
    return _computed("load_ratio", result, inputs), None


def _energy(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    measured, duration = values["measured_power_w"], values["duration_h"]
    inputs = {"measured_power_w": measured, "duration_h": duration}
    result, _kind, message = _run_engine(calc_energy, measured, duration)
    if result is None:
        return None, _numeric_failure("energy_kwh", list(inputs), message, flags)
    return _computed("energy_kwh", result, inputs), None


def _power_factor(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    active, apparent = values["active_power_w"], values["apparent_power_va"]
    inputs = {"active_power_w": active, "apparent_power_va": apparent}
    result, kind, message = _run_engine(calc_power_factor, active, apparent)
    if result is None:
        if kind == "value":
            return None, _inconsistency(
                "power_factor",
                DATA_QUALITY_CODES["ACTIVE_EXCEEDS_APPARENT"],
                list(inputs),
                f"Datos físicamente inconsistentes: P_activa ({active} W) > S ({apparent} VA). "
                f"{message}",
                flags,
            )
        return None, _numeric_failure("power_factor", list(inputs), message, flags)
    return _computed("power_factor", result, inputs), None


def _joule_losses(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    current, resistance = values["current_a"], values["resistance_ohm"]
    inputs = {"current_a": current, "resistance_ohm": resistance}
    result, _kind, message = _run_engine(calc_joule_losses, current, resistance)
    if result is None:
        return None, _numeric_failure("joule_losses_w", list(inputs), message, flags)
    return _computed("joule_losses_w", result, inputs, note=JOULE_NOTE), None


def _efficiency(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    useful, measured = values["useful_output_w"], values["measured_power_w"]
    inputs = {"useful_output_w": useful, "measured_power_w": measured}
    if measured == 0.0:
        if useful == 0.0:
            return None, _not_computable(
                "efficiency",
                REASON_CODES["UNDEFINED"],
                "Eficiencia no definida: potencia de entrada y salida útil nulas (0 / 0).",
            )
        return None, _inconsistency(
            "efficiency",
            DATA_QUALITY_CODES["EFFICIENCY_ABOVE_ONE"],
            list(inputs),
            f"Datos físicamente inconsistentes: salida útil {useful} W con potencia de "
            "entrada nula (η > 1).",
            flags,
        )
    efficiency = useful / measured
    if efficiency > 1.0:
        return None, _inconsistency(
            "efficiency",
            DATA_QUALITY_CODES["EFFICIENCY_ABOVE_ONE"],
            list(inputs),
            f"Datos físicamente inconsistentes: P_útil ({useful} W) > P_entrada "
            f"({measured} W), η = {efficiency:.3f} > 1.",
            flags,
        )
    result = {
        "result": efficiency,
        "formula_str": (
            f"η = P_útil / P_entrada = {useful} W / {measured} W = {efficiency:.3f}"
        ),
        "units": {"useful_output_w": "W", "measured_power_w": "W", "efficiency": "adimensional [0-1]"},
    }
    return _computed("efficiency", result, inputs), None


def _load_factor(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    measured, duration, peak = values["measured_power_w"], values["duration_h"], values["peak_power_w"]
    inputs = {"measured_power_w": measured, "duration_h": duration, "peak_power_w": peak}
    energy, _kind, message = _run_engine(calc_energy, measured, duration)
    if energy is None:
        return None, _numeric_failure("load_factor", list(inputs), message, flags)
    peak_kw = to_kw(peak)
    energy_kwh = energy["result"]
    if measured <= peak:
        # Con P_medida <= P_max, E <= P_max × t en aritmética exacta. El redondeo de
        # coma flotante puede invertir la desigualdad en el último bit y el motor
        # rechazaría FC > 1; se acota E a P_max × t (misma operación que el motor)
        # para no confundir redondeo con inconsistencia física.
        energy_kwh = min(energy_kwh, peak_kw * duration)
    result, kind, message = _run_engine(calc_load_factor, energy_kwh, peak_kw, duration)
    if result is None:
        if kind == "value":
            return None, _inconsistency(
                "load_factor",
                DATA_QUALITY_CODES["PEAK_BELOW_AVERAGE"],
                list(inputs),
                f"Datos físicamente inconsistentes: potencia media {measured} W mayor que "
                f"la potencia máxima {peak} W del mismo intervalo. {message}",
                flags,
            )
        return None, _numeric_failure("load_factor", list(inputs), message, flags)
    return _computed("load_factor", result, inputs), None


def _expected_power(values: dict, flags: list[dict]) -> tuple[dict | None, dict | None]:
    nominal, level = values["nominal_power_w"], values["load_level"]
    inputs = {"nominal_power_w": nominal, "load_level": level}
    expected = nominal * level
    try:
        expected = ensure_finite(expected, "La potencia esperada")
    except ValueError as exc:
        return None, _numeric_failure("expected_power_w", list(inputs), str(exc), flags)
    result = {
        "result": expected,
        "formula_str": (
            f"P_esperada = P_nominal × nivel de carga = {nominal} W × {level} = {expected:.2f} W "
            "(modelo lineal, hipótesis)"
        ),
        "units": {"nominal_power_w": "W", "load_level": "fracción de la nominal", "expected_power_w": "W"},
    }
    return _computed("expected_power_w", result, inputs), None


_MAGNITUDE_BUILDERS: Mapping[str, Callable[[dict, list[dict]], tuple[dict | None, dict | None]]] = (
    MappingProxyType({
        "load_ratio": _load_ratio,
        "energy_kwh": _energy,
        "power_factor": _power_factor,
        "joule_losses_w": _joule_losses,
        "efficiency": _efficiency,
        "load_factor": _load_factor,
        "expected_power_w": _expected_power,
    })
)


# ============================================================
# Comparación con la nominal y observaciones
# ============================================================

def _observation(code: str, severity: str, magnitude: str, message: str, values: dict) -> dict:
    """Observación física fundamentada: cita los valores y el límite que la producen."""
    return {"code": code, "severity": severity, "magnitude": magnitude, "message": message, "values": values}


def _assess_load(values: dict, load_ratio: float | None, limits: dict) -> tuple[dict, list[dict]]:
    """
    Compara la potencia medida con la nominal (Req 6.1, 6.6).

    Las comparaciones usan productos (P_medida <= P_nominal × (1 + límite)), no la
    relación ya redondeada, para que la frontera sea exactamente la de la Property 7.
    """
    if load_ratio is None:
        assessment = {
            "status": "not_computable",
            "severity": "none",
            "is_fault": False,
            "load_ratio": None,
            "measured_power_w": values.get("measured_power_w"),
            "nominal_power_w": values.get("nominal_power_w"),
            "upper_limit_w": None,
            "message": (
                "No se puede comparar con la nominal: falta o es inválida la potencia "
                "medida o la nominal."
            ),
        }
        return assessment, []

    measured, nominal = values["measured_power_w"], values["nominal_power_w"]
    limit = limits["over_nominal_limit"]
    upper = nominal * (1.0 + limit)
    observation_values = {
        "measured_power_w": measured,
        "nominal_power_w": nominal,
        "load_ratio": load_ratio,
    }

    if measured > upper:
        status, severity, code = "over_nominal_beyond_limit", "review_required", "OVER_NOMINAL_BEYOND_LIMIT"
        message = (
            f"La potencia medida ({measured:.2f} W) supera la nominal ({nominal:.2f} W) en un "
            f"{load_ratio - 1.0:.1%}, por encima de la tolerancia configurada de {limit:.1%} "
            f"(límite {upper:.2f} W; hipótesis, no parámetro validado). Desviación física que "
            "requiere revisión técnica; no es una falla confirmada."
        )
        observation_values.update(over_nominal_limit=limit, upper_limit_w=upper)
    elif measured > nominal:
        status, severity, code = "over_nominal_within_limit", "warning", "OVER_NOMINAL_WITHIN_LIMIT"
        message = (
            f"La potencia medida ({measured:.2f} W) supera la nominal ({nominal:.2f} W) en un "
            f"{load_ratio - 1.0:.1%}, dentro de la tolerancia configurada de {limit:.1%} "
            f"(límite {upper:.2f} W; hipótesis, no parámetro validado). Advertencia "
            "informativa: no indica una falla."
        )
        observation_values.update(over_nominal_limit=limit, upper_limit_w=upper)
    elif measured <= nominal * limits["standby_threshold"]:
        threshold = limits["standby_threshold"]
        status, severity, code = "off_or_standby", "info", "OFF_OR_STANDBY"
        message = (
            f"La potencia medida ({measured:.2f} W) es el {load_ratio:.1%} de la nominal "
            f"({nominal:.2f} W), en o por debajo del umbral de reposo configurado "
            f"({threshold:.1%}, hipótesis): equipo apagado o en reposo durante la lectura."
        )
        observation_values.update(standby_threshold=threshold)
    elif measured < nominal * limits["low_load_threshold"]:
        threshold = limits["low_load_threshold"]
        status, severity, code = "low_load", "info", "LOW_LOAD"
        message = (
            f"La potencia medida ({measured:.2f} W) es el {load_ratio:.1%} de la nominal "
            f"({nominal:.2f} W), por debajo del umbral de baja carga configurado "
            f"({threshold:.1%}, hipótesis). Posible sobredimensionamiento u operación en "
            "vacío; observación informativa."
        )
        observation_values.update(low_load_threshold=threshold)
    else:
        status, severity, code = "normal", "none", None
        message = (
            f"La potencia medida ({measured:.2f} W) es el {load_ratio:.1%} de la nominal "
            f"({nominal:.2f} W), dentro del rango de operación esperado."
        )

    assessment = {
        "status": status,
        "severity": severity,
        "is_fault": False,
        "load_ratio": load_ratio,
        "measured_power_w": measured,
        "nominal_power_w": nominal,
        "upper_limit_w": upper,
        "message": message,
    }
    observations = [] if code is None else [_observation(code, severity, "load_ratio", message, observation_values)]
    return assessment, observations


def _power_factor_observation(power_factor: float | None, limits: dict) -> list[dict]:
    """Advertencia de factor de potencia bajo respecto al umbral configurado."""
    threshold = limits["low_power_factor_threshold"]
    if power_factor is None or power_factor >= threshold:
        return []
    message = (
        f"Factor de potencia {power_factor:.3f} por debajo del umbral configurado "
        f"{threshold:.2f} (hipótesis): más corriente para la misma potencia activa, más "
        "pérdidas y posible penalización tarifaria. Requiere revisión técnica."
    )
    return [_observation(
        "LOW_POWER_FACTOR", "warning", "power_factor", message,
        {"power_factor": power_factor, "low_power_factor_threshold": threshold},
    )]


def _load_level_observation(
    load_ratio: float | None, values: dict, expected_power_w: float | None, limits: dict
) -> tuple[float | None, list[dict]]:
    """Diferencia entre la carga medida y la declarada; advertencia si supera la tolerancia."""
    level = values.get("load_level")
    if load_ratio is None or level is None:
        return None, []
    deviation = load_ratio - level
    tolerance = limits["load_level_tolerance"]
    if abs(deviation) <= tolerance:
        return deviation, []
    message = (
        f"La carga medida ({load_ratio:.1%} de la nominal) difiere de la declarada "
        f"({level:.1%}) en {abs(deviation):.1%} de la nominal, más que la tolerancia "
        f"configurada ({tolerance:.1%}, hipótesis)."
    )
    if expected_power_w is not None:
        message += f" Potencia esperada con el modelo lineal: {expected_power_w:.2f} W."
    return deviation, [_observation(
        "LOAD_LEVEL_MISMATCH", "warning", "load_ratio", message,
        {
            "load_ratio": load_ratio,
            "load_level": level,
            "load_level_deviation": deviation,
            "load_level_tolerance": tolerance,
            "expected_power_w": expected_power_w,
        },
    )]


# ============================================================
# API pública
# ============================================================

def assess_reading(
    reading: Mapping[str, Any] | None,
    equipment: Mapping[str, Any] | None,
    limits: Mapping[str, Any] | None = None,
) -> dict:
    """
    Evalúa físicamente una lectura de un equipo (Req 6.1-6.6).

    Args:
        reading: Lectura con las claves de EhdeReading (app/models/schemas_ehde.py):
            'measured_power_w' (W) y 'duration_h' (h), y opcionalmente
            'active_power_w' (W), 'apparent_power_va' (VA), 'current_a' (A),
            'resistance_ohm' (Ω), 'useful_output_w' (W), 'peak_power_w' (W),
            'load_level' (fracción de la nominal) y 'operating_state' (texto). Las
            claves ausentes o con None se tratan como variables ausentes; el resto
            de claves (timestamp, notas, etc.) se ignoran.
        equipment: Equipo con 'nominal_power_w' (W, > 0); el resto de claves se ignoran.
        limits: Límites a sustituir sobre DEFAULT_LIMITS (ver resolve_limits).

    Returns:
        dict con:
        - 'magnitudes': solo las magnitudes calculadas, cada una
          {'value', 'unit', 'formula_str', 'units', 'inputs'} ('note' en Joule)
        - 'not_computable': una entrada por magnitud sin calcular
          {'magnitude', 'unit', 'reason_code', 'reason', 'missing_variables',
          'invalid_variables'}. Cada magnitud de REQUIRED_VARIABLES aparece en
          exactamente una de las dos colecciones.
        - 'load_assessment': comparación con la nominal {'status' (LOAD_STATUSES),
          'severity' (SEVERITIES), 'is_fault' (False), 'load_ratio',
          'measured_power_w', 'nominal_power_w', 'upper_limit_w', 'message'}
        - 'observations': observaciones fundamentadas {'code', 'severity',
          'magnitude', 'message', 'values'}
        - 'data_quality_flags': indicadores {'code', 'magnitude', 'variables', 'message'}
        - 'operating_context': {'operating_state', 'load_level',
          'load_level_deviation', 'duration_h'} (régimen, nivel de carga y horas)
        - 'max_severity': mayor severidad de las observaciones ('none' si no hay)
        - 'physical_deviation': True solo si la potencia medida supera la nominal
          más la tolerancia (requiere revisión técnica)
        - 'is_fault': siempre False (el módulo nunca declara una falla)
        - 'limits_applied': límites efectivos (trazabilidad)

    Raises:
        TypeError: Si reading o equipment no son diccionarios (ni None)
        ValueError: Solo si los límites son inválidos (ver resolve_limits)
    """
    applied = resolve_limits(limits)
    reading = {} if reading is None else reading
    equipment = {} if equipment is None else equipment
    if not isinstance(reading, Mapping) or not isinstance(equipment, Mapping):
        raise TypeError("reading y equipment deben ser diccionarios")

    values, invalid, flags = _collect_inputs(reading, equipment)

    magnitudes: dict[str, dict] = {}
    not_computable: list[dict] = []
    for magnitude, builder in _MAGNITUDE_BUILDERS.items():
        unmet = _unmet_requirements(magnitude, values, invalid)
        if unmet is not None:
            not_computable.append(unmet)
            continue
        computed, failed = builder(values, flags)
        if computed is not None:
            magnitudes[magnitude] = computed
        else:
            not_computable.append(failed)

    def value_of(name: str) -> float | None:
        entry = magnitudes.get(name)
        return None if entry is None else entry["value"]

    load_ratio = value_of("load_ratio")
    load_assessment, observations = _assess_load(values, load_ratio, applied)
    observations += _power_factor_observation(value_of("power_factor"), applied)
    deviation, level_observations = _load_level_observation(
        load_ratio, values, value_of("expected_power_w"), applied
    )
    observations += level_observations

    raw_state = reading.get("operating_state")
    operating_state = (raw_state.strip() or None) if isinstance(raw_state, str) else None
    max_severity = max(
        (observation["severity"] for observation in observations),
        key=SEVERITIES.index,
        default="none",
    )

    return {
        "magnitudes": magnitudes,
        "not_computable": not_computable,
        "load_assessment": load_assessment,
        "observations": observations,
        "data_quality_flags": flags,
        "operating_context": {
            "operating_state": operating_state,
            "load_level": values.get("load_level"),
            "load_level_deviation": deviation,
            "duration_h": values.get("duration_h"),
        },
        "max_severity": max_severity,
        "physical_deviation": load_assessment["status"] == "over_nominal_beyond_limit",
        "is_fault": False,
        "limits_applied": applied,
    }
