import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  Gauge,
  Info,
  RadioTower,
  RotateCcw,
  SlidersHorizontal,
  Timer,
  TrendingDown,
  Zap,
} from 'lucide-react';
import type { BeaconEnergyState, EnergyComparisonMetrics, EnergyConfig, SarSnapshot } from '../types';
import { useApp } from '../context/AppContext';
import { cn } from '../utils/cn';
import { formatNumber, utcTime } from '../utils/format';
import {
  DEFAULT_ENERGY_CONFIG,
  ENERGY_ASSUMPTIONS,
  ENERGY_POLICY_LABELS,
  energyPolicyTone,
  energyStateFor,
  estimateComponentBreakdown,
  observationGapStats,
} from '../utils/energy';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue, Notice, ProgressBar, Segmented, Switch } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import {
  ActualBatteryDischargeChart,
  EnergyComparisonChart,
  UncertaintyComparisonChart,
} from '../components/charts/PowerCharts';
import { RadialGauge } from '../components/charts/RadialGauge';

export default function PowerAnalytics() {
  return (
    <SnapshotGate title="Power Analytics">
      {(snapshot) => <PowerAnalyticsContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function formatSeconds(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value < 60) return `${Math.round(value)} s`;
  if (value < 3600) return `${Math.floor(value / 60)} min ${Math.round(value % 60)} s`;
  return `${formatNumber(value / 3600, 1)} h`;
}

function formatHours(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value <= 0) return '0 h';
  if (value < 1) return `${Math.round(value * 60)} min`;
  if (value < 48) return `${formatNumber(value, 1)} h`;
  return `${formatNumber(value / 24, 1)} days`;
}

function metricOrDash(value: string): string {
  return value || '—';
}

function PowerAnalyticsContent({ snapshot }: { snapshot: SarSnapshot }) {
  const { updateEnergyConfig, resetEnergyConfig, serviceMode } = useApp();
  const energy = snapshot.energy;
  const config = energy?.config ?? DEFAULT_ENERGY_CONFIG;
  const states = energy?.states ?? [];
  const fallbackBeacon = snapshot.beacons.find((b) => b.id === snapshot.power.beaconId) ?? snapshot.beacons[0];
  const [selectedBeaconId, setSelectedBeaconId] = useState<string>(fallbackBeacon?.id ?? '');
  const [draft, setDraft] = useState<EnergyConfig>(config);
  const configKey = JSON.stringify(config);
  const live = serviceMode === 'live';

  useEffect(() => {
    setDraft(config);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  const beacon = snapshot.beacons.find((b) => b.id === selectedBeaconId) ?? fallbackBeacon;
  const state: BeaconEnergyState | undefined =
    energyStateFor(snapshot, beacon?.id) ?? states.find((s) => s.beaconId === beacon?.id) ?? states[0];
  const comparison = energy?.comparison;
  const vessel = snapshot.vessels.find((v) => v.id === beacon?.vesselId);

  const breakdown = useMemo(
    () => (state ? estimateComponentBreakdown(config, state) : []),
    [config, state],
  );
  const gapStats = useMemo(
    () =>
      observationGapStats(
        snapshot.observations ?? [],
        beacon?.vesselId ?? null,
        beacon?.id,
        Date.parse(snapshot.generatedAt) || Date.now(),
        config,
      ),
    [snapshot.observations, snapshot.generatedAt, beacon?.id, beacon?.vesselId, config],
  );

  if (!energy || !beacon || !state || !comparison) {
    return (
      <>
        <PageHeader
          title="Power Analytics"
          description="Adaptive energy management and power model for simulated distress beacons."
          actions={<Badge tone="warn" dot pulse>Model estimates · not measured</Badge>}
        />
        <Notice tone="warn" icon={Info} title="Energy model not available">
          This snapshot does not include Phase 4 energy state. Phase 4 energy management runs in simulated mode.
        </Notice>
      </>
    );
  }

  const batteryTone = state.batteryPercent >= 50 ? 'accent' : state.batteryPercent >= config.lowBatteryThresholdPercent ? 'warn' : 'danger';
  const policyTone = energyPolicyTone(state.policy);
  const lowBattery = state.batteryPercent <= config.lowBatteryThresholdPercent;
  const usedMah = Math.max(0, state.usableCapacityMah - state.remainingMah);
  const usedPct = 100 - state.batteryPercent;
  const dirty = JSON.stringify(draft) !== configKey;
  const scheduleDutyBar = state.transmitting
    ? Math.max(1.5, Math.min(100, ((config.rfBurstDurationMs / 1000) / Math.max(1, state.txIntervalSec)) * 100))
    : 0;
  const baseline = comparison.baseline;
  const adaptive = comparison.adaptive;
  const savings = comparison.energySavingsPercent;
  const dischargeSeries = state.batteryHistory.map((p) => ({
    label: utcTime(p.timestamp),
    percent: p.percent,
  }));
  const timelineRows = state.timeline.slice(0, 14);

  const patchDraft = (patch: Partial<EnergyConfig>) => setDraft((prev) => ({ ...prev, ...patch }));
  const applyDraft = () => {
    if (live) return;
    updateEnergyConfig(draft);
  };
  const resetDraft = () => {
    if (live) return;
    resetEnergyConfig();
  };

  return (
    <>
      <PageHeader
        title="Power Analytics"
        description={
          live
            ? 'Power and energy values in this page come from the live backend snapshot when provided. Local simulation assumptions and energy controls are disabled in live mode.'
            : 'Transparent, configurable power model and adaptive energy management for simulated beacons. All component currents, battery values and retention assumptions are simulation assumptions, not hardware measurements.'
        }
        actions={
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <span className="overline text-[10px]">Selected beacon</span>
            <Segmented<string>
              ariaLabel="Select beacon for power analytics"
              options={snapshot.beacons.map((b) => ({ value: b.id, label: `${b.shortId} · ${b.kind}` }))}
              value={beacon.id}
              onChange={setSelectedBeaconId}
            />
          </div>
        }
      />

      <Notice
        tone="warn"
        icon={Info}
        title={live ? 'Live backend values · not verified as measured hardware data' : 'Simulation assumptions only · not measured hardware'}
        className="mb-4"
      >
        {live
          ? 'Energy telemetry, policy text and labels are supplied by the configured backend snapshot. This frontend does not verify them as measured hardware values.'
          : energy.modelNotice}{' '}
        Selected beacon: <span className="font-mono text-[11px] text-ink/80">{beacon.id}</span>
        {vessel ? ` · ${vessel.name}` : ' · test beacon'}. Policy mode:{' '}
        <span className="font-mono text-[11px] text-ink/80">{config.policyMode}</span>.
      </Notice>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Battery state of charge"
          value={`${Math.round(state.batteryPercent)}%`}
          icon={batteryTone === 'danger' ? BatteryLow : batteryTone === 'warn' ? BatteryCharging : BatteryFull}
          tone={batteryTone}
          hint={`${formatNumber(state.remainingMah, 0)} of ${formatNumber(state.usableCapacityMah, 0)} usable mAh · ${config.batteryCapacityMah} mAh rated · ${config.batteryVoltageV} V · ${config.usableCapacityPercent}% usable`}
          footer={<ProgressBar value={state.batteryPercent} tone={batteryTone} label={`${beacon.id} simulated state of charge`} />}
        />
        <StatCard
          label="Current operating policy"
          value={<span className="text-lg">{ENERGY_POLICY_LABELS[state.policy]}</span>}
          icon={SlidersHorizontal}
          tone={policyTone}
          status={{
            label: state.overrideActive
              ? 'Emergency override active'
              : state.depleted
                ? 'Battery depleted'
                : state.transmitting
                  ? `Transmitting · ${state.txIntervalSec} s`
                  : 'Transmission paused',
            tone: state.overrideActive ? 'danger' : state.depleted ? 'danger' : state.transmitting ? 'success' : 'muted',
            pulse: state.transmitting && !state.depleted,
          }}
          hint={`${config.policyMode === 'fixed' ? 'Fixed-interval policy selected' : 'Adaptive controller active'} · ${state.policySwitches} policy switch(es) · dwell floor ${config.minPolicyDwellSec} s`}
        />
        <StatCard
          label="Estimated operating time"
          value={state.estimatedRemainingHours == null ? '—' : Math.round(state.estimatedRemainingHours)}
          unit="h (estimate)"
          icon={Timer}
          tone="success"
          hint={`Estimated from remaining usable charge ÷ current schedule average current (${formatNumber(state.averageCurrentMa, 2)} mA). Estimate only, not actual runtime.`}
        />
        <StatCard
          label="Transmission schedule"
          value={state.transmitting ? state.txIntervalSec : '—'}
          unit={state.transmitting ? 's interval' : 'paused'}
          icon={RadioTower}
          tone="azure"
          hint={`GNSS every ${state.gnssEnabled ? `${state.gnssSamplingIntervalSec} s` : 'off'} · next TX in ${state.transmitting ? `${Math.round(state.nextTransmissionSec)} s` : '—'} · instantaneous ${formatNumber(state.instantaneousPowerMw, 1)} mW`}
        />
      </div>

      {lowBattery && (
        <Notice tone="danger" icon={AlertTriangle} title="Low-battery warning" className="mt-4">
          {beacon.id} state of charge is {formatNumber(state.batteryPercent, 1)}%. Low-battery threshold is{' '}
          {config.lowBatteryThresholdPercent}%. The controller uses low-battery conservation inside safety bounds and never fully
          suppresses urgent transmissions.
        </Notice>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        <div className="min-w-0 space-y-4 xl:col-span-7">
          <Panel
            title="Policy decision and explanation"
            subtitle={`${beacon.id} · ${state.policyLabel}`}
            icon={SlidersHorizontal}
            actions={
              <>
                <Badge tone={policyTone} dot pulse={state.transmitting && !state.depleted}>
                  {ENERGY_POLICY_LABELS[state.policy]}
                </Badge>
                {state.overrideActive && <Badge tone="danger">OVERRIDE</Badge>}
              </>
            }
          >
            <p className="rounded-md border border-line bg-deep px-3 py-2.5 text-xs leading-relaxed text-ink/90">
              {state.policyExplanation}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-deep/60 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink">Emergency override</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                  Prioritise distress detection and localisation with the configured minimum transmission and GNSS intervals. Urgent
                  transmissions are not reduced for energy saving. Ignored in test mode and after resolution.
                </p>
              </div>
              <Switch
                checked={config.emergencyOverride}
                onChange={(value) => {
                  if (!live) updateEnergyConfig({ emergencyOverride: value });
                }}
                label="Emergency override"
                disabled={live}
              />
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <DataList>
                <KeyValue label="Transmission interval" mono>
                  {state.transmitting ? `${state.txIntervalSec} s` : 'Off (standby / resolved)'}
                </KeyValue>
                <KeyValue label="GNSS sampling interval" mono>
                  {state.gnssEnabled ? `${state.gnssSamplingIntervalSec} s` : 'Off'}
                </KeyValue>
                <KeyValue label="Next scheduled transmission" mono>
                  {state.transmitting ? `in ${Math.round(state.nextTransmissionSec)} s` : '—'}
                </KeyValue>
                <KeyValue label="Next GNSS sample" mono>
                  {state.gnssEnabled ? `in ${Math.round(state.nextGnssSampleSec)} s` : '—'}
                </KeyValue>
              </DataList>
              <DataList>
                <KeyValue label="Safety bounds · TX" mono>
                  {config.minTxIntervalSec}–{config.maxTxIntervalSec} s
                </KeyValue>
                <KeyValue label="Safety bounds · GNSS" mono>
                  {config.minGnssIntervalSec}–{config.maxGnssIntervalSec} s
                </KeyValue>
                <KeyValue label="Policy held since" mono>
                  {utcTime(state.policySince)} UTC
                </KeyValue>
                <KeyValue label="Feedback channel" mono>
                  {state.feedbackActive ? 'Hypothetical · active' : 'Off · beacon-local policy'}
                </KeyValue>
              </DataList>
            </div>
          </Panel>

          <Panel
            title="Component-level energy breakdown"
            subtitle="Average contribution for the current policy schedule · simulation assumptions"
            icon={Zap}
            bodyClassName="p-0"
            actions={<Badge tone="warn">Model estimate</Badge>}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Component</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Assumed current</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Duty cycle</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Avg current</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Energy / day</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {breakdown.map((row) => (
                    <tr key={row.key} className="align-top">
                      <td className="px-4 py-2.5 sm:px-5">
                        <p className="text-[13px] font-medium text-ink">{row.label}</p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{row.assumption}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(row.currentMa, 2)} mA</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(row.dutyPercent, 2)}%</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(row.averageCurrentMa, 3)} mA</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums sm:px-5">{formatNumber(row.energyWhPerDay, 3)} Wh</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 border-t border-white/[0.06] p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
              <MetricTile label="Instantaneous power" value={`${formatNumber(state.instantaneousPowerMw, 2)} mW`} />
              <MetricTile label="Average current" value={`${formatNumber(state.averageCurrentMa, 2)} mA`} />
              <MetricTile label="Average power" value={`${formatNumber(state.averagePowerMw, 2)} mW`} />
              <MetricTile
                label="Cumulative energy"
                value={`${formatNumber(state.cumulativeEnergyWh, 4)} Wh`}
                hint={`${formatNumber(state.cumulativeChargeMah, 3)} mAh used · ${formatNumber(state.energyPerObservationWh ?? 0, 5)} Wh per received observation`}
              />
            </div>
          </Panel>

          <Panel
            title="Fixed versus adaptive energy comparison"
            subtitle={`Matched comparison model · ${comparison.durationHours} h · same battery, hardware assumptions and initial conditions`}
            icon={TrendingDown}
            actions={
              <Badge tone={savings == null ? 'muted' : savings > 0 ? 'success' : 'warn'}>
                {savings == null ? 'Savings —' : `Energy savings ${formatNumber(savings, 1)}%`}
              </Badge>
            }
          >
            <EnergyComparisonChart data={comparison.series} heightClass="h-56" />
            <div className="mt-3 overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-deep/60 text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="px-4 py-2.5 font-medium">Metric</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Fixed baseline</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">VYOM-SAR adaptive</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium">Trade-off</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {comparisonRows(baseline, adaptive).map((row) => (
                    <tr key={row.label} className="align-top">
                      <td className="px-4 py-2.5 text-[13px] text-ink/90">{row.label}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{row.baseline}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-accent">{row.adaptive}</td>
                      <td className="px-4 py-2.5 text-right text-[11px] text-muted">{row.tradeoff}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5 text-[11px] leading-relaxed text-muted">
              {comparison.notice} Energy savings = (baseline energy − adaptive energy) ÷ baseline energy × 100. Savings are shown only
              together with the localisation and responsiveness trade-offs below.
            </p>
          </Panel>

          <Panel
            title="Observation performance and trade-offs"
            subtitle="Successfully received observations, update gaps and position uncertainty"
            icon={Gauge}
            actions={<Badge tone="warn">Synthetic uncertainty</Badge>}
          >
            <UncertaintyComparisonChart data={comparison.series} heightClass="h-52" />
            <div className="mt-3 overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-deep/60 text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="px-4 py-2.5 font-medium">Observation metric</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Fixed baseline</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">VYOM-SAR adaptive</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium">Trade-off</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {observationRows(baseline, adaptive).map((row) => (
                    <tr key={row.label}>
                      <td className="px-4 py-2.5 text-[13px] text-ink/90">{row.label}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{row.baseline}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-accent">{row.adaptive}</td>
                      <td className="px-4 py-2.5 text-right text-[11px] text-muted">{row.tradeoff}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <div className="rounded-md border border-line bg-deep px-3 py-2.5">
                <p className="overline text-[10px]">Selected beacon · actual observation gaps</p>
                <DataList className="mt-1">
                  <KeyValue label="Observations received" mono>{gapStats.count}</KeyValue>
                  <KeyValue label="Mean observation interval" mono>{formatSeconds(gapStats.meanIntervalSec)}</KeyValue>
                  <KeyValue label="Maximum observation gap" mono>{formatSeconds(gapStats.maxGapSec)}</KeyValue>
                  <KeyValue label="Time since last observation" mono>{formatSeconds(gapStats.currentGapSec)}</KeyValue>
                  <KeyValue label="Uncertainty from current gap" mono>± {formatNumber(gapStats.estimatedUncertaintyKm, 2)} km (synthetic)</KeyValue>
                </DataList>
              </div>
              <div className="rounded-md border border-line bg-deep px-3 py-2.5">
                <p className="overline text-[10px]">Selected beacon · transmission and observation counts</p>
                <DataList className="mt-1">
                  <KeyValue label="Transmitted bursts" mono>{state.transmissions}</KeyValue>
                  <KeyValue label="Successfully received observations" mono>{state.observationsReceived}</KeyValue>
                  <KeyValue label="GNSS samples" mono>{state.gnssSamples}</KeyValue>
                  <KeyValue label="Last transmission" mono>{state.lastTransmissionAt ? `${utcTime(state.lastTransmissionAt)} UTC` : '—'}</KeyValue>
                  <KeyValue label="Last received observation" mono>{state.lastObservationAt ? `${utcTime(state.lastObservationAt)} UTC` : '—'}</KeyValue>
                  <KeyValue label="Energy per received observation" mono>
                    {state.energyPerObservationWh == null ? '—' : `${formatNumber(state.energyPerObservationWh, 5)} Wh`}
                  </KeyValue>
                </DataList>
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
              A longer adaptive transmission interval reduces energy use but can increase the observation gap and position uncertainty.
              Reception probability is synthetic. Without the hypothetical feedback channel, the beacon does not know whether the ground
              received a burst and uses only local information.
            </p>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4 xl:col-span-5">
          <Panel
            title="Battery discharge · actual simulation state"
            subtitle={`${beacon.shortId} · ${beacon.kind} · actual simulated state history`}
            icon={BatteryCharging}
            actions={<Badge tone="warn">ESTIMATED MODEL</Badge>}
          >
            <div className="flex flex-wrap items-center gap-5">
              <RadialGauge
                value={state.batteryPercent}
                size={124}
                tone={batteryTone}
                ariaLabel={`Simulated battery state of charge ${Math.round(state.batteryPercent)} percent`}
                label={<span className="font-mono text-2xl font-semibold tabular-nums text-ink">{Math.round(state.batteryPercent)}%</span>}
                sublabel={<span className="overline text-[9px]">simulated</span>}
              />
              <DataList className="min-w-[180px] flex-1">
                <KeyValue label="Remaining usable charge" mono>{formatNumber(state.remainingMah, 1)} mAh</KeyValue>
                <KeyValue label="Usable capacity" mono>{formatNumber(state.usableCapacityMah, 0)} mAh ({config.usableCapacityPercent}%)</KeyValue>
                <KeyValue label="Charge used" mono>{formatNumber(usedMah, 1)} mAh ({formatNumber(usedPct, 1)}%)</KeyValue>
                <KeyValue label="Estimated operating time" mono>{formatHours(state.estimatedRemainingHours)}</KeyValue>
                <KeyValue label="Depleted" mono>{state.depleted ? 'Yes · 0%' : 'No'}</KeyValue>
              </DataList>
            </div>
            <div className="mt-3">
              <ActualBatteryDischargeChart data={dischargeSeries} heightClass="h-48" />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted/80">
              Estimated operating time uses remaining usable charge ÷ average current of the active schedule. It is not a measured runtime.
              Actual simulated remaining capacity is shown as state of charge and remaining mAh.
            </p>
          </Panel>

          <Panel
            title="Transmission and sleep timeline"
            subtitle={`${beacon.id} · schedule cycle and recent actual simulator events`}
            icon={Activity}
            actions={<Badge tone="muted">{state.timeline.length} events</Badge>}
          >
            <p className="overline text-[10px]">Current cycle · scheduled activity</p>
            <div
              className="mt-2 flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06]"
              role="img"
              aria-label={`Scheduled transmission duty ${formatNumber(scheduleDutyBar, 2)} percent, sleep ${formatNumber(100 - scheduleDutyBar, 2)} percent`}
            >
              <div className="h-full min-w-[3px] bg-accent" style={{ width: `${scheduleDutyBar}%` }} />
              <div className="h-full flex-1 bg-azure/30" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
              <span>
                <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-accent" aria-hidden />
                TX burst {config.rfBurstDurationMs} ms
              </span>
              <span>
                <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-azure/50" aria-hidden />
                Sleep / GNSS schedule
              </span>
              <span className="font-mono">
                TX {state.transmitting ? `${state.txIntervalSec} s` : 'off'} · GNSS {state.gnssEnabled ? `${state.gnssSamplingIntervalSec} s` : 'off'}
              </span>
            </div>
            {timelineRows.length === 0 ? (
              <p className="mt-3 rounded-md border border-line bg-deep px-3 py-3 text-xs text-muted">
                No simulator events yet for this beacon. Resume the simulation to see transmission, reception, GNSS and policy events.
              </p>
            ) : (
              <ol className="mt-3 max-h-[340px] space-y-0 overflow-y-auto pr-1" aria-live="polite">
                {timelineRows.map((event) => (
                  <li key={event.id} className="flex gap-2.5 border-b border-white/[0.05] py-2 last:border-0">
                    <span className="w-14 shrink-0 pt-0.5 font-mono text-[11px] tabular-nums text-muted">{utcTime(event.timestamp)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          tone={
                            event.kind === 'received'
                              ? 'success'
                              : event.kind === 'tx'
                                ? 'accent'
                                : event.kind === 'policy' || event.kind === 'override'
                                  ? 'warn'
                                  : event.kind === 'depleted'
                                    ? 'danger'
                                    : 'muted'
                          }
                          className="px-1.5 py-0 text-[10px] leading-4"
                        >
                          {event.kind}
                        </Badge>
                        <span className="text-xs font-medium text-ink/90">{event.label}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{event.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel
            title="Configurable power parameters"
            subtitle={`${beacon.id} · change assumptions and apply · simulation only`}
            icon={SlidersHorizontal}
            actions={<Badge tone={dirty ? 'warn' : 'muted'}>{dirty ? 'Unsaved changes' : 'Up to date'}</Badge>}
          >
            <div className="mb-3">
              <p className="label">Policy mode</p>
              <Segmented<'fixed' | 'adaptive'>
                ariaLabel="Policy mode"
                options={[
                  { value: 'adaptive', label: 'Adaptive controller' },
                  { value: 'fixed', label: 'Fixed-interval baseline' },
                ]}
                value={draft.policyMode}
                onChange={(value) => patchDraft({ policyMode: value })}
              />
              <p className="mt-1 text-[11px] text-muted">Fixed mode uses constant intervals. Adaptive mode selects intervals within safety bounds.</p>
            </div>

            <fieldset className="space-y-3">
              <legend className="overline text-[10px] text-accent">Battery assumptions</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberField id="en-capacity" label="Battery capacity" unit="mAh" value={draft.batteryCapacityMah} step={100} onChange={(v) => patchDraft({ batteryCapacityMah: v })} />
                <NumberField id="en-voltage" label="Battery voltage" unit="V" value={draft.batteryVoltageV} step={0.1} onChange={(v) => patchDraft({ batteryVoltageV: v })} />
                <NumberField id="en-usable" label="Usable capacity" unit="%" value={draft.usableCapacityPercent} step={1} onChange={(v) => patchDraft({ usableCapacityPercent: v })} />
              </div>
            </fieldset>

            <fieldset className="mt-4 space-y-3 border-t border-white/[0.06] pt-4">
              <legend className="overline text-[10px] text-azure">Component current assumptions</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberField id="en-mcu-active" label="MCU active" unit="mA" value={draft.mcuActiveMa} step={1} onChange={(v) => patchDraft({ mcuActiveMa: v })} />
                <NumberField id="en-mcu-sleep" label="MCU sleep" unit="mA" value={draft.mcuSleepMa} step={0.05} onChange={(v) => patchDraft({ mcuSleepMa: v })} />
                <NumberField id="en-standby" label="Standby electronics" unit="mA" value={draft.standbyElectronicsMa} step={0.05} onChange={(v) => patchDraft({ standbyElectronicsMa: v })} />
                <NumberField id="en-gnss-acq" label="GNSS acquisition" unit="mA" value={draft.gnssAcquisitionMa} step={1} onChange={(v) => patchDraft({ gnssAcquisitionMa: v })} />
                <NumberField id="en-gnss-track" label="GNSS tracking" unit="mA" value={draft.gnssTrackingMa} step={1} onChange={(v) => patchDraft({ gnssTrackingMa: v })} />
                <NumberField id="en-rf" label="RF transmission" unit="mA" value={draft.rfTransmitMa} step={10} onChange={(v) => patchDraft({ rfTransmitMa: v })} />
                <NumberField id="en-rx" label="Feedback receiver" unit="mA" value={draft.receiverCircuitMa} step={0.5} onChange={(v) => patchDraft({ receiverCircuitMa: v })} />
              </div>
            </fieldset>

            <fieldset className="mt-4 space-y-3 border-t border-white/[0.06] pt-4">
              <legend className="overline text-[10px] text-success">Durations and schedule</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberField id="en-burst" label="RF burst duration" unit="ms" value={draft.rfBurstDurationMs} step={10} onChange={(v) => patchDraft({ rfBurstDurationMs: v })} />
                <NumberField id="en-acq-dur" label="GNSS acquisition" unit="s" value={draft.gnssAcquisitionDurationSec} step={1} onChange={(v) => patchDraft({ gnssAcquisitionDurationSec: v })} />
                <NumberField id="en-track-dur" label="GNSS tracking" unit="s" value={draft.gnssTrackingDurationSec} step={1} onChange={(v) => patchDraft({ gnssTrackingDurationSec: v })} />
                <NumberField id="en-base-tx" label="Base TX interval" unit="s" value={draft.baseTxIntervalSec} step={10} onChange={(v) => patchDraft({ baseTxIntervalSec: v })} />
                <NumberField id="en-base-gnss" label="Base GNSS interval" unit="s" value={draft.baseGnssSamplingIntervalSec} step={5} onChange={(v) => patchDraft({ baseGnssSamplingIntervalSec: v })} />
                <NumberField id="en-feedback-window" label="Feedback window" unit="s" value={draft.feedbackWindowSec} step={1} onChange={(v) => patchDraft({ feedbackWindowSec: v })} />
              </div>
              <SwitchRow
                id="en-feedback"
                label="Hypothetical feedback channel"
                hint="Models a short acknowledgement receiver after each burst. It costs receiver current and lets the controller know reception and mission status."
                checked={draft.feedbackChannelEnabled}
                onChange={(v) => patchDraft({ feedbackChannelEnabled: v })}
              />
            </fieldset>

            <fieldset className="mt-4 space-y-3 border-t border-white/[0.06] pt-4">
              <legend className="overline text-[10px] text-warn">Safety bounds and controller limits</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberField id="en-min-tx" label="Min TX interval" unit="s" value={draft.minTxIntervalSec} step={5} onChange={(v) => patchDraft({ minTxIntervalSec: v })} />
                <NumberField id="en-max-tx" label="Max TX interval" unit="s" value={draft.maxTxIntervalSec} step={10} onChange={(v) => patchDraft({ maxTxIntervalSec: v })} />
                <NumberField id="en-min-gnss" label="Min GNSS interval" unit="s" value={draft.minGnssIntervalSec} step={5} onChange={(v) => patchDraft({ minGnssIntervalSec: v })} />
                <NumberField id="en-max-gnss" label="Max GNSS interval" unit="s" value={draft.maxGnssIntervalSec} step={10} onChange={(v) => patchDraft({ maxGnssIntervalSec: v })} />
                <NumberField id="en-dwell" label="Min policy dwell" unit="s" value={draft.minPolicyDwellSec} step={5} onChange={(v) => patchDraft({ minPolicyDwellSec: v })} />
                <NumberField id="en-low" label="Low battery threshold" unit="%" value={draft.lowBatteryThresholdPercent} step={1} onChange={(v) => patchDraft({ lowBatteryThresholdPercent: v })} />
                <NumberField id="en-critical" label="Critical battery threshold" unit="%" value={draft.criticalBatteryPercent} step={1} onChange={(v) => patchDraft({ criticalBatteryPercent: v })} />
                <NumberField id="en-rx-prob" label="Synthetic reception probability" unit="0–1" value={draft.receptionProbability} step={0.05} onChange={(v) => patchDraft({ receptionProbability: v })} />
                <NumberField id="en-growth" label="Uncertainty growth" unit="km/h" value={draft.uncertaintyGrowthKmPerHour} step={0.1} onChange={(v) => patchDraft({ uncertaintyGrowthKmPerHour: v })} />
                <NumberField id="en-comp-hours" label="Comparison duration" unit="h" value={draft.comparisonDurationHours} step={1} onChange={(v) => patchDraft({ comparisonDurationHours: v })} />
                <NumberField id="en-seed" label="Synthetic seed" unit="" value={draft.syntheticSeed} step={1} onChange={(v) => patchDraft({ syntheticSeed: v })} />
              </div>
            </fieldset>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
              <button type="button" className="btn btn-primary" onClick={applyDraft} disabled={live || !dirty}>
                Apply power parameters
              </button>
              <button type="button" className="btn btn-ghost" onClick={resetDraft} disabled={live}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                Reset to default parameters
              </button>
              {live && <Badge tone="warn">Live mode: local energy model controls are disabled.</Badge>}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              Invalid or out-of-range values are clamped safely on apply. All values are configurable simulation assumptions, not measured
              hardware specifications.
            </p>
          </Panel>
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        <Panel
          title="Equations and assumptions"
          subtitle="Transparent model documentation · simulation only"
          icon={Info}
          className="xl:col-span-7"
        >
          <ul className="space-y-1.5">
            {energy.equations.map((line) => (
              <li key={line} className="flex gap-2 text-xs leading-relaxed text-muted">
                <span aria-hidden className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent/70" />
                <span className="text-ink/85">{line}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel
          title="Limitations"
          subtitle="What this simulation does and does not claim"
          icon={AlertTriangle}
          className="xl:col-span-5"
        >
          <ul className="space-y-1.5">
            {ENERGY_ASSUMPTIONS.map((line) => (
              <li key={line} className="flex gap-2 text-xs leading-relaxed text-muted">
                <span aria-hidden className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-warn/70" />
                {line}
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-muted/70">
        Selected beacon {beacon.id} · {beacon.protocol}. Power figures are computed from a configurable synthetic model. They are not
        readings from real hardware and do not claim certified EPIRB or COSPAS-SARSAT compliance.
      </p>
    </>
  );
}

function comparisonRows(baseline: EnergyComparisonMetrics, adaptive: EnergyComparisonMetrics) {
  return [
    {
      label: 'Cumulative energy consumption',
      baseline: `${formatNumber(baseline.cumulativeEnergyWh, 4)} Wh`,
      adaptive: `${formatNumber(adaptive.cumulativeEnergyWh, 4)} Wh`,
      tradeoff: 'Lower is better for endurance',
    },
    {
      label: 'Remaining battery',
      baseline: `${formatNumber(baseline.remainingMah, 0)} mAh · ${formatNumber(baseline.remainingPercent, 1)}%`,
      adaptive: `${formatNumber(adaptive.remainingMah, 0)} mAh · ${formatNumber(adaptive.remainingPercent, 1)}%`,
      tradeoff: 'Actual simulated remaining capacity',
    },
    {
      label: 'Estimated battery lifetime',
      baseline: formatHours(baseline.estimatedLifetimeHours),
      adaptive: formatHours(adaptive.estimatedLifetimeHours),
      tradeoff: 'Estimate from model average current',
    },
    {
      label: 'Transmissions',
      baseline: String(baseline.transmissions),
      adaptive: String(adaptive.transmissions),
      tradeoff: 'Fewer bursts save energy',
    },
    {
      label: 'Successfully received observations',
      baseline: String(baseline.observations),
      adaptive: String(adaptive.observations),
      tradeoff: 'Matched synthetic reception per attempt',
    },
    {
      label: 'Observation update interval',
      baseline: metricOrDash(formatSeconds(baseline.meanObservationIntervalSec)),
      adaptive: metricOrDash(formatSeconds(adaptive.meanObservationIntervalSec)),
      tradeoff: 'Longer interval is less responsive',
    },
    {
      label: 'Maximum observation gap',
      baseline: metricOrDash(formatSeconds(baseline.maxObservationGapSec)),
      adaptive: metricOrDash(formatSeconds(adaptive.maxObservationGapSec)),
      tradeoff: 'Longer gap increases uncertainty',
    },
    {
      label: 'Detection / update latency',
      baseline: metricOrDash(formatSeconds(baseline.detectionLatencySec)),
      adaptive: metricOrDash(formatSeconds(adaptive.detectionLatencySec)),
      tradeoff: 'Time to first successful observation',
    },
    {
      label: 'Final position uncertainty',
      baseline: `± ${formatNumber(baseline.finalPositionUncertaintyKm, 2)} km`,
      adaptive: `± ${formatNumber(adaptive.finalPositionUncertaintyKm, 2)} km`,
      tradeoff: 'Synthetic gap-based uncertainty',
    },
  ];
}

function observationRows(baseline: EnergyComparisonMetrics, adaptive: EnergyComparisonMetrics) {
  return [
    {
      label: 'Successfully received observations',
      baseline: String(baseline.observations),
      adaptive: String(adaptive.observations),
      tradeoff: 'Adaptive may reduce update count',
    },
    {
      label: 'Transmissions vs received',
      baseline: `${baseline.transmissions} / ${baseline.observations}`,
      adaptive: `${adaptive.transmissions} / ${adaptive.observations}`,
      tradeoff: 'Transmitted bursts / received observations',
    },
    {
      label: 'Observation update interval',
      baseline: metricOrDash(formatSeconds(baseline.updateLatencySec)),
      adaptive: metricOrDash(formatSeconds(adaptive.updateLatencySec)),
      tradeoff: 'Mean time between observations',
    },
    {
      label: 'Maximum observation gap',
      baseline: metricOrDash(formatSeconds(baseline.maxObservationGapSec)),
      adaptive: metricOrDash(formatSeconds(adaptive.maxObservationGapSec)),
      tradeoff: 'Worst-case localisation gap',
    },
    {
      label: 'Detection latency (first fix)',
      baseline: metricOrDash(formatSeconds(baseline.detectionLatencySec)),
      adaptive: metricOrDash(formatSeconds(adaptive.detectionLatencySec)),
      tradeoff: 'Time until first successful observation',
    },
    {
      label: 'Mean position uncertainty',
      baseline: `± ${formatNumber(baseline.meanPositionUncertaintyKm, 2)} km`,
      adaptive: `± ${formatNumber(adaptive.meanPositionUncertaintyKm, 2)} km`,
      tradeoff: 'Synthetic gap-based uncertainty',
    },
    {
      label: 'Maximum position uncertainty',
      baseline: `± ${formatNumber(baseline.maxPositionUncertaintyKm, 2)} km`,
      adaptive: `± ${formatNumber(adaptive.maxPositionUncertaintyKm, 2)} km`,
      tradeoff: 'Peak uncertainty over comparison',
    },
    {
      label: 'Final operating policy',
      baseline: ENERGY_POLICY_LABELS[baseline.finalPolicy],
      adaptive: `${ENERGY_POLICY_LABELS[adaptive.finalPolicy]} (${adaptive.policyChanges} switch(es))`,
      tradeoff: 'Adaptive policy changes are counted',
    },
  ];
}

function MetricTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-line bg-deep px-3 py-2.5">
      <p className="overline text-[10px]">{label}</p>
      <p className="mt-1 font-mono text-[13px] font-medium tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-1 text-[11px] leading-snug text-muted">{hint}</p>}
    </div>
  );
}

function NumberField({
  id,
  label,
  unit,
  value,
  step,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  value: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[11px] font-medium text-muted">
        {label} {unit && <span className="text-muted/70">({unit})</span>}
      </label>
      <input
        id={id}
        type="number"
        step={step}
        className={cn('field font-mono text-xs')}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-line bg-deep/60 px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink/90">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

