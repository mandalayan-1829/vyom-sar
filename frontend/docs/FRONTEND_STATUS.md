# VYOM-SAR — Frontend Status

**Project:** VYOM-SAR — LEO Satellite-Based Maritime Search & Rescue System
**Competition:** INGENIUM'27, NIT Trichy
**Branch:** `frontend-kavyya`
**Directory:** `frontend/`
**Status date:** 21 December 2026
**Local URL:** `http://127.0.0.1:5174/` (Vite dev server; default port is 5173)

---

## 1. Implemented functionality

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Shared scenario, layout, navigation, Mission Control, tactical 2D map, signal monitor, settings | Complete (simulated) |
| 2 | Drift prediction, what-if inputs, uncertainty/search-area model, position and velocity estimation | Complete (simulated) |
| 3 | Rescue operations, mission lifecycle, asset recommendations, confirmations, mission summary JSON/CSV | Complete (simulated) |
| 4 | Adaptive energy controller, configurable power model, fixed-versus-adaptive comparison, emergency override | Complete (simulated) |
| 5 | Live backend readiness: `LiveSarService`, runtime validation, connection states, draft API contract, integration guide | Complete (awaiting real backend) |
| 6 | Final refinement: VYOM-SAR branding, guided demo, map legend, responsive and accessibility checks, lazy routes, status documentation | Complete |

### Page summary

- **Mission Control** (`/`): active distress signals, beacon status, mission summary, receiver status, tactical map with legend, estimated/predicted position and search ellipse readouts, recent alerts with Decode and Confirm, environment panel, beacon battery and energy policy, event feed, Simulate SOS, Reset, Pause/Resume, speed (1×/2×/5×), 3D Globe link.
- **Maritime Tracking** (`/tracking`): lazy-loaded CesiumJS globe, map legend, measured fixes and observed track, predicted track, search-area ellipse, rescue assets and approach paths, environmental vectors, layer controls, camera focus, predicted trajectory table.
- **Satellite Signal Monitor** (`/signal`): beacon selector, beacon ID, RSSI/SNR, reception status, ground payload replica status, synthetic waveform, decoded message, raw synthetic hex, RF history chart, transmission schedule and energy policy, RF burst log.
- **Drift Prediction** (`/drift`): shared incident selector, current/wind/leeway sliders, live preview, apply-to-shared-forecast, drift speed and heading, search area size, forecast timeline, future position table, measured/estimated/predicted values, model assumptions.
- **Rescue Operations** (`/rescue`): mission list, lifecycle progress, confirmation dialogs, recommended assets with comparison metrics, assigned assets, release, dispatch, confirm rescue, resolve, mission summary with Download JSON and Download CSV.
- **Power Analytics** (`/power`): adaptive energy controller state, policy and explanation, battery state of charge, transmission and GNSS intervals, estimated operating time, component-level energy breakdown, fixed-versus-adaptive charts, observation trade-offs, emergency override, configurable parameters, reset to defaults.
- **System Settings** (`/settings`): beacon, receiver, environment source, simulation controls, energy policy mode and safety bounds, backend API configuration, validation, save/reset, sticky save bar.
- **Not Found** (`*`): fallback page with a link to Mission Control.
- **Guided demonstration**: optional floating panel on every page. Shows the ten-step demo sequence, explains each action and marks a step done from the shared snapshot. It never runs commands. It can be closed with the close button or Escape.

---

## 2. Technology stack

| Layer | Choice |
| --- | --- |
| Build | Vite 6, React 18, TypeScript 5 (strict) |
| Styling | Tailwind CSS 4 with theme tokens in `src/index.css` |
| Routing | React Router 6. Mission Control loads with the shell. All other pages are lazy-loaded with `React.lazy` and `Suspense`. |
| Icons | lucide-react |
| Charts | Recharts 2 plus hand-built SVG instruments |
| 3D globe | CesiumJS + Resium, lazy-loaded only on Maritime Tracking |
| Fonts | Inter and JetBrains Mono via `@fontsource` (bundled) |
| Tests | Node built-in test style scripts compiled with the local TypeScript compiler |

No new libraries were added in Phase 6.

---

## 3. Architecture summary

```
UI pages/components
        │ useApp()
        ▼
AppContext (single shared state)
  ├─ snapshot, load status, simulation running/speed
  ├─ connection status, action notices
  ├─ selected incident, notifications, settings
  ├─ simulated ticker (only in simulated mode)
  └─ operator commands (only in simulated mode)
        │
        ▼
SarDataService boundary
  ├─ SimulatedSarService
  │    createInitialSnapshot() → advanceSnapshot() every 2 s / speed
  │    pure command reducers in src/services/simulation.ts
  └─ LiveSarService
       GET {apiBaseUrl}/snapshot → runtime validation
       WS  {wsUrl} → snapshot frames and event envelopes
       timeout, backoff, stale detection, dedupe, cleanup
```

