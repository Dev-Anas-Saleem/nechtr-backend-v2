import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeTextCursor, encodeTextCursor } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { normalizePhrase } from '../../common/phrase.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { accessories, fixtureBrands } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  AccessoryDto,
  AccessoryPageDto,
  AccessoryQueryDto,
  CreateAccessoryDto,
  UpdateAccessoryDto,
} from './accessories.dto.js';

export type AccessoryRow = typeof accessories.$inferSelect;
export type AccessoryWithBrand = AccessoryRow & { brandName: string };

const FIELDS = [
  'model',
  'name',
  'kind',
  'unit',
  'capacityW',
  'tapsV',
  'gaugeAwg',
  'packSize',
  'warrantyMonths',
  'description',
  'aliases',
  'active',
] as const;

/** Fields that cannot be cleared: a null in a PATCH leaves them unchanged. */
const REQUIRED = new Set<string>(['model', 'name', 'kind', 'unit', 'aliases', 'active']);

/**
 * Accessories in the catalog: transformers, wire, connectors, stakes and the like. Same rules as
 * fixtures: contractors read, Nechtr staff edit through admin routes, and nothing is deleted.
 */
@Injectable()
export class AccessoriesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  async list(query: AccessoryQueryDto, includeInactive = false): Promise<AccessoryPageDto> {
    const filters: SQL[] = [];

    if (!includeInactive) {
      filters.push(eq(accessories.active, true), eq(fixtureBrands.active, true));
    }

    if (query.kind) {
      filters.push(eq(accessories.kind, query.kind));
    }

    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

