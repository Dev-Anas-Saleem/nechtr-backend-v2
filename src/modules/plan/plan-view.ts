import type { ElectricalCheck } from '../site/electrical.js';
import type { RunWithFixtures, Wiring } from '../site/wiring.reader.js';
import type {
  LightingPlanDto,
  PlanFixtureVoltageDto,
  PlanIssueDto,
  PlanRunDto,
} from './lighting-plan.dto.js';
import { layoutRun, polygonArea, roundFt, zoneOf, type RunLayout } from './plan-geometry.js';
import type { PlanItems, PlanMarkerRow, PlanRow, PlanRunRow } from './plan.reader.js';

/** Lengths closer than this count as the same (the survey keeps tenths of a foot). */
const SAME_FT = 0.051;

export interface PlanSources {
  plan: PlanRow;
  items: PlanItems;
  /** The project's survey wiring; null when there is no survey. */
  wiring: Wiring | null;
  /** The voltage-drop check of that wiring; null when there is no survey. */
  check: ElectricalCheck | null;
  imageUrl: string | null;
}

/** Where each survey transformer is on the plan. */
export function markersByTransformer(markers: PlanMarkerRow[]): Map<string, PlanMarkerRow> {
  return new Map(
    markers.flatMap((marker) => (marker.transformerId ? [[marker.transformerId, marker]] : [])),
  );
}

/**
 * A plan run's layout: its fixtures in order with their lengths. Null when its transformer is not
 * on the plan, since the run starts there.
 */
export function layoutPlanRun(
  plan: PlanRow,
  items: PlanItems,
  run: PlanRunRow,
  start: PlanMarkerRow | undefined,
): RunLayout | null {
  if (!start) {
    return null;
  }

  return layoutRun(
    start,
    run.path,
    items.fixtures
      .filter((fixture) => items.runOf.get(fixture.id) === run.id)
      .map((fixture) => ({ id: fixture.id, x: fixture.x, y: fixture.y, riseFt: fixture.riseFt })),
    plan.feetPerUnit,
  );
}

/** Whether the survey's run holds exactly the plan's fixtures, in order, at the plan's lengths. */
export function surveyMatches(
  layout: RunLayout,
  surveyRun: RunWithFixtures,
  catalogIdOf: Map<string, string>,
): boolean {
  return (
    surveyRun.fixtures.length === layout.stops.length &&
    layout.stops.every((stop, i) => {
      const entry = surveyRun.fixtures[i]!;

      return (
        entry.planFixtureId === stop.id &&
        entry.fixtureId === catalogIdOf.get(stop.id) &&
        entry.quantity === 1 &&
        Math.abs(entry.distanceFt - stop.distanceFt) < SAME_FT &&
        Math.abs(entry.legFt - stop.legFt) < SAME_FT
      );
    })
  );
}

