import { BadRequestException } from '@nestjs/common';
import { buildTrack, haversineKm, readGpxPoints } from './gpx';

const gpx = (pts: [number, number, number?][], tag = 'trkpt') =>
  `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><trkseg>${pts
    .map(([lat, lon, ele]) => `<${tag} lat="${lat}" lon="${lon}">${ele === undefined ? '' : `<ele>${ele}</ele>`}</${tag}>`)
    .join('')}</trkseg></trk></gpx>`;

describe('GPX course', () => {
  it('measures the length along the points', () => {
    // 0.01° of latitude ≈ 1.112 km
    const t = buildTrack(gpx([[-4.3, 15.3, 280], [-4.31, 15.3, 290], [-4.32, 15.3, 280]]));
    expect(t.lengthKm).toBeCloseTo(2.22, 1);
    expect(t.km[t.km.length - 1]).toBeCloseTo(t.lengthKm, 1);
    expect(haversineKm([0, 0, null], [0, 1, null])).toBeCloseTo(111.2, 0);
  });

  it('counts the climb and descent, without the GPS jitter', () => {
    // A 1 m zigzag is noise; the 20 m hill counts
    const pts: [number, number, number][] = [];
    for (let i = 0; i < 40; i++) pts.push([-4.3 + i * 0.001, 15.3, 300 + (i % 2)]);
    pts.push([-4.259, 15.3, 320], [-4.258, 15.3, 300]);
    const t = buildTrack(gpx(pts));
    expect(t.climb).toBe(20);
    expect(t.descent).toBe(20);
    expect([t.minEle, t.maxEle]).toEqual([300, 320]);
  });

  it('keeps a long course light for the map, with its start and finish', () => {
    const pts: [number, number, number][] = Array.from({ length: 5000 }, (_, i) => [-4.3 + i * 0.0001, 15.3, 280]);
    const t = buildTrack(gpx(pts));
    expect(t.points.length).toBeLessThanOrEqual(1001);
    expect(t.points[0].slice(0, 2)).toEqual([-4.3, 15.3]);
    expect(t.points[t.points.length - 1][0]).toBeCloseTo(-4.3 + 4999 * 0.0001, 4);
  });

  it('reads a route when there is no track, and a course without elevation', () => {
    const t = buildTrack(gpx([[-4.3, 15.3], [-4.31, 15.3]], 'rtept'));
    expect(t.lengthKm).toBeGreaterThan(1);
    expect([t.climb, t.minEle, t.points[0][2]]).toEqual([null, null, null]);
  });

  it('refuses what is not a usable GPX', () => {
    expect(() => buildTrack('<kml></kml>')).toThrow(BadRequestException);
    expect(() => buildTrack(gpx([[-4.3, 15.3, 1]]))).toThrow(/Aucun tracé/);
    expect(() => buildTrack(gpx([[-4.3, 15.3, 1], [-4.3, 15.3001, 1]]))).toThrow(/moins de 50 m/);
    // A point outside the globe is dropped, the others kept
    expect(readGpxPoints(gpx([[95, 15.3], [-4.3, 15.3], [-4.31, 15.3]]))).toHaveLength(2);
  });
});
