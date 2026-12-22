import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, count, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companycamPhotos, companycamProjectLinks } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { CompanyCamApi, CompanyCamError, type CompanyCamProject } from './api/companycam-api.js';
import { CompanyCamConnectionsService } from './companycam-connections.service.js';
import { toAppError } from './companycam-errors.js';
import type {
  CompanyCamLinkDto,
  CompanyCamProjectPageDto,
  CompanyCamProjectQueryDto,
  LinkCompanyCamProjectDto,
} from './companycam.dto.js';

export type LinkRow = typeof companycamProjectLinks.$inferSelect;

export interface CompanyCamSyncPayload {
  linkId: string;
}

/** Which CompanyCam project feeds which Nechtr project, and asking for a sync. */
@Injectable()
export class CompanyCamLinksService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly projects: ProjectsService,
    private readonly connections: CompanyCamConnectionsService,
    private readonly api: CompanyCamApi,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** CompanyCam's own project list, to pick from. Read live, nothing is stored. */
  async searchProjects(query: CompanyCamProjectQueryDto): Promise<CompanyCamProjectPageDto> {
    try {
      return await this.connections.call((token) =>
        this.api.searchProjects(token, {
          text: query.q,
          cursor: query.cursor,
          limit: query.limit,
        }),
      );
    } catch (error) {
      throw toAppError(error);
    }
  }

  async get(projectId: string): Promise<CompanyCamLinkDto> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      return this.toDto(tx, await this.requireLink(tx, projectId));
    });
  }

  /** Links a project (or changes its link) and starts bringing the photos in. */
  async link(projectId: string, input: LinkCompanyCamProjectDto): Promise<CompanyCamLinkDto> {
    await this.db.tenant((tx) => this.projects.requireInTx(tx, projectId));
    const source = await this.sourceProject(input.companyCamProjectId);

    return this.db.tenant(async (tx) => {
      const { companyId } = this.context.requireTenant();
      const actor = this.context.requireActor();

      // Locking the project keeps two people from linking it at the same moment.
      await this.projects.requireInTx(tx, projectId, true);

      const before = await this.findLink(tx, projectId);
      const values = {
        externalProjectId: source.id,
        externalName: source.name,
        externalAddress: source.address,
        externalUrl: source.url,
        autoSync: input.autoSync ?? true,
        updatedBy: actor.userId,
      };
      const [after] = before
        ? await tx
            .update(companycamProjectLinks)
            .set({
              ...values,
              ...(before.externalProjectId !== source.id && {
                lastSyncedAt: null,
                lastError: null,
              }),
              updatedAt: new Date(),
              version: sql`${companycamProjectLinks.version} + 1`,
            })
            .where(eq(companycamProjectLinks.id, before.id))
            .returning()
        : await tx
            .insert(companycamProjectLinks)
            .values({ ...values, id: newId(), companyId, projectId, createdBy: actor.userId })
            .returning();

      await this.audit.record(tx, {
        action: before ? 'companycam.link_changed' : 'companycam.project_linked',
        targetType: 'project',
        targetId: projectId,
        projectId,
        before: before && audited(before),
        after: audited(after!),
      });

      return this.toDto(tx, await this.queueSyncInTx(tx, after!.id));
    });
  }

  /** Stops the sync. Photos already in the project stay there. */
  async unlink(projectId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);
      const link = await this.requireLink(tx, projectId);

      await tx.delete(companycamProjectLinks).where(eq(companycamProjectLinks.id, link.id));
      await this.audit.record(tx, {
        action: 'companycam.project_unlinked',
        targetType: 'project',
        targetId: projectId,
        projectId,
        before: audited(link),
        after: null,
      });
    });
  }

  /** Looks for new photos now. */
  async sync(projectId: string): Promise<CompanyCamLinkDto> {
    // Says at once that the account has to be connected, instead of in a failed job later.
    await this.connections.requireActive();

    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);
      const link = await this.requireLink(tx, projectId);

      await this.audit.record(tx, {
        action: 'companycam.sync_requested',
        targetType: 'project',
        targetId: projectId,
        projectId,
      });

      return this.toDto(tx, await this.queueSyncInTx(tx, link.id));
    });
  }

  /** For the webhook: queues every link fed by one CompanyCam project. Returns how many. */
  async queueForSource(externalProjectId: string): Promise<number> {
    return this.db.tenant(async (tx) => {
      const links = await tx
        .select({ id: companycamProjectLinks.id })
        .from(companycamProjectLinks)
        .where(
          and(
            eq(companycamProjectLinks.companyId, this.context.requireTenant().companyId),
            eq(companycamProjectLinks.externalProjectId, externalProjectId),
            eq(companycamProjectLinks.autoSync, true),
          ),
        )
        .orderBy(companycamProjectLinks.id);

      for (const link of links) {
        await this.queueSyncInTx(tx, link.id);
      }

      return links.length;
    });
  }

  /**
   * Queues a sync unless one is already waiting to start: a crew uploading 40 photos makes 40
   * webhook calls, and one sync brings them all in. One that is running doesn't count, because it
   * may be past the new photo.
   */
  private async queueSyncInTx(tx: Tx, linkId: string): Promise<LinkRow> {
    const [link] = await tx
      .select()
      .from(companycamProjectLinks)
      .where(eq(companycamProjectLinks.id, linkId))
      .for('update');
    const job = link!.syncJobId
      ? (await this.jobs.findMany(tx, [link!.syncJobId])).get(link!.syncJobId)
      : undefined;

    if (job?.status === 'queued') {
      return link!;
    }

    const queued = await this.jobs.enqueue(tx, {
      type: 'companycam.sync',
      payload: { linkId } satisfies CompanyCamSyncPayload,
    });
    const [updated] = await tx
      .update(companycamProjectLinks)
      .set({ syncJobId: queued.id, lastQueuedAt: new Date() })
      .where(eq(companycamProjectLinks.id, linkId))
      .returning();

    return updated!;
  }

  private async sourceProject(id: string): Promise<CompanyCamProject> {
    try {
      return await this.connections.call((token) => this.api.getProject(token, id));
    } catch (error) {
      if (error instanceof CompanyCamError && error.code === 'not_found') {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'companycam_project_not_found',
          'That project is not in the connected CompanyCam account',
        );
      }

      throw toAppError(error);
    }
  }

  private async findLink(tx: Tx, projectId: string): Promise<LinkRow | undefined> {
    const [link] = await tx
      .select()
      .from(companycamProjectLinks)
      .where(eq(companycamProjectLinks.projectId, projectId));

    return link;
  }

  private async requireLink(tx: Tx, projectId: string): Promise<LinkRow> {
    const link = await this.findLink(tx, projectId);

    if (!link) {
      throw AppError.notFound('companycam_link');
    }

    return link;
  }

  private async toDto(tx: Tx, link: LinkRow): Promise<CompanyCamLinkDto> {
    const [photos] = await tx
      .select({ total: count(), imported: count(companycamPhotos.mediaId) })
      .from(companycamPhotos)
      .where(eq(companycamPhotos.projectId, link.projectId));
    const job = link.syncJobId
      ? (await this.jobs.findMany(tx, [link.syncJobId])).get(link.syncJobId)
      : undefined;

    return {
      projectId: link.projectId,
      companyCamProjectId: link.externalProjectId,
      name: link.externalName,
      address: link.externalAddress,
      url: link.externalUrl,
      autoSync: link.autoSync,
      syncing: job?.status === 'queued' || job?.status === 'running',
      lastSyncedAt: link.lastSyncedAt,
      lastError: link.lastError,
      photosImported: photos!.imported,
      photosSkipped: photos!.total - photos!.imported,
      photoLimit: this.env.COMPANYCAM_MAX_PHOTOS_PER_PROJECT,
    };
  }
}

function audited(link: LinkRow): Record<string, unknown> {
  return {
    companyCamProjectId: link.externalProjectId,
    name: link.externalName,
    autoSync: link.autoSync,
  };
}
