/**
 * Development seed: a demo brand with a few typical landscape lighting fixtures, so the catalog
 * is not empty when trying the app locally. The specs are generic examples, not a real product
 * line. Safe to run more than once. Refuses to run with NODE_ENV=production.
 *
 *   npm run db:seed
 */
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { newId } from '../src/common/ids.js';
import { fixtureBrands, fixtures } from '../src/database/schema/index.js';

const BRAND = 'Nechtr Demo';

const FIXTURES: Omit<typeof fixtures.$inferInsert, 'id' | 'brandId'>[] = [
  {
    model: 'DEMO-PATH-1',
    name: 'Demo path light',
    fixtureType: 'path',
    beamType: 'downward',
    lumens: 150,
    wattage: 3,
    colorTempK: 2700,
    voltage: '12V',
    finish: 'Bronze',
    renderHints: { prompt: 'small mushroom-cap path light' },
  },
  {
    model: 'DEMO-SPOT-35',
    name: 'Demo bullet spotlight, 35°',
    fixtureType: 'spot',
    beamType: 'narrow_flood',
    beamAngleDeg: 35,
    lumens: 350,
    wattage: 5,
    colorTempK: 2700,
    voltage: '12V',
    finish: 'Brass',
    renderHints: { intensity: 0.8 },
  },
  {
    model: 'DEMO-SPOT-60',
    name: 'Demo bullet spotlight, 60°',
    fixtureType: 'spot',
    beamType: 'flood',
    beamAngleDeg: 60,
    lumens: 350,
    wattage: 5,
    colorTempK: 3000,
    voltage: '12V',
    finish: 'Brass',
  },
  {
    model: 'DEMO-WELL-1',
    name: 'Demo in-ground well light',
    fixtureType: 'well',
    beamType: 'flood',
    beamAngleDeg: 45,
    lumens: 400,
    wattage: 6,
    colorTempK: 2700,
    voltage: '12V',
    ipRating: 'IP68',
  },
  {
    model: 'DEMO-WASH-1',
    name: 'Demo wall wash light',
    fixtureType: 'wall_wash',
    beamType: 'wash',
    beamAngleDeg: 120,
    lumens: 500,
    wattage: 8,
    colorTempK: 2700,
    voltage: '12V',
  },
  {
    model: 'DEMO-HARD-1',
    name: 'Demo hardscape step light',
    fixtureType: 'hardscape',
    beamType: 'downward',
    lumens: 100,
    wattage: 2,
    colorTempK: 2700,
    voltage: '12V',
  },
];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The development seed does not run in production');
  }

  const url = process.env.DATABASE_SYSTEM_URL;

  if (!url) {
    throw new Error('DATABASE_SYSTEM_URL is required (see .env.example)');
  }

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool);

  try {
    await db.transaction(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: newId(), name: BRAND }).onConflictDoNothing();

      const [brand] = await tx.select().from(fixtureBrands).where(eq(fixtureBrands.name, BRAND));

      for (const fixture of FIXTURES) {
        await tx
          .insert(fixtures)
          .values({ ...fixture, id: newId(), brandId: brand!.id })
          .onConflictDoNothing();
      }

      const rows = await tx
        .select({ id: fixtures.id, model: fixtures.model })
        .from(fixtures)
        .where(and(eq(fixtures.brandId, brand!.id)));

      console.log(`Catalog brand "${BRAND}" has ${rows.length} fixtures:`);

      for (const row of rows) {
        console.log(`  ${row.model}  ${row.id}`);
      }
    });
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
