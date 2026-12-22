/**
 * Smoke test: connect to the telemetry WebSocket and check snapshot frames.
 * Usage: node scripts/smoke_ws.mjs ws://127.0.0.1:8000/ws/telemetry
 */
const url = process.argv[2] || 'ws://127.0.0.1:8000/ws/telemetry';
const frames = [];
const ws = new WebSocket(url);
const timer = setTimeout(() => {
  console.error('Timed out waiting for WebSocket snapshots.');
  process.exit(1);
}, 12000);

ws.onmessage = (event) => {
  const frame = JSON.parse(event.data);
  frames.push(frame);
  if (frames.length >= 3) {
    clearTimeout(timer);
    ws.close();
    const ticks = frames.map((f) => f.snapshot.tick);
    const stamps = frames.map((f) => f.snapshot.generatedAt);
    const ok = frames.every((f) => f.type === 'snapshot' && f.snapshot && typeof f.snapshot.tick === 'number');
    const increased = ticks[2] > ticks[1] && ticks[1] > ticks[0];
    const changed = stamps[0] !== stamps[2];
    console.log(JSON.stringify({ ok, ticks, stamps, increased, changed }, null, 2));
    process.exit(ok && increased && changed ? 0 : 1);
  }
};
ws.onerror = (error) => {
  clearTimeout(timer);
  console.error('WebSocket error:', error.message || error);
  process.exit(1);
};
