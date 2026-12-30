// Field sales: visits, the working day, GPS and photos.
import { useQuery } from '@tanstack/react-query';
import { get, post } from './api';
import type { Intent, Stage } from './sales';

export type VisitStatus = 'SCHEDULED' | 'CHECKED_IN' | 'COMPLETED' | 'CANCELLED';

export interface Visit {
  id: string;
  leadId: string;
  lead: { id: string; code: string; name: string; phone: string; email: string | null; address: string | null; city: string | null; intent: Intent; siteLat: number | null; siteLng: number | null; stageId: string; consumerNumber: string | null; sectionCode: string | null };
  assignedToId: string | null;
  assignedTo: { id: string; name: string; phone: string | null } | null;
  createdBy: { id: string; name: string } | null;
  scheduledAt: string;
  purpose: string;
  notes: string | null;
  status: VisitStatus;
  checkInAt: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkInAccuracy: number | null;
  checkInDistance: number | null;
  checkOutAt: string | null;
  outcome: string | null;
  remark: string | null;
  photos: string[];
  cancelReason: string | null;
  createdAt: string;
}

export interface AttendanceDay {
  id: string;
  userId: string;
  date: string;
  inAt: string;
  outAt: string | null;
  late: boolean;
  locationId: string | null;
  location?: { name: string } | null;
  inDistance: number | null;
  startOdometer: number | null;
  endOdometer: number | null;
  routeKm: number | null;
  note: string | null;
}

export interface WorkLocation { id: string; name: string; kind: string; address: string | null; lat: number; lng: number; radius: number; active: boolean }

export const LOCATION_KIND: Record<string, string> = { office: 'Office', warehouse: 'Warehouse', branch: 'Branch', site: 'Project site', other: 'Other' };

/**
 * Reads a position from what people paste: "10.0159, 76.3419", a Google Maps link (…/@10.0159,76.3419,17z,
 * …?q=10.0159,76.3419, …!3d10.0159!4d76.3419) or an Apple/OSM link with lat/lon parameters. Short links (maps.app.goo.gl) carry no position.
 */
