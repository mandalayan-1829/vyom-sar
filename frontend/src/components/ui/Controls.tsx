import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Tone } from '../../types';
import { cn } from '../../utils/cn';

/* ----------------------------- Tone bar ----------------------------- */

const barTone: Record<Tone, string> = {
  accent: 'bg-accent',
  azure: 'bg-azure',
  danger: 'bg-danger',
  success: 'bg-success',
  warn: 'bg-warn',
  muted: 'bg-muted',
};

export function ProgressBar({ value, tone = 'accent', className, label }: { value: number; tone?: Tone; className?: string; label?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label}
    >
      <div className={cn('h-full rounded-full transition-[width] duration-500', barTone[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ---------------------------- Toggle chip --------------------------- */

export function ToggleChip({
  active,
  onClick,
  children,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium leading-4 transition-colors',
        active ? 'border-accent/40 bg-accent/10 text-accent' : 'border-line bg-transparent text-muted hover:border-line-2 hover:text-ink',
      )}
    >
      <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-accent' : 'bg-muted/50')} />
      {children}
    </button>
  );
}

/* ------------------------------ Switch ------------------------------ */

export function Switch({
  checked,
  onChange,
  label,
  id,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'border-accent/50 bg-accent/30' : 'border-line-2 bg-white/[0.05]',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'inline-block h-3.5 w-3.5 rounded-full shadow transition-transform',
          checked ? 'translate-x-[18px] bg-accent' : 'translate-x-[2px] bg-muted',
        )}
      />
    </button>
  );
}

/* --------------------------- Segmented control ---------------------- */

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  disabled = false,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn('inline-flex rounded-md border border-line bg-deep p-0.5', disabled && 'opacity-50', className)}
    >
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          type="button"
          aria-pressed={opt.value === value}
          disabled={disabled}
          onClick={() => onChange(opt.value)}
          className={cn(
            'rounded px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed',
            opt.value === value ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink disabled:hover:text-muted',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* --------------------------- Key/value rows ------------------------- */

export function KeyValue({ label, children, mono = false, className }: { label: string; children: ReactNode; mono?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3 py-1.5', className)}>
      <dt className="shrink-0 text-xs text-muted">{label}</dt>
      <dd className={cn('min-w-0 text-right text-sm text-ink', mono && 'font-mono text-[13px] tnum')}>{children}</dd>
    </div>
  );
}

export function DataList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn('divide-y divide-white/[0.05]', className)}>{children}</dl>;
}

/* ------------------------------ Notice ------------------------------ */

export function Notice({
  tone = 'warn',
  icon: Icon,
  title,
  children,
  className,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const styles: Record<Tone, string> = {
    accent: 'border-accent/25 bg-accent/[0.06] text-accent',
    azure: 'border-azure/30 bg-azure/[0.07] text-azure',
    danger: 'border-danger/30 bg-danger/[0.07] text-danger',
    success: 'border-success/30 bg-success/[0.07] text-success',
    warn: 'border-warn/30 bg-warn/[0.07] text-warn',
    muted: 'border-line bg-white/[0.03] text-muted',
  };
  return (
    <div className={cn('flex items-start gap-2.5 rounded-lg border px-3.5 py-3', styles[tone], className)}>
      {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
      <div className="min-w-0 text-xs leading-relaxed">
        {title && <p className="mb-0.5 text-[13px] font-semibold">{title}</p>}
        <div className="text-ink/85">{children}</div>
      </div>
    </div>
  );
}
