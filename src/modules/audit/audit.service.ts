import { Injectable } from '@nestjs/common';
import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { auditEvents } from '../../database/schema/index.js';
import { diffChanges } from './diff.js';

export interface AuditRecordInput {
  /** Dotted verb, e.g. `company.updated`, `fixture.added`, `project.renamed`. */
  action: string;
  targetType: string;
  targetId?: string | null;
  projectId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
  /** Defaults to the current tenant. */
  companyId?: string;
}

export interface AuditQuery {
  targetType?: string;
  targetId?: string;
  projectId?: string;
  cursor?: string;
  limit: number;
}

type AuditRow = typeof auditEvents.$inferSelect;

/**
 * Records audit events. Call `record` with the same transaction as the change it describes, so the
 * history can never disagree with the data: if the change rolls back, so does its audit event.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
  ) {}

  async record(tx: Tx, input: AuditRecordInput): Promise<void> {
    const companyId = input.companyId ?? this.context.requireTenant().companyId;
    const actor = this.context.actor;
    const hasSnapshots = input.before !== undefined || input.after !== undefined;

    await tx.insert(auditEvents).values({
      id: newId(),
      occurredAt: new Date(),
      companyId,
      actorType: actor ? 'user' : 'system',
      actorUserId: actor?.userId ?? null,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      projectId: input.projectId ?? null,
      requestId: this.context.requestId ?? null,
      changes: hasSnapshots ? diffChanges(input.before, input.after) : null,
      metadata: input.metadata ?? null,
    });
  }

  /** Newest first, cursor-paginated. RLS limits results to the current company. */
  async list(query: AuditQuery): Promise<{ items: AuditRow[]; nextCursor: string | null }> {
    const { companyId } = this.context.requireTenant();
    const filters: SQL[] = [eq(auditEvents.companyId, companyId)];

    if (query.targetType) {
      filters.push(eq(auditEvents.targetType, query.targetType));
    }

    if (query.targetId) {
      filters.push(eq(auditEvents.targetId, query.targetId));
    }

    if (query.projectId) {
      filters.push(eq(auditEvents.projectId, query.projectId));
    }

    if (query.cursor) {
      const { occurredAt, id } = decodeCursor(query.cursor);

      filters.push(
        or(
          lt(auditEvents.occurredAt, occurredAt),
          and(eq(auditEvents.occurredAt, occurredAt), lt(auditEvents.id, id)),
        )!,
      );
    }

    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(and(...filters))
        .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
        .limit(query.limit + 1),
    );

    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    const nextCursor = rows.length > query.limit && last ? encodeCursor(last) : null;

    return { items, nextCursor };
  }
}

function encodeCursor(row: Pick<AuditRow, 'occurredAt' | 'id'>): string {
  return Buffer.from(`${row.occurredAt.toISOString()}|${row.id}`).toString('base64url');
}

function decodeCursor(cursor: string): { occurredAt: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const occurredAt = new Date(iso ?? '');

  if (!id || Number.isNaN(occurredAt.getTime())) {
    throw AppError.badRequest('invalid_cursor', 'The pagination cursor is not valid');
  }

  return { occurredAt, id };
}
