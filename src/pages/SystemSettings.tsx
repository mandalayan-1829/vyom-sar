import { useEffect, useState } from 'react';
import {
  Database,
  FlaskConical,
  Pause,
  Play,
  RadioTower,
  RotateCcw,
  Save,
  SatelliteDish,
  Server,
  SlidersHorizontal,
  Wind,
} from 'lucide-react';
import type { AppSettings, EnvironmentSource, SimulationSpeed } from '../types';
import { useApp } from '../context/AppContext';
import { cn } from '../utils/cn';
import { utcTime } from '../utils/format';
import { Badge, ToneDot } from '../components/ui/Badge';
import { Notice, Segmented, Switch } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';

type Errors = Record<string, string>;

function validate(s: AppSettings): Errors {
  const e: Errors = {};
  if (!Number.isFinite(s.beacon.txIntervalSec) || s.beacon.txIntervalSec < 10 || s.beacon.txIntervalSec > 300) {
    e['beacon.txIntervalSec'] = 'Enter an interval between 10 and 300 s.';
  }
  if (!s.receiver.stationLabel.trim()) e['receiver.stationLabel'] = 'Enter a station label.';
  else if (s.receiver.stationLabel.trim().length > 24) e['receiver.stationLabel'] = 'Use 24 characters or fewer.';
  if (!(s.receiver.downlinkMhz >= 1500 && s.receiver.downlinkMhz <= 1600)) {
    e['receiver.downlinkMhz'] = 'Enter a value between 1500 and 1600 MHz.';
  }
  if (!(s.receiver.lnaGainDb >= 0 && s.receiver.lnaGainDb <= 40)) e['receiver.lnaGainDb'] = 'Enter a gain between 0 and 40 dB.';
  if (!(s.receiver.noiseFloorDbm >= -130 && s.receiver.noiseFloorDbm <= -90)) {
    e['receiver.noiseFloorDbm'] = 'Enter a value between −130 and −90 dBm.';
  }
  if (!(s.environment.refreshMinutes >= 1 && s.environment.refreshMinutes <= 180)) {
    e['environment.refreshMinutes'] = 'Enter 1 to 180 minutes.';
  }
  if (!(s.simulation.signalNoiseDb >= 0 && s.simulation.signalNoiseDb <= 3)) e['simulation.signalNoiseDb'] = 'Enter 0 to 3 dB.';
  if (!(s.backend.pollingSec >= 1 && s.backend.pollingSec <= 120)) e['backend.pollingSec'] = 'Enter 1 to 120 seconds.';
  if (s.backend.dataMode === 'live') {
    if (!/^https?:\/\/\S+$/i.test(s.backend.apiBaseUrl.trim())) e['backend.apiBaseUrl'] = 'Enter a valid http(s) URL.';
    if (!/^wss?:\/\/\S+$/i.test(s.backend.wsUrl.trim())) e['backend.wsUrl'] = 'Enter a valid ws(s) URL.';
  }
  return e;
}

