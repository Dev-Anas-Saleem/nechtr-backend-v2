import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeTextCursor, encodeTextCursor } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { normalizePhrase } from '../../common/phrase.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { fixtureBrands, fixtures } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  BrandDto,
  CreateBrandDto,
  CreateFixtureDto,
  FixtureDto,
  FixturePageDto,
  FixtureQueryDto,
  UpdateBrandDto,
  UpdateFixtureDto,
} from './catalog.dto.js';

export type BrandRow = typeof fixtureBrands.$inferSelect;
export type FixtureRow = typeof fixtures.$inferSelect;
export type FixtureWithBrand = FixtureRow & { brandName: string };

const FIXTURE_FIELDS = [
  'model',
  'name',
  'fixtureType',
  'beamType',
  'beamAngleDeg',
  'lumens',
  'wattage',
  'colorTempK',
  'voltage',
  'minVoltage',
  'maxVoltage',
  'finish',
  'ipRating',
  'warrantyMonths',
  'description',
  'imageUrl',
  'renderHints',
  'aliases',
  'active',
] as const;

/** Fields that cannot be cleared: a null in a PATCH leaves them unchanged. */
const REQUIRED_FIXTURE_FIELDS = new Set<string>([
  'model',
  'name',
  'fixtureType',
  'renderHints',
  'aliases',
  'active',
]);

