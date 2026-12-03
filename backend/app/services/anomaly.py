"""
Servicios de detección de anomalías en series temporales de energía.
Implementa tres métodos estadísticos: Z-score, IQR e Isolation Forest.

ADVERTENCIA: Los métodos estadísticos detectan patrones inusuales, no fallas confirmadas.
Siempre requieren revisión técnica para diagnóstico definitivo.
"""

import numpy as np
from sklearn.ensemble import IsolationForest
from typing import Dict, List, Any
import warnings

# Códigos de advertencia estructurados
WARNING_CODES = {
    "INSUFFICIENT_DATA": "INSUFFICIENT_DATA",
    "NO_VARIATION": "NO_VARIATION",
    "INVALID_VALUES": "INVALID_VALUES",
    "EMPTY_SERIES": "EMPTY_SERIES"
}

def detect_zscore(readings: List[float], threshold: float = 3.0) -> Dict[str, Any]:
    """
    Detecta anomalías mediante Z-score estadístico.
    Z = (x - μ) / σ
    
    Args:
        readings: Serie de lecturas numéricas
        threshold: Umbral de |z|. Default 3.0 (valor de referencia, no garantía de probabilidad)
    
    Returns:
        dict con 'anomalies', 'statistics', 'warning' y 'warning_code'
    
    Restricción: Requiere mínimo 10 lecturas para ser confiable
    """
    # Validación: serie vacía
    if len(readings) == 0:
        return {
            "anomalies": [],
            "statistics": {"n": 0},
            "warning": "Serie vacía: no hay datos para analizar",
            "warning_code": WARNING_CODES["EMPTY_SERIES"],
            "method": "zscore"
        }
    
    # Validación: valores no finitos (inf, nan)
    readings_arr = np.array(readings, dtype=float)
    if not np.all(np.isfinite(readings_arr)):
        invalid_count = np.sum(~np.isfinite(readings_arr))
        return {
            "anomalies": [],
            "statistics": {"n": len(readings), "invalid_values": int(invalid_count)},
            "warning": f"Serie contiene {invalid_count} valor(es) no finito(s) (inf/nan). Limpie los datos antes del análisis.",
            "warning_code": WARNING_CODES["INVALID_VALUES"],
            "method": "zscore"
        }
    
    if len(readings) < 4:
        return {
            "anomalies": [],
            "statistics": {"n": len(readings)},
            "warning": "Datos insuficientes para Z-score confiable (mínimo 10 recomendado)",
            "warning_code": WARNING_CODES["INSUFFICIENT_DATA"],
            "method": "zscore"
        }
    
    mean = np.mean(readings_arr)
    std = np.std(readings_arr)
    
    # Si std = 0, todas las lecturas son iguales (sin variación)
    if std == 0:
        return {
            "anomalies": [],
            "statistics": {"mean": float(mean), "std": 0.0, "n": len(readings)},
            "warning": "Serie sin variación (desviación estándar = 0)",
            "warning_code": WARNING_CODES["NO_VARIATION"],
            "method": "zscore"
        }
    
    z_scores = np.abs((readings_arr - mean) / std)
    
    # Detectar anomalías
    anomalies = []
    for i, (value, z) in enumerate(zip(readings, z_scores)):
        if z > threshold:
            # Clasificar severidad
            if z < 3.5:
                severity = "low"
            elif z < 4.0:
                severity = "medium"
            else:
                severity = "high"
            
            anomalies.append({
                "index": i,
                "value": float(value),
                "score": float(z),
                "severity": severity,
                "description": f"Patrón inusual: valor {value:.2f} supera en {z:.2f} desviaciones estándar la media de {mean:.2f}. Requiere revisión técnica."
            })
    
    return {
        "anomalies": anomalies,
        "statistics": {
            "mean": float(mean),
            "std": float(std),
            "n": len(readings),
            "threshold_applied": threshold
        },
        "warning": None if anomalies else ("Sin anomalías detectadas con umbral Z > {}".format(threshold)),
        "warning_code": None,
        "method": "zscore"
    }


