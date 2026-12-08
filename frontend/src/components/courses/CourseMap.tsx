'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * The course of a race on OpenStreetMap: the line, its start and its finish. Leaflet is driven
 * directly (not react-leaflet): the map is created once per mount and removed on unmount, so a
 * double mount (React's development checks, switching races) never reuses its container.
 */
export default function CourseMap({ points }: { points: [number, number, number | null][] }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current || points.length < 2) return;
    const line = points.map(p => [p[0], p[1]] as [number, number]);
    const start = line[0];
    const finish = line[line.length - 1];
    const loop = Math.abs(start[0] - finish[0]) < 0.0005 && Math.abs(start[1] - finish[1]) < 0.0005;

    const map = L.map(container.current, { scrollWheelZoom: false, attributionControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 18,
    }).addTo(map);
    L.polyline(line, { color: '#000', weight: 4, opacity: 0.85 }).addTo(map);
    L.circleMarker(start, { radius: 7, color: '#fff', weight: 2, fillColor: '#16a34a', fillOpacity: 1 })
      .bindTooltip(loop ? 'Départ et arrivée' : 'Départ').addTo(map);
    if (!loop) {
      L.circleMarker(finish, { radius: 7, color: '#fff', weight: 2, fillColor: '#000', fillOpacity: 1 }).bindTooltip('Arrivée').addTo(map);
    }
    map.fitBounds(L.latLngBounds(line), { padding: [24, 24] });
    return () => { map.remove(); };
  }, [points]);

  return <div ref={container} className="z-0 h-[320px] w-full rounded-[14px] bg-[#eee]" role="img" aria-label="Carte du parcours" />;
}
