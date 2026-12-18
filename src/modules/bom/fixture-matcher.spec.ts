import { FixtureMatcher, type MatchCandidate } from './fixture-matcher.js';

function fixture(overrides: Partial<MatchCandidate> & Pick<MatchCandidate, 'id'>): MatchCandidate {
  return {
    brandName: 'Lumen Ridge',
    model: 'X-1',
    name: 'Fixture',
    fixtureType: 'spot',
    wattage: null,
    colorTempK: null,
    beamAngleDeg: null,
    finish: null,
    aliases: [],
    ...overrides,
  };
}

const CATALOG: MatchCandidate[] = [
  fixture({
    id: 'bullet-4',
    model: 'LR-SPOT-4',
    name: 'Brass bullet spot',
    fixtureType: 'spot',
    wattage: 4,
    colorTempK: 2700,
    beamAngleDeg: 60,
    finish: 'Brass',
    aliases: ['bullet'],
  }),
  fixture({
    id: 'bullet-7',
    model: 'LR-SPOT-7',
    name: 'Brass bullet spot',
    fixtureType: 'spot',
    wattage: 7,
    colorTempK: 2700,
    finish: 'Brass',
  }),
  fixture({
    id: 'path',
    model: 'LR-PATH-200',
    name: 'Mushroom path light',
    fixtureType: 'path',
    wattage: 3,
    finish: 'Bronze',
  }),
  fixture({
    id: 'well',
    model: 'LR-WELL-1',
    name: 'Composite well light',
    fixtureType: 'well',
    wattage: 6,
  }),
  fixture({
    id: 'flood',
    model: 'LR-FLD-9',
    name: 'Wide flood',
    fixtureType: 'flood',
    wattage: 9,
  }),
];

describe('FixtureMatcher', () => {
  const matcher = new FixtureMatcher(CATALOG, new Map([['big brass one', 'bullet-7']]));

  it('trusts a company nickname above everything', () => {
    const [top] = matcher.match('Big brass ones');

    expect(top).toMatchObject({ score: 1, confidence: 'high', reason: 'nickname' });
    expect(top!.candidate.id).toBe('bullet-7');
  });

  it('finds a nickname inside a longer phrase', () => {
    const [top] = matcher.match('the big brass one by the oak');

    expect(top).toMatchObject({ reason: 'nickname', confidence: 'high' });
    expect(top!.candidate.id).toBe('bullet-7');
  });

  it('matches a catalog alias exactly', () => {
    const [top] = matcher.match('bullets');

    expect(top).toMatchObject({ reason: 'alias', score: 0.95 });
    expect(top!.candidate.id).toBe('bullet-4');
  });

  it('matches a spoken model number', () => {
    const [top] = matcher.match('LR path 200');

    expect(top).toMatchObject({ reason: 'model', confidence: 'high' });
    expect(top!.candidate.id).toBe('path');
  });

  it('uses wattage to pick between two fixtures with the same name', () => {
    const [top, second] = matcher.match('brass bullet spots 7 watt');

    expect(top!.candidate.id).toBe('bullet-7');
    expect(top!.confidence).toBe('high');
    expect(second!.candidate.id).toBe('bullet-4');
    expect(second!.score).toBeLessThan(top!.score);
  });

  it('uses the fixture type a contractor says', () => {
    const [top] = matcher.match('bronze mushroom path lights');

    expect(top!.candidate.id).toBe('path');
    expect(top!.confidence).toBe('high');
  });

  it('treats uplights as spots', () => {
    const results = matcher.match('brass uplights');

    expect(
      results
        .map((r) => r.candidate.id)
        .slice(0, 2)
        .sort(),
    ).toEqual(['bullet-4', 'bullet-7']);
  });

  it('forgives a one-letter speech-to-text slip', () => {
    const [top] = matcher.match('composit well');

    expect(top!.candidate.id).toBe('well');
  });

  it('never calls a type-only phrase certain', () => {
    const [top] = matcher.match('well lights');

    expect(top!.candidate.id).toBe('well');
    expect(top!.confidence).toBe('medium');
  });

  it('returns nothing for words that fit no fixture', () => {
    expect(matcher.match('garden gnome')).toEqual([]);
    expect(matcher.match('  ')).toEqual([]);
  });

  it('ignores a nickname whose fixture is no longer a candidate', () => {
    const narrow = new FixtureMatcher(CATALOG.slice(2), new Map([['big brass one', 'bullet-7']]));

    expect(narrow.match('big brass one').map((r) => r.candidate.id)).not.toContain('bullet-7');
  });

  it('limits the number of results', () => {
    expect(matcher.match('brass', 1)).toHaveLength(1);
  });
});
