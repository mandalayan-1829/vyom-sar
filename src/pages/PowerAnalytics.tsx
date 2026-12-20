import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  Clock,
  Info,
  RadioTower,
  Timer,
  TrendingDown,
  Zap,
} from 'lucide-react';
import type { Beacon, PowerAnalytics as PowerAnalyticsModel, SarSnapshot } from '../types';
import { cn } from '../utils/cn';
import { formatDuration, formatNumber } from '../utils/format';
import { averageCurrentMa, POWER_MODEL } from '../utils/power';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue, Notice, ProgressBar } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { BatteryDepletionChart, PowerConsumptionChart } from '../components/charts/PowerCharts';
import { RadialGauge } from '../components/charts/RadialGauge';

export default function PowerAnalytics() {
  return (
    <SnapshotGate title="Power Analytics">
      {(snapshot) => <PowerAnalyticsContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function PowerAnalyticsContent({ snapshot }: { snapshot: SarSnapshot }) {
  const power: PowerAnalyticsModel = snapshot.power;
  const beacon = snapshot.beacons.find((b) => b.id === power.beaconId) ?? snapshot.beacons[0];
  const batteryTone = power.batteryPercent >= 50 ? 'accent' : power.batteryPercent >= 25 ? 'warn' : 'danger';
  const daysLeft = power.estimatedRemainingHours / 24;
  const burstsPerHour = 3600 / power.txIntervalSec;
  const energyPerBurstMah = (power.peakCurrentMa * power.activeModeSec) / 3600;
  const activeSharePct = power.dutyCyclePercent;
  const usedPct = 100 - power.batteryPercent;

  return (
    <>
      <PageHeader
        title="Power Analytics"
        description="Estimated battery level, power consumption and transmission modes of the primary emergency beacon (EPIRB-IND-04172). These values come from a synthetic power model. They help compare operating modes; they do not describe real hardware."
        actions={<Badge tone="warn" dot pulse>Model estimates · not measured</Badge>}
      />

      <Notice tone="warn" icon={Info} title="Estimated values only · no hardware measurements" className="mb-4">
        {power.measurementNotice} Source label: <span className="font-mono text-[11px] text-ink/80">{power.sourceLabel}</span>
      </Notice>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Emergency beacon battery level"
          value={`${Math.round(power.batteryPercent)}%`}
          icon={batteryTone === 'danger' ? BatteryLow : batteryTone === 'warn' ? BatteryCharging : BatteryFull}
          tone={batteryTone}
          hint={`${power.capacityMah} mAh · ${power.nominalVoltageV} V · ${power.chemistry}`}
          footer={<ProgressBar value={power.batteryPercent} tone={batteryTone} label="Estimated battery level" />}
        />
        <StatCard
          label="Estimated battery life remaining"
          value={power.estimatedRemainingHours}
          unit="h"
          icon={Timer}
          tone="success"
          hint={`≈ ${formatNumber(daysLeft, 1)} days at ${power.txIntervalSec} s interval · ${power.estimatedLifeAtFullHours} h from full (estimate)`}
        />
        <StatCard
          label="Average power draw"
          value={formatNumber(power.averageCurrentMa, 1)}
          unit="mA (est.)"
          icon={Zap}
          tone="warn"
          hint={`Peak ${power.peakCurrentMa} mA · TX peak power ${formatNumber(power.txPeakPowerW, 1)} W · sleep ${POWER_MODEL.sleepCurrentMa} mA`}
        />
        <StatCard
          label="Transmission interval"
          value={power.txIntervalSec}
          unit="s"
          icon={RadioTower}
          tone="azure"
          status={{ label: 'Active mode', tone: 'accent', pulse: true }}
          hint={`Burst ${power.burstDurationMs} ms · duty cycle ${formatNumber(power.dutyCyclePercent, 2)}% · ${formatNumber(burstsPerHour, 0)} bursts/hour`}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-7">
          <Panel
            title="Energy consumption by operating mode"
            subtitle="Cumulative estimated energy use over 24 hours"
            icon={TrendingDown}
            actions={<Badge tone="warn">ESTIMATED</Badge>}
          >
            <PowerConsumptionChart data={power.hourlySeries} heightClass="h-64" />
            <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5 text-[11px] leading-relaxed text-muted">
              At the current {power.txIntervalSec} s interval the beacon uses about {formatNumber(power.averageCurrentMa, 1)} mAh per hour, or{' '}
              {formatNumber(power.averageCurrentMa * 24, 0)} mAh per day. Long bursts and short intervals cost battery life quickly.
            </div>
          </Panel>
        </div>

        <div className="min-w-0 xl:col-span-5">
          <Panel
            title="Estimated battery depletion"
            subtitle={`From ${formatNumber(power.batteryPercent, 1)}% now · 7-day projection`}
            icon={BatteryCharging}
            actions={<Badge tone="warn">ESTIMATED</Badge>}
          >
            <div className="flex flex-wrap items-center gap-5">
              <RadialGauge
                value={power.batteryPercent}
                size={132}
                tone={batteryTone}
                ariaLabel={`Estimated battery level ${Math.round(power.batteryPercent)} percent`}
                label={<span className="font-mono text-2xl font-semibold tabular-nums text-ink">{Math.round(power.batteryPercent)}%</span>}
                sublabel={<span className="overline text-[9px]">estimated</span>}
              />
              <DataList className="min-w-[180px] flex-1">
                <KeyValue label="Energy used so far" mono>{power.energyUsedMah} mAh ({formatNumber(usedPct, 1)}%)</KeyValue>
                <KeyValue label="Energy remaining" mono>{Math.round(power.capacityMah - power.energyUsedMah)} mAh</KeyValue>
                <KeyValue label="Projected end of life" mono>
                  {daysLeft > 7 ? 'Beyond 7 days' : `≈ ${formatNumber(daysLeft, 1)} days from now`}
                </KeyValue>
                <KeyValue label="Rated capacity" mono>{power.capacityMah} mAh</KeyValue>
              </DataList>
            </div>
            <div className="mt-3">
              <BatteryDepletionChart data={power.batterySeries} heightClass="h-48" />
            </div>
          </Panel>
        </div>

        <div className="min-w-0 xl:col-span-7">
          <Panel
            title="Low-power operating mode comparison"
            subtitle="Same battery, different transmission schedules"
            icon={BatteryCharging}
            bodyClassName="p-0"
            actions={<Badge tone="muted">4 modes</Badge>}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Operating mode</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">TX interval</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Duty cycle</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Avg current</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Est. life from full</th>
                    <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Relative endurance (log scale)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {power.modeComparison.map((m) => {
                    const currentMode = m.txIntervalSec === power.txIntervalSec;
                    const life = m.estimatedLifeHours ?? 0;
                    const widthPct = Math.max(2, Math.min(100, (Math.log10(life + 1) / Math.log10(1201)) * 100));
                    const tone = m.key === 'continuous' ? 'bg-danger' : m.key === 'power-save' ? 'bg-success' : m.key === 'extended' ? 'bg-azure' : 'bg-accent';
                    return (
                      <tr key={m.key} className={cn('align-top', currentMode && 'bg-accent/[0.05]')}>
                        <td className="px-4 py-3 sm:px-5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-ink">{m.mode}</span>
                            {currentMode && <Badge tone="accent">Current</Badge>}
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{m.note}</p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{m.txIntervalSec === null ? 'Continuous' : `${m.txIntervalSec} s`}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(m.dutyCyclePercent, 2)}%</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(m.avgCurrentMa, 2)} mA</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <p className="font-mono text-xs tabular-nums text-ink">{life} h</p>
                          <p className="mt-0.5 text-[11px] text-muted">{life >= 48 ? `${formatNumber(life / 24, 1)} days` : `${formatNumber(life, 1)} h`}</p>
                        </td>
                        <td className="px-4 py-3 sm:px-5">
                          <div className="mt-1.5 h-1.5 w-full min-w-[90px] overflow-hidden rounded-full bg-white/[0.07]">
                            <div className={cn('h-full rounded-full', tone)} style={{ width: `${widthPct}%` }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-white/[0.06] px-4 py-3 text-[11px] leading-relaxed text-muted/80 sm:px-5">
              Estimated life = battery capacity ({power.capacityMah} mAh) ÷ average current of the mode. Shorter intervals raise the duty cycle and
              reduce endurance. All values are model estimates.
            </p>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4 xl:col-span-5">
          <Panel title="Active and sleep mode" subtitle={`Duty cycle per ${power.txIntervalSec} s transmission cycle`} icon={Clock}>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06]" role="img" aria-label={`Duty cycle: active ${formatNumber(activeSharePct, 2)} percent, sleep ${formatNumber(100 - activeSharePct, 2)} percent`}>
              <div className="h-full min-w-[6px] bg-accent" style={{ width: `${Math.max(activeSharePct, 1.5)}%` }} />
              <div className="h-full flex-1 bg-azure/40" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <ModeTile color="bg-accent" label="Active · transmitting" value={`${formatNumber(power.activeModeSec, 2)} s`} hint={`${power.burstDurationMs} ms burst at ${power.peakCurrentMa} mA`} />
              <ModeTile color="bg-azure/60" label="Sleep · standby" value={`${formatNumber(power.sleepModeSec, 2)} s`} hint="Receiver and GNSS idle" />
            </div>
            <DataList className="mt-3">
              <KeyValue label="Duty cycle" mono>{formatNumber(power.dutyCyclePercent, 2)}%</KeyValue>
              <KeyValue label="TX peak power (model)" mono>{formatNumber(power.txPeakPowerW, 1)} W</KeyValue>
              <KeyValue label="Peak current (model)" mono>{power.peakCurrentMa} mA</KeyValue>
              <KeyValue label="Energy per burst" mono>{formatNumber(energyPerBurstMah, 3)} mAh</KeyValue>
              <KeyValue label="Bursts per hour" mono>{formatNumber(burstsPerHour, 0)}</KeyValue>
              <KeyValue label="Sleep current (model)" mono>0.02 mA</KeyValue>
            </DataList>
            <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5 text-[11px] leading-relaxed text-muted">
              <span className="font-medium text-ink/90">Transmission cycle:</span> transmit {power.burstDurationMs} ms → sleep {formatNumber(power.sleepModeSec, 2)} s →
              repeat every {power.txIntervalSec} s while the beacon is active (distress or test mode). In standby the beacon only listens for the
              activation switch and draws a negligible current in this model.
            </div>
          </Panel>

          <Panel title="Beacon battery overview" subtitle="All beacons in the scenario · estimates" icon={BatteryCharging} bodyClassName="p-4 sm:p-5">
            <ul className="space-y-3">
              {snapshot.beacons.map((b: Beacon) => {
                const avg = averageCurrentMa(b.txIntervalSec, b.burstDurationMs);
                const hoursLeft = (b.batteryCapacityMah / avg) * (b.batteryPercent / 100);
                const tone = b.batteryPercent >= 50 ? 'accent' : b.batteryPercent >= 25 ? 'warn' : 'danger';
                const vessel = snapshot.vessels.find((v) => v.id === b.vesselId);
                return (
                  <li key={b.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-[13px] font-medium text-ink">
                        {vessel?.name ?? 'Test beacon'} <span className="font-mono text-[11px] font-normal text-muted">· {b.shortId}</span>
                      </p>
                      <span className={cn('shrink-0 font-mono text-xs font-semibold tabular-nums', tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-accent')}>
                        {Math.round(b.batteryPercent)}% · ~{formatDuration(hoursLeft * 3600)}
                      </span>
                    </div>
                    <ProgressBar value={b.batteryPercent} tone={tone} className="mt-1.5" label={`${b.id} estimated battery`} />
                    <p className="mt-1 text-[11px] text-muted">
                      {b.batteryCapacityMah} mAh · {b.txIntervalSec} s interval · {b.mode === 'test' ? 'test mode' : b.mode === 'active' ? 'active (transmitting)' : 'sleep'}
                    </p>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-muted/70">
        Primary beacon {beacon.id} · {beacon.protocol}. Power figures are computed from a synthetic model and are not readings from real hardware.
      </p>
    </>
  );
}

function ModeTile({ color, label, value, hint }: { color: string; label: string; value: string; hint: string }) {
  return (
    <div className="rounded-md border border-line bg-deep px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider text-muted">
        <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-sm', color)} />
        {label}
      </p>
      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 text-[11px] leading-snug text-muted">{hint}</p>
    </div>
  );
}
