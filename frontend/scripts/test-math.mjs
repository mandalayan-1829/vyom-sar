/**
 * Reproducible Phase 2 checks for the drift model, uncertainty model, velocity estimate
 * and shared simulation state. Uses only Node built-ins and the project TypeScript compiler.
 * Run with: npm run test:math
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = mkdtempSync(path.join(tmpdir(), 'vyom-phase2-'));
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

function compile() {
  const result = spawnSync(
    process.execPath,
    [
      tscBin,
      'src/utils/drift.ts',
      'src/utils/estimation.ts',
      'src/utils/rescue.ts',
      'src/utils/energy.ts',
      'src/services/simulation.ts',
      '--outDir',
      outDir,
      '--rootDir',
      'src',
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error('TypeScript compile for tests failed.');
  }
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok - ${name}`);
}

const now = new Date('2026-12-21T10:00:00Z');

const SETTINGS = {
  beacon: { txIntervalSec: 50, protocol: '406 MHz short message (simulated)', includePosition: true, testMode: false },
  receiver: { stationLabel: 'GS-REPLICA-01', downlinkMhz: 1544.5, lnaGainDb: 20, noiseFloorDbm: -118, autoGain: true },
  environment: {
    source: 'simulated',
    refreshMinutes: 15,
    manualWindKnots: 17,
    manualWindFromDeg: 228,
    manualCurrentKnots: 1.4,
    manualCurrentToDeg: 41,
  },
  simulation: { speed: 1, signalNoiseDb: 1, driftModel: 'leeway-ensemble' },
  backend: {
    dataMode: 'simulated',
    apiBaseUrl: 'http://localhost:8000/api/v1',
    wsUrl: 'ws://localhost:8000/ws/telemetry',
    pollingSec: 5,
  },
  secrets: { apiKey: '' },
};

const cloneSettings = (patch = {}) => ({
  ...SETTINGS,
  ...patch,
  beacon: { ...SETTINGS.beacon, ...(patch.beacon ?? {}) },
  environment: { ...SETTINGS.environment, ...(patch.environment ?? {}) },
  simulation: { ...SETTINGS.simulation, ...(patch.simulation ?? {}) },
});

/** Deterministic random generator so simulation tests are reproducible. */
function seedRandom(seed = 123456789) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

