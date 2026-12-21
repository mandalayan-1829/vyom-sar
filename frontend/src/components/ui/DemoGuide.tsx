import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ListChecks, X } from 'lucide-react';
import { DEMO_STEPS } from '../../config/demoGuide';
import { useApp } from '../../context/AppContext';
import { cn } from '../../utils/cn';
import { Badge } from './Badge';
import { ProgressBar } from './Controls';

/**
 * Optional guided demonstration.
 * Shows the recommended operator sequence for a live demo. It never runs a
 * command for the operator and never bypasses the shared simulation.
 */
export function DemoGuide() {
  const { snapshot, serviceMode } = useApp();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const step = DEMO_STEPS[index];
  const total = DEMO_STEPS.length;
  const done = Boolean(snapshot && step.done?.(snapshot));
  const isLast = index === total - 1;
  const isFirst = index === 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 print:hidden">
      {open && (
        <section
          id="demo-guide-panel"
          role="dialog"
          aria-label="Guided demonstration"
          className="w-[min(22rem,calc(100vw-2rem))] max-h-[min(70vh,540px)] overflow-y-auto rounded-xl border border-line-2 bg-panel shadow-2xl shadow-black/60 animate-fade-up"
        >
          <header className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <ListChecks className="h-4 w-4 shrink-0 text-accent" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-tight text-ink">Guided demonstration</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Step {index + 1} of {total} · simulated workflow
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line text-muted hover:border-line-2 hover:text-ink"
              aria-label="Close demo guide"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </header>

          <div className="px-4 pt-3">
            <ProgressBar value={((index + 1) / total) * 100} label="Demo guide progress" />
            <div className="mt-2.5 flex flex-wrap gap-1" role="group" aria-label="Choose a demo step">
              {DEMO_STEPS.map((item, i) => {
                const complete = Boolean(snapshot && item.done?.(snapshot));
                const active = i === index;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setIndex(i)}
                    aria-label={`Step ${i + 1}: ${item.title}${complete ? ' (done)' : ''}`}
                    aria-current={active ? 'step' : undefined}
                    title={item.title}
                    className={cn(
                      'h-5 w-5 rounded text-[10px] font-semibold transition-colors',
                      active
                        ? 'bg-accent/20 text-accent ring-1 ring-accent/60'
                        : complete
                          ? 'bg-success/15 text-success'
                          : 'bg-white/[0.05] text-muted hover:bg-white/[0.09] hover:text-ink',
                    )}
                  >
                    {item.id}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-4 py-3" aria-live="polite">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold leading-snug text-ink">
                {index + 1}. {step.title}
              </h3>
              {done && (
                <Badge tone="success" className="mt-0.5 shrink-0">
                  <Check className="h-3 w-3" aria-hidden />
                  Done
                </Badge>
              )}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">{step.detail}</p>
            {step.tip && (
              <p className="mt-2 rounded-md border border-line bg-deep px-2.5 py-2 text-[11px] leading-relaxed text-muted/90">
                <span className="font-medium text-ink/80">Tip:</span> {step.tip}
              </p>
            )}
            {serviceMode === 'live' && (
              <p className="mt-2 text-[11px] leading-relaxed text-warn">
                The demonstration needs simulation mode. Live mode disables operator commands.
              </p>
            )}
            {step.route && (
              <Link
                to={step.route}
                onClick={() => setOpen(false)}
                className="btn btn-ghost mt-3 w-full justify-center text-xs"
              >
                {step.route === location.pathname ? `You are on ${step.routeLabel}` : `Open ${step.routeLabel}`}
              </Link>
            )}
          </div>

          <footer className="flex items-center justify-between gap-2 border-t border-white/[0.07] px-4 py-3">
            <button
              type="button"
              className="btn btn-ghost px-2.5 py-1.5 text-xs"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              disabled={isFirst}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              Back
            </button>
            <button
              type="button"
              className="btn btn-primary px-2.5 py-1.5 text-xs"
              onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}
              disabled={isLast}
            >
              {isLast ? 'End of guide' : 'Next step'}
              {!isLast && <ArrowRight className="h-3.5 w-3.5" aria-hidden />}
            </button>
          </footer>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="demo-guide-panel"
        className="inline-flex items-center gap-2 rounded-full border border-accent/40 bg-panel/95 px-3.5 py-2 text-xs font-medium text-accent shadow-lg shadow-black/50 backdrop-blur-sm transition-colors hover:bg-accent/15"
      >
        <ListChecks className="h-4 w-4" aria-hidden />
        Demo guide
        <span className="rounded-full bg-accent/15 px-1.5 py-px font-mono text-[10px] tabular-nums text-accent">
          {index + 1}/{total}
        </span>
      </button>
    </div>
  );
}
