# vyom-sar
NIT TRICHY HACKATHON
# VYOM-SAR

**LEO Satellite-Based Maritime Search & Rescue System** — frontend for the INGENIUM'27 Space Technology hackathon at NIT Trichy.

The console demonstrates the full operator workflow: detect a simulated 406 MHz distress signal, decode and confirm it, track the vessel, predict drift and the search area, assign and dispatch rescue assets, confirm and resolve the rescue, and export a mission summary. It also includes an adaptive beacon energy controller with fixed-versus-adaptive comparison.

> **Simulation notice.** No real satellite, RF receiver, weather feed or hardware is used. The "LEO satellite receiver" is simulated by a **ground-based payload replica** (`GS-REPLICA-01`). Every value in the UI is synthetic and labelled as simulated. The CesiumJS globe uses token-free imagery only (procedural grid base layer + optional OpenStreetMap tiles), so no Cesium Ion key is needed.

## Demonstration scenario

- **Vessel:** MFV Sagarkanya, 25.4 m fishing trawler, 7 crew, home port Paradip (Odisha).
- **Position:** about 20.4180° N, 087.6240° E — around 110 km east-south-east of Paradip, Bay of Bengal.
- **Primary beacon:** EPIRB-IND-04172, 406.0372 MHz, 76 % estimated battery, 50 s burst interval.
- **Situation:** engine failure and water ingress. Vessel adrift. Mission **MS-2701 · Operation Sagarkanya** is searching.
- **Second contact:** FV Meenakshi (EPIRB-IND-07733), weak single burst, battery 14 %, alert unverified.
- **Standby contact:** FV Kanyakumari (EPIRB-IND-05208), used by **Simulate SOS** to start a new incident.
- **Environment (synthetic):** wind SW 17 kn, current NE 1.4 kn, waves 1.8 m, sea surface 28.6 °C.
- **Rescue fleet:** seven fictional simulated assets (patrol vessels, helicopters, aircraft and assistance vessels), including one in maintenance.

The simulator advances the scenario every two seconds (positions drift, battery drains, bursts arrive, assets approach the datum, new events and RF rows appear). Speed can be set to 1×, 2× or 5× on Mission Control.

## Guided demonstration

Click **Demo guide** in the bottom-right corner of any page. It explains the ten-step demonstration sequence and marks a step done when the shared snapshot shows that you have completed it. It never runs a command or changes the simulation for you.

1. Reset the scenario.
2. Simulate SOS.
3. Decode and confirm the distress signal.
4. Observe vessel tracking.
5. Inspect drift and search area.
6. Assign and dispatch a rescue asset.
7. Inspect adaptive power analytics.
8. Confirm rescue.
9. Resolve the mission.
10. Download the mission summary.

## Tech stack

| Layer | Choice |
| --- | --- |
| Build | Vite 6 + React 18 + TypeScript 5 (strict) |
| Styling | Tailwind CSS 4 (theme tokens in `src/index.css`) |
| Routing | React Router 6 (all pages except Mission Control are lazy-loaded) |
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
npm run test:math   # 42 simulation/model checks + 19 live-readiness checks with local test doubles
```

Copy `.env.example` to `.env` if you want to override defaults. Do not commit `.env`.

| Variable | Purpose | Default |
| --- | --- | --- |
| `VITE_DATA_MODE` | `simulated` or `live` | `simulated` |
| `VITE_API_BASE_URL` | Future REST base URL | `http://localhost:8000/api/v1` |
| `VITE_WS_URL` | Future WebSocket URL | `ws://localhost:8000/ws/telemetry` |
| `VITE_CONNECT_TIMEOUT_MS` | REST and WebSocket open timeout | `8000` |
| `VITE_GROUND_STATION_ID` | Station label in the UI | `GS-REPLICA-01` |

CesiumJS static assets (`Workers`, `ThirdParty`, `Assets`, `Widgets`) are copied to `/cesium` at build time by `vite-plugin-static-copy`; `index.html` sets `window.CESIUM_BASE_URL = '/cesium'`.

## Pages

| Route | Module | What it does |
| --- | --- | --- |
| `/` | **Mission Control** | KPI cards, interactive 2D tactical map with legend, recent distress alerts with Decode and Confirm, environment panel, beacon battery and energy policy status, system event feed, Simulate SOS, Reset, Pause/Resume and speed controls, 3D Globe link. |
| `/tracking` | **Maritime Tracking** | Interactive CesiumJS 3D globe with map legend, measured fixes and observed track, predicted track, search-area ellipse, rescue assets, layer controls, camera focus and predicted trajectory table. |
| `/signal` | **Satellite Signal Monitor** | Beacon selector, beacon ID, signal strength, reception status, ground payload replica status, synthetic burst waveform, decoded distress message, RSSI/SNR history chart, transmission schedule, RF burst log. |
| `/drift` | **Drift Prediction** | Current and wind what-if sliders, leeway coefficient, live preview, apply-to-shared-forecast, tactical map with search ellipse, prediction timeline, future position table, position and velocity estimation. |
| `/rescue` | **Rescue Operations** | Mission list, lifecycle progress, confirmation dialogs for assign, release, dispatch, confirm rescue and resolve, ranked eligible asset recommendations, assigned assets table, search region, timeline and downloadable mission summary (JSON and CSV). |
| `/power` | **Power Analytics** | Adaptive energy controller, policy explanation, battery state of charge, transmission and GNSS intervals, estimated operating time, component-level breakdown, fixed-versus-adaptive comparison charts, observation trade-offs, emergency override, configurable model parameters. |
| `/settings` | **System Settings** | Beacon, receiver, environment source, simulation controls, adaptive energy bounds, backend API configuration with validation, save/reset and sticky save bar. |
| `*` | **Not Found** | Fallback page with a link back to Mission Control. |

