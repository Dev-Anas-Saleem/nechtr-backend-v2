/**
 * Calendar dates for client care, as YYYY-MM-DD strings in the company's time zone: warranty
 * ends, terms and when the next visit is due. Pure, so the rules are tested on their own.
 */

const DAY_MS = 86_400_000;

/** Months a "lifetime" warranty is stored as. */
export const LIFETIME_MONTHS = 1200;

/** Today in a time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now = new Date()): string {
  return dateIn(timeZone, now);
}

/** The calendar date of an instant in a time zone. */
export function dateIn(timeZone: string, at: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/**
 * Adds whole months, keeping the day of the month where it exists and using the month's last
 * day where it doesn't (Jan 31 + 1 month = Feb 28 or 29).
 */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = parse(date);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();

  return format(targetYear, targetMonth, Math.min(day, lastDay));
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = parse(date);
  const at = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);

  return format(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = parse(from);
  const [ty, tm, td] = parse(to);

  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / DAY_MS);
}

/**
 * When a warranty of `months` that starts on `startsOn` ends: the last day it covers. Null when
 * there is no warranty to speak of (unknown or zero months).
 */
export function warrantyEndsOn(startsOn: string, months: number | null): string | null {
  if (months === null || months <= 0) {
    return null;
  }

  return addDays(addMonths(startsOn, months), -1);
}

export type WarrantyState = 'none' | 'active' | 'ending_soon' | 'expired';

/** Where a warranty stands today; ending_soon within `soonDays` of its end. */
export function warrantyState(
  endsOn: string | null,
  today: string,
  soonDays: number,
): { state: WarrantyState; daysLeft: number | null } {
  if (!endsOn) {
    return { state: 'none', daysLeft: null };
  }

  const daysLeft = daysBetween(today, endsOn);

  if (daysLeft < 0) {
    return { state: 'expired', daysLeft };
  }

  return { state: daysLeft <= soonDays ? 'ending_soon' : 'active', daysLeft };
}

/** Months between maintenance visits for a number of visits a year (2 a year: every 6 months). */
export function visitIntervalMonths(visitsPerYear: number): number {
  return Math.max(1, Math.round(12 / visitsPerYear));
}

/** The first maintenance visit of a new agreement: one interval after it starts. */
export function firstVisitDue(startsOn: string, visitsPerYear: number): string {
  return addMonths(startsOn, visitIntervalMonths(visitsPerYear));
}

/**
 * When the visit after this one is due. Done early, the cadence holds (counted from when it was
 * due); done late, it counts from when it was done, so the client isn't owed two visits at once.
 */
export function nextVisitDue(dueOn: string | null, doneOn: string, visitsPerYear: number): string {
  const from = dueOn && dueOn > doneOn ? dueOn : doneOn;

  return addMonths(from, visitIntervalMonths(visitsPerYear));
}

/** The last day of a term of `months` that starts on `startsOn`. */
export function termEndsOn(startsOn: string, months: number): string {
  return addDays(addMonths(startsOn, months), -1);
}

function parse(date: string): [number, number, number] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);

  if (!match) {
    throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  }

  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function format(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
