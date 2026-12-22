"""FastAPI application entry point for the VYOM-SAR backend (Phase 1)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .api.routes import router
from .config import Settings, load_settings
from .errors import register_error_handlers
from .services.state import SimulationState
from .ws.manager import ConnectionManager, snapshot_envelope

logger = logging.getLogger("vyom.main")


def _origin_allowed(origin: str | None, allowed: list[str]) -> bool:
    if origin is None or origin == "":
        # Non-browser clients (tests, curl, server-to-server) do not send Origin.
        return True
    if "*" in allowed:
        return True
    normalized = origin.rstrip("/")
    return normalized in allowed


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = settings
        app.state.ws_manager = ConnectionManager()
        app.state.simulation = SimulationState(settings)
        app.state.ticker_task = asyncio.create_task(_ticker_loop(app))
        logger.info(
            "VYOM-SAR backend started. tick=%.2fs origins=%s",
            settings.tick_interval_sec,
            settings.cors_origins,
        )
        try:
            yield
        finally:
            task = app.state.ticker_task
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    app = FastAPI(
        title=settings.app_name,
        version=settings.version,
        description=(
            "Read-only Phase 1 backend for VYOM-SAR. Returns a simulated SarSnapshot over REST "
            "and WebSocket. Operator commands are not implemented yet."
        ),
        lifespan=lifespan,
    )

    allow_origins = settings.cors_origins
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins,
        allow_credentials=False,
        allow_methods=["GET", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
    )

    register_error_handlers(app)
    app.include_router(router)

    @app.websocket("/ws/telemetry")
    async def telemetry(websocket: WebSocket) -> None:
        manager: ConnectionManager = app.state.ws_manager
        origin = websocket.headers.get("origin")
        if not _origin_allowed(origin, settings.ws_allowed_origins):
            await websocket.close(code=1008)
            return
        await manager.connect(websocket)
        try:
            envelope = snapshot_envelope(app.state.simulation.snapshot)
            await manager.send_text(websocket, envelope)
            while True:
                # The current frontend sends no application messages. Keep the
                # connection open and detect client close.
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass
        except Exception:
            logger.exception("WebSocket connection error")
        finally:
            await manager.disconnect(websocket)

    return app


async def _ticker_loop(app: FastAPI) -> None:
    settings: Settings = app.state.settings
    state: SimulationState = app.state.simulation
    manager: ConnectionManager = app.state.ws_manager
    while True:
        try:
            await asyncio.sleep(settings.tick_interval_sec)
            await asyncio.to_thread(state.advance)
            await manager.broadcast_text(snapshot_envelope(state.snapshot))
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Simulation tick failed; previous snapshot kept")


app = create_app()