/**
 * The curated fixture catalog. Contractors read it; Nechtr staff edit it through admin routes.
 * Edits are platform-level audit events (no company).
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  // ---- Reads ----

  async listBrands(includeInactive = false): Promise<BrandDto[]> {
    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(fixtureBrands)
        .where(includeInactive ? undefined : eq(fixtureBrands.active, true))
        .orderBy(asc(fixtureBrands.name)),
    );

    return rows.map(toBrandDto);
  }

  /** Sorted by name. Inactive fixtures and brands are hidden unless an admin asks for them. */
  async listFixtures(query: FixtureQueryDto, includeInactive = false): Promise<FixturePageDto> {
    const filters: SQL[] = [];

    if (!includeInactive) {
      filters.push(eq(fixtures.active, true), eq(fixtureBrands.active, true));
    }

    if (query.brandId) {
      filters.push(eq(fixtures.brandId, query.brandId));
    }

    if (query.fixtureType) {
      filters.push(eq(fixtures.fixtureType, query.fixtureType));
    }

    if (query.beamType) {
      filters.push(eq(fixtures.beamType, query.beamType));
    }

    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

      filters.push(or(ilike(fixtures.name, pattern), ilike(fixtures.model, pattern))!);
    }

    if (query.cursor) {
      const { value, id } = decodeTextCursor(query.cursor);

      filters.push(
        or(gt(fixtures.name, value), and(eq(fixtures.name, value), gt(fixtures.id, id)))!,
      );
    }

    const rows = await this.db.tenant((tx) =>
      this.selectWithBrand(tx)
        .where(and(...filters))
        .orderBy(asc(fixtures.name), asc(fixtures.id))
        .limit(query.limit + 1),
    );
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);

    return {
      items: items.map(toFixtureDto),
      nextCursor: rows.length > query.limit && last ? encodeTextCursor(last.name, last.id) : null,
    };
  }

  async getFixture(id: string): Promise<FixtureDto> {
    const [row] = await this.db.tenant((tx) => this.selectWithBrand(tx).where(eq(fixtures.id, id)));

    if (!row) {
      throw AppError.notFound('fixture');
    }

    return toFixtureDto(row);
  }

  /**
   * For other modules: the listed fixtures with their brand, inside the caller's transaction.
   * Throws 422 `fixture_unavailable` when any is unknown or retired.
   */
  async requireActiveFixtures(tx: Tx, ids: string[]): Promise<Map<string, FixtureWithBrand>> {
    const unique = [...new Set(ids)];

    if (unique.length === 0) {
      return new Map();
    }

    const rows = await this.selectWithBrand(tx).where(
      and(inArray(fixtures.id, unique), eq(fixtures.active, true), eq(fixtureBrands.active, true)),
    );
    const found = new Map(rows.map((row) => [row.id, row]));
    const missing = unique.filter((id) => !found.has(id));

    if (missing.length > 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'fixture_unavailable',
        'Some fixtures are not in the catalog',
        {
          fixtureIds: missing,
        },
      );
    }

    return found;
  }

  /** For matching a spoken or typed parts list: every fixture a contractor can still order. */
  async listActiveFixtures(tx: Tx): Promise<FixtureWithBrand[]> {
    return this.selectWithBrand(tx)
      .where(and(eq(fixtures.active, true), eq(fixtureBrands.active, true)))
      .orderBy(asc(fixtures.name), asc(fixtures.id));
  }

  /** The same lookup without the active check, for showing what a past design used. */
  async findFixtures(tx: Tx, ids: string[]): Promise<Map<string, FixtureWithBrand>> {
    const unique = [...new Set(ids)];

    if (unique.length === 0) {
      return new Map();
    }

    const rows = await this.selectWithBrand(tx).where(inArray(fixtures.id, unique));

    return new Map(rows.map((row) => [row.id, row]));
  }

  // ---- Staff edits (system role, platform audit events) ----

  async createBrand(input: CreateBrandDto): Promise<BrandDto> {
    const actor = this.context.requireActor();
    const id = newId();

    const row = await this.db.system(async (tx) => {
      const [created] = await tx
        .insert(fixtureBrands)
        .values({
          id,
          name: input.name,
          website: input.website ?? null,
          active: input.active ?? true,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: fixtureBrands.name })
        .returning();

      if (!created) {
        throw AppError.conflict('brand_exists', `A brand named ${input.name} already exists`);
      }

      await this.audit.record(tx, {
        companyId: null,
        action: 'catalog.brand_created',
        targetType: 'fixture_brand',
        targetId: id,
        after: pickBrand(created),
      });

      return created;
    });

    return toBrandDto(row);
  }

  async updateBrand(id: string, input: UpdateBrandDto): Promise<BrandDto> {
    const actor = this.context.requireActor();

    const row = await this.db.system(async (tx) => {
      const [before] = await tx
        .select()
        .from(fixtureBrands)
        .where(eq(fixtureBrands.id, id))
        .for('update');

      if (!before) {
        throw AppError.notFound('brand');
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('brand', toBrandDto(before));
      }

      if (input.name && input.name !== before.name) {
        const [clash] = await tx
          .select({ id: fixtureBrands.id })
          .from(fixtureBrands)
          .where(eq(fixtureBrands.name, input.name));

        if (clash) {
          throw AppError.conflict('brand_exists', `A brand named ${input.name} already exists`);
        }
      }

      const [after] = await tx
        .update(fixtureBrands)
        .set({
          ...(input.name && { name: input.name }),
          ...(input.website !== undefined && { website: input.website }),
          ...(typeof input.active === 'boolean' && { active: input.active }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${fixtureBrands.version} + 1`,
        })
        .where(eq(fixtureBrands.id, id))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'catalog.brand_updated',
        targetType: 'fixture_brand',
        targetId: id,
        before: pickBrand(before),
        after: pickBrand(after!),
      });

      return after!;
    });

    return toBrandDto(row);
  }

  async createFixture(input: CreateFixtureDto): Promise<FixtureDto> {
    const actor = this.context.requireActor();
    const id = newId();

    await this.db.system(async (tx) => {
      const [brand] = await tx
        .select({ id: fixtureBrands.id })
        .from(fixtureBrands)
        .where(eq(fixtureBrands.id, input.brandId));

      if (!brand) {
        throw AppError.notFound('brand');
      }

      assertVoltageRange(input.minVoltage ?? null, input.maxVoltage ?? null);

      const [created] = await tx
        .insert(fixtures)
        .values({
          ...pickFixtureInput(input),
          id,
          brandId: input.brandId,
          model: input.model,
          name: input.name,
          fixtureType: input.fixtureType,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: [fixtures.brandId, fixtures.model] })
        .returning();

      if (!created) {
        throw fixtureExists(input.model);
      }

      await this.audit.record(tx, {
        companyId: null,
        action: 'catalog.fixture_created',
        targetType: 'fixture',
        targetId: id,
        after: pickFixture(created),
      });
    });

    return this.getFixture(id);
  }

  async updateFixture(id: string, input: UpdateFixtureDto): Promise<FixtureDto> {
    const actor = this.context.requireActor();

    await this.db.system(async (tx) => {
      const [before] = await tx.select().from(fixtures).where(eq(fixtures.id, id)).for('update');

      if (!before) {
        throw AppError.notFound('fixture');
      }

      if (before.version !== input.version) {
        const [current] = await this.selectWithBrand(tx).where(eq(fixtures.id, id));

        throw AppError.versionConflict('fixture', toFixtureDto(current!));
      }

      if (input.model && input.model !== before.model) {
        const [clash] = await tx
          .select({ id: fixtures.id })
          .from(fixtures)
          .where(and(eq(fixtures.brandId, before.brandId), eq(fixtures.model, input.model)));

        if (clash) {
          throw fixtureExists(input.model);
        }
      }

      assertVoltageRange(
        input.minVoltage !== undefined ? input.minVoltage : before.minVoltage,
        input.maxVoltage !== undefined ? input.maxVoltage : before.maxVoltage,
      );

      const [after] = await tx
        .update(fixtures)
        .set({
          ...pickFixtureInput(input),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${fixtures.version} + 1`,
        })
        .where(eq(fixtures.id, id))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'catalog.fixture_updated',
        targetType: 'fixture',
        targetId: id,
        before: pickFixture(before),
        after: pickFixture(after!),
      });
    });

    return this.getFixture(id);
  }

  private selectWithBrand(tx: Tx) {
    return tx
      .select({
        ...FIXTURE_COLUMNS,
        brandName: fixtureBrands.name,
      })
      .from(fixtures)
      .innerJoin(fixtureBrands, eq(fixtureBrands.id, fixtures.brandId))
      .$dynamic();
  }
}

