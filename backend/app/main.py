"""
ENERGIAVIVA AI — Backend FastAPI
Motor de ingeniería energética e inteligencia artificial
"""

import math
from typing import Any

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.config import MAX_REQUEST_BYTES, get_cors_settings

# Importar routers
from app.routers import calculations, anomalies, simulation, demo, ehde, optimization, recommendations

# Mensajes genéricos de rechazo: no exponen el límite ni detalles internos.
REQUEST_TOO_LARGE_DETAIL = "El cuerpo de la solicitud supera el tamaño máximo permitido."
INVALID_CONTENT_LENGTH_DETAIL = "La cabecera Content-Length no es válida."


class RequestSizeLimitMiddleware:
    """
    Rechaza las solicitudes cuyo Content-Length supera max_bytes (Req 19.4).

    Middleware ASGI puro: decide con la cabecera, antes de leer el cuerpo, así que
    una solicitud rechazada no llega a los routers.
    - Content-Length mayor que max_bytes: 413.
    - Content-Length no numérico: 400.
    - Sin Content-Length (p. ej. Transfer-Encoding: chunked): pasa sin revisar; los
      endpoints que reciben series limitan además su longitud con MAX_READINGS.
    """

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            for name, value in scope["headers"]:
                if name.lower() != b"content-length":
                    continue
                try:
                    declared_bytes = int(value)
                except ValueError:
                    response = JSONResponse({"detail": INVALID_CONTENT_LENGTH_DETAIL}, status_code=400)
                    await response(scope, receive, send)
                    return
                if declared_bytes > self.max_bytes:
                    response = JSONResponse({"detail": REQUEST_TOO_LARGE_DETAIL}, status_code=413)
                    await response(scope, receive, send)
                    return
        await self.app(scope, receive, send)


def _finite_json(value: Any) -> Any:
    """Sustituye los float no finitos por texto ("NaN", "Infinity", "-Infinity")."""
    if isinstance(value, float) and not math.isfinite(value):
        if math.isnan(value):
            return "NaN"
        return "Infinity" if value > 0 else "-Infinity"
    if isinstance(value, dict):
        return {key: _finite_json(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_finite_json(item) for item in value]
    return value


async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    """
    422 con el mismo formato que el manejador por defecto de FastAPI ({"detail": errors}).

    El manejador por defecto falla al serializar un 'input' NaN/Infinity (JSON estricto
    no admite esos literales) y responde 500. Aquí los valores no finitos de 'input' y
    'ctx' se convierten en texto antes de responder (Req 19.1).
    """
    return JSONResponse(status_code=422, content={"detail": _finite_json(jsonable_encoder(exc.errors()))})


# Crear aplicación
app = FastAPI(
    title="ENERGIAVIVA AI Backend",
    description="Motor matemático de ingeniería energética e inteligencia artificial",
    version="1.0.0"
)
app.add_exception_handler(RequestValidationError, validation_exception_handler)

# Límite de tamaño de solicitud. Se registra ANTES que CORS porque el último
# middleware añadido queda por fuera: así CORS también pone sus cabeceras en las
# respuestas 400/413 y el navegador puede leerlas.
app.add_middleware(RequestSizeLimitMiddleware, max_bytes=MAX_REQUEST_BYTES)

# CORS por entorno (Req 19.3): orígenes desde CORS_ORIGINS (por defecto
# http://localhost:3000). get_cors_settings() nunca combina "*" con credenciales.
cors_settings = get_cors_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_settings.allow_origins,
    allow_credentials=cors_settings.allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Registrar routers
app.include_router(calculations.router, prefix="/api/calculations", tags=["calculations"])
app.include_router(anomalies.router, prefix="/api/anomalies", tags=["anomalies"])
app.include_router(simulation.router, prefix="/api/simulation", tags=["simulation"])
app.include_router(demo.router, prefix="/api/demo", tags=["demo"])
app.include_router(ehde.router, prefix="/api/ehde", tags=["ehde"])
app.include_router(optimization.router, prefix="/api/optimization", tags=["optimization"])
app.include_router(recommendations.router, prefix="/api/recommendations", tags=["recommendations"])

@app.get("/health")
def health():
    """Endpoint de salud para verificar que el servidor está operativo"""
    return {
        "status": "ok",
        "version": "1.0.0",
        "service": "ENERGIAVIVA AI Backend"
    }

@app.get("/")
def root():
    """Endpoint raíz con información de la API"""
    return {
        "name": "ENERGIAVIVA AI",
        "version": "1.0.0",
        "docs": "/docs",
        "redoc": "/redoc"
    }
