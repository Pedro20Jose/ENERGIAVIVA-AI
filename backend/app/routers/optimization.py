"""
Router API del Optimizador (Req 12).
Endpoint: POST /api/optimization/optimize

Evalúa todas las combinaciones no vacías de hasta 10 medidas candidatas con el
simulador y devuelve el ranking dentro del conjunto evaluado (nunca un óptimo
global). Sin solución factible responde HTTP 200 con
status='no_feasible_solution' en el cuerpo.

El endpoint se declara con `def` (no `async def`): la búsqueda exhaustiva (hasta
1023 simulaciones) consume CPU y FastAPI la ejecuta en un hilo aparte.

Errores:
- Cuerpo que no cumple OptimizeRequest (campo desconocido, más de 10 candidatas,
  valores fuera de rango): HTTP 422 de FastAPI.
- ValueError del servicio (entrada inválida): HTTP 422 con el mensaje en español.
- Cualquier otra excepción: HTTP 500 con un mensaje genérico; el detalle va solo al
  log del servidor (Req 19.6).
"""

import logging
from typing import Any

from fastapi import APIRouter, HTTPException

from app.models.schemas_optimization import OptimizeRequest, OptimizeResult
from app.services.optimization import optimize

logger = logging.getLogger(__name__)

router = APIRouter()

# Respaldo para un ValueError sin texto.
INVALID_OPTIMIZATION_DETAIL = "Los datos de la optimización no son válidos."

# Mensaje del HTTP 500: genérico, sin el texto de la excepción.
OPTIMIZATION_ERROR_DETAIL = "Error interno al optimizar las medidas. Inténtelo de nuevo más tarde."


@router.post("/optimize", response_model=OptimizeResult)
def optimize_measures(request: OptimizeRequest) -> dict[str, Any]:
    """
    Optimiza una combinación de medidas candidatas según el objetivo y las restricciones.

    **Parámetros:**
    - base (`power_w` W, `daily_hours` h/día), period_days, tariff_usd_kwh (USD/kWh),
      emission_factor (kg CO₂/kWh)
    - candidates: de 1 a 10 medidas del simulador, cada una con `investment_usd`
    - objective: 'energy', 'cost' o 'emissions'
    - constraints: `budget_usd` obligatoria; min_daily_hours, min_power_w,
      max_measures y max_payback_years opcionales

    **Retorna:** ranking de combinaciones factibles, escenarios conservador,
    equilibrado y de máximo ahorro, combinaciones inviables con sus motivos y
    supuestos. Toda cifra es proyectada (`data_source="simulated"`).

    **Errores:** 422 si el cuerpo no es válido. Sin solución factible: 200 con
    `status="no_feasible_solution"`.
    """
    payload = request.model_dump()
    try:
        return optimize(
            payload["candidates"],
            payload["objective"],
            payload["constraints"],
            base=payload["base"],
            period_days=payload["period_days"],
            tariff_usd_kwh=payload["tariff_usd_kwh"],
            emission_factor=payload["emission_factor"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc) or INVALID_OPTIMIZATION_DETAIL) from exc
    except Exception as exc:
        logger.exception("Error inesperado en POST /api/optimization/optimize")
        raise HTTPException(status_code=500, detail=OPTIMIZATION_ERROR_DETAIL) from exc
