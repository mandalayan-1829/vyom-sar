import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface PanelProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}

/** Standard content surface with an optional header row. */
export function Panel({ title, subtitle, icon: Icon, actions, children, className, bodyClassName, id }: PanelProps) {
  const hasHeader = Boolean(title || actions);
  return (
    <section id={id} className={cn('surface flex min-w-0 flex-col', className)}>
      {hasHeader && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-white/[0.07] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            {Icon && <Icon className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
            <div className="min-w-0">
              {title && <h2 className="truncate text-sm font-semibold tracking-tight text-ink">{title}</h2>}
              {subtitle && <p className="mt-0.5 truncate text-xs text-muted">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn('min-w-0 flex-1', bodyClassName ?? 'p-4 sm:p-5')}>{children}</div>
    </section>
  );
}
