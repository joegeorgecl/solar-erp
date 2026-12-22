/** Distance between two GPS points in metres (haversine). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Kilometres travelled along a list of GPS points (sorted by time).
 * Points with poor accuracy are skipped, and tiny moves are ignored so a phone lying on a desk
 * (whose position jitters by a few metres) doesn't add up to kilometres.
 */
export function routeKm(points: { lat: number; lng: number; accuracy?: number | null }[]): number {
  let total = 0;
  let last: { lat: number; lng: number } | null = null;
  for (const p of points) {
    if (p.accuracy != null && p.accuracy > 100) continue;
    if (!last) { last = p; continue; }
    const d = distanceM(last, p);
    if (d < 30) continue;
    total += d;
    last = p;
  }
  return Math.round(total / 100) / 10;
}
