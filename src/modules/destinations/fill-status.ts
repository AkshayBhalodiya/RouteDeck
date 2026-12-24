/**
 * Version of the rules for filling an auto-added destination with places. Destinations
 * filled under an older version (v1: sights only, 6 to 12 places, raw Wikipedia intro)
 * are topped up once when next opened.
 */
export const AUTO_FILL_VERSION = 2;

/** Finished under the current rules (older fills count as not done, so the app tops them up). */
export function isFillDone(f: any): boolean {
  return !!f?.finishedAt && (f?.v || 1) >= AUTO_FILL_VERSION;
}
