import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bell, Clock, FlaskConical, Menu, RadioTower } from 'lucide-react';
import { findNavItem } from '../../config/navigation';
import { useApp } from '../../context/AppContext';
import { useUtcClock } from '../../hooks/useUtcClock';
import { cn } from '../../utils/cn';
import { relativeTime, severityTone, utcDay, utcTime } from '../../utils/format';
import { ToneDot } from '../ui/Badge';
import { BrandMark } from './BrandMark';

export function Topbar({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { snapshot, status, running, serviceMode, connection, markAllRead, markRead } = useApp();
  const location = useLocation();
  const now = useUtcClock();
  const [open, setOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  // Close the notification panel on route change or Escape.
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const nav = findNavItem(location.pathname);
  const notifications = snapshot?.notifications ?? [];
  const unread = notifications.filter((n) => !n.read).length;
  const receiver = snapshot?.receiver;
  const nominal = status === 'ready' && receiver?.status !== 'degraded';

  const liveState = connection.state;
  const liveTone: 'success' | 'warn' | 'danger' =
    liveState === 'connected' ? 'success' : liveState === 'connecting' || liveState === 'stale' ? 'warn' : 'danger';
  const liveLabel =
    liveState === 'connected'
      ? 'Live data'
      : liveState === 'stale'
        ? 'Live stale'
        : liveState === 'connecting'
          ? 'Live connecting'
          : liveState === 'error'
            ? 'Live error'
            : 'Live disconnected';
  const liveBadgeClass =
    liveTone === 'success'
      ? 'border-success/45 bg-success/10 text-success'
      : liveTone === 'warn'
        ? 'border-warn/45 bg-warn/10 text-warn'
        : 'border-danger/45 bg-danger/10 text-danger';

  const systemTone: 'danger' | 'warn' | 'success' =
    status === 'error' || (serviceMode === 'live' && liveState === 'error')
      ? 'danger'
      : status === 'loading' || (serviceMode === 'live' && liveState === 'connecting') || (serviceMode === 'live' && liveState === 'stale')
        ? 'warn'
        : serviceMode === 'live' && liveState !== 'connected'
          ? 'danger'
          : nominal
            ? 'success'
            : 'warn';
  const systemLabel =
    serviceMode === 'live'
      ? liveState === 'connected'
        ? 'Live backend feed'
        : liveState === 'stale'
          ? 'Live data stale'
          : liveState === 'connecting'
            ? 'Connecting to backend'
            : liveState === 'error'
              ? 'Live backend error'
              : 'Live backend disconnected'
      : status === 'error'
        ? 'Data link error'
        : status === 'loading'
          ? 'Connecting to replica'
          : 'All systems nominal';

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b border-white/[0.07] bg-abyss/90 px-3 backdrop-blur-md sm:gap-3 sm:px-4 lg:px-6">
      <button
        type="button"
        onClick={onOpenMenu}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line text-muted transition-colors hover:border-line-2 hover:text-ink lg:hidden"
        aria-label="Open navigation menu"
      >
        <Menu className="h-[18px] w-[18px]" aria-hidden />
      </button>

      {/* Compact brand for mobile / tablet */}
      <div className="flex min-w-0 items-center gap-2.5 lg:hidden">
        <BrandMark className="hidden h-8 w-8 sm:flex" />
        <div className="min-w-0">
          <p className="whitespace-nowrap text-[13px] font-bold leading-tight tracking-[0.07em] text-ink sm:tracking-[0.1em]">VYOM-SAR</p>
          <p className="hidden truncate text-[10px] text-muted sm:block">{nav?.label ?? 'LEO Maritime Search & Rescue'}</p>
        </div>
      </div>

      {/* Desktop context */}
      <div className="hidden min-w-0 lg:block">
        <p className="overline text-[10px] text-muted/70">LEO Satellite-Based Maritime Search &amp; Rescue System</p>
        <p className="mt-0.5 truncate text-sm font-semibold text-ink">{nav?.label ?? 'Mission Control'}</p>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        {/* Simulation mode indicator */}
        {serviceMode === 'simulated' ? (
          <span
            className="inline-flex items-center gap-1.5 rounded-md border border-warn/45 bg-warn/10 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-warn"
            title="Simulation mode: all telemetry comes from the ground-based payload replica."
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">Simulation mode</span>
            <span className="sm:hidden">Sim</span>
          </span>
        ) : (
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider',
              liveBadgeClass,
            )}
            title={`Backend REST + WebSocket feed. Not a direct satellite link. ${connection.message}`}
          >
            <RadioTower className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">{liveLabel}</span>
            <span className="sm:hidden">{liveLabel.replace('Live ', '')}</span>
          </span>
        )}

        {/* System status */}
        <span
          className="hidden items-center gap-2 rounded-md border border-line bg-deep px-2.5 py-1.5 text-xs text-muted md:inline-flex"
          title={systemLabel}
        >
          <ToneDot
            tone={systemTone}
            pulse={systemTone === 'success' ? running : false}
          />
          <span className="whitespace-nowrap font-medium text-ink/90">{systemLabel}</span>
        </span>

        {/* UTC clock */}
        <div
          className="flex items-center gap-2 rounded-md border border-line bg-deep px-2 py-1.5 sm:px-2.5"
          aria-label={`Current time ${utcTime(now)} UTC`}
        >
          <Clock className="hidden h-3.5 w-3.5 text-muted sm:block" aria-hidden />
          <div className="leading-none">
            <p className="font-mono text-[13px] font-medium tabular-nums text-ink sm:hidden">{utcTime(now).slice(0, 5)} UTC</p>
            <p className="hidden font-mono text-[13px] font-medium tabular-nums text-ink sm:block">
              {utcTime(now)} <span className="text-[10px] text-muted">UTC</span>
            </p>
          </div>
          <span className="hidden text-[10px] uppercase tracking-wider text-muted xl:inline">{utcDay(now)}</span>
        </div>

        {/* Notifications */}
        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="relative flex h-9 w-9 items-center justify-center rounded-md border border-line bg-deep text-muted transition-colors hover:border-line-2 hover:text-ink"
            aria-label={`Notifications, ${unread} unread`}
            aria-expanded={open}
            aria-haspopup="true"
          >
            <Bell className="h-4 w-4" aria-hidden />
            {unread > 0 && (
              <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white">
                {unread}
              </span>
            )}
          </button>

          {open && (
            <>
              <button
                type="button"
                className="fixed inset-0 z-30 cursor-default"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                tabIndex={-1}
              />
              <div className="absolute right-0 top-full z-40 mt-2 w-[min(22rem,calc(100vw-1.5rem))] animate-fade-up overflow-hidden rounded-xl border border-line-2 bg-panel shadow-2xl shadow-black/60">
                <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3">
                  <p className="text-sm font-semibold">Notifications</p>
                  <button
                    type="button"
                    onClick={markAllRead}
                    disabled={unread === 0}
                    className="text-xs font-medium text-accent hover:underline disabled:cursor-default disabled:text-muted disabled:no-underline"
                  >
                    Mark all as read
                  </button>
                </div>
                <ul className="max-h-80 divide-y divide-white/[0.05] overflow-y-auto">
                  {notifications.length === 0 && <li className="px-4 py-6 text-center text-xs text-muted">No notifications.</li>}
                  {notifications.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => markRead(n.id)}
                        className={cn(
                          'flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.03]',
                          !n.read && 'bg-accent/[0.04]',
                        )}
                      >
                        <span className="mt-1.5">
                          <ToneDot tone={severityTone(n.severity)} pulse={!n.read && n.severity === 'critical'} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className={cn('text-[13px]', n.read ? 'font-medium text-muted' : 'font-semibold text-ink')}>{n.title}</span>
                            <span className="shrink-0 text-[11px] text-muted">{relativeTime(n.timestamp, now)}</span>
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted">{n.body}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
