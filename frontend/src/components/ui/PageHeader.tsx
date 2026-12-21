import type { ReactNode } from 'react';
import { FlaskConical, RadioTower } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { cn } from '../../utils/cn';

interface PageHeaderProps {
  title: string;
  description: string;
  actions?: ReactNode;
}

/** Page title row with an explicit data-source badge: simulated replica or live backend. */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  const { serviceMode, connection } = useApp();
  const live = serviceMode === 'live';
  const liveTone =
    connection.state === 'connected'
      ? 'border-success/35 bg-success/10 text-success'
      : connection.state === 'connecting' || connection.state === 'stale'
        ? 'border-warn/35 bg-warn/10 text-warn'
        : 'border-danger/35 bg-danger/10 text-danger';
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <p className="overline flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{live ? 'Configured backend feed' : 'Bay of Bengal · Synthetic scenario'}</span>
          {live ? (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-px text-[10px] font-semibold tracking-wider',
                liveTone,
              )}
              title="Data comes from the configured REST/WebSocket backend. This frontend does not verify hardware measurements or a direct satellite link."
            >
              <RadioTower className="h-3 w-3" aria-hidden />
              {connection.state === 'connected'
                ? 'LIVE BACKEND DATA'
                : connection.state === 'stale'
                  ? 'STALE BACKEND DATA'
                  : connection.state === 'connecting'
                    ? 'CONNECTING TO BACKEND'
                    : connection.state === 'error'
                      ? 'BACKEND ERROR'
                      : 'BACKEND DISCONNECTED'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded border border-warn/35 bg-warn/10 px-1.5 py-px text-[10px] font-semibold tracking-wider text-warn">
              <FlaskConical className="h-3 w-3" aria-hidden />
              SIMULATED DATA
            </span>
          )}
        </p>
        <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
