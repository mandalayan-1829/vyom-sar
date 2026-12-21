import type { ReactNode } from 'react';
import type { Tone } from '../../types';

const strokeTone: Record<Tone, string> = {
  accent: '#00D4FF',
  azure: '#3B82F6',
  danger: '#EF4444',
  success: '#22C55E',
  warn: '#F59E0B',
  muted: '#94A3B8',
};

interface RadialGaugeProps {
  value: number;
  size?: number;
  stroke?: number;
  tone?: Tone;
  label?: ReactNode;
  sublabel?: ReactNode;
  ariaLabel?: string;
}

/** Circular percentage gauge. */
export function RadialGauge({ value, size = 132, stroke = 10, tone = 'accent', label, sublabel, ariaLabel }: RadialGaugeProps) {
  const pct = Math.max(0, Math.min(100, value));
  const r = (100 - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const dash = (pct / 100) * circumference;
  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label={ariaLabel ?? `${Math.round(pct)} percent`}>
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth={stroke} />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={strokeTone[tone]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference - dash}`}
          style={{ transition: 'stroke-dasharray 600ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {label}
        {sublabel}
      </div>
    </div>
  );
}
