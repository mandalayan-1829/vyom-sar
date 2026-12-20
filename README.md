# vyom-sar
NIT TRICHY HACKATHON

---

# MARITIME SAR — Intelligent Rescue Command Centre

Frontend for an **INGENIUM'27 Space Technology** hackathon project: **LEO Satellite-Based Maritime Search & Rescue System**.

The console detects simulated distress signals from fishing vessels, monitors emergency beacons, estimates vessel positions, predicts ocean drift and helps coordinate rescue assets.

> **Simulation notice.** No real satellite, RF receiver or hardware is used. The "LEO satellite receiver" is simulated by a **ground-based payload replica** (`GS-REPLICA-01`). Every value in the UI is synthetic and labelled as simulated. The CesiumJS globe uses token-free imagery only (procedural grid base layer + optional OpenStreetMap tiles), so no Cesium Ion key is needed.

## Demonstration scenario

- **Vessel:** MFV Sagarkanya, 25.4 m fishing trawler, 7 crew, home port Paradip (Odisha).
- **Position:** about 20.4180° N, 087.6240° E — around 110 km east-south-east of Paradip, Bay of Bengal.
- **Beacon:** EPIRB-IND-04172, 406.0372 MHz, 76 % estimated battery, 50 s burst interval.
- **Situation:** engine failure and water ingress. Vessel adrift. Mission **MS-2701 · Operation Sagarkanya** is active.
- **Second contact:** FV Meenakshi (EPIRB-IND-07733), weak single burst, battery 14 %, alert unverified, mission MS-2702 in coordination.
- **Environment (synthetic):** wind SW 17 kn, current NE 1.4 kn, waves 1.8 m, sea surface 28.6 °C.
- **Drift forecast:** about 2.0 kn toward 043° NE, 7 waypoints up to +24 h, search radius grows from 0.4 km to 13.8 km.

The simulator advances the scenario every two seconds (positions drift, battery drains, bursts arrive, assets approach the datum, new events and RF rows appear).

## Tech stack

| Layer | Choice |
| --- | --- |
| Build | Vite 6 + React 18 + TypeScript 5 (strict) |
| Styling | Tailwind CSS 4 (theme tokens in `src/index.css`) |
| Routing | React Router 6 |
| Icons | lucide-react |
| Charts | Recharts 2 + hand-built SVG instruments (waveform, compass, gauge, tactical map) |
| 3D globe | CesiumJS + Resium (lazy-loaded on the Maritime Tracking page) |
| Fonts | Inter + JetBrains Mono via `@fontsource` (bundled, no external font CDN) |

## Getting started

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build at http://127.0.0.1:4173
npm run typecheck
```

Copy `.env.example` to `.env` if you want to override defaults. Do not commit `.env`.

| Variable | Purpose | Default |
| --- | --- | --- |
| `VITE_DATA_MODE` | `simulated` or `live` | `simulated` |
| `VITE_API_BASE_URL` | Future REST base URL | `http://localhost:8000/api/v1` |
| `VITE_WS_URL` | Future WebSocket URL | `ws://localhost:8000/ws/telemetry` |
| `VITE_GROUND_STATION_ID` | Station label in the UI | `GS-REPLICA-01` |

CesiumJS static assets (`Workers`, `ThirdParty`, `Assets`, `Widgets`) are copied to `/cesium` at build time by `vite-plugin-static-copy`; `index.html` sets `window.CESIUM_BASE_URL = '/cesium'`.

## Pages

| Route | Module | What it does |
| --- | --- | --- |
| `/` | **Mission Control** | KPI cards, large interactive 2D tactical map (distressed vessel, last known position, predicted positions, uncertainty/search areas, drift track, wind/current vectors, rescue assets, layer toggles), recent distress alerts table, environment panel with compass, beacon battery status, live system event feed, simulation controls. |
| `/tracking` | **Maritime Tracking** | Interactive CesiumJS 3D globe, vessel selection, estimated position, velocity, positioning accuracy, uncertainty radius, predicted trajectory table, map layer controls. |
| `/signal` | **Satellite Signal Monitor** | Beacon selector, beacon ID, signal strength, reception status, ground payload replica status, synthetic burst waveform, decoded distress message (field table + raw hex), RSSI/SNR history chart, RF burst log. |
| `/drift` | **Drift Prediction** | Current and wind inputs as what-if sliders, leeway coefficient, live recomputed drift forecast, tactical map with search area, clickable prediction timeline, future position table, position and velocity estimation. |
| `/rescue` | **Rescue Operations** | Open missions list, vessel information, distress severity, mission status, progress steps, tasked assets (ship, aircraft, fishing vessel) with ETA, coordination info, mission activity timeline. |
| `/power` | **Power Analytics** | Estimated battery level, estimated battery life, average/peak current, transmission interval, active and sleep mode breakdown, energy consumption chart, 7-day depletion chart, low-power mode comparison table, beacon overview. Clearly marked as model estimates, not hardware measurements. |
| `/settings` | **System Settings** | Beacon, receiver, environment source, simulation controls and future backend API configuration with validation, save/reset, and a sticky save bar. |
| `*` | Not found | Simple fallback page. |

