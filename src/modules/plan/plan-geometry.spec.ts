import {
  feetPerUnitFrom,
  insidePolygon,
  layoutRun,
  nearestOnPolyline,
  polygonArea,
  polylineLength,
  zoneOf,
} from './plan-geometry.js';

describe('plan geometry', () => {
  it('measures a line through its bends', () => {
    expect(
      polylineLength([
        { x: 0, y: 0 },
        { x: 30, y: 0 },
        { x: 30, y: 40 },
      ]),
    ).toBe(70);
    expect(polylineLength([{ x: 5, y: 5 }])).toBe(0);
  });

  it('finds the nearest point on a line, and how far along it is', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ];

    expect(nearestOnPolyline({ x: 40, y: 8 }, line)).toEqual({
      along: 40,
      offset: 8,
      joint: { x: 40, y: 0 },
    });
    expect(nearestOnPolyline({ x: 110, y: 30 }, line)).toMatchObject({ along: 130, offset: 10 });
    // Past the end: joins at the end.
    expect(nearestOnPolyline({ x: 100, y: 70 }, line)).toMatchObject({ along: 150, offset: 20 });
  });

  it('lays out a daisy chain: the trunk passes through each fixture', () => {
    const layout = layoutRun(
      { x: 0, y: 0 },
      [{ x: 55, y: 0 }],
      [
        { id: 'c', x: 55, y: 0, riseFt: 0 },
        { id: 'a', x: 30, y: 0, riseFt: 0 },
        { id: 'b', x: 40, y: 0, riseFt: 0 },
      ],
      1,
    );

    expect(layout.stops.map((stop) => [stop.id, stop.distanceFt, stop.legFt])).toEqual([
      ['a', 30, 0],
      ['b', 10, 0],
      ['c', 15, 0],
    ]);
    expect(layout).toMatchObject({ trunkFt: 55, tailFt: 0, cableFt: 55 });
  });

  it('lays out a hub: legs fan out from the end of the trunk', () => {
    const layout = layoutRun(
      { x: 0, y: 0 },
      [{ x: 80, y: 0 }],
      [
        { id: 'a', x: 92, y: 0, riseFt: 0 },
        { id: 'b', x: 80, y: 15, riseFt: 0 },
        { id: 'c', x: 80, y: -9, riseFt: 0 },
      ],
      1,
    );

    expect(layout.stops.map((stop) => [stop.distanceFt, stop.legFt])).toEqual([
      [80, 12],
      [0, 15],
      [0, 9],
    ]);
    expect(layout.cableFt).toBe(116);
  });

  it('scales plan units to feet, counts the rise, and leaves the tail out of the cable', () => {
    const layout = layoutRun(
      { x: 0, y: 0 },
      [{ x: 400, y: 0 }],
      [{ id: 'eave', x: 200, y: 30, riseFt: 12 }],
      0.25,
    );

    expect(layout.stops[0]).toMatchObject({ alongFt: 50, distanceFt: 50, legFt: 19.5 });
    expect(layout).toMatchObject({ trunkFt: 100, tailFt: 50, cableFt: 69.5 });
  });

  it('runs every fixture straight from the transformer when the path is empty', () => {
    const layout = layoutRun({ x: 0, y: 0 }, [], [{ id: 'a', x: 3, y: 4, riseFt: 0 }], 2);

    expect(layout.stops[0]).toMatchObject({ distanceFt: 0, legFt: 10 });
    expect(layout).toMatchObject({ trunkFt: 0, cableFt: 10 });
  });

  it('measures zones and finds the smallest zone around a point', () => {
    const yard = {
      id: 'yard',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 60 },
        { x: 0, y: 60 },
      ],
    };
    const bed = {
      id: 'bed',
      points: [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 20, y: 30 },
      ],
    };

    expect(polygonArea(yard.points)).toBe(6000);
    expect(polygonArea(bed.points)).toBe(200);
    expect(insidePolygon({ x: 20, y: 15 }, bed.points)).toBe(true);
    expect(insidePolygon({ x: 12, y: 28 }, bed.points)).toBe(false);
    expect(zoneOf({ x: 20, y: 15 }, [yard, bed])?.id).toBe('bed');
    expect(zoneOf({ x: 80, y: 50 }, [yard, bed])?.id).toBe('yard');
    expect(zoneOf({ x: 150, y: 50 }, [yard, bed])).toBeNull();
  });

  it('gets the scale from a measured line', () => {
    expect(feetPerUnitFrom({ x: 0, y: 0 }, { x: 300, y: 400 }, 50)).toBe(0.1);
    expect(() => feetPerUnitFrom({ x: 1, y: 1 }, { x: 1, y: 1 }, 10)).toThrow(RangeError);
  });
});
