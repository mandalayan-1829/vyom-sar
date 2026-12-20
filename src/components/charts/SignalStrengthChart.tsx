import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { SignalStrengthSample } from '../../types';
import { CHART_COLORS, gridProps, tooltipProps, xAxisProps, yAxisProps } from './chartTheme';

interface SignalStrengthChartProps {
  data: SignalStrengthSample[];
  heightClass?: string;
}

/** RSSI and SNR during the last simulated satellite pass. */
export function SignalStrengthChart({ data, heightClass = 'h-56' }: SignalStrengthChartProps) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 rounded bg-accent" /> RSSI (dBm) · left axis
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 rounded bg-warn" /> SNR (dB) · right axis
        </span>
      </div>
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 4, left: -10, bottom: 0 }}>
            <defs>
              <linearGradient id="sar-rssi-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART_COLORS.accent} stopOpacity={0.28} />
                <stop offset="100%" stopColor={CHART_COLORS.accent} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="time" {...xAxisProps} minTickGap={34} interval="preserveStartEnd" fontSize={10} />
            <YAxis yAxisId="rssi" {...yAxisProps} domain={[-120, -96]} ticks={[-120, -112, -104, -96]} />
            <YAxis yAxisId="snr" orientation="right" {...yAxisProps} width={28} domain={[0, 16]} ticks={[0, 8, 16]} />
            <Tooltip {...tooltipProps} />
            <Area
              yAxisId="rssi"
              type="monotone"
              dataKey="rssiDbm"
              name="RSSI (dBm)"
              stroke={CHART_COLORS.accent}
              strokeWidth={2}
              fill="url(#sar-rssi-fill)"
              dot={false}
              activeDot={{ r: 3 }}
              isAnimationActive={false}
            />
            <Line
              yAxisId="snr"
              type="monotone"
              dataKey="snrDb"
              name="SNR (dB)"
              stroke={CHART_COLORS.warn}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
