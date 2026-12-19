/**
 * The voltage-drop engine: pure functions, no database. Given transformers, wire runs with their
 * fixtures in order, and the catalog specs, it works out the voltage at each fixture, the load on
 * each transformer, and what to change when something is out of range.
 *
 * The model, in plain terms:
 * - Each run is a two-conductor cable, so a foot of run is two feet of copper.
 * - LED fixtures draw constant power: when the voltage sags, they draw more current. Currents and
 *   voltages are solved together by iterating until they settle.
 * - A segment of cable carries the current of every fixture beyond it. Legs (hub branches) carry
 *   one fixture's current.
 * - A transformer's load is what its runs draw at the tap, wire losses included.
 */

/** Ohms per 1,000 ft of one stranded copper conductor at 75 °C (NEC Chapter 9, Table 8). */
export const OHMS_PER_1000_FT: Readonly<Record<number, number>> = {
  6: 0.491,
  8: 0.778,
  10: 1.24,
  12: 1.98,
  14: 3.14,
  16: 4.99,
  18: 7.95,
};

/**
 * Most current a run may carry, in amps. UL 1838 limits a landscape transformer circuit to 25 A;
 * thinner cable is held lower. Conservative defaults until the install standard is confirmed.
 */
export const MAX_RUN_AMPS: Readonly<Record<number, number>> = {
  6: 25,
  8: 25,
  10: 25,
  12: 20,
  14: 15,
  16: 10,
  18: 7,
};

/** Gauges the check suggests, cheapest (thinnest) first. */
export const SUGGESTED_GAUGES = [12, 10, 8, 6] as const;

/** A 120 V circuit should carry at most 80% of its breaker rating continuously. */
export const CIRCUIT_CONTINUOUS_FACTOR = 0.8;

/** Magnetic transformers draw a little more from the line than they deliver. */
export const TRANSFORMER_EFFICIENCY = 0.9;

export interface ElectricalRules {
  /** Fixtures with no rated range in the catalog must get at least this. */
  minFixtureVoltage: number;
  maxFixtureVoltage: number;
  /** Warn above this share of a transformer's rating. */
  maxLoadPercent: number;
}

export const DEFAULT_RULES: ElectricalRules = {
  minFixtureVoltage: 10,
  maxFixtureVoltage: 15,
  maxLoadPercent: 80,
};

export interface StopInput {
  id: string;
  label: string | null;
  fixtureName: string;
  wattage: number | null;
  quantity: number;
  distanceFt: number;
  legFt: number;
  minVoltage: number | null;
  maxVoltage: number | null;
}

export interface RunInput {
  id: string;
  label: string;
  transformerId: string;
  gaugeAwg: number;
  tapV: number | null;
  stops: StopInput[];
}

export interface TransformerInput {
  id: string;
  label: string;
  capacityW: number;
  tapsV: number[];
  powerSourceId: string | null;
}

export interface PowerSourceInput {
  id: string;
  label: string;
  voltage: number;
  circuitAmps: number | null;
}

/** A catalog transformer the check may suggest. */
export interface TransformerModel {
  accessoryId: string;
  name: string;
  capacityW: number;
}

export type Severity = 'error' | 'warning';

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
  runId?: string;
  stopId?: string;
  transformerId?: string;
  powerSourceId?: string;
}

export type VoltageStatus = 'ok' | 'low' | 'high' | 'unknown';

export interface FixtureResult {
  stopId: string;
  label: string | null;
  fixtureName: string;
  quantity: number;
  /** At the farthest fixture of this point (end of its leg). */
  voltage: number;
  minVoltage: number;
  maxVoltage: number;
  status: VoltageStatus;
}

export interface RunSuggestion {
  gaugeAwg: number;
  tapV: number;
  /** Plain words: "Use 10 AWG on the 14 V tap". */
  summary: string;
}

export interface RunResult {
  runId: string;
  label: string;
  transformerId: string;
  gaugeAwg: number;
  /** The tap checked: the one chosen, else the one suggested, else the lowest. */
  tapV: number;
  tapChosen: boolean;
  cableFt: number;
  fixtureWatts: number;
  amps: number;
  /** What the run draws at the tap, wire losses included. */
  loadW: number;
  lowestVoltage: number | null;
  ok: boolean;
  fixtures: FixtureResult[];
  /** Null when the run is fine as it is, or when no gauge and tap can fix it. */
  suggestion: RunSuggestion | null;
}

