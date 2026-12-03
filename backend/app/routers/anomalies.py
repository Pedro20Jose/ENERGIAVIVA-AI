"""
Router API para detección de anomalías en series temporales
Endpoints: POST /api/anomalies/detect
"""

import logging

from fastapi import APIRouter, HTTPException
from app.services.anomaly import detect_zscore, detect_iqr, detect_isolation_forest
from app.models.schemas import AnomalyDetectionRequest, AnomalyDetectionResponse

logger = logging.getLogger(__name__)

# Mensaje del HTTP 500: genérico, sin el texto de la excepción (Req 19.6); el
# detalle va solo al log del servidor.
ANOMALY_DETECTION_ERROR_DETAIL = "Error interno en la detección de anomalías. Inténtelo de nuevo más tarde."

router = APIRouter()


@router.post("/detect", response_model=AnomalyDetectionResponse)
async def detect_anomalies(request: AnomalyDetectionRequest) -> AnomalyDetectionResponse:
    """
    Detecta anomalías en una serie de lecturas de consumo energético.
    
    Soporta tres métodos estadísticos:
    
    1. **Z-score**: Detecta desviaciones estadísticas. Sensible a outliers.
       - Requisito: Mínimo 10 lecturas recomendado
       - Umbral default: 3.0 (99.7% confianza)
    
    2. **IQR**: Detecta valores fuera del rango intercuartílico. Robusto.
       - Requisito: Mínimo 4 lecturas
       - Límites: [Q1 - 1.5×IQR, Q3 + 1.5×IQR]
    
    3. **Isolation Forest**: Detecta patrones anómalos multivariados. ML.
       - Requisito: Mínimo 10 lecturas recomendado
       - Parámetro: contamination (0.01-0.5)
    
    **Importante:** Todas las anomalías se presentan como "patrones inusuales que 
    requieren revisión técnica", no como fallas confirmadas.
    
    **Parámetros:**
    - readings: Lista de valores numéricos (mínimo 1)
    - method: Uno de ["zscore", "iqr", "isolation_forest"]
    - threshold: Umbral para Z-score (default 3.0)
    - contamination: Parámetro para Isolation Forest (default 0.05)
    
    **Retorna:**
    - anomalies: Lista de anomalías detectadas con índice, valor, severidad y descripción
    - statistics: Estadísticas del análisis (mean, std, quartiles, etc.)
    - warning: Mensaje de advertencia si hay datos insuficientes
    - method: Método utilizado
    
    **Severidad:**
    - low: Desviación leve
    - medium: Desviación moderada
    - high: Desviación extrema
    """
    if not request.readings:
        raise HTTPException(status_code=422, detail="La serie de lecturas no puede estar vacía")
    
    try:
        if request.method == "zscore":
            result = detect_zscore(request.readings, request.threshold)
        elif request.method == "iqr":
            result = detect_iqr(request.readings, 1.5)
        elif request.method == "isolation_forest":
            result = detect_isolation_forest(request.readings, request.contamination)
        else:
            raise HTTPException(
                status_code=422,
                detail=f"Método '{request.method}' no soportado. Use: zscore, iqr, isolation_forest"
            )
        
        return AnomalyDetectionResponse(**result)
    
    except HTTPException:
        # Errores de validación propios (422): no se convierten en un 500.
        raise
    except Exception as exc:
        logger.exception("Error inesperado en POST /api/anomalies/detect (método: %s)", request.method)
        raise HTTPException(status_code=500, detail=ANOMALY_DETECTION_ERROR_DETAIL) from exc