/** The plan as the app draws it: geometry measured, zones filled, issues found. */
export function buildPlanView(sources: PlanSources): LightingPlanDto {
  const { plan, items, wiring, check } = sources;
  const issues: PlanIssueDto[] = [];
  const surveyRuns = new Map(wiring?.runs.map((run) => [run.id, run]) ?? []);
  const transformers = new Map(wiring?.transformers.map((row) => [row.id, row]) ?? []);
  const markers = markersByTransformer(items.markers);
  const catalogIdOf = new Map(items.fixtures.map((fixture) => [fixture.id, fixture.fixtureId]));
  const voltages = new Map<string, PlanFixtureVoltageDto>();
  const runs: PlanRunDto[] = [];

  for (const run of items.runs) {
    const surveyRun = surveyRuns.get(run.wireRunId);

    if (!surveyRun) {
      continue;
    }

    const start = markers.get(surveyRun.transformerId);
    const layout = layoutPlanRun(plan, items, run, start);
    const inSync = layout !== null && surveyMatches(layout, surveyRun, catalogIdOf);
    const surveyCableFt = roundFt(
      surveyRun.fixtures.reduce((sum, e) => sum + e.distanceFt + e.legFt * e.quantity, 0),
    );

    if (!layout) {
      issues.push({
        severity: 'error',
        code: 'run_transformer_not_placed',
        message: `Place ${transformers.get(surveyRun.transformerId)?.label ?? 'its transformer'} on the plan to measure ${surveyRun.label}`,
        runId: run.id,
        transformerId: surveyRun.transformerId,
      });
    } else if (layout.stops.length === 0) {
      issues.push({
        severity: 'warning',
        code: 'run_no_fixtures',
        message: `${surveyRun.label} has no fixtures on the plan yet`,
        runId: run.id,
      });
    } else if (!inSync) {
      issues.push({
        severity: 'warning',
        code: 'run_out_of_sync',
        message: `The survey's ${surveyRun.label} run (${surveyCableFt} ft) doesn't match the plan (${layout.cableFt} ft). Send the plan's lengths to the survey.`,
        runId: run.id,
      });
    }

    if (inSync && check) {
      const results = check.runs.find((result) => result.runId === surveyRun.id);

      surveyRun.fixtures.forEach((entry) => {
        const result = results?.fixtures.find((fixture) => fixture.stopId === entry.id);

        if (result && entry.planFixtureId) {
          voltages.set(entry.planFixtureId, {
            voltage: result.voltage,
            status: result.status,
            minVoltage: result.minVoltage,
            maxVoltage: result.maxVoltage,
          });
        }
      });
    }

    runs.push({
      id: run.id,
      wireRunId: run.wireRunId,
      label: surveyRun.label,
      transformerId: surveyRun.transformerId,
      transformerMarkerId: start?.id ?? null,
      gaugeAwg: surveyRun.gaugeAwg,
      tapV: surveyRun.tapV,
      path: run.path,
      stops:
        layout?.stops.map((stop) => ({
          planFixtureId: stop.id,
          distanceFt: stop.distanceFt,
          legFt: stop.legFt,
          joint: stop.joint,
        })) ?? [],
      trunkFt: layout?.trunkFt ?? null,
      cableFt: layout?.cableFt ?? null,
      surveyCableFt,
      inSync,
      version: run.version,
    });
  }

  const drawnRuns = new Set(items.runs.map((run) => run.wireRunId));

  for (const transformer of wiring?.transformers ?? []) {
    if (!markers.has(transformer.id)) {
      issues.push({
        severity: 'warning',
        code: 'transformer_not_placed',
        message: `${transformer.label} isn't on the plan yet`,
        transformerId: transformer.id,
      });
    }
  }

  for (const surveyRun of wiring?.runs ?? []) {
    if (!drawnRuns.has(surveyRun.id)) {
      issues.push({
        severity: 'warning',
        code: 'run_not_drawn',
        message: `${surveyRun.label} isn't drawn on the plan yet`,
        wireRunId: surveyRun.id,
      });
    }
  }

  const zoneOfFixture = new Map(
    items.fixtures.map((fixture) => [fixture.id, zoneOf(fixture, items.zones)?.id ?? null]),
  );

  for (const fixture of items.fixtures) {
    if (!items.runOf.has(fixture.id)) {
      issues.push({
        severity: 'warning',
        code: 'fixture_not_wired',
        message: `${fixture.label ?? fixture.fixtureName} isn't on a wire run`,
        planFixtureId: fixture.id,
      });
    }
  }

  const area = (units: number) => units * plan.feetPerUnit ** 2;

  return {
    id: plan.id,
    projectId: plan.projectId,
    base: {
      kind: plan.baseKind,
      mediaId: plan.baseMediaId,
      imageUrl: sources.imageUrl,
      width: plan.width,
      height: plan.height,
      widthFt: roundFt(plan.width * plan.feetPerUnit),
      heightFt: roundFt(plan.height * plan.feetPerUnit),
    },
    feetPerUnit: plan.feetPerUnit,
    northDeg: plan.northDeg,
    notes: plan.notes,
    zones: items.zones.map((zone) => {
      const inside = items.fixtures.filter((fixture) => zoneOfFixture.get(fixture.id) === zone.id);

      return {
        id: zone.id,
        name: zone.name,
        color: zone.color,
        points: zone.points,
        areaSqFt: roundFt(area(polygonArea(zone.points))),
        fixtureIds: inside.map((fixture) => fixture.id),
        watts: roundFt(inside.reduce((sum, fixture) => sum + (fixture.wattage ?? 0), 0)),
        notes: zone.notes,
        version: zone.version,
      };
    }),
    markers: items.markers.map((marker) => ({
      id: marker.id,
      kind: marker.kind,
      transformerId: marker.transformerId,
      x: marker.x,
      y: marker.y,
      label:
        marker.label ??
        (marker.transformerId ? (transformers.get(marker.transformerId)?.label ?? null) : null),
      notes: marker.notes,
      version: marker.version,
    })),
    fixtures: items.fixtures.map((fixture) => ({
      id: fixture.id,
      fixtureId: fixture.fixtureId,
      fixtureName: fixture.fixtureName,
      fixtureType: fixture.fixtureType,
      wattage: fixture.wattage,
      x: fixture.x,
      y: fixture.y,
      aimDeg: fixture.aimDeg,
      riseFt: fixture.riseFt,
      label: fixture.label,
      notes: fixture.notes,
      runId: items.runOf.get(fixture.id) ?? null,
      zoneId: zoneOfFixture.get(fixture.id) ?? null,
      placementIds: items.placements.get(fixture.id) ?? [],
      electrical: voltages.get(fixture.id) ?? null,
      version: fixture.version,
    })),
    runs,
    issues,
    totals: {
      fixtures: items.fixtures.length,
      watts: roundFt(items.fixtures.reduce((sum, fixture) => sum + (fixture.wattage ?? 0), 0)),
      cableFt: roundFt(runs.reduce((sum, run) => sum + (run.cableFt ?? 0), 0)),
    },
    version: plan.version,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}
