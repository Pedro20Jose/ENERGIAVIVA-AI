"""
Pruebas de app.config y de su uso en app.main (Req 19.3, 19.4, 2.5).
Verifica el parseo de CORS_ORIGINS, que "*" nunca vaya con credenciales, y el
límite de tamaño de solicitud (413) sin alterar los endpoints existentes.
"""

import logging

import pytest
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

from app.config import MAX_REQUEST_BYTES, get_cors_origins, get_cors_settings
from app.main import app

DEFAULT_ORIGINS = ["http://localhost:3000"]

client = TestClient(app)


def _config_warnings(caplog):
    """Advertencias registradas por el logger de app.config durante la prueba."""
    return [r for r in caplog.records if r.name == "app.config" and r.levelno == logging.WARNING]


class TestGetCorsOrigins:
    """Parseo de la variable de entorno CORS_ORIGINS"""

    def test_unset_uses_default(self, monkeypatch):
        """Sin variable: solo el frontend local de desarrollo"""
        monkeypatch.delenv("CORS_ORIGINS", raising=False)
        assert get_cors_origins() == DEFAULT_ORIGINS

    def test_comma_list_is_trimmed_and_empty_entries_dropped(self, monkeypatch):
        """Recorta espacios y descarta entradas vacías, conservando el orden"""
        monkeypatch.setenv("CORS_ORIGINS", " https://app.example.com , ,http://localhost:3000,, ")
        assert get_cors_origins() == ["https://app.example.com", "http://localhost:3000"]

    @pytest.mark.parametrize("raw", ["", " , ,, "])
    def test_blank_value_uses_default(self, monkeypatch, raw):
        """Una variable sin ningún origen equivale a no definirla"""
        monkeypatch.setenv("CORS_ORIGINS", raw)
        assert get_cors_origins() == DEFAULT_ORIGINS


class TestGetCorsSettings:
    """Credenciales solo con orígenes explícitos; nunca "*" con credenciales"""

    def test_explicit_origins_keep_credentials(self, monkeypatch, caplog):
        """Orígenes explícitos: credenciales activas y sin advertencia"""
        monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com,http://localhost:3000")
        with caplog.at_level(logging.WARNING, logger="app.config"):
            settings = get_cors_settings()
        assert settings.allow_origins == ["https://app.example.com", "http://localhost:3000"]
        assert settings.allow_credentials is True
        assert _config_warnings(caplog) == []

    @pytest.mark.parametrize("raw", ["*", "https://app.example.com, * "])
    def test_wildcard_disables_credentials_and_warns(self, monkeypatch, caplog, raw):
        """Si aparece "*": todos los orígenes, sin credenciales, con advertencia en el log"""
        monkeypatch.setenv("CORS_ORIGINS", raw)
        with caplog.at_level(logging.WARNING, logger="app.config"):
            settings = get_cors_settings()
        assert settings.allow_origins == ["*"]
        assert settings.allow_credentials is False
        assert len(_config_warnings(caplog)) == 1


class TestMainMiddleware:
    """app.main: CORS tomado de app.config y límite de tamaño de solicitud"""

    def test_cors_middleware_uses_config_and_never_wildcard_with_credentials(self):
        """El CORSMiddleware real usa get_cors_settings() y nunca combina "*" con credenciales"""
        cors = [m for m in app.user_middleware if m.cls is CORSMiddleware]
        assert len(cors) == 1
        options = cors[0].kwargs
        expected = get_cors_settings()  # mismo entorno que al importar app.main
        assert options["allow_origins"] == expected.allow_origins
        assert options["allow_credentials"] == expected.allow_credentials
        assert not ("*" in options["allow_origins"] and options["allow_credentials"])

    def test_body_over_limit_returns_413_with_generic_message(self):
        """Content-Length > MAX_REQUEST_BYTES: 413 con mensaje genérico y cabeceras CORS"""
        # Un origen permitido por la configuración activa: el 413 también debe
        # llevar cabeceras CORS para que el navegador pueda leerlo.
        origin = next((o for o in get_cors_origins() if o != "*"), "http://localhost:3000")
        response = client.post(
            "/api/anomalies/detect",
            content=b" " * (MAX_REQUEST_BYTES + 1),
            headers={"Content-Type": "application/json", "Origin": origin},
        )
        assert response.status_code == 413
        assert response.json() == {
            "detail": "El cuerpo de la solicitud supera el tamaño máximo permitido."
        }
        assert "access-control-allow-origin" in response.headers

    def test_body_at_limit_reaches_endpoint(self):
        """Content-Length == MAX_REQUEST_BYTES: la solicitud llega al endpoint sin cambios"""
        payload = b'{"power_w": 1000, "time_hours": 2}'
        body = payload + b" " * (MAX_REQUEST_BYTES - len(payload))
        response = client.post(
            "/api/calculations/energy",
            content=body,
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 200
        assert response.json()["result"] == pytest.approx(2.0)

    def test_non_numeric_content_length_returns_400(self):
        """Content-Length no numérico: 400 sin llegar al endpoint"""
        response = client.post(
            "/api/anomalies/detect",
            content=b"{}",
            headers={"Content-Type": "application/json", "Content-Length": "abc"},
        )
        assert response.status_code == 400
        assert response.json() == {"detail": "La cabecera Content-Length no es válida."}

    def test_health_and_root_unchanged(self):
        """/health y / mantienen sus respuestas"""
        health = client.get("/health")
        root = client.get("/")
        assert health.status_code == 200
        assert health.json() == {
            "status": "ok",
            "version": "1.0.0",
            "service": "ENERGIAVIVA AI Backend",
        }
        assert root.status_code == 200
        assert root.json() == {
            "name": "ENERGIAVIVA AI",
            "version": "1.0.0",
            "docs": "/docs",
            "redoc": "/redoc",
        }
