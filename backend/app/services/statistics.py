"""
Módulo estadístico del EHDE (Statistics_Module).

Calcula sobre una serie de lecturas de un mismo equipo:
- Resumen: media, mediana, desviación estándar y MAD (desviación absoluta mediana).
- Z robusto basado en MAD: Z = 0.6745 × (x − mediana) / MAD.
- Tendencia temporal: pendiente de regresión lineal simple (MCO) sobre el índice.
- Línea base de comportamiento: centro, dispersión y rango esperado.
La detección Z-score e IQR no se reimplementa: se delega en detect_zscore y
detect_iqr del Anomaly_Detector existente (app/services/anomaly.py).

Contrato de datos (Req 4.5, 4.6): ninguna función lanza excepciones por series
vacías, insuficientes o con valores no finitos. Cada resultado trae un indicador
estructurado ('warning' y 'warning_code', como el Anomaly_Detector) y, en esos
casos, los estimadores valen None: nunca se calculan sobre datos corruptos.
Una configuración inválida (min_samples, threshold o k) sí lanza ValueError,
porque es un error de programación y no un problema de los datos.

ADVERTENCIA: un Z robusto alto señala un patrón inusual, no un diagnóstico.
Toda lectura marcada requiere revisión técnica.

Nota de nombre: este archivo se llama igual que el módulo estándar 'statistics'.
Impórtelo siempre de forma absoluta (from app.services.statistics import ...).
No hay sombreado mientras app/services no esté en sys.path, como ocurre con pytest
y uvicorn lanzados desde backend/. No ejecute archivos de app/services como
scripts sueltos: Python antepondría esa carpeta a sys.path y 'import statistics'
resolvería a este archivo en lugar de la biblioteca estándar.
"""

import math
import numbers
from collections.abc import Iterable

import numpy as np

from app.services.anomaly import WARNING_CODES as ANOMALY_WARNING_CODES
from app.services.anomaly import detect_iqr, detect_zscore
from app.services.units import ensure_finite

# Códigos de advertencia: los del Anomaly_Detector más el de desbordamiento numérico
WARNING_CODES = {**ANOMALY_WARNING_CODES, "NUMERIC_OVERFLOW": "NUMERIC_OVERFLOW"}

# Mínimo de lecturas válidas por estimador; cada función lo acepta como min_samples
MIN_SAMPLES_SUMMARY = 1    # media, mediana, std y MAD están definidas desde 1 lectura
MIN_SAMPLES_ROBUST_Z = 4   # mismo mínimo que aplican detect_zscore y detect_iqr
MIN_SAMPLES_TREND = 3      # 2 puntos fijan una recta, pero no una tendencia
MIN_SAMPLES_BASELINE = 4   # mismo mínimo que el Z robusto, cuyo rango reproduce

# Z robusto (Z modificado de Iglewicz y Hoaglin, 1993). 0.6745 ≈ Φ⁻¹(0.75), de modo
# que MAD / 0.6745 estima σ cuando los datos son normales.
MAD_CONSISTENCY_CONSTANT = 0.6745
# |Z robusto| > 3.5 es el umbral de referencia de esos autores: una convención para
# marcar patrones inusuales, no una probabilidad.
ROBUST_Z_THRESHOLD = 3.5


def _check_min_samples(min_samples: int, floor: int) -> int:
    """Valida la configuración min_samples (entero >= floor) y la devuelve como int."""
    if (
        isinstance(min_samples, bool)
        or not isinstance(min_samples, numbers.Integral)
        or min_samples < floor
    ):
        raise ValueError(f"min_samples debe ser un entero >= {floor}")
    return int(min_samples)


def _check_positive(value: float, name: str) -> float:
    """Valida un parámetro de configuración finito y > 0, y lo devuelve como float."""
    number = ensure_finite(value, name)
    if number <= 0:
        raise ValueError(f"{name} debe ser positivo")
    return number


