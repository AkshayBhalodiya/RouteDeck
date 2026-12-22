/**
 * Turns the common forms of an OpenStreetMap `opening_hours` value into the
 * place `openingHours.weekly` shape. Only simple weekly rules are understood,
 * for example:
 *   "Mo-Su 09:00-17:00"
 *   "Mo-Fr 09:00-13:00,14:00-18:00; Sa 10:00-14:00; Su off"
 *   "24/7"
 * Anything else (month ranges, public holidays, sunrise, "open end" and so on)
 * returns null, and the caller keeps the raw text as a note for a person to read.
 */

export const OSM_DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const PLACE_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export interface WeeklyDay {
  day: (typeof PLACE_DAYS)[number];
  closed?: boolean;
  periods?: { open: string; close: string }[];
}

const TIME = /^([01]?\d|2[0-4]):([0-5]\d)$/;

function normTime(t: string): string | null {
  const m = TIME.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  if (h === 24 && m[2] !== '00') return null;
  // The editor stores 24:00 as 00:00 (a period that closes "before" it opens runs past midnight).
  return `${String(h === 24 ? 0 : h).padStart(2, '0')}:${m[2]}`;
}

function parseDays(spec: string): number[] | null {
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const p = part.trim();
    const range = /^([A-Z][a-z])-([A-Z][a-z])$/.exec(p);
    if (range) {
      const a = OSM_DAYS.indexOf(range[1] as any);
      const b = OSM_DAYS.indexOf(range[2] as any);
      if (a < 0 || b < 0) return null;
      for (let i = a; ; i = (i + 1) % 7) {
        out.add(i);
        if (i === b) break;
      }
      continue;
    }
    const one = OSM_DAYS.indexOf(p as any);
    if (one < 0) return null;
    out.add(one);
  }
  return out.size ? [...out] : null;
}

function parsePeriods(spec: string): { open: string; close: string }[] | null {
  const periods: { open: string; close: string }[] = [];
  for (const part of spec.split(',')) {
    const m = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(part.trim());
    if (!m) return null;
    const open = normTime(m[1]);
    const close = normTime(m[2]);
    if (!open || !close) return null;
    periods.push({ open, close });
  }
  return periods.length ? periods : null;
}

export function parseOsmOpeningHours(raw: string | null | undefined): WeeklyDay[] | null {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (value === '24/7') {
    return PLACE_DAYS.map((day) => ({ day, periods: [{ open: '00:00', close: '00:00' }] }));
  }

  const days: (WeeklyDay | undefined)[] = new Array(7).fill(undefined);
  for (const ruleRaw of value.split(';')) {
    const rule = ruleRaw.trim();
    if (!rule) continue;
    // "<days> <times>" or "<days> off|closed" or just "<times>" (every day).
    const m = /^((?:[A-Z][a-z](?:-[A-Z][a-z])?)(?:,(?:[A-Z][a-z](?:-[A-Z][a-z])?))*)?\s*(.*)$/.exec(rule);
    if (!m) return null;
    const dayIdx = m[1] ? parseDays(m[1]) : [0, 1, 2, 3, 4, 5, 6];
    const rest = (m[2] || '').trim();
    if (!dayIdx) return null;
    if (/^(off|closed)$/i.test(rest)) {
      dayIdx.forEach((i) => (days[i] = { day: PLACE_DAYS[i], closed: true }));
      continue;
    }
    const periods = parsePeriods(rest);
    if (!periods) return null;
    // Later rules override earlier ones for the same day (OSM semantics).
    dayIdx.forEach((i) => (days[i] = { day: PLACE_DAYS[i], periods: periods.map((p) => ({ ...p })) }));
  }
  const result = days.filter(Boolean) as WeeklyDay[];
  return result.length ? result : null;
}
