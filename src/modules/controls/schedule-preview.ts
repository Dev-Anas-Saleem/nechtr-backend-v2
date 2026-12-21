import type { ScheduleTrigger } from '../../database/schema/index.js';
import { sunTimes } from './sun-times.js';

const DAY_MS = 86_400_000;

export interface PreviewTrigger {
  trigger: ScheduleTrigger;
  time: string | null;
  offsetMinutes: number;
}

export interface PreviewSchedule {
  id: string;
  name: string;
  days: number[];
  on: PreviewTrigger;
  off: PreviewTrigger;
}

export interface PreviewRun {
  scheduleId: string;
  name: string;
  /** The local day it switches on. */
  date: string;
  onAt: Date | null;
  offAt: Date | null;
  /** Why a time is missing: the property has no coordinates, or the sun doesn't set that day. */
  note: string | null;
}

export interface PreviewInput {
  schedules: PreviewSchedule[];
  timeZone: string;
  location: { latitude: number; longitude: number } | null;
  /** First local day, YYYY-MM-DD. */
  from: string;
  days: number;
}

/**
 * When each schedule will switch on and off over the next days, in real instants: clock times
 * in the controller's time zone (daylight saving included), sunset and sunrise at the property.
 * An off time that is not after the on time is the next morning (sunset to sunrise).
 */
export function previewRuns(input: PreviewInput): PreviewRun[] {
  const runs: PreviewRun[] = [];

  for (let i = 0; i < input.days; i++) {
    const date = shiftDate(input.from, i);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();

    for (const schedule of input.schedules) {
      if (!schedule.days.includes(weekday)) {
        continue;
      }

      const on = resolve(schedule.on, date, input);
      let off = resolve(schedule.off, date, input);

      if (on.at && off.at && off.at <= on.at) {
        off = resolve(schedule.off, shiftDate(date, 1), input);
      }

      runs.push({
        scheduleId: schedule.id,
        name: schedule.name,
        date,
        onAt: on.at,
        offAt: off.at,
        note: on.note ?? off.note,
      });
    }
  }

  return runs.sort(
    (a, b) => (a.onAt?.getTime() ?? Infinity) - (b.onAt?.getTime() ?? Infinity) || 0,
  );
}

function resolve(
  trigger: PreviewTrigger,
  date: string,
  input: PreviewInput,
): { at: Date | null; note: string | null } {
  if (trigger.trigger === 'time') {
    return { at: zonedTime(date, trigger.time ?? '00:00', input.timeZone), note: null };
  }

  if (!input.location) {
    return { at: null, note: 'The property has no map location, so sun times are unknown' };
  }

  const sun = sunTimes(date, input.location.latitude, input.location.longitude);
  const base = trigger.trigger === 'sunset' ? sun.sunset : sun.sunrise;

  if (!base) {
    return { at: null, note: `No ${trigger.trigger} there that day` };
  }

  // To the minute: the formulas are good to a minute or two, and controllers switch by minutes.
  const at = Math.round(base.getTime() / 60_000 + trigger.offsetMinutes) * 60_000;

  return { at: new Date(at), note: null };
}

/** The instant a local date and "HH:MM" clock time happen in a time zone. */
export function zonedTime(date: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  // Correct twice so a time next to a daylight-saving change lands on the right side.
  let at = wall - offsetMs(timeZone, new Date(wall));

  at = wall - offsetMs(timeZone, new Date(at));

  return new Date(at);
}

/** How far a time zone's clock is ahead of UTC at an instant. */
function offsetMs(timeZone: string, at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const local = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );

  return local - Math.floor(at.getTime() / 1000) * 1000;
}

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
