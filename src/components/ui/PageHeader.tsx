import type { ReactNode } from 'react';
import { FlaskConical } from 'lucide-react';

interface PageHeaderProps {
  title: string;
  description: string;
  actions?: ReactNode;
}

/** Page title row with the always-visible synthetic data note. */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <p className="overline flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>Bay of Bengal · Synthetic scenario</span>
          <span className="inline-flex items-center gap-1 rounded border border-warn/35 bg-warn/10 px-1.5 py-px text-[10px] font-semibold tracking-wider text-warn">
            <FlaskConical className="h-3 w-3" aria-hidden />
            SIMULATED DATA
          </span>
        </p>
        <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
