import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { BatteryHourSample, PowerHourSample } from '../../types';
import { CHART_COLORS, gridProps, tooltipProps, xAxisProps, yAxisProps } from './chartTheme';

/** Cumulative estimated energy use over 24 h for three transmission modes (mAh). */
export function PowerConsumptionChart({ data, heightClass = 'h-60' }: { data: PowerHourSample[]; heightClass?: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <LegendSwatch color={CHART_COLORS.accent} label="Standard · 50 s" />
        <LegendSwatch color={CHART_COLORS.azure} label="Extended · 120 s" />
        <LegendSwatch color={CHART_COLORS.success} label="Power-save · 300 s" />
        <span className="text-muted/70">Continuous TX (1350 mA) is off-scale: about 1.9 h of life.</span>
      </div>
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="hour" {...xAxisProps} tickFormatter={(h: number) => `${h}h`} />
            <YAxis {...yAxisProps} width={42} tickFormatter={(v: number) => `${v}`} />
            <Tooltip {...tooltipProps} labelFormatter={(h) => `Hour +${String(h)}`} />
            <Line type="monotone" dataKey="standardMah" name="Standard 50 s (mAh)" stroke={CHART_COLORS.accent} strokeWidth={2.2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="extendedMah" name="Extended 120 s (mAh)" stroke={CHART_COLORS.azure} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="powerSaveMah" name="Power-save 300 s (mAh)" stroke={CHART_COLORS.success} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-right text-[10.5px] text-muted/70">Estimates from the synthetic power model · cumulative mAh</p>
    </div>
  );
}

/** Estimated remaining battery percentage over 7 days at the current TX interval. */
export function BatteryDepletionChart({ data, heightClass = 'h-52' }: { data: BatteryHourSample[]; heightClass?: string }) {
  return (
    <div className="min-w-0">
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="sar-battery-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART_COLORS.accent} stopOpacity={0.3} />
                <stop offset="100%" stopColor={CHART_COLORS.accent} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid {...gridProps} />
            <XAxis
              dataKey="hour"
              {...xAxisProps}
              ticks={[0, 24, 48, 72, 96, 120, 144, 168]}
              tickFormatter={(h: number) => (h === 0 ? 'Now' : `Day ${h / 24}`)}
            />
            <YAxis {...yAxisProps} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} width={44} />
            <Tooltip {...tooltipProps} labelFormatter={(h) => `Hour +${String(h)}`} />
            <Area
              type="monotone"
              dataKey="percent"
              name="Estimated battery (%)"
              stroke={CHART_COLORS.accent}
              strokeWidth={2.2}
              fill="url(#sar-battery-fill)"
              dot={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-right text-[10.5px] text-muted/70">Estimated depletion at current TX interval · not a measurement</p>
    </div>
  );
}

/** Actual simulated battery discharge of the selected beacon (percent over time). */
export function ActualBatteryDischargeChart({
  data,
  heightClass = 'h-56',
}: {
  data: { label: string; percent: number }[];
  heightClass?: string;
}) {
  return (
    <div className="min-w-0">
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="sar-battery-actual-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART_COLORS.success} stopOpacity={0.3} />
                <stop offset="100%" stopColor={CHART_COLORS.success} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...xAxisProps} minTickGap={24} />
            <YAxis {...yAxisProps} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} width={44} />
            <Tooltip {...tooltipProps} />
            <Area
              type="monotone"
              dataKey="percent"
              name="Simulated battery (%)"
              stroke={CHART_COLORS.success}
              strokeWidth={2.2}
              fill="url(#sar-battery-actual-fill)"
              dot={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-right text-[10.5px] text-muted/70">Actual simulation state history · model estimate, not a measurement</p>
    </div>
  );
}

/** Fixed versus adaptive battery state of charge from the comparison model. */
export function EnergyComparisonChart({
  data,
  heightClass = 'h-56',
}: {
  data: { hour: number; fixedPercent: number; adaptivePercent: number }[];
  heightClass?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <LegendSwatch color={CHART_COLORS.muted} label="Fixed interval baseline" />
        <LegendSwatch color={CHART_COLORS.accent} label="VYOM-SAR adaptive" />
      </div>
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="hour" {...xAxisProps} tickFormatter={(h: number) => `${h}h`} />
            <YAxis {...yAxisProps} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} width={44} />
            <Tooltip {...tooltipProps} labelFormatter={(h) => `Hour +${String(h)}`} />
            <Line type="monotone" dataKey="fixedPercent" name="Fixed baseline (%) " stroke={CHART_COLORS.muted} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="adaptivePercent" name="Adaptive (%) " stroke={CHART_COLORS.accent} strokeWidth={2.2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-right text-[10.5px] text-muted/70">Comparison model · same battery, hardware assumptions and duration</p>
    </div>
  );
}

/** Fixed versus adaptive position uncertainty from the comparison model. */
export function UncertaintyComparisonChart({
  data,
  heightClass = 'h-56',
}: {
  data: { hour: number; fixedUncertaintyKm: number; adaptiveUncertaintyKm: number }[];
  heightClass?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <LegendSwatch color={CHART_COLORS.muted} label="Fixed baseline uncertainty" />
        <LegendSwatch color={CHART_COLORS.warn} label="Adaptive uncertainty" />
      </div>
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="hour" {...xAxisProps} tickFormatter={(h: number) => `${h}h`} />
            <YAxis {...yAxisProps} width={42} tickFormatter={(v: number) => `${v} km`} />
            <Tooltip {...tooltipProps} labelFormatter={(h) => `Hour +${String(h)}`} />
            <Line type="monotone" dataKey="fixedUncertaintyKm" name="Fixed baseline (km)" stroke={CHART_COLORS.muted} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="adaptiveUncertaintyKm" name="Adaptive (km)" stroke={CHART_COLORS.warn} strokeWidth={2.2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-right text-[10.5px] text-muted/70">Synthetic uncertainty model from observation gaps · trade-off view</p>
    </div>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-block h-0.5 w-4 rounded" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}
