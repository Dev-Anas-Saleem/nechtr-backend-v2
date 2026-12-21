/**
 * Sunrise and sunset at a place on a date, to within a minute or two: the usual solar position
 * formulas (as in NOAA's calculator and the suncalc library), with the sun's edge at 0.833
 * degrees below the horizon for refraction. Used to preview when a sunset schedule switches;
 * the controller works the times out itself.
 */

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J1970 = 2_440_588;
const J2000 = 2_451_545;
const J0 = 0.0009;
const OBLIQUITY = RAD * 23.4397;
const SUN_ALTITUDE = RAD * -0.833;

export interface SunTimes {
  /** Null on a day the sun never rises or never sets there (far north or south). */
  sunrise: Date | null;
  sunset: Date | null;
}

/**
 * The sunrise and sunset of a local calendar day (YYYY-MM-DD) at a place. Longitude is east
 * positive, so most of North America is negative.
 */
export function sunTimes(date: string, latitude: number, longitude: number): SunTimes {
  const lw = RAD * -longitude;
  const phi = RAD * latitude;
  // Local noon of that day, roughly, so the right solar transit is found.
  const noon = Date.parse(`${date}T12:00:00Z`) - (longitude / 15) * 3_600_000;
  const days = noon / DAY_MS - 0.5 + J1970 - J2000;
  const cycle = Math.round(days - J0 - lw / (2 * Math.PI));
  const approxTransit = J0 + lw / (2 * Math.PI) + cycle;
  const anomaly = RAD * (357.5291 + 0.98560028 * approxTransit);
  const center =
    RAD *
    (1.9148 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly) + 0.0003 * Math.sin(3 * anomaly));
  const longitudeOfSun = anomaly + center + RAD * 102.9372 + Math.PI;
  const declination = Math.asin(Math.sin(longitudeOfSun) * Math.sin(OBLIQUITY));
  const transit =
    J2000 + approxTransit + 0.0053 * Math.sin(anomaly) - 0.0069 * Math.sin(2 * longitudeOfSun);
  const cosHour =
    (Math.sin(SUN_ALTITUDE) - Math.sin(phi) * Math.sin(declination)) /
    (Math.cos(phi) * Math.cos(declination));

  if (cosHour < -1 || cosHour > 1) {
    return { sunrise: null, sunset: null };
  }

  const hourAngle = Math.acos(cosHour);
  const setApprox = J0 + (hourAngle + lw) / (2 * Math.PI) + cycle;
  const set =
    J2000 + setApprox + 0.0053 * Math.sin(anomaly) - 0.0069 * Math.sin(2 * longitudeOfSun);
  const rise = transit - (set - transit);

  return { sunrise: fromJulian(rise), sunset: fromJulian(set) };
}

function fromJulian(julian: number): Date {
  return new Date(Math.round((julian + 0.5 - J1970) * DAY_MS));
}