export interface TransformerResult {
  transformerId: string;
  label: string;
  capacityW: number;
  loadW: number;
  loadPercent: number;
  ok: boolean;
  /** The smallest catalog transformer that carries the load within the rules, when this one doesn't. */
  suggestedModel: TransformerModel | null;
}

export interface ElectricalCheck {
  ok: boolean;
  rules: ElectricalRules;
  runs: RunResult[];
  transformers: TransformerResult[];
  issues: Issue[];
}

const ITERATIONS = 30;
const MIN_SOLVER_VOLTAGE = 1;

/** Voltages at each point of a run, at a tap and gauge. Exported for tests. */
export function solveRun(
  stops: StopInput[],
  gaugeAwg: number,
  tapV: number,
): { voltages: number[]; amps: number } {
  const ohmsPerFt = (OHMS_PER_1000_FT[gaugeAwg] ?? OHMS_PER_1000_FT[12]!) / 1000;
  const loop = 2 * ohmsPerFt;
  let voltages = stops.map(() => tapV);
  let amps = 0;

  for (let i = 0; i < ITERATIONS; i++) {
    // Current of one fixture at each point, at the voltage it gets now.
    const each = stops.map(
      (stop, k) => (stop.wattage ?? 0) / Math.max(voltages[k]!, MIN_SOLVER_VOLTAGE),
    );
    const atPoint = stops.map((stop, k) => each[k]! * stop.quantity);
    const next: number[] = [];
    let downstream = atPoint.reduce((sum, value) => sum + value, 0);
    let pointVoltage = tapV;

    amps = downstream;

    for (const [k, stop] of stops.entries()) {
      pointVoltage -= downstream * loop * stop.distanceFt;
      downstream -= atPoint[k]!;
      next.push(pointVoltage - each[k]! * loop * stop.legFt);
    }

    const settled = next.every((v, k) => Math.abs(v - voltages[k]!) < 1e-4);

    voltages = next;

    if (settled) {
      break;
    }
  }

  return { voltages, amps };
}

function rangeFor(stop: StopInput, rules: ElectricalRules): { min: number; max: number } {
  return {
    min: stop.minVoltage ?? rules.minFixtureVoltage,
    max: stop.maxVoltage ?? rules.maxFixtureVoltage,
  };
}

/** Whether every fixture is in range and the cable is not overloaded. */
function passes(run: RunInput, gaugeAwg: number, tapV: number, rules: ElectricalRules): boolean {
  if (run.stops.length === 0) {
    return true;
  }

  const { voltages, amps } = solveRun(run.stops, gaugeAwg, tapV);

  return (
    amps <= (MAX_RUN_AMPS[gaugeAwg] ?? 0) &&
    run.stops.every((stop, k) => {
      const { min, max } = rangeFor(stop, rules);

      return voltages[k]! >= min && voltages[k]! <= max;
    })
  );
}

/**
 * The cheapest change that makes a run pass: its own gauge at the lowest tap that works, else a
 * thicker gauge. Null when nothing on this transformer works.
 */
export function suggestFix(
  run: RunInput,
  taps: number[],
  rules: ElectricalRules,
): { gaugeAwg: number; tapV: number } | null {
  const sortedTaps = [...taps].sort((a, b) => a - b);
  const gauges = [run.gaugeAwg, ...SUGGESTED_GAUGES.filter((g) => g < run.gaugeAwg)];

  for (const gaugeAwg of gauges) {
    const tapV = sortedTaps.find((tap) => passes(run, gaugeAwg, tap, rules));

    if (tapV !== undefined) {
      return { gaugeAwg, tapV };
    }
  }

  return null;
}

