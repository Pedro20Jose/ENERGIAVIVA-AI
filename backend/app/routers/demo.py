"""
Router API del modo demo (Demo_Generator, Req 16.1, 16.4).
Endpoint: GET /api/demo/dataset?seed=<entero>&profile=<full|compact>

Devuelve el dataset sintético y reproducible de
app.services.demo_generator.generate_dataset: misma semilla y perfil ⇒ misma
respuesta. Todo el dataset es sintético (metadata.synthetic = True,
metadata.data_source = "demo") y no incluye resultados de detección: la persona
usuaria ejecuta los algoritmos (Req 16.4). La verdad fundamental viaja aparte, en
ground_truth, solo para evaluar resultados; las lecturas no llevan etiquetas
(Req 16.3).

Respuesta: response_model=DemoDataset con response_model_exclude_none=True, para
no enviar un null por cada variable opcional ausente de cada lectura. Es sin
pérdida: todos esos valores por defecto son None (ver schemas_demo.py).

Errores:
- seed o profile inválidos, o un parámetro de consulta desconocido: HTTP 422 de
  FastAPI (validación de DemoDatasetQuery, con los mismos límites que
  generate_dataset).
- Cualquier excepción del generador: HTTP 500 con un mensaje genérico; el detalle
  va solo al log del servidor (Req 19.6). Con los parámetros ya validados, un fallo
  del generador es un error del servidor, no de la petición.
- Un dataset que no cumpliera DemoDataset (validación de FastAPI al salir del
  endpoint) también termina en HTTP 500, sin detalles en la respuesta.
"""

import logging
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query

from app.models.schemas_demo import DemoDataset, DemoDatasetQuery
from app.services.demo_generator import generate_dataset

logger = logging.getLogger(__name__)

router = APIRouter()

# Mensaje del HTTP 500: genérico, sin el texto de la excepción.
DEMO_DATASET_ERROR_DETAIL = "Error interno al generar el dataset demo. Inténtelo de nuevo más tarde."


# Función síncrona (def): FastAPI la ejecuta en su pool de hilos, así la generación
# con numpy y la validación de miles de lecturas no bloquean el bucle de eventos.
@router.get("/dataset", response_model=DemoDataset, response_model_exclude_none=True)
def get_demo_dataset(query: Annotated[DemoDatasetQuery, Query()]) -> dict[str, Any]:
    """
    Devuelve un dataset demo sintético y reproducible (Req 16.1, 16.4).

    Incluye instalaciones residencial, comercial e industrial, sus equipos, lecturas
    horarias y eventos declarados, con equipos normales, variaciones legítimas,
    consumo excesivo, valores atípicos, cambios de régimen, un caso de datos
    insuficientes y distintos escenarios de eficiencia.

    **Parámetros de consulta:**
    - seed: semilla entera en [0, 2^32 - 1] (por defecto 42). Misma semilla y perfil
      ⇒ mismo dataset.
    - profile: `full` (3 semanas horarias, por defecto) o `compact` (1 semana,
      respuesta rápida).

    **Retorna:**
    - metadata: procedencia (`synthetic: true`, `data_source: "demo"`), semilla,
      perfil, período, advertencia bilingüe y recuentos
    - installations, equipment, readings, events: datos para el análisis; las
      lecturas no llevan etiquetas ni resultados de detección
    - ground_truth: verdad fundamental separada (categoría de cada reading_id), solo
      para evaluar los resultados después de ejecutar los detectores

    **Errores:** 422 si seed o profile no son válidos o si hay un parámetro de
    consulta desconocido.
    """
    try:
        return generate_dataset(query.seed, query.profile)
    except Exception as exc:
        logger.exception(
            "Error inesperado en GET /api/demo/dataset (seed=%s, profile=%s)", query.seed, query.profile
        )
        raise HTTPException(status_code=500, detail=DEMO_DATASET_ERROR_DETAIL) from exc