def detect_iqr(readings: List[float], multiplier: float = 1.5) -> Dict[str, Any]:
    """
    Detecta anomalías mediante Rango Intercuartílico (IQR).
    Límites: [Q1 - m×IQR, Q3 + m×IQR]
    
    Args:
        readings: Serie de lecturas numéricas
        multiplier: Multiplicador del IQR. Default 1.5 (Tukey's fences)
    
    Returns:
        dict con 'anomalies', 'statistics', 'warning' y 'warning_code'
    
    Ventaja: Más robusto que Z-score con outliers extremos
    """
    # Validación: serie vacía
    if len(readings) == 0:
        return {
            "anomalies": [],
            "statistics": {"n": 0},
            "warning": "Serie vacía: no hay datos para analizar",
            "warning_code": WARNING_CODES["EMPTY_SERIES"],
            "method": "iqr"
        }
    
    readings_arr = np.array(readings, dtype=float)
    
    # Validación: valores no finitos (inf, nan)
    if not np.all(np.isfinite(readings_arr)):
        invalid_count = np.sum(~np.isfinite(readings_arr))
        return {
            "anomalies": [],
            "statistics": {"n": len(readings), "invalid_values": int(invalid_count)},
            "warning": f"Serie contiene {invalid_count} valor(es) no finito(s) (inf/nan). Limpie los datos antes del análisis.",
            "warning_code": WARNING_CODES["INVALID_VALUES"],
            "method": "iqr"
        }
    
    if len(readings) < 4:
        return {
            "anomalies": [],
            "statistics": {"n": len(readings)},
            "warning": "Datos insuficientes para IQR (mínimo 4)",
            "warning_code": WARNING_CODES["INSUFFICIENT_DATA"],
            "method": "iqr"
        }
    
    q1 = np.percentile(readings_arr, 25)
    q3 = np.percentile(readings_arr, 75)
    iqr = q3 - q1
    
    lower_bound = q1 - multiplier * iqr
    upper_bound = q3 + multiplier * iqr
    
    # Detectar anomalías
    anomalies = []
    for i, value in enumerate(readings):
        if value < lower_bound or value > upper_bound:
            # Calcular cuántos IQR está fuera del límite
            if value < lower_bound:
                distance = abs(value - lower_bound) / iqr if iqr > 0 else 0
                is_lower = True
            else:
                distance = abs(value - upper_bound) / iqr if iqr > 0 else 0
                is_lower = False
            
            # Clasificar severidad por distancia
            severity = "low" if distance < 1 else ("medium" if distance < 2 else "high")
            
            anomalies.append({
                "index": i,
                "value": float(value),
                "score": float(distance),
                "severity": severity,
                "description": f"Patrón inusual: valor {value:.2f} está fuera de los límites IQR [{lower_bound:.2f}, {upper_bound:.2f}]. Requiere revisión técnica."
            })
    
    return {
        "anomalies": anomalies,
        "statistics": {
            "q1": float(q1),
            "q3": float(q3),
            "iqr": float(iqr),
            "lower_bound": float(lower_bound),
            "upper_bound": float(upper_bound),
            "n": len(readings)
        },
        "warning": None if anomalies else f"Sin anomalías detectadas con IQR × {multiplier}",
        "warning_code": None,
        "method": "iqr"
    }


def detect_isolation_forest(readings: List[float], contamination: float = 0.05) -> Dict[str, Any]:
    """
    Detecta anomalías mediante Isolation Forest (sklearn).
    Método multivariado que no requiere distribución normal.
    
    Args:
        readings: Serie de lecturas numéricas
        contamination: Proporción esperada de anomalías (0.01-0.5)
    
    Returns:
        dict con 'anomalies', 'statistics', 'warning' y 'warning_code'
    
    Restricción: Requiere mínimo 10 muestras para entrenar adecuadamente
    """
    # Validación: serie vacía
    if len(readings) == 0:
        return {
            "anomalies": [],
            "statistics": {"n": 0},
            "warning": "Serie vacía: no hay datos para analizar",
            "warning_code": WARNING_CODES["EMPTY_SERIES"],
            "method": "isolation_forest"
        }
    
    readings_arr = np.array(readings, dtype=float)
    
    # Validación: valores no finitos (inf, nan)
    if not np.all(np.isfinite(readings_arr)):
        invalid_count = np.sum(~np.isfinite(readings_arr))
        return {
            "anomalies": [],
            "statistics": {"n": len(readings), "invalid_values": int(invalid_count)},
            "warning": f"Serie contiene {invalid_count} valor(es) no finito(s) (inf/nan). Limpie los datos antes del análisis.",
            "warning_code": WARNING_CODES["INVALID_VALUES"],
            "method": "isolation_forest"
        }
    
    if len(readings) < 10:
        return {
            "anomalies": [],
            "statistics": {"n": len(readings)},
            "warning": f"Datos insuficientes para Isolation Forest (mínimo 10, tenemos {len(readings)})",
            "warning_code": WARNING_CODES["INSUFFICIENT_DATA"],
            "method": "isolation_forest"
        }
    
    readings_arr = readings_arr.reshape(-1, 1)
    
    # Entrenar modelo con random_state fijo para reproducibilidad
    iso_forest = IsolationForest(
        contamination=contamination,
        random_state=42,
        n_estimators=100
    )
    
    # Suprimir warnings de sklearn durante el ajuste
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        predictions = iso_forest.fit_predict(readings_arr)
        scores = iso_forest.score_samples(readings_arr)
    
    # predictions: -1 = anomalía, +1 = normal
    # scores: más negativo = más anómalo
    anomalies = []
    for i, (value, pred, score) in enumerate(zip(readings, predictions, scores)):
        if pred == -1:  # Es una anomalía
            # Normalizar score a rango positivo para visualización
            normalized_score = abs(score)
            
            # Clasificar severidad por score
            if normalized_score < 0.1:
                severity = "low"
            elif normalized_score < 0.2:
                severity = "medium"
            else:
                severity = "high"
            
            anomalies.append({
                "index": i,
                "value": float(value),
                "score": float(score),
                "severity": severity,
                "description": f"Patrón inusual detectado por Isolation Forest: valor {value:.2f} con puntuación de anomalía {score:.3f}. Requiere revisión técnica."
            })
    
    return {
        "anomalies": anomalies,
        "statistics": {
            "n": len(readings),
            "contamination": contamination,
            "anomalies_found": len(anomalies),
            "mean_score": float(np.mean(scores))
        },
        "warning": None if anomalies else "Sin anomalías detectadas por Isolation Forest",
        "warning_code": None,
        "method": "isolation_forest"
    }