export default function SystemSettings() {
  const { settings, saveSettings, resetSettings, savedAt, running, setRunning, resetScenario, serviceMode } = useApp();
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [errors, setErrors] = useState<Errors>({});

  // Keep the form in sync when saved settings change (save, reset to defaults).
  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const errorCount = Object.keys(errors).length;

  function patchSection<K extends keyof AppSettings>(section: K, value: Partial<AppSettings[K]>) {
    setDraft((prev) => ({ ...prev, [section]: { ...prev[section], ...value } }) as AppSettings);
  }

  function handleSave() {
    const nextErrors = validate(draft);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    saveSettings({
      ...draft,
      receiver: { ...draft.receiver, stationLabel: draft.receiver.stationLabel.trim() },
      backend: { ...draft.backend, apiBaseUrl: draft.backend.apiBaseUrl.trim(), wsUrl: draft.backend.wsUrl.trim() },
    });
  }

  function handleResetDefaults() {
    setErrors({});
    resetSettings();
  }

  const err = (key: string) => errors[key];

  return (
    <>
      <PageHeader
        title="System Settings"
        description="Configure the simulated beacon, the ground payload replica, environment inputs, simulation behaviour and future backend endpoints. Non-secret settings are saved in this browser only. API keys stay in memory for this session."
        actions={<Badge tone={serviceMode === 'simulated' ? 'warn' : 'success'} dot>{serviceMode === 'simulated' ? 'Active mode: Simulated' : 'Active mode: Live backend'}</Badge>}
      />

      <form
        id="settings-form"
        noValidate
        className="grid gap-4 xl:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          handleSave();
        }}
      >
        {/* Beacon configuration */}
        <Panel title="Beacon configuration" subtitle="EPIRB-IND-04172 · synthetic 406 MHz beacon" icon={RadioTower}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="set-tx-interval" className="label">Transmission interval (s)</label>
              <input
                id="set-tx-interval"
                type="number"
                min={10}
                max={300}
                step={10}
                className={cn('field', err('beacon.txIntervalSec') && 'border-danger/70')}
                value={draft.beacon.txIntervalSec}
                onChange={(e) => patchSection('beacon', { txIntervalSec: Number(e.target.value) })}
                aria-invalid={Boolean(err('beacon.txIntervalSec'))}
                aria-describedby="set-tx-interval-hint"
              />
              <p id="set-tx-interval-hint" className={cn('mt-1 text-[11px]', err('beacon.txIntervalSec') ? 'text-danger' : 'text-muted')}>
                {err('beacon.txIntervalSec') ?? 'Time between bursts while active. 50 s is the nominal rate. Changes affect power estimates.'}
              </p>
            </div>

            <div>
              <label htmlFor="set-protocol" className="label">Message protocol</label>
              <select
                id="set-protocol"
                className="field"
                value={draft.beacon.protocol}
                onChange={(e) => patchSection('beacon', { protocol: e.target.value })}
              >
                <option value="406 MHz short message (simulated)">406 MHz short message (simulated)</option>
                <option value="406 MHz long message with GNSS (simulated)">406 MHz long message with GNSS (simulated)</option>
                <option value="AIS-SART style test frame (simulated)">AIS-SART style test frame (simulated)</option>
              </select>
              <p className="mt-1 text-[11px] text-muted">Message format shown in the signal monitor.</p>
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <SwitchRow
              id="set-include-position"
              label="Include GNSS position in the burst"
              hint="Places the estimated latitude and longitude into the decoded message."
              checked={draft.beacon.includePosition}
              onChange={(v) => patchSection('beacon', { includePosition: v })}
            />
            <SwitchRow
              id="set-test-mode"
              label="Test mode (no distress alert)"
              hint="Marks the primary beacon as a test beacon. Test bursts are logged but never open a mission."
              checked={draft.beacon.testMode}
              onChange={(v) => patchSection('beacon', { testMode: v })}
            />
          </div>
        </Panel>

        {/* Receiver configuration */}
        <Panel title="Receiver configuration" subtitle="Ground payload replica · GS-REPLICA-01" icon={SatelliteDish}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="set-station" className="label">Station label</label>
              <input
                id="set-station"
                type="text"
                maxLength={32}
                className={cn('field', err('receiver.stationLabel') && 'border-danger/70')}
                value={draft.receiver.stationLabel}
                onChange={(e) => patchSection('receiver', { stationLabel: e.target.value })}
                aria-invalid={Boolean(err('receiver.stationLabel'))}
              />
              <p className={cn('mt-1 text-[11px]', err('receiver.stationLabel') ? 'text-danger' : 'text-muted')}>
                {err('receiver.stationLabel') ?? 'Short identifier shown in the top bar, signal monitor and event feed.'}
              </p>
            </div>

            <div>
              <label htmlFor="set-downlink" className="label">Downlink frequency (MHz)</label>
              <input
                id="set-downlink"
                type="number"
                min={1500}
                max={1600}
                step={0.5}
                className={cn('field', err('receiver.downlinkMhz') && 'border-danger/70')}
                value={draft.receiver.downlinkMhz}
                onChange={(e) => patchSection('receiver', { downlinkMhz: Number(e.target.value) })}
                aria-invalid={Boolean(err('receiver.downlinkMhz'))}
              />
              <p className={cn('mt-1 text-[11px]', err('receiver.downlinkMhz') ? 'text-danger' : 'text-muted')}>
                {err('receiver.downlinkMhz') ?? 'Simulated L-band relay frequency (1500–1600 MHz).'}
              </p>
            </div>

            <div>
              <label htmlFor="set-noise-floor" className="label">Noise floor (dBm)</label>
              <input
                id="set-noise-floor"
                type="number"
                min={-130}
                max={-90}
                step={1}
                className={cn('field', err('receiver.noiseFloorDbm') && 'border-danger/70')}
                value={draft.receiver.noiseFloorDbm}
                onChange={(e) => patchSection('receiver', { noiseFloorDbm: Number(e.target.value) })}
                aria-invalid={Boolean(err('receiver.noiseFloorDbm'))}
              />
              <p className={cn('mt-1 text-[11px]', err('receiver.noiseFloorDbm') ? 'text-danger' : 'text-muted')}>
                {err('receiver.noiseFloorDbm') ?? 'Lower is quieter. Typical replica value: −118 dBm.'}
              </p>
            </div>

            <div className="flex items-end pb-6">
              <SwitchRow
                id="set-auto-gain"
                label="Automatic LNA gain"
                hint="Let the replica pick the low-noise amplifier gain."
                checked={draft.receiver.autoGain}
                onChange={(v) => patchSection('receiver', { autoGain: v })}
                compact
              />
            </div>
          </div>

          <div className="mt-4">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <label htmlFor="set-lna" className="text-xs font-medium text-muted">
                Manual LNA gain
              </label>
              <span className="font-mono text-xs font-medium tabular-nums text-accent">{draft.receiver.lnaGainDb} dB</span>
            </div>
            <input
              id="set-lna"
              type="range"
              min={0}
              max={40}
              step={1}
              disabled={draft.receiver.autoGain}
              value={draft.receiver.lnaGainDb}
              onChange={(e) => patchSection('receiver', { lnaGainDb: Number(e.target.value) })}
              className="h-1.5 w-full cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
            />
            <p className="mt-1 text-[11px] text-muted">Disabled while automatic gain is on. Receiver values change the simulated model only.</p>
          </div>
        </Panel>

        {/* Environmental data source */}
        <Panel title="Environmental data source" subtitle="Wind and ocean current used by the drift model" icon={Wind}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="set-env-source" className="label">Source</label>
              <select
                id="set-env-source"
                className="field"
                value={draft.environment.source}
                onChange={(e) => patchSection('environment', { source: e.target.value as EnvironmentSource })}
              >
                <option value="simulated">Simulated environment model (default)</option>
                <option value="open-meteo">Open-Meteo (not connected)</option>
                <option value="openweather">OpenWeather (not connected)</option>
                <option value="manual">Manual override (what-if)</option>
              </select>
            </div>
            <div>
              <label htmlFor="set-env-refresh" className="label">Refresh interval (minutes)</label>
              <select
                id="set-env-refresh"
                className="field"
                value={draft.environment.refreshMinutes}
                onChange={(e) => patchSection('environment', { refreshMinutes: Number(e.target.value) })}
              >
                {[5, 15, 30, 60].map((min) => (
                  <option key={min} value={min}>
                    Every {min} minutes
                  </option>
                ))}
              </select>
            </div>
          </div>

          {draft.environment.source === 'manual' && (
            <div className="mt-4 grid gap-4 rounded-lg border border-line bg-deep/60 p-3.5 sm:grid-cols-2">
              <div>
                <label htmlFor="set-wind-kn" className="label">Wind speed (kn)</label>
                <input
                  id="set-wind-kn"
                  type="number"
                  min={0}
                  max={80}
                  step={1}
                  className="field"
                  value={draft.environment.manualWindKnots}
                  onChange={(e) => patchSection('environment', { manualWindKnots: Number(e.target.value) })}
                />
              </div>
              <div>
                <label htmlFor="set-wind-dir" className="label">Wind from (° true)</label>
                <input
                  id="set-wind-dir"
                  type="number"
                  min={0}
                  max={359}
                  step={1}
                  className="field"
                  value={draft.environment.manualWindFromDeg}
                  onChange={(e) => patchSection('environment', { manualWindFromDeg: Number(e.target.value) })}
                />
              </div>
              <div>
                <label htmlFor="set-cur-kn" className="label">Current speed (kn)</label>
                <input
                  id="set-cur-kn"
                  type="number"
                  min={0}
                  max={6}
                  step={0.1}
                  className="field"
                  value={draft.environment.manualCurrentKnots}
                  onChange={(e) => patchSection('environment', { manualCurrentKnots: Number(e.target.value) })}
                />
              </div>
              <div>
                <label htmlFor="set-cur-dir" className="label">Current toward (° true)</label>
                <input
                  id="set-cur-dir"
                  type="number"
                  min={0}
                  max={359}
                  step={1}
                  className="field"
                  value={draft.environment.manualCurrentToDeg}
                  onChange={(e) => patchSection('environment', { manualCurrentToDeg: Number(e.target.value) })}
                />
              </div>
            </div>
          )}

          {draft.environment.source !== 'simulated' && (
            <Notice tone="warn" icon={Wind} className="mt-4">
              Live weather providers are not connected in this build. The synthetic environment model stays active until a backend adapter is
              added. For a quick what-if drift test, use the sliders on the Drift Prediction page.
            </Notice>
          )}
        </Panel>

        {/* Simulation controls */}
        <Panel title="Simulation controls" subtitle="Speed, signal noise and scenario state" icon={FlaskConical}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="label">Simulation speed</p>
              <Segmented<SimulationSpeed>
                ariaLabel="Simulation speed"
                options={[
                  { value: 1, label: '1×' },
                  { value: 2, label: '2×' },
                  { value: 5, label: '5×' },
                ]}
                value={draft.simulation.speed}
                onChange={(v) => patchSection('simulation', { speed: v })}
              />
              <p className="mt-1 text-[11px] text-muted">Applies after saving. Faster speeds refresh the simulator more often.</p>
            </div>

            <div>
              <label htmlFor="set-drift-model" className="label">Drift model</label>
              <select
                id="set-drift-model"
                className="field"
                value={draft.simulation.driftModel}
                onChange={(e) => patchSection('simulation', { driftModel: e.target.value as AppSettings['simulation']['driftModel'] })}
              >
                <option value="leeway-ensemble">Leeway ensemble (default)</option>
                <option value="simple-advection">Simple advection (current only)</option>
              </select>
              <p className="mt-1 text-[11px] text-muted">Reserved for the backend drift service. The frontend forecast uses the leeway model.</p>
            </div>
          </div>

          <div className="mt-4">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <label htmlFor="set-noise" className="text-xs font-medium text-muted">
                Signal noise (dB)
              </label>
              <span className="font-mono text-xs font-medium tabular-nums text-accent">± {draft.simulation.signalNoiseDb.toFixed(1)} dB</span>
            </div>
            <input
              id="set-noise"
              type="range"
              min={0}
              max={3}
              step={0.1}
              value={draft.simulation.signalNoiseDb}
              onChange={(e) => patchSection('simulation', { signalNoiseDb: Number(e.target.value) })}
              className="h-1.5 w-full cursor-pointer accent-accent"
            />
            <p className={cn('mt-1 text-[11px]', err('simulation.signalNoiseDb') ? 'text-danger' : 'text-muted')}>
              {err('simulation.signalNoiseDb') ?? 'Adds jitter to the simulated RSSI and SNR of each received burst.'}
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
            <button type="button" className="btn btn-ghost" onClick={() => setRunning(!running)}>
              {running ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
              {running ? 'Pause simulation' : 'Resume simulation'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={resetScenario}>
              <RotateCcw className="h-4 w-4" aria-hidden />
              Reset scenario
            </button>
            <Badge tone={running ? 'success' : 'muted'} dot pulse={running} className="ml-auto">
              {running ? 'Simulation running' : 'Simulation paused'}
            </Badge>
          </div>
          <p className="mt-2 text-[11px] text-muted">Pause and reset act immediately and do not need saving.</p>
        </Panel>

        {/* Backend API configuration */}
        <Panel
          title="Future backend API configuration"
          subtitle="REST snapshot + WebSocket telemetry adapter"
          icon={Server}
          className="xl:col-span-2"
          actions={<Badge tone="muted" dot>Not connected in this build</Badge>}
        >
          <div className="grid gap-4 lg:grid-cols-3">
            <div>
              <p className="label">Data mode</p>
              <Segmented<AppSettings['backend']['dataMode']>
                ariaLabel="Data mode"
                options={[
                  { value: 'simulated', label: 'Simulated replica' },
                  { value: 'live', label: 'Live backend' },
                ]}
                value={draft.backend.dataMode}
                onChange={(v) => patchSection('backend', { dataMode: v })}
              />
              <p className="mt-1 text-[11px] text-muted">Simulated uses the local replica. Live uses the REST and WebSocket endpoints below.</p>
            </div>

            <div>
              <label htmlFor="set-api-url" className="label">REST API base URL</label>
              <input
                id="set-api-url"
                type="url"
                inputMode="url"
                spellCheck={false}
                autoComplete="off"
                placeholder="http://localhost:8000/api/v1"
                className={cn('field font-mono text-xs', err('backend.apiBaseUrl') && 'border-danger/70')}
                value={draft.backend.apiBaseUrl}
                onChange={(e) => patchSection('backend', { apiBaseUrl: e.target.value })}
                aria-invalid={Boolean(err('backend.apiBaseUrl'))}
              />
              <p className={cn('mt-1 text-[11px]', err('backend.apiBaseUrl') ? 'text-danger' : 'text-muted')}>
                {err('backend.apiBaseUrl') ?? 'GET {base}/snapshot must return the SAR snapshot JSON.'}
              </p>
            </div>

            <div>
              <label htmlFor="set-ws-url" className="label">WebSocket URL</label>
              <input
                id="set-ws-url"
                type="url"
                inputMode="url"
                spellCheck={false}
                autoComplete="off"
                placeholder="ws://localhost:8000/ws/telemetry"
                className={cn('field font-mono text-xs', err('backend.wsUrl') && 'border-danger/70')}
                value={draft.backend.wsUrl}
                onChange={(e) => patchSection('backend', { wsUrl: e.target.value })}
                aria-invalid={Boolean(err('backend.wsUrl'))}
              />
              <p className={cn('mt-1 text-[11px]', err('backend.wsUrl') ? 'text-danger' : 'text-muted')}>
                {err('backend.wsUrl') ?? 'Pushes snapshot JSON messages. Reconnects after 5 s if the socket closes.'}
              </p>
            </div>

            <div>
              <label htmlFor="set-rest-poll" className="label">Polling fallback (s)</label>
              <input
                id="set-rest-poll"
                type="number"
                min={1}
                max={120}
                step={1}
                className={cn('field', err('backend.pollingSec') && 'border-danger/70')}
                value={draft.backend.pollingSec}
                onChange={(e) => patchSection('backend', { pollingSec: Number(e.target.value) })}
                aria-invalid={Boolean(err('backend.pollingSec'))}
              />
              <p className={cn('mt-1 text-[11px]', err('backend.pollingSec') ? 'text-danger' : 'text-muted')}>
                {err('backend.pollingSec') ?? 'Reserved for REST polling when the WebSocket is unavailable.'}
              </p>
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="set-api-key" className="label">API key / bearer token (optional)</label>
              <input
                id="set-api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste a token for the live backend"
                className="field font-mono text-xs"
                value={draft.secrets.apiKey}
                onChange={(e) => patchSection('secrets', { apiKey: e.target.value })}
              />
              <p className="mt-1 text-[11px] text-muted">
                Sent as <span className="font-mono">Authorization: Bearer …</span> in live mode. Kept in memory for this session only. It is never
                written to browser storage, the repository or the console.
              </p>
            </div>
          </div>

          <Notice tone="warn" icon={Database} className="mt-4">
            No backend exists in this build. Live mode calls <span className="font-mono text-[11px]">GET /snapshot</span> and opens the WebSocket
            above; if either fails, the console shows an error state with a retry button. Defaults can also come from environment variables:{' '}
            <span className="font-mono text-[11px]">VITE_DATA_MODE</span>, <span className="font-mono text-[11px]">VITE_API_BASE_URL</span>,{' '}
            <span className="font-mono text-[11px]">VITE_WS_URL</span> and <span className="font-mono text-[11px]">VITE_GROUND_STATION_ID</span> (see{' '}
            <span className="font-mono text-[11px]">.env.example</span>).
          </Notice>
        </Panel>
      </form>

      {/* Sticky save bar */}
      <div className="surface sticky bottom-3 z-20 mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          {errorCount > 0 ? (
            <>
              <ToneDot tone="danger" pulse />
              <span className="text-danger">Fix the highlighted fields before saving.</span>
            </>
          ) : dirty ? (
            <>
              <ToneDot tone="warn" pulse />
              <span className="text-warn">Unsaved changes</span>
            </>
          ) : savedAt ? (
            <>
              <ToneDot tone="success" />
              <span className="text-muted">Settings saved at {utcTime(savedAt)} UTC · stored in this browser</span>
            </>
          ) : (
            <>
              <ToneDot tone="muted" />
              <span className="text-muted">No unsaved changes</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-ghost" onClick={handleResetDefaults}>
            <RotateCcw className="h-4 w-4" aria-hidden />
            Reset to defaults
          </button>
          <button type="submit" form="settings-form" className="btn btn-primary" disabled={!dirty}>
            <Save className="h-4 w-4" aria-hidden />
            Save settings
          </button>
        </div>
      </div>

      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted/70">
        <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden />
        Settings apply to the simulated model in this browser. They are not hardware commands and do not reach any real device.
      </p>
    </>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
  compact = false,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  compact?: boolean;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-3 rounded-lg border border-line bg-deep/60 px-3 py-2.5', !compact && 'sm:items-center')}>
      <div className="min-w-0">
        <label htmlFor={id} className="block cursor-pointer text-[13px] font-medium text-ink/90">
          {label}
        </label>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onChange={onChange} label={label} />
    </div>
  );
}
