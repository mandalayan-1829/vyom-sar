# VYOM-SAR Frontend Integration Guide

**Phase 5 draft — backend not yet available.**
**Companion document:** [`docs/API_CONTRACT.md`](./API_CONTRACT.md) (DRAFT, needs Ayan's review).
**Applies to:** `frontend/` on branch `frontend-kavyya`.

> This guide explains how the frontend is structured, how to run it locally, how to connect a backend safely, and what still needs agreement. No real backend, satellite link or RF receiver exists in this build. Simulation mode is the default and works without a backend.

---

## 1. Architecture

```
React pages (Mission Control, Tracking, Signal, Drift, Rescue, Power, Settings)
        │  read state / call actions through useApp()
        ▼
AppContext (src/context/AppContext.tsx)
  • shared SarSnapshot, loading/error state, connection status, action notices
  • mode switching between simulation and live backend
  • simulation ticker (simulation mode only)
        │  calls SarDataService methods
        ▼
SarDataService boundary (src/services/sarService.ts)
  ├─ SimulatedSarService
  │    createInitialSnapshot() from src/data/scenario.ts
  │    advanceSnapshot() from src/services/simulation.ts every 2 s (speed-scaled)
  │    local operator commands (SOS, confirm, drift what-if, missions, energy)
  │    never calls the network
  └─ LiveSarService
       GET {apiBaseUrl}/snapshot          → validated SarSnapshot
       WS  {wsUrl}                        → validated snapshot frames + event envelopes
       connection states, timeout, backoff, cleanup, deduplication
       no simulated fallback, no invented live commands
        │
        ▼
Backend (to be built by Ayan; NOT included)
  REST API + WebSocket + database/receiver/decoder/drift/energy services
```

Supporting modules:

| File | Role |
| --- | --- |
| `src/services/liveContract.ts` | Runtime validation for snapshots, realtime event envelopes and REST/WS URLs. |
| `src/types/index.ts` | Shared TypeScript interfaces and `ConnectionStatus`, `RealtimeEventEnvelope`. |
| `src/config/settings.ts` | Environment defaults, settings validation and `localStorage` persistence. |
| `src/context/AppContext.tsx` | Mode separation, load/reload flow, live notices, connection state. |
| `src/components/layout/AppLayout.tsx` | Live status banner, unsupported-action notice, truthful footer text. |
| `src/pages/SystemSettings.tsx` | Backend URL, timeout and mode configuration. |
| `scripts/test-math.mjs` | Phase 2–4 simulation, drift, mission and energy checks. |
| `scripts/test-integration.mjs` | Phase 5 live-readiness checks with local test doubles. |

### Source of truth

`SarSnapshot` is the single state contract. Pages do not hard-code live telemetry; they read `snapshot` from context. Live snapshots replace the whole snapshot. Simulation and live data are never mixed.

---

## 2. Environment variables

Copy `.env.example` to `.env` and edit values. Do not commit `.env` or real secrets.

| Variable | Purpose | Default | Notes |
| --- | --- | --- | --- |
| `VITE_DATA_MODE` | Default data mode when no saved settings exist | `simulated` | Set `live` only when a backend is ready. Saved System Settings override env defaults. |
| `VITE_API_BASE_URL` | REST API base URL | `http://localhost:8000/api/v1` | Must use `http://` or `https://`. LiveSarService appends `/snapshot`. |
| `VITE_WS_URL` | WebSocket telemetry URL | `ws://localhost:8000/ws/telemetry` | Must use `ws://` or `wss://`. Use `wss://` when the page is HTTPS. |
| `VITE_CONNECT_TIMEOUT_MS` | REST and WebSocket open timeout | `8000` | Valid range 1000–60000 ms in Settings. Lower values retry sooner but fail more easily on slow networks. |
| `VITE_GROUND_STATION_ID` | Station label default | `GS-REPLICA-01` | Display/seed value; not an auth credential. |

Rules:

- All `VITE_` values are compiled into the browser bundle. **Never put backend secrets, database passwords or private API tokens in `.env` for Vite.**
- The optional API key in System Settings stays in memory only and is sent as `Authorization: Bearer <token>`. It is not saved to `localStorage`.
- `localStorage` saved settings override environment defaults. Use **Reset to defaults** in System Settings to return to env/default values.
- Changing mode or live backend URLs in System Settings reloads the live service and clears the old snapshot. It does not copy simulated data into live mode.
- `backend.pollingSec` exists in settings/type as a reserved field only. **Polling fallback is not implemented.**

---

## 3. Local development

Requirements: Node.js 20+ and npm (this workspace used Node 24).

```bash
cd frontend
npm install
npm run dev          # Vite; default http://127.0.0.1:5173
npm run typecheck    # TypeScript strict check
npm run test:math    # Phase 2–4 checks + Phase 5 local-double readiness checks
npm run build        # Typecheck + production build into dist/
npm run preview      # Serve dist/ at http://127.0.0.1:4173
```

- `vite.config.ts` binds `127.0.0.1:5173`. If port 5173 is busy, Vite selects the next free port (the Phase 5 verification session used `http://127.0.0.1:5174/`).
- Simulation mode is the default and needs no backend, database or network service. All pages, ticker, controls and exports work locally.
- Copy `.env.example` to `.env` only when you need different defaults.
- The CesiumJS page (`/tracking`) loads large static assets from `/cesium`. Production builds copy them with `vite-plugin-static-copy`.

### Build for a backend origin

For a deployed frontend, set variables at build time:

```bash
VITE_DATA_MODE=live \
VITE_API_BASE_URL=https://api.example.org/api/v1 \
VITE_WS_URL=wss://api.example.org/ws/telemetry \
VITE_CONNECT_TIMEOUT_MS=8000 \
npm run build
```

Then serve `dist/` over HTTPS. Do not deploy with `ws://` from an `https://` page; browsers will block it as mixed content.

---

## 4. Connecting the backend

### 4.1 Current implemented live path

Today `LiveSarService` only knows these existing contracts:

1. **`GET {apiBaseUrl}/snapshot`** → returns one `SarSnapshot`.
   - Sends `Authorization: Bearer <apiKey>` only when an API key is set.
   - Requires HTTP 2xx JSON. Reads backend error text from `error.message`, `message`, or string `error` when available.
   - Timeout: `backend.connectTimeoutMs` (default 8000 ms) via `AbortController`.
   - Validates JSON shape with `validateSnapshot()`.
2. **WebSocket `{wsUrl}`** → accepts:
   - raw `SarSnapshot` frame,
   - `{ "type": "snapshot", "snapshot": … }`,
   - realtime event envelope `{ eventId, type, timestamp, sequence?, source?, payload }`.
   - Event envelopes are validated, deduplicated and delivered to the optional event callback, but **not yet reduced into the snapshot UI state**. Snapshot frames update the UI.

No other backend call exists in frontend code. All other operations in `API_CONTRACT.md` are proposals. Live operator commands throw a clear message that names the proposed contract file, and the UI shows a dismissible notice.

### 4.2 Steps to connect a real backend

1. Wait for Ayan to approve `docs/API_CONTRACT.md` and implement at least `GET /snapshot` and the WebSocket feed.
2. Start the backend locally (for example on `http://localhost:8000`; exact command belongs to the backend repo).
3. In the frontend, open **System Settings → Future backend API configuration**:
   - choose **Live backend**,
   - enter API base URL and WebSocket URL,
   - set connection timeout (1000–60000 ms),
   - optionally enter an API key (memory only),
   - save.
4. Or set `VITE_DATA_MODE`, `VITE_API_BASE_URL`, `VITE_WS_URL` and clear saved settings / reset to defaults.
5. Confirm:
   - the top banner says the live connection state,
   - the snapshot loads from reset (reload) or live WS,
   - there are no browser console errors,
   - stopping the backend changes the state to error/disconnected without showing simulated data,
   - returning to **Simulation mode** restores local controls and local data.

### 4.3 Connection states

| State | Shown when | UI behaviour |
| --- | --- | --- |
| `simulated` | Local replica selected | Normal simulation controls; badge says Simulation mode. |
| `disconnected` | Before first live connect, after cleanup, or clean close | Live mode banner; reload/retry available; no simulated fallback. |
| `connecting` | REST load or WS handshake in progress | Live connecting badge; controls that need live data stay disabled. |
| `connected` | Valid REST snapshot loaded or WS socket open | Live backend data badge; no satellite-link claim. |
| `stale` | Connected WS but no accepted snapshot/event within `max(15000 ms, 2 × timeout)` | Amber stale badge/banner; last snapshot remains; new snapshot clears stale. |
| `error` | REST failure/timeout, invalid data, WS open timeout or socket error | Error badge/message; reconnect if WS; retry available. |

A valid live session can show **connected** while the WS is open, or **stale** if data stops. `GET /snapshot` failure sets **error** and does not substitute simulation data.

### 4.4 Timeout, reconnect and cleanup

- REST fetch: aborts after `connectTimeoutMs`.
- WebSocket open: closes a socket stuck in `CONNECTING` after `connectTimeoutMs` and schedules retry.
- Disconnect/error retry: exponential backoff, default base 1000 ms, max 15000 ms.
- Invalid REST or WS URL: immediate error, no retry loop.
- Unsubscribe / mode switch / settings change: closes socket, removes handlers, clears connect timeout, reconnect timer and stale timer.
- Recent snapshot cache: 32 `(generatedAt, tick)` keys. Recent event ID cache: 512 IDs. Search is bounded, so old duplicates beyond the cache are not detected.

### 4.5 Error handling contract

| Failure | Expected frontend behaviour |
| --- | --- |
| Invalid backend URL scheme | Error state with message naming allowed schemes. |
| Unreachable backend / connection refused | Error state with "Cannot reach the backend…" message. No simulated fallback. |
| Request timeout | Error state: request timed out after N ms. |
| Non-2xx response | Error includes HTTP status and backend error text when present. |
| Invalid JSON | Error: backend returned invalid JSON. |
| Valid JSON but invalid snapshot | Error names the validation path, e.g. `beacons[0].batteryPercent`. |
| Invalid WS frame | Message shown; valid socket stays open if possible. |
| Malformed event envelope | Rejected; socket stays open. |
| Repeated/duplicate snapshot or event | Silently ignored. |

---

## 5. CORS and network requirements

The frontend runs in a browser on a different origin from the backend during development and usually in production. The backend must set CORS headers.

### Required for REST

- Allow origin: exact frontend origins, for example:
  - `http://127.0.0.1:5173`
  - `http://127.0.0.1:5174` (or the actual dev port)
  - production frontend origin
- Allow methods: `GET, POST, PATCH, DELETE, OPTIONS` as endpoints are added.
- Allow headers: `Content-Type, Authorization`.
- Handle `OPTIONS` preflight with `204` or `200` and no auth requirement for preflight.
- Expose headers only if needed (for example `X-Request-Id`).
- Do not use wildcard `*` for allowed origins together with credentials. The frontend currently does not send cookies; it uses bearer headers only.
- Do not enable credentials unless a cookie-based auth contract is agreed later.

Example (framework-neutral intent):

```
Access-Control-Allow-Origin: http://127.0.0.1:5173
Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization
Vary: Origin
```

### WebSocket

- Browser WebSocket handshakes are not subject to normal CORS preflight, but servers should validate the `Origin` header and reject unknown origins.
- Browser WebSocket cannot set an `Authorization` header from native `WebSocket`. Agree an auth method with Ayan: short-lived query ticket, subprotocol, or first auth message. The current frontend opens `new WebSocket(wsUrl)` with no additional headers.
- Use `wss://` in production. If TLS terminates at a proxy, configure WebSocket upgrade forwarding.
- Proxies must not buffer or time out long-lived WebSocket connections too early. Document idle timeout.

### Local reverse proxy option

If split origins are a problem in development, run a dev proxy or serve the built frontend behind the same origin as the API. This is a deployment choice, not implemented in `vite.config.ts` today.

---

## 6. Data-flow diagram

```
┌──────────────────────────────┐
│  Simulation mode (default)   │
│  scenario.ts + simulation.ts │
│  2 s ticker, local commands  │
└──────────────┬───────────────┘
               │ snapshot + connection=simulated
               ▼
        ┌─────────────────────────────┐
        │ AppContext shared state     │
        │ snapshot, settings,         │
        │ connection, actionNotice    │
        └──────────────┬──────────────┘
                       │ useApp()
                       ▼
               React pages / components
                       ▲
                       │ snapshot + connection events
┌──────────────────────┴───────┐
│  Live mode                   │
│  LiveSarService              │
│  REST GET /snapshot ─────────┼──▶ Backend REST (proposed/implemented expectation)
│  WS {wsUrl} snapshots/events ┼──▶ Backend WebSocket (proposed/implemented expectation)
│  validate + dedupe + states  │
│  no simulated fallback       │
└──────────────────────────────┘

Mode switch:
  simulation → live : clear snapshot, load REST snapshot, open WS
  live → simulation : cancel WS/timers, clear live snapshot, load local scenario
```

---

## 7. Service method mapping

`SarDataService` is the boundary between UI and data source. Live mode currently implements only the read paths marked "implemented". Everything else is proposed for Ayan and is disabled/blocked in live mode.

| UI action / service method | Simulation implementation | Live status | Proposed contract |
| --- | --- | --- | --- |
| Load snapshot `fetchSnapshot()` | Local scenario snapshot | **Implemented** — `GET /snapshot` | §4 OP-01 |
| Initial push `subscribe()` | Local ticker via context | **Implemented** — WS snapshot frames | §6 |
| Realtime events `subscribe(..., onEvent)` | Not used | **Implemented validation/dedupe only**; no UI reducer yet | §6.4 |
| Connection status `getConnectionStatus()` | `simulated` | **Implemented** | §4.3 |
| Tick advance `advance()` | `advanceSnapshot()` pure function | No-op in live mode | — |
| Simulate SOS `activateStandbySos()` | Local command | **Blocked with message** | OP-05 |
| Decode & confirm `decodeAndConfirmSignal()` | Local command | **Blocked with message** | OP-12 |
| Drift what-if `applyDriftInputs()` | Local command | **Blocked with message** | OP-17 |
| Assign asset `assignRescueAsset()` | Local command | **Blocked with message** | OP-26 |
| Release asset `unassignRescueAsset()` | Local command | **Blocked with message** | OP-27 |
| Dispatch `dispatchMission()` | Local command | **Blocked with message** | OP-28 |
| Confirm rescue `confirmRescue()` | Local command | **Blocked with message** | OP-29 |
| Resolve mission `resolveMission()` | Local command | **Blocked with message** | OP-30 |
| Reset / reload `resetScenario()` | Restore local scenario | Clears and reloads live snapshot | OP-01 |
| Energy config / settings | Local values in `AppSettings.energy` | Controls disabled in live mode | OP-33 / OP-34 |
| Vessel detail / list | From snapshot | Snapshot only today | OP-06, OP-07 |
| Velocity estimate | Computed in browser from observations | Computed/displayed from snapshot observations | OP-08 |
| Receiver status | Snapshot replica status | Snapshot `receiver` only | OP-09 |
| Signals / RF log / decoded messages | Snapshot fields | Snapshot fields only | OP-10, OP-11, OP-12, OP-13, OP-14 |
| Observations | Snapshot field | Snapshot field only | OP-15 |
| Drift forecast | Local model | Snapshot `driftPredictions` only | OP-16 |
| Search area | Local drift/uncertainty model | Snapshot drift point / mission radius | OP-18 |
| Environment | Synthetic/manual local values | Snapshot `environment` only | OP-19, OP-20 |
| Missions / mission detail | Snapshot fields | Snapshot `missions` only | OP-21, OP-22 |
| Mission summary | Generated locally and stored on mission | Snapshot mission `summary` only | OP-23 |
| Rescue assets | Snapshot local assets | Snapshot `rescueAssets` only | OP-24, OP-25 |
| Energy telemetry / controller / comparison | Local model (`src/utils/energy.ts`) | Rendered from snapshot `energy` when backend sends it; otherwise unavailable notice | OP-31, OP-32, OP-33, OP-34, OP-35 |
| Notifications | Local snapshot items | Snapshot `notifications` only | OP-36 |
| Health check | Not needed | Not called | OP-02 |

**Key separation rule:** in live mode, if the backend does not send energy/drift/etc. data, the UI must say it is unavailable. It must not run the synthetic model to fill live gaps. Simulation controls are disabled in live mode, and switching modes clears old data.

---

## 8. Expected backend modules

These are the backend components implied by the contract. Names are suggestions for planning, not required code names.

| Module | Responsibility | Contract areas |
| --- | --- | --- |
| API gateway / auth | REST routing, bearer auth, CORS, rate limits, error envelope | All; OP-02 health |
| Snapshot builder | Assemble consistent `SarSnapshot` from current state; assign `tick`, `generatedAt` | OP-01 |
| Vessel registry | Vessel records, tracking state, observation ingestion | OP-06, OP-07, OP-15 |
| Beacon registry | Beacon metadata, status/mode, activation command | OP-03, OP-04, OP-05 |
| Receiver/ingest service | Receive decoded frames from receiver/payload pipeline, packet counters, RF burst log | OP-09, OP-13 |
| Signal decoder | Decode beacon payload, CRC/test flag, create signals, confirm/false-alarm | OP-10, OP-11, OP-12, OP-14 |
| Observation/estimation | Store positions, validate plausibility, compute velocity estimate and uncertainty | OP-08, OP-15 |
| Environment service | Real weather/current provider or clearly labelled manual override; source labels | OP-19, OP-20 |
| Drift service | Drift forecast and search-area ellipse/uncertainty; recalculate on demand | OP-16, OP-17, OP-18 |
| Mission service | Mission lifecycle, assignment, dispatch, rescue confirmation, resolution, summaries | OP-21, OP-22, OP-23, OP-26–OP-30 |
| Asset registry | Rescue asset fleet, availability, range checks, position/status | OP-24, OP-25 |
| Energy service | Battery model/telemetry, adaptive controller state, fixed-vs-adaptive comparison, config | OP-31–OP-35 |
| Notification service | Operator notifications and feed | OP-36 |
| WebSocket fan-out | Push snapshots and realtime events; sequence, reconnect snapshot on connect | §6 |
| Persistence | Store missions, timeline, energy history, observations; preserve history after resolution | All write paths |

Frontend-owned responsibilities today: rendering, local validation, deduplication, connection state, UI notices, simulation mode, browser-side display calculations. Backend must be authoritative for live persistence and operator command effects.

---

## 9. Integration checklist

### Contract and design
- [ ] Ayan reviews and approves `docs/API_CONTRACT.md`; agree contract version and changelog process.
- [ ] Confirm base URL/version prefix and whether OpenAPI export is available.
- [ ] Agree auth model for REST and WebSocket; no secrets in frontend bundles.
- [ ] Agree data truth labels (`scenario.synthetic`, `receiver.mode`, `asset.simulated`, energy source labels).
- [ ] Agree which proposed endpoints are in scope for the next phase.

### Read path readiness
- [ ] `GET /snapshot` returns a complete valid `SarSnapshot`; empty arrays are sent, not omitted.
- [ ] Timestamps are UTC ISO-8601; numbers are finite; coordinates are valid WGS84.
- [ ] `power` and `energy` are consistent or one is explicitly omitted with UI notice.
- [ ] WebSocket sends a snapshot on connect and on resync.
- [ ] WebSocket frame format matches raw snapshot, snapshot envelope, or approved event envelope.
- [ ] CORS allows the frontend origin, `Authorization` and `Content-Type`, and handles `OPTIONS`.
- [ ] HTTPS/WSS deployment avoids mixed content.

### Behaviour under failure
- [ ] Bad URL scheme rejected with clear message and no retry loop.
- [ ] Unreachable backend shows error state; no synthetic fallback.
- [ ] Malformed JSON / invalid snapshot shows validation path.
- [ ] REST timeout obeys configured timeout.
- [ ] WS close/error reconnects with backoff; cleanup stops timers after mode switch/unmount.
- [ ] Stale data threshold agreed and visible.
- [ ] Duplicate snapshot/event behaviour agreed within bounded caches.

### Mode separation and commands
- [ ] Simulation mode still works with no backend at all (regression check).
- [ ] Live mode disables simulation controls and shows clear unsupported-command messages.
- [ ] Switching mode clears previous snapshot; simulation settings are not applied to live data.
- [ ] Live snapshot is not replaced with scenario data on any error.
- [ ] Command endpoints (SOS, confirm, drift what-if, assign/release, dispatch, confirm rescue, resolve, energy config) are agreed before enabling in live mode.
- [ ] Idempotency and conflict (`409`) rules implemented for commands.

### Verification
- [ ] `npm run typecheck`, `npm run test:math`, `npm run build` pass after final backend integration.
- [ ] Local test doubles pass (these do not prove real backend compatibility).
- [ ] Integration test with Ayan's real backend covers load, live updates, disconnect/reconnect, mode switch and at least one command after approval.
- [ ] Operator sees truthful live-receiver wording (no "live satellite" claim unless a real link exists).

---

## 10. Known limitations of Phase 5

- **No real backend exists yet.** Live mode is adapter-ready and validated, but end-to-end compatibility with Ayan's backend is untested.
- **Tests use local test doubles.** `scripts/test-integration.mjs` uses a local Node HTTP server and a fake WebSocket. Passing tests show frontend behaviour, not backend compatibility.
- **Event envelopes are not reduced into UI state.** The UI updates from full snapshot frames. Until a reducer is built, backend events alone will not update displayed vessels/missions/energy.
- **No polling fallback.** `backend.pollingSec` is reserved only.
- **No WebSocket heartbeat or replay/resume.** Stale detection is timer-based; there is no sequence-gap detection or missed-event replay.
- **No auth UI beyond an in-memory API key.** No user accounts, roles, audit UI or refresh tokens.
- **Live operator commands are disabled.** Commands show a notice with proposed endpoint references.
- **Live energy, drift, velocity and search-area data depend on backend snapshot values.** No synthetic model runs to fill gaps in live mode. Some live snapshot fields (such as `receiver.mode: "live"` and `asset.simulated: false`) are allowed by the widened types but no backend has produced them yet.
- **Browser WebSocket cannot set Authorization headers.** Auth mechanism is an open design question.
- **The Cesium globe is display-only.** No real satellite link, TLE/SGP4 pass prediction or ground-station hardware telemetry is connected.
- **Rendering was not validated against real backend data.** Only local doubles and simulation-mode checks were run.

---

## 11. Questions for Ayan

1. What is the exact REST base path and version? Can you share OpenAPI/Swagger or a typed schema?
2. Is authentication required for the demo? How should the browser WebSocket authenticate (ticket query, subprotocol, first message)?
3. Which endpoints are ready first: `GET /snapshot` and WS only, or some commands too?
4. Should the snapshot always be complete, or can arrays be omitted when empty? (Frontend validation requires required arrays, even empty.)
5. Should `power` (legacy) and `energy` both be sent? Which one is authoritative?
6. What should `scenario.synthetic` and `receiver.mode` be for real vs replay data?
7. Should the WebSocket send full snapshots only at first, with event envelopes added later?
8. Do you want event envelopes reduced on the frontend, or should the backend push fresh snapshots after important changes?
9. What are the exact mission lifecycle rules for confirm rescue and resolve? The current simulation requires `searching` → `rescue-confirmed` → `resolved`.
10. What are the valid ranges for manual drift/environment overrides and energy config in live mode?
11. Which energy values can real hardware/backend supply, and which are model estimates? We must label them truthfully.
12. What are the allowed CORS origins during development and production?
13. What is the WebSocket idle timeout and expected reconnect policy on your side? Should the frontend send app-level pings?
14. How should `sequence` work (per connection or global), and do you support replay/resume after reconnect?
15. Do you want `idempotency` via `requestId` on all commands? What is the replay window?
16. What error envelope shape will the backend use? We currently parse `error.message`, `message`, or `error`.
17. Is polling fallback needed if WebSocket is unavailable?
18. Who owns data retention and history after mission resolution?
