// Thin wrapper around Leaflet with OpenStreetMap tiles.
// For heavy production use, switch TILE_URL to a paid tile provider (OSM's own servers are for light use).
import { useEffect, type ReactNode } from 'react';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import type { LatLngBoundsExpression, LatLngExpression } from 'leaflet';
import 'leaflet/dist/leaflet.css';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const INDIA: LatLngExpression = [20.6, 78.9];

/** Fit the view to these points whenever they change (a single point gets a street-level zoom). */
function Fit({ points, single = 15 }: { points: [number, number][]; single?: number }) {
  const map = useMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) map.setView(points[0], single);
    else map.fitBounds(points as LatLngBoundsExpression, { padding: [30, 30], maxZoom: 16 });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Hand the map out to a parent that wants to react to clicks etc. */
export function MapEvents({ onClick }: { onClick: (lat: number, lng: number) => void }) {
  const map = useMap();
  useEffect(() => {
    const h = (e: { latlng: { lat: number; lng: number } }) => onClick(e.latlng.lat, e.latlng.lng);
    map.on('click', h);
    return () => { map.off('click', h); };
  }, [map, onClick]);
  return null;
}

export function MapView({ points, children, className = 'h-96', single }: { points: [number, number][]; children?: ReactNode; className?: string; single?: number }) {
  return (
    <MapContainer center={points[0] ?? INDIA} zoom={points.length ? 13 : 5} className={`z-0 w-full rounded-xl ${className}`} scrollWheelZoom fadeAnimation={false}>
      <TileLayer url={TILE_URL} attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
      <Fit points={points} single={single} />
      {children}
    </MapContainer>
  );
}
