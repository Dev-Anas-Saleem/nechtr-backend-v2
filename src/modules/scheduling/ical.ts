/**
 * A minimal iCalendar (RFC 5545) writer for read-only team calendar feeds. Times are written in
 * UTC, so calendar apps show them in each person's own time zone.
 */

export interface CalendarEvent {
  uid: string;
  /** Bumped on every change so calendar apps replace their copy. */
  sequence: number;
  updatedAt: Date;
  startsAt: Date;
  endsAt: Date;
  summary: string;
  location: string | null;
  description: string | null;
  cancelled: boolean;
}

export interface CalendarInput {
  name: string;
  events: CalendarEvent[];
}

/** 20270112T003000Z */
export function icalTime(at: Date): string {
  return at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** Escapes a TEXT value: backslash, semicolon, comma and line breaks. */
export function icalText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Folds a content line at 75 octets (continuation lines start with a space), never splitting a
 * multi-byte character.
 */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();

  if (encoder.encode(line).length <= 75) {
    return line;
  }

  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;

    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
    }

    current += char;
    currentBytes += bytes;
  }

  parts.push(current);

  return parts.join('\r\n ');
}

export function buildCalendar(input: CalendarInput): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Nechtr//Team calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icalText(input.name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M',
  ];

  for (const event of input.events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `SEQUENCE:${event.sequence}`,
      `DTSTAMP:${icalTime(event.updatedAt)}`,
      `LAST-MODIFIED:${icalTime(event.updatedAt)}`,
      `DTSTART:${icalTime(event.startsAt)}`,
      `DTEND:${icalTime(event.endsAt)}`,
      `SUMMARY:${icalText(event.summary)}`,
      ...(event.location ? [`LOCATION:${icalText(event.location)}`] : []),
      ...(event.description ? [`DESCRIPTION:${icalText(event.description)}`] : []),
      `STATUS:${event.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');

  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
