# VYOM-SAR Frontend–Backend API Contract (DRAFT)

**Status:** DRAFT for review and approval by the backend teammate (Ayan).
**Contract version:** 0.5-draft
**Frontend baseline:** Phase 5 readiness build (Phase 1–4 complete)
**Last updated:** 2026-12-21

> This document states **proposed** backend requirements. It is not an agreement and it does not describe a working backend. The frontend does not include a backend service. No endpoint below is claimed to exist until Ayan approves it and implements it.
>
> Existing frontend endpoint expectations are reused without renaming existing interfaces: `GET {apiBaseUrl}/snapshot`, WebSocket `{wsUrl}`, `Authorization: Bearer <token>`, `SarSnapshot` and the TypeScript types in `src/types/index.ts`.

---

## 1. Scope and status labels

| Label | Meaning |
| --- | --- |
| **Implemented (frontend)** | The frontend already sends or accepts this operation today. A backend is still required. |
| **Proposed** | This document proposes the operation. The frontend does not call it yet. Live mode shows a disabled state or a clear message until it is agreed and implemented. |
| **Simulated only** | The function exists in `SimulatedSarService` only. Live mode does not call or fake a backend endpoint. |

### Implemented frontend expectations today

- `GET {apiBaseUrl}/snapshot` → returns one `SarSnapshot` JSON object. Implemented in `LiveSarService.fetchSnapshot()`.
- WebSocket `{wsUrl}` → pushes `SarSnapshot` JSON frames, `{ "type": "snapshot", "snapshot": … }`, or realtime event envelopes. Implemented in `LiveSarService.subscribe()`.
- Optional `Authorization: Bearer <token>` on REST requests. The API key is kept in memory only.
- All other operations in this document are **proposed**. Operator commands work in simulation mode only and throw/disable with a clear message in live mode.

### Existing frontend interfaces that must not be renamed

`SarSnapshot`, `Vessel`, `Beacon`, `DistressSignal`, `RfObservation`, `PositionObservation`, `VelocityEstimate`, `DecodedMessage`, `SignalStrengthSample`, `EnvironmentalConditions`, `WindConditions`, `CurrentConditions`, `DriftPrediction`, `DriftPoint`, `DriftInputs`, `RescueMission`, `RescueAsset`, `MissionSummary`, `MissionTimelineEntry`, `ReceiverStatus`, `PowerAnalytics`, `EnergySnapshot`, `BeaconEnergyState`, `EnergyConfig`, `EnergyComparison`, `SystemEvent`, `NotificationItem`, `AppSettings`.

The exact shapes are in `frontend/src/types/index.ts`.

---

## 2. Conventions

### 2.1 Transport and encoding

- JSON over HTTPS (HTTP only for local development), UTF-8, `Content-Type: application/json`.
- Base path placeholder: `{apiBaseUrl}` (default `http://localhost:8000/api/v1`).
- API key (optional): `Authorization: Bearer <token>`.
- CORS must allow the frontend origin. See `docs/INTEGRATION_GUIDE.md`.

### 2.2 Units and formats

| Quantity | Unit / format | Notes |
| --- | --- | --- |
| Timestamps | UTC ISO-8601 string, e.g. `2026-12-21T10:00:00.000Z` | All timestamps are UTC. Frontend parses with `Date.parse`. |
| Latitude / longitude | WGS84 decimal degrees (`lat` −90..90, `lon` −180..180) | No strings. Positive north/east. |
| Distance / range | kilometres (`km`) | `accuracyKm`, `maxRangeKm`, `distanceKm`, `uncertaintyKm` |
| Area | square kilometres (`km²`) | `areaKm2` |
| Speed | knots (`kn`) for vessels, assets, wind, current, drift | 1 kn = 1.852 km/h |
| Wind direction | degrees, meteorological convention = direction wind blows **from** | `fromDirectionDeg` |
| Current direction | degrees, oceanographic convention = direction current flows **toward** | `toDirectionDeg` |
| Wind "toward" (drift input) | degrees | `windToDirectionDeg = (fromDirectionDeg + 180) mod 360` |
| Frequency | MHz | e.g. `406.0372`, `1544.5` |
| RF power | dBm | `rssiDbm`, `noiseFloorDbm` |
| SNR | dB | `snrDb` |
| Antenna / elevation / angles | degrees | 0–360 for bearings, −90..90 for elevation if used |
| Battery capacity / remaining charge | mAh | `capacityMah`, `remainingMah`, `usableCapacityMah`, `cumulativeChargeMah` |
| Battery voltage | V | `batteryVoltageV` |
| Current draw | mA | component currents, `averageCurrentMa` |
| Power | mW | `instantaneousPowerMw`, `averagePowerMw` |
| Energy | Wh | `cumulativeEnergyWh`, `energyPerObservationWh`, `energySavingsPercent` is percent |
| Duration | seconds unless suffix says `Ms` | `txIntervalSec`, `pollingSec`, `spanSeconds`; `burstDurationMs`, `connectTimeoutMs` |
| Battery percent / SOC | percent 0–100 | `batteryPercent` |
| Policy | enum string | `standby`, `emergency-acquisition`, `confirmed-distress`, `rescue-approach`, `low-battery`, `test-mode`, `resolved` |

### 2.3 IDs

- IDs are opaque strings, stable for the lifetime of the object, and unique within their collection.
- Frontend examples: `EPIRB-IND-04172`, `vessel-sagarkanya`, `DS-2701`, `MS-2701`, `asset-heli-1`, `obs-…`, `rf-…`, `evt-…`.
- Backend may use UUIDs or prefixed IDs. Do not reuse an ID for a different entity.

