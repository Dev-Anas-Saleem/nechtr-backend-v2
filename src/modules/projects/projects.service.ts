import { Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { escapeLike } from '../../common/like.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { PROJECT_STAGES, projects, type ProjectStage } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { ClientSummaryDto } from '../customers/customers.dto.js';
import { CustomersService } from '../customers/customers.service.js';
import { PropertiesService } from '../customers/properties.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import type {
  CreateProjectDto,
  ProjectDto,
  ProjectPageDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './projects.dto.js';

export type ProjectRow = typeof projects.$inferSelect;

/** Fields copied from create and update requests, and recorded in the audit log. */
const EDITABLE = ['name', 'stage', 'propertyId', 'notes'] as const;

/** Fields that cannot be cleared: a null in a PATCH leaves them unchanged. */
const REQUIRED = new Set<string>(['name', 'stage']);

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly customers: CustomersService,
    private readonly properties: PropertiesService,
    private readonly events: DomainEventsService,
  ) {}

  async create(input: CreateProjectDto): Promise<ProjectDto> {
    return this.db.tenant(async (tx) => this.toDto(tx, await this.createInTx(tx, input)));
  }

  /** For other modules (converting a lead): inserts and audits a project in their transaction. */
  async createInTx(tx: Tx, input: CreateProjectDto): Promise<ProjectRow> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const values = pickEditable(input);

    if (values.propertyId) {
      await this.properties.requireInTx(tx, values.propertyId);
    }

    const [created] = await tx
      .insert(projects)
      .values({
        ...values,
        name: input.name,
        id,
        companyId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .onConflictDoNothing({ target: projects.id })
      .returning();

    if (!created) {
      // A retried offline create: return what the first request made.
      return this.requireRow(tx, id, () => idTaken());
    }

    await this.audit.record(tx, {
      action: 'project.created',
      targetType: 'project',
      targetId: id,
      projectId: id,
      after: pickAudited(created),
    });

    return created;
  }

  async list(query: ProjectQueryDto): Promise<ProjectPageDto> {
    const { companyId } = this.context.requireTenant();
    const filters: SQL[] = [eq(projects.companyId, companyId), isNull(projects.deletedAt)];

    if (query.stage) {
      filters.push(eq(projects.stage, query.stage));
    }

    if (query.propertyId) {
      filters.push(eq(projects.propertyId, query.propertyId));
    }

    if (query.customerId) {
      filters.push(
        inArray(projects.propertyId, this.customers.propertyIdsOfCustomer(query.customerId)),
      );
    }

    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;

      filters.push(
        or(
          ilike(projects.name, pattern),
          inArray(projects.propertyId, this.customers.propertyIdsMatchingClient(query.q)),
        )!,
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(lt(projects.createdAt, at), and(eq(projects.createdAt, at), lt(projects.id, id)))!,
      );
    }

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(projects)
        .where(and(...filters))
        .orderBy(desc(projects.createdAt), desc(projects.id))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));
      const clients = await this.customers.clientSummaries(
        tx,
        page.items.flatMap((row) => (row.propertyId ? [row.propertyId] : [])),
      );

      return {
        items: page.items.map((row) => toProjectDto(row, clients)),
        nextCursor: page.nextCursor,
      };
    });
  }

  async get(id: string): Promise<ProjectDto> {
    return this.db.tenant(async (tx) => this.toDto(tx, await this.requireRow(tx, id)));
  }

  async update(id: string, input: UpdateProjectDto): Promise<ProjectDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, undefined, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('project', await this.toDto(tx, before));
      }

      const changes = pickEditable(input);

      if (changes.propertyId && changes.propertyId !== before.propertyId) {
        await this.properties.requireInTx(tx, changes.propertyId);
      }

      const stageChanged = changes.stage !== undefined && changes.stage !== before.stage;
      const [after] = await tx
        .update(projects)
        .set({
          ...changes,
          ...(stageChanged && { stageChangedAt: new Date() }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${projects.version} + 1`,
        })
        .where(eq(projects.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'project.updated',
        targetType: 'project',
        targetId: id,
        projectId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      if (stageChanged) {
        await this.events.publish(tx, {
          type: 'project.stage_changed',
          projectId: id,
          data: { projectId: id, from: before.stage, to: after!.stage },
        });
      }

      return this.toDto(tx, after!);
    });
  }

  /** Soft delete: the project disappears from the app but stays in the database and audit log. */
  async remove(id: string): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, undefined, true);

      await tx
        .update(projects)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${projects.version} + 1`,
        })
        .where(eq(projects.id, id));
      await this.audit.record(tx, {
        action: 'project.deleted',
        targetType: 'project',
        targetId: id,
        projectId: id,
        before: pickAudited(before),
      });
    });
  }

  /**
   * For other modules: moves a project forward to `to` (a sent proposal to proposed, a signed one
   * to won). Never moves it back, and leaves lost projects alone. Audited, with the domain event.
   */
  async advanceStageInTx(tx: Tx, id: string, to: ProjectStage): Promise<boolean> {
    const before = await this.requireRow(tx, id, undefined, true);
    const order = PROJECT_STAGES.indexOf(before.stage);

    if (before.stage === 'lost' || order >= PROJECT_STAGES.indexOf(to)) {
      return false;
    }

    const [after] = await tx
      .update(projects)
      .set({
        stage: to,
        stageChangedAt: new Date(),
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${projects.version} + 1`,
      })
      .where(eq(projects.id, id))
      .returning();

    await this.audit.record(tx, {
      action: 'project.updated',
      targetType: 'project',
      targetId: id,
      projectId: id,
      before: pickAudited(before),
      after: pickAudited(after!),
    });
    await this.events.publish(tx, {
      type: 'project.stage_changed',
      projectId: id,
      data: { projectId: id, from: before.stage, to },
    });

    return true;
  }

  /**
   * For other modules: the live project in the current company, inside their transaction.
   * Throws 404 `project_not_found` when it is missing, deleted or belongs to another company.
   */
  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ProjectRow> {
    return this.requireRow(tx, id, undefined, forUpdate);
  }

  private async toDto(tx: Tx, row: ProjectRow): Promise<ProjectDto> {
    const clients = await this.customers.clientSummaries(
      tx,
      row.propertyId ? [row.propertyId] : [],
    );

    return toProjectDto(row, clients);
  }

  private async requireRow(
    tx: Tx,
    id: string,
    onMissing: () => AppError = () => AppError.notFound('project'),
    forUpdate = false,
  ): Promise<ProjectRow> {
    const query = tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), isNull(projects.deletedAt)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw onMissing();
    }

    return row;
  }
}

type EditableValues = Partial<Pick<ProjectRow, (typeof EDITABLE)[number]>>;

function pickEditable(input: CreateProjectDto | UpdateProjectDto): EditableValues {
  const values: Record<string, unknown> = {};

  for (const key of EDITABLE) {
    const value = input[key];

    if (value === undefined || (value === null && REQUIRED.has(key))) {
      continue;
    }

    values[key] = value;
  }

  return values as EditableValues;
}

function pickAudited(row: ProjectRow): Record<string, unknown> {
  return Object.fromEntries(EDITABLE.map((key) => [key, row[key]]));
}

function idTaken(): AppError {
  return AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
}

export function toProjectDto(
  row: ProjectRow,
  clients: ReadonlyMap<string, ClientSummaryDto> = new Map(),
): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    stage: row.stage,
    stageChangedAt: row.stageChangedAt,
    propertyId: row.propertyId,
    client: (row.propertyId && clients.get(row.propertyId)) || null,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
