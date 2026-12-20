import { WEEK_DAY_BY_INDEX } from '../../common/constants/place-meta';
import { ItineraryWarningCode, PlaceStatus } from '../../common/enums';
import { timeToMinutes } from '../../common/utils/validation.util';

export interface ItineraryWarning {
  code: ItineraryWarningCode;
  itemId: string;
  message: string;
}

interface WarnItem {
  id: string;
  name: string;
  placeId: string | null;
  startTime: string | null;
  endTime: string | null;
  durationMinutes: number | null;
}

interface WarnPlace {
  name: string;
  status: string;
  statusNote?: string;
  openingHours?: {
    weekly?: { day: string; closed?: boolean; periods?: { open: string; close: string }[] }[];
    specialDays?: { date: string; closed?: boolean; periods?: { open: string; close: string }[]; note?: string }[];
  } | null;
}

const fmtRange = (s: number, e: number) => {
  const f = (m: number) => {
    const t = ((m % 1440) + 1440) % 1440;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  return s === e ? f(s) : `${f(s)}–${f(e)}`;
};

/** [start, end] in minutes; end = endTime, or start + durationMinutes, or start. */
function interval(item: WarnItem): [number, number] | null {
  if (!item.startTime) return null;
  const start = timeToMinutes(item.startTime);
  if (item.endTime) return [start, timeToMinutes(item.endTime)];
  if (item.durationMinutes) return [start, start + item.durationMinutes];
  return [start, start];
}

const DAY_NAMES: Record<string, string> = {
  MON: 'Mondays', TUE: 'Tuesdays', WED: 'Wednesdays', THU: 'Thursdays', FRI: 'Fridays', SAT: 'Saturdays', SUN: 'Sundays',
};

/**
 * Non-blocking warnings for the items of one itinerary day.
 * Only checks what is known: no date means no weekday/special-day checks,
 * no times means no overlap or opening-hours checks.
 *
 * @param onlyItemId  limit warnings to one item (used after creating/updating it)
 */
export function computeDayWarnings(
  dayDate: string | null,
  items: WarnItem[],
  places: Map<string, WarnPlace>,
  onlyItemId?: string,
): ItineraryWarning[] {
  const warnings: ItineraryWarning[] = [];
  const weekday = dayDate ? WEEK_DAY_BY_INDEX[new Date(`${dayDate.slice(0, 10)}T00:00:00Z`).getUTCDay()] : null;

  for (const item of items) {
    if (onlyItemId && item.id !== onlyItemId) continue;
    const place = item.placeId ? places.get(item.placeId) : undefined;
    const iv = interval(item);

    if (place) {
      // PLACE_CLOSED
      let closedMsg: string | null = null;
      let periods: { open: string; close: string }[] | null = null;
      if (place.status === PlaceStatus.TEMPORARILY_CLOSED || place.status === PlaceStatus.PERMANENTLY_CLOSED) {
        closedMsg = `${place.name} is ${place.status === PlaceStatus.TEMPORARILY_CLOSED ? 'temporarily' : 'permanently'} closed${place.statusNote ? ` (${place.statusNote})` : ''}`;
      } else if (dayDate && place.openingHours) {
        const date = dayDate.slice(0, 10);
        const special = place.openingHours.specialDays?.find((d) => d.date === date);
        const weekly = place.openingHours.weekly?.find((w) => w.day === weekday);
        if (special) {
          if (special.closed) closedMsg = `${place.name} is closed on ${date}${special.note ? ` (${special.note})` : ''}`;
          else if (special.periods?.length) periods = special.periods;
        } else if (weekly) {
          if (weekly.closed) closedMsg = `${place.name} is closed on ${DAY_NAMES[weekly.day] || weekly.day}`;
          else if (weekly.periods?.length) periods = weekly.periods;
        }
      }
      if (closedMsg) {
        warnings.push({ code: ItineraryWarningCode.PLACE_CLOSED, itemId: item.id, message: closedMsg });
      } else if (periods && iv) {
        // OUTSIDE_HOURS: the visit must fit inside one opening period (periods may pass midnight).
        const fits = periods.some((p) => {
          const open = timeToMinutes(p.open);
          let close = timeToMinutes(p.close);
          if (close <= open) close += 1440;
          return [0, 1440].some((shift) => iv[0] + shift >= open && iv[1] + shift <= close);
        });
        if (!fits) {
          const hours = periods.map((p) => `${p.open}–${p.close}`).join(', ');
          warnings.push({
            code: ItineraryWarningCode.OUTSIDE_HOURS,
            itemId: item.id,
            message: `${fmtRange(iv[0], iv[1])} is outside ${place.name}'s opening hours (${hours})`,
          });
        }
      }
    }

    // TIME_OVERLAP
    if (iv) {
      for (const other of items) {
        if (other.id === item.id) continue;
        const ov = interval(other);
        if (!ov) continue;
        const overlaps = (iv[0] < ov[1] && ov[0] < iv[1]) || iv[0] === ov[0];
        if (overlaps) {
          warnings.push({
            code: ItineraryWarningCode.TIME_OVERLAP,
            itemId: item.id,
            message: `Overlaps with "${other.name}" (${fmtRange(ov[0], ov[1])})`,
          });
          break;
        }
      }
    }
  }
  return warnings;
}