### 2.4 Error response envelope (proposed)

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "missionId must be a non-empty string",
    "details": [
      { "field": "missionId", "issue": "required" }
    ],
    "requestId": "req-01J9Z3K4"
  }
}
```

The current `LiveSarService` reads `error.message`, `message`, or string `error` from a non-2xx body for the error text. `code`, `details`, `requestId` are proposed additions.

Common HTTP status codes:

| Status | When |
| --- | --- |
| `200 OK` | Successful read, update or idempotent command |
| `201 Created` | New mission, observation or assignment created |
| `204 No Content` | Optional for delete/release operations |
| `400 Bad Request` | Malformed JSON or missing required field |
| `401 Unauthorized` | Missing or invalid bearer token |
| `403 Forbidden` | Authenticated caller lacks role for the command |
| `404 Not Found` | Unknown ID or route |
| `409 Conflict` | Invalid lifecycle transition, duplicate assignment, already resolved |
| `422 Unprocessable Entity` | Valid JSON but fails domain validation (range, enum, plausibility) |
| `429 Too Many Requests` | Rate limit |
| `500 Internal Server Error` | Backend fault |
| `503 Service Unavailable` | Dependency or store unavailable |

Error responses should not include stack traces, secrets or token values.

---

## 3. Shared schemas

This section defines reusable objects. Endpoint sections reference these shapes and give focused JSON examples.

### 3.1 Geo point

```json
{ "lat": 20.418, "lon": 87.624 }
```

Required: `lat`, `lon` finite numbers in valid WGS84 ranges.

### 3.2 Snapshot (`SarSnapshot`) — core contract

The frontend treats `SarSnapshot` as the single state contract. A REST snapshot or WebSocket snapshot frame replaces the shared state.

Required top-level fields (validated at runtime by `validateSnapshot`):

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `scenario` | object | yes | `name`, `description`, `region`; optional `synthetic` boolean (frontend type was widened from `true` to `boolean` in Phase 5; `false` for real backend data) |
| `generatedAt` | UTC ISO timestamp | yes | Time this snapshot was produced |
| `tick` | non-negative integer | yes | Backend snapshot sequence/counter; duplicate `(generatedAt, tick)` frames are ignored by the WebSocket client |
| `vessels` | `Vessel[]` | yes | See §3.3 |
| `beacons` | `Beacon[]` | yes | See §3.4 |
| `distressSignals` | `DistressSignal[]` | yes | See §3.5 |
| `environment` | `EnvironmentalConditions` | yes | See §3.11 |
| `driftPredictions` | `DriftPrediction[]` | yes | See §3.9 |
| `missions` | `RescueMission[]` | yes | See §3.12 |
| `rescueAssets` | `RescueAsset[]` | yes | See §3.13 |
| `rfHistory` | `RfObservation[]` | yes | RF burst log; newest first by convention |
| `rfStrengthSeries` | `SignalStrengthSample[]` | yes | Primary/default series; may be empty |
| `rfStrengthByBeacon` | `Record<beaconId, SignalStrengthSample[]>` | optional | Per-beacon series |
| `observations` | `PositionObservation[]` | yes | Decoded position fixes; newest first by convention |
| `waveform` | `number[]` | yes | Normalised samples, display only; may be empty |
| `decodedMessages` | `DecodedMessage[]` | yes | `[{ "field": string, "value": string }]` for the selected signal |
| `power` | `PowerAnalytics` | yes | Legacy summary object; see note below |
| `energy` | `EnergySnapshot` | optional | Phase 4 energy model/controller state and comparison; see §3.16 |
| `receiver` | `ReceiverStatus` | yes | See §3.6 |
| `events` | `SystemEvent[]` | yes | Newest first convention |
| `notifications` | `NotificationItem[]` | yes | Newest first convention |

Notes and known contract tensions to agree with Ayan:

- `power` is the Phase 1–3 legacy summary type. The Phase 4 Power Analytics page mainly uses `energy`. A backend should either compute both consistently or agree with the frontend to derive `power` from `energy`. Do not report synthetic model output as measured hardware data.
- `receiver.mode` currently has literal type `'simulated'`. For a live backend this should likely be extended to `'simulated' | 'live'` (see questions in `INTEGRATION_GUIDE.md`). The UI labels live receiver data separately from simulated replica data in Phase 5.
- `rescueAssets[].simulated` is currently typed `true` in `RescueAsset`. Live backend assets may need `simulated: boolean` or a separate live flag. Proposal: widen to boolean; UI text must show live-backend source clearly.

### 3.3 Vessel

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Stable vessel ID |
| `name` | string | yes | Display name |
| `type` | string | yes | e.g. `fishing trawler` |
| `registration` | string | yes | Registration number |
| `callSign` | string | yes | Call sign |
| `flag` | string | yes | Flag state |
| `crewCount` | integer ≥ 0 | yes | Crew on board |
| `homePort` | string | yes | Home port |
| `lengthM` | number > 0 | yes | Length in metres |
| `status` | enum | yes | `distressed \| adrift \| underway \| rescue-en-route` |
| `lastKnownPosition` | object | yes | `lat`, `lon`, `timestamp`, `accuracyKm` ≥ 0, `source` string |
| `headingDeg` | number 0–360 | yes | Degrees |
| `speedKnots` | number ≥ 0 | yes | Knots |
| `notes` | string | optional | Free text |

### 3.4 Beacon

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `EPIRB-IND-04172` |
| `shortId` | string | yes | Display short ID, e.g. `BCN-4172` |
| `kind` | enum | yes | `EPIRB \| PLB \| AIS-SART` |
| `vesselId` | string \| null | yes | `null` for unattached test beacon |
| `frequencyMhz` | number > 0 | yes | MHz |
| `protocol` | string | yes | Message format description |
| `status` | enum | yes | `distress \| test \| standby \| offline` |
| `mode` | enum | yes | `active \| sleep \| test` |
| `batteryPercent` | number 0–100 | yes | Percent |
| `batteryCapacityMah` | number > 0 | yes | mAh |
| `txIntervalSec` | number > 0 | yes | Seconds between nominal bursts |
| `burstDurationMs` | number > 0 | yes | Milliseconds |
| `lastTransmission` | UTC ISO timestamp | yes | Even for standby, a valid timestamp is required by the validator; use last known or epoch marker |
| `nextTransmissionSec` | number ≥ 0 | yes | Countdown seconds |
| `signalStrengthDbm` | number | yes | dBm |
| `snrDb` | number | yes | dB |
| `registeredTo` | string | yes | Owner/registry text |
| `simulated` | boolean | optional | Proposal: `false` for live backend hardware records |

### 3.5 Distress signal and decoded payload

`DistressSignal`:

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Signal ID |
| `beaconId` | string | yes | Beacon ID |
| `vesselId` | string \| null | yes | Vessel ID or null |
| `receivedAt` | UTC ISO timestamp | yes | Reception time |
| `severity` | enum | yes | `critical \| high \| medium \| low \| warning \| info \| success` |
| `status` | enum | yes | `confirmed \| unverified \| false-alarm` |
| `category` | string | yes | e.g. `406 MHz distress alert` |
| `summary` | string | yes | Human-readable summary |
| `frequencyMhz` | number > 0 | yes | MHz |
| `modulation` | string | yes | Description |
| `rssiDbm` | number | yes | dBm |
| `snrDb` | number | yes | dB |
| `decoded` | boolean | yes | Whether payload decode succeeded |
| `satellitePass` | string | yes | Pass identifier |
| `encodedBeaconId` | string | optional | Pre-decode identifier |
| `encodedPosition` | `GeoPoint` | optional | Pre-decode position |
| `decodedPayload` | object | optional | `{ beaconId, beaconKind, vesselId, position: GeoPoint, crcValid: boolean, testFlag: boolean }` |
| `testTransmission` | boolean | optional | Test frames never create alerts/missions |
| `resolvedAt` | UTC ISO timestamp | optional | Set when linked mission resolves |

### 3.6 Receiver status

`ReceiverStatus` fields: `stationId`, `name`, `location`, `mode` (`'simulated'` today; proposal add `'live'`), `status` (`online \| degraded \| offline`), `bandLabel`, `downlinkMhz`, `antenna`, `antennaGainDbi`, `lnaGainDb`, `noiseFloorDbm`, `uptimeSec`, `lastSync` (UTC ISO), `packetsReceived`, `packetsDecoded`, `packetsDropped`, `cpuLoadPercent`, `temperatureC`, `firmware`, `notice` (string). All required.

### 3.7 RF observation and signal samples

`RfObservation`: `id`, `timestamp` (UTC ISO), `beaconId`, `frequencyMhz`, `rssiDbm`, `snrDb`, `elevationDeg`, `durationMs`, `frames` (integer), `status` (`decoded \| partial \| crc-error`). All required.

`SignalStrengthSample`: `time` (display label), `timestamp` (UTC ISO), `rssiDbm`, `snrDb`.

`DecodedMessage`: `field` string, `value` string.

### 3.8 Position observation and velocity estimate

`PositionObservation`: `id`, `timestamp` (UTC ISO), `beaconId`, `vesselId` (string \| null), `lat`, `lon`, `accuracyKm` ≥ 0, `source` string, optional `signalId`, optional `kind` (`gnss \| estimated`).

`VelocityEstimate`:

| Field | Type | Required |
| --- | --- | --- |
| `speedKnots` | number ≥ 0 | yes |
| `headingDeg` | number 0–360 | yes |
| `observationCount` | integer ≥ 0 | yes |
| `spanSeconds` | number ≥ 0 | yes |
| `fromTimestamp` | UTC ISO timestamp \| null | yes |
| `toTimestamp` | UTC ISO timestamp \| null | yes |
| `basis` | `observations \| insufficient` | yes |

### 3.9 Drift prediction

`DriftPrediction`: `vesselId`, `beaconId`, `generatedAt` (UTC ISO), `model` string, `modelVersion` string, `leewayPercent` (≥ 0), `leewayDriftKnots`, `totalDriftKnots`, `driftHeadingDeg`, optional `inputs` (`DriftInputs`), optional `observationCount`, optional `initialUncertaintyKm`, `points: DriftPoint[]`, `assumptions: string[]`.

`DriftPoint`: `hours` (≥ 0), `eta` (UTC ISO), `position` (`GeoPoint`), `uncertaintyKm` (≥ 0), optional `semiMajorKm`, `semiMinorKm`, `areaKm2`, `speedKnots`, `headingDeg`, `confidencePercent` (0–100 relative synthetic/model score, not statistical confidence).

`DriftInputs`: `currentSpeedKnots`, `currentToDirectionDeg`, `windSpeedKnots`, `windToDirectionDeg`, `leewayPercent` (all finite, degrees 0–360, speeds ≥ 0).

### 3.10 Search-area uncertainty

The frontend displays search-area data inside `DriftPoint` and inside `RescueMission.searchAreaRadiusKm`. Proposed dedicated resource in §5.11.

### 3.11 Environmental conditions

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `observedAt` | UTC ISO timestamp | yes | Observation/validity start |
| `source` | string | yes | Must clearly identify real provider or synthetic model |
| `validForHours` | number ≥ 0 | yes | Hours |
| `wind` | object | yes | `speedKmh`, `speedKnots`, `fromDirectionDeg` (0–360), `fromLabel`, `gustKmh` |
| `current` | object | yes | `speedKnots`, `toDirectionDeg` (0–360), `toLabel`, `seaSurfaceTempC` |
| `waveHeightM` | number ≥ 0 | yes | Metres |
| `visibilityKm` | number ≥ 0 | yes | Kilometres |
| `airTempC` | number | yes | °C |
| `pressureHpa` | number | yes | hPa |
| `cloudCoverPercent` | number 0–100 | yes | Percent |

### 3.12 Rescue mission and timeline

`RescueMission`: `id`, `code`, `title`, `vesselId`, `signalId`, `severity`, `status`, `openedAt` (UTC ISO), optional lifecycle timestamps `confirmedAt`, `assignedAt`, `dispatchedAt`, `rescueConfirmedAt`, `resolvedAt`, optional `summary` (`MissionSummary`), `coordinator`, `coordinationCentre`, `commsChannel`, `searchAreaRadiusKm` (km), `notes`, `assets: RescueAsset[]`, `timeline: MissionTimelineEntry[]`. All non-optional fields are required.

`MissionStatus`: `awaiting-assignment`, `asset-assigned`, `dispatched`, `en-route`, `searching`, `rescue-confirmed`, `resolved`. Legacy values `active`, `coordinating`, `standby`, `complete` exist in the frontend type for old snapshots; new backend should use the lifecycle values above.

`MissionTimelineEntry`: `id`, `timestamp` (UTC ISO), `title`, `detail`, `severity`.

### 3.13 Rescue asset

`RescueAsset` (extends `MissionAsset`): `id`, `name`, `type` (`patrol-vessel \| helicopter \| assistance-vessel \| ship \| aircraft \| fishing-vessel`), `operator`, `status` (`available \| assigned \| en route \| on scene \| returning \| unavailable`), `position` (`GeoPoint`), `speedKnots` ≥ 0, `etaMinutes` ≥ 0, `distanceKm` ≥ 0, `maxRangeKm` ≥ 0, `serviceStatus` (`operational \| maintenance`), `availability` (`available \| assigned \| unavailable`), `assignedMissionId` (string \| null), `destination` (`GeoPoint` \| null), optional `assignedAt`, `dispatchedAt`, `arrivedAt`, `etaAt`, `notes`, `simulated` boolean (currently literal `true`; proposal widen for live).

### 3.14 Mission summary

`MissionSummary`: `missionId`, `missionCode`, `vesselId`, `vesselName`, `beaconId`, `signalId`, `detectedAt`, `confirmedAt` (string \| null), `assignedAt` (string \| null), `dispatchedAt` (string \| null), `rescueConfirmedAt` (string \| null), `resolvedAt`, `totalDurationSeconds`, `assignedAssetIds`, `assignedAssetNames`, `finalKnownPosition` (`GeoPoint`), `observationCount`, `finalSearchAreaRadiusKm`, `finalSearchAreaSemiMajorKm`, `finalSearchAreaSemiMinorKm`, `finalSearchAreaKm2`, `finalSearchAreaAt` (string \| null), `generatedAt`, `notice`.

### 3.15 Power and energy objects

`PowerAnalytics` is the legacy summary: `beaconId`, `batteryPercent`, `capacityMah`, `nominalVoltageV`, `chemistry`, `estimatedRemainingHours`, `estimatedLifeAtFullHours`, `averageCurrentMa`, `peakCurrentMa`, `txPeakPowerW`, `txIntervalSec`, `burstDurationMs`, `activeModeSec`, `sleepModeSec`, `dutyCyclePercent`, `energyUsedMah`, `sourceLabel`, `measurementNotice`, `hourlySeries`, `batterySeries`, `modeComparison`.

`EnergySnapshot`: `config: EnergyConfig`, `states: BeaconEnergyState[]`, `comparison: EnergyComparison`, `modelNotice`, `equations: string[]`, `assumptions: string[]`.

`EnergyConfig` fields (all required when `energy` is sent): `policyMode` (`fixed \| adaptive`), `batteryCapacityMah`, `batteryVoltageV`, `usableCapacityPercent`, `mcuActiveMa`, `mcuSleepMa`, `gnssAcquisitionMa`, `gnssTrackingMa`, `rfTransmitMa`, `standbyElectronicsMa`, `receiverCircuitMa`, `rfBurstDurationMs`, `gnssAcquisitionDurationSec`, `gnssTrackingDurationSec`, `baseTxIntervalSec`, `baseGnssSamplingIntervalSec`, `minTxIntervalSec`, `maxTxIntervalSec`, `minGnssIntervalSec`, `maxGnssIntervalSec`, `minPolicyDwellSec`, `lowBatteryThresholdPercent`, `criticalBatteryPercent`, `emergencyOverride`, `feedbackChannelEnabled`, `feedbackWindowSec`, `receptionProbability`, `syntheticSeed`, `uncertaintyGrowthKmPerHour`, `comparisonDurationHours`.

`BeaconEnergyState`: `beaconId`, `capacityMah`, `usableCapacityMah`, `remainingMah`, `batteryPercent`, `policy`, `policyLabel`, `policyExplanation`, `policySince`, `policySwitches`, `overrideActive`, `feedbackActive`, `transmitting`, `gnssEnabled`, `txIntervalSec`, `gnssSamplingIntervalSec`, `nextTransmissionSec`, `nextGnssSampleSec`, `transmissions`, `observationsReceived`, `gnssSamples`, `cumulativeChargeMah`, `cumulativeEnergyWh`, `instantaneousPowerMw`, `averageCurrentMa`, `averagePowerMw`, `estimatedRemainingHours` (number \| null), `energyPerObservationWh` (number \| null), `depleted`, `lastTransmissionAt`, `lastObservationAt`, `lastGnssSampleAt`, `lastAckAt`, `incidentResolved`, `batteryHistory`, `timeline`.

`EnergyComparison`: `baseline` and `adaptive` (`EnergyComparisonMetrics`), `energySavingsPercent` (number \| null), `durationHours`, `generatedAt`, `notice`, `equations`, `series`.

### 3.16 Events and notifications

`SystemEvent`: `id`, `timestamp` (UTC ISO), `category` (`signal \| mission \| system \| weather \| power`), `severity`, `message`, `source`.

`NotificationItem`: `id`, `timestamp` (UTC ISO), `title`, `body`, `severity`, `read` boolean.

---

## 4. Snapshot operations

### OP-01 `GET {apiBaseUrl}/snapshot` — full snapshot

**Status:** Implemented (frontend expectation). No backend is included.

**Purpose:** Load the full shared state required to render all pages, or to resynchronise after reconnect. The frontend also accepts full snapshots over WebSocket.

**Request:** no body. Optional `Authorization: Bearer <token>`. No required query parameters.

| Parameter | In | Required | Type | Notes |
| --- | --- | --- | --- | --- |
| `stationId` | query | optional | string | Proposal: filter or identify requested ground station; default from token/config |

**Response 200:** `SarSnapshot` (§3.2).

**Example (abridged):**

```json
{
  "scenario": {
    "name": "Bay of Bengal · MFV Sagarkanya",
    "description": "Live backend feed for review.",
    "region": "Bay of Bengal",
    "synthetic": false
  },
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "tick": 42,
  "vessels": [],
  "beacons": [],
  "distressSignals": [],
  "environment": { "observedAt": "2026-12-21T09:55:00.000Z", "source": "backend-environment", "validForHours": 6, "wind": { "speedKmh": 31.5, "speedKnots": 17, "fromDirectionDeg": 228, "fromLabel": "SW", "gustKmh": 42 }, "current": { "speedKnots": 1.4, "toDirectionDeg": 41, "toLabel": "NE", "seaSurfaceTempC": 28.6 }, "waveHeightM": 1.8, "visibilityKm": 9, "airTempC": 27.4, "pressureHpa": 1006, "cloudCoverPercent": 40 },
  "driftPredictions": [],
  "missions": [],
  "rescueAssets": [],
  "rfHistory": [],
  "rfStrengthSeries": [],
  "observations": [],
  "waveform": [],
  "decodedMessages": [],
  "power": { "beaconId": "EPIRB-IND-04172", "batteryPercent": 76, "capacityMah": 2600, "nominalVoltageV": 7.2, "chemistry": "backend-reported", "estimatedRemainingHours": 12, "estimatedLifeAtFullHours": 20, "averageCurrentMa": 82, "peakCurrentMa": 1100, "txPeakPowerW": 7.9, "txIntervalSec": 50, "burstDurationMs": 520, "activeModeSec": 12, "sleepModeSec": 38, "dutyCyclePercent": 24, "energyUsedMah": 566, "sourceLabel": "Backend values", "measurementNotice": "Backend supplied values. Frontend does not verify them.", "hourlySeries": [], "batterySeries": [], "modeComparison": [] },
  "receiver": { "stationId": "GS-LIVE-01", "name": "Ground station", "location": "Paradip", "mode": "simulated", "status": "online", "bandLabel": "406 MHz", "downlinkMhz": 1544.5, "antenna": "Yagi", "antennaGainDbi": 12, "lnaGainDb": 20, "noiseFloorDbm": -118, "uptimeSec": 3600, "lastSync": "2026-12-21T09:59:50.000Z", "packetsReceived": 10, "packetsDecoded": 9, "packetsDropped": 1, "cpuLoadPercent": 20, "temperatureC": 40, "firmware": "backend-0.1", "notice": "Backend source; frontend does not verify measurements." },
  "events": [],
  "notifications": []
}
```

**Units/timestamps:** §2.2. **Validation:** full object must pass `validateSnapshot`; required arrays must exist even when empty; finite numbers; valid WGS84 coordinates; valid UTC timestamps; `beacon.batteryPercent` 0–100; enum values must be valid. Invalid shape returns error state (no simulated fallback).

**Errors:** `401`, `403`, `404`, `429`, `500`, `503`. Network error/timeout/invalid JSON/invalid shape produce a frontend error state with a retry button. Timeout default: 8000 ms (`backend.connectTimeoutMs`).

---

## 5. Domain operations (proposed)

All endpoints in this section are **Proposed** unless stated otherwise. Base path `{apiBaseUrl}`. Every response may use the error envelope in §2.4.

### 5.1 System health and connection status

#### OP-02 `GET {apiBaseUrl}/health` — system health

**Purpose:** Let operators and integration checks confirm backend availability without downloading a full snapshot. Not called by the frontend yet; current connection state is inferred from `GET /snapshot` and the WebSocket.

**Request:** no body. Optional bearer token.

**Response 200 schema:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | `ok \| degraded \| unavailable` | yes | Overall health |
| `version` | string | yes | Backend/API version |
| `contractVersion` | string | recommended | e.g. `0.5-draft` |
| `time` | UTC ISO timestamp | yes | Server time |
| `components` | object | required | Keys such as `database`, `receiver`, `decoder`, `drift`, `websocket`; values `{ status, message? }` |
| `dataMode` | string | recommended | e.g. `live`, `replay`, `test` |

**Example:**

```json
{
  "status": "ok",
  "version": "0.1.0",
  "contractVersion": "0.5-draft",
  "time": "2026-12-21T10:00:00.000Z",
  "components": {
    "database": { "status": "ok" },
    "receiver": { "status": "ok" },
    "websocket": { "status": "ok", "message": "42 clients" }
  },
  "dataMode": "live"
}
```

**Validation:** HTTP 200 and valid JSON; frontend (when implemented) should treat non-200, timeout or invalid JSON as unavailable. **Errors:** `503` with component statuses when degraded/unavailable.

### 5.2 Distress beacons

#### OP-03 `GET {apiBaseUrl}/beacons` — list beacons

**Purpose:** Read all known distress/test/standby beacons. **Proposed.**

**Query:** optional `status` (`distress \| test \| standby \| offline`), `vesselId`, `kind` (`EPIRB \| PLB \| AIS-SART`).

**Response 200:** `{ "beacons": Beacon[], "count": number, "generatedAt": timestamp }`.

**Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "beacons": [
    {
      "id": "EPIRB-IND-04172",
      "shortId": "BCN-4172",
      "kind": "EPIRB",
      "vesselId": "vessel-sagarkanya",
      "frequencyMhz": 406.0372,
      "protocol": "406 MHz short message",
      "status": "distress",
      "mode": "active",
      "batteryPercent": 76,
      "batteryCapacityMah": 2600,
      "txIntervalSec": 50,
      "burstDurationMs": 520,
      "lastTransmission": "2026-12-21T09:59:38.000Z",
      "nextTransmissionSec": 12,
      "signalStrengthDbm": -103.8,
      "snrDb": 9.8,
      "registeredTo": "Registered owner record"
    }
  ]
}
```