const FIXTURE_COLUMNS = {
  id: fixtures.id,
  brandId: fixtures.brandId,
  model: fixtures.model,
  name: fixtures.name,
  fixtureType: fixtures.fixtureType,
  beamType: fixtures.beamType,
  beamAngleDeg: fixtures.beamAngleDeg,
  lumens: fixtures.lumens,
  wattage: fixtures.wattage,
  colorTempK: fixtures.colorTempK,
  voltage: fixtures.voltage,
  minVoltage: fixtures.minVoltage,
  maxVoltage: fixtures.maxVoltage,
  finish: fixtures.finish,
  ipRating: fixtures.ipRating,
  warrantyMonths: fixtures.warrantyMonths,
  description: fixtures.description,
  imageUrl: fixtures.imageUrl,
  renderHints: fixtures.renderHints,
  aliases: fixtures.aliases,
  active: fixtures.active,
  createdAt: fixtures.createdAt,
  createdBy: fixtures.createdBy,
  updatedAt: fixtures.updatedAt,
  updatedBy: fixtures.updatedBy,
  version: fixtures.version,
};

function assertVoltageRange(min: number | null, max: number | null): void {
  if (min !== null && max !== null && min >= max) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation_failed',
      'minVoltage must be lower than maxVoltage',
      { errors: [{ field: 'minVoltage', messages: ['must be lower than maxVoltage'] }] },
    );
  }
}

function pickFixtureInput(input: CreateFixtureDto | UpdateFixtureDto): Partial<FixtureRow> {
  const values: Record<string, unknown> = {};

  for (const key of FIXTURE_FIELDS) {
    const value = input[key];

    if (value === undefined || (value === null && REQUIRED_FIXTURE_FIELDS.has(key))) {
      continue;
    }

    if (key === 'renderHints') {
      values[key] = { ...(value as object) };
    } else if (key === 'aliases') {
      values[key] = normalizeAliases(value as string[]);
    } else {
      values[key] = value;
    }
  }

  return values as Partial<FixtureRow>;
}

function normalizeAliases(aliases: string[]): string[] {
  return [...new Set(aliases.map(normalizePhrase).filter((alias) => alias.length > 0))];
}

function pickFixture(row: FixtureRow): Record<string, unknown> {
  return Object.fromEntries([
    ['brandId', row.brandId],
    ...FIXTURE_FIELDS.map((key) => [key, row[key]]),
  ]) as Record<string, unknown>;
}

function pickBrand(row: BrandRow): Record<string, unknown> {
  return { name: row.name, website: row.website, active: row.active };
}

function fixtureExists(model: string): AppError {
  return AppError.conflict('fixture_exists', `This brand already has a fixture ${model}`);
}

export function toBrandDto(row: BrandRow): BrandDto {
  return {
    id: row.id,
    name: row.name,
    website: row.website,
    active: row.active,
    version: row.version,
  };
}

export function toFixtureDto(row: FixtureWithBrand): FixtureDto {
  return {
    id: row.id,
    brand: { id: row.brandId, name: row.brandName },
    model: row.model,
    name: row.name,
    fixtureType: row.fixtureType,
    beamType: row.beamType,
    beamAngleDeg: row.beamAngleDeg,
    lumens: row.lumens,
    wattage: row.wattage,
    colorTempK: row.colorTempK,
    voltage: row.voltage,
    minVoltage: row.minVoltage,
    maxVoltage: row.maxVoltage,
    finish: row.finish,
    ipRating: row.ipRating,
    warrantyMonths: row.warrantyMonths,
    description: row.description,
    imageUrl: row.imageUrl,
    renderHints: row.renderHints,
    aliases: row.aliases,
    active: row.active,
    version: row.version,
  };
}
