import { TownCandidate, TravelSignal } from '../../integrations/place-lookup/place-lookup.service';

/** At most this many cities are added to a state by itself. */
export const STATE_CITIES_MAX = 12;
/** Fewer travel-guide towns than this → top up with the best-known towns. */
const STATE_CITIES_MIN = 5;
/** A town without a travel guide needs Wikipedia in this many languages to be a top-up. */
const TOP_UP_MIN_LANGUAGES = 8;

export interface RankedTown extends TownCandidate {
  languages: number;
  wikivoyage: boolean;
}

/**
 * The towns of a state that travellers go to, best known first. A town with a Wikivoyage
 * (travel guide) article is a place people visit, so those come first, by number of
 * Wikipedia languages; when there are few of them, the best-known other towns fill in.
 * Pure: the same input always gives the same list.
 */
export function chooseCities(towns: TownCandidate[], signals: Map<string, TravelSignal>, max = STATE_CITIES_MAX): RankedTown[] {
  const ranked: RankedTown[] = towns
    .filter((t) => t.wikidata && signals.has(t.wikidata))
    .map((t) => ({ ...t, ...(signals.get(t.wikidata as string) as TravelSignal) }));
  const byFame = (a: RankedTown, b: RankedTown) => b.languages - a.languages || a.name.localeCompare(b.name);
  const guided = ranked.filter((t) => t.wikivoyage).sort(byFame).slice(0, max);
  if (guided.length >= STATE_CITIES_MIN) return guided;
  const topUp = ranked
    .filter((t) => !t.wikivoyage && t.languages >= TOP_UP_MIN_LANGUAGES)
    .sort(byFame)
    .slice(0, STATE_CITIES_MIN - guided.length);
  return [...guided, ...topUp];
}

/** Names compared loosely: case, accents and a "(state)" ending don't matter. */
export function townKey(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The state's travel guide's own city list first, in its order, then the best-ranked other
 * towns until [max]. The guide is written by travellers, so it names Udaipur and Jaisalmer
 * where population-heavy ranking alone picks district towns. Pure.
 */
export function withGuideCities(guide: TownCandidate[], ranked: TownCandidate[], max = STATE_CITIES_MAX): TownCandidate[] {
  const out: TownCandidate[] = [];
  const seen = new Set<string>();
  for (const t of [...guide, ...ranked]) {
    const keys = [townKey(t.name), t.wikidata ? `wd:${t.wikidata}` : ''].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
