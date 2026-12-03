"""
Router API del Recommendation_Engine (Req 13.7).
Endpoint: POST /api/recommendations/generate

Errores:
- Cuerpo que no cumple schemas_recommendations.py: HTTP 422 de FastAPI.
- ValueError del servicio (p. ej. ids repetidos): HTTP 422 con el mensaje en español.
- Cualquier otra excepción: HTTP 500 genérico; el detalle va solo al log (Req 19.6).
"""

import logging
from typing import Any

from fastapi import APIRouter, HTTPException

from app.models.schemas_recommendations import RecommendationRequest, RecommendationResponse
from app.services.recommendations import generate

logger = logging.getLogger(__name__)

router = APIRouter()

INVALID_RECOMMENDATION_DETAIL = "Los datos para generar recomendaciones no son válidos."
RECOMMENDATION_ERROR_DETAIL = "Error interno al generar recomendaciones. Inténtelo de nuevo más tarde."


@router.post("/generate", response_model=RecommendationResponse)
def generate_recommendations(request: RecommendationRequest) -> dict[str, Any]:
    """
    Genera recomendaciones priorizadas a partir de Findings del EHDE y resultados del Simulator.

    Cada recomendación referencia al menos un Finding o una simulación de la entrada,
    explica por qué se propone y qué información la confirmaría, y marca las
    intervenciones que debe realizar personal cualificado. Nada se aplica
    automáticamente. Los impactos numéricos solo provienen de simulaciones.

    **Errores:** 422 si el cuerpo no es válido o los ids se repiten.
    """
    payload = request.model_dump()
    try:
        return generate(payload["findings"], payload["simulations"])
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc) or INVALID_RECOMMENDATION_DETAIL) from exc
    except Exception as exc:
        logger.exception("Error inesperado en POST /api/recommendations/generate")
        raise HTTPException(status_code=500, detail=RECOMMENDATION_ERROR_DETAIL) from exc
