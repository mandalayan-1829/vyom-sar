import type {
  AppSettings,
  ConnectionStatus,
  DriftInputs,
  LiveConnectionState,
  RealtimeEventEnvelope,
  SarSnapshot,
} from '../types';
import { createInitialSnapshot } from '../data/scenario';
import {
  activateStandbySos,
  advanceSnapshot,
  applyDriftInputs,
  assignRescueAsset,
  confirmRescue,
  decodeAndConfirmSignal,
  dispatchMission,
  resolveMission,
  unassignRescueAsset,
  type AdvanceOptions,
} from './simulation';
import { validateHttpUrl, validateRealtimeEvent, validateSnapshot, validateWsUrl } from './liveContract';

/**
 * Data access boundary.
 *
 * UI components and AppContext only talk to `SarDataService`.
 * `SimulatedSarService` is the local ground payload replica.
 * `LiveSarService` is a REST + WebSocket adapter for the backend contract in
 * docs/API_CONTRACT.md. No backend is included in this repository.
 *
 * Live mode never falls back to simulated data.
 */
export interface SarDataService {
  readonly mode: 'simulated' | 'live';
  /** Current connection status. Simulated mode reports `simulated`. */
  getConnectionStatus(): ConnectionStatus;
  /** Load the initial snapshot from this service. Throws on failure. */
  fetchSnapshot(): Promise<SarSnapshot>;
  /** Advance a simulated snapshot by dtSec seconds. No-op for live mode. */
  advance(prev: SarSnapshot, now: Date, dtSec: number, options?: AdvanceOptions): SarSnapshot;
  /** Subscribe to pushed updates. Returns an unsubscribe function. */
  subscribe?(
    onSnapshot: (snapshot: SarSnapshot) => void,
    onError: (message: string) => void,
    onConnection?: (status: ConnectionStatus) => void,
    onEvent?: (event: RealtimeEventEnvelope) => void,
  ): () => void;
  /** Operator command: activate the standby beacon in simulated distress mode. */
  activateStandbySos(prev: SarSnapshot, now: Date, settings: AppSettings): SarSnapshot;
  /** Operator command: decode and confirm an unverified distress signal. */
  decodeAndConfirmSignal(prev: SarSnapshot, signalId: string, now: Date): SarSnapshot;
  /** Operator command: recalculate the shared drift forecast from what-if environmental inputs. */
  applyDriftInputs(prev: SarSnapshot, vesselId: string, inputs: DriftInputs, now: Date): SarSnapshot;
  /** Operator command: assign a simulated rescue asset to a mission. */
  assignRescueAsset(prev: SarSnapshot, missionId: string, assetId: string, now: Date): SarSnapshot;
  /** Operator command: release an assigned asset (reassignment or cancellation). */
  unassignRescueAsset(prev: SarSnapshot, missionId: string, assetId: string, now: Date): SarSnapshot;
  /** Operator command: dispatch a mission with assigned assets. */
  dispatchMission(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot;
  /** Operator command: confirm rescue success. */
  confirmRescue(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot;
  /** Operator command: resolve a mission, release assets and generate the summary. */
  resolveMission(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot;
}

export const SIMULATED_CONNECTION_STATUS: ConnectionStatus = {
  state: 'simulated',
  label: 'Simulation mode',
  message: 'Local simulated payload replica. No backend or live satellite link is used.',
  lastUpdateAt: null,
  retryAttempt: 0,
  nextRetryMs: null,
};

export function disconnectedStatus(message = 'Not connected to a live backend.'): ConnectionStatus {
  return {
    state: 'disconnected',
    label: 'Live: disconnected',
    message,
    lastUpdateAt: null,
    retryAttempt: 0,
    nextRetryMs: null,
  };
}

export class SimulatedSarService implements SarDataService {
  readonly mode = 'simulated' as const;
  private readonly connection = SIMULATED_CONNECTION_STATUS;

  getConnectionStatus(): ConnectionStatus {
    return this.connection;
  }

  async fetchSnapshot(): Promise<SarSnapshot> {
    // Small delay so loading states are exercised, as a real network call would.
    await new Promise((resolve) => setTimeout(resolve, 550));
    return createInitialSnapshot(new Date());
  }

  advance(prev: SarSnapshot, now: Date, dtSec: number, options?: AdvanceOptions): SarSnapshot {
    return advanceSnapshot(prev, now, dtSec, options);
  }

  activateStandbySos(prev: SarSnapshot, now: Date, settings: AppSettings): SarSnapshot {
    return activateStandbySos(prev, now, settings);
  }

  decodeAndConfirmSignal(prev: SarSnapshot, signalId: string, now: Date): SarSnapshot {
    return decodeAndConfirmSignal(prev, signalId, now);
  }

  applyDriftInputs(prev: SarSnapshot, vesselId: string, inputs: DriftInputs, now: Date): SarSnapshot {
    return applyDriftInputs(prev, vesselId, inputs, now);
  }

  assignRescueAsset(prev: SarSnapshot, missionId: string, assetId: string, now: Date): SarSnapshot {
    return assignRescueAsset(prev, missionId, assetId, now);
  }

  unassignRescueAsset(prev: SarSnapshot, missionId: string, assetId: string, now: Date): SarSnapshot {
    return unassignRescueAsset(prev, missionId, assetId, now);
  }

  dispatchMission(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot {
    return dispatchMission(prev, missionId, now);
  }

  confirmRescue(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot {
    return confirmRescue(prev, missionId, now);
  }

  resolveMission(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot {
    return resolveMission(prev, missionId, now);
  }
}

export interface LiveServiceConfig {
  apiBaseUrl: string;
  wsUrl: string;
  apiKey?: string;
  /** REST request and WebSocket open timeout in milliseconds. Default 8000. */
  timeoutMs?: number;
  /** First WebSocket reconnect delay in milliseconds. Default 1000. */
  reconnectBaseMs?: number;
  /** Maximum WebSocket reconnect delay in milliseconds. Default 15000. */
  reconnectMaxMs?: number;
  /** Mark data stale after this many milliseconds without a new snapshot. Default max(15000, timeoutMs * 2). */
  staleAfterMs?: number;
  /** Test doubles only. Production uses the global fetch and WebSocket. */
  fetchImpl?: typeof fetch;
  WebSocketImpl?: typeof WebSocket;
}

type WebSocketLike = Pick<
  WebSocket,
  'readyState' | 'onopen' | 'onmessage' | 'onerror' | 'onclose' | 'close'
>;

const WS_CONNECTING = 0;
const WS_OPEN = 1;

function positiveNumber(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function friendlyCloseReason(event: CloseEvent): string {
  if (event && typeof event.reason === 'string' && event.reason.trim()) return event.reason.trim();
  if (event && typeof event.code === 'number' && event.code > 0) return `code ${event.code}`;
  return 'connection closed';
}

/**
 * REST + WebSocket adapter for the proposed backend contract.
 *
 * Implemented expectations:
 * - GET  {apiBaseUrl}/snapshot            -> SarSnapshot JSON
 * - WS   {wsUrl}                          -> SarSnapshot JSON frames (or {type:"snapshot", snapshot})
 *                                          -> or realtime event envelopes (validated and deduplicated)
 *
 * No other live endpoint or operator command is implemented.
 * Failures never fall back to simulated data.
 */
export class LiveSarService implements SarDataService {
  readonly mode = 'live' as const;
  private status: ConnectionStatus = disconnectedStatus();
  private readonly listeners = new Set<(status: ConnectionStatus) => void>();
  private readonly timeoutMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly staleAfterMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly WebSocketImpl: typeof WebSocket;

  constructor(private readonly config: LiveServiceConfig) {
    this.timeoutMs = positiveNumber(config.timeoutMs, 8000);
    this.reconnectBaseMs = positiveNumber(config.reconnectBaseMs, 1000);
    this.reconnectMaxMs = Math.max(this.reconnectBaseMs, positiveNumber(config.reconnectMaxMs, 15000));
    this.staleAfterMs = positiveNumber(config.staleAfterMs, Math.max(15000, this.timeoutMs * 2));
    this.fetchImpl = config.fetchImpl ?? ((input, init) => fetch(input, init));
    this.WebSocketImpl = config.WebSocketImpl ?? (globalThis.WebSocket as typeof WebSocket);
  }

  getConnectionStatus(): ConnectionStatus {
    return this.status;
  }

  private setStatus(
    state: LiveConnectionState,
    message: string,
    extra: Partial<Pick<ConnectionStatus, 'lastUpdateAt' | 'retryAttempt' | 'nextRetryMs'>> = {},
  ): void {
    const labels: Record<LiveConnectionState, string> = {
      simulated: 'Simulation mode',
      connecting: 'Live: connecting',
      connected: 'Live: connected',
      stale: 'Live: stale data',
      error: 'Live: error',
      disconnected: 'Live: disconnected',
    };
    this.status = {
      state,
      label: labels[state],
      message,
      lastUpdateAt: extra.lastUpdateAt !== undefined ? extra.lastUpdateAt : this.status.lastUpdateAt,
      retryAttempt: extra.retryAttempt !== undefined ? extra.retryAttempt : this.status.retryAttempt,
      nextRetryMs: extra.nextRetryMs !== undefined ? extra.nextRetryMs : this.status.nextRetryMs,
    };
    for (const listener of this.listeners) {
      try {
        listener(this.status);
      } catch {
        // A listener error must not break the connection state machine.
      }
    }
  }

  private headers(): HeadersInit {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    return headers;
  }

  private fail(message: string): never {
    this.setStatus('error', message);
    throw new Error(message);
  }

  async fetchSnapshot(): Promise<SarSnapshot> {
    const urlError = validateHttpUrl(this.config.apiBaseUrl ?? '');
    if (urlError) {
      this.fail(
        `Invalid backend API base URL. ${urlError} Check System Settings or VITE_API_BASE_URL.`,
      );
    }
    this.setStatus('connecting', `Connecting to backend at ${this.config.apiBaseUrl}…`);

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const endpoint = `${this.config.apiBaseUrl.trim().replace(/\/$/, '')}/snapshot`;

    try {
      let response: Response;
      try {
        response = await this.fetchImpl(endpoint, {
          method: 'GET',
          headers: this.headers(),
          signal: controller.signal,
        });
      } catch (error) {
        if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
          this.fail(`Backend request timed out after ${this.timeoutMs} ms at ${endpoint}.`);
        }
        this.fail(
          `Cannot reach the backend at ${endpoint}. Check the URL, CORS settings and that the server is running.`,
        );
      }

      if (!response.ok) {
        let detail = '';
        try {
          const bodyText = await response.text();
          if (bodyText) {
            const parsed: unknown = JSON.parse(bodyText);
            if (parsed && typeof parsed === 'object') {
              const record = parsed as Record<string, unknown>;
              const nested = record.error && typeof record.error === 'object' ? (record.error as Record<string, unknown>) : null;
              const candidate = nested?.message ?? record.message ?? record.error;
              if (typeof candidate === 'string') detail = ` ${candidate}`;
            }
          }
        } catch {
          // The error body is optional and may not be JSON.
        }
        this.fail(`Backend responded with HTTP ${response.status} ${response.statusText}.${detail}`.trim());
      }

      let rawText: string;
      try {
        rawText = await response.text();
      } catch {
        if (timedOut) this.fail(`Backend request timed out after ${this.timeoutMs} ms at ${endpoint}.`);
        this.fail(`Failed to read the backend response from ${endpoint}.`);
      }

      let data: unknown;
      try {
        data = JSON.parse(rawText);
      } catch {
        this.fail('Backend returned invalid JSON. Expected a SarSnapshot JSON object.');
      }

      const result = validateSnapshot(data);
      if (!result.ok) {
        this.fail(`Backend snapshot is invalid: ${result.error}`);
      }

      const nowIso = new Date().toISOString();
      this.setStatus('connected', `Connected to live backend at ${this.config.apiBaseUrl}.`, {
        lastUpdateAt: nowIso,
        retryAttempt: 0,
        nextRetryMs: null,
      });
      return result.value;
    } finally {
      clearTimeout(timer);
    }
  }

  advance(prev: SarSnapshot): SarSnapshot {
    return prev;
  }

  private unsupported(command: string, phase: string): never {
    throw new Error(
      `Operator command "${command}" is not available in live mode. The backend endpoint is not implemented yet (${phase}; see docs/API_CONTRACT.md).`,
    );
  }

  activateStandbySos(): SarSnapshot {
    return this.unsupported('simulate SOS', 'proposed POST /beacons/{beaconId}/activate');
  }

  decodeAndConfirmSignal(): SarSnapshot {
    return this.unsupported('decode and confirm signal', 'proposed POST /signals/{signalId}/decode-and-confirm');
  }

  applyDriftInputs(): SarSnapshot {
    return this.unsupported('apply drift what-if inputs', 'proposed POST /drift-predictions/recalculate');
  }

  assignRescueAsset(): SarSnapshot {
    return this.unsupported('assign rescue asset', 'proposed POST /missions/{missionId}/assets');
  }

  unassignRescueAsset(): SarSnapshot {
    return this.unsupported('release rescue asset', 'proposed DELETE /missions/{missionId}/assets/{assetId}');
  }

  dispatchMission(): SarSnapshot {
    return this.unsupported('dispatch mission', 'proposed POST /missions/{missionId}/dispatch');
  }

  confirmRescue(): SarSnapshot {
    return this.unsupported('confirm rescue', 'proposed POST /missions/{missionId}/confirm-rescue');
  }

  resolveMission(): SarSnapshot {
    return this.unsupported('resolve mission', 'proposed POST /missions/{missionId}/resolve');
  }

  subscribe(
    onSnapshot: (snapshot: SarSnapshot) => void,
    onError: (message: string) => void,
    onConnection?: (status: ConnectionStatus) => void,
    onEvent?: (event: RealtimeEventEnvelope) => void,
  ): () => void {
    if (onConnection) {
      this.listeners.add(onConnection);
      onConnection(this.status);
    }
    const removeListener = () => {
      if (onConnection) this.listeners.delete(onConnection);
    };

    const wsError = validateWsUrl(this.config.wsUrl ?? '');
    if (wsError) {
      const message = `Invalid WebSocket URL. ${wsError} Check System Settings or VITE_WS_URL.`;
      this.setStatus('error', message);
      onError(message);
      return removeListener;
    }

    let closed = false;
    let socket: WebSocketLike | null = null;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let staleTimer: ReturnType<typeof setInterval> | undefined;
    let reconnectScheduled = false;
    let retryAttempt = 0;
    let lastSnapshotAt = this.status.lastUpdateAt ? Date.parse(this.status.lastUpdateAt) : Date.now();
    let lastSnapshotKey: string | null = null;
    const recentSnapshotKeys: string[] = [];
    const seenEventIds = new Set<string>();
    const seenEventOrder: string[] = [];

    const clearTimers = () => {
      if (connectTimer !== undefined) clearTimeout(connectTimer);
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      if (staleTimer !== undefined) clearInterval(staleTimer);
      connectTimer = undefined;
      retryTimer = undefined;
      staleTimer = undefined;
    };

    const stopSocket = () => {
      if (!socket) return;
      const old = socket;
      socket = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close();
      } catch {
        // Ignore close errors during cleanup.
      }
    };

    const armStaleTimer = () => {
      if (staleTimer !== undefined) clearInterval(staleTimer);
      const interval = Math.max(10, Math.min(1000, Math.floor(this.staleAfterMs / 2)));
      staleTimer = setInterval(() => {
        if (closed || !socket || socket.readyState !== WS_OPEN) return;
        if (this.status.state !== 'connected' && this.status.state !== 'stale') return;
        const elapsed = Date.now() - lastSnapshotAt;
        if (elapsed > this.staleAfterMs && this.status.state !== 'stale') {
          const message = `Live data is stale: no new snapshot for ${Math.round(elapsed)} ms. The last snapshot is still shown.`;
          this.setStatus('stale', message, { retryAttempt });
          onError(message);
        }
      }, interval);
    };

    const scheduleReconnect = (reason: string, state: 'error' | 'disconnected' = 'disconnected') => {
      if (closed || reconnectScheduled) return;
      reconnectScheduled = true;
      clearTimers();
      stopSocket();
      retryAttempt += 1;
      const exponent = Math.min(retryAttempt - 1, 10);
      const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** exponent);
      const message = `WebSocket disconnected (${reason}). Reconnecting in ${delay} ms (attempt ${retryAttempt}).`;
      this.setStatus(state, message, { retryAttempt, nextRetryMs: delay });
      onError(message);
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        reconnectScheduled = false;
        if (!closed) connect();
      }, delay);
    };

    const handleSnapshot = (snapshot: SarSnapshot) => {
      const key = `${snapshot.generatedAt}|${snapshot.tick}`;
      if (lastSnapshotKey === key || recentSnapshotKeys.includes(key)) return;
      lastSnapshotKey = key;
      recentSnapshotKeys.push(key);
      if (recentSnapshotKeys.length > 32) recentSnapshotKeys.shift();
      lastSnapshotAt = Date.now();
      const nowIso = new Date(lastSnapshotAt).toISOString();
      if (this.status.state !== 'connected') {
        this.setStatus('connected', `Connected to live backend WebSocket at ${this.config.wsUrl}.`, {
          lastUpdateAt: nowIso,
          retryAttempt: 0,
          nextRetryMs: null,
        });
      } else {
        this.setStatus('connected', this.status.message, {
          lastUpdateAt: nowIso,
          retryAttempt: 0,
          nextRetryMs: null,
        });
      }
      onSnapshot(snapshot);
    };

    const handleEvent = (event: RealtimeEventEnvelope) => {
      if (seenEventIds.has(event.eventId)) return;
      seenEventIds.add(event.eventId);
      seenEventOrder.push(event.eventId);
      while (seenEventOrder.length > 512) {
        const old = seenEventOrder.shift();
        if (old) seenEventIds.delete(old);
      }
      if (this.status.state === 'stale') {
        lastSnapshotAt = Date.now();
        this.setStatus('connected', `Connected to live backend WebSocket at ${this.config.wsUrl}.`, {
          retryAttempt: 0,
          nextRetryMs: null,
        });
      }
      onEvent?.(event);
    };

    const handleMessage = (rawData: unknown) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(typeof rawData === 'string' ? rawData : String(rawData));
      } catch {
        onError('Ignoring malformed WebSocket message: payload is not valid JSON.');
        return;
      }

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (record.type === 'snapshot' && 'snapshot' in record) {
          const inner = validateSnapshot(record.snapshot);
          if (!inner.ok) {
            onError(`Ignoring invalid WebSocket snapshot message: ${inner.error}`);
            return;
          }
          handleSnapshot(inner.value);
          return;
        }
      }

      const snapshotResult = validateSnapshot(parsed);
      if (snapshotResult.ok) {
        handleSnapshot(snapshotResult.value);
        return;
      }

      const eventResult = validateRealtimeEvent(parsed);
      if (eventResult.ok) {
        handleEvent(eventResult.value);
        return;
      }

      const looksLikeEvent =
        parsed && typeof parsed === 'object' && ('eventId' in (parsed as Record<string, unknown>) || 'type' in (parsed as Record<string, unknown>));
      onError(
        looksLikeEvent
          ? `Ignoring invalid realtime event: ${eventResult.error}`
          : `Ignoring invalid WebSocket message: ${snapshotResult.error}`,
      );
    };