All pages share one state provider, so beacon, incident, mission, drift and simulation changes are visible everywhere. Mission Control, Tracking, Drift and Rescue share one selected incident.

## Project structure

```
src/
  main.tsx                 Entry: fonts, global CSS, <App />
  App.tsx                  Router + provider; lazy-loads all pages except Mission Control
  index.css                Tailwind theme tokens, base styles, small animations
  types/index.ts           Domain interfaces (vessel, beacon, signal, environment, drift, mission, energy, snapshot, settings)
  config/
    navigation.ts          Sidebar items and groups
    settings.ts            Default settings, env fallbacks, localStorage helpers
    demoGuide.ts           Guided demonstration steps and completion checks
  data/
    scenario.ts            Synthetic Bay of Bengal scenario (mock data, separate from UI)
  services/
    sarService.ts          SarDataService boundary: SimulatedSarService + LiveSarService (REST + WebSocket)
    liveContract.ts        Runtime validation for live snapshots, realtime events and URLs
    simulation.ts          Pure simulator tick, settings application and operator command reducers
  context/
    AppContext.tsx         Shared state: snapshot, load status, connection, ticker, settings, notifications, commands
  hooks/
    useUtcClock.ts         One-second UTC clock
  utils/
    geo.ts, drift.ts, power.ts, energy.ts, estimation.ts, rescue.ts, mapProjection.ts, format.ts, cn.ts
  components/
    layout/                AppLayout, Sidebar, Topbar, BrandMark, SnapshotGate
    ui/                    Panel, StatCard, Badge, Controls, States, PageHeader, DemoGuide
    map/                   MissionMap (2D SVG chart), GlobeView (Cesium), GlobeErrorBoundary
    charts/                SignalStrengthChart, PowerCharts, Waveform, CompassDial, RadialGauge, chartTheme
  pages/                   One file per route
docs/                      API_CONTRACT.md, INTEGRATION_GUIDE.md, FRONTEND_STATUS.md
scripts/                   test-math.mjs (42 checks), test-integration.mjs (19 checks)
```

### Data flow

```
UI components ──useApp()──▶ AppContext ──▶ SarDataService
                                           ├─ SimulatedSarService  (default)
                                           │    createInitialSnapshot() → advanceSnapshot() every 2 s / speed
                                           │    operator commands → pure reducers in services/simulation.ts
                                           └─ LiveSarService       (future backend)
                                                GET  {apiBaseUrl}/snapshot
                                                WS   {wsUrl}  → snapshot JSON or event envelopes
```

- **Mock data lives only in `src/data/scenario.ts`.** Pages and components read the shared `SarSnapshot`.
- **`SarSnapshot` is the single contract.** A backend that returns this JSON shape can replace the simulator without UI changes.
- **`SimulatedSarService` is pure.** It returns new snapshots, which keeps React updates predictable.
- **Live mode is opt-in.** Switch it in System Settings → *Backend API configuration*. If no backend is reachable, the app shows an error state with a retry button and never falls back to simulated data.
- **Secrets:** the optional API key is held in memory only (sent as `Authorization: Bearer …`), never stored in `localStorage` and never committed.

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
| `warn` | `#F59E0B` | Warnings, estimates, simulation notices |
| `ink` | `#F1F5F9` | Primary text |
| `muted` | `#94A3B8` | Secondary text, labels |

Tokens are defined with Tailwind 4 `@theme` in `src/index.css`. Layout is responsive: mobile drawer navigation, stacked cards on phones, 12-column grids on desktop. Keyboard focus styles, reduced-motion support and ARIA labels are included.

## Documentation

- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) — draft API and WebSocket contract (needs backend review).
- [`docs/INTEGRATION_GUIDE.md`](docs/INTEGRATION_GUIDE.md) — backend integration steps and architecture.
- [`docs/FRONTEND_STATUS.md`](docs/FRONTEND_STATUS.md) — implemented features, verification results, assumptions and limits.

## Honest limits

- The satellite pass, beacon reception, waveform, RF burst log and decoded frames are synthetic. Nothing is received over RF.
- The drift model is a transparent synthetic leeway model (`current + leeway × wind`). It is not a certified SAR drift system.
- Power and adaptive energy results are estimates from a configurable synthetic model. They are not hardware measurements, and the energy savings figure is a simulated comparison result.
- No live backend is connected. The live adapter, contract and validation are ready, but they are tested only with local test doubles.
- The 2D map coastline is a simplified reference chart, not for navigation.
- Alerts, notifications and mission actions are a simulated demonstration workflow, not real rescue tasking.
- This project does not claim regulatory compliance (for example COSPAS-SARSAT or EPIRB certification).
