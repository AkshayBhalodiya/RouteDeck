import { BadRequestException } from '@nestjs/common';

export interface FieldError {
  field: string;
  message: string;
}

/**
 * A 400 response in the same shape as class-validator errors:
 * { message: 'Validation failed', error: { code: 'VALIDATION_ERROR', details: [{ field, message }] } }
 */
export function fieldErrors(details: FieldError[]): BadRequestException {
  return new BadRequestException({
    message: 'Validation failed',
    code: 'VALIDATION_ERROR',
    details,
  });
}

export function fieldError(field: string, message: string): BadRequestException {
  return fieldErrors([{ field, message }]);
}

/** Escapes a user string for safe use inside a MongoDB $regex. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 'HH:mm' -> minutes since midnight. */
export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** minutes since midnight -> 'HH:mm' (wraps past midnight). */
export function minutesToTime(total: number): string {
  const t = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
