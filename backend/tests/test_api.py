"""API and WebSocket endpoint tests for Phase 1."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.config import Settings
from app.main import create_app
from app.models import SarSnapshot


@pytest.fixture()
def client():
    settings = Settings(tick_interval_sec=0.05, sim_seed=2701)
    app = create_app(settings)
    with TestClient(app) as test_client:
        yield test_client


def test_health_endpoint(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["version"]
    assert body["contractVersion"] == "0.5-draft"
    assert body["dataMode"] == "simulated"
    assert body["components"]["database"]["status"] == "ok"

    api_response = client.get("/api/v1/health")
    assert api_response.status_code == 200
    assert api_response.json()["status"] == "ok"


def test_snapshot_endpoint_returns_valid_snapshot(client):
    response = client.get("/api/v1/snapshot")
    assert response.status_code == 200
    body = response.json()
    validated = SarSnapshot.model_validate(body)
    assert validated.scenario.synthetic is True
    assert validated.receiver.mode == "simulated"
    assert response.headers["content-type"].startswith("application/json")


def test_cors_allows_configured_origin(client):
    response = client.get("/api/v1/snapshot", headers={"Origin": "http://localhost:5173"})
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_unknown_route_uses_error_envelope(client):
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    body = response.json()
    assert "error" in body
    assert body["error"]["code"] == "NOT_FOUND"
    assert isinstance(body["error"]["message"], str) and body["error"]["message"]
    assert body["error"]["requestId"].startswith("req-")


def test_websocket_sends_snapshot_envelopes_and_ticks(client):
    frames = []
    with client.websocket_connect("/ws/telemetry", headers={"Origin": "http://localhost:5173"}) as ws:
        first = ws.receive_json()
        frames.append(first)
        second = ws.receive_json()
        frames.append(second)
        third = ws.receive_json()
        frames.append(third)
    for frame in frames:
        assert frame["type"] == "snapshot"
        SarSnapshot.model_validate(frame["snapshot"])
    ticks = [frame["snapshot"]["tick"] for frame in frames]
    assert ticks == sorted(ticks)
    assert ticks[-1] > ticks[0]
    stamps = [frame["snapshot"]["generatedAt"] for frame in frames]
    assert stamps[0] != stamps[-1]


def test_websocket_rejects_disallowed_origin(client):
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect(
            "/ws/telemetry", headers={"Origin": "http://evil.example.com"}
        ):
            pass
    assert exc_info.value.code == 1008


def test_snapshot_endpoint_ticks_update(client):
    first = client.get("/api/v1/snapshot").json()
    # Wait for at least one tick (tick interval is 0.05 s in tests).
    import time

    deadline = time.time() + 2.0
    second = first
    while time.time() < deadline and second["tick"] == first["tick"]:
        time.sleep(0.05)
        second = client.get("/api/v1/snapshot").json()
    assert second["tick"] > first["tick"]
    assert second["generatedAt"] != first["generatedAt"]
    SarSnapshot.model_validate(second)
