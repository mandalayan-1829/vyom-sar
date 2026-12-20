import { useMemo } from 'react';

interface WaveformProps {
  samples: number[];
  /** Total window length represented by the samples (seconds). */
  windowSec?: number;
  /** Burst window inside the samples (seconds from window start). */
  burstStartSec?: number;
  burstEndSec?: number;
}

const W = 720;
const H = 168;
const MID = H / 2;
const AMP = 60;

/** Baseband envelope of one simulated beacon burst (synthetic waveform, not a real capture). */
export function Waveform({ samples, windowSec = 0.72, burstStartSec = 0.1, burstEndSec = 0.62 }: WaveformProps) {
  const { envelope, line, burstX, burstEndX } = useMemo(() => {
    const n = samples.length;
    const xs = samples.map((_, i) => (i / Math.max(1, n - 1)) * W);
    const ys = samples.map((v) => MID - Math.max(-1, Math.min(1, v)) * AMP);
    const tops = samples.map((v, i) => `${xs[i].toFixed(1)} ${(MID - Math.abs(v) * AMP).toFixed(1)}`);
    const bottoms = samples
      .map((v, i) => `${xs[i].toFixed(1)} ${(MID + Math.abs(v) * AMP).toFixed(1)}`)
      .reverse();
    return {
      envelope: `M ${tops.join(' L ')} L ${bottoms.join(' L ')} Z`,
      line: ys.map((y, i) => `${i === 0 ? 'M' : 'L'} ${xs[i].toFixed(1)} ${y.toFixed(1)}`).join(' '),
      burstX: (burstStartSec / windowSec) * W,
      burstEndX: (burstEndSec / windowSec) * W,
    };
  }, [samples, windowSec, burstStartSec, burstEndSec]);

  const gridX = Array.from({ length: 13 }, (_, i) => (i / 12) * W);

  return (
    <div className="min-w-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Simulated baseband waveform of one 406 MHz beacon burst with guard time">
        <defs>
          <linearGradient id="sar-wave-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#00D4FF" stopOpacity="0.34" />
            <stop offset="50%" stopColor="#00D4FF" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#00D4FF" stopOpacity="0.34" />
          </linearGradient>
        </defs>

        <rect x="0" y="0" width={W} height={H} rx="8" fill="#071120" />

        {/* Vertical grid */}
        {gridX.map((x, i) => (
          <line key={i} x1={x} y1="0" x2={x} y2={H} stroke="#94A3B8" strokeOpacity="0.07" strokeWidth="1" />
        ))}

        {/* Burst window */}
        <rect x={burstX} y="0" width={burstEndX - burstX} height={H} fill="#00D4FF" fillOpacity="0.055" />
        <line x1={burstX} y1="0" x2={burstX} y2={H} stroke="#00D4FF" strokeOpacity="0.45" strokeDasharray="4 4" strokeWidth="1" />
        <line x1={burstEndX} y1="0" x2={burstEndX} y2={H} stroke="#00D4FF" strokeOpacity="0.45" strokeDasharray="4 4" strokeWidth="1" />
        <text x={burstX + 6} y="14" fontSize="10.5" className="fill-accent font-mono">
          BURST · 520 ms
        </text>
        <text x="8" y="14" fontSize="10" className="fill-muted font-mono">
          GUARD
        </text>
        <text x={burstEndX + 8} y="14" fontSize="10" className="fill-muted font-mono">
          GUARD
        </text>

        {/* Zero line */}
        <line x1="0" y1={MID} x2={W} y2={MID} stroke="#94A3B8" strokeOpacity="0.2" strokeDasharray="3 5" strokeWidth="1" />

        {/* Envelope + waveform */}
        <path d={envelope} fill="url(#sar-wave-fill)" />
        <path d={line} fill="none" stroke="#00D4FF" strokeWidth="1.25" strokeOpacity="0.95" strokeLinejoin="round" />

        {/* Time labels */}
        {[0, 0.18, 0.36, 0.54, 0.72].map((t) => {
          const x = (t / windowSec) * W;
          const anchor = t === 0 ? 'start' : t >= windowSec ? 'end' : 'middle';
          return (
            <text key={t} x={t === 0 ? 4 : t >= windowSec ? W - 4 : x} y={H - 7} textAnchor={anchor} fontSize="10" className="fill-muted font-mono">
              {Math.round(t * 1000)} ms
            </text>
          );
        })}
        <text x={W / 2} y="14" textAnchor="middle" fontSize="10" className="fill-muted font-mono">
          amplitude (normalised) · synthetic capture window
        </text>
      </svg>
    </div>
  );
}