/** Checks a survey's wiring. */
export function checkElectrical(input: {
  transformers: TransformerInput[];
  runs: RunInput[];
  powerSources?: PowerSourceInput[];
  models?: TransformerModel[];
  rules?: Partial<ElectricalRules>;
}): ElectricalCheck {
  const rules: ElectricalRules = { ...DEFAULT_RULES, ...input.rules };
  const issues: Issue[] = [];
  const transformersById = new Map(input.transformers.map((t) => [t.id, t]));
  const runs: RunResult[] = [];

  for (const run of input.runs) {
    const transformer = transformersById.get(run.transformerId);
    const taps = transformer?.tapsV ?? [12];
    const fix = suggestFix(run, taps, rules);
    const tapChosen = run.tapV !== null;

    if (run.tapV !== null && !taps.includes(run.tapV)) {
      issues.push({
        severity: 'error',
        code: 'tap_not_on_transformer',
        message: `${run.label}: the transformer has no ${run.tapV} V tap`,
        runId: run.id,
      });
    }

    const tapV = run.tapV ?? fix?.tapV ?? Math.min(...taps);
    const { voltages, amps } = solveRun(run.stops, run.gaugeAwg, tapV);
    const fixtures: FixtureResult[] = run.stops.map((stop, k) => {
      const { min, max } = rangeFor(stop, rules);
      const voltage = round(voltages[k]!, 2);
      const status: VoltageStatus =
        stop.wattage === null ? 'unknown' : voltage < min ? 'low' : voltage > max ? 'high' : 'ok';

      return {
        stopId: stop.id,
        label: stop.label,
        fixtureName: stop.fixtureName,
        quantity: stop.quantity,
        voltage,
        minVoltage: min,
        maxVoltage: max,
        status,
      };
    });
    const maxAmps = MAX_RUN_AMPS[run.gaugeAwg] ?? 0;
    const overAmps = amps > maxAmps;

    for (const fixture of fixtures) {
      const name = fixture.label ?? fixture.fixtureName;

      if (fixture.status === 'low') {
        issues.push({
          severity: 'error',
          code: 'fixture_low_voltage',
          message: `${run.label}: ${name} gets ${fixture.voltage.toFixed(2)} V (needs ${fixture.minVoltage} V)`,
          runId: run.id,
          stopId: fixture.stopId,
        });
      } else if (fixture.status === 'high') {
        issues.push({
          severity: 'error',
          code: 'fixture_high_voltage',
          message: `${run.label}: ${name} gets ${fixture.voltage.toFixed(2)} V (max ${fixture.maxVoltage} V)`,
          runId: run.id,
          stopId: fixture.stopId,
        });
      } else if (fixture.status === 'unknown') {
        issues.push({
          severity: 'warning',
          code: 'fixture_no_wattage',
          message: `${run.label}: ${fixture.fixtureName} has no wattage in the catalog, counted as 0 W`,
          runId: run.id,
          stopId: fixture.stopId,
        });
      }
    }

    if (overAmps) {
      issues.push({
        severity: 'error',
        code: 'run_over_current',
        message: `${run.label}: draws ${amps.toFixed(1)} A; ${run.gaugeAwg} AWG carries ${maxAmps} A. Split the run.`,
        runId: run.id,
      });
    }

    if (!tapChosen && run.stops.length > 0) {
      issues.push({
        severity: 'warning',
        code: 'run_no_tap',
        message: `${run.label}: no tap chosen; checked on the ${tapV} V tap`,
        runId: run.id,
      });
    }

    const ok =
      !overAmps &&
      fixtures.every((f) => f.status === 'ok' || f.status === 'unknown') &&
      (run.tapV === null || taps.includes(run.tapV));
    const needsChange = !ok || !tapChosen;
    const suggestion =
      needsChange && fix && (fix.gaugeAwg !== run.gaugeAwg || fix.tapV !== run.tapV)
        ? {
            ...fix,
            summary:
              fix.gaugeAwg === run.gaugeAwg
                ? `Use the ${fix.tapV} V tap`
                : `Use ${fix.gaugeAwg} AWG cable on the ${fix.tapV} V tap`,
          }
        : null;

    if (!ok && !fix && run.stops.length > 0) {
      issues.push({
        severity: 'error',
        code: 'run_cannot_be_fixed',
        message: `${run.label}: no cable size or tap fixes this run. Split it, or move the transformer closer.`,
        runId: run.id,
      });
    }

    runs.push({
      runId: run.id,
      label: run.label,
      transformerId: run.transformerId,
      gaugeAwg: run.gaugeAwg,
      tapV,
      tapChosen,
      cableFt: round(
        run.stops.reduce((sum, stop) => sum + stop.distanceFt + stop.legFt * stop.quantity, 0),
        1,
      ),
      fixtureWatts: round(
        run.stops.reduce((sum, stop) => sum + (stop.wattage ?? 0) * stop.quantity, 0),
        1,
      ),
      amps: round(amps, 2),
      loadW: round(amps * tapV, 1),
      lowestVoltage:
        fixtures.length > 0 ? Math.min(...fixtures.map((fixture) => fixture.voltage)) : null,
      ok,
      fixtures,
      suggestion,
    });
  }

  const transformers = input.transformers.map((transformer) =>
    checkTransformer(transformer, runs, rules, input.models ?? [], issues),
  );

  checkPowerSources(input.powerSources ?? [], input.transformers, issues);

  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    rules,
    runs,
    transformers,
    issues,
  };
}

