import { sunTimes } from './sun-times.js';

/** Minutes between two instants. */
const apart = (a: Date | null, b: string) => Math.abs((a?.getTime() ?? 0) - Date.parse(b)) / 60_000;

describe('sun times', () => {
  it('matches published times for Dallas in summer and winter', () => {
    // NOAA: 2027-06-21 sunrise 06:20 CDT, sunset 20:38 CDT.
    const june = sunTimes('2027-06-21', 32.7767, -96.797);

    expect(apart(june.sunrise, '2027-06-21T11:20:00Z')).toBeLessThan(3);
    expect(apart(june.sunset, '2027-06-22T01:38:00Z')).toBeLessThan(3);

    // NOAA: 2027-12-21 sunrise 07:25 CST, sunset 17:25 CST.
    const december = sunTimes('2027-12-21', 32.7767, -96.797);

    expect(apart(december.sunrise, '2027-12-21T13:25:00Z')).toBeLessThan(3);
    expect(apart(december.sunset, '2027-12-21T23:25:00Z')).toBeLessThan(3);
  });

  it('works east of Greenwich and south of the equator', () => {
    // Sydney, 2027-01-15: sunrise 05:59 AEDT, sunset 20:09 AEDT.
    const sydney = sunTimes('2027-01-15', -33.8688, 151.2093);

    expect(apart(sydney.sunrise, '2027-01-14T18:59:00Z')).toBeLessThan(4);
    expect(apart(sydney.sunset, '2027-01-15T09:09:00Z')).toBeLessThan(4);
  });

  it('has no sunset in the midnight sun', () => {
    expect(sunTimes('2027-06-21', 78.22, 15.65)).toEqual({ sunrise: null, sunset: null });
  });
});
