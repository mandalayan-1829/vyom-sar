import type { AppSettings, SarSnapshot } from '../types';
import { createInitialSnapshot } from '../data/scenario';
import { advanceSnapshot, type AdvanceOptions } from './simulation';

/**
 * Data access boundary.
 *
 * UI components and the app context only talk to `SarDataService`.
 * Today the only active implementation is `SimulatedSarService` (ground
 * payload replica). `LiveSarService` is a thin REST + WebSocket adapter that
 * can be enabled from System Settings or environment variables once a backend
 * exists. No endpoints are assumed to be reachable.
 */
export interface SarDataService {
  readonly mode: 'simulated' | 'live';
  /** Load the initial snapshot. */
  fetchSnapshot(): Promise<SarSnapshot>;
  /** Advance a simulated snapshot by dtSec seconds. No-op for live mode. */
  advance(prev: SarSnapshot, now: Date, dtSec: number, options?: AdvanceOptions): SarSnapshot;
  /** Subscribe to pushed updates. Returns an unsubscribe function. */
  subscribe?(onSnapshot: (snapshot: SarSnapshot) => void, onError: (message: string) => void): () => void;
}

export class SimulatedSarService implements SarDataService {
  readonly mode = 'simulated' as const;

  async fetchSnapshot(): Promise<SarSnapshot> {
    // Small delay so loading states are exercised, as a real network call would.
    await new Promise((resolve) => window.setTimeout(resolve, 550));
    return createInitialSnapshot(new Date());
  }

  advance(prev: SarSnapshot, now: Date, dtSec: number, options?: AdvanceOptions): SarSnapshot {
    return advanceSnapshot(prev, now, dtSec, options);
  }
}

export interface LiveServiceConfig {
  apiBaseUrl: string;
  wsUrl: string;
  apiKey?: string;
}

function isSnapshot(value: unknown): value is SarSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<SarSnapshot>;
  return Array.isArray(v.vessels) && Array.isArray(v.beacons) && typeof v.generatedAt === 'string';
}

/**
 * REST + WebSocket adapter for a future backend.
 * - GET  {apiBaseUrl}/snapshot            → SarSnapshot
 * - WS   {wsUrl}                          → pushes SarSnapshot messages
 */
export class LiveSarService implements SarDataService {
  readonly mode = 'live' as const;

  constructor(private readonly config: LiveServiceConfig) {}

  private headers(): HeadersInit {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    return headers;
  }

  async fetchSnapshot(): Promise<SarSnapshot> {
    if (!this.config.apiBaseUrl) {
      throw new Error('Live mode is selected but no backend API base URL is configured. Add it in System Settings.');
    }
    let response: Response;
    try {
      response = await fetch(`${this.config.apiBaseUrl.replace(/\/$/, '')}/snapshot`, { headers: this.headers() });
    } catch {
      throw new Error(`Cannot reach the backend at ${this.config.apiBaseUrl}. Check the URL and that the server is running.`);
    }
    if (!response.ok) {
      throw new Error(`Backend responded with HTTP ${response.status} ${response.statusText}.`);
    }
    const data: unknown = await response.json();
    if (!isSnapshot(data)) {
      throw new Error('Backend response does not match the MARITIME SAR snapshot format.');
    }
    return data;
  }

  advance(prev: SarSnapshot): SarSnapshot {
    return prev;
  }

  subscribe(onSnapshot: (snapshot: SarSnapshot) => void, onError: (message: string) => void): () => void {
    if (!this.config.wsUrl) {
      onError('Live mode is selected but no WebSocket URL is configured.');
      return () => undefined;
    }
    let socket: WebSocket | null = null;
    let closed = false;
    let retryTimer: number | undefined;

    const connect = () => {
      if (closed) return;
      try {
        socket = new WebSocket(this.config.wsUrl);
      } catch {
        onError(`Invalid WebSocket URL: ${this.config.wsUrl}`);
        return;
      }
      socket.onmessage = (event) => {
        try {
          const data: unknown = JSON.parse(String(event.data));
          if (isSnapshot(data)) onSnapshot(data);
        } catch {
          // Ignore malformed frames; the next frame may be valid.
        }
      };
      socket.onerror = () => {
        onError(`WebSocket connection to ${this.config.wsUrl} failed. Retrying in 5 s.`);
      };
      socket.onclose = () => {
        if (!closed) retryTimer = window.setTimeout(connect, 5000);
      };
    };

    connect();

    return () => {
      closed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      socket?.close();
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
    });
  }
  return new SimulatedSarService();
}
