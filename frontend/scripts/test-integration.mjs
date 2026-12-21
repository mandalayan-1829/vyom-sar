/**
 * Phase 5: live-service readiness checks with local test doubles.
 *
 * These tests use a local Node HTTP server and an injected fake WebSocket.
 * They test frontend behaviour and do not prove compatibility with the real
 * backend developed by Ayan. Run with: npm run test:math
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = mkdtempSync(path.join(tmpdir(), 'vyom-phase5-'));
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

function compile() {
  const result = spawnSync(
    process.execPath,
    [
      tscBin,
      'src/services/sarService.ts',
      'src/services/liveContract.ts',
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
      '--strict',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error('TypeScript compile for integration tests failed.');
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ok - ${name}`);
}

const now = new Date('2026-12-21T10:00:00Z');

/** Minimal fake WebSocket for deterministic reconnect, timeout and cleanup tests. */
class FakeWebSocket {
  static instances = [];
  static reset() {
    FakeWebSocket.instances = [];
  }
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    this.closedByClient = false;
    FakeWebSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(data) {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
  serverError() {
    this.onerror?.({});
  }
  serverClose(code = 1006, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  close() {
    this.closedByClient = true;
    this.readyState = 3;
  }
}

const settingsBase = (backend, secrets = { apiKey: '' }) => ({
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
  backend: { dataMode: 'simulated', apiBaseUrl: 'http://localhost:8000/api/v1', wsUrl: 'ws://localhost:8000/ws/telemetry', connectTimeoutMs: 8000, pollingSec: 5, ...backend },
  secrets,
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function startServer(snapshot) {
  const state = { authHeader: null, requests: [] };
  const server = http.createServer((req, res) => {
    state.requests.push({ url: req.url, method: req.method });
    state.authHeader = req.headers.authorization ?? null;
    if (req.url === '/api/v1/snapshot') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(snapshot));
      return;
    }
    if (req.url === '/api/v1/error') {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Snapshot store unavailable' } }));
      return;
    }
    if (req.url === '/api/v1/malformed') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"generatedAt": "2026-12-21T10:00:00Z", "tick": ');
      return;
    }
    if (req.url === '/api/v1/invalid-shape') {
      const bad = clone(snapshot);
      bad.vessels = 'not-an-array';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(bad));
      return;
    }
    if (req.url === '/api/v1/invalid-beacon') {
      const bad = clone(snapshot);
      bad.beacons[0].batteryPercent = 240;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(bad));
      return;
    }
    if (req.url === '/api/v1/slow') {
      // Never answer. The client timeout must abort and reject.
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Not found' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    server,
    state,
    baseUrl: `http://127.0.0.1:${port}/api/v1`,
    port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function main() {
  compile();
  const require = createRequire(import.meta.url);
  const sar = require(path.join(outDir, 'services', 'sarService.js'));
  const contract = require(path.join(outDir, 'services', 'liveContract.js'));
  const scenario = require(path.join(outDir, 'data', 'scenario.js'));

  const initial = clone(scenario.createInitialSnapshot(now));
  const server = await startServer(initial);
  try {
    console.log('Phase 5: runtime validation and URL checks');
    assert.equal(contract.validateSnapshot(initial).ok, true, 'scenario snapshot must pass validation');

    await test('valid snapshot passes and malformed snapshots fail with a clear path', () => {
      const missing = clone(initial);
      delete missing.missions;
      const r1 = contract.validateSnapshot(missing);
      assert.equal(r1.ok, false);
      assert.ok(r1.error.includes('missions'));

      const badGeo = clone(initial);
      badGeo.vessels[0].lastKnownPosition.lat = 120;
      const r2 = contract.validateSnapshot(badGeo);
      assert.equal(r2.ok, false);
      assert.ok(r2.error.includes('vessels[0].lastKnownPosition.lat'));

      const badBattery = clone(initial);
      badBattery.beacons[0].batteryPercent = 140;
      const r3 = contract.validateSnapshot(badBattery);
      assert.equal(r3.ok, false);
      assert.ok(r3.error.includes('beacons[0].batteryPercent'));

      const badTs = clone(initial);
      badTs.observations[0].timestamp = 'not-a-time';
      const r4 = contract.validateSnapshot(badTs);
      assert.equal(r4.ok, false);
      assert.ok(r4.error.includes('observations[0].timestamp'));

      const badCounters = clone(initial);
      badCounters.energy.states[0].transmissions = -1;
      const r5 = contract.validateSnapshot(badCounters);
      assert.equal(r5.ok, false);
      assert.ok(r5.error.includes('energy.states[0].transmissions'));

      assert.equal(contract.validateSnapshot(null).ok, false);
      assert.equal(contract.validateSnapshot([]).ok, false);
    });

    await test('realtime event envelope validation rejects missing or invalid fields', () => {
      const valid = { eventId: 'evt-1', type: 'distress.detected', timestamp: now.toISOString(), sequence: 1, payload: { signalId: 'DS-2701' } };
      assert.equal(contract.validateRealtimeEvent(valid).ok, true);
      assert.equal(contract.validateRealtimeEvent({ ...valid, eventId: '' }).ok, false);
      assert.equal(contract.validateRealtimeEvent({ ...valid, timestamp: 'bad' }).ok, false);
      assert.equal(contract.validateRealtimeEvent({ ...valid, payload: null }).ok, false);
      assert.equal(contract.validateRealtimeEvent({ ...valid, sequence: -1 }).ok, false);
    });

    await test('REST and WebSocket URL validation rejects bad schemes and malformed URLs', () => {
      assert.equal(contract.validateHttpUrl('http://localhost:8000/api/v1'), null);
      assert.equal(contract.validateHttpUrl('https://example.test/api'), null);
      assert.ok(contract.validateHttpUrl('').includes('empty'));
      assert.ok(contract.validateHttpUrl('not a url').includes('valid URL'));
      assert.ok(contract.validateHttpUrl('ftp://example.test').includes('http:// or https://'));
      assert.equal(contract.validateWsUrl('ws://localhost:8000/ws/telemetry'), null);
      assert.equal(contract.validateWsUrl('wss://example.test/ws'), null);
      assert.ok(contract.validateWsUrl('http://localhost:8000/ws').includes('ws:// or wss://'));
      assert.ok(contract.validateWsUrl('::bad::').includes('valid URL'));
    });

    console.log('Phase 5: REST snapshot adapter');
    await test('valid REST snapshot loads, sends bearer token, and keeps live data unchanged', async () => {
      const liveSnapshot = clone(initial);
      liveSnapshot.vessels[0].name = 'LIVE-BACKEND-ONLY VESSEL';
      liveSnapshot.generatedAt = '2026-12-21T10:01:00Z';
      const custom = await startServer(liveSnapshot);
      try {
        const svc = new sar.LiveSarService({ apiBaseUrl: custom.baseUrl, wsUrl: 'ws://localhost:1/ws', apiKey: 'test-token', timeoutMs: 1000 });
        const snap = await svc.fetchSnapshot();
        assert.equal(snap.vessels[0].name, 'LIVE-BACKEND-ONLY VESSEL');
        assert.notEqual(snap.vessels[0].name, initial.vessels[0].name, 'live response must not be replaced by simulated data');
        assert.equal(custom.state.authHeader, 'Bearer test-token');
        assert.equal(svc.getConnectionStatus().state, 'connected');
        assert.ok(svc.getConnectionStatus().lastUpdateAt);
        assert.equal(svc.mode, 'live');
        assert.equal(svc.advance(snap), snap, 'live advance is a no-op');
      } finally {
        await custom.close();
      }
    });

    await test('invalid backend base URL fails clearly as an error state', async () => {
      const svc = new sar.LiveSarService({ apiBaseUrl: 'ftp://invalid.test/api', wsUrl: 'ws://localhost:1/ws', timeoutMs: 500 });
      await assert.rejects(() => svc.fetchSnapshot(), /Invalid backend API base URL/);
      assert.equal(svc.getConnectionStatus().state, 'error');
      assert.ok(svc.getConnectionStatus().message.includes('http://'));
    });

    await test('unreachable backend rejects and does not fall back to simulated data', async () => {
      const temp = await startServer(initial);
      const deadPort = temp.port;
      await temp.close();
      const svc = new sar.LiveSarService({ apiBaseUrl: `http://127.0.0.1:${deadPort}/api/v1`, wsUrl: 'ws://localhost:1/ws', timeoutMs: 1200 });
      let caught = null;
      try {
        await svc.fetchSnapshot();
      } catch (error) {
        caught = error;
      }
      assert.ok(caught, 'fetch must reject');
      assert.ok(/Cannot reach the backend|timed out/.test(caught.message), caught.message);
      assert.equal(svc.getConnectionStatus().state, 'error');
    });

    await test('malformed JSON response fails with a clear error and error state', async () => {
      const svc = new sar.LiveSarService({ apiBaseUrl: `${server.baseUrl}/malformed`.replace(/\/malformed$/, ''), wsUrl: 'ws://localhost:1/ws', timeoutMs: 1000 });
      // Route probe: /api/v1/snapshot is still valid; use a dedicated server for the malformed route.
      const fakeFetch = async () => new Response('{"generatedAt": "2026-12-21T10:00:00Z", "tick":', { status: 200, headers: { 'Content-Type': 'application/json' } });
      const svcMalformed = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 1000,
        fetchImpl: async (url, init) => {
          const target = String(url).replace('/snapshot', '/malformed');
          return fetch(target, init);
        },
      });
      await assert.rejects(() => svcMalformed.fetchSnapshot(), /invalid JSON/);
      assert.equal(svcMalformed.getConnectionStatus().state, 'error');
      void svc;
      void fakeFetch;
    });

    await test('malformed snapshot shape is rejected with a validation path', async () => {
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 1000,
        fetchImpl: async (url, init) => fetch(String(url).replace('/snapshot', '/invalid-shape'), init),
      });
      await assert.rejects(() => svc.fetchSnapshot(), /snapshot is invalid: vessels must be an array/);
      assert.equal(svc.getConnectionStatus().state, 'error');

      const svc2 = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 1000,
        fetchImpl: async (url, init) => fetch(String(url).replace('/snapshot', '/invalid-beacon'), init),
      });
      await assert.rejects(() => svc2.fetchSnapshot(), /beacons\[0\]\.batteryPercent/);
    });

    await test('HTTP error response includes status and backend error message', async () => {
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 1000,
        fetchImpl: async (url, init) => fetch(String(url).replace('/snapshot', '/error'), init),
      });
      await assert.rejects(() => svc.fetchSnapshot(), /HTTP 503.*Snapshot store unavailable/);
      assert.equal(svc.getConnectionStatus().state, 'error');
    });

    await test('REST request timeout aborts and reports timeout error', async () => {
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 80,
        fetchImpl: async (url, init) => fetch(String(url).replace('/snapshot', '/slow'), init),
      });
      const started = Date.now();
      await assert.rejects(() => svc.fetchSnapshot(), /timed out after 80 ms/);
      assert.ok(Date.now() - started < 1000, 'timeout must reject promptly');
      assert.equal(svc.getConnectionStatus().state, 'error');
    });

    await test('unsupported live operator commands throw clear messages', () => {
      const svc = new sar.LiveSarService({ apiBaseUrl: server.baseUrl, wsUrl: 'ws://localhost:1/ws' });
      for (const call of [
        () => svc.activateStandbySos(),
        () => svc.decodeAndConfirmSignal(),
        () => svc.applyDriftInputs(),
        () => svc.assignRescueAsset(),
        () => svc.unassignRescueAsset(),
        () => svc.dispatchMission(),
        () => svc.confirmRescue(),
        () => svc.resolveMission(),
      ]) {
        assert.throws(call, /not available in live mode.*docs\/API_CONTRACT\.md/s);
      }
    });

    console.log('Phase 5: WebSocket readiness');
    await test('invalid WebSocket URL fails immediately without retry', async () => {
      FakeWebSocket.reset();
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'http://bad.test/ws',
        timeoutMs: 50,
        WebSocketImpl: FakeWebSocket,
      });
      let errors = 0;
      let lastStatus = null;
      const stop = svc.subscribe(() => undefined, (m) => {
        errors += 1;
        assert.ok(/Invalid WebSocket URL/.test(m));
      }, (s) => {
        lastStatus = s;
      });
      await sleep(30);
      assert.equal(FakeWebSocket.instances.length, 0);
      assert.equal(errors, 1);
      assert.equal(lastStatus.state, 'error');
      stop();
    });

    await test('WebSocket connects, applies snapshots, deduplicates frames and events, and reports malformed frames', async () => {
      FakeWebSocket.reset();
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 200,
        reconnectBaseMs: 30,
        staleAfterMs: 5000,
        WebSocketImpl: FakeWebSocket,
      });
      const snapshots = [];
      const events = [];
      const errors = [];
      let status = null;
      const stop = svc.subscribe((s) => snapshots.push(s), (m) => errors.push(m), (s) => {
        status = s;
      }, (e) => events.push(e));
      assert.equal(FakeWebSocket.instances.length, 1);
      const ws = FakeWebSocket.instances[0];
      assert.equal(status.state, 'connecting');
      ws.open();
      assert.equal(status.state, 'connected');

      const first = clone(initial);
      first.vessels[0].name = 'LIVE WS SNAPSHOT';
      ws.receive(JSON.stringify(first));
      assert.equal(snapshots.length, 1);
      assert.equal(snapshots[0].vessels[0].name, 'LIVE WS SNAPSHOT');
      assert.equal(status.state, 'connected');

      // Duplicate snapshot (same generatedAt + tick) is ignored.
      ws.receive(JSON.stringify(first));
      assert.equal(snapshots.length, 1);

      // Envelope snapshot form is accepted when tick changes.
      const second = clone(first);
      second.tick += 1;
      ws.receive(JSON.stringify({ type: 'snapshot', snapshot: second }));
      assert.equal(snapshots.length, 2);

      // Event envelopes: first accepted, duplicate eventId ignored.
      const event = { eventId: 'evt-100', type: 'position.observation', timestamp: now.toISOString(), sequence: 1, payload: { observationId: 'obs-1' } };
      ws.receive(JSON.stringify(event));
      ws.receive(JSON.stringify(event));
      assert.equal(events.length, 1);
      ws.receive(JSON.stringify({ ...event, eventId: 'evt-101', sequence: 2 }));
      assert.equal(events.length, 2);

      // Malformed and invalid frames report errors without crashing the connection.
      ws.receive('{broken json');
      ws.receive(JSON.stringify({ hello: 'world' }));
      assert.ok(errors.some((m) => m.includes('malformed WebSocket message')));
      assert.ok(errors.some((m) => m.includes('invalid realtime event') || m.includes('invalid WebSocket message')));
      assert.equal(status.state, 'connected');
      stop();
      assert.equal(ws.closedByClient, true);
    });

    await test('stale data state appears after the stale threshold and clears on a new snapshot', async () => {
      FakeWebSocket.reset();
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 300,
        reconnectBaseMs: 1000,
        staleAfterMs: 50,
        WebSocketImpl: FakeWebSocket,
      });
      const errors = [];
      let status = null;
      const snapshots = [];
      const stop = svc.subscribe((s) => snapshots.push(s), (m) => errors.push(m), (s) => {
        status = s;
      });
      const ws = FakeWebSocket.instances[0];
      ws.open();
      assert.equal(status.state, 'connected');
      await sleep(90);
      assert.equal(status.state, 'stale');
      assert.ok(status.message.includes('stale'));
      assert.ok(errors.some((m) => m.includes('stale')));

      const fresh = clone(initial);
      fresh.generatedAt = '2026-12-21T10:05:00Z';
      fresh.tick += 2;
      ws.receive(JSON.stringify(fresh));
      assert.equal(snapshots.length, 1);
      assert.equal(status.state, 'connected');
      stop();
    });

    await test('WebSocket disconnect reconnects with backoff and cleanup stops retries and timers', async () => {
      FakeWebSocket.reset();
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 300,
        reconnectBaseMs: 25,
        reconnectMaxMs: 50,
        staleAfterMs: 5000,
        WebSocketImpl: FakeWebSocket,
      });
      let status = null;
      let snapshots = 0;
      const errors = [];
      const stop = svc.subscribe(() => {
        snapshots += 1;
      }, (m) => errors.push(m), (s) => {
        status = s;
      });
      const ws1 = FakeWebSocket.instances[0];
      ws1.open();
      ws1.receive(JSON.stringify(initial));
      assert.equal(snapshots, 1);

      // Server-side close -> disconnected -> retry timer -> connecting -> connected.
      ws1.serverClose(1006, 'network gone');
      assert.equal(status.state, 'disconnected');
      assert.equal(status.retryAttempt, 1);
      assert.ok(status.nextRetryMs >= 25 && status.nextRetryMs <= 50);
      assert.ok(errors.some((m) => m.includes('Reconnecting in')));
      await sleep(55);
      assert.equal(FakeWebSocket.instances.length, 2);
      const ws2 = FakeWebSocket.instances[1];
      ws2.open();
      assert.equal(status.state, 'connected');
      assert.equal(status.retryAttempt, 0);
      assert.equal(status.nextRetryMs, null);

      // Socket error also schedules a reconnect without duplicate timers.
      ws2.serverError();
      assert.equal(status.state, 'error');
      await sleep(55);
      assert.equal(FakeWebSocket.instances.length, 3);
      const ws3 = FakeWebSocket.instances[2];
      ws3.open();

      // Unsubscribe closes the socket and stops all future retries and stale timers.
      stop();
      assert.equal(ws3.closedByClient, true);
      const before = snapshots;
      ws3.onmessage?.({ data: JSON.stringify(initial) });
      await sleep(90);
      assert.equal(FakeWebSocket.instances.length, 3, 'no reconnect after cleanup');
      assert.equal(snapshots, before, 'no callbacks after cleanup');
      void errors;
    });

    await test('cleanup cancels a pending reconnect timer', async () => {
      FakeWebSocket.reset();
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 200,
        reconnectBaseMs: 40,
        reconnectMaxMs: 80,
        WebSocketImpl: FakeWebSocket,
      });
      const stop = svc.subscribe(() => undefined, () => undefined);
      const ws = FakeWebSocket.instances[0];
      ws.open();
      ws.serverClose(1000, 'normal close');
      stop();
      await sleep(90);
      assert.equal(FakeWebSocket.instances.length, 1, 'pending retry was cleared by cleanup');
    });

    await test('WebSocket open timeout reports error and retries safely', async () => {
      FakeWebSocket.reset();
      const svc = new sar.LiveSarService({
        apiBaseUrl: server.baseUrl,
        wsUrl: 'ws://localhost:1/ws',
        timeoutMs: 35,
        reconnectBaseMs: 40,
        reconnectMaxMs: 40,
        WebSocketImpl: FakeWebSocket,
      });
      let status = null;
      const errors = [];
      const stop = svc.subscribe(() => undefined, (m) => errors.push(m), (s) => {
        status = s;
      });
      const ws1 = FakeWebSocket.instances[0];
      assert.equal(status.state, 'connecting');
      await sleep(55);
      assert.equal(ws1.closedByClient, true, 'timed-out socket must be closed');
      assert.equal(status.state, 'error');
      assert.ok(status.message.includes('timed out'));
      assert.ok(errors.some((m) => m.includes('timed out')));
      await sleep(60);
      assert.equal(FakeWebSocket.instances.length, 2, 'timeout schedules one reconnect');
      stop();
    });

    console.log('Phase 5: mode separation and simulation regression');
    await test('service factory selects simulated or live without mixing and simulated tick still works', async () => {
      const simSvc = sar.createSarService(settingsBase({ dataMode: 'simulated' }));
      assert.equal(simSvc.mode, 'simulated');
      assert.equal(simSvc.getConnectionStatus().state, 'simulated');
      const liveSvc = sar.createSarService(settingsBase({ dataMode: 'live', apiBaseUrl: server.baseUrl, wsUrl: 'ws://localhost:1/ws' }));
      assert.equal(liveSvc.mode, 'live');
      assert.equal(liveSvc.getConnectionStatus().state, 'disconnected');
      assert.equal(liveSvc.getConnectionStatus().label, 'Live: disconnected');

      // Simulated service regression: fetch returns a local snapshot and advance changes it.
      const start = clone(initial);
      const advanced = simSvc.advance(start, new Date(now.getTime() + 2000), 2, { noiseDb: 1 });
      assert.equal(advanced.tick, start.tick + 1);
      assert.ok(advanced.generatedAt);
      assert.equal(start.tick, initial.tick, 'simulated advance must not mutate the previous snapshot');
      assert.ok(start.energy && advanced.energy, 'Phase 4 energy state remains in simulated mode');
    });

    await test('override backend API path is validated independently from the fields', () => {
      assert.equal(contract.validateHttpUrl(server.baseUrl), null);
      assert.ok(contract.validateHttpUrl('//localhost:8000').includes('valid URL'));
      assert.ok(contract.validateWsUrl('ws://').includes('valid URL') || contract.validateWsUrl('ws://').includes('ws:// or wss://'));
    });
  } finally {
    await server.close();
  }

  console.log(`\nAll ${passed} Phase 5 integration readiness checks passed.`);
  console.log('Note: these checks use local test doubles only. They do not prove compatibility with the real backend.');
}

try {
  await main();
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
