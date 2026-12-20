export const CHART_COLORS = {
  accent: '#00D4FF',
  azure: '#3B82F6',
  danger: '#EF4444',
  success: '#22C55E',
  warn: '#F59E0B',
  muted: '#94A3B8',
  grid: 'rgba(148, 163, 184, 0.10)',
};

const tick = { fill: '#94A3B8', fontSize: 11 };

export const xAxisProps = {
  tick,
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
} as const;

export const yAxisProps = {
  tick,
  tickLine: false,
  axisLine: false,
  width: 36,
} as const;

export const gridProps = {
  stroke: CHART_COLORS.grid,
  strokeDasharray: '3 3',
  vertical: false,
} as const;

export const tooltipProps = {
  contentStyle: {
    background: '#0B1220',
    border: '1px solid #2A3D5A',
    borderRadius: 8,
    fontSize: 12,
    color: '#F1F5F9',
    boxShadow: '0 12px 30px -10px rgba(0, 0, 0, 0.7)',
  },
  labelStyle: { color: '#94A3B8', fontSize: 11, marginBottom: 4 },
  itemStyle: { padding: 0 },
  cursor: { stroke: 'rgba(148, 163, 184, 0.25)', strokeWidth: 1 },
} as const;
