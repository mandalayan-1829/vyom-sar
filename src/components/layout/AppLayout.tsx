import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

/** Persistent shell: sidebar (desktop) / drawer (mobile), top bar, routed content, footer. */
export default function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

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
        <main className="flex-1 bg-grid">
          <div className="mx-auto w-full max-w-[1600px] px-4 py-5 sm:px-5 lg:px-6 lg:py-6">
            <Outlet />
          </div>
        </main>
        <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-white/[0.06] bg-abyss px-4 py-3 text-[11px] text-muted/80 sm:px-6">
          <span>MARITIME SAR · INGENIUM'27 Space Technology hackathon</span>
          <span>All telemetry is simulated by a ground payload replica. No live satellite link is used.</span>
        </footer>
      </div>
    </div>
  );
}
