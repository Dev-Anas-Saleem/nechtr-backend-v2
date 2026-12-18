import {
  applyBundleRules,
  effectiveRules,
  type AccessoryInput,
  type BundleRule,
  type FixtureLineInput,
} from './bundle-rules.js';

function rule(overrides: Partial<BundleRule> & Pick<BundleRule, 'id' | 'mode'>): BundleRule {
  return {
    companyId: null,
    name: overrides.id,
    fixtureId: null,
    fixtureType: null,
    accessoryId: 'connector',
    quantity: 1,
    groupSize: null,
    loadFactor: null,
    replacesRuleId: null,
    active: true,
    ...overrides,
  };
}

const ACCESSORIES = new Map<string, AccessoryInput>([
  ['connector', { id: 'connector', capacityW: null, packSize: null }],
  ['wire', { id: 'wire', capacityW: null, packSize: 250 }],
  ['hub', { id: 'hub', capacityW: null, packSize: null }],
  ['tx300', { id: 'tx300', capacityW: 300, packSize: null }],
  ['stake', { id: 'stake', capacityW: null, packSize: null }],
]);

const LINES: FixtureLineInput[] = [
  { fixtureId: 'spot', fixtureType: 'spot', wattage: 7, quantity: 12 },
  { fixtureId: 'path', fixtureType: 'path', wattage: 3, quantity: 8 },
  { fixtureId: 'well', fixtureType: 'well', wattage: null, quantity: 2 },
];

describe('applyBundleRules', () => {
  it('adds a quantity per fixture', () => {
    const [line] = applyBundleRules(LINES, [rule({ id: 'r', mode: 'per_fixture' })], ACCESSORIES);

    expect(line).toEqual({
      accessoryId: 'connector',
      ruleId: 'r',
      quantity: 22,
      explanation: '1 per fixture × 22 fixtures',
    });
  });

  it('limits a rule to a fixture type or one fixture', () => {
    const lines = applyBundleRules(
      LINES,
      [
        rule({ id: 'stakes', mode: 'per_fixture', fixtureType: 'spot', accessoryId: 'stake' }),
        rule({ id: 'one', mode: 'per_fixture', fixtureId: 'well', quantity: 2 }),
      ],
      ACCESSORIES,
    );

    expect(lines.map((l) => [l.ruleId, l.quantity])).toEqual([
      ['stakes', 12],
      ['one', 4],
    ]);
  });

  it('rounds groups up', () => {
    const [line] = applyBundleRules(
      LINES,
      [rule({ id: 'hubs', mode: 'per_group', groupSize: 6, accessoryId: 'hub' })],
      ACCESSORIES,
    );

    expect(line!.quantity).toBe(4);
    expect(line!.explanation).toBe('1 per 6 fixtures × 22 fixtures');
  });

  it('rounds to whole packs', () => {
    const [line] = applyBundleRules(
      LINES,
      [rule({ id: 'wire', mode: 'per_fixture', quantity: 25, accessoryId: 'wire' })],
      ACCESSORIES,
    );

    expect(line!.quantity).toBe(750);
    expect(line!.explanation).toBe('25 per fixture × 22 fixtures, rounded up to packs of 250');
  });

  it('sizes transformers by total watts at the load factor', () => {
    const [line] = applyBundleRules(
      LINES,
      [rule({ id: 'tx', mode: 'per_watts', loadFactor: 0.8, accessoryId: 'tx300' })],
      ACCESSORIES,
    );

    // 12 × 7 + 8 × 3 = 108 W, one 300 W transformer carries 240 W.
    expect(line!.quantity).toBe(1);
    expect(line!.explanation).toBe('108 W on 22 fixtures, 240 W usable per 300 W unit at 80% load');

    const big: FixtureLineInput[] = [
      { fixtureId: 'spot', fixtureType: 'spot', wattage: 10, quantity: 48 },
    ];
    const [twice] = applyBundleRules(
      big,
      [rule({ id: 'tx', mode: 'per_watts', loadFactor: 0.8, accessoryId: 'tx300' })],
      ACCESSORIES,
    );

    expect(twice!.quantity).toBe(2);
  });

  it('skips rules with nothing to add', () => {
    expect(
      applyBundleRules(
        LINES,
        [
          rule({ id: 'none', mode: 'per_fixture', fixtureType: 'bollard' }),
          rule({ id: 'zero-watts', mode: 'per_watts', fixtureId: 'well', accessoryId: 'tx300' }),
          rule({ id: 'no-capacity', mode: 'per_watts', accessoryId: 'connector' }),
          rule({ id: 'gone', mode: 'per_fixture', accessoryId: 'missing' }),
        ],
        ACCESSORIES,
      ),
    ).toEqual([]);
  });
});

describe('effectiveRules', () => {
  const defaults = [
    rule({ id: 'd1', mode: 'per_fixture' }),
    rule({ id: 'd2', mode: 'per_fixture' }),
    rule({ id: 'd3', mode: 'per_fixture' }),
    rule({ id: 'd4', mode: 'per_fixture', active: false }),
  ];

  it('combines defaults with company rules, minus replaced and inactive ones', () => {
    const own = [
      rule({ id: 'c1', mode: 'per_fixture', companyId: 'co', replacesRuleId: 'd1', quantity: 2 }),
      rule({ id: 'c2', mode: 'per_fixture', companyId: 'co', replacesRuleId: 'd2', active: false }),
      rule({ id: 'c3', mode: 'per_fixture', companyId: 'co' }),
      rule({ id: 'x', mode: 'per_fixture', companyId: 'other' }),
    ];

    expect(effectiveRules([...defaults, ...own], 'co').map((r) => r.id)).toEqual([
      'd3',
      'c1',
      'c3',
    ]);
  });
});
