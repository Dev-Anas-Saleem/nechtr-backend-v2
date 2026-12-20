/**
 * Geometry of the lighting plan: pure functions, no I/O, in the style of the electrical engine.
 * Points are in plan units; `feetPerUnit` turns lengths into feet. A run's trunk starts at its
 * transformer and follows its path; each fixture joins the trunk at the nearest point on it by a
 * straight leg, so the same drawing describes a daisy chain (the trunk passes through the
 * fixtures, legs near 0) and a hub (the trunk ends at the hub, a leg to each fixture).
 */

export interface Point {
  x: number;
  y: number;
}

/** A fixture to lay out on a run. */
export interface RunFixtureInput {
  id: string;
  x: number;
  y: number;
  /** Cable up a wall or tree to the fixture, in feet. */
  riseFt: number;
}

/** A fixture's place on the run, in the order the survey wants (from the transformer). */
export interface RunStop {
  id: string;
  /** Feet of trunk from the transformer to where the fixture joins it. */
  alongFt: number;
  /** Feet of trunk from the previous stop (the first from the transformer). */
  distanceFt: number;
  /** Feet from the trunk to the fixture, the rise included. */
  legFt: number;
  /** Where the leg leaves the trunk, in plan units. */
  joint: Point;
}

export interface RunLayout {
  /** The whole drawn trunk, in feet. */
  trunkFt: number;
  /** Trunk past the last fixture, in feet: drawn but not counted as cable. */
  tailFt: number;
  /** Cable the run needs: trunk up to the last fixture plus every leg. */
  cableFt: number;
  stops: RunStop[];
}

/** Lengths are given to a tenth of a foot, as the survey shows them. */
export function roundFt(feet: number): number {
  return Math.round(feet * 10) / 10;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Length of a line through `points`, in plan units. */
export function polylineLength(points: readonly Point[]): number {
  let total = 0;

  for (let i = 1; i < points.length; i++) {
    total += distance(points[i - 1]!, points[i]!);
  }

  return total;
}

/**
 * The point on a line nearest to `point`: how far along the line it is and how far off it.
 * Ties (two segments as near) go to the one nearer the start, so a fixture at a corner joins
 * where the trunk first reaches it.
 */
export function nearestOnPolyline(
  point: Point,
  line: readonly Point[],
): { along: number; offset: number; joint: Point } {
  if (line.length === 0) {
    throw new Error('A line needs at least one point');
  }

  let best = { along: 0, offset: distance(point, line[0]!), joint: { ...line[0]! } };
  let walked = 0;

  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const length = distance(a, b);

    if (length > 0) {
      const t = clamp(
        ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / length ** 2,
      );
      const joint = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      const offset = distance(point, joint);

      // A small tolerance so floating point noise doesn't move a joint to a later segment.
      if (offset < best.offset - 1e-9) {
        best = { along: walked + t * length, offset, joint };
      }
    }

    walked += length;
  }

  return best;
}

/**
 * Lays fixtures out along a run: where each joins the trunk, the cable between them in order,
 * and each leg. `start` is the transformer; `path` the trunk's bends after it.
 */
export function layoutRun(
  start: Point,
  path: readonly Point[],
  fixtures: readonly RunFixtureInput[],
  feetPerUnit: number,
): RunLayout {
  const trunk = [start, ...path];
  const trunkFt = polylineLength(trunk) * feetPerUnit;
  const placed = fixtures
    .map((fixture) => {
      const nearest = nearestOnPolyline(fixture, trunk);

      return {
        id: fixture.id,
        alongFt: nearest.along * feetPerUnit,
        legFt: nearest.offset * feetPerUnit + fixture.riseFt,
        joint: nearest.joint,
      };
    })
    .sort((a, b) => a.alongFt - b.alongFt || a.id.localeCompare(b.id));

  let previous = 0;
  let legs = 0;

  const stops = placed.map((stop) => {
    const distanceFt = roundFt(stop.alongFt - previous);

    previous = stop.alongFt;
    legs += stop.legFt;

    return {
      id: stop.id,
      alongFt: roundFt(stop.alongFt),
      distanceFt,
      legFt: roundFt(stop.legFt),
      joint: stop.joint,
    };
  });

  return {
    trunkFt: roundFt(trunkFt),
    tailFt: roundFt(trunkFt - previous),
    cableFt: roundFt(previous + legs),
    stops,
  };
}

/** Area inside an outline (shoelace formula), in plan units squared. */
export function polygonArea(points: readonly Point[]): number {
  let twice = 0;

  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;

    twice += a.x * b.y - b.x * a.y;
  }

  return Math.abs(twice) / 2;
}

/** Whether a point is inside an outline (ray casting; a point on the edge may go either way). */
export function insidePolygon(point: Point, outline: readonly Point[]): boolean {
  let inside = false;

  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]!;
    const b = outline[j]!;

    if (a.y > point.y !== b.y > point.y) {
      const crossX = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;

      if (point.x < crossX) {
        inside = !inside;
      }
    }
  }

  return inside;
}

/**
 * The zone a point is in: the smallest one containing it, so a bed inside the front yard wins.
 * Null when it is in none.
 */
export function zoneOf<Z extends { id: string; points: readonly Point[] }>(
  point: Point,
  zones: readonly Z[],
): Z | null {
  let best: { zone: Z; area: number } | null = null;

  for (const zone of zones) {
    if (zone.points.length < 3 || !insidePolygon(point, zone.points)) {
      continue;
    }

    const area = polygonArea(zone.points);

    if (!best || area < best.area) {
      best = { zone, area };
    }
  }

  return best?.zone ?? null;
}

/**
 * Scale from a measured line: two points on the plan and the real distance between them, as a
 * contractor measures a known edge (the driveway, 40 ft) on a satellite image.
 */
export function feetPerUnitFrom(a: Point, b: Point, distanceFt: number): number {
  const units = distance(a, b);

  if (units === 0 || distanceFt <= 0) {
    throw new RangeError('The two points must differ and the distance must be positive');
  }

  return distanceFt / units;
}

function clamp(t: number): number {
  return Math.min(1, Math.max(0, t));
}