function checkTransformer(
  transformer: TransformerInput,
  runs: RunResult[],
  rules: ElectricalRules,
  models: TransformerModel[],
  issues: Issue[],
): TransformerResult {
  const loadW = round(
    runs
      .filter((run) => run.transformerId === transformer.id)
      .reduce((sum, run) => sum + run.loadW, 0),
    1,
  );
  const loadPercent = round((loadW / transformer.capacityW) * 100, 1);
  const overLimit = loadPercent > rules.maxLoadPercent;
  const needed = loadW / (rules.maxLoadPercent / 100);
  const suggestedModel = overLimit
    ? ([...models]
        .filter((model) => model.capacityW >= needed)
        .sort((a, b) => a.capacityW - b.capacityW)[0] ?? null)
    : null;

  if (loadPercent > 100) {
    issues.push({
      severity: 'error',
      code: 'transformer_overloaded',
      message: `${transformer.label}: ${loadW} W on a ${transformer.capacityW} W transformer (${loadPercent}%)`,
      transformerId: transformer.id,
    });
  } else if (overLimit) {
    issues.push({
      severity: 'warning',
      code: 'transformer_high_load',
      message: `${transformer.label} at ${loadPercent}%, above the ${rules.maxLoadPercent}% limit`,
      transformerId: transformer.id,
    });
  }

  if (overLimit && !suggestedModel) {
    issues.push({
      severity: 'warning',
      code: 'transformer_no_model_fits',
      message: `${transformer.label}: no catalog transformer carries ${Math.ceil(needed)} W; split the load`,
      transformerId: transformer.id,
    });
  }

  return {
    transformerId: transformer.id,
    label: transformer.label,
    capacityW: transformer.capacityW,
    loadW,
    loadPercent,
    ok: !overLimit,
    suggestedModel,
  };
}

/**
 * A plugged-in transformer can draw its full rating from the line, so the circuit is checked
 * against what the transformers on it are rated for, not today's load.
 */
function checkPowerSources(
  sources: PowerSourceInput[],
  transformers: TransformerInput[],
  issues: Issue[],
): void {
  for (const source of sources) {
    if (!source.circuitAmps) {
      continue;
    }

    const rated = transformers
      .filter((transformer) => transformer.powerSourceId === source.id)
      .reduce((sum, transformer) => sum + transformer.capacityW, 0);
    const lineAmps = rated / TRANSFORMER_EFFICIENCY / source.voltage;
    const limit = source.circuitAmps * CIRCUIT_CONTINUOUS_FACTOR;

    if (lineAmps > limit) {
      issues.push({
        severity: 'warning',
        code: 'circuit_overloaded',
        message: `${source.label}: transformers rated ${rated} W can draw ${lineAmps.toFixed(1)} A; a ${source.circuitAmps} A circuit should carry ${limit.toFixed(0)} A`,
        powerSourceId: source.id,
      });
    }
  }
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;

  return Math.round(value * factor) / factor;
}
