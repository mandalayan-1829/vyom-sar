import type { AppSettings } from '../types';
import { DEFAULT_ENERGY_CONFIG, normalizeEnergyConfig } from '../utils/energy';

const env = import.meta.env;

function positiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 1000 && parsed <= 60000 ? Math.round(parsed) : fallback;
}

export const SETTINGS_STORAGE_KEY = 'vyom-sar:settings:v1';

export const DEFAULT_SETTINGS: AppSettings = {
  beacon: {
    txIntervalSec: 50,
    protocol: '406 MHz short message (simulated)',
    includePosition: true,
    testMode: false,
  },
  receiver: {
    stationLabel: (env.VITE_GROUND_STATION_ID as string | undefined) || 'GS-REPLICA-01',
    downlinkMhz: 1544.5,
    lnaGainDb: 20,
    noiseFloorDbm: -118,
    autoGain: true,
  },
  environment: {
    source: 'simulated',
    refreshMinutes: 15,
    manualWindKnots: 17,
    manualWindFromDeg: 228,
    manualCurrentKnots: 1.4,
    manualCurrentToDeg: 41,
  },
  simulation: {
    speed: 1,
    signalNoiseDb: 1,
    driftModel: 'leeway-ensemble',
  },
  backend: {
    dataMode: env.VITE_DATA_MODE === 'live' ? 'live' : 'simulated',
    apiBaseUrl: (env.VITE_API_BASE_URL as string | undefined) || 'http://localhost:8000/api/v1',
    wsUrl: (env.VITE_WS_URL as string | undefined) || 'ws://localhost:8000/ws/telemetry',
    connectTimeoutMs: positiveInt(env.VITE_CONNECT_TIMEOUT_MS, 8000),
    pollingSec: 5,
  },
  energy: { ...DEFAULT_ENERGY_CONFIG },
  secrets: {
    apiKey: '',
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Shallow-merges each settings section over the defaults. Secrets are never loaded from storage. */
export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, secrets: { apiKey: '' } };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { ...DEFAULT_SETTINGS, secrets: { apiKey: '' } };
    const merge = <K extends keyof AppSettings>(key: K): AppSettings[K] => {
      const base = DEFAULT_SETTINGS[key];
      const stored = parsed[key];
      if (isRecord(base) && isRecord(stored)) return { ...base, ...stored } as AppSettings[K];
      return base;
    };
    const merged: AppSettings = {
      beacon: merge('beacon'),
      receiver: merge('receiver'),
      environment: merge('environment'),
      simulation: merge('simulation'),
      backend: merge('backend'),
      energy: normalizeEnergyConfig(isRecord(parsed.energy) ? (parsed.energy as Partial<AppSettings['energy']>) : DEFAULT_ENERGY_CONFIG),
      secrets: { apiKey: '' },
    };
    // Environment variables provide defaults only when this browser has no stored settings.
    // Stored settings always win so an operator can switch modes in System Settings.
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS, secrets: { apiKey: '' } };
  }
}

/** Persists non-secret settings. API keys stay in memory only. */
export function persistSettings(settings: AppSettings): void {
  try {
    const { secrets: _secrets, ...safe } = settings;
    void _secrets;
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(safe));
  } catch {
    // Storage may be unavailable (private mode); settings still work for this session.
  }
}

export function clearPersistedSettings(): void {
  try {
    window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