All pages share one state provider, so a beacon or simulation change is visible everywhere.

## Project architecture

```
src/
  main.tsx                 Entry: fonts, global CSS, <App />
  App.tsx                  Router + provider; lazy-loads the CesiumJS page
  index.css                Tailwind theme tokens, base styles, small animations
  types/index.ts           Domain interfaces (vessel, beacon, signal, environment, drift, mission, power, snapshot, settings)
  config/
    navigation.ts          Sidebar items and groups
    settings.ts            Default settings, env fallbacks, localStorage helpers
  data/
    scenario.ts            Synthetic Bay of Bengal scenario (mock data, separate from UI)
  services/
    sarService.ts          SarDataService boundary: SimulatedSarService + LiveSarService (REST + WebSocket)
    simulation.ts          Pure simulator tick (advanceSnapshot) and settings application
  context/
    AppContext.tsx         Shared state: snapshot, load status, ticker, settings, notifications
  hooks/
    useUtcClock.ts         One-second UTC clock
  utils/
    geo.ts, drift.ts, power.ts, mapProjection.ts, format.ts, cn.ts
  components/
    layout/                AppLayout, Sidebar, Topbar, BrandMark, SnapshotGate
    ui/                    Panel, StatCard, Badge, Controls, States (loading/empty/error), PageHeader
    map/                   MissionMap (2D SVG chart), GlobeView (Cesium), GlobeErrorBoundary
    charts/                SignalStrengthChart, PowerCharts, Waveform, CompassDial, RadialGauge, chartTheme
  pages/                   One file per route
```

### Data flow

```
UI components ──useApp()──▶ AppContext ──▶ SarDataService
                                           ├─ SimulatedSarService  (default)
                                           │    createInitialSnapshot() → advanceSnapshot() every 2 s / speed
                                           └─ LiveSarService       (future backend)
                                                GET  {apiBaseUrl}/snapshot
                                                WS   {wsUrl}  → pushes snapshot JSON
```

- **Mock data lives only in `src/data/scenario.ts`.** Pages and components never hard-code telemetry; they read the shared `SarSnapshot`.
- **`SarSnapshot` is the single contract.** A backend that returns this JSON shape (REST, and pushed over WebSocket) can replace the simulator without UI changes.
- **`SimulatedSarService.advance()` is a pure function.** It returns a new snapshot, which keeps React updates predictable.
- **Live mode is opt-in.** Switch it in System Settings → *Future backend API configuration*. If no backend is reachable, the app shows an error state with a retry button instead of failing silently.
- **Secrets:** the optional API key is held in memory only (sent as `Authorization: Bearer …`), never stored in `localStorage` and never committed. Put backend secrets in the backend, not in this frontend.

### Adding a real backend

1. Implement `GET {apiBaseUrl}/snapshot` returning the `SarSnapshot` JSON shape (`src/types/index.ts`).
2. Optionally expose a WebSocket that pushes the same snapshot objects.
3. Set `VITE_DATA_MODE=live` (or choose *Live backend* in settings) and set `VITE_API_BASE_URL` / `VITE_WS_URL`.
4. Replace the synthetic environment, drift and power models with backend-provided values. Keep the existing `sourceLabel` / `measurementNotice` fields truthful so estimates stay distinguishable from measurements.

## Design system

| Token | Value | Use |
| --- | --- | --- |
| `abyss` | `#060B14` | App background |
| `deep` | `#0B1220` | Top bar, sidebar, inputs, inner tiles |
| `panel` | `#101B2D` | Panel surfaces |
| `accent` | `#00D4FF` | Primary accent, forecast, selections |
| `azure` | `#3B82F6` | Secondary accent, rescue assets, wind |
| `danger` | `#EF4444` | Distress and critical alerts |
| `success` | `#22C55E` | Confirmed / nominal states |
| `warn` | `#F59E0B` | Warnings, "estimated", simulation notices |
| `ink` | `#F1F5F9` | Primary text |
| `muted` | `#94A3B8` | Secondary text, labels |

Tokens are defined with Tailwind 4 `@theme` in `src/index.css` and used as `bg-panel`, `text-muted`, `border-line`, etc. Layout is responsive: mobile drawer navigation, stacked cards on phones, 12-column grids on desktop.

## Honest limits of this build (v0.1.0)

- The satellite pass, beacon reception, waveform and RF burst log are synthetic. Nothing is received over RF.
- The drift model is a simple synthetic leeway model (`current + leeway × wind`). It is not a certified SAR drift system.
- Power figures are estimates from a synthetic model. There are no hardware measurements.
- Live weather sources and the live backend adapter are wired but not connected; the synthetic environment model stays active.
- The 2D map coastline is a simplified reference chart, not for navigation.
- Alerts, notifications and mission actions are read-only demonstration data.

## Roadmap

- Backend service + WebSocket telemetry feed (`LiveSarService` is ready for it).
- Real pass prediction (TLE / SGP4) and ground-track overlay for the LEO payload.
- Multi-beacon decoding, false-alarm workflow, operator tasking actions.
- Import of certified leeway coefficients and ensemble drift models.
- Persisted operator sessions and role-based access.
