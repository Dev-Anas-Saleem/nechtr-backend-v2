import { asc, eq, inArray } from 'drizzle-orm';

import type { Tx } from '../../database/database.service.js';
import {
  fixtureBrands,
  fixtures,
  lightingPlans,
  planFixturePlacements,
  planFixtures,
  planMarkers,
  planRunFixtures,
  planWireRuns,
  planZones,
} from '../../database/schema/index.js';

export type PlanRow = typeof lightingPlans.$inferSelect;
export type PlanZoneRow = typeof planZones.$inferSelect;
export type PlanMarkerRow = typeof planMarkers.$inferSelect;
export type PlanFixtureRow = typeof planFixtures.$inferSelect;
export type PlanRunRow = typeof planWireRuns.$inferSelect;

/** A plan fixture with what the plan shows from the catalog. */
export interface PlanFixtureWithCatalog extends PlanFixtureRow {
  fixtureName: string;
  fixtureType: string;
  wattage: number | null;
}

/** Everything drawn on a plan, oldest first. */
export interface PlanItems {
  zones: PlanZoneRow[];
  markers: PlanMarkerRow[];
  fixtures: PlanFixtureWithCatalog[];
  runs: PlanRunRow[];
  /** Plan fixture id → its placements on scene photos. */
  placements: Map<string, string[]>;
  /** Plan fixture id → the plan run it is on. */
  runOf: Map<string, string>;
}

export async function loadPlanItems(tx: Tx, planId: string): Promise<PlanItems> {
  const zones = await tx
    .select()
    .from(planZones)
    .where(eq(planZones.planId, planId))
    .orderBy(asc(planZones.createdAt), asc(planZones.id));
  const markers = await tx
    .select()
    .from(planMarkers)
    .where(eq(planMarkers.planId, planId))
    .orderBy(asc(planMarkers.createdAt), asc(planMarkers.id));
  const fixtureRows = await tx
    .select({
      row: planFixtures,
      brandName: fixtureBrands.name,
      model: fixtures.model,
      fixtureType: fixtures.fixtureType,
      wattage: fixtures.wattage,
    })
    .from(planFixtures)
    .innerJoin(fixtures, eq(fixtures.id, planFixtures.fixtureId))
    .innerJoin(fixtureBrands, eq(fixtureBrands.id, fixtures.brandId))
    .where(eq(planFixtures.planId, planId))
    .orderBy(asc(planFixtures.createdAt), asc(planFixtures.id));
  const runs = await tx
    .select()
    .from(planWireRuns)
    .where(eq(planWireRuns.planId, planId))
    .orderBy(asc(planWireRuns.createdAt), asc(planWireRuns.id));
  const fixtureIds = fixtureRows.map(({ row }) => row.id);
  const links =
    fixtureIds.length === 0
      ? []
      : await tx
          .select()
          .from(planFixturePlacements)
          .where(inArray(planFixturePlacements.planFixtureId, fixtureIds))
          .orderBy(asc(planFixturePlacements.placementId));
  const memberships =
    fixtureIds.length === 0
      ? []
      : await tx
          .select()
          .from(planRunFixtures)
          .where(inArray(planRunFixtures.planFixtureId, fixtureIds));
  const placements = new Map<string, string[]>();

  for (const link of links) {
    placements.set(link.planFixtureId, [
      ...(placements.get(link.planFixtureId) ?? []),
      link.placementId,
    ]);
  }

  return {
    zones,
    markers,
    fixtures: fixtureRows.map(({ row, brandName, model, fixtureType, wattage }) => ({
      ...row,
      fixtureName: `${brandName} ${model}`,
      fixtureType,
      wattage,
    })),
    runs,
    placements,
    runOf: new Map(memberships.map((m) => [m.planFixtureId, m.runId])),
  };
}