def _screen(
    readings: Iterable[float] | None, min_samples: int, label: str
) -> tuple[np.ndarray | None, dict]:
    """
    Valida una serie sin lanzar excepciones.

    Returns:
        (valores, envoltorio). 'valores' es un array float64 listo para calcular, o
        None si la serie está vacía, contiene valores inválidos (NaN, ±Inf, None o no
        numéricos, según ensure_finite) o tiene menos de min_samples lecturas; en ese
        caso el envoltorio ya trae 'warning' y 'warning_code'.
    """
    items = [] if readings is None else list(readings)
    envelope = {
        "n": len(items),
        "min_samples": min_samples,
        "invalid_values": 0,
        "warning": None,
        "warning_code": None,
    }
    if not items:
        envelope["warning"] = "Serie vacía: no hay datos para analizar"
        envelope["warning_code"] = WARNING_CODES["EMPTY_SERIES"]
        return None, envelope

    values = []
    for item in items:
        try:
            values.append(ensure_finite(item, "La lectura"))
        except ValueError:
            envelope["invalid_values"] += 1
    if envelope["invalid_values"]:
        envelope["warning"] = (
            f"Serie contiene {envelope['invalid_values']} valor(es) no finito(s) o no "
            "numérico(s) (NaN, inf o faltante). Limpie los datos antes del análisis: "
            "no se calculan estimadores sobre datos corruptos."
        )
        envelope["warning_code"] = WARNING_CODES["INVALID_VALUES"]
        return None, envelope

    if len(values) < min_samples:
        envelope["warning"] = (
            f"Datos insuficientes para {label}: se requieren al menos {min_samples} "
            f"lecturas y hay {len(values)}"
        )
        envelope["warning_code"] = WARNING_CODES["INSUFFICIENT_DATA"]
        return None, envelope

    return np.asarray(values, dtype=float), envelope


def _all_finite(values: Iterable[float]) -> bool:
    """True si todos los valores son finitos."""
    return all(math.isfinite(value) for value in values)


def _flag_overflow(result: dict) -> dict:
    """Marca un resultado cuyo cálculo desbordó float64; sus estimadores quedan en None."""
    result["warning"] = (
        "El cálculo excede el rango numérico representable (magnitudes extremas o "
        "dispersión casi nula): no se reportan estimadores"
    )
    result["warning_code"] = WARNING_CODES["NUMERIC_OVERFLOW"]
    return result


def summarize(
    readings: Iterable[float] | None, *, min_samples: int = MIN_SAMPLES_SUMMARY
) -> dict:
    """
    Resume una serie según:
        media = Σx / n
        mediana = valor central de la serie ordenada
        std = √(Σ(x − media)² / n)   (poblacional, ddof = 0, igual que detect_zscore)
        MAD = mediana(|x − mediana|)

    Args:
        readings: Lecturas de un mismo equipo (lista, tupla o array). Se admiten
            negativos (p. ej. inyección a red); None equivale a serie vacía.
        min_samples: Mínimo de lecturas válidas. Default MIN_SAMPLES_SUMMARY (1).

    Returns:
        dict con 'mean', 'median', 'std' y 'mad' (float, o None si no se calculan),
        'n' (lecturas recibidas), 'min_samples', 'invalid_values', 'warning' y
        'warning_code' (EMPTY_SERIES, INVALID_VALUES, INSUFFICIENT_DATA,
        NUMERIC_OVERFLOW o None si el cálculo es válido)

    Raises:
        ValueError: Solo si min_samples no es un entero >= 1
    """
    min_samples = _check_min_samples(min_samples, floor=1)
    values, envelope = _screen(readings, min_samples, "el resumen estadístico")
    result = {"mean": None, "median": None, "std": None, "mad": None, **envelope}
    if values is None:
        return result

    # El desbordamiento se comprueba después y se informa con un indicador
    with np.errstate(all="ignore"):
        median = np.median(values)
        estimates = {
            "mean": float(np.mean(values)),
            "median": float(median),
            "std": float(np.std(values)),
            "mad": float(np.median(np.abs(values - median))),
        }
    if not _all_finite(estimates.values()):
        return _flag_overflow(result)
    result.update(estimates)
    return result


