/**
 * Version of the rules for filling an auto-added destination with places. Destinations
 * filled under an older version (v1: sights only, 6 to 12 places, raw Wikipedia intro;
 * v2: any place found, topped up with unknown ones) are picked again once when next opened:
 * popular places are added and less known ones that the fill added are hidden.
 */
export const AUTO_FILL_VERSION = 3;

/** Finished under the current rules (older fills count as not done, so the app tops them up). */
export function isFillDone(f: any): boolean {
  return !!f?.finishedAt && (f?.v || 1) >= AUTO_FILL_VERSION;
}
