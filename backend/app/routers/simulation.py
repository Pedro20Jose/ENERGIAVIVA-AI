"""
Router API del Simulador de escenarios (Simulator, Req 11.8).
Endpoints: POST /api/simulation/scenario, POST /api/simulation/compare

Toda respuesta es una proyección (data_source="simulated") con la lista de
supuestos aplicados (Req 11.5, 11.6) y nunca se mezcla con datos observados.

Errores:
- Cuerpo que no cumple los esquemas de schemas_simulation.py: HTTP 422 de FastAPI
  (lista de errores de validación de Pydantic).
- ValueError del servicio (medidas incompatibles o repetidas, datos que faltan para
  una medida, valores fuera de rango): HTTP 422 con el mensaje en español del
  servicio.
- Cualquier otra excepción: HTTP 500 con un mensaje genérico; el detalle va solo al
  log del servidor (Req 19.6).
"""

import logging
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException

from app.models.schemas_simulation import ScenarioCompareRequest, ScenarioRequest, ScenarioResult
from app.services.simulation import apply_measures, compare_states

logger = logging.getLogger(__name__)

router = APIRouter()

# Respaldo para un ValueError sin texto (el servicio siempre indica el motivo).
INVALID_SCENARIO_DETAIL = "Los datos del escenario de simulación no son válidos."

# Mensaje del HTTP 500: genérico, sin el texto de la excepción.
SIMULATION_ERROR_DETAIL = "Error interno al simular el escenario. Inténtelo de nuevo más tarde."


def _run_simulation(endpoint: str, service: Callable[..., dict[str, Any]], *args: Any) -> dict[str, Any]:
    """
    Ejecuta una función del servicio de simulación y traduce sus errores a HTTP.

    - ValueError: 422 con el mensaje del servicio.
    - Cualquier otra excepción: se registra con traza en el log y se responde 500
      con SIMULATION_ERROR_DETAIL.

    El resultado se devuelve tal cual: FastAPI lo valida contra ScenarioResult
    (response_model) al salir del endpoint, de modo que un fallo de esa validación
    es un error del servidor (500) y nunca se confunde con un 422 del cliente.
    """
    try:
        return service(*args)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc) or INVALID_SCENARIO_DETAIL) from exc
    except Exception as exc:
        logger.exception("Error inesperado en POST %s", endpoint)
        raise HTTPException(status_code=500, detail=SIMULATION_ERROR_DETAIL) from exc


@router.post("/scenario", response_model=ScenarioResult)
async def simulate_scenario(request: ScenarioRequest) -> dict[str, Any]:
    """
    Simula el escenario base con un conjunto de medidas de mejora combinadas (Req 11.1, 11.2).

    Las medidas se aplican en un orden canónico sobre el consumo remanente, sin doble
    conteo del ahorro. La corrección del factor de potencia NO reduce la energía
    activa (Req 11.3). Una medida sin los datos que necesita se marca
    `not_computable` y no aporta ahorro, sin inventar valores.

    **Parámetros:**
    - base: escenario base, `power_w` (W, > 0) y `daily_hours` (h/día, en (0, 24])
    - period_days: período simulado en días (entero > 0)
    - tariff_usd_kwh: tarifa base en USD/kWh (> 0)
    - emission_factor: factor de emisión en kg CO₂/kWh (>= 0)
    - measures: hasta 9 medidas, una por tipo: reduce_hours, reduce_power,
      replace_equipment, improve_efficiency, change_schedule, change_tariff,
      optimize_load, power_factor_correction, add_renewable

    **Retorna:**
    - Energía (kWh), costo (USD) y emisiones (kg CO₂) base y proyectados, ahorros y
      porcentaje de ahorro
    - Inversión, retorno simple y sensibilidad a tarifa, horas y eficiencia
    - Contribución incremental de cada medida, supuestos aplicados y
      `data_source="simulated"`

    **Errores:** 422 si un campo no es válido o si las medidas son incompatibles
    (p. ej. `replace_equipment` junto con `improve_efficiency`, o un tipo repetido).
    """
    payload = request.model_dump()
    return _run_simulation(
        "/api/simulation/scenario",
        apply_measures,
        payload["base"],
        payload["measures"],
        payload["period_days"],
        payload["tariff_usd_kwh"],
        payload["emission_factor"],
    )


@router.post("/compare", response_model=ScenarioResult)
async def compare_scenario(request: ScenarioCompareRequest) -> dict[str, Any]:
    """
    Compara el escenario base contra un escenario alternativo explícito (Req 11.1, 11.7).

    Ambos escenarios comparten período, tarifa y factor de emisión; solo difieren en
    potencia y/o horas de operación. Si el alternativo es idéntico al base, el ahorro
    es 0.

    **Parámetros:**
    - base, alternative: `power_w` (W, > 0) y `daily_hours` (h/día, en (0, 24])
    - period_days: período simulado en días (entero > 0)
    - tariff_usd_kwh: tarifa en USD/kWh (> 0)
    - emission_factor: factor de emisión en kg CO₂/kWh (>= 0)

    **Retorna:** el mismo resultado que `/scenario`, sin medidas ni inversión, con los
    supuestos aplicados y `data_source="simulated"`.

    **Errores:** 422 si un campo no es válido.
    """
    payload = request.model_dump()
    return _run_simulation(
        "/api/simulation/compare",
        compare_states,
        payload["base"],
        payload["alternative"],
        payload["period_days"],
        payload["tariff_usd_kwh"],
        payload["emission_factor"],
    )