def robust_zscores(
    readings: Iterable[float] | None,
    *,
    threshold: float = ROBUST_Z_THRESHOLD,
    min_samples: int = MIN_SAMPLES_ROBUST_Z,
) -> dict:
    """
    Calcula el Z robusto basado en MAD según: Z_i = 0.6745 × (x_i − mediana) / MAD,
    y marca como patrón inusual cada lectura con |Z_i| > threshold.

    A diferencia del Z-score clásico, la mediana y la MAD no se desplazan por un
    único valor extremo, así que ese valor no oculta su propia desviación.

    Args:
        readings: Lecturas de un mismo equipo. None equivale a serie vacía.
        threshold: Umbral de |Z robusto|. Default 3.5 (convención de referencia,
            no una probabilidad).
        min_samples: Mínimo de lecturas válidas. Default MIN_SAMPLES_ROBUST_Z (4).

    Returns:
        dict con:
        - 'scores': Z robusto con signo, uno por lectura ([] si no se calcula)
        - 'anomalies': lecturas marcadas, cada una {'index', 'value', 'score' (|Z|),
          'description'}; todo índice pertenece a [0, n)
        - 'median' y 'mad': float, o None si no se calculan
        - 'threshold', 'n', 'min_samples', 'invalid_values', 'warning', 'warning_code'
          (EMPTY_SERIES, INVALID_VALUES, INSUFFICIENT_DATA, NO_VARIATION si MAD = 0,
          NUMERIC_OVERFLOW o None) y 'method' = "robust_zscore"

    Raises:
        ValueError: Solo si threshold no es finito y > 0, o min_samples no es un
            entero >= 1
    """
    threshold = _check_positive(threshold, "El umbral del Z robusto")
    min_samples = _check_min_samples(min_samples, floor=1)
    values, envelope = _screen(readings, min_samples, "el Z robusto")
    result = {
        "scores": [],
        "anomalies": [],
        "median": None,
        "mad": None,
        "threshold": threshold,
        **envelope,
        "method": "robust_zscore",
    }
    if values is None:
        return result

    with np.errstate(all="ignore"):
        median = float(np.median(values))
        mad = float(np.median(np.abs(values - median)))
    if not _all_finite((median, mad)):
        return _flag_overflow(result)
    if mad == 0.0:
        # Mismo criterio que detect_zscore con std = 0: se informa sin dividir por cero
        result.update(
            median=median,
            mad=mad,
            warning=(
                "Serie sin variación robusta (MAD = 0: más de la mitad de las lecturas "
                "son idénticas); el Z robusto no está definido"
            ),
            warning_code=WARNING_CODES["NO_VARIATION"],
        )
        return result

    with np.errstate(all="ignore"):
        scores = MAD_CONSISTENCY_CONSTANT * (values - median) / mad
    if not np.all(np.isfinite(scores)):
        return _flag_overflow(result)

    anomalies = []
    for index, (value, score) in enumerate(zip(values, scores)):
        if abs(score) > threshold:
            anomalies.append({
                "index": index,
                "value": float(value),
                "score": float(abs(score)),
                "description": (
                    f"Patrón inusual: valor {value:.2f} con Z robusto {score:+.2f} "
                    f"(umbral |Z| > {threshold:g}) respecto a la mediana {median:.2f}. "
                    "Requiere revisión técnica."
                ),
            })
    result.update(
        median=median,
        mad=mad,
        scores=[float(score) for score in scores],
        anomalies=anomalies,
    )
    return result


def trend_slope(
    readings: Iterable[float] | None, *, min_samples: int = MIN_SAMPLES_TREND
) -> dict:
    """
    Calcula la tendencia temporal como pendiente de regresión lineal simple (MCO)
    de la lectura sobre su índice t = 0, 1, …, n − 1:
        pendiente = Σ(t − t̄)(x − x̄) / Σ(t − t̄)²
        intercepto = x̄ − pendiente × t̄

    Supone lecturas en orden cronológico y equiespaciadas: la pendiente se expresa
    en unidades de la lectura por muestra (p. ej. W por lectura).

    Args:
        readings: Lecturas de un mismo equipo en orden temporal. None equivale a
            serie vacía.
        min_samples: Mínimo de lecturas válidas (>= 2). Default MIN_SAMPLES_TREND (3).

    Returns:
        dict con 'slope' e 'intercept' (float, o None si no se calculan), 'n',
        'min_samples', 'invalid_values', 'warning' y 'warning_code' (EMPTY_SERIES,
        INVALID_VALUES, INSUFFICIENT_DATA, NUMERIC_OVERFLOW o None)

    Raises:
        ValueError: Solo si min_samples no es un entero >= 2
    """
    min_samples = _check_min_samples(min_samples, floor=2)
    values, envelope = _screen(readings, min_samples, "la tendencia")
    result = {"slope": None, "intercept": None, **envelope}
    if values is None:
        return result

    t = np.arange(values.size, dtype=float)
    t_mean = t.mean()
    t_centered = t - t_mean
    with np.errstate(all="ignore"):
        x_mean = np.mean(values)
        slope = float(np.sum(t_centered * (values - x_mean)) / np.sum(t_centered ** 2))
        intercept = float(x_mean - slope * t_mean)
    if not _all_finite((slope, intercept)):
        return _flag_overflow(result)
    result.update(slope=slope, intercept=intercept)
    return result


