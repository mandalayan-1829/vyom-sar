# VYOM-SAR Backend (Phase 1)

FastAPI backend for **VYOM-SAR — LEO Satellite-Based Maritime Search & Rescue System**.

This is **Phase 1: read-only**. It seeds the existing frontend demonstration scenario in Python,
advances it every 2 seconds, and serves it in the exact `SarSnapshot` shape the frontend expects.

> **Simulated data notice.** No real satellite, RF receiver, weather feed or hardware is used.
> `scenario.synthetic = true`, `receiver.mode = "simulated"` and every rescue asset has
> `simulated = true`. The environment provider is synthetic and clearly labelled.

Phase 1 does **not** implement operator commands (`POST`/`DELETE`/`PATCH`). Those belong to Phase 2.

## Requirements

- Python 3.12 (the Docker image uses `python:3.12-slim`; Python 3.11+ also works locally)
- Docker (optional)

## Run locally without Docker

```bash
cd backend
python -m venv .venv
# Windows Git Bash:
source .venv/Scripts/activate
# Linux/macOS:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Health and component status |
| GET | `/api/v1/health` | Same health response under the API prefix |
| GET | `/api/v1/snapshot` | Current `SarSnapshot` JSON |
| WS | `/ws/telemetry` | Sends `{"type":"snapshot","snapshot":...}` on connect and every 2 s |

Run tests:

```bash
pip install -r requirements-dev.txt
pytest
```

The snapshot tests also call Node (`node --experimental-strip-types`) to run the frontend's real
`validateSnapshot` from `frontend/src/services/liveContract.ts`. If Node is not installed, that
one check is skipped and reported as skipped.

## Run with Docker

```bash
cd backend
docker build -t vyom-sar-backend .
docker run --rm -p 8000:8000 --env-file .env.example vyom-sar-backend
```

Then open `http://127.0.0.1:8000/health` or `http://127.0.0.1:8000/api/v1/snapshot`.
The image is portable to container hosts that support WebSockets. The container listens on
`${PORT:-8000}` and binds to `0.0.0.0`, so it works on Render and similar hosts.

> Docker build and container run have **not** been verified in this environment because the local
> Docker daemon was not running. Verify them before deployment if possible.

## Deploy on Render

Render can use the repository `render.yaml` Blueprint, or you can create a Web Service manually.

Manual Web Service settings:

| Setting | Value |
| --- | --- |
| Runtime | Docker |
| Root directory | `backend` |
| Dockerfile path | `Dockerfile` |
| Docker build context | `backend` |
| Health check path | `/health` |
| Start command | The image `CMD` runs `uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}` |

If the host runs Python directly instead of Docker, use this start command:

```bash
uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

Render sets `PORT` automatically. The app does not require a database or any secrets.

Production environment variables to set in the Render dashboard:

| Variable | Value |
| --- | --- |
| `CORS_ORIGINS` | Your deployed frontend origin, for example `https://vyom-sar.onrender.com` |
| `WS_ALLOWED_ORIGINS` | Same frontend origin (for the WebSocket Origin check) |
| `TICK_INTERVAL_SEC` | `2` (optional) |
| `ENV_PROVIDER` | `synthetic` (only supported value in Phase 1) |
| `SIM_SEED` | `2701` (optional, `0` for random) |

Notes for Render:

- WebSockets are supported. The frontend must use `wss://<service>.onrender.com/ws/telemetry`
  and `https://<service>.onrender.com/api/v1`.
- Do **not** set `CORS_ORIGINS` or `WS_ALLOWED_ORIGINS` to `*` in production. List the exact
  frontend origin(s), comma-separated, with no trailing slash.
- Render sends `HEAD`/`GET` health checks. `GET /health` returns HTTP 200 with JSON.
- State is in memory. A restart or redeploy resets the scenario.
- Check `/health` and `/api/v1/snapshot` after the first deploy.

## Connect the existing frontend

The frontend in live mode already calls `GET {apiBaseUrl}/snapshot` and connects to `{wsUrl}`
with no code changes. Run the backend on port 8000, then in the frontend open
**System Settings → Backend API configuration**:

