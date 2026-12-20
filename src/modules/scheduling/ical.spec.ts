import { buildCalendar, foldLine, icalText, icalTime } from './ical.js';

describe('iCalendar feed', () => {
  it('writes UTC times without separators', () => {
    expect(icalTime(new Date('2027-01-12T00:30:00.000Z'))).toBe('20270112T003000Z');
  });

  it('escapes text values', () => {
    expect(icalText('Pat, Jo; back\\yard\nGate 1234')).toBe(
      'Pat\\, Jo\\; back\\\\yard\\nGate 1234',
    );
  });

  it('folds long lines at 75 octets without splitting characters', () => {
    const line = `SUMMARY:${'é'.repeat(80)}`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    const encoder = new TextEncoder();

    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => encoder.encode(part).length <= 75)).toBe(true);
    expect(parts.slice(1).every((part) => part.startsWith(' '))).toBe(true);
    expect(parts.map((part, i) => (i === 0 ? part : part.slice(1))).join('')).toBe(line);
  });

  it('builds a calendar with confirmed and cancelled events', () => {
    const text = buildCalendar({
      name: 'Glow Co (Nechtr)',
      events: [
        {
          uid: 'a@nechtr',
          sequence: 2,
          updatedAt: new Date('2027-01-01T10:00:00Z'),
          startsAt: new Date('2027-01-12T00:30:00Z'),
          endsAt: new Date('2027-01-12T01:30:00Z'),
          summary: 'Night demo: Pat Johnson',
          location: '12 Oak Lane, Austin, TX 78701',
          description: 'Night demo\nPhone: +15125550100',
          cancelled: false,
        },
        {
          uid: 'b@nechtr',
          sequence: 3,
          updatedAt: new Date('2027-01-01T10:00:00Z'),
          startsAt: new Date('2027-01-13T15:00:00Z'),
          endsAt: new Date('2027-01-13T16:00:00Z'),
          summary: 'Consultation',
          location: null,
          description: null,
          cancelled: true,
        },
      ],
    });

    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(text).toContain('X-WR-CALNAME:Glow Co (Nechtr)');
    expect(text).toContain('DTSTART:20270112T003000Z');
    expect(text).toContain('LOCATION:12 Oak Lane\\, Austin\\, TX 78701');
    expect(text).toContain('STATUS:CONFIRMED');
    expect(text).toContain('STATUS:CANCELLED');
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(text).not.toMatch(/[^\r]\n/);
  });
});
