interface CompassMarker {
  towardDeg: number;
  color: string;
  label: string;
}

/** Compass rose with one or two direction arrows (direction the vector points TOWARD). */
export function CompassDial({ markers, size = 112 }: { markers: CompassMarker[]; size?: number }) {
  const c = 50;
  const r = 36;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label="Compass showing wind and current directions" className="shrink-0">
      <circle cx={c} cy={c} r="46" fill="#0B1220" stroke="#1E2D45" strokeWidth="1" />
      <circle cx={c} cy={c} r={r} fill="none" stroke="#1E2D45" strokeWidth="1" strokeDasharray="2 3" />
      {Array.from({ length: 24 }, (_, i) => {
        const a = (i * 15 * Math.PI) / 180;
        const major = i % 6 === 0;
        const r1 = major ? 40 : 42;
        const r2 = 45;
        return (
          <line
            key={i}
            x1={c + Math.sin(a) * r1}
            y1={c - Math.cos(a) * r1}
            x2={c + Math.sin(a) * r2}
            y2={c - Math.cos(a) * r2}
            stroke={major ? '#94A3B8' : '#3A4E6B'}
            strokeWidth={major ? 1.4 : 1}
          />
        );
      })}
      {(
        [
          ['N', 0],
          ['E', 90],
          ['S', 180],
          ['W', 270],
        ] as const
      ).map(([label, deg]) => {
        const a = (deg * Math.PI) / 180;
        return (
          <text
            key={label}
            x={c + Math.sin(a) * 31.5}
            y={c - Math.cos(a) * 31.5 + 3}
            textAnchor="middle"
            fontSize="8.5"
            fontWeight="600"
            fill={label === 'N' ? '#00D4FF' : '#94A3B8'}
          >
            {label}
          </text>
        );
      })}
      {markers.map((m) => {
        const a = (m.towardDeg * Math.PI) / 180;
        return (
          <g key={m.label}>
            <line
              x1={c + Math.sin(a) * 8}
              y1={c - Math.cos(a) * 8}
              x2={c + Math.sin(a) * (r - 6)}
              y2={c - Math.cos(a) * (r - 6)}
              stroke={m.color}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx={c + Math.sin(a) * (r - 6)} cy={c - Math.cos(a) * (r - 6)} r="3.4" fill={m.color} stroke="#0B1220" strokeWidth="1" />
          </g>
        );
      })}
      <circle cx={c} cy={c} r="2.4" fill="#F1F5F9" />
    </svg>
  );
}
