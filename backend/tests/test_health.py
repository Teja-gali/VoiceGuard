"""Phase 1 smoke tests for the FastAPI app."""

from fastapi.testclient import TestClient

from app.main import create_app


def test_health_endpoint():
    """GET /api/health returns ok status."""
    client = TestClient(create_app())
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "VoiceGuard Backend"


def test_root_endpoint():
    """GET / returns service metadata including docs path."""
    client = TestClient(create_app())
    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["docs"] == "/docs"


def test_docs_is_available():
    """Swagger docs route is reachable (Phase 1 requires /docs to work)."""
    client = TestClient(create_app())
    response = client.get("/docs")
    assert response.status_code == 200
