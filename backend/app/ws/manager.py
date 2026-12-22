"""WebSocket connection registry and snapshot broadcast."""

from __future__ import annotations

import asyncio
import json

from fastapi import WebSocket


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    @property
    def count(self) -> int:
        return len(self._connections)

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections.add(websocket)

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections.discard(websocket)

    async def send_text(self, websocket: WebSocket, text: str) -> None:
        await websocket.send_text(text)

    async def broadcast_text(self, text: str) -> None:
        async with self._lock:
            targets = list(self._connections)
        if not targets:
            return
        results = await asyncio.gather(
            *(self._safe_send(ws, text) for ws in targets), return_exceptions=True
        )
        dead = [ws for ws, result in zip(targets, results) if result is False]
        if dead:
            async with self._lock:
                for ws in dead:
                    self._connections.discard(ws)

    async def _safe_send(self, websocket: WebSocket, text: str) -> bool:
        try:
            await websocket.send_text(text)
            return True
        except Exception:
            return False


def snapshot_envelope(snapshot: dict) -> str:
    return json.dumps({"type": "snapshot", "snapshot": snapshot}, separators=(",", ":"))