Key rules:

- All simulated data comes from `src/data/scenario.ts` and `src/services/simulation.ts`. Pages do not hard-code telemetry.
- Simulation and live data are never mixed. Switching to live clears the previous snapshot. A live failure shows an error or connection state and never uses simulated data.
- Operator commands are blocked in live mode with a notice. They do not invent backend endpoints.
- The selected incident is shared by Mission Control, Maritime Tracking, Drift Prediction and Rescue Operations.
- The simulation ticker has one interval. Interval cleanup runs when the page unmounts or settings change.

Key files:

- `src/services/sarService.ts` — service boundary, simulated and live adapters.
- `src/services/liveContract.ts` — runtime validation for snapshots, realtime events and URLs.
- `src/services/simulation.ts` — pure simulation tick and command reducers.
- `src/context/AppContext.tsx` — shared state and mode separation.
- `src/config/demoGuide.ts`, `src/components/ui/DemoGuide.tsx` — guided demonstration.
- `src/components/map/MissionMap.tsx` — 2D tactical map with legend.
- `src/components/map/GlobeView.tsx` — CesiumJS globe overlays.

---

## 4. Automated test results

Commands run from `frontend/`:

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed, exit 0 |
| `npm run test:math` | Passed, exit 0 — **61 checks** (42 simulation/model checks + 19 live-readiness checks) |
| `npm run build` | Passed, exit 0 (see build report below) |

The 42 simulation/model checks cover the drift model, uncertainty ellipse, velocity estimation, shared scenario state, SOS and decode lifecycle, test-mode safety, mission assignment/dispatch/confirm/resolve, duplicate-assignment prevention, mission summary CSV, adaptive energy controller, fixed/adaptive modes, emergency override, battery depletion, safety bounds and energy counter consistency.

The 19 live-readiness checks use a local Node HTTP server and a fake WebSocket. They cover validators, URL validation, valid/malformed/unreachable/timeout/HTTP-error REST responses, unsupported live commands, invalid WebSocket URLs, connect, dedupe, event handling, malformed frames, stale state, reconnect with backoff, cleanup, open timeout and simulated/live separation.

> **Test-double notice.** The live checks use local test doubles only. They do not prove compatibility with a real backend. No real backend exists yet.

Vite may report a chunk-size warning for the CesiumJS chunk. The page that uses it is lazy-loaded. We did not rewrite the globe stack to remove the warning.

---

## 5. Browser verification

Browser checks were run with the local packaged Chromium against `http://127.0.0.1:5174/`.

### Responsive checks

Page-level horizontal overflow was measured with `document.documentElement.scrollWidth` against the viewport width on all eight routes (seven pages plus Not Found).

| Width | Routes checked | Result |
| --- | --- | --- |
| 1920 × 1080 | All 8 | No horizontal overflow |
| 1440 × 900 | Mission Control, Maritime Tracking, Rescue Operations, Power Analytics, System Settings (visual inspection and DOM checks) | No page-level overflow seen. All-route overflow measurement was done at 1366 and 1920, not at 1440. |
| 1366 × 768 | All 8 | No horizontal overflow |
| 768 × 1024 | All 8 | No horizontal overflow |
| 390 × 844 | All 8 | No horizontal overflow; mobile top bar and navigation drawer open and render; drawer links and close button are present |

Notes:

- Wide data tables scroll inside their own horizontal container on small screens.
- The mobile drawer and notification panel close on Escape or route change.
- Focus outlines are defined globally with `:focus-visible`. Reduced-motion users get no decorative animation.
- Not verified: real phones, assistive screen-reader software, or colour-contrast measurement with an automated audit tool.

### End-to-end browser workflow (simulated mode)

Verified in the browser:

1. Mission Control loaded with simulated data (`SIMULATED DATA` badge, no console errors).
2. **Simulate SOS** raised a new unverified alert DS-2703 for FV Kanyakumari (EPIRB-IND-05208).
3. **Decode and Confirm** on DS-2703 marked it confirmed and opened mission MS-2703 "Operation Kanyakumari" in `awaiting-assignment`.
4. **Assign asset** selected Simulated Rescue Helicopter H-1; **Confirm assignment** moved the mission to `asset-assigned`.
5. **Dispatch mission** and **Confirm dispatch** dispatched the asset. The asset reached the search area and the mission moved to `searching`.
6. **Confirm rescue success** and **Confirm rescue** moved the mission to `rescue-confirmed`.
7. **Resolve mission** and **Resolve mission** resolved the mission and created the Mission summary panel.
8. **Download JSON** and **Download CSV** triggered browser downloads. The download files were found in the browser download folder as pending temporary files. Their contents were inspected:
   - JSON: valid object with mission ID, code, vessel, beacon, signal, lifecycle timestamps, duration, assigned asset, final known position, observation count, final search area values and the simulated-data notice.
   - CSV: `field,value` header, the same fields in rows, and a quoted notice containing a comma. The values matched the on-screen mission summary.
