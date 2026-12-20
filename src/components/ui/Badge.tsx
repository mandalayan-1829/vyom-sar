import type { ReactNode } from 'react';
import type { Tone } from '../../types';
import { cn } from '../../utils/cn';

const toneStyles: Record<Tone, string> = {
  accent: 'border-accent/30 bg-accent/10 text-accent',
  azure: 'border-azure/40 bg-azure/10 text-azure',
  danger: 'border-danger/40 bg-danger/10 text-danger',
  success: 'border-success/40 bg-success/10 text-success',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  muted: 'border-line-2 bg-white/[0.04] text-muted',
};

const dotStyles: Record<Tone, string> = {
  accent: 'bg-accent',
  azure: 'bg-azure',
  danger: 'bg-danger',
  success: 'bg-success',
  warn: 'bg-warn',
  muted: 'bg-muted',
};

export function ToneDot({ tone = 'muted', pulse = false, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  return <span aria-hidden className={cn('inline-block h-1.5 w-1.5 shrink-0 rounded-full', dotStyles[tone], pulse && 'animate-blink', className)} />;
}

interface BadgeProps {
  tone?: Tone;
  children: ReactNode;
  dot?: boolean;
  pulse?: boolean;
  className?: string;
  title?: string;
}

export function Badge({ tone = 'muted', children, dot = false, pulse = false, className, title }: BadgeProps) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium leading-5',
        toneStyles[tone],
        className,
      )}
    >
      {dot && <ToneDot tone={tone} pulse={pulse} />}
      {children}
    </span>
  );
}
