import { previewRuns, zonedTime, type PreviewSchedule } from './schedule-preview.js';

const DALLAS = { latitude: 32.7767, longitude: -96.797 };

const duskToEleven: PreviewSchedule = {
  id: 's1',
  name: 'Dusk to 11',
  days: [0, 1, 2, 3, 4, 5, 6],
  on: { trigger: 'sunset', time: null, offsetMinutes: 15 },
  off: { trigger: 'time', time: '23:00', offsetMinutes: 0 },
};

describe('schedule preview', () => {
  it('turns local clock times into instants across daylight saving', () => {
    expect(zonedTime('2027-01-10', '23:00', 'America/Chicago').toISOString()).toBe(
      '2027-01-11T05:00:00.000Z',
    );
    expect(zonedTime('2027-07-10', '23:00', 'America/Chicago').toISOString()).toBe(
      '2027-07-11T04:00:00.000Z',
    );
    // 2027-03-14 is the spring change in the US; 06:00 is after it.
    expect(zonedTime('2027-03-14', '06:00', 'America/Chicago').toISOString()).toBe(
      '2027-03-14T11:00:00.000Z',
    );
  });

  it('runs sunset plus an offset to a clock time, on the chosen days', () => {
    const runs = previewRuns({
      schedules: [{ ...duskToEleven, days: [1, 3, 5] }],
      timeZone: 'America/Chicago',
      location: DALLAS,
      from: '2027-12-20', // a Monday
      days: 7,
    });

    expect(runs.map((run) => run.date)).toEqual(['2027-12-20', '2027-12-22', '2027-12-24']);

    const first = runs[0]!;

    // Sunset is about 17:24 CST, so on at about 17:39.
    expect(Math.abs(first.onAt!.getTime() - Date.parse('2027-12-20T23:39:00Z'))).toBeLessThan(
      4 * 60_000,
    );
    expect(first.offAt!.toISOString()).toBe('2027-12-21T05:00:00.000Z');
  });

  it('moves an off time that comes before the on time to the next morning', () => {
    const [run] = previewRuns({
      schedules: [
        {
          ...duskToEleven,
          off: { trigger: 'sunrise', time: null, offsetMinutes: -30 },
        },
      ],
      timeZone: 'America/Chicago',
      location: DALLAS,
      from: '2027-06-21',
      days: 1,
    });

    expect(run!.offAt!.getTime()).toBeGreaterThan(run!.onAt!.getTime());
    expect(run!.offAt!.toISOString().slice(0, 10)).toBe('2027-06-22');
  });

  it('says why sun times are missing without a location', () => {
    const [run] = previewRuns({
      schedules: [duskToEleven],
      timeZone: 'America/Chicago',
      location: null,
      from: '2027-06-21',
      days: 1,
    });

    expect(run).toMatchObject({ onAt: null, note: expect.stringMatching(/no map location/) });
    expect(run!.offAt).not.toBeNull();
  });
});