9. Demo guide showed steps 3, 6, 8, 9 and 10 as done after the workflow.
10. **Power Analytics**: the energy savings badge showed `59.2%` with defaults. After enabling **Emergency override**, the badge changed to `-1.9%` and the policy text changed to the emergency override message. This confirms the savings value is computed, not hard-coded. The override was turned off again.
11. The 2D tactical map on Mission Control and the Rescue Operations confirmation dialogs were visually inspected at 1440 px.

Earlier Phase 5 browser checks:

- Live mode with unreachable backend URLs and a 1200 ms timeout showed `LIVE: ERROR`, `BACKEND ERROR`, reconnect messages and **Retry connection**, with no simulated data shown.
- **Reset to defaults** restored Simulation mode, restored Mission Control data and cleared the stored settings.
- Malformed live data, invalid settings, mode switching and live cleanup are covered by the 19 automated integration checks.

### Not verified in the browser this round

- Live mode failure/recovery and invalid settings were not repeated in this Phase 6 browser session because the preview tab closed during extra checks. The same paths are covered by the 19 automated integration checks and were verified in the browser during Phase 5.
- Fixed-interval mode and parameter-change chart updates were clicked in the browser, but the tab closed before the result was read. Fixed/adaptive behaviour and energy comparisons are covered by the Phase 4 automated checks, and the dynamic savings check above passed.
- Drift what-if sliders were not re-checked in the browser this round; they are covered by the automated drift and what-if checks.
- Map layer toggles and Cesium globe interaction were not re-clicked this round; the page loaded and rendered its legend and headings at all tested widths.

---

## 6. Demonstration instructions

Preparation:

1. Run `npm install` (first time only).
2. Run `npm run dev`.
3. Open the printed local URL (for example `http://127.0.0.1:5174/`).
4. Use a laptop with a desktop browser. The design targets 1366 × 768 or larger for the main demo.
5. Keep simulation mode (the default).

Recommended live demo (about 3–5 minutes):

1. Open **Mission Control**. Point out the KPI row, tactical map, recent alerts, environment, beacon battery and energy policy, event feed.
2. Open the **Demo guide** (bottom right). Keep it closed when it covers content, or use it as a presenter checklist.
3. On Mission Control, click **Reset** to restore the prepared scenario.
4. Set speed to **2×** or **5×** if you want faster progress.
5. Click **Simulate SOS**. A new unverified alert appears for FV Kanyakumari.
6. Click **Decode and Confirm** on the new alert. A new mission opens.
7. Open **Maritime Tracking**. Select the new incident. Show the map legend, measured fixes, observed track, predicted track, search ellipse and layer toggles.
8. Open **Drift Prediction**. Show forecast horizon, drift speed, heading and search-area size. Move a wind or current slider to show the preview, then **Apply to shared forecast**.
9. Open **Rescue Operations**. Select the new mission. **Assign asset…** and confirm. **Dispatch mission…** and confirm. Raise speed to 5× on Mission Control if the asset is still in transit.
10. Open **Power Analytics**. Show the adaptive controller policy, battery state of charge, TX/GNSS intervals, estimated operating time, component breakdown and fixed-versus-adaptive comparison. Toggle **Emergency override** to show the policy and savings change, then turn it off. Point out that all savings are simulated.
11. Return to **Rescue Operations**. When the mission is **Searching**, click **Confirm rescue success…** and confirm. Then click **Resolve mission…** and confirm.
12. In the **Mission summary** panel, click **Download JSON** and **Download CSV**. Confirm the browser download prompt.
13. Optional: open **Satellite Signal Monitor** to show the synthetic waveform, decoded fields, RF log and transmission schedule. Open **System Settings** to show validation and the backend configuration section (live mode is not connected).

Do not switch to live mode during the competition demo unless a backend is running. Live mode disables simulation controls and operator commands.

---

## 7. Simulation assumptions

