import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { customers, properties } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { CreatePropertyDto, PropertyDto, UpdatePropertyDto } from './properties.dto.js';

export type PropertyRow = typeof properties.$inferSelect;

const EDITABLE = [
  'label',
  'addressLine1',
  'addressLine2',
  'city',
  'region',
  'postalCode',
  'country',
  'latitude',
  'longitude',
  'notes',
] as const;

/** Fields that cannot be cleared: a null in a PATCH leaves them unchanged. */
const REQUIRED = new Set<string>(['country']);

/** A customer's properties: where lighting is designed and installed. */
@Injectable()
export class PropertiesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  async create(customerId: string, input: CreatePropertyDto): Promise<PropertyDto> {
    const row = await this.db.tenant(async (tx) => {
      await this.requireCustomer(tx, customerId, true);

      return this.createInTx(tx, customerId, input);
    });

    return toPropertyDto(row);
  }

  /** Inserts and audits a property of a customer the caller has already checked. */
  async createInTx(tx: Tx, customerId: string, input: CreatePropertyDto): Promise<PropertyRow> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const values = pickEditable(input);

    assertCoordinates(values.latitude ?? null, values.longitude ?? null);

    const [created] = await tx
      .insert(properties)
      .values({
        ...values,
        id,
        companyId,
        customerId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .onConflictDoNothing({ target: properties.id })
      .returning();

    if (!created) {
      const existing = await this.findRow(tx, customerId, id);

      if (!existing) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      return existing;
    }

    await this.audit.record(tx, {
      action: 'property.created',
      targetType: 'property',
      targetId: id,
      after: { customerId, ...pickAudited(created) },
    });

    return created;
  }

  async list(customerId: string): Promise<PropertyDto[]> {
    const rows = await this.db.tenant(async (tx) => {
      await this.requireCustomer(tx, customerId);

      return tx
        .select()
        .from(properties)
        .where(and(eq(properties.customerId, customerId), isNull(properties.deletedAt)))
        .orderBy(asc(properties.createdAt), asc(properties.id));
    });

    return rows.map(toPropertyDto);
  }

  async get(customerId: string, id: string): Promise<PropertyDto> {
    return toPropertyDto(await this.db.tenant((tx) => this.requireRow(tx, customerId, id)));
  }

  async update(customerId: string, id: string, input: UpdatePropertyDto): Promise<PropertyDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, customerId, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('property', toPropertyDto(before));
      }

      const changes = pickEditable(input);

      assertCoordinates(
        changes.latitude !== undefined ? changes.latitude : before.latitude,
        changes.longitude !== undefined ? changes.longitude : before.longitude,
      );

      const [after] = await tx
        .update(properties)
        .set({
          ...changes,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${properties.version} + 1`,
        })
        .where(eq(properties.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'property.updated',
        targetType: 'property',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return after!;
    });

    return toPropertyDto(row);
  }

  /** Soft delete. Projects that point at the property keep it for their history. */
  async remove(customerId: string, id: string): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, customerId, id, true);

      await tx
        .update(properties)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${properties.version} + 1`,
        })
        .where(eq(properties.id, id));
      await this.audit.record(tx, {
        action: 'property.deleted',
        targetType: 'property',
        targetId: id,
        before: pickAudited(before),
      });
    });
  }

  /**
   * For other modules: the live property with this id in the current company, whoever its
   * customer is. Throws 404 `property_not_found` when missing, deleted or another company's.
   */
  async requireInTx(tx: Tx, id: string): Promise<PropertyRow> {
    const [row] = await tx
      .select()
      .from(properties)
      .where(and(eq(properties.id, id), isNull(properties.deletedAt)));

    if (!row) {
      throw AppError.notFound('property');
    }

    return row;
  }

  private async requireCustomer(tx: Tx, customerId: string, forUpdate = false): Promise<void> {
    const query = tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, customerId), isNull(customers.deletedAt)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('customer');
    }
  }

  private async requireRow(
    tx: Tx,
    customerId: string,
    id: string,
    forUpdate = false,
  ): Promise<PropertyRow> {
    await this.requireCustomer(tx, customerId);

    const query = tx
      .select()
      .from(properties)
      .where(
        and(
          eq(properties.id, id),
          eq(properties.customerId, customerId),
          isNull(properties.deletedAt),
        ),
      );
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('property');
    }

    return row;
  }

  private async findRow(tx: Tx, customerId: string, id: string): Promise<PropertyRow | undefined> {
    const [row] = await tx
      .select()
      .from(properties)
      .where(and(eq(properties.id, id), eq(properties.customerId, customerId)));

    return row;
  }
}

type EditableValues = Partial<Pick<PropertyRow, (typeof EDITABLE)[number]>>;

function pickEditable(input: CreatePropertyDto | UpdatePropertyDto): EditableValues {
  const values: Record<string, unknown> = {};

  for (const key of EDITABLE) {
    const value = input[key];

    if (value === undefined || (value === null && REQUIRED.has(key))) {
      continue;
    }

    values[key] = key === 'country' && typeof value === 'string' ? value.toUpperCase() : value;
  }

  return values as EditableValues;
}

function pickAudited(row: PropertyRow): Record<string, unknown> {
  return Object.fromEntries(EDITABLE.map((key) => [key, row[key]]));
}

function assertCoordinates(latitude: number | null, longitude: number | null): void {
  if ((latitude === null) !== (longitude === null)) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation_failed',
      'Send latitude and longitude together',
      {
        errors: [{ field: 'latitude', messages: ['latitude and longitude go together'] }],
      },
    );
  }
}

/** "12 Oak Lane, Unit 2, Austin, TX 78701", leaving out empty parts. Null when nothing is set. */
export function formatAddress(
  row: Pick<PropertyRow, 'addressLine1' | 'addressLine2' | 'city' | 'region' | 'postalCode'>,
): string | null {
  const regionAndCode = [row.region, row.postalCode].filter(Boolean).join(' ');
  const parts = [row.addressLine1, row.addressLine2, row.city, regionAndCode].filter(
    (part): part is string => Boolean(part && part.trim()),
  );

  return parts.length > 0 ? parts.join(', ') : null;
}

export function toPropertyDto(row: PropertyRow): PropertyDto {
  return {
    id: row.id,
    customerId: row.customerId,
    label: row.label,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    city: row.city,
    region: row.region,
    postalCode: row.postalCode,
    country: row.country,
    formattedAddress: formatAddress(row),
    latitude: row.latitude,
    longitude: row.longitude,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
