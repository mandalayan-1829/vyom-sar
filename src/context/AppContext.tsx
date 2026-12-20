import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AppSettings, SarSnapshot, SimulationSpeed } from '../types';
import { createInitialSnapshot } from '../data/scenario';
import { clearPersistedSettings, DEFAULT_SETTINGS, loadSettings, persistSettings } from '../config/settings';
import { createSarService, type SarDataService } from '../services/sarService';
import { applySettingsToSnapshot } from '../services/simulation';

export type LoadState = 'loading' | 'ready' | 'error';

interface AppContextValue {
  status: LoadState;
  error: string | null;
  snapshot: SarSnapshot | null;
  running: boolean;
  speed: SimulationSpeed;
  serviceMode: 'simulated' | 'live';
  settings: AppSettings;
  savedAt: string | null;
  setRunning: (value: boolean) => void;
  setSpeed: (value: SimulationSpeed) => void;
  resetScenario: () => void;
  retry: () => void;
  saveSettings: (next: AppSettings) => void;
  resetSettings: () => void;
  markAllRead: () => void;
  markRead: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

/** Ticker period at 1x simulation speed (real milliseconds). */
const BASE_TICK_MS = 2000;
/** Simulated seconds advanced per tick. */
const TICK_SECONDS = 2;

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [service, setService] = useState<SarDataService>(() => createSarService(settings));
  const serviceRef = useRef(service);
  serviceRef.current = service;

  const [snapshot, setSnapshot] = useState<SarSnapshot | null>(null);
  const [status, setStatus] = useState<LoadState>('loading');
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [running, setRunningState] = useState(true);
  const [speed, setSpeedState] = useState<SimulationSpeed>(settings.simulation.speed);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const load = useCallback(async (svc: SarDataService) => {
    setStatus('loading');
    setError(null);
    try {
      const next = await svc.fetchSnapshot();
      if (serviceRef.current !== svc) return;
      // Saved operator settings (beacon interval, receiver values) also apply to a freshly loaded simulation.
      setSnapshot(svc.mode === 'simulated' ? applySettingsToSnapshot(next, settingsRef.current) : next);
      setStatus('ready');
    } catch (e) {
      if (serviceRef.current !== svc) return;
      setError(e instanceof Error ? e.message : 'Unable to load scenario data.');
      setStatus('error');
    }
  }, []);

  // Initial load and reloads (retry, or backend settings change).
  useEffect(() => {
    void load(serviceRef.current);
  }, [load, reloadKey]);

  // Simulation ticker (simulated mode only).
  useEffect(() => {
    if (status !== 'ready' || !running) return;
    const svc = serviceRef.current;
    if (svc.mode !== 'simulated') return;
    const id = window.setInterval(() => {
      const noiseDb = settingsRef.current.simulation.signalNoiseDb;
      setSnapshot((prev) => (prev ? svc.advance(prev, new Date(), TICK_SECONDS, { noiseDb }) : prev));
    }, BASE_TICK_MS / speed);
    return () => window.clearInterval(id);
  }, [status, running, speed]);

  // Live push updates (live mode only).
  useEffect(() => {
    if (!service.subscribe) return;
    const unsubscribe = service.subscribe(
      (next) => {
        setSnapshot(next);
        setStatus('ready');
        setError(null);
      },
      (message) => {
        setError(message);
      },
    );
    return unsubscribe;
  }, [service]);

  const setRunning = useCallback((value: boolean) => setRunningState(value), []);

  const setSpeed = useCallback((value: SimulationSpeed) => {
    setSpeedState(value);
    setSettings((prev) => ({ ...prev, simulation: { ...prev.simulation, speed: value } }));
  }, []);

  const resetScenario = useCallback(() => {
    const svc = serviceRef.current;
    if (svc.mode === 'simulated') {
      setSnapshot(createInitialSnapshot(new Date()));
      setStatus('ready');
      setError(null);
      setRunningState(true);
    } else {
      setReloadKey((k) => k + 1);
    }
  }, []);

  const retry = useCallback(() => setReloadKey((k) => k + 1), []);

  const saveSettings = useCallback((next: AppSettings) => {
    const prev = settingsRef.current;
    persistSettings(next);
    setSettings(next);
    setSpeedState(next.simulation.speed);
    setSavedAt(new Date().toISOString());
    setSnapshot((snap) => (snap ? applySettingsToSnapshot(snap, next) : snap));

    const backendChanged =
      JSON.stringify(prev.backend) !== JSON.stringify(next.backend) || prev.secrets.apiKey !== next.secrets.apiKey;
    if (backendChanged) {
      const nextService = createSarService(next);
      serviceRef.current = nextService;
      setService(nextService);
      if (nextService.mode === 'live' || prev.backend.dataMode === 'live') {
        setReloadKey((k) => k + 1);
      }
    }
  }, []);

  const resetSettings = useCallback(() => {
    clearPersistedSettings();
    const defaults: AppSettings = { ...DEFAULT_SETTINGS, secrets: { apiKey: '' } };
    const prev = settingsRef.current;
    setSettings(defaults);
    setSpeedState(defaults.simulation.speed);
    setSnapshot((snap) => (snap ? applySettingsToSnapshot(snap, defaults) : snap));
    setSavedAt(null);
    if (prev.backend.dataMode === 'live') {
      const nextService = createSarService(defaults);
      serviceRef.current = nextService;
      setService(nextService);
      setReloadKey((k) => k + 1);
    }
  }, []);

  const markAllRead = useCallback(() => {
    setSnapshot((snap) => (snap ? { ...snap, notifications: snap.notifications.map((n) => ({ ...n, read: true })) } : snap));
  }, []);

  const markRead = useCallback((id: string) => {
    setSnapshot((snap) =>
      snap ? { ...snap, notifications: snap.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) } : snap,
    );
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      status,
      error,
      snapshot,
      running,
      speed,
      serviceMode: service.mode,
      settings,
      savedAt,
      setRunning,
      setSpeed,
      resetScenario,
      retry,
      saveSettings,
      resetSettings,
      markAllRead,
      markRead,
    }),
    [status, error, snapshot, running, speed, service.mode, settings, savedAt, setRunning, setSpeed, resetScenario, retry, saveSettings, resetSettings, markAllRead, markRead],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>.');
  return ctx;
}