**Validation:** `beaconId` query filters if supported; invalid enum returns `422`; each object must satisfy `Beacon` (§3.4). **Errors:** `400`, `422`, `429`, `500`, `503`.

#### OP-04 `GET {apiBaseUrl}/beacons/{beaconId}` — beacon detail

**Purpose:** Read one beacon and its energy/controller summary. **Proposed.**

**Request:** path `beaconId` (required, non-empty). **Response 200:** `Beacon` plus optional `{ "energy": BeaconEnergyState, "controller": ControllerState }` (see §5.15–5.16). **Example:** same object as OP-03 `beacons[0]` plus `"energy": { "beaconId": "EPIRB-IND-04172", "batteryPercent": 76, "remainingMah": 1778.4, "policy": "confirmed-distress", "transmitting": true, "txIntervalSec": 70, "gnssSamplingIntervalSec": 45 }`. **Errors:** `404` unknown beacon, `401`, `429`, `500`.

#### OP-05 `POST {apiBaseUrl}/beacons/{beaconId}/activate` — activate standby SOS

**Purpose:** Operator command that maps to the simulated **Simulate SOS** action. **Proposed; not implemented in live mode. Simulated only today.**

**Request body:**

```json
{
  "reason": "Manual activation reported by operator",
  "source": "operator-console",
  "requestId": "cmd-001",
  "clientTime": "2026-12-21T10:00:00.000Z"
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `reason` | yes | Short operator reason, max 280 chars |
| `source` | optional | Defaults to `operator-console` |
| `requestId` | recommended | Idempotency key; repeated request with same ID returns same result |
| `clientTime` | optional | UTC ISO; backend time is authoritative |

**Response 201:** `{ "accepted": true, "beacon": Beacon, "signal": DistressSignal, "mission": RescueMission | null, "eventId": "evt-…" }`. **Example:** `{ "accepted": true, "beacon": { "id": "EPIRB-IND-05208", "status": "distress" }, "signal": { "id": "DS-2703", "status": "unverified" }, "mission": null, "eventId": "evt-3001" }` (objects abridged for example only; real response must send full objects or document partial fields).

**Validation:** beacon must exist and be `standby`; reject `409` if already active/test/offline; reject `422` if `reason` invalid. **Errors:** `400`, `401`, `403`, `404`, `409`, `422`, `500`, `503`. The frontend currently disables this command in live mode until the endpoint is agreed.

### 5.3 Vessel information

#### OP-06 `GET {apiBaseUrl}/vessels` — list vessels

**Purpose:** Read vessel records. **Proposed.**

**Query:** optional `status`, `search` (name/registration/call sign), `limit`, `offset`.

**Response 200:** `{ "vessels": Vessel[], "count": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "vessels": [
    {
      "id": "vessel-sagarkanya",
      "name": "MFV Sagarkanya",
      "type": "Fishing trawler",
      "registration": "IND-OD-1234",
      "callSign": "VTSA1",
      "flag": "India",
      "crewCount": 7,
      "homePort": "Paradip",
      "lengthM": 25.4,
      "status": "distressed",
      "lastKnownPosition": { "lat": 20.418, "lon": 87.624, "timestamp": "2026-12-21T09:58:00.000Z", "accuracyKm": 0.6, "source": "decoded beacon fix" },
      "headingDeg": 43,
      "speedKnots": 2.0
    }
  ]
}
```

**Validation:** coordinates WGS84, `crewCount` integer ≥ 0, timestamps ISO UTC. **Errors:** `400`, `429`, `500`.

#### OP-07 `GET {apiBaseUrl}/vessels/{vesselId}` — vessel detail

**Purpose:** Read one vessel with latest position, beacon and active mission references. **Proposed.** **Response 200:** `Vessel` plus optional `{ "beaconIds": string[], "activeMissionId": string | null, "latestObservation": PositionObservation | null }`. **Example:** `{ "id": "vessel-sagarkanya", "name": "MFV Sagarkanya", "beaconIds": ["EPIRB-IND-04172"], "activeMissionId": "MS-2701", "latestObservation": null }` (full response must include all required `Vessel` fields). **Errors:** `404`, `429`, `500`.

### 5.4 Velocity estimates

#### OP-08 `GET {apiBaseUrl}/vessels/{vesselId}/velocity-estimate` — velocity estimate from observations

**Purpose:** Return the backend-computed least-squares/estimation equivalent of `estimateVelocityFromObservations`. **Proposed.** The frontend currently computes velocity from `observations` in the browser.

**Query:** optional `beaconId`, `windowMinutes` or `maxObservations`.

**Response 200:** `VelocityEstimate` + optional `{ "generatedAt": timestamp, "method": string }`.

**Example:**

```json
{
  "speedKnots": 2.0,
  "headingDeg": 43,
  "observationCount": 4,
  "spanSeconds": 2030,
  "fromTimestamp": "2026-12-21T09:25:00.000Z",
  "toTimestamp": "2026-12-21T09:58:50.000Z",
  "basis": "observations",
  "method": "least-squares"
}
```

**Validation:** at least 2 distinct, plausible observations for `basis: "observations"`; return `basis: "insufficient"` with `speedKnots: 0`, `headingDeg: 0`, `observationCount` ≤ 1, `fromTimestamp`/`toTimestamp` null when not available. **Errors:** `404` unknown vessel, `429`, `500`.

### 5.5 Satellite receiver status

#### OP-09 `GET {apiBaseUrl}/receiver/status` — ground receiver / satellite pass status

**Purpose:** Read receiver health and packet counters. The frontend also displays `receiver` from the snapshot. **Proposed.** This is receiver/backend status, not proof of a direct satellite link.

**Request:** optional `stationId`. **Response 200:** `ReceiverStatus` (§3.6) + optional `{ "satellitePass": { "id": string, "nextPassAt": timestamp | null, "status": string } }`. **Example:**

```json
{
  "stationId": "GS-LIVE-01",
  "name": "Ground station receiver",
  "location": "Paradip, Odisha",
  "mode": "simulated",
  "status": "online",
  "bandLabel": "406 MHz uplink",
  "downlinkMhz": 1544.5,
  "antenna": "Yagi array",
  "antennaGainDbi": 12,
  "lnaGainDb": 20,
  "noiseFloorDbm": -118,
  "uptimeSec": 3600,
  "lastSync": "2026-12-21T09:59:50.000Z",
  "packetsReceived": 10,
  "packetsDecoded": 9,
  "packetsDropped": 1,
  "cpuLoadPercent": 20,
  "temperatureC": 41.2,
  "firmware": "backend-0.1",
  "notice": "Backend receiver status. No direct satellite link is implied."
}
```

**Validation:** status enum; counters integers ≥ 0; CPU 0–100; `mode` must distinguish real vs simulated receiver (contract question). **Errors:** `404` unknown station, `503` receiver offline (with last known object if possible), `500`.

### 5.6 RF signals, decoded messages and observations

#### OP-10 `GET {apiBaseUrl}/signals` — list distress signals / RF alerts

**Purpose:** Read decoded/unverified distress alerts. **Proposed.**

**Query:** optional `status`, `beaconId`, `vesselId`, `severity`, `since` (UTC ISO), `limit`, `offset`.

**Response 200:** `{ "signals": DistressSignal[], "count": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "signals": [
    {
      "id": "DS-2701",
      "beaconId": "EPIRB-IND-04172",
      "vesselId": "vessel-sagarkanya",
      "receivedAt": "2026-12-21T09:23:16.000Z",
      "severity": "critical",
      "status": "confirmed",
      "category": "406 MHz distress alert",
      "summary": "Manual activation. Vessel adrift.",
      "frequencyMhz": 406.0372,
      "modulation": "Biphase L",
      "rssiDbm": -103.8,
      "snrDb": 9.8,
      "decoded": true,
      "satellitePass": "PASS-2026-12-21-01"
    }
  ]
}
```

**Validation:** timestamps ISO UTC; `severity`/`status` enums; `status: "false-alarm"` signals must not open missions. **Errors:** `400`, `422`, `429`, `500`.

#### OP-11 `GET {apiBaseUrl}/signals/{signalId}` — signal detail

**Purpose:** Read one signal, its decoded payload and RF frame. **Proposed.** **Response 200:** `DistressSignal` + optional `{ "rfObservation": RfObservation, "decodedMessages": DecodedMessage[] }`. **Example:** `{ "id": "DS-2701", "beaconId": "EPIRB-IND-04172", "status": "confirmed", "decodedPayload": { "beaconId": "EPIRB-IND-04172", "beaconKind": "EPIRB", "vesselId": "vessel-sagarkanya", "position": { "lat": 20.418, "lon": 87.624 }, "crcValid": true, "testFlag": false }, "rfObservation": null, "decodedMessages": [{ "field": "Battery", "value": "76 %" }] }` (real response must include all required `DistressSignal` fields). **Errors:** `404`, `429`, `500`.

#### OP-12 `POST {apiBaseUrl}/signals/{signalId}/decode-and-confirm` — confirm unverified alert

**Purpose:** Operator command that maps to **Decode and Confirm**. **Proposed; not implemented in live mode. Simulated only today.**

**Request body:**

```json
{
  "decision": "confirm",
  "notes": "Second frame CRC valid; position matches vessel.",
  "requestId": "cmd-002"
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `decision` | yes | `confirm` or `reject` (reject sets false-alarm; proposal) |
| `notes` | optional | Max 500 chars |
| `requestId` | recommended | Idempotency key |

**Response 200:** `{ "signal": DistressSignal, "mission": RescueMission | null, "observation": PositionObservation | null, "eventId": "evt-…" }`. **Example:** `{ "signal": { "id": "DS-2702", "status": "confirmed" }, "mission": { "id": "MS-2702", "status": "awaiting-assignment" }, "observation": { "id": "obs-120", "lat": 20.3, "lon": 87.7 }, "eventId": "evt-3002" }` (full objects in real response).

**Validation:** signal must exist and be `unverified`; already confirmed returns `409` or idempotent same result if same `requestId`; test frames cannot be confirmed (`422`); invalid position must be rejected with `422`. **Errors:** `400`, `401`, `403`, `404`, `409`, `422`, `500`.

#### OP-13 `GET {apiBaseUrl}/rf-observations` — RF burst log

**Purpose:** Read individual received RF bursts, including CRC errors and partial frames. **Proposed.**

**Query:** optional `beaconId`, `status`, `since`, `limit` (default 50, max 500), `offset`.

**Response 200:** `{ "observations": RfObservation[], "count": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "observations": [
    {
      "id": "rf-01",
      "timestamp": "2026-12-21T09:59:38.000Z",
      "beaconId": "EPIRB-IND-04172",
      "frequencyMhz": 406.0371,
      "rssiDbm": -103.8,
      "snrDb": 9.8,
      "elevationDeg": 61.4,
      "durationMs": 520,
      "frames": 2,
      "status": "decoded"
    }
  ]
}
```

**Validation:** `status` enum; `frames` integer ≥ 0; `rssiDbm`/`snrDb` finite; timestamps ISO UTC. **Errors:** `400`, `422`, `429`, `500`.

#### OP-14 `GET {apiBaseUrl}/signals/{signalId}/decoded-messages` — decoded field list

**Purpose:** Return the display-ready decoded message fields shown in the Signal Monitor. **Proposed.**

**Request:** path `signalId`. **Response 200:** `{ "signalId": "DS-2701", "messages": DecodedMessage[], "generatedAt": timestamp }`. **Example:**

```json
{
  "signalId": "DS-2701",
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "messages": [
    { "field": "Beacon ID", "value": "EPIRB-IND-04172" },
    { "field": "Latitude", "value": "20.4180° N" },
    { "field": "CRC", "value": "Valid (24-bit)" }
  ]
}
```

**Validation:** each item has non-empty `field` and string `value`. **Errors:** `404`, `429`, `500`.

#### OP-15 `GET {apiBaseUrl}/observations` — position observations

**Purpose:** Read decoded GNSS/estimated position fixes used for tracking, velocity and forecast input. **Proposed.**

**Query:** optional `vesselId`, `beaconId`, `signalId`, `since` (UTC ISO), `limit`, `offset`, order default newest first.

**Response 200:** `{ "observations": PositionObservation[], "count": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "observations": [
    {
      "id": "obs-p3",
      "timestamp": "2026-12-21T09:58:00.000Z",
      "beaconId": "EPIRB-IND-04172",
      "vesselId": "vessel-sagarkanya",
      "lat": 20.418,
      "lon": 87.624,
      "accuracyKm": 0.6,
      "source": "Decoded GNSS burst",
      "signalId": "DS-2701",
      "kind": "gnss"
    }
  ]
}
```

**Validation:** WGS84 range; `accuracyKm` ≥ 0; duplicate timestamps should not be counted twice; timestamps in the future beyond clock skew may be rejected with `422`; malformed payloads rejected. **Errors:** `400`, `422`, `429`, `500`.

### 5.7 Drift predictions and search-area uncertainty

#### OP-16 `GET {apiBaseUrl}/vessels/{vesselId}/drift-prediction` — latest drift forecast

**Purpose:** Read the latest drift prediction for one vessel, including drift vectors, uncertainty and assumptions. **Proposed.**

**Query:** optional `beaconId`, `horizonHours` (default all standard horizons `[0,1,3,6,12,24]`), `at` (UTC ISO). **Response 200:** `DriftPrediction` (§3.9). **Example:**

```json
{
  "vesselId": "vessel-sagarkanya",
  "beaconId": "EPIRB-IND-04172",
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "model": "backend-drift",
  "modelVersion": "0.1",
  "leewayPercent": 3.5,
  "leewayDriftKnots": 0.6,
  "totalDriftKnots": 2.0,
  "driftHeadingDeg": 43,
  "inputs": { "currentSpeedKnots": 1.4, "currentToDirectionDeg": 41, "windSpeedKnots": 17, "windToDirectionDeg": 48, "leewayPercent": 3.5 },
  "observationCount": 4,
  "initialUncertaintyKm": 0.3,
  "points": [
    { "hours": 6, "eta": "2026-12-21T16:00:00.000Z", "position": { "lat": 20.5642, "lon": 87.7689 }, "uncertaintyKm": 3.7, "semiMajorKm": 4.3, "semiMinorKm": 3.2, "areaKm2": 43, "speedKnots": 2.0, "headingDeg": 43, "confidencePercent": 80 }
  ],
  "assumptions": ["Current plus wind leeway model", "Uncertainty grows with forecast horizon"]
}
```

**Validation:** at least one point; each point needs ISO `eta`, valid position, non-negative uncertainty; `driftHeadingDeg` normalized 0–360; `confidencePercent` must be labelled as backend/model score, not statistical confidence unless the backend proves it. **Errors:** `404` no forecast/vessel, `429`, `500`.

#### OP-17 `POST {apiBaseUrl}/drift-predictions/recalculate` — what-if recalculation

**Purpose:** Operator what-if drift recalculation that maps to the simulated Drift Prediction sliders. **Proposed; not implemented in live mode. Simulated only today.**

**Request body:**

```json
{
  "vesselId": "vessel-sagarkanya",
  "inputs": {
    "currentSpeedKnots": 2.0,
    "currentToDirectionDeg": 90,
    "windSpeedKnots": 0,
    "windToDirectionDeg": 0,
    "leewayPercent": 0
  },
  "requestId": "cmd-drift-1"
}
```

| Field | Required | Validation |
| --- | --- | --- |
| `vesselId` | yes | Non-empty, existing vessel |
| `inputs` | yes | `DriftInputs`: speeds 0–150 kn, directions 0–360°, leeway 0–20% or backend-defined safe bounds |
| `requestId` | recommended | Idempotency key |

**Response 200:** `{ "prediction": DriftPrediction, "environment": EnvironmentalConditions | null, "eventId": "evt-…" }`. **Example:** `{ "prediction": { "vesselId": "vessel-sagarkanya", "beaconId": "EPIRB-IND-04172", "driftHeadingDeg": 90, "totalDriftKnots": 2.0, "points": [] }, "environment": null, "eventId": "evt-3100" }` (real response must include full `DriftPrediction`).

**Validation:** ranges above; resolved missions must reject recalculation `409`; input overrides should not silently alter other vessels. **Errors:** `400`, `401`, `403`, `404`, `409`, `422`, `500`.

#### OP-18 `GET {apiBaseUrl}/vessels/{vesselId}/search-area` — search-area uncertainty

**Purpose:** Return the search-area ellipse for planning and map display, derived from the drift forecast and observations. **Proposed.**

**Query:** optional `forecastHours` (default 6, allowed forecast horizons), `beaconId`.

**Response 200 schema:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `vesselId` | string | yes | Vessel |
| `beaconId` | string | yes | Source beacon |
| `forecastHours` | number ≥ 0 | yes | Selected horizon |
| `center` | `GeoPoint` | yes | Predicted datum at horizon |
| `radiusKm` | number ≥ 0 | yes | Geometric mean/uncertainty radius |
| `semiMajorKm` | number ≥ 0 | yes | Along drift direction |
| `semiMinorKm` | number ≥ 0 | yes | Across drift direction |
| `areaKm2` | number ≥ 0 | yes | Ellipse area; should equal π × semiMajor × semiMinor within tolerance |
| `generatedAt` | UTC ISO timestamp | yes | When computed |
| `sourceForecastAt` | UTC ISO timestamp | yes | `DriftPrediction.generatedAt` used |
| `method` | string | recommended | Description of uncertainty calculation |

**Example:**

```json
{
  "vesselId": "vessel-sagarkanya",
  "beaconId": "EPIRB-IND-04172",
  "forecastHours": 6,
  "center": { "lat": 20.5642, "lon": 87.7689 },
  "radiusKm": 3.7,
  "semiMajorKm": 4.3,
  "semiMinorKm": 3.2,
  "areaKm2": 43.0,
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "sourceForecastAt": "2026-12-21T10:00:00.000Z",
  "method": "backend uncertainty model"
}
```

**Validation:** `semiMajorKm ≥ semiMinorKm`; `radiusKm` > 0 unless exact known position case (proposal: allow 0 with explicit flag); `forecastHours` supported; `areaKm2` consistent with ellipse; 404 if no forecast. **Errors:** `400`, `404`, `422`, `500`.

### 5.8 Environmental data

#### OP-19 `GET {apiBaseUrl}/environment` — current environment conditions

**Purpose:** Read wind, current, waves and weather used for drift and display. **Proposed.**

**Query:** optional `lat`, `lon` or `region`; defaults to scenario datum. **Response 200:** `EnvironmentalConditions` (§3.11). **Example:**

```json
{
  "observedAt": "2026-12-21T09:55:00.000Z",
  "source": "backend-weather-provider",
  "validForHours": 6,
  "wind": { "speedKmh": 31.5, "speedKnots": 17, "fromDirectionDeg": 228, "fromLabel": "SW", "gustKmh": 42 },
  "current": { "speedKnots": 1.4, "toDirectionDeg": 41, "toLabel": "NE", "seaSurfaceTempC": 28.6 },
  "waveHeightM": 1.8,
  "visibilityKm": 9,
  "airTempC": 27.4,
  "pressureHpa": 1006,
  "cloudCoverPercent": 40
}
```

**Validation:** wind from-direction and current to-direction 0–360; speeds ≥ 0; `observedAt` ISO UTC; source must tell the truth about provider/simulation. **Errors:** `400`, `502` provider unavailable, `503`, `500`.

#### OP-20 `POST {apiBaseUrl}/environment/override` — manual what-if environment

**Purpose:** Apply a manual environment override for simulation/what-if. **Proposed; not implemented in live mode.** In the current frontend `EnvironmentSource` includes `manual` and `open-meteo`/`openweather` placeholders, but live providers are not connected.

**Request body:**

```json
{
  "windKnots": 0,
  "windFromDeg": 0,
  "currentKnots": 2.0,
  "currentToDeg": 90,
  "validForHours": 6,
  "reason": "What-if exercise",
  "requestId": "cmd-env-1"
}
```

**Response 200:** `{ "environment": EnvironmentalConditions, "driftPredictionsUpdated": string[] }`. **Example:** `{ "environment": { "observedAt": "2026-12-21T10:00:00.000Z", "source": "Manual operator override", "validForHours": 6, "wind": { "speedKmh": 0, "speedKnots": 0, "fromDirectionDeg": 0, "fromLabel": "N", "gustKmh": 0 }, "current": { "speedKnots": 2, "toDirectionDeg": 90, "toLabel": "E", "seaSurfaceTempC": 28.6 }, "waveHeightM": 1.8, "visibilityKm": 9, "airTempC": 27.4, "pressureHpa": 1006, "cloudCoverPercent": 40 }, "driftPredictionsUpdated": ["vessel-sagarkanya"] }`.

**Validation:** speeds 0–150 kn, directions 0–360°, `validForHours` 1–24 (proposal), reason non-empty. **Errors:** `400`, `401`, `403`, `422`, `500`.

### 5.9 Rescue missions

#### OP-21 `GET {apiBaseUrl}/missions` — list rescue missions

**Purpose:** Read open and historical missions. **Proposed.**

**Query:** optional `status`, `vesselId`, `beaconId`, `includeResolved` (default true), `limit`, `offset`.

**Response 200:** `{ "missions": RescueMission[], "count": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "missions": [
    {
      "id": "MS-2701",
      "code": "MS-2701",
      "title": "Operation Sagarkanya",
      "vesselId": "vessel-sagarkanya",
      "signalId": "DS-2701",
      "severity": "critical",
      "status": "searching",
      "openedAt": "2026-12-21T09:23:16.000Z",
      "coordinator": "MRCC",
      "coordinationCentre": "Chennai MRCC",
      "commsChannel": "VHF 16",
      "searchAreaRadiusKm": 3.7,
      "notes": "Vessel adrift.",
      "assets": [],
      "timeline": []
    }
  ]
}
```

**Validation:** mission status enum; `assets` and `timeline` arrays required; `searchAreaRadiusKm` ≥ 0; timestamps ISO UTC. **Errors:** `400`, `429`, `500`.

#### OP-22 `GET {apiBaseUrl}/missions/{missionId}` — mission detail

**Purpose:** Read one mission with assets and timeline. **Proposed.** **Response 200:** `RescueMission` (§3.12). **Example:** same object as OP-21 plus `"assets": []`, `"timeline": [{ "id": "tl-1", "timestamp": "2026-12-21T09:23:16.000Z", "title": "Mission opened", "detail": "Alert DS-2701 confirmed.", "severity": "critical" }]`. **Errors:** `404`, `429`, `500`.

#### OP-23 `GET {apiBaseUrl}/missions/{missionId}/summary` — mission summary

**Purpose:** Return the closure summary exported as JSON/CSV by the frontend. **Proposed.** The frontend also keeps `mission.summary` after resolution.

**Request:** path `missionId`. **Response 200:** `MissionSummary` (§3.14). **Example:**

```json
{
  "missionId": "MS-2701",
  "missionCode": "MS-2701",
  "vesselId": "vessel-sagarkanya",
  "vesselName": "MFV Sagarkanya",
  "beaconId": "EPIRB-IND-04172",
  "signalId": "DS-2701",
  "detectedAt": "2026-12-21T09:23:16.000Z",
  "confirmedAt": "2026-12-21T09:23:16.000Z",
  "assignedAt": "2026-12-21T09:30:00.000Z",
  "dispatchedAt": "2026-12-21T09:31:00.000Z",
  "rescueConfirmedAt": "2026-12-21T10:10:00.000Z",
  "resolvedAt": "2026-12-21T10:15:00.000Z",
  "totalDurationSeconds": 3104,
  "assignedAssetIds": ["asset-heli-1"],
  "assignedAssetNames": ["Simulated Rescue Helicopter H-1"],
  "finalKnownPosition": { "lat": 20.43, "lon": 87.63 },
  "observationCount": 12,
  "finalSearchAreaRadiusKm": 3.9,
  "finalSearchAreaSemiMajorKm": 4.4,
  "finalSearchAreaSemiMinorKm": 3.3,
  "finalSearchAreaKm2": 45.6,
  "finalSearchAreaAt": "2026-12-21T09:50:00.000Z",
  "generatedAt": "2026-12-21T10:15:00.000Z",
  "notice": "Mission summary from backend records."
}
```

**Validation:** summary exists only after resolution or when backend can compute it; duration non-negative; `assignedAssetIds`/`assignedAssetNames` same length and order. **Errors:** `404`, `409` summary not available yet (or return computed summary), `429`, `500`.

### 5.10 Rescue assets

#### OP-24 `GET {apiBaseUrl}/rescue-assets` — list rescue assets

**Purpose:** Read fleet registry and availability. **Proposed.**

**Query:** optional `availability`, `serviceStatus`, `type`, `missionId`.

**Response 200:** `{ "assets": RescueAsset[], "count": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "count": 1,
  "assets": [
    {
      "id": "asset-heli-1",
      "name": "Rescue Helicopter H-1",
      "type": "helicopter",
      "operator": "Coast Guard",
      "status": "available",
      "position": { "lat": 20.1, "lon": 86.7 },
      "speedKnots": 120,
      "etaMinutes": 16,
      "distanceKm": 55,
      "maxRangeKm": 300,
      "serviceStatus": "operational",
      "availability": "available",
      "assignedMissionId": null,
      "destination": null,
      "simulated": false
    }
  ]
}
```

**Validation:** `availability` and `status` consistent; a `maintenance` asset must be `unavailable`; position WGS84; speeds/ranges non-negative; `simulated` boolean (type widening proposed). **Errors:** `400`, `429`, `500`.

#### OP-25 `GET {apiBaseUrl}/rescue-assets/{assetId}` — asset detail

**Purpose:** Read one asset and assignment state. **Proposed.** **Response 200:** `RescueAsset`. **Example:** same as OP-24 `assets[0]`. **Errors:** `404`, `429`, `500`.

### 5.11 Asset assignment and dispatch

#### OP-26 `POST {apiBaseUrl}/missions/{missionId}/assets` — assign asset to mission

**Purpose:** Operator command that maps to simulated Assign Asset. **Proposed; not implemented in live mode. Simulated only today.**

**Request body:**

```json
{
  "assetId": "asset-heli-1",
  "requestId": "cmd-assign-1",
  "notes": "Nearest available asset"
}
```

**Response 200 or 201:** `{ "mission": RescueMission, "asset": RescueAsset, "eventId": "evt-…" }`. **Example:** `{ "mission": { "id": "MS-2702", "status": "asset-assigned" }, "asset": { "id": "asset-heli-1", "status": "assigned", "availability": "assigned", "assignedMissionId": "MS-2702" }, "eventId": "evt-3200" }` (full objects in real response).

**Validation:** mission must be open and in `awaiting-assignment` or `asset-assigned`; asset must exist, be `operational`, `available`, `assignedMissionId: null`, within range, and not assigned to another mission; duplicate assignment returns `409`; assignment does not dispatch automatically. Ineligible asset should return `409` with reason. **Errors:** `400`, `401`, `403`, `404`, `409`, `422`, `500`.

#### OP-27 `DELETE {apiBaseUrl}/missions/{missionId}/assets/{assetId}` — release/unassign asset

**Purpose:** Operator command that maps to simulated Release Asset. **Proposed; not implemented in live mode.**

**Request:** path `missionId`, `assetId`; optional body `{ "reason": "Reassign to closer mission", "requestId": "cmd-release-1" }`. **Response 200:** `{ "mission": RescueMission, "asset": RescueAsset, "eventId": "evt-…" }` (full objects). **Example:** `{ "mission": { "id": "MS-2702", "status": "awaiting-assignment" }, "asset": { "id": "asset-heli-1", "status": "available", "availability": "available", "assignedMissionId": null }, "eventId": "evt-3201" }`.

**Validation:** assignment must exist; mission must not be `rescue-confirmed` or `resolved` (`409` blocked transition); releasing releases destination/tasking fields and returns asset to pool. **Errors:** `400`, `401`, `403`, `404`, `409`, `500`.

#### OP-28 `POST {apiBaseUrl}/missions/{missionId}/dispatch` — dispatch mission

**Purpose:** Operator command that maps to simulated Dispatch Mission. **Proposed; not implemented in live mode.**

**Request body:** `{ "requestId": "cmd-dispatch-1", "notes": "Dispatch all assigned assets" }` (`notes` optional). **Response 200:** `{ "mission": RescueMission, "assets": RescueAsset[], "eventId": "evt-…" }`. **Example:** `{ "mission": { "id": "MS-2702", "status": "dispatched", "dispatchedAt": "2026-12-21T10:00:00.000Z" }, "assets": [], "eventId": "evt-3202" }`.

**Validation:** mission must have at least one assigned asset (`409` otherwise); valid from `asset-assigned`; already dispatched returns `409` unless same `requestId` (idempotent); marks mission `dispatched`, assigned assets `en route`. **Errors:** `400`, `401`, `403`, `404`, `409`, `500`.

### 5.12 Rescue confirmation and mission resolution

#### OP-29 `POST {apiBaseUrl}/missions/{missionId}/confirm-rescue` — operator confirms rescue success

**Purpose:** Record explicit operator confirmation that rescue succeeded. Maps to simulated Confirm Rescue. **Proposed; not implemented in live mode.**

**Request body:**

```json
{
  "confirmedBy": "operator-1",
  "notes": "Crew recovered by helicopter",
  "requestId": "cmd-confirm-1"
}
```

**Response 200:** `{ "mission": RescueMission, "eventId": "evt-…" }` (full mission). **Example:** `{ "mission": { "id": "MS-2702", "status": "rescue-confirmed", "rescueConfirmedAt": "2026-12-21T10:10:00.000Z" }, "eventId": "evt-3300" }`.

**Validation:** mission must be in `searching` or `en-route`/`dispatched` only when an asset is on scene (proposal: follow simulation rule that rescue confirmation is valid after search/arrival; backend must document exact rule); arrival must not automatically confirm; blocked transitions return `409`; confirmation does not release assets until resolution. **Errors:** `400`, `401`, `403`, `404`, `409`, `500`.

#### OP-30 `POST {apiBaseUrl}/missions/{missionId}/resolve` — resolve mission

**Purpose:** Close the incident, release assets, stop new observations/forecast updates for the incident, return beacon to standby/resolved policy, preserve history and create the summary. **Proposed; not implemented in live mode.**

**Request body:** `{ "notes": "Rescue complete", "requestId": "cmd-resolve-1" }` (optional body fields; `requestId` recommended).

**Response 200:** `{ "mission": RescueMission, "releasedAssets": RescueAsset[], "summary": MissionSummary, "eventId": "evt-…" }`. **Example:** `{ "mission": { "id": "MS-2702", "status": "resolved", "resolvedAt": "2026-12-21T10:15:00.000Z", "summary": {} }, "releasedAssets": [], "summary": { "missionId": "MS-2702", "missionCode": "MS-2702" }, "eventId": "evt-3301" }`.

**Validation:** valid from `rescue-confirmed` only (or backend-approved policy); already resolved `409` or idempotent same `requestId`; on success mission assets empty, linked assets available/assignedMissionId null, beacon returned standby with energy policy `resolved`, linked signal gets `resolvedAt`, history kept. **Errors:** `400`, `401`, `403`, `404`, `409`, `500`.

### 5.13 Energy telemetry

#### OP-31 `GET {apiBaseUrl}/beacons/{beaconId}/energy` — energy telemetry for one beacon

**Purpose:** Return battery state, component energy, timeline and history for one beacon. **Proposed.** If the backend supply includes `snapshot.energy`, the frontend will render it; otherwise the Power Analytics page shows that energy state is not available in live mode.

**Query:** optional `includeHistory=true`, `historyLimit` (default 180, max 1000), `includeTimeline=true`.

**Response 200 schema:** `BeaconEnergyState` (§3.15) + optional `{ "batteryHistory": BatteryHistoryPoint[], "timeline": EnergyTimelineEvent[], "componentShare": ComponentEnergyShare[], "source": "backend" | "simulated-model", "notice": string }`. Note: `batteryHistory` and `timeline` are already fields of `BeaconEnergyState`.

`BatteryHistoryPoint`: `{ "timestamp": UTC ISO, "percent": 0..100, "policy": EnergyPolicyKey }`.
`EnergyTimelineEvent`: `{ "id": string, "timestamp": UTC ISO, "kind": "tx" | "received" | "gnss" | "policy" | "override" | "depleted" | "resolved", "label": string, "detail": string }`.
`ComponentShare`: `{ "key", "label", "currentMa", "dutyPercent", "averageCurrentMa", "energyWhPerDay", "assumption" }`.

**Example:**

```json
{
  "beaconId": "EPIRB-IND-04172",
  "capacityMah": 2600,
  "usableCapacityMah": 2340,
  "remainingMah": 1778.4,
  "batteryPercent": 76,
  "policy": "confirmed-distress",
  "policyLabel": "Confirmed distress tracking",
  "policyExplanation": "Backend supplied policy explanation.",
  "policySince": "2026-12-21T09:55:00.000Z",
  "policySwitches": 1,
  "overrideActive": false,
  "feedbackActive": false,
  "transmitting": true,
  "gnssEnabled": true,
  "txIntervalSec": 70,
  "gnssSamplingIntervalSec": 45,
  "nextTransmissionSec": 12,
  "nextGnssSampleSec": 20,
  "transmissions": 42,
  "observationsReceived": 30,
  "gnssSamples": 34,
  "cumulativeChargeMah": 560,
  "cumulativeEnergyWh": 4.032,
  "instantaneousPowerMw": 1.44,
  "averageCurrentMa": 82,
  "averagePowerMw": 590.4,
  "estimatedRemainingHours": 21.7,
  "energyPerObservationWh": 0.1344,
  "depleted": false,
  "lastTransmissionAt": "2026-12-21T09:59:38.000Z",
  "lastObservationAt": "2026-12-21T09:59:38.000Z",
  "lastGnssSampleAt": "2026-12-21T09:59:05.000Z",
  "lastAckAt": null,
  "incidentResolved": false,
  "batteryHistory": [{ "timestamp": "2026-12-21T09:59:00.000Z", "percent": 76.1, "policy": "confirmed-distress" }],
  "timeline": [{ "id": "t-1", "timestamp": "2026-12-21T09:59:38.000Z", "kind": "tx", "label": "Transmission #42", "detail": "520 ms burst" }]
}
```

**Validation:** `remainingMah` 0..usableCapacity; `batteryPercent` 0–100; counts integers ≥ 0; `observationsReceived ≤ transmissions`; `depleted` true implies `remainingMah = 0`, `transmitting = false`, `gnssEnabled = false`; timestamps ISO UTC. **Errors:** `404` unknown beacon, `429`, `500`.

### 5.14 Adaptive controller state

#### OP-32 `GET {apiBaseUrl}/beacons/{beaconId}/energy/controller` — controller state

**Purpose:** Read controller policy, explanation, selected intervals, bounds and inputs used for decisions. **Proposed.** Simulation mode computes this locally in `src/utils/energy.ts`.

**Response 200 schema:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `beaconId` | string | yes | Beacon |
| `policy` | `EnergyPolicyKey` | yes | Current policy |
| `policyLabel` | string | yes | Display label |
| `policyExplanation` | string | yes | Must state if ground feedback/mission status was used; mark hypothetical feedback explicitly |
| `policySince` | UTC ISO timestamp | yes | Time of current policy |
| `policySwitches` | integer ≥ 0 | yes | Count |
| `overrideActive` | boolean | yes | Emergency override state |
| `feedbackActive` | boolean | yes | True only if feedback channel enabled/active |
| `transmitting` | boolean | yes | False for standby/resolved/depleted/test GNSS off etc. |
| `gnssEnabled` | boolean | yes | False in test/standby/resolved |
| `txIntervalSec` | number > 0 | yes | Seconds, within bounds |
| `gnssSamplingIntervalSec` | number > 0 | yes | Seconds, within bounds |
| `bounds` | object | yes | `{ minTxIntervalSec, maxTxIntervalSec, minGnssIntervalSec, maxGnssIntervalSec, minPolicyDwellSec }` |
| `inputs` | object | recommended | `{ batteryPercent, positionUncertaintyKm, timeSinceLastReceptionSec, timeSinceLastGnssFixSec, hasPositionFix, missionStatus, receptionOpportunity }` |
| `heldByDwell` | boolean | optional | Hysteresis active |
| `candidatePolicy` | `EnergyPolicyKey` | optional | Candidate when held |
| `localOnly` | boolean | yes | True when no ground feedback is used |

**Example:**

```json
{
  "beaconId": "EPIRB-IND-04172",
  "policy": "confirmed-distress",
  "policyLabel": "Confirmed distress tracking",
  "policyExplanation": "Beacon-local policy: uses only local GNSS timing, battery state and activation state.",
  "policySince": "2026-12-21T09:55:00.000Z",
  "policySwitches": 1,
  "overrideActive": false,
  "feedbackActive": false,
  "transmitting": true,
  "gnssEnabled": true,
  "txIntervalSec": 70,
  "gnssSamplingIntervalSec": 45,
  "bounds": { "minTxIntervalSec": 10, "maxTxIntervalSec": 300, "minGnssIntervalSec": 20, "maxGnssIntervalSec": 300, "minPolicyDwellSec": 10 },
  "inputs": { "batteryPercent": 76, "positionUncertaintyKm": 1.2, "timeSinceLastReceptionSec": null, "timeSinceLastGnssFixSec": 30, "hasPositionFix": true, "missionStatus": null, "receptionOpportunity": 0.5 },
  "heldByDwell": false,
  "localOnly": true
}
```

**Validation:** policy enum; intervals within bounds; `feedbackActive=false` ⇒ `localOnly=true` (or an explicit equivalent statement in explanation); `overrideActive` must never suppress urgent distress; test mode ignores override; resolved stops TX/GNSS; `observationsReceived ≤ transmissions`; `batteryPercent ≤ 100`; depleted stops TX/GNSS. **Errors:** `404`, `429`, `500`.

#### OP-33 `GET {apiBaseUrl}/energy/config` — controller/power configuration

**Purpose:** Read configurable energy assumptions or backend controller settings. **Proposed; simulated mode stores these locally in `AppSettings.energy`.** **Response 200:** `EnergyConfig` (§3.15) + optional `{ "source": "backend" | "simulated-assumptions" }`. **Example:** `{ "policyMode": "adaptive", "batteryCapacityMah": 2600, "batteryVoltageV": 7.2, "usableCapacityPercent": 90, "mcuActiveMa": 12, "mcuSleepMa": 0.05, "gnssAcquisitionMa": 28, "gnssTrackingMa": 18, "rfTransmitMa": 1100, "standbyElectronicsMa": 0.15, "receiverCircuitMa": 4.5, "rfBurstDurationMs": 520, "gnssAcquisitionDurationSec": 12, "gnssTrackingDurationSec": 8, "baseTxIntervalSec": 50, "baseGnssSamplingIntervalSec": 30, "minTxIntervalSec": 10, "maxTxIntervalSec": 300, "minGnssIntervalSec": 20, "maxGnssIntervalSec": 300, "minPolicyDwellSec": 10, "lowBatteryThresholdPercent": 25, "criticalBatteryPercent": 10, "emergencyOverride": false, "feedbackChannelEnabled": true, "feedbackWindowSec": 4, "receptionProbability": 1, "syntheticSeed": 2701, "uncertaintyGrowthKmPerHour": 0.8, "comparisonDurationHours": 6 }`. **Validation:** finite numbers; `minTx ≤ maxTx`; `minGnss ≥ gnssAcquisitionDurationSec + gnssTrackingDurationSec`; thresholds critical ≤ low; receptionProbability 0–1. **Errors:** `401`, `429`, `500`.

#### OP-34 `PATCH {apiBaseUrl}/energy/config` — update controller/power settings

**Purpose:** Update live controller/simulation assumptions. **Proposed; not implemented in live mode.** The frontend disables energy config controls in live mode and shows a clear message.

**Request body example:** partial `EnergyConfig` or full accepted config, e.g.

```json
{
  "policyMode": "adaptive",
  "emergencyOverride": false,
  "feedbackChannelEnabled": true,
  "minTxIntervalSec": 10,
  "maxTxIntervalSec": 300
}
```

**Response 200:** `{ "config": EnergyConfig, "applied": true, "eventId": "evt-…" }`. **Example:** `{ "config": { "policyMode": "adaptive", "minTxIntervalSec": 10, "maxTxIntervalSec": 300 }, "applied": true, "eventId": "evt-3400" }` (full config in real response).

**Validation:** same as OP-33; reject unknown fields or document forward compatibility; partial patch must not leave inconsistent bounds; feedback channel must be explicitly labelled hypothetical unless the backend really has an acknowledgement link; authorization required. **Errors:** `400`, `401`, `403`, `409` (live controller read-only mode), `422`, `500`.

#### OP-35 `GET {apiBaseUrl}/energy/comparison` — fixed vs adaptive comparison

**Purpose:** Return a backend-computed fair comparison for the Power Analytics comparison section. **Proposed.** Simulation mode computes this locally in `src/utils/energy.ts`; live mode shows backend energy state if provided in the snapshot.

**Query:** optional `durationHours` (0.25–48), `beaconId` or `scenario`.

**Response 200:** `EnergyComparison` (§3.15). **Example:**

```json
{
  "baseline": {
    "strategy": "fixed", "cumulativeEnergyWh": 1.54, "remainingMah": 2126, "remainingPercent": 90.9, "estimatedLifetimeHours": null,
    "transmissions": 432, "observations": 259, "meanObservationIntervalSec": 50, "maxObservationGapSec": 50,
    "detectionLatencySec": 0, "updateLatencySec": 50, "finalPositionUncertaintyKm": 0.61, "maxPositionUncertaintyKm": 0.65,
    "meanPositionUncertaintyKm": 0.62, "finalPolicy": "confirmed-distress", "policyChanges": 0
  },
  "adaptive": {
    "strategy": "adaptive", "cumulativeEnergyWh": 0.628, "remainingMah": 2253, "remainingPercent": 96.3, "estimatedLifetimeHours": null,
    "transmissions": 19, "observations": 11, "meanObservationIntervalSec": 100, "maxObservationGapSec": 100,
    "detectionLatencySec": 0, "updateLatencySec": 100, "finalPositionUncertaintyKm": 0.62, "maxPositionUncertaintyKm": 0.64,
    "meanPositionUncertaintyKm": 0.63, "finalPolicy": "rescue-approach", "policyChanges": 1
  },
  "energySavingsPercent": 59.2,
  "durationHours": 6,
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "notice": "Synthetic comparison. Not measured savings.",
  "equations": ["Energy savings % = (baseline Wh − adaptive Wh) ÷ baseline Wh × 100"],
  "series": [{ "hour": 1, "fixedPercent": 98.5, "adaptivePercent": 99.4, "fixedUncertaintyKm": 0.62, "adaptiveUncertaintyKm": 0.63 }]
}
```

Numbers above are illustrative only. The backend must compute values from its model and mark them as model results. **Validation:** same battery/hardware/initial conditions/duration/environment for both strategies; matched synthetic reception or documented matching; savings = formula and `null` when baseline energy ≤ 0 or invalid; show trade-offs; never send a hardcoded savings constant. **Errors:** `400`, `422`, `500`.

### 5.15 Mission summaries

Covered by OP-23 `GET /missions/{missionId}/summary` (see §5.9). Proposal: also include `summary` on resolved `RescueMission` objects in snapshots and mission responses.

### 5.16 System notifications (optional read endpoint)

#### OP-36 `GET {apiBaseUrl}/notifications` — notification list

**Purpose:** Read notification items for the top bar (also present in `SarSnapshot.notifications`). **Proposed.**

**Query:** optional `unreadOnly=true`, `limit`, `offset`. **Response 200:** `{ "notifications": NotificationItem[], "unreadCount": number, "generatedAt": timestamp }`. **Example:**

```json
{
  "generatedAt": "2026-12-21T10:00:00.000Z",
  "unreadCount": 1,
  "notifications": [
    { "id": "nt-1", "timestamp": "2026-12-21T09:59:38.000Z", "title": "New distress signal", "body": "EPIRB-IND-04172 burst decoded.", "severity": "critical", "read": false }
  ]
}
```

**Validation:** severity enum; read boolean; timestamps ISO UTC. **Errors:** `400`, `429`, `500`. Mark-as-read remains client-side in the current UI; a backend write endpoint is not defined.

---

## 6. WebSocket contract (proposed)

**URL:** `{wsUrl}` (default placeholder `ws://localhost:8000/ws/telemetry`; use `wss://` in production).
**Status:** Draft. The frontend already connects, validates frames, deduplicates snapshots/events, tracks connection state, times out, retries with backoff and cleans up. The backend contract below is proposed.

### 6.1 Connection and auth

- Browser `WebSocket` cannot send custom `Authorization` headers. **Question for Ayan:** use a query token (`?token=…` / short-lived ticket), a subprotocol, or a first client `auth` message. The current frontend simply opens `new WebSocket(wsUrl)`. Do not put long-lived secrets in logged URLs without agreement.
- The server may send a `hello` snapshot immediately after `open`. The current frontend accepts a full snapshot or `{ "type": "snapshot", "snapshot": … }` at any time.
- The client currently sends no application messages (no subscribe/ack/ping). Server should tolerate idle connections.
- TLS: use `wss://` when the frontend is served over HTTPS. Mixed content (`ws://` from HTTPS) is blocked by browsers.

### 6.2 Frame types accepted today

1. **Raw snapshot frame:** a complete `SarSnapshot` JSON object.
2. **Snapshot envelope:** `{ "type": "snapshot", "snapshot": <SarSnapshot> }`. The frontend validates `snapshot` and applies it.
3. **Realtime event envelope:** `{ "eventId": string, "type": string, "timestamp": UTC ISO, "sequence"?: integer ≥ 0, "source"?: string, "payload": object }`.

Unrecognised JSON, malformed JSON, invalid snapshots and invalid event envelopes are rejected with a clear error message. They do not replace state and do not crash the socket. The current UI applies **snapshot frames** to `SarSnapshot`; event envelopes are validated, deduplicated and delivered to an optional event callback, but the UI does not yet reduce event payloads into local state. Proposed event payloads below therefore include enough data for future reducers or for a follow-up snapshot.

### 6.3 Event envelope fields

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `eventId` | string | yes | Globally unique event ID (UUID/ULID). Reused on retries. |
| `type` | string | yes | Event name from §6.4; validator accepts unknown future strings for forward compatibility. |
| `timestamp` | UTC ISO timestamp | yes | When the backend generated the event. |
| `sequence` | integer ≥ 0 | recommended | Monotonic event sequence. The frontend does not reorder events and does not yet detect sequence gaps; see §6.6. |
| `source` | string | optional | Component that emitted the event. |
| `payload` | object | yes | Event-specific fields. |

Event envelope validation rejects empty `eventId`, non-string/empty `type`, invalid timestamp, non-object payload, negative/non-integer sequence. Duplicate `eventId` values are ignored by the frontend within a bounded recent cache (§6.5).

### 6.4 Proposed events

| Event `type` | When emitted | Required payload fields | Optional payload fields |
| --- | --- | --- | --- |
| `distress.detected` | Decoder creates a new unverified or confirmed distress signal | `signalId`, `beaconId`, `severity`, `status`, `receivedAt` | `vesselId`, `summary`, `satellitePass`, `rssiDbm`, `snrDb`, `position` (`GeoPoint`) |
| `signal.confirmed` | Operator or backend confirms/rejects a signal | `signalId`, `status`, `confirmedAt` | `missionId`, `observationId`, `decodedPayload` |
| `position.observation` | Valid new position fix is accepted | `observationId`, `beaconId`, `timestamp`, `lat`, `lon`, `accuracyKm` | `vesselId`, `signalId`, `kind` |
| `vessel.tracking.updated` | Vessel position/velocity/status estimate changes | `vesselId`, `updatedAt` | `position` (`GeoPoint`), `headingDeg`, `speedKnots`, `status`, `velocity` (`VelocityEstimate`) |
| `drift.forecast.updated` | A new drift forecast is generated or recalculated | `vesselId`, `beaconId`, `generatedAt` | `prediction` (`DriftPrediction`), `reason` (`scheduled`, `new-observation`, `what-if`, `environment`) |
| `rescue.mission.updated` | Mission created, status changed, asset assigned/dispatched/resolved, notes added | `missionId`, `status`, `updatedAt` | `vesselId`, `signalId`, `severity`, `assignedAssetIds`, `mission` (`RescueMission`), `reason` |
| `rescue.asset.updated` | Asset availability, assignment, position or status changes | `assetId`, `updatedAt` | `status`, `availability`, `assignedMissionId`, `position` (`GeoPoint`), `etaMinutes`, `distanceKm`, `asset` (`RescueAsset`) |
| `energy.battery.telemetry` | Battery/energy state changes for a beacon | `beaconId`, `timestamp`, `batteryPercent`, `remainingMah`, `policy` | `cumulativeEnergyWh`, `transmissions`, `observationsReceived`, `depleted`, `state` (`BeaconEnergyState`) |
| `energy.policy.changed` | Adaptive controller policy changes or override toggles | `beaconId`, `timestamp`, `policy`, `txIntervalSec`, `gnssSamplingIntervalSec` | `previousPolicy`, `policyExplanation`, `overrideActive`, `feedbackActive`, `heldByDwell`, `candidatePolicy`, `localOnly` |
| `system.notification` | Operator-facing notification is created | `notificationId`, `title`, `severity`, `timestamp` | `body`, `read`, `source`, `eventCategory` |

Additional rules:

- Payloads must use the same names, units and timestamp format as REST objects. Do not invent snake_case aliases if REST uses camelCase.
- `energy.battery.telemetry` and `energy.policy.changed` values are backend/model values. The UI must label them as backend-supplied, not measured, unless verified. The hypothetical feedback channel must be labelled explicit when ground information affects the policy explanation.
- `observationsReceived` must never exceed `transmissions`.
- `rescue.mission.updated` must reflect valid lifecycle transitions only; `rescue.asset.updated` must keep asset `availability` and `assignedMissionId` consistent.
- `position.observation` must not be emitted for duplicate timestamps or implausible jumps (or must include a rejection flag in a future event; rejection event is not yet defined).

**Example event frames:**

```json
{
  "eventId": "01J9Z3K4A1B2C3D4E5F6G7H8J9",
  "type": "position.observation",
  "timestamp": "2026-12-21T10:00:02.000Z",
  "sequence": 102,
  "source": "decoder",
  "payload": {
    "observationId": "obs-1001",
    "beaconId": "EPIRB-IND-04172",
    "vesselId": "vessel-sagarkanya",
    "signalId": "DS-2701",
    "timestamp": "2026-12-21T10:00:01.940Z",
    "lat": 20.4187,
    "lon": 87.6248,
    "accuracyKm": 0.6,
    "kind": "gnss"
  }
}
```

```json
{
  "eventId": "01J9Z3K4A1B2C3D4E5F6G7H8KA",
  "type": "energy.policy.changed",
  "timestamp": "2026-12-21T10:00:05.000Z",
  "sequence": 103,
  "source": "energy-controller",
  "payload": {
    "beaconId": "EPIRB-IND-04172",
    "timestamp": "2026-12-21T10:00:05.000Z",
    "previousPolicy": "emergency-acquisition",
    "policy": "confirmed-distress",
    "txIntervalSec": 70,
    "gnssSamplingIntervalSec": 45,
    "overrideActive": false,
    "feedbackActive": false,
    "localOnly": true,
    "policyExplanation": "Beacon-local policy: uses only local GNSS timing, battery state and activation state."
  }
}
```

### 6.5 Ordering and duplicate handling

- **Snapshots are authoritative.** Each accepted snapshot replaces the entire frontend snapshot state.
- The frontend ignores a snapshot with the same `(generatedAt, tick)` key as a recent accepted snapshot (bounded recent cache of 32 keys). Backend should use a monotonically increasing `tick` for new snapshots and keep `generatedAt` accurate.
- The frontend ignores realtime events whose `eventId` is in the recent cache (512 IDs, FIFO). Backend retries should reuse the same `eventId`; new events must use a new `eventId`.
- **Out-of-order events:** the frontend does not reorder events and does not yet request a resync on a `sequence` gap. Backend should send events in `sequence` order per connection. If an event is lost or arrives after a newer snapshot, the snapshot remains authoritative. Proposal for a later phase: gap detection plus `GET /snapshot` resync.
- After reconnect, the server should send a fresh full snapshot before or with incremental events. Frontend does not replay missed events; it waits for a snapshot (or REST reload).
- Duplicate events are not errors; duplicates are silent. Invalid envelopes produce a visible error message but keep the connection open.

### 6.6 Reconnection and stale data (implemented frontend behaviour)

- **States:** `connecting`, `connected`, `stale`, `error`, `disconnected` (plus `simulated` for local replica). UI badges, banner, sidebar and footer use the current state. The live badge is never green unless the socket is connected.
- **REST timeout:** `backend.connectTimeoutMs` default 8000 ms; aborts the request and shows an error state.
- **WebSocket open timeout:** same timeout; a socket that stays in `CONNECTING` is closed and retried.
- **Close/error:** socket closes → state `disconnected` (clean close) or `error` (socket error) with message; reconnect retries with exponential backoff starting at 1000 ms, capped at 15000 ms (multiples `1s, 2s, 4s, …`), attempt counter included in message.
- **Stale:** if connected but no accepted snapshot or valid event arrives within `max(15000 ms, 2 × connectTimeoutMs)`, state becomes `stale` with a warning message. A new snapshot clears stale. The last snapshot stays displayed with a stale banner; it is not replaced with simulated data.
- **Cleanup:** unsubscribing (mode switch, settings change, unmount) closes the socket, removes handlers, clears connect timeout, reconnect timer and stale timer, and stops callbacks.
- **No fallback:** connection failure never silently substitutes simulated data. Simulated and live state are cleared on mode change.
- **Future proposal:** heartbeat (`ping`/`pong`) or server `hello`; app-level ack; replay/resume token; sequence gap detection. None of these is implemented today.

---

## 7. Open questions requiring agreement with Ayan

1. API base path and versioning (`/api/v1` vs another prefix); OpenAPI export.
2. Authentication: required in production? Bearer token source and browser WebSocket auth mechanism.
3. Whether snapshots are the only source of truth and whether event payload reduction is needed soon.
4. Snapshot size and frequency limits; whether partial/delta updates are needed.
5. Exact `scenario.synthetic`, `receiver.mode` and `rescueAsset.simulated` representation for live data.
6. Which proposed endpoints are needed for the hackathon demo versus later.
7. Exact mission lifecycle rules for `confirm-rescue` and `resolve` (the current simulation requires `searching` → `rescue-confirmed` → `resolved`).
8. Energy values in live mode: computed by backend, simulated model in backend, or omitted? Must be labelled truthfully.
9. `power` legacy object vs `energy` snapshot consistency.
10. Error envelope fields and idempotency-key support.
11. CORS allowed origins and local development ports.
12. Polling fallback semantics (`backend.pollingSec` is currently reserved and unused).
13. WebSocket `sequence` scope, heartbeat, replay/resync and stale threshold.
14. Whether Ayan wants a generated TypeScript client/OpenAPI schema or the frontend keeps manual validation.

---

## 8. Contract change process

- This contract is **DRAFT**. Changes require agreement between frontend and backend owners.
- Update the contract version, date and changelog entry for breaking changes.
- Keep field names compatible with `src/types/index.ts` where possible. Add optional fields instead of renaming required fields.
- Update `src/services/liveContract.ts` validation, `scripts/test-integration.mjs` local-double tests and `docs/INTEGRATION_GUIDE.md` when the contract is approved.

### Changelog

| Version | Date | Change |
| --- | --- | --- |
| 0.5-draft | 2026-12-21 | Initial Phase 5 draft contract and live-readiness requirements. |
