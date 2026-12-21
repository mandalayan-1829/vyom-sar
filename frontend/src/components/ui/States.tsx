import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

/** Skeleton block used while data loads. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-white/[0.06]', className)} aria-hidden />;
}

/** Loading state for a whole page (no snapshot yet). */
export function PageLoading({ title }: { title?: string }) {
  return (
    <div className="space-y-5" role="status" aria-live="polite" aria-label={title ? `Loading ${title}` : 'Loading'}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-3 w-72 max-w-full" />
        </div>
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface space-y-3 p-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="surface space-y-3 p-5 xl:col-span-8">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-[320px] w-full" />
        </div>
        <div className="surface space-y-3 p-5 xl:col-span-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
      <p className="flex items-center gap-2 text-xs text-muted">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading simulated payload data…
      </p>
    </div>
  );
}

/** Error state with a retry action. */
export function PageError({ message, onRetry, title = 'Data link error' }: { message: string; onRetry?: () => void; title?: string }) {
  return (
    <div className="surface mx-auto mt-10 flex max-w-lg flex-col items-center gap-3 p-8 text-center" role="alert">
      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-danger/40 bg-danger/10 text-danger">
        <AlertTriangle className="h-5 w-5" aria-hidden />
      </span>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-sm leading-relaxed text-muted">{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-primary mt-2" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden />
          Retry connection
        </button>
      )}
    </div>
  );
}

/** Empty state for panels without data. */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  message,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  message?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line px-4 py-8 text-center', className)}>
      <Icon className="h-5 w-5 text-muted/70" aria-hidden />
      <p className="text-sm font-medium text-ink">{title}</p>
      {message && <p className="max-w-sm text-xs leading-relaxed text-muted">{message}</p>}
      {action}
    </div>
  );
}
