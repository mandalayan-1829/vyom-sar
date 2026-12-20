import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Tone } from '../../types';
import { cn } from '../../utils/cn';
import { ToneDot } from './Badge';

const iconTone: Record<Tone, string> = {
  accent: 'border-accent/25 bg-accent/10 text-accent',
  azure: 'border-azure/30 bg-azure/10 text-azure',
  danger: 'border-danger/30 bg-danger/10 text-danger',
  success: 'border-success/30 bg-success/10 text-success',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  muted: 'border-line-2 bg-white/[0.04] text-muted',
};

const statusText: Record<Tone, string> = {
  accent: 'text-accent',
  azure: 'text-azure',
  danger: 'text-danger',
  success: 'text-success',
  warn: 'text-warn',
  muted: 'text-muted',
};

interface StatCardProps {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  /** Short status line shown under the value, e.g. "ONLINE". */
  status?: { label: string; tone: Tone; pulse?: boolean };
  footer?: ReactNode;
  className?: string;
}

export function StatCard({ label, value, unit, hint, icon: Icon, tone = 'accent', status, footer, className }: StatCardProps) {
  return (
    <div className={cn('surface flex min-w-0 flex-col p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="overline pt-0.5">{label}</p>
        <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border', iconTone[tone])}>
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className={cn('tnum text-[26px] font-semibold leading-none tracking-tight', tone === 'danger' ? 'text-danger' : 'text-ink')}>
          {value}
        </span>
        {unit && <span className="text-xs font-medium text-muted">{unit}</span>}
      </div>
      {status && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium">
          <ToneDot tone={status.tone} pulse={status.pulse} />
          <span className={cn('uppercase tracking-wider', statusText[status.tone])}>{status.label}</span>
        </p>
      )}
      {hint && <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p>}
      {footer && <div className="mt-auto pt-3">{footer}</div>}
    </div>
  );
}
