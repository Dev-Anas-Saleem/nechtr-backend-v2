import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { escapeLike } from '../../common/like.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { customers, properties } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import type {
  ClientSummaryDto,
  CreateCustomerDto,
  CustomerDetailDto,
  CustomerDto,
  CustomerPageDto,
  CustomerQueryDto,
  UpdateCustomerDto,
} from './customers.dto.js';
import {
  formatAddress,
  PropertiesService,
  toPropertyDto,
  type PropertyRow,
} from './properties.service.js';

export type CustomerRow = typeof customers.$inferSelect;

/** Fields copied from create and update requests, and recorded in the audit log. */
const EDITABLE = ['name', 'email', 'phone', 'preferredChannel', 'notes'] as const;

/**
 * A contractor's clients (homeowners) and, through PropertiesService, their properties. Other
 * modules read clients only through `clientSummaries` and `requireInTx`.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly properties: PropertiesService,
    private readonly events: DomainEventsService,
  ) {}

  async create(input: CreateCustomerDto): Promise<CustomerDetailDto> {
    const customer = await this.db.tenant(async (tx) => {
      const { customer } = await this.createInTx(tx, input);

      return customer;
    });

    return this.get(customer.id);
  }

  /**
   * For other modules (converting a lead): inserts, audits and announces a customer, and their
   * first property when one is given, inside the caller's transaction.
   */
  async createInTx(
    tx: Tx,
    input: CreateCustomerDto,
  ): Promise<{ customer: CustomerRow; property: PropertyRow | null }> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const [row] = await tx
      .insert(customers)
      .values({
        ...pickEditable(input),
        name: input.name,
        id,
        companyId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .onConflictDoNothing({ target: customers.id })
      .returning();

    if (!row) {
      // A retried offline create: return what the first request made.
      return { customer: await this.requireRow(tx, id, () => idTaken()), property: null };
    }

    await this.audit.record(tx, {
      action: 'customer.created',
      targetType: 'customer',
      targetId: id,
      after: pickAudited(row),
    });

    await this.events.publish(tx, {
      type: 'customer.created',
      data: { customerId: id, name: row.name },
    });

    const property = input.property
      ? await this.properties.createInTx(tx, id, input.property)
      : null;

    return { customer: row, property };
  }

  async list(query: CustomerQueryDto): Promise<CustomerPageDto> {
    const { companyId } = this.context.requireTenant();
    const filters: SQL[] = [eq(customers.companyId, companyId), isNull(customers.deletedAt)];

    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;

      filters.push(
        or(
          ilike(customers.name, pattern),
          ilike(customers.email, pattern),
          ilike(customers.phone, pattern),
        )!,
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(lt(customers.createdAt, at), and(eq(customers.createdAt, at), lt(customers.id, id)))!,
      );
    }

    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(customers)
        .where(and(...filters))
        .orderBy(desc(customers.createdAt), desc(customers.id))
        .limit(query.limit + 1),
    );
    const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));

    return { items: page.items.map(toCustomerDto), nextCursor: page.nextCursor };
  }

  async get(id: string): Promise<CustomerDetailDto> {
    return this.db.tenant(async (tx) => {
      const row = await this.requireRow(tx, id);
      const owned = await tx
        .select()
        .from(properties)
        .where(and(eq(properties.customerId, id), isNull(properties.deletedAt)))
        .orderBy(asc(properties.createdAt), asc(properties.id));

      return Object.assign(toCustomerDto(row), { properties: owned.map(toPropertyDto) });
    });
  }

  async update(id: string, input: UpdateCustomerDto): Promise<CustomerDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, undefined, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('customer', toCustomerDto(before));
      }

      const [after] = await tx
        .update(customers)
        .set({
          ...pickEditable(input),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${customers.version} + 1`,
        })
        .where(eq(customers.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'customer.updated',
        targetType: 'customer',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return after!;
    });

    return toCustomerDto(row);
  }

  /**
   * Soft delete. The customer and their properties disappear from lists; projects that point at
   * the properties keep them, so a job's history never loses its client.
   */
  async remove(id: string): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, undefined, true);
      const now = new Date();

      await tx
        .update(customers)
        .set({
          deletedAt: now,
          updatedAt: now,
          updatedBy: actor.userId,
          version: sql`${customers.version} + 1`,
        })
        .where(eq(customers.id, id));
      await tx
        .update(properties)
        .set({
          deletedAt: now,
          updatedAt: now,
          updatedBy: actor.userId,
          version: sql`${properties.version} + 1`,
        })
        .where(and(eq(properties.customerId, id), isNull(properties.deletedAt)));
      await this.audit.record(tx, {
        action: 'customer.deleted',
        targetType: 'customer',
        targetId: id,
        before: pickAudited(before),
      });
    });
  }

  /** For other modules: the live customer in the current company, inside their transaction. */
  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<CustomerRow> {
    return this.requireRow(tx, id, undefined, forUpdate);
  }

  /**
   * For other modules: who the client is and where, for each property id. Deleted customers and
   * properties are included, because a past job still shows who it was for.
   */
  async clientSummaries(tx: Tx, propertyIds: string[]): Promise<Map<string, ClientSummaryDto>> {
    const ids = [...new Set(propertyIds)];

    if (ids.length === 0) {
      return new Map();
    }

    const rows = await tx
      .select({ property: properties, customer: customers })
      .from(properties)
      .innerJoin(customers, eq(customers.id, properties.customerId))
      .where(inArray(properties.id, ids));

    return new Map(
      rows.map(({ property, customer }) => [
        property.id,
        {
          customerId: customer.id,
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          preferredChannel: customer.preferredChannel,
          propertyId: property.id,
          propertyLabel: property.label,
          formattedAddress: formatAddress(property),
        },
      ]),
    );
  }

  /**
   * For project search: a subquery of the ids of properties whose customer name matches. Used as
   * `inArray(projects.propertyId, ...)`, so the search stays one query.
   */
  propertyIdsMatchingClient(text: string): SQL {
    const pattern = `%${escapeLike(text)}%`;

    return sql`(SELECT ${properties.id} FROM ${properties}
      JOIN ${customers} ON ${customers.id} = ${properties.customerId}
      WHERE ${customers.name} ILIKE ${pattern})`;
  }

  /** Property ids of one customer (deleted included), for filtering projects by customer. */
  propertyIdsOfCustomer(customerId: string): SQL {
    return sql`(SELECT ${properties.id} FROM ${properties}
      WHERE ${properties.customerId} = ${customerId})`;
  }

  private async requireRow(
    tx: Tx,
    id: string,
    onMissing: () => AppError = () => AppError.notFound('customer'),
    forUpdate = false,
  ): Promise<CustomerRow> {
    const query = tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), isNull(customers.deletedAt)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw onMissing();
    }

    return row;
  }
}

type EditableValues = Partial<Pick<CustomerRow, (typeof EDITABLE)[number]>>;

function pickEditable(input: CreateCustomerDto | UpdateCustomerDto): EditableValues {
  const values: Record<string, unknown> = {};

  for (const key of EDITABLE) {
    const value = input[key];

    // name cannot be cleared: a null leaves it unchanged.
    if (value === undefined || (value === null && key === 'name')) {
      continue;
    }

    values[key] = value;
  }

  return values as EditableValues;
}

function pickAudited(row: CustomerRow): Record<string, unknown> {
  return Object.fromEntries(EDITABLE.map((key) => [key, row[key]]));
}

function idTaken(): AppError {
  return AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
}

export function toCustomerDto(row: CustomerRow): CustomerDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    preferredChannel: row.preferredChannel,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
