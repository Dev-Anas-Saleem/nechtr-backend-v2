import {
  checkElectrical,
  solveRun,
  suggestFix,
  type RunInput,
  type StopInput,
  type TransformerInput,
} from './electrical.js';

function stop(values: Partial<StopInput> & { distanceFt: number }): StopInput {
  return {
    id: `s-${Math.random()}`,
    label: null,
    fixtureName: 'Acme PL-1',
    wattage: 5,
    quantity: 1,
    legFt: 0,
    minVoltage: null,
    maxVoltage: null,
    ...values,
  };
}

function run(stops: StopInput[], values: Partial<RunInput> = {}): RunInput {
  return {
    id: 'r1',
    label: 'Front walk',
    transformerId: 't1',
    gaugeAwg: 12,
    tapV: 12,
    stops,
    ...values,
  };
}

const T300: TransformerInput = {
  id: 't1',
  label: 'T1',
  capacityW: 300,
  tapsV: [12, 13, 14, 15],
  powerSourceId: null,
};

describe('voltage-drop engine', () => {
  it('solves one constant-power fixture at the end of a run', () => {
    // 100 ft of 12 AWG: loop resistance 2 × 0.198 = 0.396 Ω. V = 12 − (50 / V) × 0.396
    // gives V² − 12V + 19.8 = 0, so V = (12 + √64.8) / 2 ≈ 10.025.
    const { voltages, amps } = solveRun([stop({ distanceFt: 100, wattage: 50 })], 12, 12);

    expect(voltages[0]).toBeCloseTo(10.025, 2);
    expect(amps).toBeCloseTo(50 / 10.025, 2);
  });

  it('drops more along a daisy chain and less on thicker wire', () => {
    const stops = [
      stop({ distanceFt: 50, wattage: 20 }),
      stop({ distanceFt: 50, wattage: 20 }),
      stop({ distanceFt: 50, wattage: 20 }),
    ];
    const thin = solveRun(stops, 12, 12).voltages;
    const thick = solveRun(stops, 8, 12).voltages;

    expect(thin[0]).toBeGreaterThan(thin[1]!);
    expect(thin[1]).toBeGreaterThan(thin[2]!);
    expect(thick[2]).toBeGreaterThan(thin[2]!);
  });

  it('counts a hub leg per fixture', () => {
    const daisy = solveRun([stop({ distanceFt: 60, wattage: 10, quantity: 4 })], 12, 12);
    const hub = solveRun([stop({ distanceFt: 60, wattage: 10, quantity: 4, legFt: 20 })], 12, 12);

    expect(hub.voltages[0]).toBeLessThan(daisy.voltages[0]!);
  });

  it('passes a short run and flags a long one, with the fix', () => {
    const short = checkElectrical({
      transformers: [T300],
      runs: [run([stop({ distanceFt: 20 }), stop({ distanceFt: 10 })])],
    });

    expect(short.ok).toBe(true);
    expect(short.runs[0]!.suggestion).toBeNull();

    const long = checkElectrical({
      transformers: [T300],
      runs: [run([stop({ distanceFt: 150, wattage: 40, label: 'Oak uplight' })])],
    });

    expect(long.ok).toBe(false);
    expect(long.runs[0]!.fixtures[0]!.status).toBe('low');
    expect(long.issues[0]).toMatchObject({ code: 'fixture_low_voltage', severity: 'error' });
    expect(long.issues[0]!.message).toMatch(/Oak uplight gets \d+\.\d\d V \(needs 10 V\)/);
    expect(long.runs[0]!.suggestion).toMatchObject({ gaugeAwg: 12, summary: expect.any(String) });
    expect(long.runs[0]!.suggestion!.tapV).toBeGreaterThan(12);
  });

  it('moves to thicker cable when no tap is enough', () => {
    const heavy = run([stop({ distanceFt: 200, wattage: 90 })]);
    const fix = suggestFix(heavy, [12, 13, 14, 15], {
      minFixtureVoltage: 10,
      maxFixtureVoltage: 15,
      maxLoadPercent: 80,
    });

    expect(fix).not.toBeNull();
    expect(fix!.gaugeAwg).toBeLessThan(12);
  });

  it('flags too much voltage at a fixture close to a high tap', () => {
    const check = checkElectrical({
      transformers: [T300],
      runs: [run([stop({ distanceFt: 5, maxVoltage: 13 })], { tapV: 15 })],
    });

    expect(check.runs[0]!.fixtures[0]!.status).toBe('high');
    expect(check.runs[0]!.suggestion).toMatchObject({ gaugeAwg: 12, tapV: 12 });
  });

  it('uses the fixture rating over the company default', () => {
    const check = checkElectrical({
      transformers: [T300],
      runs: [run([stop({ distanceFt: 100, wattage: 30, minVoltage: 11.5 })])],
      rules: { minFixtureVoltage: 9 },
    });

    expect(check.runs[0]!.fixtures[0]!.minVoltage).toBe(11.5);
    expect(check.runs[0]!.fixtures[0]!.status).toBe('low');
  });

  it('suggests a tap when none is chosen, and warns', () => {
    const check = checkElectrical({
      transformers: [T300],
      runs: [run([stop({ distanceFt: 120, wattage: 30 })], { tapV: null })],
    });

    expect(check.runs[0]!.tapChosen).toBe(false);
    expect(check.runs[0]!.suggestion).not.toBeNull();
    expect(check.runs[0]!.tapV).toBe(check.runs[0]!.suggestion!.tapV);
    expect(check.issues.map((i) => i.code)).toContain('run_no_tap');
    expect(check.ok).toBe(true);
  });

  it('refuses more current than the cable carries', () => {
    const check = checkElectrical({
      transformers: [{ ...T300, capacityW: 600 }],
      runs: [run([stop({ distanceFt: 5, wattage: 30, quantity: 9 })])],
    });

    expect(check.issues.map((i) => i.code)).toContain('run_over_current');
  });

  it('loads the transformer with wire losses and suggests a bigger model', () => {
    const check = checkElectrical({
      transformers: [{ ...T300, capacityW: 150 }],
      runs: [
        run([stop({ distanceFt: 40, wattage: 60 })], { id: 'a', tapV: 13 }),
        run([stop({ distanceFt: 40, wattage: 60 })], { id: 'b', tapV: 13 }),
      ],
      models: [
        { accessoryId: 'm300', name: 'TR-300', capacityW: 300 },
        { accessoryId: 'm150', name: 'TR-150', capacityW: 150 },
        { accessoryId: 'm600', name: 'TR-600', capacityW: 600 },
      ],
    });
    const transformer = check.transformers[0]!;

    expect(transformer.loadW).toBeGreaterThan(120);
    expect(transformer.loadPercent).toBeGreaterThan(80);
    expect(transformer.ok).toBe(false);
    expect(transformer.suggestedModel?.accessoryId).toBe('m300');
    expect(check.issues.map((i) => i.code)).toContain('transformer_high_load');
  });

  it('warns when the transformers on an outlet are too much for its circuit', () => {
    const check = checkElectrical({
      transformers: [
        { ...T300, id: 'a', capacityW: 900, powerSourceId: 'p' },
        { ...T300, id: 'b', capacityW: 900, powerSourceId: 'p' },
      ],
      runs: [],
      powerSources: [{ id: 'p', label: 'Garage outlet', voltage: 120, circuitAmps: 15 }],
    });

    expect(check.issues).toEqual([
      expect.objectContaining({ code: 'circuit_overloaded', powerSourceId: 'p' }),
    ]);
  });

  it('counts a fixture with no wattage as 0 W and says so', () => {
    const check = checkElectrical({
      transformers: [T300],
      runs: [run([stop({ distanceFt: 10, wattage: null })])],
    });

    expect(check.runs[0]!.fixtures[0]!.status).toBe('unknown');
    expect(check.issues.map((i) => i.code)).toEqual(['fixture_no_wattage']);
  });
});
