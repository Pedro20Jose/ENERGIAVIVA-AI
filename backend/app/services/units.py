"""
Módulo de unidades (Units_Module).
Normaliza potencias a vatios (W), convierte de W a kW y valida que los
valores numéricos sean finitos. Funciones puras sin estado.

Convención: todo cálculo interno de potencia se realiza en vatios (W).
"""

import math

# Factor de conversión: 1 kW = 1000 W
W_PER_KW = 1000.0

# Unidades de potencia admitidas en la entrada (distingue mayúsculas, como el SI)
SUPPORTED_POWER_UNITS = ("W", "kW")


def ensure_finite(value: float, name: str) -> float:
    """
    Valida que un valor sea un número real finito y lo devuelve como float.

    No valida el signo: cada función decide si admite negativos.

    Args:
        value: Valor numérico a validar (int o float, incluidos escalares de NumPy).
        name: Nombre de la magnitud para el mensaje de error (p. ej. "La potencia").

    Returns:
        El valor convertido a float nativo de Python.

    Raises:
        ValueError: Si el valor falta (None), no es numérico, o es NaN o infinito
    """
    if value is None:
        raise ValueError(f"{name} debe ser un número: falta el valor")
    # bool es subclase de int y un str numérico se convertiría en silencio: ambos se rechazan
    if isinstance(value, (bool, str, bytes)):
        raise ValueError(f"{name} debe ser un número")
    try:
        number = float(value)
    except OverflowError as exc:
        raise ValueError(f"{name} debe ser un número finito (fuera del rango representable)") from exc
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} debe ser un número") from exc
    if not math.isfinite(number):
        raise ValueError(f"{name} debe ser un número finito (se recibió {number})")
    return number


def _ensure_non_negative_power(value: float) -> float:
    """Valida que una potencia sea un número finito y >= 0, y la devuelve como float."""
    power = ensure_finite(value, "La potencia")
    if power < 0:
        raise ValueError("La potencia no puede ser negativa")
    return power


def normalize_power_to_w(value: float, unit: str) -> float:
    """
    Normaliza una potencia a vatios según: P_W = P_kW × 1000 (unidad "kW") o P_W = P (unidad "W")

    Args:
        value: Potencia expresada en la unidad indicada. Debe ser finita y >= 0.
        unit: "W" o "kW". Distingue mayúsculas: "kw" o "KW" no se aceptan
            (en el SI, "m" y "M" son prefijos distintos).

    Returns:
        Potencia en vatios (W).

    Raises:
        ValueError: Si la potencia es negativa, no finita o no numérica, si la unidad
            no está admitida, o si el resultado en W excede el rango representable
    """
    power = _ensure_non_negative_power(value)
    if unit == "W":
        return power
    if unit == "kW":
        return ensure_finite(power * W_PER_KW, "La potencia convertida a W")
    raise ValueError(
        f"Unidad de potencia no admitida. Use una de: {', '.join(SUPPORTED_POWER_UNITS)}"
    )


def to_kw(power_w: float) -> float:
    """
    Convierte una potencia de vatios a kilovatios según: P_kW = P_W / 1000

    Args:
        power_w: Potencia en vatios (W). Debe ser finita y >= 0.

    Returns:
        Potencia en kilovatios (kW).

    Raises:
        ValueError: Si la potencia es negativa, no finita o no numérica
    """
    return _ensure_non_negative_power(power_w) / W_PER_KW
