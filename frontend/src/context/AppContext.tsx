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
import type { AppSettings, ConnectionStatus, DriftInputs, EnergyConfig, SarSnapshot, SimulationSpeed } from '../types';
import { DEFAULT_ENERGY_CONFIG, normalizeEnergyConfig } from '../utils/energy';
import { createInitialSnapshot, PRIMARY_VESSEL_ID } from '../data/scenario';
import { clearPersistedSettings, DEFAULT_SETTINGS, loadSettings, persistSettings } from '../config/settings';
import {
  createSarService,
  disconnectedStatus,
  SIMULATED_CONNECTION_STATUS,
  type SarDataService,
} from '../services/sarService';
import { applySettingsToSnapshot } from '../services/simulation';

export type LoadState = 'loading' | 'ready' | 'error';

interface AppContextValue {
  status: LoadState;
  error: string | null;
  snapshot: SarSnapshot | null;
  running: boolean;
  speed: SimulationSpeed;
  serviceMode: 'simulated' | 'live';
  /** Live backend connection state, or `simulated` for the local replica. */
  connection: ConnectionStatus;
  /** Message shown when an operator tries a command that is not available in live mode. */
  actionNotice: string | null;
  clearActionNotice: () => void;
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
  /** Shared SOS lifecycle command: switch the standby beacon to distress and start a simulated transmission. */
  simulateSos: () => void;
  /** Shared SOS lifecycle command: decode and confirm an unverified distress signal. */
  decodeAndConfirm: (signalId: string) => void;
  /** Shared selected incident (vessel id), synchronised across Mission Control, Tracking, Drift and Rescue. */
  selectedVesselId: string;
  setSelectedVesselId: (vesselId: string) => void;
  /** Apply what-if drift inputs to the shared forecast for one vessel. */
  applyDriftInputs: (vesselId: string, inputs: DriftInputs) => void;
  /** Phase 3 rescue commands (shared state, simulated mode only). */
  assignAsset: (missionId: string, assetId: string) => void;
  unassignAsset: (missionId: string, assetId: string) => void;
  dispatchMission: (missionId: string) => void;
  confirmRescue: (missionId: string) => void;
  resolveMission: (missionId: string) => void;
  /** Phase 4: update configurable power model and adaptive controller assumptions (simulated mode only). */
  updateEnergyConfig: (patch: Partial<EnergyConfig>) => void;
  /** Phase 4: reset power model and adaptive controller parameters to defaults. */
  resetEnergyConfig: () => void;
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
  const [selectedVesselId, setSelectedVesselId] = useState<string>(PRIMARY_VESSEL_ID);
  const [connection, setConnection] = useState<ConnectionStatus>(() =>
    service.mode === 'live' ? disconnectedStatus() : SIMULATED_CONNECTION_STATUS,
  );
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const load = useCallback(async (svc: SarDataService) => {
    // Clear any previous snapshot so simulated and live data are never mixed.
    setSnapshot(null);
    setActionNotice(null);
    setStatus('loading');
    setError(null);
    if (svc.mode === 'live') {
      const current = svc.getConnectionStatus();
      setConnection(
        current.state === 'disconnected'
          ? { ...current, state: 'connecting', label: 'Live: connecting', message: 'Connecting to live backend…' }
          : current,
      );
    } else {
      setConnection(SIMULATED_CONNECTION_STATUS);
    }
    try {
      const next = await svc.fetchSnapshot();
      if (serviceRef.current !== svc) return;
      // Saved simulation settings apply only to the local replica, never to live backend data.
      const loaded = svc.mode === 'simulated' ? applySettingsToSnapshot(next, settingsRef.current) : next;
      setSnapshot(loaded);
      setSelectedVesselId((prev) =>
        loaded.vessels.some((v) => v.id === prev) ? prev : loaded.vessels[0]?.id ?? PRIMARY_VESSEL_ID,
      );
      setStatus('ready');
      if (svc.mode === 'live') setConnection(svc.getConnectionStatus());
    } catch (e) {
      if (serviceRef.current !== svc) return;
      setError(e instanceof Error ? e.message : 'Unable to load scenario data.');
      setStatus('error');
      if (svc.mode === 'live') setConnection(svc.getConnectionStatus());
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

  // Live push updates and connection state (live mode only). Simulated mode has no subscription.
  useEffect(() => {
    if (!service.subscribe) return;
    const unsubscribe = service.subscribe(
      (next) => {
        if (serviceRef.current !== service) return;
        setSnapshot(next);
        setStatus('ready');
        setError(null);
      },
      (message) => {
        if (serviceRef.current !== service) return;
        setError(message);
      },
      (nextConnection) => {
        if (serviceRef.current !== service) return;
        setConnection(nextConnection);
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
      // Reapply saved operator settings to the fresh scenario (beacon interval, test mode, receiver values).
      setSnapshot(applySettingsToSnapshot(createInitialSnapshot(new Date()), settingsRef.current));
      setSelectedVesselId(PRIMARY_VESSEL_ID);
      setStatus('ready');
      setError(null);
      setRunningState(true);
    } else {
      // Live mode: reload from the backend. Old live data is cleared first.
      setSnapshot(null);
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

    const modeChanged = prev.backend.dataMode !== next.backend.dataMode;
    const liveConfigChanged =
      next.backend.dataMode === 'live' &&
      (prev.backend.apiBaseUrl !== next.backend.apiBaseUrl ||
        prev.backend.wsUrl !== next.backend.wsUrl ||
        prev.backend.connectTimeoutMs !== next.backend.connectTimeoutMs ||
        prev.secrets.apiKey !== next.secrets.apiKey);
    const serviceChanged = modeChanged || liveConfigChanged;

    if (serviceChanged) {
      const nextService = createSarService(next);
      serviceRef.current = nextService;
      setService(nextService);
      setSnapshot(null);
      setStatus('loading');
      setError(null);
      setSelectedVesselId(PRIMARY_VESSEL_ID);
      setConnection(nextService.mode === 'live' ? nextService.getConnectionStatus() : SIMULATED_CONNECTION_STATUS);
      setReloadKey((k) => k + 1);
    } else if (serviceRef.current.mode === 'simulated') {
      // Simulation settings apply to the local replica only. Live snapshots are never modified locally.
      setSnapshot((snap) => (snap ? applySettingsToSnapshot(snap, next) : snap));
    }
  }, []);

  const resetSettings = useCallback(() => {
    clearPersistedSettings();
    const defaults: AppSettings = { ...DEFAULT_SETTINGS, secrets: { apiKey: '' } };
    setSettings(defaults);
    setSpeedState(defaults.simulation.speed);
    setSavedAt(null);
    if (serviceRef.current.mode === 'live') {
      const nextService = createSarService(defaults);
      serviceRef.current = nextService;
      setService(nextService);
      setSnapshot(null);
      setStatus('loading');
      setError(null);
      setSelectedVesselId(PRIMARY_VESSEL_ID);
      setConnection(SIMULATED_CONNECTION_STATUS);
      setReloadKey((k) => k + 1);
    } else {
      setSnapshot((snap) => (snap ? applySettingsToSnapshot(snap, defaults) : snap));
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

  const clearActionNotice = useCallback(() => setActionNotice(null), []);

  const requireSimulated = useCallback((command: string, detail = 'The backend endpoint is not implemented yet.'): boolean => {
    if (serviceRef.current.mode === 'simulated') return true;
    setActionNotice(`${command} is not available in live mode. ${detail} See docs/API_CONTRACT.md for proposed endpoints.`);
    return false;
  }, []);

  const simulateSos = useCallback(() => {
    if (!requireSimulated('Simulate SOS', 'The proposed operation is POST /beacons/{beaconId}/activate.')) return;
    const svc = serviceRef.current;
    setSnapshot((prev) => (prev ? svc.activateStandbySos(prev, new Date(), settingsRef.current) : prev));
  }, [requireSimulated]);

  const decodeAndConfirm = useCallback(
    (signalId: string) => {
      if (!requireSimulated('Decode and confirm', 'The proposed operation is POST /signals/{signalId}/decode-and-confirm.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.decodeAndConfirmSignal(prev, signalId, new Date()) : prev));
    },
    [requireSimulated],
  );

  const applyDriftInputsCommand = useCallback(
    (vesselId: string, inputs: DriftInputs) => {
      if (!requireSimulated('Drift what-if recalculation', 'The proposed operation is POST /drift-predictions/recalculate.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.applyDriftInputs(prev, vesselId, inputs, new Date()) : prev));
    },
    [requireSimulated],
  );

  const assignAsset = useCallback(
    (missionId: string, assetId: string) => {
      if (!requireSimulated('Assign rescue asset', 'The proposed operation is POST /missions/{missionId}/assets.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.assignRescueAsset(prev, missionId, assetId, new Date()) : prev));
    },
    [requireSimulated],
  );

  const unassignAsset = useCallback(
    (missionId: string, assetId: string) => {
      if (!requireSimulated('Release rescue asset', 'The proposed operation is DELETE /missions/{missionId}/assets/{assetId}.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.unassignRescueAsset(prev, missionId, assetId, new Date()) : prev));
    },
    [requireSimulated],
  );

  const dispatchMissionCommand = useCallback(
    (missionId: string) => {
      if (!requireSimulated('Dispatch mission', 'The proposed operation is POST /missions/{missionId}/dispatch.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.dispatchMission(prev, missionId, new Date()) : prev));
    },
    [requireSimulated],
  );

  const confirmRescueCommand = useCallback(
    (missionId: string) => {
      if (!requireSimulated('Confirm rescue', 'The proposed operation is POST /missions/{missionId}/confirm-rescue.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.confirmRescue(prev, missionId, new Date()) : prev));
    },
    [requireSimulated],
  );

  const resolveMissionCommand = useCallback(
    (missionId: string) => {
      if (!requireSimulated('Resolve mission', 'The proposed operation is POST /missions/{missionId}/resolve.')) return;
      const svc = serviceRef.current;
      setSnapshot((prev) => (prev ? svc.resolveMission(prev, missionId, new Date()) : prev));
    },
    [requireSimulated],
  );

  const updateEnergyConfig = useCallback(
    (patch: Partial<EnergyConfig>) => {
      if (!requireSimulated('Energy configuration changes', 'The proposed operation is PATCH /energy/config.')) return;
      const prev = settingsRef.current;
      const energy = normalizeEnergyConfig({ ...prev.energy, ...patch });
      saveSettings({
        ...prev,
        beacon: { ...prev.beacon, txIntervalSec: energy.baseTxIntervalSec },
        energy,
      });
    },
    [saveSettings, requireSimulated],
  );

  const resetEnergyConfig = useCallback(() => {
    if (!requireSimulated('Reset energy parameters', 'The proposed operation is PATCH /energy/config.')) return;
    const prev = settingsRef.current;
    const energy = normalizeEnergyConfig({ ...DEFAULT_ENERGY_CONFIG });
    saveSettings({
      ...prev,
      beacon: { ...prev.beacon, txIntervalSec: energy.baseTxIntervalSec, testMode: false },
      energy,
    });
  }, [saveSettings, requireSimulated]);

  const value = useMemo<AppContextValue>(
    () => ({
      status,
      error,
      snapshot,
      running,
      speed,
      serviceMode: service.mode,
      connection,
      actionNotice,
      clearActionNotice,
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
      simulateSos,
      decodeAndConfirm,
      selectedVesselId,
      setSelectedVesselId,
      applyDriftInputs: applyDriftInputsCommand,
      assignAsset,
      unassignAsset,
      dispatchMission: dispatchMissionCommand,
      confirmRescue: confirmRescueCommand,
      resolveMission: resolveMissionCommand,
      updateEnergyConfig,
      resetEnergyConfig,
    }),
    [
      status,
      error,
      snapshot,
      running,
      speed,
      service.mode,
      connection,
      actionNotice,
      clearActionNotice,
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
      simulateSos,
      decodeAndConfirm,
      selectedVesselId,
      applyDriftInputsCommand,
      assignAsset,
      unassignAsset,
      dispatchMissionCommand,
      confirmRescueCommand,
      resolveMissionCommand,
      updateEnergyConfig,
      resetEnergyConfig,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>.');
  return ctx;
}
