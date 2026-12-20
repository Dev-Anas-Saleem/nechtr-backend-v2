import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { videoPresenters } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import type { CreatePresenterDto, PresenterDto, UpdatePresenterDto } from './videos.dto.js';

export type PresenterRow = typeof videoPresenters.$inferSelect;

const AUDITED = ['name', 'avatarId', 'voiceId', 'userId'] as const;

/**
 * The company's AI avatars for presentation videos. The avatar itself is made in HeyGen; this
 * keeps its ids and which team member it stands for.
 */
@Injectable()
export class VideoPresentersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly companies: CompaniesService,
  ) {}

  async create(input: CreatePresenterDto): Promise<PresenterDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      if (input.userId) {
        await this.companies.requireActiveMembersInTx(tx, [input.userId]);
        await this.assertNoOtherAvatar(tx, input.userId, null);
      }

      const [created] = await tx
        .insert(videoPresenters)
        .values({
          id: newId(),
          companyId,
          name: input.name,
          avatarId: input.avatarId,
          voiceId: input.voiceId ?? null,
          userId: input.userId ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'video_presenter.created',
        targetType: 'video_presenter',
        targetId: created!.id,
        after: pickAudited(created!),
      });

      return created!;
    });

    return toPresenterDto(row);
  }

  /** Live presenters, oldest first. */
  async list(): Promise<PresenterDto[]> {
    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(videoPresenters)
        .where(isNull(videoPresenters.archivedAt))
        .orderBy(asc(videoPresenters.createdAt), asc(videoPresenters.id)),
    );

    return rows.map(toPresenterDto);
  }

  async update(id: string, input: UpdatePresenterDto): Promise<PresenterDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('video presenter', toPresenterDto(before));
      }

      if (input.userId) {
        await this.companies.requireActiveMembersInTx(tx, [input.userId]);
        await this.assertNoOtherAvatar(tx, input.userId, id);
      }

      const [after] = await tx
        .update(videoPresenters)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.avatarId !== undefined && { avatarId: input.avatarId }),
          ...(input.voiceId !== undefined && { voiceId: input.voiceId }),
          ...(input.userId !== undefined && { userId: input.userId }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${videoPresenters.version} + 1`,
        })
        .where(eq(videoPresenters.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'video_presenter.updated',
        targetType: 'video_presenter',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return after!;
    });

    return toPresenterDto(row);
  }

  /** Takes a presenter out of the pickers. Videos already made with it keep its name. */
  async archive(id: string): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await tx
        .update(videoPresenters)
        .set({
          archivedAt: new Date(),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${videoPresenters.version} + 1`,
        })
        .where(eq(videoPresenters.id, id));
      await this.audit.record(tx, {
        action: 'video_presenter.archived',
        targetType: 'video_presenter',
        targetId: id,
        before: pickAudited(before),
      });
    });
  }

  /** A live presenter of the current company. 404 `video_presenter_not_found`. */
  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<PresenterRow> {
    const query = tx
      .select()
      .from(videoPresenters)
      .where(and(eq(videoPresenters.id, id), isNull(videoPresenters.archivedAt)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('video_presenter');
    }

    return row;
  }

  /**
   * Who presents when the request names no one: the asking member's own avatar, else the
   * company's only one. 409 `presenter_required` when that is not clear.
   */
  async resolveInTx(tx: Tx, presenterId: string | undefined): Promise<PresenterRow> {
    if (presenterId) {
      return this.requireInTx(tx, presenterId);
    }

    const actor = this.context.requireActor();
    const live = await tx
      .select()
      .from(videoPresenters)
      .where(isNull(videoPresenters.archivedAt))
      .orderBy(asc(videoPresenters.createdAt));
    const own = live.find((row) => row.userId === actor.userId);
    const chosen = own ?? (live.length === 1 ? live[0] : undefined);

    if (!chosen) {
      throw AppError.conflict(
        'presenter_required',
        live.length === 0
          ? 'Add an AI avatar for the company first (POST /v1/video-presenters)'
          : 'Choose which avatar presents (presenterId)',
      );
    }

    return chosen;
  }

  private async assertNoOtherAvatar(tx: Tx, userId: string, exceptId: string | null) {
    const [other] = await tx
      .select({ id: videoPresenters.id })
      .from(videoPresenters)
      .where(and(eq(videoPresenters.userId, userId), isNull(videoPresenters.archivedAt)));

    if (other && other.id !== exceptId) {
      throw AppError.conflict(
        'presenter_exists',
        'This team member already has an avatar. Update or archive it first.',
        { presenterId: other.id },
      );
    }
  }
}

export function toPresenterDto(row: PresenterRow): PresenterDto {
  return {
    id: row.id,
    name: row.name,
    avatarId: row.avatarId,
    voiceId: row.voiceId,
    userId: row.userId,
    version: row.version,
    createdAt: row.createdAt,
  };
}

function pickAudited(row: PresenterRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}
