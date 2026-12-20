import { asc, eq, inArray } from 'drizzle-orm';

import type { Tx } from '../../database/database.service.js';
import {
  accessories,
  fixtureBrands,
  fixtures,
  siteTransformers,
  siteWireRunFixtures,
  siteWireRuns,
} from '../../database/schema/index.js';
import type { TransformerDto, WireRunDto } from './wiring.dto.js';

export type TransformerRow = typeof siteTransformers.$inferSelect;
export type WireRunRow = typeof siteWireRuns.$inferSelect;
export type WireRunFixtureRow = typeof siteWireRunFixtures.$inferSelect;

/** A fixture on a run with what the electrical check needs from the catalog. */
export interface RunFixture extends WireRunFixtureRow {
  fixtureName: string;
  wattage: number | null;
  minVoltage: number | null;
  maxVoltage: number | null;
}

export interface TransformerWithName extends TransformerRow {
  accessoryName: string | null;
}

export interface RunWithFixtures extends WireRunRow {
  fixtures: RunFixture[];
}

export interface Wiring {
  transformers: TransformerWithName[];
  runs: RunWithFixtures[];
}

/** A survey's transformers and runs, oldest first, each run's fixtures in order. */
export async function loadWiring(tx: Tx, surveyId: string): Promise<Wiring> {
  const transformers = await tx
    .select({
      transformer: siteTransformers,
      brandName: fixtureBrands.name,
      model: accessories.model,
    })
    .from(siteTransformers)
    .leftJoin(accessories, eq(accessories.id, siteTransformers.accessoryId))
    .leftJoin(fixtureBrands, eq(fixtureBrands.id, accessories.brandId))
    .where(eq(siteTransformers.surveyId, surveyId))
    .orderBy(asc(siteTransformers.createdAt), asc(siteTransformers.id));
  const runs = await tx
    .select()
    .from(siteWireRuns)
    .where(eq(siteWireRuns.surveyId, surveyId))
    .orderBy(asc(siteWireRuns.createdAt), asc(siteWireRuns.id));
  const runFixtures =
    runs.length === 0
      ? []
      : await tx
          .select({
            row: siteWireRunFixtures,
            brandName: fixtureBrands.name,
            model: fixtures.model,
            wattage: fixtures.wattage,
            minVoltage: fixtures.minVoltage,
            maxVoltage: fixtures.maxVoltage,
          })
          .from(siteWireRunFixtures)
          .innerJoin(fixtures, eq(fixtures.id, siteWireRunFixtures.fixtureId))
          .innerJoin(fixtureBrands, eq(fixtureBrands.id, fixtures.brandId))
          .where(
            inArray(
              siteWireRunFixtures.runId,
              runs.map((run) => run.id),
            ),
          )
          .orderBy(asc(siteWireRunFixtures.runId), asc(siteWireRunFixtures.position));
  const byRun = new Map<string, RunFixture[]>();

  for (const { row, brandName, model, ...specs } of runFixtures) {
    const list = byRun.get(row.runId) ?? [];

    list.push({ ...row, ...specs, fixtureName: `${brandName} ${model}` });
    byRun.set(row.runId, list);
  }

  return {
    transformers: transformers.map(({ transformer, brandName, model }) => ({
      ...transformer,
      accessoryName: model ? `${brandName} ${model}` : null,
    })),
    runs: runs.map((run) => ({ ...run, fixtures: byRun.get(run.id) ?? [] })),
  };
}

/** Feet of cable on a run: the distances along it plus every leg, for each fixture at a point. */
export function cableFt(run: Pick<RunWithFixtures, 'fixtures'>): number {
  const feet = run.fixtures.reduce(
    (sum, stop) => sum + stop.distanceFt + stop.legFt * stop.quantity,
    0,
  );

  return Math.round(feet * 10) / 10;
}

export function toTransformerDto(row: TransformerWithName): TransformerDto {
  return {
    id: row.id,
    label: row.label,
    accessoryId: row.accessoryId,
    accessoryName: row.accessoryName,
    capacityW: row.capacityW,
    tapsV: row.tapsV,
    powerSourceId: row.powerSourceId,
    location: row.location,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toWireRunDto(run: RunWithFixtures): WireRunDto {
  return {
    id: run.id,
    label: run.label,
    transformerId: run.transformerId,
    gaugeAwg: run.gaugeAwg,
    tapV: run.tapV,
    fixtures: run.fixtures.map((stop) => ({
      id: stop.id,
      fixtureId: stop.fixtureId,
      fixtureName: stop.fixtureName,
      wattage: stop.wattage,
      quantity: stop.quantity,
      distanceFt: stop.distanceFt,
      legFt: stop.legFt,
      label: stop.label,
      planFixtureId: stop.planFixtureId,
    })),
    cableFt: cableFt(run),
    totalWatts:
      Math.round(
        run.fixtures.reduce((sum, stop) => sum + (stop.wattage ?? 0) * stop.quantity, 0) * 10,
      ) / 10,
    notes: run.notes,
    version: run.version,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}
