/**
 * Data quality for places (Part C2): which editor sections are filled, and Mongo
 * filters that find places missing a section. Both use the same rules, so a
 * place counted as "missing hours" in the summary is exactly what the filter returns.
 */

export const QUALITY_SECTIONS = [
  'description',
  'address',
  'photos',
  'hours',
  'price',
  'visit',
  'tags',
  'tips',
  'contact',
] as const;
export type QualitySection = (typeof QUALITY_SECTIONS)[number];

export const QUALITY_SECTION_LABELS: Record<QualitySection, string> = {
  description: 'Short and long description',
  address: 'Address',
  photos: 'Photos',
  hours: 'Opening hours',
  price: 'Entry fee',
  visit: 'Visit info',
  tags: 'Tags or facilities',
  tips: 'Tips or rules',
  contact: 'Contact or links',
};

/** "Not verified in 6 months". */
export const STALE_AFTER_DAYS = 182;

const filled = (v: any) =>
  v !== null &&
  v !== undefined &&
  !(typeof v === 'string' && !v.trim()) &&
  !(Array.isArray(v) && v.length === 0) &&
  !(typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && Object.keys(v).length === 0);

/** Section checks on a raw place document (lean object or toObject()). */
const SECTION_FILLED: Record<QualitySection, (p: Record<string, any>) => boolean> = {
  description: (p) => filled(p.shortDescription) && filled(p.description),
  address: (p) => filled(p.address),
  photos: (p) => filled(p.media) || filled(p.images),
  hours: (p) => Array.isArray(p.openingHours?.weekly) && p.openingHours.weekly.length > 0,
  price: (p) => typeof p.entryFee?.isFree === 'boolean',
  visit: (p) => filled(p.visitDuration) || filled(p.bestTimeToVisit),
  tags: (p) => filled(p.tags) || filled(p.facilities),
  tips: (p) => filled(p.tips) || filled(p.rules),
  contact: (p) => filled(p.contactInfo) || filled(p.bookingUrl) || filled(p.website),
};

export function placeCompleteness(p: Record<string, any>) {
  const missing = QUALITY_SECTIONS.filter((s) => !SECTION_FILLED[s](p));
  return {
    score: QUALITY_SECTIONS.length - missing.length,
    total: QUALITY_SECTIONS.length,
    missing,
  };
}

export function isStale(p: { lastVerifiedAt?: Date | string | null }, now = Date.now()) {
  if (!p.lastVerifiedAt) return true;
  return now - new Date(p.lastVerifiedAt).getTime() > STALE_AFTER_DAYS * 86_400_000;
}

const empty = (path: string) => ({
  $or: [{ [path]: { $exists: false } }, { [path]: null }, { [path]: '' }, { [path]: { $size: 0 } }, { [path]: {} }],
});
const emptyArray = (path: string) => ({
  $or: [{ [path]: { $exists: false } }, { [path]: null }, { [path]: { $size: 0 } }],
});

/** Mongo condition for "this section is missing". */
export const MISSING_FILTER: Record<QualitySection, Record<string, any>> = {
  description: { $or: [empty('shortDescription'), empty('description')] },
  address: empty('address'),
  photos: { $and: [emptyArray('media'), emptyArray('images')] },
  hours: { 'openingHours.weekly.0': { $exists: false } },
  price: { 'entryFee.isFree': { $not: { $type: 'bool' } } },
  visit: { $and: [empty('visitDuration'), empty('bestTimeToVisit')] },
  tags: { $and: [emptyArray('tags'), emptyArray('facilities')] },
  tips: { $and: [emptyArray('tips'), emptyArray('rules')] },
  contact: { $and: [empty('contactInfo'), empty('bookingUrl'), empty('website')] },
};

export function staleFilter(now = Date.now()) {
  return {
    $or: [
      { lastVerifiedAt: { $exists: false } },
      { lastVerifiedAt: null },
      { lastVerifiedAt: { $lt: new Date(now - STALE_AFTER_DAYS * 86_400_000) } },
    ],
  };
}

/** AND of every requested "missing" section, plus "not verified in 6 months" when asked. */
export function qualityFilter(missing: QualitySection[] = [], unverified = false) {
  const and: Record<string, any>[] = missing.map((s) => MISSING_FILTER[s]);
  if (unverified) and.push(staleFilter());
  return and.length ? { $and: and } : null;
}
