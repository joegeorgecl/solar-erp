import { useState } from 'react';
import { Check, Copy, Crosshair, ExternalLink, MapPin, Navigation, Share2 } from 'lucide-react';
import { Button, Input, useToast } from './ui';
import { directionsLink, getPosition, mapLink, parseLatLng } from '../lib/field';

/** Where a site is: a point, and/or the Google Maps link someone pasted (short links carry no point). */
export interface SiteLocation { siteLat: number | null; siteLng: number | null; locationLink: string | null }

/** The text the location field starts with: the pasted link if there is one, else "lat, lng". */
export function locationText(l?: Partial<SiteLocation> | null) {
  if (l?.locationLink) return l.locationLink;
  if (l?.siteLat != null && l.siteLng != null) return `${l.siteLat}, ${l.siteLng}`;
  return '';
}

/** Turns what was typed into the fields to save, or a message saying what is wrong. */
export function readLocation(text: string): SiteLocation | string {
  const t = text.trim();
  if (!t) return { siteLat: null, siteLng: null, locationLink: null };
  const point = parseLatLng(t);
  if (/^https?:\/\//i.test(t)) return { siteLat: point?.lat ?? null, siteLng: point?.lng ?? null, locationLink: t };
  if (point) return { siteLat: point.lat, siteLng: point.lng, locationLink: null };
  return 'Paste a Google Maps link, or type the point as latitude, longitude (like 10.5276, 76.2144)';
}

/** A link that opens the site on a map, or null when nothing is known. */
export function siteMapUrl(l: SiteLocation) {
  if (l.siteLat != null && l.siteLng != null) return mapLink(l.siteLat, l.siteLng);
  return l.locationLink;
}

/** Text field for the site location with a "use where I am" button; shows what was understood. */
export function SiteLocationInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState('');
  const read = value.trim() ? readLocation(value) : null;
  async function here() {
    setLocating(true);
    setNote('');
    try {
      const p = await getPosition();
      onChange(`${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`);
      if (p.accuracy > 100) setNote(`Your phone places you within about ${p.accuracy} m. Stand at the site with GPS on for a closer point.`);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setLocating(false);
    }
  }
  return (
    <div>
      <div className="flex gap-2">
        <Input aria-label="Site location" value={value} onChange={(e) => { setNote(''); onChange(e.target.value); }} placeholder="Paste the Google Maps link, or 10.5276, 76.2144" />
        <Button type="button" variant="secondary" loading={locating} onClick={here} title="Use where I am now"><Crosshair className="size-4" /> Here</Button>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {!read ? 'In Google Maps, drop a pin on the house, tap Share and copy the link. At the site, tap Here.'
          : typeof read === 'string' ? <span className="text-red-600">{read}</span>
          : read.siteLat != null ? <span className="text-emerald-700">Point found: {read.siteLat}, {read.siteLng}</span>
          : 'Link saved as it is. Short links have no point in them, so distance checks at check-in will use the first visit instead.'}
      </p>
      {note && <p className="mt-1 text-xs text-amber-700">{note}</p>}
    </div>
  );
}

/** Buttons to open, copy and share the site location, e.g. to send to field staff or the service team. */
export function LocationActions({ place, loc, compact }: { place: { name: string; code?: string; phone?: string; address: string | null; city: string | null }; loc: SiteLocation; compact?: boolean }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const url = siteMapUrl(loc);
  if (!url) return null;
  const message = [
    `${place.name}${place.code ? ` (${place.code})` : ''}`,
    place.phone && `Phone: ${place.phone}`,
    [place.address, place.city].filter(Boolean).join(', ') && `Address: ${[place.address, place.city].filter(Boolean).join(', ')}`,
    `Location: ${url}`,
  ].filter(Boolean).join('\n');
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('err', 'Could not copy. Long-press the map link to copy it.');
    }
  }
  const size = compact ? 'size-3.5' : 'size-4';
  return (
    <div className="flex flex-wrap gap-2">
      <a href={url} target="_blank" rel="noreferrer"><Button variant="secondary"><MapPin className={size} /> Open map</Button></a>
      <a href={directionsLink({ ...loc, address: place.address, city: place.city, name: place.name })} target="_blank" rel="noreferrer"><Button variant="secondary"><Navigation className={size} /> Directions</Button></a>
      <Button variant="secondary" onClick={copy}>{copied ? <Check className={size} /> : <Copy className={size} />} {copied ? 'Copied' : 'Copy'}</Button>
      <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"><Button variant="secondary"><Share2 className={size} /> WhatsApp</Button></a>
      {!compact && loc.locationLink && loc.siteLat != null && <a href={loc.locationLink} target="_blank" rel="noreferrer" className="self-center text-xs text-slate-500 hover:underline"><ExternalLink className="inline size-3" /> Link as pasted</a>}
    </div>
  );
}