export function parseLatLng(text: string): { lat: number; lng: number } | null {
  const t = decodeURIComponent(text.trim());
  const patterns = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /[?&](?:q|query|ll|destination|center)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /[?&#]mlat=(-?\d+(?:\.\d+)?).*?[&]mlon=(-?\d+(?:\.\d+)?)/, /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/];
  for (const p of patterns) {
    const m = t.match(p);
    if (!m) continue;
    const lat = Number(m[1]), lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
  }
  return null;
}

export interface Today {
  day: AttendanceDay | null;
  km: number | null;
  locations: WorkLocation[];
  /** field staff: may start anywhere and give odometer readings */
  field: boolean;
  anywhere: boolean;
}

export const VISIT_PURPOSES = ['Site survey', 'Demo', 'Follow-up', 'Document collection', 'Payment collection', 'Installation check', 'Other'];
export const VISIT_OUTCOMES = ['Met customer', 'Survey done', 'Quote discussed', 'Documents collected', 'Customer not available', 'Rescheduled', 'Not interested'];

export const VISIT_STATUS: Record<VisitStatus, { label: string; color: 'gray' | 'amber' | 'green' | 'red' | 'brand' }> = {
  SCHEDULED: { label: 'Scheduled', color: 'brand' },
  CHECKED_IN: { label: 'At site', color: 'amber' },
  COMPLETED: { label: 'Done', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};

/** A check-in further than this from the pinned site is shown as a warning (same as the server). */
export const FAR_M = 500;
export const distLabel = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export function useToday(enabled = true) {
  return useQuery({ queryKey: ['attendance-today'], queryFn: () => get<Today>('/attendance/today'), enabled, staleTime: 30_000 });
}

export interface MyDay { today: Visit[]; overdue: Visit[]; stages: Pick<Stage, 'id' | 'name' | 'color' | 'kind'>[] }
export function useMyVisits(enabled = true) {
  return useQuery({ queryKey: ['my-visits'], queryFn: () => get<MyDay>('/sales/visits/my-day'), enabled });
}

/** Google Maps directions to the site (pinned point if known, else the pasted Maps link, else the address). */
export function directionsLink(l: { siteLat: number | null; siteLng: number | null; locationLink?: string | null; address: string | null; city: string | null; name: string }) {
  if (l.siteLat == null && l.locationLink) return l.locationLink;
  const dest = l.siteLat != null ? `${l.siteLat},${l.siteLng}` : [l.address, l.city].filter(Boolean).join(', ') || l.name;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
}
export const mapLink = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

// ── GPS ──

export interface Gps { lat: number; lng: number; accuracy: number }

export class GpsError extends Error {}

/** Ask the phone where it is. Rejects with a message a salesperson can act on. */
export function getPosition(timeoutMs = 20_000): Promise<Gps> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new GpsError('This browser cannot share your location.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      (e) =>
        reject(
          new GpsError(
            e.code === e.PERMISSION_DENIED
              ? 'Location is blocked. Allow location for this site in your browser settings, then try again.'
              : e.code === e.TIMEOUT
                ? 'Could not get your location in time. Step outside or turn on GPS, then try again.'
                : 'Could not get your location. Turn on GPS and try again.',
          ),
        ),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

// ── Location while on duty ──
// While the day is on and the app is open, the phone sends its position every few minutes.
// Points that fail to send (no signal) wait in localStorage and go with the next batch.

const QUEUE = 'babu.pings';
export const PING_EVERY_MS = 5 * 60_000;

type Point = Gps & { at: string };
const readQueue = (): Point[] => { try { return JSON.parse(localStorage.getItem(QUEUE) || '[]'); } catch { return []; } };

export async function sendPing() {
  let points = readQueue();
  try {
    const p = await getPosition(15_000);
    points.push({ ...p, at: new Date().toISOString() });
  } catch {
    /* no fix this time; still flush anything queued */
  }
  points = points.slice(-100);
  if (!points.length) return;
  localStorage.setItem(QUEUE, JSON.stringify(points));
  try {
    await post('/attendance/ping', { points });
    localStorage.removeItem(QUEUE);
  } catch {
    /* offline: keep them for next time */
  }
}

// ── Photos ──

/** Shrink a camera photo (often 4–8 MB) to a JPEG about 1600 px on the long side. */
export async function shrinkPhoto(file: File, max = 1600, quality = 0.8): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('That file is not a photo'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadPhoto(file: File): Promise<string> {
  const data = await shrinkPhoto(file);
  const { key } = await post<{ key: string }>('/files', { kind: 'visit', data });
  return key;
}

/** Files need the login token, so <img src> can't load them directly: fetch, then show as a blob URL. */
export async function fileUrl(key: string): Promise<string> {
  const res = await fetch(`/api/files/${key}`, { headers: { Authorization: `Bearer ${localStorage.getItem('babu.token')}` } });
  if (!res.ok) throw new Error('Could not load the photo');
  return URL.createObjectURL(await res.blob());
}

/** Order documents: PDFs go up as they are (4 MB at most), photos are shrunk first. */
export async function uploadDocument(file: File, kind: 'closure' | 'project' | 'claim' | 'payment' | 'ticket' = 'closure'): Promise<string> {
  let data: string;
  if (file.type === 'application/pdf') {
    if (file.size > 4 * 1024 * 1024) throw new Error('The PDF is too big (4 MB at most)');
    data = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(new Error('Could not read the file'));
      r.readAsDataURL(file);
    });
  } else if (file.type.startsWith('image/')) {
    data = await shrinkPhoto(file, 2000, 0.85);
  } else throw new Error('Attach a PDF or a photo');
  const { key } = await post<{ key: string }>('/files', { kind, data });
  return key;
}

/** Opens a stored file (needs the login token) in a new tab. */
export async function openFile(key: string) {
  const w = window.open('', '_blank');
  const url = await fileUrl(key);
  if (w) w.location.href = url;
  else window.open(url, '_blank');
}
