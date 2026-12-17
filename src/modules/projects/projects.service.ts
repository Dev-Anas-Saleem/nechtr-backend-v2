import { HttpStatus, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, isNull, lt, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { projects } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  CreateProjectDto,
  ProjectDto,
  ProjectPageDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './projects.dto.js';

export type ProjectRow = typeof projects.$inferSelect;

/** Fields copied from create and update requests, and recorded in the audit log. */
const EDITABLE = [
  'name',
  'status',
  'clientName',
  'clientEmail',
  'clientPhone',
  'address',
  'latitude',
  'longitude',
  'notes',
] as const;

/** Fields that cannot be cleared: a null in a PATCH leaves them unchanged. */
const REQUIRED = new Set<string>(['name', 'status']);

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  async create(input: CreateProjectDto): Promise<ProjectDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const values = pickEditable(input);

    assertCoordinates(values.latitude ?? null, values.longitude ?? null);

    const row = await this.db.tenant(async (tx) => {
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
    });

    return toProjectDto(row);
  }

  async list(query: ProjectQueryDto): Promise<ProjectPageDto> {
    const { companyId } = this.context.requireTenant();
    const filters: SQL[] = [eq(projects.companyId, companyId), isNull(projects.deletedAt)];

    if (query.status) {
      filters.push(eq(projects.status, query.status));
    }

    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;

      filters.push(or(ilike(projects.name, pattern), ilike(projects.clientName, pattern))!);
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(lt(projects.createdAt, at), and(eq(projects.createdAt, at), lt(projects.id, id)))!,
      );
    }

    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(projects)
        .where(and(...filters))
        .orderBy(desc(projects.createdAt), desc(projects.id))
        .limit(query.limit + 1),
    );
    const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));

    return { items: page.items.map(toProjectDto), nextCursor: page.nextCursor };
  }

  async get(id: string): Promise<ProjectDto> {
    return toProjectDto(await this.db.tenant((tx) => this.requireRow(tx, id)));
  }

  async update(id: string, input: UpdateProjectDto): Promise<ProjectDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, undefined, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('project', toProjectDto(before));
      }

      const changes = pickEditable(input);

      assertCoordinates(
        changes.latitude !== undefined ? changes.latitude : before.latitude,
        changes.longitude !== undefined ? changes.longitude : before.longitude,
      );

      const [after] = await tx
        .update(projects)
        .set({
          ...changes,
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

      return after!;
    });

    return toProjectDto(row);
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
   * For other modules: the live project in the current company, inside their transaction.
   * Throws 404 `project_not_found` when it is missing, deleted or belongs to another company.
   */
  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ProjectRow> {
    return this.requireRow(tx, id, undefined, forUpdate);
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

function idTaken(): AppError {
  return AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function toProjectDto(row: ProjectRow): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    clientName: row.clientName,
    clientEmail: row.clientEmail,
    clientPhone: row.clientPhone,
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
