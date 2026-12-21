import { NavLink, useLocation } from 'react-router-dom';
import { NAV_GROUPS, NAV_ITEMS } from '../../config/navigation';
import { useApp } from '../../context/AppContext';
import { cn } from '../../utils/cn';
import { Badge } from '../ui/Badge';
import { BrandMark } from './BrandMark';

interface SidebarProps {
  /** Called when a navigation link is followed (used to close the mobile drawer). */
  onNavigate?: () => void;
  /** Mobile drawer variant: fills its parent instead of fixing to the viewport. */
  mobile?: boolean;
}

export function Sidebar({ onNavigate, mobile = false }: SidebarProps) {
  const { status, running, serviceMode, connection, snapshot } = useApp();
  const location = useLocation();

  return (
    <aside
      className={cn(
        'flex h-full w-64 shrink-0 flex-col border-r border-white/[0.07] bg-deep',
        mobile ? 'w-full' : 'fixed inset-y-0 left-0 z-40 hidden lg:flex',
      )}
      aria-label="Sidebar"
    >
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-white/[0.07] px-5">
        <BrandMark />
        <div className="min-w-0">
          <p className="text-sm font-bold leading-tight tracking-[0.12em] text-ink">VYOM-SAR</p>
          <p
            className="mt-0.5 text-[9px] font-medium uppercase leading-[1.3] tracking-[0.08em] text-muted"
            title="LEO Satellite-Based Maritime Search & Rescue System"
          >
            LEO Satellite-Based Maritime Search &amp; Rescue System
          </p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group} className="mb-5 last:mb-0">
            <p className="overline px-3 pb-2 text-[10px] text-muted/70">{group}</p>
            <ul className="space-y-0.5">
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const active = item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to);
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      className={cn(
                        'relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                        active ? 'bg-accent/10 font-medium text-accent' : 'text-muted hover:bg-white/[0.04] hover:text-ink',
                      )}
                    >
                      {active && <span aria-hidden className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-accent" />}
                      <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-white/[0.07] p-4">
        <div className="rounded-lg border border-line bg-panel p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="overline text-[10px]">Scenario</p>
            <Badge
              tone={
                serviceMode === 'live'
                  ? connection.state === 'connected'
                    ? 'success'
                    : connection.state === 'connecting' || connection.state === 'stale'
                      ? 'warn'
                      : 'danger'
                  : 'warn'
              }
              dot
              pulse={serviceMode === 'simulated' || connection.state === 'connecting'}
            >
              {serviceMode === 'live'
                ? connection.state === 'connected'
                  ? 'Live connected'
                  : connection.state === 'stale'
                    ? 'Live stale'
                    : connection.state === 'connecting'
                      ? 'Live connecting'
                      : connection.state === 'error'
                        ? 'Live error'
                        : 'Live off'
                : 'Simulated'}
            </Badge>
          </div>
          <p className="mt-2 text-sm font-medium leading-tight">{snapshot?.scenario.name ?? 'Bay of Bengal'}</p>
          <p className="mt-1 text-xs text-muted">
            {serviceMode === 'live' ? 'Backend-supplied scenario' : 'Stranded fishing vessel · 7 crew'}
          </p>
          <div className="mt-3 flex items-center gap-2 border-t border-white/[0.06] pt-2.5 text-xs">
            <span
              aria-hidden
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                status === 'error' || (serviceMode === 'live' && (connection.state === 'error' || connection.state === 'disconnected'))
                  ? 'bg-danger'
                  : status === 'loading' || (serviceMode === 'live' && (connection.state === 'connecting' || connection.state === 'stale'))
                    ? 'bg-warn'
                    : running && serviceMode === 'simulated'
                      ? 'animate-blink bg-success'
                      : serviceMode === 'live' && connection.state === 'connected'
                        ? 'animate-blink bg-success'
                        : 'bg-muted',
              )}
            />
            <span className="text-muted">
              {serviceMode === 'live'
                ? connection.state === 'connected'
                  ? 'Live backend feed'
                  : connection.state === 'stale'
                    ? 'Live data stale'
                    : connection.state === 'connecting'
                      ? 'Connecting to backend…'
                      : connection.state === 'error'
                        ? 'Live backend error'
                        : 'Live backend disconnected'
                : status === 'loading'
                  ? 'Connecting to replica…'
                  : status === 'error'
                    ? 'Data link error'
                    : running
                      ? 'Simulation running'
                      : 'Simulation paused'}
            </span>
          </div>
        </div>
        <p className="mt-3 px-1 text-[10px] uppercase tracking-[0.14em] text-muted/70">VYOM-SAR · INGENIUM'27 · v0.1.0</p>
      </div>
    </aside>
  );
}
