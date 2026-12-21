import type { GeoPoint, Severity, Tone } from '../types';

const pad = (n: number) => String(n).padStart(2, '0');

/** HH:MM:SS in UTC. */
export function utcTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** HH:MM in UTC. */
export function utcHourMinute(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** e.g. "20 DEC 2026 · 14:32 UTC" */
export function utcDateTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} · ${utcHourMinute(d)} UTC`;
}

/** e.g. "20 DEC" */
export function utcDay(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`;
}

/** e.g. "14:32:08 UTC" */
export function utcClock(iso: string | Date): string {
  return `${utcTime(iso)} UTC`;
}

/** Relative time such as "38 min ago" or "in 18 s". */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const diffSec = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  const abs = Math.abs(diffSec);
  const future = diffSec < 0;
  let value: string;
  if (abs < 60) value = `${abs} s`;
  else if (abs < 3600) value = `${Math.round(abs / 60)} min`;
  else if (abs < 86400) value = `${(abs / 3600).toFixed(abs < 36000 ? 1 : 0)} h`;
  else value = `${Math.round(abs / 86400)} d`;
  return future ? `in ${value}` : `${value} ago`;
}

/** Duration in seconds to "5h 42m" or "42m 10s". */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${pad(m)}m`;
  if (m > 0) return `${m}m ${pad(sec)}s`;
  return `${sec}s`;
}

export function formatLat(lat: number, digits = 4): string {
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'}`;
}

export function formatLon(lon: number, digits = 4): string {
  return `${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`;
}

export function formatLatLon(p: GeoPoint, digits = 4): string {
  return `${formatLat(p.lat, digits)} ${formatLon(p.lon, digits)}`;
}

/** Compact signed numeric pair, e.g. "20.4180, 87.6240" */
export function formatCoords(p: GeoPoint, digits = 4): string {
  return `${p.lat.toFixed(digits)}°, ${p.lon.toFixed(digits)}°`;
}

export function formatNumber(value: number, digits = 1): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function severityTone(severity: Severity): Tone {
  switch (severity) {
    case 'critical':
      return 'danger';
    case 'high':
      return 'warn';
    case 'medium':
      return 'accent';
    case 'low':
      return 'azure';
    case 'warning':
      return 'warn';
    case 'success':
      return 'success';
    default:
      return 'muted';
  }
}

export function severityLabel(severity: Severity): string {
  switch (severity) {
    case 'critical':
      return 'Critical';
    case 'high':
      return 'High';
    case 'medium':
      return 'Medium';
    case 'low':
      return 'Low';
    case 'warning':
      return 'Warning';
    case 'success':
      return 'Resolved';
    default:
      return 'Info';
  }
}

/** Signed value, e.g. "+3.2" or "-0.4" */
export function signed(value: number, digits = 1): string {
  const s = value.toFixed(digits);
  return value >= 0 ? `+${s}` : s;
}
