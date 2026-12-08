import { BadRequestException } from '@nestjs/common';

/**
 * A race's GPX course, read once when the organizer sends it: the points of its track (or
 * route), simplified for the map and the elevation profile, and its figures.
 */

export type TrackPoint = [lat: number, lon: number, ele: number | null];

export interface Track {
  points: TrackPoint[];
  /** Distance along the course, in km, at each kept point (the profile's x axis) */
  km: number[];
  lengthKm: number;
  /** Positive and negative climb in metres, small GPS jitter left out */
  climb: number | null;
  descent: number | null;
  minEle: number | null;
  maxEle: number | null;
}

export const MAX_GPX_BYTES = 5 * 1024 * 1024;
const MAX_POINTS = 1000;
/** Elevation changes under this are GPS noise, not climb */
const CLIMB_THRESHOLD_M = 3;

const num = (v: string | undefined) => (v === undefined ? NaN : Number(v));

/** Track points (trkpt), else route points (rtept), in order */
export function readGpxPoints(xml: string): TrackPoint[] {
  if (!/<gpx[\s>]/i.test(xml)) throw new BadRequestException('Ce fichier n\'est pas un GPX');
  const read = (tag: string) => {
    const out: TrackPoint[] = [];
    const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'gi');
    for (const m of xml.matchAll(re)) {
      const lat = num(/\blat\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1]);
      const lon = num(/\blon\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      const ele = num(/<ele>\s*([^<]+?)\s*<\/ele>/i.exec(m[2] ?? '')?.[1]);
      out.push([lat, lon, Number.isFinite(ele) ? ele : null]);
    }
    return out;
  };
  const points = read('trkpt');
  return points.length >= 2 ? points : read('rtept');
}

/** Great-circle distance in km */
export function haversineKm(a: TrackPoint, b: TrackPoint): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b[0] - a[0]);
  const dLon = r(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Climb and descent with a hysteresis: a change counts once it exceeds the threshold */
function climbOf(eles: number[]) {
  let climb = 0, descent = 0, ref = eles[0];
  for (const e of eles.slice(1)) {
    const d = e - ref;
    if (d >= CLIMB_THRESHOLD_M) { climb += d; ref = e; } else if (d <= -CLIMB_THRESHOLD_M) { descent -= d; ref = e; }
  }
  return { climb: Math.round(climb), descent: Math.round(descent) };
}

export function buildTrack(xml: string): Track {
  const all = readGpxPoints(xml);
  if (all.length < 2) throw new BadRequestException('Aucun tracé dans ce GPX (il faut des points de trace ou de route)');
  const cumulative = [0];
  for (let i = 1; i < all.length; i++) cumulative.push(cumulative[i - 1] + haversineKm(all[i - 1], all[i]));
  const lengthKm = cumulative[cumulative.length - 1];
  if (lengthKm < 0.05) throw new BadRequestException('Ce tracé fait moins de 50 m');

  // Figures from every point; the map and profile keep at most MAX_POINTS, evenly along the way
  const eles = all.map((p) => p[2]).filter((e): e is number => e !== null);
  const withEle = eles.length >= all.length * 0.5;
  const { climb, descent } = withEle ? climbOf(eles) : { climb: null, descent: null };
  const keep: number[] = [];
  const step = Math.max(1, Math.ceil(all.length / MAX_POINTS));
  for (let i = 0; i < all.length; i += step) keep.push(i);
  if (keep[keep.length - 1] !== all.length - 1) keep.push(all.length - 1);

  const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    points: keep.map((i) => [round(all[i][0], 5), round(all[i][1], 5), all[i][2] === null || !withEle ? null : Math.round(all[i][2]!)]),
    km: keep.map((i) => round(cumulative[i], 3)),
    lengthKm: round(lengthKm, 2),
    climb,
    descent,
    minEle: withEle ? Math.round(Math.min(...eles)) : null,
    maxEle: withEle ? Math.round(Math.max(...eles)) : null,
  };
}