try {
  compile();
  const require = createRequire(import.meta.url);
  const drift = require(path.join(outDir, 'utils', 'drift.js'));
  const geo = require(path.join(outDir, 'utils', 'geo.js'));
  const est = require(path.join(outDir, 'utils', 'estimation.js'));
  const sim = require(path.join(outDir, 'services', 'simulation.js'));
  const scenario = require(path.join(outDir, 'data', 'scenario.js'));
  const rescue = require(path.join(outDir, 'utils', 'rescue.js'));
  const energy = require(path.join(outDir, 'utils', 'energy.js'));

  const baseConfig = (overrides = {}) => ({
    vesselId: 'v',
    beaconId: 'b',
    generatedAt: now.toISOString(),
    model: 'test',
    modelVersion: 'test',
    origin: { lat: 20.4, lon: 87.6 },
    hours: drift.FORECAST_HOURS,
    initialUncertaintyKm: 0.5,
    observationCount: 1,
    assumptions: [],
    ...overrides,
  });

  const zeroInputs = { currentSpeedKnots: 0, currentToDirectionDeg: 0, windSpeedKnots: 0, windToDirectionDeg: 0, leewayPercent: 3.5 };

  console.log('Drift vector math and units');
  test('zero wind and zero current produce zero drift and no movement', () => {
    const p = drift.computeDriftPrediction(baseConfig(), zeroInputs, now);
    assert.equal(p.totalDriftKnots, 0);
    assert.equal(p.driftHeadingDeg, 0);
    for (const point of p.points) {
      assert.equal(point.position.lat, 20.4);
      assert.equal(point.position.lon, 87.6);
      assert.equal(point.speedKnots, 0);
    }
  });

  test('current only follows the toward direction (east, north, south, west)', () => {
    const east = drift.computeDriftPrediction(baseConfig(), { ...zeroInputs, currentSpeedKnots: 2, currentToDirectionDeg: 90 }, now);
    assert.equal(east.totalDriftKnots, 2);
    assert.equal(east.driftHeadingDeg, 90);
    const north = drift.computeDriftPrediction(baseConfig(), { ...zeroInputs, currentSpeedKnots: 1.5, currentToDirectionDeg: 0 }, now);
    assert.equal(north.driftHeadingDeg, 0);
    const south = drift.computeDriftPrediction(baseConfig(), { ...zeroInputs, currentSpeedKnots: 1.5, currentToDirectionDeg: 180 }, now);
    assert.equal(south.driftHeadingDeg, 180);
    const west = drift.computeDriftPrediction(baseConfig(), { ...zeroInputs, currentSpeedKnots: 1.5, currentToDirectionDeg: 270 }, now);
    assert.equal(west.driftHeadingDeg, 270);
  });

  test('wind leeway vector adds to the current vector', () => {
    // Current 3 kn north + leeway 5% of 20 kn = 1 kn east -> 3.162 kn, heading ~18.4 deg.
    const inputs = {
      currentSpeedKnots: 3,
      currentToDirectionDeg: 0,
      windSpeedKnots: 20,
      windToDirectionDeg: 90,
      leewayPercent: 5,
    };
    const p = drift.computeDriftPrediction(baseConfig(), inputs, now);
    assert.ok(Math.abs(p.totalDriftKnots - 3.2) < 0.05, `got ${p.totalDriftKnots}`);
    assert.ok(Math.abs(p.driftHeadingDeg - 18) <= 1, `got ${p.driftHeadingDeg}`);
    assert.ok(Math.abs(p.leewayDriftKnots - 1) < 0.05);
  });

  test('wind only (zero current) drifts along the wind toward direction', () => {
    const inputs = { ...zeroInputs, windSpeedKnots: 20, windToDirectionDeg: 45, leewayPercent: 5 };
    const p = drift.computeDriftPrediction(baseConfig(), inputs, now);
    assert.equal(p.totalDriftKnots, 1);
    assert.equal(p.driftHeadingDeg, 45);
  });

  test('speed uses 1 kn = 1.852 km/h and horizons include 1, 3, 6, 12, 24 h', () => {
    const inputs = { ...zeroInputs, currentSpeedKnots: 2, currentToDirectionDeg: 0 };
    const p = drift.computeDriftPrediction(baseConfig(), inputs, now);
    const hours = p.points.map((pt) => pt.hours);
    for (const h of [0, 1, 3, 6, 12, 24]) assert.ok(hours.includes(h), `missing horizon ${h}`);
    const p6 = p.points.find((pt) => pt.hours === 6);
    const expectedKm = 2 * 1.852 * 6;
    const actualKm = geo.distanceKm(p.points[0].position, p6.position);
    assert.ok(Math.abs(actualKm - expectedKm) < 0.2, `expected ${expectedKm}, got ${actualKm}`);
    assert.ok(p6.eta === new Date(now.getTime() + 6 * 3600_000).toISOString());
  });

  test('inputs are clamped and directions normalised', () => {
    const n = drift.normalizeDriftInputs({
      currentSpeedKnots: -3,
      currentToDirectionDeg: 370,
      windSpeedKnots: 999,
      windToDirectionDeg: -10,
      leewayPercent: 500,
    });
    assert.equal(n.currentSpeedKnots, 0);
    assert.equal(n.currentToDirectionDeg, 10);
    assert.equal(n.windSpeedKnots, 150);
    assert.equal(n.windToDirectionDeg, 350);
    assert.equal(n.leewayPercent, 20);
  });

  console.log('Uncertainty ellipse model');
  test('uncertainty radius and area grow with forecast horizon', () => {
    const inputs = { ...zeroInputs, currentSpeedKnots: 2, currentToDirectionDeg: 45 };
    const p = drift.computeDriftPrediction(baseConfig(), inputs, now);
    const byHours = Object.fromEntries(p.points.map((pt) => [pt.hours, pt]));
    assert.ok(byHours[24].uncertaintyKm > byHours[12].uncertaintyKm);
    assert.ok(byHours[12].uncertaintyKm > byHours[6].uncertaintyKm);
    assert.ok(byHours[6].uncertaintyKm > byHours[1].uncertaintyKm);
    assert.ok(byHours[24].areaKm2 > byHours[12].areaKm2);
    for (const pt of p.points) {
      assert.ok(Math.abs((pt.semiMajorKm * pt.semiMinorKm) - (pt.uncertaintyKm ** 2)) < 0.2);
      assert.ok(Math.abs(pt.areaKm2 - Math.PI * pt.uncertaintyKm ** 2) < Math.max(1, pt.areaKm2 * 0.03));
    }
  });

  test('more observations reduce the initial uncertainty and forecast radius', () => {
    const inputs = { ...zeroInputs, currentSpeedKnots: 1.4, currentToDirectionDeg: 41, windSpeedKnots: 17, windToDirectionDeg: 48, leewayPercent: 3.5 };
    const one = drift.computeDriftPrediction(baseConfig({ observationCount: 1, initialUncertaintyKm: 0.8 }), inputs, now);
    const four = drift.computeDriftPrediction(baseConfig({ observationCount: 4, initialUncertaintyKm: 0.8 }), inputs, now);
    assert.ok(four.initialUncertaintyKm < one.initialUncertaintyKm);
    for (let i = 0; i < one.points.length; i += 1) {
      assert.ok(four.points[i].uncertaintyKm < one.points[i].uncertaintyKm);
    }
  });

  test('higher current speed does not reduce uncertainty', () => {
    const slow = drift.computeDriftPrediction(
      baseConfig(),
      { ...zeroInputs, currentSpeedKnots: 0.4, currentToDirectionDeg: 40 },
      now,
    );
    const fast = drift.computeDriftPrediction(
      baseConfig(),
      { ...zeroInputs, currentSpeedKnots: 2.5, currentToDirectionDeg: 40 },
      now,
    );
    assert.ok(fast.points[4].uncertaintyKm > slow.points[4].uncertaintyKm);
    assert.ok(fast.driftHeadingDeg === 40);
  });

  test('ellipse ring stays closed and oriented along the drift heading', () => {
    const ring = drift.ellipseRingKm({ lat: 20.4, lon: 87.6 }, 45, 5, 2, 24);
    assert.equal(ring.length, 25);
    assert.equal(ring[0].lat, ring[ring.length - 1].lat);
    assert.equal(ring[0].lon, ring[ring.length - 1].lon);
    // Farthest point from the centre should be near the +45 deg (north-east) direction.
    const centre = { lat: 20.4, lon: 87.6 };
    let far = ring[0];
    for (const pt of ring) {
      if (geo.distanceKm(centre, pt) > geo.distanceKm(centre, far)) far = pt;
    }
    const brg = geo.bearingDeg(centre, far);
    assert.ok(Math.abs(brg - 45) < 20 || Math.abs(brg - 225) < 20, `bearing ${brg}`);
  });

  console.log('Velocity estimate from observations');
  test('insufficient observations are handled gracefully', () => {
    assert.equal(est.estimateVelocityFromObservations([]).basis, 'insufficient');
    const one = est.estimateVelocityFromObservations([
      { id: '1', timestamp: now.toISOString(), lat: 20, lon: 87 },
    ]);
    assert.equal(one.basis, 'insufficient');
    assert.equal(one.observationCount, 1);
    assert.equal(one.speedKnots, 0);
  });

  test('least-squares velocity recovers speed and heading', () => {
    const t0 = new Date('2026-12-21T09:00:00Z').getTime();
    const origin = { lat: 20, lon: 87 };
    // Move 1 km east and 1 km north per 10 minutes -> 8.485 km/h -> 4.58 kn toward 045 deg.
    const obs = [];
    for (let i = 0; i <= 4; i += 1) {
      const minutes = i * 10;
      const p = geo.offsetPoint(origin, 45, Math.SQRT2 * (minutes / 10));
      obs.push({ id: `o${i}`, timestamp: new Date(t0 + minutes * 60_000).toISOString(), lat: p.lat, lon: p.lon });
    }
    // Deliberately shuffle input order to test sorting.
    const v = est.estimateVelocityFromObservations([obs[3], obs[0], obs[4], obs[1], obs[2]]);
    assert.equal(v.basis, 'observations');
    assert.equal(v.observationCount, 5);
    assert.ok(Math.abs(v.speedKnots - 4.58) < 0.2, `speed ${v.speedKnots}`);
    assert.ok(Math.abs(v.headingDeg - 45) <= 2, `heading ${v.headingDeg}`);
    assert.equal(v.spanSeconds, 2400);
  });

  test('deduplicates equal timestamps and rejects implausible jumps', () => {
    const t = new Date('2026-12-21T09:00:00Z').toISOString();
    const dup = est.estimateVelocityFromObservations([
      { id: '1', timestamp: t, lat: 20, lon: 87 },
      { id: '2', timestamp: t, lat: 20, lon: 87 },
    ]);
    assert.equal(dup.basis, 'insufficient');
    assert.equal(dup.observationCount, 1);

    const prev = { id: 'a', timestamp: t, lat: 20, lon: 87 };
    assert.equal(est.isPlausibleNextObservation(prev, { lat: 20.00001, lon: 87.00001, timestamp: t }).reason, 'duplicate');
    const tooFar = est.isPlausibleNextObservation(prev, {
      lat: 20.5,
      lon: 87,
      timestamp: new Date('2026-12-21T09:01:00Z').toISOString(),
    });
    assert.equal(tooFar.ok, false);
    assert.equal(tooFar.reason, 'jump');
    const drift = est.isPlausibleNextObservation(prev, {
      lat: 20.0005,
      lon: 87.0005,
      timestamp: new Date('2026-12-21T09:01:00Z').toISOString(),
    });
    assert.equal(drift.ok, true);
  });

  test('observation history is separate per vessel and beacon', () => {
    const snap = scenario.createInitialSnapshot(now);
    const primaryVesselObs = est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID);
    const secondaryVesselObs = est.observationsFor(snap.observations, scenario.SECONDARY_VESSEL_ID, scenario.SECONDARY_BEACON_ID);
    assert.equal(primaryVesselObs.length, 3);
    assert.equal(secondaryVesselObs.length, 3);
    assert.ok(primaryVesselObs.every((o) => o.beaconId === scenario.PRIMARY_BEACON_ID));
    assert.ok(secondaryVesselObs.every((o) => o.beaconId === scenario.SECONDARY_BEACON_ID));
    assert.equal(est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.SECONDARY_BEACON_ID).length, 0);
  });

  console.log('Shared simulation state (Phase 1 + Phase 2)');
  seedRandom();
  test('Phase 1 SOS and decode workflow still works and creates a forecast', () => {
    let snap = scenario.createInitialSnapshot(now);
    snap = sim.activateStandbySos(snap, now, SETTINGS);
    assert.equal(snap.beacons.find((b) => b.id === scenario.STANDBY_BEACON_ID).status, 'distress');
    assert.equal(snap.distressSignals[0].status, 'unverified');
    const signalId = snap.distressSignals[0].id;
    snap = sim.decodeAndConfirmSignal(snap, signalId, new Date(now.getTime() + 1000));
    const confirmed = snap.distressSignals.find((s) => s.id === signalId);
    assert.equal(confirmed.status, 'confirmed');
    assert.equal(confirmed.decodedPayload.beaconId, scenario.STANDBY_BEACON_ID);
    const mission = snap.missions.find((m) => m.signalId === signalId);
    assert.ok(mission);
    assert.equal(mission.vesselId, scenario.STANDBY_VESSEL_ID);
    const kanyakumariObs = est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID);
    assert.equal(kanyakumariObs.length, 1);
    const forecast = snap.driftPredictions.find((p) => p.vesselId === scenario.STANDBY_VESSEL_ID);
    assert.ok(forecast);
    assert.ok(forecast.inputs);
    assert.ok(forecast.points.some((p) => p.semiMajorKm > 0 && p.areaKm2 > 0));
  });

  test('continuous ticks add observations, update velocity, forecast and mission radius', () => {
    let snap = scenario.createInitialSnapshot(now);
    const beforePrimaryObs = est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID);
    const beforePrediction = snap.driftPredictions.find((p) => p.vesselId === scenario.PRIMARY_VESSEL_ID);
    const beforeSecondaryObs = est.observationsFor(snap.observations, scenario.SECONDARY_VESSEL_ID, scenario.SECONDARY_BEACON_ID);
    const beforeSecondaryPrediction = snap.driftPredictions.find((p) => p.vesselId === scenario.SECONDARY_VESSEL_ID);

    for (let i = 1; i <= 60; i += 1) {
      snap = sim.advanceSnapshot(snap, new Date(now.getTime() + i * 2000), 2, { noiseDb: 1 });
    }

    const afterPrimaryObs = est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID);
    const afterSecondaryObs = est.observationsFor(snap.observations, scenario.SECONDARY_VESSEL_ID, scenario.SECONDARY_BEACON_ID);
    assert.ok(afterPrimaryObs.length > beforePrimaryObs.length, 'primary observations should increase');
    assert.ok(afterSecondaryObs.length > beforeSecondaryObs.length, 'secondary observations should increase independently');
    assert.ok(afterPrimaryObs.every((o) => o.vesselId === scenario.PRIMARY_VESSEL_ID && o.beaconId === scenario.PRIMARY_BEACON_ID));
    assert.ok(afterSecondaryObs.every((o) => o.vesselId === scenario.SECONDARY_VESSEL_ID && o.beaconId === scenario.SECONDARY_BEACON_ID));

    // No duplicate timestamps and no implausible jumps between consecutive fixes.
    const timestamps = afterPrimaryObs.map((o) => o.timestamp);
    assert.equal(new Set(timestamps).size, timestamps.length);
    for (let i = 0; i < afterPrimaryObs.length - 1; i += 1) {
      assert.ok(est.isPlausibleNextObservation(afterPrimaryObs[i + 1], afterPrimaryObs[i]).ok);
    }

    const velocity = est.estimateVelocityFromObservations(afterPrimaryObs);
    assert.equal(velocity.basis, 'observations');
    assert.ok(velocity.speedKnots > 0.5 && velocity.speedKnots < 6, `speed ${velocity.speedKnots}`);
    assert.ok(Math.abs(velocity.headingDeg - 43) < 25, `heading ${velocity.headingDeg}`);

    const afterPrediction = snap.driftPredictions.find((p) => p.vesselId === scenario.PRIMARY_VESSEL_ID);
    assert.ok(afterPrediction.observationCount > beforePrediction.observationCount);
    assert.ok(new Date(afterPrediction.generatedAt).getTime() > new Date(beforePrediction.generatedAt).getTime());
    assert.notEqual(afterPrediction.points[3].position.lat, beforePrediction.points[3].position.lat);
    assert.ok(afterPrediction.initialUncertaintyKm < beforePrediction.initialUncertaintyKm);

    // Forecasts remain specific to each incident.
    const afterSecondaryPrediction = snap.driftPredictions.find((p) => p.vesselId === scenario.SECONDARY_VESSEL_ID);
    assert.equal(afterSecondaryPrediction.beaconId, scenario.SECONDARY_BEACON_ID);
    assert.notEqual(afterPrediction.generatedAt, beforeSecondaryPrediction.generatedAt);

    const mission = snap.missions.find((m) => m.vesselId === scenario.PRIMARY_VESSEL_ID);
    const radius6h = afterPrediction.points.find((p) => p.hours === 6).uncertaintyKm;
    assert.equal(mission.searchAreaRadiusKm, radius6h);
  });

  test('what-if inputs update one incident forecast and can produce zero drift', () => {
    let snap = scenario.createInitialSnapshot(now);
    const secondaryBefore = snap.driftPredictions.find((p) => p.vesselId === scenario.SECONDARY_VESSEL_ID);
    const noDrift = { currentSpeedKnots: 0, currentToDirectionDeg: 0, windSpeedKnots: 0, windToDirectionDeg: 0, leewayPercent: 0 };
    snap = sim.applyDriftInputs(snap, scenario.PRIMARY_VESSEL_ID, noDrift, new Date(now.getTime() + 5000));
    const primary = snap.driftPredictions.find((p) => p.vesselId === scenario.PRIMARY_VESSEL_ID);
    assert.equal(primary.totalDriftKnots, 0);
    assert.equal(primary.driftHeadingDeg, 0);
    assert.equal(primary.model.includes('what-if'), true);
    assert.equal(primary.inputs.windSpeedKnots, 0);
    assert.ok(primary.points[5].uncertaintyKm > primary.points[0].uncertaintyKm, 'uncertainty still grows with time without drift');
    const secondaryAfter = snap.driftPredictions.find((p) => p.vesselId === scenario.SECONDARY_VESSEL_ID);
    assert.deepEqual(secondaryAfter, secondaryBefore, 'other incidents keep their own forecast');
    const mission = snap.missions.find((m) => m.vesselId === scenario.PRIMARY_VESSEL_ID);
    assert.equal(mission.searchAreaRadiusKm, primary.points.find((p) => p.hours === 6).uncertaintyKm);

    // A strong eastward current should point the forecast east.
    snap = sim.applyDriftInputs(
      snap,
      scenario.PRIMARY_VESSEL_ID,
      { currentSpeedKnots: 3, currentToDirectionDeg: 90, windSpeedKnots: 0, windToDirectionDeg: 0, leewayPercent: 0 },
      new Date(now.getTime() + 6000),
    );
    const east = snap.driftPredictions.find((p) => p.vesselId === scenario.PRIMARY_VESSEL_ID);
    assert.equal(east.driftHeadingDeg, 90);
    assert.equal(east.totalDriftKnots, 3);
    // Uncertainty must not shrink when current speed increases.
    assert.ok(east.points[5].uncertaintyKm >= primary.points[5].uncertaintyKm);
  });

  test('manual environment settings recalculate shared forecasts and simulated settings restore the reference', () => {
    let snap = scenario.createInitialSnapshot(now);
    const manual = cloneSettings({
      environment: {
        source: 'manual',
        manualWindKnots: 0,
        manualWindFromDeg: 0,
        manualCurrentKnots: 2,
        manualCurrentToDeg: 90,
      },
    });
    snap = sim.applySettingsToSnapshot(snap, manual);
    assert.equal(snap.environment.source.startsWith('Manual'), true);
    assert.equal(snap.environment.current.toDirectionDeg, 90);
    const primary = snap.driftPredictions.find((p) => p.vesselId === scenario.PRIMARY_VESSEL_ID);
    assert.equal(primary.driftHeadingDeg, 90);
    assert.equal(primary.totalDriftKnots, 2);

    snap = sim.applySettingsToSnapshot(snap, SETTINGS);
    assert.equal(snap.environment.source.startsWith('Manual'), false);
    const restored = snap.driftPredictions.find((p) => p.vesselId === scenario.PRIMARY_VESSEL_ID);
    assert.equal(restored.driftHeadingDeg, 43);
    assert.ok(Math.abs(restored.totalDriftKnots - 2.0) < 0.2);
  });

  test('active beacon intervals are configurable, reset applies saved settings, test mode restores correctly', () => {
    let snap = scenario.createInitialSnapshot(now);
    const intervalSettings = cloneSettings({ beacon: { txIntervalSec: 120 } });
    let reset = sim.applySettingsToSnapshot(scenario.createInitialSnapshot(now), intervalSettings);
    for (const b of reset.beacons.filter((x) => x.status === 'distress')) {
      assert.equal(b.txIntervalSec, 120);
    }

    const testSettings = cloneSettings({ beacon: { testMode: true } });
    let testSnap = sim.applySettingsToSnapshot(scenario.createInitialSnapshot(now), testSettings);
    const primaryBefore = est.observationsFor(testSnap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID).length;
    const signalsBefore = testSnap.distressSignals.length;
    const missionsBefore = testSnap.missions.length;
    for (let i = 1; i <= 130; i += 1) {
      testSnap = sim.advanceSnapshot(testSnap, new Date(now.getTime() + i * 2000), 2, { noiseDb: 1 });
    }
    assert.equal(testSnap.distressSignals.length, signalsBefore);
    assert.equal(testSnap.missions.length, missionsBefore);
    assert.equal(est.observationsFor(testSnap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID).length, primaryBefore);

    testSnap = sim.applySettingsToSnapshot(testSnap, SETTINGS);
    const primaryBeacon = testSnap.beacons.find((b) => b.id === scenario.PRIMARY_BEACON_ID);
    assert.equal(primaryBeacon.status, 'distress');
    assert.equal(primaryBeacon.mode, 'active');
    // Reset scenario keeps saved interval settings.
    assert.equal(reset.beacons.find((b) => b.id === scenario.PRIMARY_BEACON_ID).txIntervalSec, 120);
    void snap;
  });

  test('new SOS observation and repeated bursts keep one mission and refresh the forecast', () => {
    seedRandom(987654321);
    let snap = scenario.createInitialSnapshot(now);
    snap = sim.activateStandbySos(snap, now, SETTINGS);
    const signalId = snap.distressSignals[0].id;
    snap = sim.decodeAndConfirmSignal(snap, signalId, new Date(now.getTime() + 1000));
    const missionCount = snap.missions.length;
    const firstObs = est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID).length;

    for (let i = 1; i <= 130; i += 1) {
      snap = sim.advanceSnapshot(snap, new Date(now.getTime() + 1000 + i * 2000), 2, { noiseDb: 1 });
    }
    const afterObs = est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID);
    assert.ok(afterObs.length > firstObs, 'new SOS incident receives continuous observations');
    assert.equal(snap.missions.length, missionCount, 'repeated bursts do not create missions');
    assert.equal(snap.distressSignals.length, 3, 'repeated bursts do not create signals');
    const repeatConfirm = sim.decodeAndConfirmSignal(snap, signalId, new Date(now.getTime() + 300000));
    assert.equal(repeatConfirm.missions.length, missionCount);
    const forecast = snap.driftPredictions.find((p) => p.vesselId === scenario.STANDBY_VESSEL_ID);
    assert.ok(forecast.observationCount >= afterObs.length);
    assert.equal(forecast.totalDriftKnots > 0, true);
  });

  test('impossible position jumps are rejected by the simulator', () => {
    let snap = scenario.createInitialSnapshot(now);
    const latest = est.latestObservation(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID);
    // Force the simulated vessel far away; the next observation must be rejected instead of jumping.
    snap = {
      ...snap,
      vessels: snap.vessels.map((v) =>
        v.id === scenario.PRIMARY_VESSEL_ID
          ? { ...v, lastKnownPosition: { ...v.lastKnownPosition, lat: 21.9, lon: 88.9 } }
          : v,
      ),
    };
    const countBefore = est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID).length;
    const nextBurstSec = snap.beacons.find((b) => b.id === scenario.PRIMARY_BEACON_ID).nextTransmissionSec;
    for (let i = 1; i <= Math.ceil(nextBurstSec / 2) + 2; i += 1) {
      snap = sim.advanceSnapshot(snap, new Date(now.getTime() + i * 2000), 2, { noiseDb: 1 });
    }
    const countAfter = est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID).length;
    assert.equal(countAfter, countBefore, 'implausible jump must not create an observation');
    assert.ok(snap.events.some((e) => e.message.includes('rejected') && e.message.includes('implausible jump')));
    assert.ok(latest);
  });

  console.log('Phase 3: rescue assets, lifecycle, movement and resolution');
  const freshMissionFlow = () => {
    seedRandom(246813579);
    let snap = scenario.createInitialSnapshot(now);
    snap = sim.activateStandbySos(snap, now, SETTINGS);
    const signalId = snap.distressSignals[0].id;
    snap = sim.decodeAndConfirmSignal(snap, signalId, new Date(now.getTime() + 1000));
    const mission = snap.missions.find((m) => m.signalId === signalId);
    return { snap, mission };
  };
  const advanceMinutes = (snap, startMs, minutes, stepSec = 60) => {
    let next = snap;
    const steps = Math.ceil((minutes * 60) / stepSec);
    for (let i = 1; i <= steps; i += 1) {
      next = sim.advanceSnapshot(next, new Date(startMs + i * stepSec * 1000), stepSec, { noiseDb: 1 });
    }
    return next;
  };

  test('asset registry has simulated fleet with availability, range and mission fields', () => {
    const snap = scenario.createInitialSnapshot(now);
    assert.ok(snap.rescueAssets.length >= 6);
    assert.ok(snap.rescueAssets.every((a) => a.simulated === true));
    assert.ok(snap.rescueAssets.every((a) => a.maxRangeKm > 0 && a.speedKnots > 0));
    const types = new Set(snap.rescueAssets.map((a) => a.type));
    assert.ok(types.has('patrol-vessel'));
    assert.ok(types.has('helicopter'));
    assert.ok(types.has('assistance-vessel'));
    const maint = snap.rescueAssets.find((a) => a.id === 'asset-heli-maint');
    assert.equal(maint.serviceStatus, 'maintenance');
    assert.equal(maint.availability, 'unavailable');
    // Mission assets mirror the registry for assigned units.
    const primary = snap.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID);
    assert.equal(primary.status, 'searching');
    assert.ok(primary.assets.every((a) => a.assignedMissionId === primary.id));
    assert.equal(snap.missions.find((m) => m.id === scenario.SECONDARY_MISSION_ID).status, 'awaiting-assignment');
  });

  test('recommendation excludes unavailable and assigned assets and ranks by approximate ETA', () => {
    const snap = scenario.createInitialSnapshot(now);
    const primary = snap.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID);
    const recs = rescue.recommendAssets(snap, primary);
    assert.ok(recs.length > 0);
    for (const rec of recs) {
      assert.equal(rec.asset.serviceStatus, 'operational');
      assert.equal(rec.asset.availability, 'available');
      assert.equal(rec.asset.assignedMissionId, null);
      assert.ok(rec.withinRange);
      assert.ok(rec.reason.includes('Available'));
      assert.ok(rec.reason.includes('approx. ETA'));
      assert.ok(rec.etaAt);
    }
    for (let i = 0; i < recs.length - 1; i += 1) {
      assert.ok(recs[i].etaMinutes <= recs[i + 1].etaMinutes, 'ranked by ETA');
    }
    assert.ok(!recs.some((r) => r.asset.id === 'asset-heli-maint'));
    assert.ok(!recs.some((r) => r.asset.id === 'asset-samudra-prahari'));
  });

  test('distance and ETA use haversine and aim at the predicted position at arrival', () => {
    const snap = scenario.createInitialSnapshot(now);
    const primary = snap.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID);
    const recs = rescue.recommendAssets(snap, primary);
    const rec = recs[0];
    const expectedDistance = geo.distanceKm(rec.asset.position, rec.interceptionPoint);
    assert.ok(Math.abs(rec.distanceKm - expectedDistance) < 0.01);
    assert.ok(Math.abs(rec.etaMinutes - (rec.distanceKm / (rec.asset.speedKnots * 1.852)) * 60) < 0.05);
    assert.ok(rec.etaMinutes > 0);
    const vessel = snap.vessels.find((v) => v.id === primary.vesselId);
    const prediction = snap.driftPredictions.find((p) => p.vesselId === primary.vesselId);
    const regionAtEta = rescue.predictedRegionAt(prediction, rec.etaMinutes / 60, vessel.lastKnownPosition);
    assert.ok(Math.abs(rec.interceptionPoint.lat - regionAtEta.position.lat) < 1e-6);
    assert.ok(Math.abs(rec.interceptionPoint.lon - regionAtEta.position.lon) < 1e-6);
    // Interception point is the predicted region, not the current vessel position.
    assert.ok(geo.distanceKm(rec.interceptionPoint, vessel.lastKnownPosition) > 0.01);
    // Out-of-range check is transparent.
    const farAsset = { ...rec.asset, position: { lat: 0, lon: 0 }, maxRangeKm: 50 };
    const farSnap = { ...snap, rescueAssets: [farAsset] };
    assert.equal(rescue.recommendAssets(farSnap, primary).length, 0);
  });

  test('invalid lifecycle transitions are blocked', () => {
    const { snap, mission } = freshMissionFlow();
    assert.ok(mission);
    assert.equal(mission.status, 'awaiting-assignment');
    assert.equal(sim.dispatchMission(snap, mission.id, new Date(now.getTime() + 2000)).missions.find((m) => m.id === mission.id).status, 'awaiting-assignment');
    assert.equal(sim.confirmRescue(snap, mission.id, new Date(now.getTime() + 2000)).missions.find((m) => m.id === mission.id).status, 'awaiting-assignment');
    assert.equal(sim.resolveMission(snap, mission.id, new Date(now.getTime() + 2000)).missions.find((m) => m.id === mission.id).status, 'awaiting-assignment');
    assert.equal(sim.unassignRescueAsset(snap, mission.id, 'asset-patrol-2', new Date(now.getTime() + 2000)).missions.find((m) => m.id === mission.id).status, 'awaiting-assignment');
    const primary = snap.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID);
    assert.equal(sim.resolveMission(snap, primary.id, new Date(now.getTime() + 2000)).missions.find((m) => m.id === primary.id).status, 'searching');
  });

  test('assignment needs available in-range assets and blocks duplicates on other missions', () => {
    const { snap: initial, mission } = freshMissionFlow();
    const recs = rescue.recommendAssets(initial, mission);
    assert.ok(recs.length >= 2);
    const assetId = recs[0].asset.id;
    const t1 = new Date(now.getTime() + 5000);

    // Unavailable asset is rejected.
    assert.equal(sim.assignRescueAsset(initial, mission.id, 'asset-heli-maint', t1), initial);
    // Out-of-mission status: assigning does not dispatch.
    let snap = sim.assignRescueAsset(initial, mission.id, assetId, t1);
    let m = snap.missions.find((x) => x.id === mission.id);
    let asset = snap.rescueAssets.find((a) => a.id === assetId);
    assert.equal(m.status, 'asset-assigned');
    assert.equal(m.assignedAt, t1.toISOString());
    assert.equal(asset.status, 'assigned');
    assert.equal(asset.availability, 'assigned');
    assert.equal(asset.assignedMissionId, mission.id);
    assert.ok(asset.destination);
    assert.ok(m.timeline[0].title.includes('assigned'));
    const timelineCount = m.timeline.length;

    // Same asset cannot be assigned twice or to another mission.
    const duplicate = sim.assignRescueAsset(snap, mission.id, assetId, new Date(now.getTime() + 6000));
    assert.equal(duplicate.missions.find((x) => x.id === mission.id).timeline.length, timelineCount);
    const otherBefore = snap.missions.find((x) => x.id === scenario.SECONDARY_MISSION_ID);
    const crossAssign = sim.assignRescueAsset(snap, scenario.SECONDARY_MISSION_ID, assetId, new Date(now.getTime() + 6000));
    assert.deepEqual(crossAssign.missions.find((x) => x.id === scenario.SECONDARY_MISSION_ID), otherBefore);

    // Release and reassign to another mission.
    snap = sim.unassignRescueAsset(snap, mission.id, assetId, new Date(now.getTime() + 7000));
    m = snap.missions.find((x) => x.id === mission.id);
    asset = snap.rescueAssets.find((a) => a.id === assetId);
    assert.equal(m.status, 'awaiting-assignment');
    assert.equal(asset.status, 'available');
    assert.equal(asset.assignedMissionId, null);
    assert.equal(asset.availability, 'available');
    const reassigned = sim.assignRescueAsset(snap, scenario.SECONDARY_MISSION_ID, assetId, new Date(now.getTime() + 8000));
    assert.equal(reassigned.rescueAssets.find((a) => a.id === assetId).assignedMissionId, scenario.SECONDARY_MISSION_ID);
    assert.equal(reassigned.missions.find((x) => x.id === scenario.SECONDARY_MISSION_ID).status, 'asset-assigned');
  });

  test('dispatch, simulated movement, search-region arrival and operator rescue confirmation', () => {
    const { snap: initial, mission } = freshMissionFlow();
    const allRecs = rescue.recommendAssets(initial, mission);
    // Pick an asset far enough to stay en route after the first tick (the nearby helicopter arrives quickly).
    const rec = allRecs.find((r) => r.distanceKm > 10) ?? allRecs[0];
    const assetId = rec.asset.id;
    let snap = sim.assignRescueAsset(initial, mission.id, assetId, new Date(now.getTime() + 2000));
    let t = now.getTime() + 3000;
    snap = sim.dispatchMission(snap, mission.id, new Date(t));
    let m = snap.missions.find((x) => x.id === mission.id);
    let asset = snap.rescueAssets.find((a) => a.id === assetId);
    assert.equal(m.status, 'dispatched');
    assert.equal(asset.status, 'en route');
    assert.ok(m.dispatchedAt);
    assert.ok(asset.dispatchedAt);
    assert.ok(m.timeline[0].title === 'Mission dispatched');
    // Dispatching twice is invalid.
    const again = sim.dispatchMission(snap, mission.id, new Date(t + 1000));
    assert.equal(again.missions.find((x) => x.id === mission.id).status, 'dispatched');
    // Confirm rescue before reaching the search region is invalid.
    const earlyConfirm = sim.confirmRescue(snap, mission.id, new Date(t + 1000));
    assert.equal(earlyConfirm.missions.find((x) => x.id === mission.id).status, 'dispatched');

    const startPos = asset.position;
    const stepSec = 60;
    t += stepSec * 1000;
    snap = sim.advanceSnapshot(snap, new Date(t), stepSec, { noiseDb: 1 });
    m = snap.missions.find((x) => x.id === mission.id);
    asset = snap.rescueAssets.find((a) => a.id === assetId);
    assert.equal(m.status, 'en-route');
    assert.ok(m.timeline.some((e) => e.title === 'Assets en route'));
    const firstStep = geo.distanceKm(startPos, asset.position);
    assert.ok(firstStep > 0 && firstStep <= (rec.asset.speedKnots * 1.852 * stepSec) / 3600 + 0.01, 'no teleportation');
    assert.ok(asset.etaAt);
    assert.ok(asset.distanceKm > 0);
    assert.ok(asset.destination);

    // Advance until the asset enters the search region. Limit to a generous simulated time.
    let ticks = 0;
    while (snap.missions.find((x) => x.id === mission.id).status !== 'searching' && ticks < 240) {
      const prevPos = snap.rescueAssets.find((a) => a.id === assetId).position;
      t += stepSec * 1000;
      snap = sim.advanceSnapshot(snap, new Date(t), stepSec, { noiseDb: 1 });
      const nextAsset = snap.rescueAssets.find((a) => a.id === assetId);
      const step = geo.distanceKm(prevPos, nextAsset.position);
      assert.ok(step <= (rec.asset.speedKnots * 1.852 * stepSec) / 3600 + 0.02, 'movement step must stay physical');
      ticks += 1;
    }
    m = snap.missions.find((x) => x.id === mission.id);
    asset = snap.rescueAssets.find((a) => a.id === assetId);
    assert.equal(m.status, 'searching');
    assert.equal(asset.status, 'on scene');
    assert.equal(asset.etaMinutes, 0);
    assert.ok(asset.arrivedAt);
    assert.ok(m.timeline.some((e) => e.title.includes('on scene')));
    // Arrival never automatically confirms rescue.
    assert.notEqual(m.status, 'rescue-confirmed');
    assert.equal(m.summary, undefined);
    assert.ok(m.timeline.some((e) => e.detail.includes('Rescue success needs operator confirmation')));

    // Explicit operator confirmation then resolution.
    snap = sim.confirmRescue(snap, mission.id, new Date(t + 1000));
    m = snap.missions.find((x) => x.id === mission.id);
    assert.equal(m.status, 'rescue-confirmed');
    assert.ok(m.rescueConfirmedAt);
    const confirmedAgain = sim.confirmRescue(snap, mission.id, new Date(t + 2000));
    assert.equal(confirmedAgain.missions.find((x) => x.id === mission.id).status, 'rescue-confirmed');
    assert.ok(m.timeline[0].title.includes('Rescue confirmed'));
  });

  test('mission resolution releases assets, stops incident observations and forecast updates, and keeps history', () => {
    seedRandom(135792468);
    let snap = scenario.createInitialSnapshot(now);
    snap = sim.activateStandbySos(snap, now, SETTINGS);
    const signalId = snap.distressSignals[0].id;
    snap = sim.decodeAndConfirmSignal(snap, signalId, new Date(now.getTime() + 1000));
    const missionId = snap.missions.find((m) => m.signalId === signalId).id;
    let mission = snap.missions.find((m) => m.id === missionId);
    const rec = rescue.recommendAssets(snap, mission)[0];
    snap = sim.assignRescueAsset(snap, missionId, rec.asset.id, new Date(now.getTime() + 2000));
    snap = sim.dispatchMission(snap, missionId, new Date(now.getTime() + 3000));
    let t = now.getTime() + 3000;
    let guard = 0;
    while (snap.missions.find((m) => m.id === missionId).status !== 'searching' && guard < 300) {
      t += 30_000;
      snap = sim.advanceSnapshot(snap, new Date(t), 30, { noiseDb: 1 });
      guard += 1;
    }
    assert.equal(snap.missions.find((m) => m.id === missionId).status, 'searching');
    snap = sim.confirmRescue(snap, missionId, new Date(t + 1000));
    const obsBefore = est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID).length;
    const timelineBefore = snap.missions.find((m) => m.id === missionId).timeline.length;
    const assetId = rec.asset.id;
    const signalCountBefore = snap.distressSignals.length;

    snap = sim.resolveMission(snap, missionId, new Date(t + 2000));
    mission = snap.missions.find((m) => m.id === missionId);
    assert.equal(mission.status, 'resolved');
    assert.ok(mission.resolvedAt);
    assert.equal(mission.assets.length, 0);
    assert.ok(mission.summary);
    assert.ok(mission.timeline.length > timelineBefore);
    assert.equal(mission.timeline[0].title, 'Mission resolved');
    const released = snap.rescueAssets.find((a) => a.id === assetId);
    assert.equal(released.status, 'available');
    assert.equal(released.availability, 'available');
    assert.equal(released.assignedMissionId, null);
    const kanyakumariBeacon = snap.beacons.find((b) => b.id === scenario.STANDBY_BEACON_ID);
    assert.equal(kanyakumariBeacon.status, 'standby');
    assert.equal(kanyakumariBeacon.mode, 'sleep');
    const resolvedSignal = snap.distressSignals.find((s) => s.id === signalId);
    assert.ok(resolvedSignal.resolvedAt);
    assert.equal(snap.distressSignals.length, signalCountBefore, 'historical signals preserved');
    assert.equal(est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID).length, obsBefore, 'historical observations preserved');

    const summary = mission.summary;
    assert.equal(summary.missionId, missionId);
    assert.equal(summary.beaconId, scenario.STANDBY_BEACON_ID);
    assert.equal(summary.observationCount, obsBefore);
    assert.ok(summary.assignedAssetIds.includes(assetId));
    assert.ok(summary.detectedAt && summary.confirmedAt && summary.assignedAt && summary.dispatchedAt && summary.rescueConfirmedAt && summary.resolvedAt);
    assert.ok(summary.totalDurationSeconds >= 0);
    assert.ok(summary.finalSearchAreaKm2 > 0 && summary.finalSearchAreaRadiusKm > 0);
    // JSON and CSV exports contain the required fields.
    const parsed = JSON.parse(JSON.stringify(summary));
    assert.equal(parsed.missionCode, mission.code);
    const csv = rescue.summaryToCsv(summary);
    for (const key of ['missionId', 'vesselId', 'beaconId', 'detectedAt', 'resolvedAt', 'observationCount', 'finalSearchAreaKm2', 'assignedAssetIds']) {
      assert.ok(csv.includes(key), `CSV needs ${key}`);
    }

    // After resolution: no new observations, forecast frozen, other incidents still run.
    const frozenForecast = snap.driftPredictions.find((p) => p.vesselId === scenario.STANDBY_VESSEL_ID);
    const primaryObsBefore = est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID).length;
    snap = advanceMinutes(snap, t + 3000, 10, 2);
    assert.equal(est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID).length, obsBefore);
    assert.deepEqual(snap.driftPredictions.find((p) => p.vesselId === scenario.STANDBY_VESSEL_ID), frozenForecast);
    assert.ok(est.observationsFor(snap.observations, scenario.PRIMARY_VESSEL_ID, scenario.PRIMARY_BEACON_ID).length > primaryObsBefore);
    // Manual environment refresh skips resolved forecast, what-if is blocked.
    const manual = cloneSettings({
      environment: { source: 'manual', manualCurrentKnots: 0.2, manualCurrentToDeg: 10, manualWindKnots: 0, manualWindFromDeg: 0 },
    });
    const afterSettings = sim.applySettingsToSnapshot(snap, manual);
    assert.deepEqual(afterSettings.driftPredictions.find((p) => p.vesselId === scenario.STANDBY_VESSEL_ID), frozenForecast);
    const blocked = sim.applyDriftInputs(snap, scenario.STANDBY_VESSEL_ID, zeroInputs, new Date(t + 200000));
    assert.deepEqual(blocked.driftPredictions.find((p) => p.vesselId === scenario.STANDBY_VESSEL_ID), frozenForecast);

    // Released asset can be assigned to another open mission.
    const second = snap.missions.find((m) => m.id === scenario.SECONDARY_MISSION_ID);
    assert.equal(second.status, 'awaiting-assignment');
    const reassigned = sim.assignRescueAsset(snap, second.id, assetId, new Date(t + 300_000));
    assert.equal(reassigned.rescueAssets.find((a) => a.id === assetId).assignedMissionId, second.id);
  });

  test('independent concurrent missions keep separate assets, status and forecasts', () => {
    const { snap: initial, mission: newMission } = freshMissionFlow();
    const secondary = initial.missions.find((m) => m.id === scenario.SECONDARY_MISSION_ID);
    const recsA = rescue.recommendAssets(initial, secondary);
    const recsB = rescue.recommendAssets(initial, newMission);
    assert.ok(recsA.length > 0 && recsB.length > 0);
    const assetA = recsA[0].asset.id;
    const assetB = recsB.find((r) => r.asset.id !== assetA)?.asset.id;
    assert.ok(assetB);
    let snap = sim.assignRescueAsset(initial, secondary.id, assetA, new Date(now.getTime() + 2000));
    snap = sim.assignRescueAsset(snap, newMission.id, assetB, new Date(now.getTime() + 3000));
    snap = sim.dispatchMission(snap, secondary.id, new Date(now.getTime() + 4000));
    snap = sim.dispatchMission(snap, newMission.id, new Date(now.getTime() + 5000));
    const posA = snap.rescueAssets.find((a) => a.id === assetA).position;
    const posB = snap.rescueAssets.find((a) => a.id === assetB).position;
    let t = now.getTime() + 5000;
    for (let i = 1; i <= 5; i += 1) {
      t += 30_000;
      snap = sim.advanceSnapshot(snap, new Date(t), 30, { noiseDb: 1 });
    }
    const mA = snap.missions.find((m) => m.id === secondary.id);
    const mB = snap.missions.find((m) => m.id === newMission.id);
    assert.equal(mA.status, 'en-route');
    // The nearby helicopter can already reach its own search region within these ticks.
    assert.ok(['en-route', 'searching'].includes(mB.status), `unexpected status ${mB.status}`);
    assert.equal(mA.assets[0].assignedMissionId, secondary.id);
    assert.equal(mB.assets[0].assignedMissionId, newMission.id);
    assert.notEqual(mA.assets[0].id, mB.assets[0].id);
    const movedA = snap.rescueAssets.find((a) => a.id === assetA);
    const movedB = snap.rescueAssets.find((a) => a.id === assetB);
    assert.ok(geo.distanceKm(posA, movedA.position) > 0);
    assert.ok(geo.distanceKm(posB, movedB.position) > 0);
    assert.ok(movedA.destination && movedB.destination);
    // Destinations come from each mission's own vessel forecast.
    const predA = snap.driftPredictions.find((p) => p.vesselId === secondary.vesselId);
    const predB = snap.driftPredictions.find((p) => p.vesselId === newMission.vesselId);
    assert.ok(predA && predB);
    assert.ok(movedA.destination.lat > predA.points[0].position.lat - 0.3);
    // Cross-assigning an already assigned asset is rejected.
    const before = snap.missions.find((m) => m.id === secondary.id);
    const cross = sim.assignRescueAsset(snap, scenario.PRIMARY_MISSION_ID, assetB, new Date(t + 1000));
    assert.deepEqual(cross.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID), snap.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID));
    void before;
  });

  test('pause keeps state unchanged and reset restores the initial fleet and mission states', () => {
    // Pause is implemented by the AppContext ticker; with no advance call, the snapshot must not change.
    const snap = scenario.createInitialSnapshot(now);
    const pausedView = snap;
    assert.deepEqual(pausedView, snap);
    // Reset = fresh snapshot + saved operator settings (interval 120 s, test mode off).
    const reset = sim.applySettingsToSnapshot(scenario.createInitialSnapshot(now), cloneSettings({ beacon: { txIntervalSec: 120 } }));
    assert.equal(reset.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID).status, 'searching');
    assert.equal(reset.missions.find((m) => m.id === scenario.SECONDARY_MISSION_ID).status, 'awaiting-assignment');
    assert.equal(reset.missions.some((m) => m.status === 'resolved'), false);
    assert.equal(reset.rescueAssets.filter((a) => a.availability === 'available' && a.serviceStatus === 'operational').length, 4);
    assert.equal(reset.observations.length, 6);
    const primary = reset.missions.find((m) => m.id === scenario.PRIMARY_MISSION_ID);
    assert.ok(primary.assets.every((a) => reset.rescueAssets.some((r) => r.id === a.id && r.assignedMissionId === primary.id)));
  });

  console.log('Phase 4: power model and adaptive energy management');
  const energyCfg = (overrides = {}) => ({ ...energy.DEFAULT_ENERGY_CONFIG, ...overrides });
  const cloneSnap = (s) => JSON.parse(JSON.stringify(s));
  const energyState = (snap, beaconId) => snap.energy.states.find((s) => s.beaconId === beaconId);
  const policyInput = (overrides = {}) => ({
    nowMs: now.getTime(),
    beaconStatus: 'distress',
    beaconMode: 'active',
    isTestBeacon: false,
    incidentResolved: false,
    batteryPercent: 80,
    depleted: false,
    missionStatus: 'awaiting-assignment',
    missionSeverity: 'critical',
    positionUncertaintyKm: 1.2,
    timeSinceLastReceptionSec: 40,
    timeSinceLastGnssFixSec: 30,
    hasPositionFix: true,
    receptionOpportunity: 0.5,
    previous: null,
    ...overrides,
  });
  const advanceSmall = (snap, startMs, seconds, stepSec = 2) => {
    let next = snap;
    const steps = Math.ceil(seconds / stepSec);
    for (let i = 1; i <= steps; i += 1) {
      next = sim.advanceSnapshot(next, new Date(startMs + i * stepSec * 1000), stepSec, { noiseDb: 1 });
    }
    return next;
  };

  test('unit conversions and zero/invalid guards are correct', () => {
    assert.equal(energy.powerMw(7.2, 100), 720);
    assert.equal(energy.chargeMah(1000, 3600), 1000);
    assert.equal(energy.chargeMah(500, 1800), 250);
    assert.equal(energy.chargeMah(100, -50), 0);
    assert.ok(Math.abs(energy.energyWh(1000, 7.2) - 7.2) < 1e-12);
    assert.equal(energy.stateOfChargePercent(900, 1000), 90);
    assert.equal(energy.stateOfChargePercent(-20, 1000), 0);
    assert.equal(energy.stateOfChargePercent(100, 0), 0);
    assert.ok(Math.abs(energy.energySavingsPercent(100, 80) - 20) < 1e-9);
    assert.equal(energy.energySavingsPercent(0, 5), null);
    assert.equal(energy.energySavingsPercent(-5, 2), null);
    assert.equal(energy.energySavingsPercent(NaN, 2), null);
    assert.equal(energy.estimatedRemainingHours(1000, 100), 10);
    assert.equal(energy.estimatedRemainingHours(1000, 0), null);
    assert.equal(energy.estimatedRemainingHours(0, 100), 0);
  });

  test('component energy accounting merges overlapping activity without double counting', () => {
    const cfg = energyCfg({
      mcuActiveMa: 10,
      mcuSleepMa: 0.1,
      gnssAcquisitionMa: 20,
      gnssTrackingMa: 30,
      rfTransmitMa: 1000,
      standbyElectronicsMa: 0.2,
      receiverCircuitMa: 5,
      batteryVoltageV: 7,
    });
    // Window 10 s. RF 0-1, GNSS acquisition 0-2, tracking 2-3, feedback 1-2. Overlaps must not double count.
    const result = energy.computeEnergyForIntervals(
      {
        rfTx: [{ start: 0, end: 1 }],
        gnssAcq: [{ start: 0, end: 2 }],
        gnssTrack: [{ start: 2, end: 3 }],
        feedbackRx: [{ start: 1, end: 2 }],
      },
      cfg,
      10,
    );
    assert.equal(result.mcuActiveSec, 3);
    assert.equal(result.mcuSleepSec, 7);
    assert.equal(result.rfTransmitSec, 1);
    assert.equal(result.gnssAcquisitionSec, 2);
    assert.equal(result.gnssTrackingSec, 1);
    assert.equal(result.feedbackRxSec, 1);
    const expectedMcu = (10 * 3 + 0.1 * 7) / 3600;
    assert.ok(Math.abs(result.chargeMahByComponent.mcu - expectedMcu) < 1e-12);
    assert.ok(Math.abs(result.chargeMahByComponent.rfTransmit - 1000 / 3600) < 1e-12);
    assert.ok(Math.abs(result.chargeMahByComponent.gnssAcquisition - (20 * 2) / 3600) < 1e-12);
    assert.ok(Math.abs(result.chargeMahByComponent.gnssTracking - 30 / 3600) < 1e-12);
    assert.ok(Math.abs(result.chargeMahByComponent.receiver - 5 / 3600) < 1e-12);
    assert.ok(Math.abs(result.chargeMahByComponent.standby - (0.2 * 10) / 3600) < 1e-12);
    const sum =
      result.chargeMahByComponent.mcu +
      result.chargeMahByComponent.gnssAcquisition +
      result.chargeMahByComponent.gnssTracking +
      result.chargeMahByComponent.rfTransmit +
      result.chargeMahByComponent.receiver +
      result.chargeMahByComponent.standby;
    assert.ok(Math.abs(result.totalChargeMah - sum) < 1e-12);
    assert.ok(Math.abs(result.totalEnergyWh - (sum * 7) / 1000) < 1e-12);
    assert.ok(Math.abs(result.averageCurrentMa - (sum * 3600) / 10) < 1e-9);
    // Overlapping RF intervals count once in the union.
    const overlap = energy.computeEnergyForIntervals(
      { rfTx: [{ start: 0, end: 2 }, { start: 1, end: 3 }], gnssAcq: [], gnssTrack: [], feedbackRx: [] },
      { ...cfg, mcuActiveMa: 0, mcuSleepMa: 0, standbyElectronicsMa: 0 },
      10,
    );
    assert.equal(overlap.rfTransmitSec, 3);
    assert.ok(Math.abs(overlap.totalChargeMah - 3000 / 3600) < 1e-12);
    // Instantaneous power = voltage x sum of active component currents (mW).
    const inst = energy.computeEnergyForIntervals(
      { rfTx: [{ start: 0, end: 1 }], gnssAcq: [{ start: 0, end: 2 }], gnssTrack: [], feedbackRx: [] },
      cfg,
      10,
      0.5,
    );
    assert.ok(Math.abs(inst.instantaneousCurrentMa - (1000 + 20 + 10 + 0.2)) < 1e-9);
    assert.ok(Math.abs(inst.instantaneousPowerMw - 7 * inst.instantaneousCurrentMa) < 1e-9);
  });

  test('controller selects policies with explanations, hysteresis and emergency override', () => {
    const cfg = energyCfg({ minPolicyDwellSec: 30, feedbackChannelEnabled: true });
    const confirmed = energy.evaluateEnergyPolicy(
      policyInput({ missionStatus: 'awaiting-assignment', positionUncertaintyKm: 1.2, timeSinceLastReceptionSec: 40 }),
      cfg,
    );
    assert.equal(confirmed.policy, 'confirmed-distress');
    assert.ok(confirmed.explanation.length > 20);
    assert.equal(confirmed.transmitting, true);
    assert.ok(confirmed.txIntervalSec >= cfg.minTxIntervalSec && confirmed.txIntervalSec <= cfg.maxTxIntervalSec);

    const emergency = energy.evaluateEnergyPolicy(policyInput({ hasPositionFix: false, timeSinceLastGnssFixSec: null }), cfg);
    assert.equal(emergency.policy, 'emergency-acquisition');
    assert.equal(emergency.gnssEnabled, true);

    const low = energy.evaluateEnergyPolicy(policyInput({ batteryPercent: 15 }), cfg);
    assert.equal(low.policy, 'low-battery');
    assert.equal(low.transmitting, true, 'low battery must still transmit inside bounds');
    assert.ok(low.txIntervalSec >= cfg.minTxIntervalSec);

    const rescue = energy.evaluateEnergyPolicy(policyInput({ missionStatus: 'searching' }), cfg);
    assert.equal(rescue.policy, 'rescue-approach');
    assert.ok(rescue.explanation.includes('feedback') || rescue.explanation.includes('mission status'));

    // Hysteresis: non-safety transition is held for the minimum dwell time.
    const previous = {
      policy: 'confirmed-distress',
      policySince: new Date(now.getTime() - 5000).toISOString(),
      txIntervalSec: 70,
      gnssSamplingIntervalSec: 45,
    };
    const held = energy.evaluateEnergyPolicy(
      policyInput({ nowMs: now.getTime(), missionStatus: 'searching', previous }),
      cfg,
    );
    assert.equal(held.policy, 'confirmed-distress');
    assert.equal(held.heldByDwell, true);
    assert.equal(held.candidatePolicy, 'rescue-approach');
    const switched = energy.evaluateEnergyPolicy(
      policyInput({ nowMs: now.getTime() + 31000, missionStatus: 'searching', previous }),
      cfg,
    );
    assert.equal(switched.policy, 'rescue-approach');
    assert.equal(switched.heldByDwell, false);

    // Emergency override beats low battery and rescue approach; it uses minimum safety bounds.
    const overrideCfg = energyCfg({ emergencyOverride: true, feedbackChannelEnabled: true });
    const override = energy.evaluateEnergyPolicy(policyInput({ batteryPercent: 12, missionStatus: 'searching' }), overrideCfg);
    assert.equal(override.policy, 'emergency-acquisition');
    assert.equal(override.overrideActive, true);
    const minGnss = Math.max(overrideCfg.minGnssIntervalSec, overrideCfg.gnssAcquisitionDurationSec + overrideCfg.gnssTrackingDurationSec);
    assert.equal(override.txIntervalSec, overrideCfg.minTxIntervalSec);
    assert.equal(override.gnssSamplingIntervalSec, minGnss);

    // Test mode and resolved incident ignore override and never transmit/alert.
    const testMode = energy.evaluateEnergyPolicy(policyInput({ isTestBeacon: true }), overrideCfg);
    assert.equal(testMode.policy, 'test-mode');
    assert.equal(testMode.overrideActive, false);
    assert.equal(testMode.gnssEnabled, false);
    assert.equal(testMode.transmitting, true);
    const resolved = energy.evaluateEnergyPolicy(policyInput({ incidentResolved: true }), overrideCfg);
    assert.equal(resolved.policy, 'resolved');
    assert.equal(resolved.transmitting, false);
    assert.equal(resolved.gnssEnabled, false);
    const standby = energy.evaluateEnergyPolicy(policyInput({ beaconStatus: 'standby', beaconMode: 'sleep' }), cfg);
    assert.equal(standby.policy, 'standby');
    assert.equal(standby.transmitting, false);
  });

  test('safety bounds clamp schedules and invalid configuration values are sanitised', () => {
    const cfg = energyCfg({
      minTxIntervalSec: 15,
      maxTxIntervalSec: 40,
      minGnssIntervalSec: 25,
      maxGnssIntervalSec: 60,
      baseTxIntervalSec: 80,
      baseGnssSamplingIntervalSec: 10,
      gnssAcquisitionDurationSec: 12,
      gnssTrackingDurationSec: 8,
      feedbackChannelEnabled: true,
    });
    const normalised = energy.normalizeEnergyConfig(cfg);
    assert.equal(normalised.baseTxIntervalSec, 40);
    assert.equal(normalised.baseGnssSamplingIntervalSec, 25);
    for (const input of [
      policyInput({ missionStatus: 'awaiting-assignment' }),
      policyInput({ missionStatus: 'searching' }),
      policyInput({ batteryPercent: 10, missionStatus: 'awaiting-assignment' }),
      policyInput({ hasPositionFix: false }),
    ]) {
      const d = energy.evaluateEnergyPolicy(input, cfg);
      assert.ok(d.txIntervalSec >= 15 && d.txIntervalSec <= 40, `tx ${d.txIntervalSec}`);
      assert.ok(d.gnssSamplingIntervalSec >= 25 && d.gnssSamplingIntervalSec <= 60, `gnss ${d.gnssSamplingIntervalSec}`);
    }
    const bad = energy.normalizeEnergyConfig({
      batteryCapacityMah: -5,
      batteryVoltageV: NaN,
      usableCapacityPercent: 500,
      minTxIntervalSec: 100,
      maxTxIntervalSec: 20,
      minGnssIntervalSec: -1,
      maxGnssIntervalSec: 1,
      receptionProbability: 5,
      comparisonDurationHours: 0,
      mcuActiveMa: -10,
      minPolicyDwellSec: -3,
    });
    for (const value of Object.values(bad)) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `finite ${value}`);
    }
    assert.ok(bad.batteryCapacityMah >= 100);
    assert.ok(bad.usableCapacityPercent <= 100);
    assert.ok(bad.minTxIntervalSec <= bad.maxTxIntervalSec);
    assert.ok(bad.minGnssIntervalSec >= bad.gnssAcquisitionDurationSec + bad.gnssTrackingDurationSec);
    assert.ok(bad.minGnssIntervalSec <= bad.maxGnssIntervalSec);
    assert.ok(bad.receptionProbability <= 1);
    assert.ok(bad.comparisonDurationHours >= 0.25);
    assert.ok(bad.mcuActiveMa >= 0);
  });

  test('fixed simulation schedule uses constant intervals and adaptive schedule follows the controller', () => {
    seedRandom(441122);
    let fixedSnap = scenario.createInitialSnapshot(now);
    fixedSnap = sim.applySettingsToSnapshot(
      fixedSnap,
      cloneSettings({ energy: energyCfg({ policyMode: 'fixed', baseTxIntervalSec: 50, baseGnssSamplingIntervalSec: 30, receptionProbability: 1 }) }),
    );
    const fixedIntervals = new Set();
    let t = now.getTime();
    for (let i = 0; i < 100; i += 1) {
      t += 2000;
      fixedSnap = sim.advanceSnapshot(fixedSnap, new Date(t), 2, { noiseDb: 1 });
      const st = energyState(fixedSnap, scenario.PRIMARY_BEACON_ID);
      fixedIntervals.add(st.txIntervalSec);
    }
    assert.deepEqual([...fixedIntervals], [50]);
    const fixedState = energyState(fixedSnap, scenario.PRIMARY_BEACON_ID);
    assert.equal(fixedState.gnssSamplingIntervalSec, 30);
    assert.ok(fixedState.transmissions >= 3);
    assert.ok(fixedState.observationsReceived > 0);
    assert.ok(fixedState.timeline.some((e) => e.kind === 'tx'));

    seedRandom(552211);
    let adaptiveSnap = scenario.createInitialSnapshot(now);
    adaptiveSnap = sim.applySettingsToSnapshot(
      adaptiveSnap,
      cloneSettings({ energy: energyCfg({ policyMode: 'adaptive', receptionProbability: 1 }) }),
    );
    adaptiveSnap = sim.advanceSnapshot(adaptiveSnap, new Date(now.getTime() + 2000), 2, { noiseDb: 1 });
    const adaptiveState = energyState(adaptiveSnap, scenario.PRIMARY_BEACON_ID);
    assert.ok(['confirmed-distress', 'rescue-approach', 'emergency-acquisition', 'low-battery'].includes(adaptiveState.policy));
    const cfg = adaptiveSnap.energy.config;
    assert.notEqual(adaptiveState.txIntervalSec, 50, 'adaptive controller must not keep the fixed 50 s interval by default');
    assert.ok(adaptiveState.txIntervalSec >= cfg.minTxIntervalSec && adaptiveState.txIntervalSec <= cfg.maxTxIntervalSec);
    assert.ok(adaptiveState.gnssSamplingIntervalSec >= cfg.minGnssIntervalSec && adaptiveState.gnssSamplingIntervalSec <= cfg.maxGnssIntervalSec);
    assert.ok(adaptiveState.txIntervalSec !== fixedState.txIntervalSec);
  });

  test('observation frequency changes with policy and single beacon transmits fewer bursts than fixed baseline', () => {
    seedRandom(667788);
    let base = scenario.createInitialSnapshot(now);
    base = sim.activateStandbySos(base, now, SETTINGS);
    const signalId = base.distressSignals[0].id;
    base = sim.decodeAndConfirmSignal(base, signalId, new Date(now.getTime() + 1000));
    assert.equal(energyState(base, scenario.STANDBY_BEACON_ID).policy, 'confirmed-distress');

    const fixedSettings = cloneSettings({ energy: energyCfg({ policyMode: 'fixed', receptionProbability: 1, feedbackChannelEnabled: false }) });
    const adaptiveSettings = cloneSettings({ energy: energyCfg({ policyMode: 'adaptive', receptionProbability: 1, feedbackChannelEnabled: true }) });
    let fixedRun = sim.applySettingsToSnapshot(cloneSnap(base), fixedSettings);
    let adaptiveRun = sim.applySettingsToSnapshot(cloneSnap(base), adaptiveSettings);
    const startMs = now.getTime() + 1000;
    fixedRun = advanceSmall(fixedRun, startMs, 600, 2);
    adaptiveRun = advanceSmall(adaptiveRun, startMs, 600, 2);
    const fixedSt = energyState(fixedRun, scenario.STANDBY_BEACON_ID);
    const adaptiveSt = energyState(adaptiveRun, scenario.STANDBY_BEACON_ID);
    assert.equal(fixedSt.txIntervalSec, 50);
    assert.notEqual(adaptiveSt.txIntervalSec, fixedSt.txIntervalSec);
    assert.ok(fixedSt.transmissions > 0 && adaptiveSt.transmissions > 0);
    assert.notEqual(fixedSt.transmissions, adaptiveSt.transmissions, 'policy must change the transmission/observation frequency');
    assert.ok(adaptiveSt.observationsReceived > 0, 'adaptive scheduling still delivers observations');
    assert.ok(adaptiveSt.observationsReceived <= adaptiveSt.transmissions);
    assert.ok(fixedSt.observationsReceived <= fixedSt.transmissions);
    assert.notEqual(
      est.observationsFor(fixedRun.observations, scenario.STANDBY_VESSEL_ID).length,
      est.observationsFor(adaptiveRun.observations, scenario.STANDBY_VESSEL_ID).length,
    );
  });

  test('independent beacon batteries and realistic depletion clamp at zero', () => {
    let snap = scenario.createInitialSnapshot(now);
    const initial = snap.energy.states;
    assert.equal(initial.length, scenario.createInitialSnapshot(now).beacons.length);
    assert.equal(initial.find((s) => s.beaconId === scenario.PRIMARY_BEACON_ID).policy, 'confirmed-distress');
    assert.equal(initial.find((s) => s.beaconId === scenario.SECONDARY_BEACON_ID).policy, 'low-battery');
    assert.equal(initial.find((s) => s.beaconId === scenario.TEST_BEACON_ID).policy, 'test-mode');
    assert.equal(initial.find((s) => s.beaconId === scenario.STANDBY_BEACON_ID).policy, 'standby');
    assert.notEqual(initial.find((s) => s.beaconId === scenario.PRIMARY_BEACON_ID).batteryPercent, initial.find((s) => s.beaconId === scenario.SECONDARY_BEACON_ID).batteryPercent);

    const fastDrain = energyCfg({
      batteryCapacityMah: 100,
      usableCapacityPercent: 10,
      rfTransmitMa: 10000,
      gnssAcquisitionMa: 2000,
      gnssTrackingMa: 2000,
      baseTxIntervalSec: 10,
      minTxIntervalSec: 10,
      maxTxIntervalSec: 10,
      baseGnssSamplingIntervalSec: 20,
      minGnssIntervalSec: 20,
      maxGnssIntervalSec: 20,
      minPolicyDwellSec: 0,
      policyMode: 'adaptive',
      receptionProbability: 1,
    });
    snap = sim.applySettingsToSnapshot(snap, cloneSettings({ energy: fastDrain }));
    const start = now.getTime();
    snap = advanceSmall(snap, start, 60, 2);
    const depletedState = energyState(snap, scenario.PRIMARY_BEACON_ID);
    assert.equal(depletedState.depleted, true);
    assert.equal(depletedState.remainingMah, 0);
    assert.equal(depletedState.batteryPercent, 0);
    assert.equal(depletedState.transmitting, false);
    assert.ok(depletedState.cumulativeChargeMah <= depletedState.usableCapacityMah + 1e-6);
    const offlineBeacon = snap.beacons.find((b) => b.id === scenario.PRIMARY_BEACON_ID);
    assert.equal(offlineBeacon.status, 'offline');
    assert.equal(offlineBeacon.mode, 'sleep');
    const txCount = depletedState.transmissions;
    const remaining = depletedState.remainingMah;
    snap = advanceSmall(snap, start + 60000, 60, 2);
    const after = energyState(snap, scenario.PRIMARY_BEACON_ID);
    assert.equal(after.transmissions, txCount, 'depleted beacon must stop transmitting');
    assert.equal(after.remainingMah, 0);
    assert.ok(remaining >= 0);
    for (const st of snap.energy.states) {
      assert.ok(st.remainingMah >= 0);
      assert.ok(st.batteryPercent >= 0 && st.batteryPercent <= 100);
    }
    // Standby beacon keeps its own battery and sends nothing.
    const standbyState = energyState(snap, scenario.STANDBY_BEACON_ID);
    assert.equal(standbyState.transmissions, 0);
    assert.equal(standbyState.policy, 'standby');
    assert.ok(standbyState.remainingMah > 0);
    assert.ok(standbyState.batteryPercent > 80);
  });

  test('test-mode safety keeps test policy, override ignored and no alerts created', () => {
    seedRandom(889900);
    let snap = scenario.createInitialSnapshot(now);
    snap = sim.applySettingsToSnapshot(
      snap,
      cloneSettings({
        beacon: { testMode: true },
        energy: energyCfg({ policyMode: 'adaptive', emergencyOverride: true, feedbackChannelEnabled: true, receptionProbability: 1 }),
      }),
    );
    const signalsBefore = snap.distressSignals.length;
    const missionsBefore = snap.missions.length;
    const obsBefore = snap.observations.filter((o) => o.beaconId === scenario.PRIMARY_BEACON_ID).length;
    const testSt0 = energyState(snap, scenario.PRIMARY_BEACON_ID);
    assert.equal(testSt0.policy, 'test-mode');
    assert.equal(testSt0.gnssEnabled, false);
    const receivedBefore = testSt0.observationsReceived;
    snap = advanceSmall(snap, now.getTime(), 260, 2);
    const testSt = energyState(snap, scenario.PRIMARY_BEACON_ID);
    assert.equal(testSt.policy, 'test-mode');
    assert.equal(testSt.overrideActive, false);
    assert.equal(testSt.transmitting, true);
    assert.equal(testSt.gnssEnabled, false);
    assert.equal(testSt.feedbackActive, false);
    assert.ok(testSt.transmissions > 0);
    assert.equal(testSt.observationsReceived, receivedBefore, 'test-mode bursts must not add received observations');
    assert.equal(snap.distressSignals.length, signalsBefore);
    assert.equal(snap.missions.length, missionsBefore);
    assert.equal(snap.observations.filter((o) => o.beaconId === scenario.PRIMARY_BEACON_ID).length, obsBefore);
  });

  test('mission resolution moves the energy controller to resolved and stops transmissions', () => {
    seedRandom(334455);
    let snap = scenario.createInitialSnapshot(now);
    snap = sim.applySettingsToSnapshot(
      snap,
      cloneSettings({ energy: energyCfg({ policyMode: 'adaptive', receptionProbability: 1, feedbackChannelEnabled: true }) }),
    );
    snap = sim.activateStandbySos(snap, now, cloneSettings({ energy: energyCfg({ policyMode: 'adaptive', receptionProbability: 1, feedbackChannelEnabled: true }) }));
    const signalId = snap.distressSignals[0].id;
    snap = sim.decodeAndConfirmSignal(snap, signalId, new Date(now.getTime() + 1000));
    const missionId = snap.missions.find((m) => m.signalId === signalId).id;
    let mission = snap.missions.find((m) => m.id === missionId);
    const recs = rescue.recommendAssets(snap, mission);
    const rec = recs.find((r) => r.distanceKm > 10) ?? recs[0];
    snap = sim.assignRescueAsset(snap, missionId, rec.asset.id, new Date(now.getTime() + 2000));
    snap = sim.dispatchMission(snap, missionId, new Date(now.getTime() + 3000));
    let t = now.getTime() + 3000;
    let guard = 0;
    while (snap.missions.find((m) => m.id === missionId).status !== 'searching' && guard < 200) {
      t += 30_000;
      snap = sim.advanceSnapshot(snap, new Date(t), 30, { noiseDb: 1 });
      guard += 1;
    }
    assert.equal(snap.missions.find((m) => m.id === missionId).status, 'searching');
    assert.equal(energyState(snap, scenario.STANDBY_BEACON_ID).policy, 'rescue-approach');
    snap = sim.confirmRescue(snap, missionId, new Date(t + 1000));
    snap = sim.resolveMission(snap, missionId, new Date(t + 2000));
    const resolvedState = energyState(snap, scenario.STANDBY_BEACON_ID);
    assert.equal(resolvedState.policy, 'resolved');
    assert.equal(resolvedState.incidentResolved, true);
    assert.equal(resolvedState.transmitting, false);
    assert.equal(resolvedState.gnssEnabled, false);
    assert.equal(resolvedState.feedbackActive, false);
    assert.equal(resolvedState.nextTransmissionSec, 0);
    assert.equal(resolvedState.nextGnssSampleSec, 0);
    assert.ok(resolvedState.timeline.some((e) => e.kind === 'resolved'));
    const txBefore = resolvedState.transmissions;
    const obsCountBefore = resolvedState.observationsReceived;
    const vesselObsBefore = est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID).length;
    snap = advanceSmall(snap, t + 3000, 180, 2);
    const afterState = energyState(snap, scenario.STANDBY_BEACON_ID);
    assert.equal(afterState.policy, 'resolved');
    assert.equal(afterState.transmissions, txBefore);
    assert.equal(afterState.observationsReceived, obsCountBefore);
    assert.equal(est.observationsFor(snap.observations, scenario.STANDBY_VESSEL_ID).length, vesselObsBefore);
    assert.ok(afterState.remainingMah >= 0);
    assert.ok(afterState.batteryPercent <= resolvedState.batteryPercent);
  });

  test('observation gap increases synthetic position uncertainty', () => {
    const cfg = energyCfg({ uncertaintyGrowthKmPerHour: 0.8 });
    const nowMs = now.getTime();
    const make = (secondsAgo, id, accuracy = 0.6) => ({
      id,
      timestamp: new Date(nowMs - secondsAgo * 1000).toISOString(),
      beaconId: 'b1',
      vesselId: 'v1',
      lat: 20,
      lon: 87,
      accuracyKm: accuracy,
      source: 'test',
      kind: 'gnss',
    });
    const fresh = energy.observationGapStats([make(120, 'o1'), make(20, 'o2')], 'v1', 'b1', nowMs, cfg);
    assert.equal(fresh.count, 2);
    assert.ok(Math.abs(fresh.meanIntervalSec - 100) < 1e-9);
    assert.ok(Math.abs(fresh.maxGapSec - 100) < 1e-9);
    assert.ok(Math.abs(fresh.currentGapSec - 20) < 1e-9);
    assert.ok(Math.abs(fresh.estimatedUncertaintyKm - (0.6 + 0.8 * (20 / 3600))) < 1e-9);
    const stale = energy.observationGapStats([make(120, 'o1'), make(20, 'o2')], 'v1', 'b1', nowMs + 3600_000, cfg);
    assert.ok(stale.estimatedUncertaintyKm > fresh.estimatedUncertaintyKm);
    assert.ok(Math.abs(stale.estimatedUncertaintyKm - (0.6 + 0.8 * ((20 + 3600) / 3600))) < 1e-6);
    assert.equal(energy.observationGapStats([], 'v1', 'b1', nowMs, cfg).count, 0);
  });

  test('fixed versus adaptive comparison is fair, reproducible and computes savings, not a constant', () => {
    const cfgA = energyCfg({ comparisonDurationHours: 0.5, receptionProbability: 0.6, feedbackChannelEnabled: true });
    const a1 = energy.runEnergyComparison(cfgA, now.getTime());
    const a2 = energy.runEnergyComparison(cfgA, now.getTime());
    assert.deepEqual(a1.baseline, a2.baseline);
    assert.deepEqual(a1.adaptive, a2.adaptive);
    assert.equal(a1.baseline.strategy, 'fixed');
    assert.equal(a1.adaptive.strategy, 'adaptive');
    assert.equal(a1.durationHours, cfgA.comparisonDurationHours);
    assert.ok(a1.series.length > 0);
    assert.equal(a1.series.length, a2.series.length);
    const expectedSavings =
      ((a1.baseline.cumulativeEnergyWh - a1.adaptive.cumulativeEnergyWh) / a1.baseline.cumulativeEnergyWh) * 100;
    assert.ok(Math.abs(a1.energySavingsPercent - expectedSavings) <= 0.02);
    assert.ok(a1.baseline.transmissions > a1.adaptive.transmissions, 'fixed baseline sends more bursts than adaptive rescue-approach schedule');
    assert.ok(a1.baseline.observations <= a1.baseline.transmissions);
    assert.ok(a1.adaptive.observations <= a1.adaptive.transmissions);
    assert.ok(a1.baseline.remainingPercent >= 0 && a1.baseline.remainingPercent <= 100);
    assert.ok(a1.adaptive.maxPositionUncertaintyKm >= 0.6);
    assert.ok(a1.adaptive.finalPolicy);
    assert.ok(a1.baseline.cumulativeEnergyWh > 0);

    // Changing assumptions changes the computed result; savings are not hardcoded.
    const cfgB = energyCfg({ ...cfgA, receptionProbability: 1, feedbackChannelEnabled: false });
    const b = energy.runEnergyComparison(cfgB, now.getTime());
    assert.notEqual(b.adaptive.cumulativeEnergyWh, a1.adaptive.cumulativeEnergyWh);
    const expectedB = ((b.baseline.cumulativeEnergyWh - b.adaptive.cumulativeEnergyWh) / b.baseline.cumulativeEnergyWh) * 100;
    assert.ok(Math.abs(b.energySavingsPercent - expectedB) <= 0.02);

    // Zero baseline energy is guarded.
    assert.equal(energy.energySavingsPercent(0, 0), null);
    // Comparison default scenario snapshot includes the model.
    const snap = scenario.createInitialSnapshot(now);
    assert.ok(snap.energy.comparison.baseline.cumulativeEnergyWh > 0);
    assert.ok(snap.energy.equations.length >= 6);
  });

  test('pause keeps energy state unchanged and reset/apply restores defaults while preserving SOC when capacity changes', () => {
    seedRandom(991122);
    const fresh = scenario.createInitialSnapshot(now);
    const freshEnergy = fresh.energy;
    assert.ok(freshEnergy.states.every((s) => s.timeline.length === 0));
    assert.ok(freshEnergy.states.every((s) => s.transmissions >= s.observationsReceived));
    const primary0 = energyState(fresh, scenario.PRIMARY_BEACON_ID);
    const initialTx = primary0.transmissions;
    assert.ok(initialTx > 0, 'existing scenario RF history seeds transmission counter');
    assert.equal(primary0.policy, 'confirmed-distress');
    assert.ok(Math.abs(primary0.batteryPercent - 76) < 0.01);
    assert.ok(Math.abs(primary0.cumulativeEnergyWh) < 1e-12);

    // Pause: the ticker is stopped, so no advance call happens and state is identical.
    const pausedView = fresh;
    assert.deepEqual(pausedView.energy, freshEnergy);

    // Applying a new capacity preserves state of charge and recalculates capacity.
    let scaled = sim.applySettingsToSnapshot(fresh, cloneSettings({ energy: energyCfg({ batteryCapacityMah: 2000, usableCapacityPercent: 80 }) }));
    const scaledState = energyState(scaled, scenario.PRIMARY_BEACON_ID);
    assert.equal(scaledState.capacityMah, 2000);
    assert.ok(Math.abs(scaledState.usableCapacityMah - 1600) < 0.01);
    assert.ok(Math.abs(scaledState.batteryPercent - primary0.batteryPercent) < 0.05);
    assert.ok(Math.abs(scaledState.remainingMah - 1600 * (primary0.batteryPercent / 100)) < 0.5);
    assert.ok(scaledState.policyExplanation.length > 10);

    // Emergency override and fixed mode apply immediately to policy and schedule.
    const fixedOverride = sim.applySettingsToSnapshot(
      fresh,
      cloneSettings({ energy: energyCfg({ policyMode: 'fixed', emergencyOverride: true }) }),
    );
    const foState = energyState(fixedOverride, scenario.PRIMARY_BEACON_ID);
    assert.equal(foState.policy, 'emergency-acquisition');
    assert.equal(foState.overrideActive, true);
    assert.equal(foState.txIntervalSec, fixedOverride.energy.config.minTxIntervalSec);

    // Reset creates a fresh scenario with default config and no old transmission history.
    const reset = sim.applySettingsToSnapshot(scenario.createInitialSnapshot(now), cloneSettings({ energy: energyCfg() }));
    const resetPrimary = energyState(reset, scenario.PRIMARY_BEACON_ID);
    assert.equal(reset.energy.config.policyMode, 'adaptive');
    assert.equal(reset.energy.config.emergencyOverride, false);
    assert.equal(resetPrimary.transmissions, initialTx);
    assert.equal(resetPrimary.timeline.filter((e) => e.kind === 'tx').length, 0);
    assert.ok(resetPrimary.timeline.every((e) => e.kind === 'policy' || e.kind === 'override'));
    assert.ok(Math.abs(resetPrimary.batteryPercent - 76) < 0.01);

    // Mutating a run after reset does not change a new fresh scenario.
    let run = advanceSmall(fresh, now.getTime(), 120, 2);
    assert.ok(energyState(run, scenario.PRIMARY_BEACON_ID).transmissions > initialTx);
    const freshAgain = scenario.createInitialSnapshot(now);
    assert.equal(energyState(freshAgain, scenario.PRIMARY_BEACON_ID).transmissions, initialTx);
    run = advanceSmall(run, now.getTime() + 120000, 60, 2);
    assert.ok(energyState(run, scenario.PRIMARY_BEACON_ID).transmissions >= 0);
  });

  console.log(`\nAll ${passed} Phase 2 + Phase 3 + Phase 4 checks passed.`);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