    const connect = () => {
      if (closed) return;
      if (connectTimer !== undefined) clearTimeout(connectTimer);
      connectTimer = undefined;
      this.setStatus('connecting', `Connecting to live WebSocket at ${this.config.wsUrl} (attempt ${retryAttempt + 1})…`, {
        retryAttempt,
        nextRetryMs: null,
      });

      let ws: WebSocketLike;
      try {
        ws = new this.WebSocketImpl(this.config.wsUrl) as WebSocketLike;
      } catch {
        const message = `Cannot create WebSocket for ${this.config.wsUrl}. Check the URL and network access.`;
        this.setStatus('error', message, { retryAttempt, nextRetryMs: null });
        onError(message);
        return;
      }
      socket = ws;

      connectTimer = setTimeout(() => {
        if (closed || socket !== ws || ws.readyState !== WS_CONNECTING) return;
        scheduleReconnect(`connection timed out after ${this.timeoutMs} ms`, 'error');
      }, this.timeoutMs);

      ws.onopen = () => {
        if (closed || socket !== ws) return;
        if (connectTimer !== undefined) clearTimeout(connectTimer);
        connectTimer = undefined;
        retryAttempt = 0;
        lastSnapshotAt = this.status.lastUpdateAt ? Date.parse(this.status.lastUpdateAt) : Date.now();
        this.setStatus('connected', `Connected to live backend WebSocket at ${this.config.wsUrl}.`, {
          retryAttempt: 0,
          nextRetryMs: null,
        });
        armStaleTimer();
      };

      ws.onmessage = (event: MessageEvent) => {
        if (closed || socket !== ws) return;
        handleMessage(event.data);
      };

      ws.onerror = () => {
        if (closed || socket !== ws) return;
        scheduleReconnect('WebSocket error', 'error');
      };

      ws.onclose = (event: CloseEvent) => {
        if (closed || socket !== ws) return;
        scheduleReconnect(friendlyCloseReason(event), 'disconnected');
      };
    };

    connect();

    return () => {
      closed = true;
      clearTimers();
      stopSocket();
      removeListener();
    };
  }
}

/** Selects the service implementation from operator settings. */
export function createSarService(settings: AppSettings): SarDataService {
  if (settings.backend.dataMode === 'live') {
    return new LiveSarService({
      apiBaseUrl: settings.backend.apiBaseUrl,
      wsUrl: settings.backend.wsUrl,
      apiKey: settings.secrets.apiKey || undefined,
      timeoutMs: settings.backend.connectTimeoutMs,
    });
  }
  return new SimulatedSarService();
}