def baseline(
    readings: Iterable[float] | None,
    *,
    k: float = ROBUST_Z_THRESHOLD,
    min_samples: int = MIN_SAMPLES_BASELINE,
) -> dict:
    """
    Estima la línea base de comportamiento de un equipo a partir de sus lecturas
    históricas, con estimadores robustos:
        centro = mediana
        dispersión = MAD / 0.6745   (σ robusta)
        rango esperado = [centro − k × dispersión, centro + k × dispersión]

    Con k = ROBUST_Z_THRESHOLD (por defecto), una lectura queda fuera del rango
    esperado cuando robust_zscores la marca con su umbral por defecto (salvo
    redondeo en el propio límite), de modo que el rango graficado y las lecturas
    marcadas coinciden.

    Args:
        readings: Lecturas históricas de un mismo equipo. None equivale a serie vacía.
        k: Ancho del rango esperado, en dispersiones robustas. Default 3.5.
        min_samples: Mínimo de lecturas válidas. Default MIN_SAMPLES_BASELINE (4).

    Returns:
        dict con 'center', 'spread', 'expected_low' y 'expected_high' (float, o None
        si no se calculan), 'k', 'n', 'min_samples', 'invalid_values', 'warning' y
        'warning_code' (EMPTY_SERIES, INVALID_VALUES, INSUFFICIENT_DATA,
        NUMERIC_OVERFLOW, NO_VARIATION o None). Con NO_VARIATION (MAD = 0) se
        informan el centro y una dispersión 0: el rango se reduce a la mediana.

    Raises:
        ValueError: Solo si k no es finito y > 0, o min_samples no es un entero >= 1
    """
    k = _check_positive(k, "El ancho k del rango esperado")
    min_samples = _check_min_samples(min_samples, floor=1)
    values, envelope = _screen(readings, min_samples, "la línea base")
    result = {
        "center": None,
        "spread": None,
        "expected_low": None,
        "expected_high": None,
        "k": k,
        **envelope,
    }
    if values is None:
        return result

    with np.errstate(all="ignore"):
        center = float(np.median(values))
        spread = float(np.median(np.abs(values - center))) / MAD_CONSISTENCY_CONSTANT
        estimates = {
            "center": center,
            "spread": spread,
            "expected_low": center - k * spread,
            "expected_high": center + k * spread,
        }
    if not _all_finite(estimates.values()):
        return _flag_overflow(result)
    result.update(estimates)
    if spread == 0.0:
        result["warning"] = (
            "Serie sin variación robusta (MAD = 0: más de la mitad de las lecturas son "
            "idénticas); el rango esperado se reduce a la mediana"
        )
        result["warning_code"] = WARNING_CODES["NO_VARIATION"]
    return result


def detect_zscore_iqr(
    readings: Iterable[float] | None,
    *,
    zscore_threshold: float = 3.0,
    iqr_multiplier: float = 1.5,
) -> dict:
    """
    Detección Z-score e IQR del Statistics_Module (Req 4.4). No reimplementa ningún
    método: delega en detect_zscore y detect_iqr del Anomaly_Detector y devuelve sus
    resultados sin modificar, incluidos sus indicadores de serie vacía, valores no
    finitos y datos insuficientes.

    Args:
        readings: Lecturas de un mismo equipo. None equivale a serie vacía.
        zscore_threshold: Umbral de |z| para detect_zscore. Default 3.0.
        iqr_multiplier: Multiplicador del IQR para detect_iqr. Default 1.5.

    Returns:
        dict con 'zscore' (resultado de detect_zscore) e 'iqr' (resultado de detect_iqr)
    """
    series = [] if readings is None else list(readings)
    return {
        "zscore": detect_zscore(series, threshold=zscore_threshold),
        "iqr": detect_iqr(series, multiplier=iqr_multiplier),
    }