- All telemetry is generated in the browser by the ground payload replica. No RF, satellite pass, GNSS, weather or hardware measurement is real.
- Scenario: Bay of Bengal, MFV Sagarkanya (primary), FV Meenakshi (weak contact), MV Coromandel Star (merchant support), FV Kanyakumari (standby for Simulate SOS).
- Simulation tick: real tick is 2000 ms at 1× speed; each tick advances 2 simulated seconds. Speed 2× and 5× shorten the real tick interval.
- Drift model: vector sum of ocean current and wind leeway (`wind speed × leeway percent`). Forecast horizons are up to +24 h. The uncertainty ellipse grows from the latest fix accuracy and observation count. "Model score" is a relative synthetic indicator, not a statistical confidence level.
- Rescue assets are fictional. Distances use the haversine formula. ETAs are rough simulation estimates. Arrival never confirms rescue by itself; the operator must confirm.
- Energy model: configurable assumptions for battery capacity, voltage, usable capacity, component currents, burst length, GNSS sampling, safety bounds, policy dwell, threshold values and synthetic reception probability. Energy savings compare a fixed-interval baseline with the adaptive controller over a matched duration with the same battery and hardware assumptions. The savings value depends on parameters and state.
- Test mode: a test beacon burst is logged but never creates a distress signal, position observation or mission. Decode is rejected in test mode.
- Emergency override: prioritises distress transmission and GNSS sampling within safety bounds. It is ignored in test mode and after mission resolution.
- Live mode: expected endpoints are `GET {apiBaseUrl}/snapshot` and a WebSocket that pushes snapshot JSON or event envelopes. Everything else is proposed in `docs/API_CONTRACT.md`.

---

## 8. Known limitations

- No real backend exists. Live mode cannot connect to a real service yet. The contract is a draft awaiting backend review.
- Real satellite pass prediction (TLE/SGP4), ground-track overlay, multi-beacon decoding and certified drift models are not implemented.
- The 2D coastline is a simplified reference chart, not for navigation.
- The CesiumJS globe needs internet access for optional OpenStreetMap tiles. The procedural grid base layer works offline. Terrain is the ellipsoid (no elevation data).
- Live weather sources are shown in settings but are not connected. The synthetic environment model stays active.
- No server-side persistence, authentication or role-based access. Settings are stored in browser `localStorage`. API keys stay in memory only.
- No regulatory compliance is claimed (for example COSPAS-SARSAT or EPIRB certification).
- Automated checks run in Node with local test doubles; browser verification is manual and limited to the items recorded above.
- Wide data tables use horizontal scroll on mobile widths. Mobile is usable but desktop and laptop are the primary targets.

---

## 9. Backend integration status

- Frontend readiness: complete.
- Backend: **not connected**. No backend service is included in this repository.
- Implemented live expectations: `GET {apiBaseUrl}/snapshot` returning `SarSnapshot`, and WebSocket frames with a snapshot, `{type:"snapshot", snapshot}` or a validated event envelope.
- Connection states: `simulated`, `disconnected`, `connecting`, `connected`, `stale`, `error`. The UI never shows a live satellite link and never shows simulated data in live mode.
- Error handling: invalid URLs, unreachable hosts, HTTP errors, invalid JSON, invalid snapshot shape, timeouts, WebSocket close with exponential backoff, stale data and cleanup on unmount or mode switch.
- Operator commands in live mode are blocked with a notice that references the draft contract.
- Contract: `docs/API_CONTRACT.md` (draft v0.5-draft, OP-01 implemented expectation, OP-02 to OP-36 proposed).
- Guide: `docs/INTEGRATION_GUIDE.md`.
- Open items for the backend teammate (Ayan): approval of the proposed endpoints and WebSocket events, CORS policy, authentication method, snapshot versions and field coverage, polling fallback, and whether operator commands will be supported.

---

## 10. Remaining tasks before final submission

1. Backend teammate review and approval of `docs/API_CONTRACT.md`.
2. Backend implementation of at least `GET /snapshot` and the WebSocket feed. Then run a real integration check with the frontend in live mode (CORS, auth, snapshot shape, stale behaviour).
3. Decide whether operator commands will be implemented on the backend. If yes, wire them into `LiveSarService` and update the contract and UI notices.
4. Re-run the three commands and the full browser workflow against the real backend before the final demo.
5. Final demo rehearsal on the competition laptop, with a backup recording or screenshots.
6. Optional polish: replace synthetic 2D coastline data with a higher-fidelity reference chart, and add real pass prediction if time allows.
7. Keep secrets out of the repository. Do not commit `.env` or tokens.

---

## 11. Local run result

- Dev server: `http://127.0.0.1:5174/` answered HTTP 200 during verification.
- Build output: `dist/` (production bundle plus `/cesium` assets).
- Frontend work is uncommitted on branch `frontend-kavyya`, as requested. No commit or push was performed.
