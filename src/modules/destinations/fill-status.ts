/**
 * Version of the rules for filling an auto-added destination with places. Destinations
 * filled under an older version (v1: sights only, 6 to 12 places, raw Wikipedia intro;
 * v2: any place found, topped up with unknown ones; v3: map places with Wikipedia articles
 * only, which left hill towns with 2 or 3) are picked again once when next opened: the
 * travel guide's places and popular map places are added, and others the fill added are hidden.
 */
export const AUTO_FILL_VERSION = 4;

/** Finished under the current rules (older fills count as not done, so the app tops them up). */
export function isFillDone(f: any): boolean {
  return !!f?.finishedAt && (f?.v || 1) >= AUTO_FILL_VERSION;
}
