/**
 * Read-time normalization for places, applied in Place#toJSON.
 *
 * - Converts legacy shapes stored by older versions (contactInfo as a string,
 *   free-form openingHours, images without media) to the current API shape.
 * - Keeps `images` (legacy, string URLs) and `media` in step for one release.
 * - Leaves optional sections out of the response when they are empty, so the
 *   app can hide a section simply because its key is missing.
 */

const OPTIONAL_KEYS = [
  'shortDescription',
  'statusNote',
  'media',
  'openingHours',
  'entryFee',
  'visitDuration',
  'bestTimeToVisit',
  'tags',
  'facilities',
  'tips',
  'rules',
  'contactInfo',
  'bookingUrl',
  'reviewCount',
  'lastVerifiedAt',
  'address',
  'website',
  'rating',
];

const isEmpty = (v: any): boolean =>
  v === null ||
  v === undefined ||
  (typeof v === 'string' && v.trim() === '') ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && Object.keys(v).length === 0);

export interface PlaceMedia {
  url: string;
  caption?: string;
  credit?: string;
  isCover?: boolean;
  order?: number;
  /** 'wikipedia' for free photos added by themselves; missing for the team's own photos. */
  source?: 'wikipedia';
  sourceUrl?: string;
  licenseUrl?: string;
}

/**
 * The team's own photos replace the free Wikipedia ones: once the list has any photo
 * without `source: 'wikipedia'`, the Wikipedia photos are dropped.
 */
export function preferOwnPhotos<T extends PlaceMedia>(media: T[]): T[] {
  if (!Array.isArray(media)) return media;
  const own = media.filter((m) => m && m.source !== 'wikipedia');
  return own.length && own.length < media.length ? own : media;
}

/** Sorts media by order (cover first when orders tie) and renumbers 1..n with exactly one cover. */
export function normalizeMedia(media: PlaceMedia[] | undefined | null): PlaceMedia[] {
  if (!Array.isArray(media)) return [];
  const list = media
    .filter((m) => m && typeof m.url === 'string' && m.url.trim())
    .map((m, i) => ({ ...m, __i: i }))
    .sort(
      (a: any, b: any) =>
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        Number(!!b.isCover) - Number(!!a.isCover) ||
        a.__i - b.__i,
    );
  const coverIdx = Math.max(0, list.findIndex((m: any) => m.isCover));
  return list.map((m: any, i) => {
    const { __i, ...rest } = m;
    const out: PlaceMedia = { ...rest, url: rest.url.trim(), isCover: i === coverIdx, order: i + 1 };
    if (isEmpty(out.caption)) delete out.caption;
    if (isEmpty(out.credit)) delete out.credit;
    for (const k of ['source', 'sourceUrl', 'licenseUrl'] as const) if (isEmpty(out[k])) delete out[k];
    return out;
  });
}

/** Image URLs in display order with the cover first (the legacy `images` field). */
export function mediaToImages(media: PlaceMedia[]): string[] {
  const list = normalizeMedia(media);
  const cover = list.find((m) => m.isCover);
  return [...(cover ? [cover] : []), ...list.filter((m) => m !== cover)].map((m) => m.url);
}

/** Builds media from legacy image URLs, keeping caption/credit of URLs already in `previous`. */
export function imagesToMedia(images: string[], previous: PlaceMedia[] = []): PlaceMedia[] {
  const byUrl = new Map(normalizeMedia(previous).map((m) => [m.url, m]));
  return normalizeMedia(
    (images || [])
      .filter((u) => typeof u === 'string' && u.trim())
      .map((url, i) => {
        const prev = byUrl.get(url.trim());
        return { ...(prev || {}), url: url.trim(), isCover: i === 0, order: i + 1 };
      }),
  );
}

function normalizeContactInfo(contact: any, website: string | null | undefined) {
  let out: Record<string, any> = {};
  if (typeof contact === 'string') {
    const v = contact.trim();
    if (v) out = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? { email: v } : { phone: v };
  } else if (contact && typeof contact === 'object') {
    for (const k of ['phone', 'email', 'website']) {
      if (!isEmpty(contact[k])) out[k] = String(contact[k]).trim();
    }
  }
  if (!out.website && website) out.website = website;
  return Object.keys(out).length ? out : undefined;
}

function normalizeOpeningHours(hours: any) {
  if (!hours || typeof hours !== 'object' || Array.isArray(hours)) {
    return typeof hours === 'string' && hours.trim() ? { note: hours.trim() } : undefined;
  }
  const structured = ['timezone', 'weekly', 'specialDays', 'note'].some((k) => k in hours);
  if (structured) {
    const out: Record<string, any> = {};
    if (!isEmpty(hours.timezone)) out.timezone = hours.timezone;
    if (Array.isArray(hours.weekly) && hours.weekly.length) out.weekly = hours.weekly;
    if (Array.isArray(hours.specialDays) && hours.specialDays.length) out.specialDays = hours.specialDays;
    if (!isEmpty(hours.note)) out.note = hours.note;
    return Object.keys(out).length ? out : undefined;
  }
  // Legacy free-form object, e.g. { text: 'Open 24 hours' } or { 'mon-sun': '09:00-18:00' }.
  if (typeof hours.text === 'string' && hours.text.trim()) return { note: hours.text.trim() };
  const note = Object.entries(hours)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  return note ? { note } : undefined;
}

export function normalizePlaceOutput(out: Record<string, any>) {
  if (!out || typeof out !== 'object') return out;

  // media <-> images
  const media = normalizeMedia(out.media);
  const images: string[] = Array.isArray(out.images) ? out.images.filter(Boolean) : [];
  if (media.length) {
    out.media = media;
    out.images = mediaToImages(media);
  } else {
    out.media = imagesToMedia(images);
    out.images = images;
  }

  out.contactInfo = normalizeContactInfo(out.contactInfo, out.website);
  out.openingHours = normalizeOpeningHours(out.openingHours);

  for (const key of OPTIONAL_KEYS) {
    if (isEmpty(out[key])) delete out[key];
  }
  return out;
}

/** Lighter list representation used by /places/search and /destinations/:id/places. */
export function toPlaceSummary(place: Record<string, any>, distanceKm?: number) {
  const cover = (place.media || []).find((m: PlaceMedia) => m.isCover) || (place.media || [])[0];
  const summary: Record<string, any> = {
    id: place.id,
    name: place.name,
    category: place.category,
    status: place.status,
  };
  if (cover) summary.coverImage = { url: cover.url, ...(cover.caption ? { caption: cover.caption } : {}) };
  if (place.rating !== undefined && place.rating !== null) summary.rating = place.rating;
  if (typeof place.entryFee?.isFree === 'boolean') summary.isFree = place.entryFee.isFree;
  if (place.visitDuration) summary.visitDuration = place.visitDuration;
  if (distanceKm !== undefined) summary.distanceKm = Number(distanceKm.toFixed(2));
  return summary;
}