- Data mode: **Live backend**
- API base URL: `http://localhost:8000/api/v1`
- WebSocket URL: `ws://localhost:8000/ws/telemetry`
- Timeout: `8000` ms (default)

Save. The top banner shows the live connection state. All pages render backend snapshot data.
Stop the backend and the UI shows an error/disconnected state without simulated fallback.

## Environment variables

Copy `.env.example` to `.env` if you need to change defaults. Do not commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | Bind port (used by Docker CMD) |
| `TICK_INTERVAL_SEC` | `2` | Seconds between ticks and WebSocket broadcasts |
| `CORS_ORIGINS` | local dev origins (5173, 5174, 4173) | Comma-separated browser origins allowed by CORS. Set the deployed frontend origin in production. |
| `WS_ALLOWED_ORIGINS` | same as `CORS_ORIGINS` | Origins allowed by the WebSocket Origin check (`*` allows all) |
| `ENV_PROVIDER` | `synthetic` | Environment data provider name |
| `SIM_SEED` | `2701` | Simulation RNG seed, `0` for random |

## Project structure

```text
backend/
  app/
    main.py            FastAPI app, CORS, lifespan ticker, WebSocket route
    config.py          Environment settings
    errors.py          Contract error envelope handlers
    models.py          Pydantic v2 models matching frontend/src/types/index.ts
    api/routes.py      /health and /api/v1/snapshot
    ws/manager.py      WebSocket connection registry and broadcast
    providers/
      environment.py   EnvironmentalDataProvider interface + synthetic provider
    services/
      scenario.py      Seed demonstration scenario (port of frontend scenario.ts)
      simulation.py    Simulation tick (port of advanceSnapshot)
      state.py         In-memory state with schema validation
    utils/
      geo.py, drift.py, estimation.py, rescue.py, energy.py, power.py,
      numbers.py, timeutil.py
  scripts/
    validate_frontend.mjs  Runs the frontend's real validateSnapshot on JSON from stdin
  tests/
    test_snapshot_contract.py
    test_api.py
  Dockerfile
  .dockerignore
  .env.example
  requirements.txt
  requirements-dev.txt
render.yaml            Render Blueprint (Docker web service)
```

## How data matches the frontend

- **One contract:** the whole `SarSnapshot` object is returned by REST and sent as a WebSocket
  snapshot envelope. The frontend validator accepts raw snapshots and
  `{"type":"snapshot","snapshot":...}` frames. The backend uses the envelope on WebSocket.
- **Exact field names:** Pydantic models use the same camelCase names as
  `frontend/src/types/index.ts`. Unknown fields are forbidden (`extra="forbid"`).
- **Timestamps:** UTC ISO-8601 with milliseconds and `Z`.
- **Required arrays:** always present, even when empty.
- **Power and energy:** `power` (legacy) and `energy` are built from the same beacon state.
- **RF series:** both `rfStrengthSeries` (primary beacon) and `rfStrengthByBeacon` (all beacons)
  are sent.
- **Top-level waveform and decoded messages:** represent the primary confirmed distress signal.
- **Deduplication:** each tick has a new `generatedAt` and a strictly increasing `tick`.
- **Stale threshold:** snapshots arrive every 2 seconds, below the frontend stale threshold
  (15 seconds by default).
- **Error envelope:** non-2xx responses return
  `{"error": {"code", "message", "details"?, "requestId"}}` and include `error.message` for the
  frontend.
- **No auth in Phase 1:** no bearer token is required. CORS and WebSocket Origin checks are set
  from configuration.

## Phase 1 limitations

- Read-only: no operator commands, no `POST`/`DELETE`/`PATCH` endpoints.
- In-memory state only: a process restart resets the scenario and history.
- Simulated labels are used everywhere. The backend does not claim real hardware or satellite data.
- The environment provider is synthetic. It implements an interface that can later be replaced by
  cleaned historical datasets or real-time providers.
- The simulation tick ports the frontend logic. Some randomness (signal jitter, CRC outcomes) uses
  a local RNG, so exact values after a tick can differ from a browser simulation run.
