/**
 * Elevation profile of a course (distance along the way → altitude), drawn in SVG from the
 * points kept from its GPX. Used by the organizer's races and on the public race page.
 */
export function ElevationProfile({ km, points, height = 120, className }: {
  km: number[]; points: [number, number, number | null][]; height?: number; className?: string;
}) {
  const data = points.map((p, i) => ({ x: km[i], y: p[2] })).filter((d): d is { x: number; y: number } => d.y !== null);
  if (data.length < 2) return null;
  const width = 600;
  const pad = { l: 34, r: 6, t: 8, b: 18 };
  const minY = Math.min(...data.map(d => d.y));
  const maxY = Math.max(...data.map(d => d.y));
  // A flat course still gets a little room above and below
  const span = Math.max(maxY - minY, 20);
  const lo = minY - span * 0.1;
  const hi = maxY + span * 0.1;
  const total = data[data.length - 1].x || 1;
  const x = (v: number) => pad.l + (v / total) * (width - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(d.x).toFixed(1)},${y(d.y).toFixed(1)}`).join(' ');
  const area = `${line} L${x(total).toFixed(1)},${height - pad.b} L${x(0).toFixed(1)},${height - pad.b} Z`;
  const ticks = [0, total / 2, total];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} role="img" aria-label={`Profil : de ${Math.round(minY)} à ${Math.round(maxY)} m d'altitude sur ${total.toFixed(1)} km`}>
      <path d={area} fill="currentColor" opacity={0.12} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" />
      <text x={pad.l - 4} y={y(maxY) + 4} textAnchor="end" fontSize={10} fill="currentColor" opacity={0.6}>{Math.round(maxY)} m</text>
      <text x={pad.l - 4} y={y(minY) + 4} textAnchor="end" fontSize={10} fill="currentColor" opacity={0.6}>{Math.round(minY)} m</text>
      {ticks.map(t => (
        <text key={t} x={x(t)} y={height - 4} textAnchor={t === 0 ? 'start' : t === total ? 'end' : 'middle'} fontSize={10} fill="currentColor" opacity={0.6}>
          {t.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km
        </text>
      ))}
    </svg>
  );
}
