import { cn } from '../../utils/cn';

/** Compact mission emblem: orbiting satellite over a radar ring. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/10', className)}
    >
      <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5">
        <circle cx="12" cy="12" r="8.2" stroke="#00D4FF" strokeOpacity="0.45" strokeWidth="1.2" strokeDasharray="2.4 2.6" />
        <circle cx="12" cy="12" r="4.2" stroke="#00D4FF" strokeWidth="1.3" />
        <circle cx="12" cy="12" r="1.5" fill="#EF4444" />
        <path d="M12 1.8v3.2M12 19v3.2M1.8 12H5M19 12h3.2" stroke="#00D4FF" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </span>
  );
}
