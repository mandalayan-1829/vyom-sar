"""REST routes for Phase 1: read-only snapshot, health and WebSocket."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..utils.timeutil import to_iso, utcnow

router = APIRouter()


def _health_payload(request: Request) -> dict:
    settings = request.app.state.settings
    sim = request.app.state.simulation
    manager = request.app.state.ws_manager
    return {
        "status": "ok",
        "version": settings.version,
        "contractVersion": settings.contract_version,
        "time": to_iso(utcnow()),
        "components": {
            "database": {"status": "ok", "message": "in-memory state (no database)"},
            "receiver": {"status": "ok", "message": "simulated ground payload replica"},
            "ticker": {
                "status": "ok",
                "message": f"advancing every {settings.tick_interval_sec} s (tick {sim.tick_count})",
            },
            "websocket": {"status": "ok", "message": f"{manager.count} clients"},
            "environment": {
                "status": "ok",
                "message": f"provider: {settings.env_provider} (synthetic labels)",
            },
            "drift": {"status": "ok", "message": "synthetic leeway model"},
            "energy": {"status": "ok", "message": "synthetic energy model"},
        },
        "dataMode": "simulated",
    }


@router.get("/health")
async def health(request: Request) -> JSONResponse:
    return JSONResponse(status_code=200, content=_health_payload(request))


@router.get("/api/v1/health")
async def api_health(request: Request) -> JSONResponse:
    return JSONResponse(status_code=200, content=_health_payload(request))


@router.get("/api/v1/snapshot")
async def snapshot(request: Request) -> JSONResponse:
    current = request.app.state.simulation.snapshot
    return JSONResponse(status_code=200, content=current)


@router.get("/api/v1")
async def api_info(request: Request) -> JSONResponse:
    settings = request.app.state.settings
    return JSONResponse(
        status_code=200,
        content={
            "name": settings.app_name,
            "version": settings.version,
            "contractVersion": settings.contract_version,
            "phase": "1 read-only",
            "dataMode": "simulated",
            "endpoints": {
                "health": "/health",
                "snapshot": "/api/v1/snapshot",
                "websocket": "/ws/telemetry",
            },
            "notice": (
                "Phase 1 backend: simulated ground payload replica. No real satellite, "
                "RF receiver or hardware is used. Operator commands are not implemented yet."
            ),
        },
    )