      filters.push(or(ilike(accessories.name, pattern), ilike(accessories.model, pattern))!);
    }

    if (query.cursor) {
      const { value, id } = decodeTextCursor(query.cursor);

      filters.push(
        or(gt(accessories.name, value), and(eq(accessories.name, value), gt(accessories.id, id)))!,
      );
    }

    const rows = await this.db.tenant((tx) =>
      this.selectWithBrand(tx)
        .where(and(...filters))
        .orderBy(asc(accessories.name), asc(accessories.id))
        .limit(query.limit + 1),
    );
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);

    return {
      items: items.map(toAccessoryDto),
      nextCursor: rows.length > query.limit && last ? encodeTextCursor(last.name, last.id) : null,
    };
  }

  async get(id: string): Promise<AccessoryDto> {
    const [row] = await this.db.tenant((tx) =>
      this.selectWithBrand(tx).where(eq(accessories.id, id)),
    );

    if (!row) {
      throw AppError.notFound('accessory');
    }

    return toAccessoryDto(row);
  }

  /** For other modules: the listed accessories, retired or not, inside the caller's transaction. */
  async findInTx(tx: Tx, ids: string[]): Promise<Map<string, AccessoryWithBrand>> {
    const unique = [...new Set(ids)];

    if (unique.length === 0) {
      return new Map();
    }

    const rows = await this.selectWithBrand(tx).where(inArray(accessories.id, unique));

    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Like `findInTx`, but throws 422 `accessory_unavailable` when any is unknown or retired. */
  async requireActiveInTx(tx: Tx, ids: string[]): Promise<Map<string, AccessoryWithBrand>> {
    const found = await this.findInTx(tx, ids);
    const missing = [...new Set(ids)].filter((id) => !found.get(id)?.active);

    if (missing.length > 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'accessory_unavailable',
        'Some accessories are not in the catalog',
        { accessoryIds: missing },
      );
    }

    return found;
  }

  /**
   * For BOMs: an active catalog wire of each gauge. One from a preferred brand (the brand of the
   * transformers) wins; otherwise the first by name, so the choice is stable.
   */
  async wireByGaugeInTx(
    tx: Tx,
    gauges: number[],
    preferBrandIds: string[] = [],
  ): Promise<Map<number, AccessoryWithBrand>> {
    if (gauges.length === 0) {
      return new Map();
    }

    const rows = await this.selectWithBrand(tx)
      .where(
        and(
          eq(accessories.kind, 'wire'),
          eq(accessories.active, true),
          inArray(accessories.gaugeAwg, [...new Set(gauges)]),
        ),
      )
      .orderBy(asc(accessories.name), asc(accessories.id));
    const preferred = new Set(preferBrandIds);
    const found = new Map<number, AccessoryWithBrand>();

    for (const row of rows) {
      const current = found.get(row.gaugeAwg!);

      if (!current || (preferred.has(row.brandId) && !preferred.has(current.brandId))) {
        found.set(row.gaugeAwg!, row);
      }
    }

    return found;
  }

  // ---- Staff edits (system role, platform audit events) ----

  async create(input: CreateAccessoryDto): Promise<AccessoryDto> {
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

      const [created] = await tx
        .insert(accessories)
        .values({
          ...pickInput(input),
          id,
          brandId: input.brandId,
          model: input.model,
          name: input.name,
          kind: input.kind,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: [accessories.brandId, accessories.model] })
        .returning();

      if (!created) {
        throw accessoryExists(input.model);
      }

      await this.audit.record(tx, {
        companyId: null,
        action: 'catalog.accessory_created',
        targetType: 'accessory',
        targetId: id,
        after: pickAudited(created),
      });
    });

    return this.get(id);
  }

  async update(id: string, input: UpdateAccessoryDto): Promise<AccessoryDto> {
    const actor = this.context.requireActor();

    await this.db.system(async (tx) => {
      const [before] = await tx
        .select()
        .from(accessories)
        .where(eq(accessories.id, id))
        .for('update');

      if (!before) {
        throw AppError.notFound('accessory');
      }

      if (before.version !== input.version) {
        const [current] = await this.selectWithBrand(tx).where(eq(accessories.id, id));

        throw AppError.versionConflict('accessory', toAccessoryDto(current!));
      }

      if (input.model && input.model !== before.model) {
        const [clash] = await tx
          .select({ id: accessories.id })
          .from(accessories)
          .where(and(eq(accessories.brandId, before.brandId), eq(accessories.model, input.model)));

        if (clash) {
          throw accessoryExists(input.model);
        }
      }

      const [after] = await tx
        .update(accessories)
        .set({
          ...pickInput(input),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${accessories.version} + 1`,
        })
        .where(eq(accessories.id, id))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'catalog.accessory_updated',
        targetType: 'accessory',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });
    });

    return this.get(id);
  }

  private selectWithBrand(tx: Tx) {
    return tx
      .select({ ...COLUMNS, brandName: fixtureBrands.name })
      .from(accessories)
      .innerJoin(fixtureBrands, eq(fixtureBrands.id, accessories.brandId))
      .$dynamic();
  }
}

const COLUMNS = {
  id: accessories.id,
  brandId: accessories.brandId,
  model: accessories.model,
  name: accessories.name,
  kind: accessories.kind,
  unit: accessories.unit,
  capacityW: accessories.capacityW,
  tapsV: accessories.tapsV,
  gaugeAwg: accessories.gaugeAwg,
  packSize: accessories.packSize,
  warrantyMonths: accessories.warrantyMonths,
  description: accessories.description,
  aliases: accessories.aliases,
  active: accessories.active,
  createdAt: accessories.createdAt,
  createdBy: accessories.createdBy,
  updatedAt: accessories.updatedAt,
  updatedBy: accessories.updatedBy,
  version: accessories.version,
};

function pickInput(input: CreateAccessoryDto | UpdateAccessoryDto): Partial<AccessoryRow> {
  const values: Record<string, unknown> = {};

  for (const key of FIELDS) {
    const value = input[key];

    if (value === undefined || (value === null && REQUIRED.has(key))) {
      continue;
    }

    values[key] =
      key === 'aliases'
        ? [...new Set((value as string[]).map(normalizePhrase).filter(Boolean))]
        : value;
  }

  return values as Partial<AccessoryRow>;
}

function pickAudited(row: AccessoryRow): Record<string, unknown> {
  return Object.fromEntries([
    ['brandId', row.brandId],
    ...FIELDS.map((key) => [key, row[key]]),
  ]) as Record<string, unknown>;
}

function accessoryExists(model: string): AppError {
  return AppError.conflict('accessory_exists', `This brand already has an accessory ${model}`);
}

export function toAccessoryDto(row: AccessoryWithBrand): AccessoryDto {
  return {
    id: row.id,
    brand: { id: row.brandId, name: row.brandName },
    model: row.model,
    name: row.name,
    kind: row.kind,
    unit: row.unit,
    capacityW: row.capacityW,
    tapsV: row.tapsV,
    gaugeAwg: row.gaugeAwg,
    packSize: row.packSize,
    warrantyMonths: row.warrantyMonths,
    description: row.description,
    aliases: row.aliases,
    active: row.active,
    version: row.version,
  };
}
