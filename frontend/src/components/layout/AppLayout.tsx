import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AlertTriangle, RadioTower, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { cn } from '../../utils/cn';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { DemoGuide } from '../ui/DemoGuide';

/** Persistent shell: sidebar (desktop) / drawer (mobile), top bar, routed content, footer. */
export default function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const { serviceMode, connection, actionNotice, clearActionNotice } = useApp();
  const liveTone =
    connection.state === 'connected'
      ? 'border-success/35 bg-success/[0.07] text-success'
      : connection.state === 'connecting' || connection.state === 'stale'
        ? 'border-warn/35 bg-warn/[0.07] text-warn'
        : 'border-danger/35 bg-danger/[0.07] text-danger';

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-screen bg-abyss">
      <Sidebar />

      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button
            type="button"
            className="absolute inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation menu"
          />
          <div className="absolute inset-y-0 left-0 w-64 max-w-[85vw] animate-fade-up shadow-2xl shadow-black/70">
            <Sidebar mobile onNavigate={() => setMenuOpen(false)} />
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="absolute right-3 top-4 flex h-8 w-8 items-center justify-center rounded-md border border-line bg-panel text-muted hover:text-ink"
              aria-label="Close navigation menu"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-screen flex-col lg:pl-64">
        <Topbar onOpenMenu={() => setMenuOpen(true)} />
        {serviceMode === 'live' && (
          <div className={cn('border-b px-4 py-2.5 text-xs sm:px-6', liveTone)} role="status" aria-live="polite">
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <RadioTower className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 leading-relaxed">
                <span className="font-semibold uppercase tracking-wider">{connection.label}</span>{' '}
                <span className="text-ink/80">{connection.message}</span>{' '}
                <span className="text-muted">
                  Live mode shows backend data only. Simulation controls and operator commands are disabled. This is not a
                  direct satellite link.
                </span>
              </p>
            </div>
          </div>
        )}
        {actionNotice && (
          <div className="border-b border-warn/35 bg-warn/[0.08] px-4 py-2.5 text-xs text-warn sm:px-6" role="alert">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 leading-relaxed text-ink/90">{actionNotice}</p>
              <button
                type="button"
                onClick={clearActionNotice}
                className="shrink-0 rounded border border-warn/40 px-2 py-0.5 text-[11px] font-medium text-warn hover:bg-warn/10"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        <main className="flex-1 bg-grid">
          <div className="mx-auto w-full max-w-[1600px] px-4 py-5 sm:px-5 lg:px-6 lg:py-6">
            <Outlet />
          </div>
        </main>
        <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-white/[0.06] bg-abyss px-4 py-3 text-[11px] text-muted/80 sm:px-6">
          <span>VYOM-SAR · LEO Satellite-Based Maritime Search &amp; Rescue System · INGENIUM'27</span>
          <span>
            {serviceMode === 'live'
              ? `Live backend mode: telemetry comes from the configured backend. No direct satellite link is shown. Connection: ${connection.label}.`
              : 'All telemetry is simulated by a ground payload replica. No live satellite link is used.'}
          </span>
        </footer>
      </div>
      <DemoGuide />
    </div>
  );
}
