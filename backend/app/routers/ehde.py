"""
Router API del EHDE (Explainable Hybrid Detection Engine, Req 9.1, 9.3, 9.5).
Endpoint: POST /api/ehde/analyze

Recibe las lecturas de UN equipo (EhdeAnalyzeRequest, schemas_ehde.py) y devuelve
el análisis híbrido de app.services.ehde.analyze. Todo hallazgo es un patrón
inusual que requiere revisión técnica, nunca una falla confirmada.

El endpoint se declara con `def` (no `async def`): Isolation Forest consume CPU y
FastAPI ejecuta los endpoints síncronos en un hilo aparte, sin bloquear el bucle
de eventos.

Errores:
- Cuerpo que no cumple EhdeAnalyzeRequest (campo desconocido, NaN, fuera de rango,
  marcas temporales desordenadas, más de MAX_READINGS lecturas): HTTP 422 de
  FastAPI con los errores de validación de Pydantic.
- ValueError del servicio (datos no analizables): HTTP 422 con el mensaje en español.
- Cualquier otra excepción: HTTP 500 con un mensaje genérico; el detalle va solo al
  log del servidor (Req 19.6).
"""

import logging
from typing import Any

from fastapi import APIRouter, HTTPException

from app.models.schemas_ehde import EhdeAnalyzeRequest, EhdeAnalyzeResponse
from app.services.ehde import analyze

logger = logging.getLogger(__name__)

router = APIRouter()

# Respaldo para un ValueError sin texto.
INVALID_DATA_DETAIL = "Los datos de las lecturas no son válidos para el análisis."

# Mensaje del HTTP 500: genérico, sin el texto de la excepción.
ANALYSIS_ERROR_DETAIL = "Error interno al analizar las lecturas. Inténtelo de nuevo más tarde."


@router.post("/analyze", response_model=EhdeAnalyzeResponse)
def analyze_readings(request: EhdeAnalyzeRequest) -> dict[str, Any]:
    """
    Análisis híbrido EHDE de las lecturas de un equipo.

    Combina detectores estadísticos (Z-score, IQR, Z robusto), Isolation Forest,
    reglas físicas y contexto declarado, y fusiona sus señales con pesos de hipótesis.

    **Parámetros:**
    - readings: lecturas en orden cronológico (timestamp ISO 8601, measured_power_w
      en W, duration_h en h; variables físicas y de contexto opcionales)
    - equipment: tipo, nominal_power_w (W) y horario declarado opcional
    - context, weights, config: opcionales

    **Retorna:** estado, aviso, resultado de la serie, Findings explicables,
    comparación de métodos, estadísticas, calidad de datos, trazabilidad y
    limitaciones. `confirmed_fault` es siempre `false`.

    **Errores:** 422 si el cuerpo no es válido o los datos no se pueden analizar.
    """
    try:
        return analyze(request)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc) or INVALID_DATA_DETAIL) from exc
    except Exception as exc:
        logger.exception("Error inesperado en POST /api/ehde/analyze")
        raise HTTPException(status_code=500, detail=ANALYSIS_ERROR_DETAIL) from exc
