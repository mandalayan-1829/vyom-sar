import { useEffect, useState } from 'react';

/** Returns the current time, refreshed every second (or at the given interval). */
export function useUtcClock(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
