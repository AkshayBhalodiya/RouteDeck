/**
 * Decimal-safe monetary arithmetic using integer minor units (e.g., paise/cents).
 * Avoids IEEE-754 floating-point drift in budget & expense calculations.
 */
export function toMinorUnits(amount: number): number {
  if (!Number.isFinite(amount)) {
    return 0;
  }
  return Math.round(amount * 100);
}

export function fromMinorUnits(minor: number): number {
  return Math.round(minor) / 100;
}

export function sumAmounts(amounts: number[]): number {
  const totalMinor = amounts.reduce((acc, val) => acc + toMinorUnits(val), 0);
  return fromMinorUnits(totalMinor);
}

export function subtractAmounts(a: number, b: number): number {
  return fromMinorUnits(toMinorUnits(a) - toMinorUnits(b));
}
