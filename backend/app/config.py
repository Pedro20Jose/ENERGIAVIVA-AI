"""
Configuración del backend: límites de tamaño y orígenes CORS por entorno.

El backend no carga archivos .env (no usa python-dotenv): lee las variables del
entorno del proceso (PowerShell en local; Render las inyecta en producción).

Este módulo no importa nada de `app`, así que `main.py` y los routers pueden
importar los límites desde aquí sin import circular.
"""

import logging
import os
from typing import NamedTuple

logger = logging.getLogger(__name__)

# Máximo de lecturas por serie en los endpoints que reciben series (Req 19.4).
# Uso en esquemas Pydantic v2: Field(..., max_length=MAX_READINGS); un exceso
# responde HTTP 422.
MAX_READINGS: int = 10_000

# Tamaño máximo del cuerpo de una solicitud, en bytes (Req 19.4). main.py responde
# 413 cuando la cabecera Content-Length lo supera, ANTES de validar el cuerpo; por
# eso debe admitir una petición válida con MAX_READINGS lecturas EHDE completas:
# - Una lectura (EhdeReading, sus 14 campos) en JSON compacto ocupa ≈ 340 B con
#   números de 2 decimales y ≈ 470 B con 17 cifras significativas (lo que emite
#   JSON.stringify con valores calculados). Se toman 500 B por lectura.
# - MAX_READINGS × 500 B = 10 000 × 500 B = 5 MB, más ≈ 1 MB de margen para el
#   equipo, el contexto (hasta 500 eventos), la configuración y los pesos.
# Total: 6 MB. No cubre notas largas en todas las lecturas (hasta 500 caracteres
# cada una, ≈ 1 kB por lectura): esas peticiones reciben 413. Si cambia
# MAX_READINGS o el esquema de lectura, rehacer este cálculo.
MAX_REQUEST_BYTES: int = 6_000_000

# Orígenes CORS cuando CORS_ORIGINS no está definida o no contiene ningún origen:
# el frontend local de desarrollo.
DEFAULT_CORS_ORIGINS: tuple[str, ...] = ("http://localhost:3000",)


class CorsSettings(NamedTuple):
    """Parámetros para CORSMiddleware derivados de CORS_ORIGINS."""

    allow_origins: list[str]
    allow_credentials: bool


def get_cors_origins() -> list[str]:
    """
    Lee los orígenes CORS de la variable de entorno CORS_ORIGINS.

    La variable es una lista separada por comas: se recortan los espacios de cada
    entrada y se descartan las vacías. Si la variable no existe o no queda ningún
    origen, devuelve DEFAULT_CORS_ORIGINS. Lee el entorno en cada llamada (sin caché).

    Returns:
        Lista nueva de orígenes, p. ej. ["https://app.example.com", "http://localhost:3000"].
    """
    raw = os.environ.get("CORS_ORIGINS", "")
    origins = [origin for origin in (entry.strip() for entry in raw.split(",")) if origin]
    return origins or list(DEFAULT_CORS_ORIGINS)


def get_cors_settings() -> CorsSettings:
    """
    Calcula los parámetros de CORS sin combinar nunca "*" con credenciales (Req 19.3).

    - Solo orígenes explícitos: allow_credentials=True.
    - Si alguna entrada es "*": se permiten todos los orígenes (["*"]), se
      desactivan las credenciales y se registra una advertencia en el log.
    """
    origins = get_cors_origins()
    if "*" in origins:
        logger.warning(
            "CORS_ORIGINS contiene '*': se permiten todos los orígenes y se "
            "desactivan las credenciales. En producción, indica orígenes explícitos."
        )
        return CorsSettings(allow_origins=["*"], allow_credentials=False)
    return CorsSettings(allow_origins=origins, allow_credentials=True)
