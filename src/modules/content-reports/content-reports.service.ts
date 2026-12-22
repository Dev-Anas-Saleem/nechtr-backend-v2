import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  companies,
  contentReports,
  designVideos,
  mediaAssets,
  renders,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { MediaService } from '../media/media.service.js';
import { RendersService } from '../rendering/renders.service.js';
import { VideosService } from '../videos/videos.service.js';
import type {
  AdminContentReportDetailDto,
  AdminContentReportPageDto,
  AdminContentReportQueryDto,
  ContentReportDto,
  CreateContentReportDto,
  ReportTarget,
  ResolveContentReportDto,
} from './content-reports.dto.js';

type ReportRow = typeof contentReports.$inferSelect;

/**
 * Reports of AI renders and videos (Google Play's AI-generated content policy, App Store
 * guideline 1.2). Anyone who can see one can report it from the app. Nechtr staff see reports
 * from every company, and either take the content down or keep it; the reporter is told.
 */
@Injectable()
export class ContentReportsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly renders: RendersService,
    private readonly videos: VideosService,
    private readonly media: MediaService,
  ) {}

  // ---- In the app ----

  /** Reporting the same thing again while the first report is open returns that report. */
  async create(
    projectId: string,
    targetType: ReportTarget,
    targetId: string,
    input: CreateContentReportDto,
  ): Promise<ContentReportDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      if (targetType === 'render') {
        await this.renders.requireFinishedInTx(tx, projectId, targetId);
      } else {
        await this.videos.requireFinishedInTx(tx, projectId, targetId);
      }

      const [created] = await tx
        .insert(contentReports)
        .values({
          id: newId(),
          companyId,
          projectId,
          renderId: targetType === 'render' ? targetId : null,
          videoId: targetType === 'video' ? targetId : null,
          reason: input.reason,
          details: input.details?.trim() || null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing()
        .returning();

      if (!created) {
        const [existing] = await tx
          .select()
          .from(contentReports)
          .where(
            and(
              sameTarget(targetType, targetId),
              eq(contentReports.createdBy, actor.userId),
              eq(contentReports.status, 'open'),
            ),
          );

        return toDto(existing!);
      }

      await this.audit.record(tx, {
        action: 'content_report.created',
        targetType: 'content_report',
        targetId: created.id,
        projectId,
        metadata: { reportedType: targetType, reportedId: targetId, reason: input.reason },
      });
      await this.events.publish(tx, {
        type: 'content_report.created',
        projectId,
        data: { reportId: created.id, reason: input.reason, targetType, targetId },
      });

      return toDto(created);
    });
  }

  // ---- Nechtr staff ----

  /** Across companies on purpose. Newest first. */
  async list(query: AdminContentReportQueryDto): Promise<AdminContentReportPageDto> {
    const filters: SQL[] = [eq(contentReports.status, query.status), isNull(companies.deletedAt)];

    if (query.reason) {
      filters.push(eq(contentReports.reason, query.reason));
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(
          lt(contentReports.createdAt, at),
          and(eq(contentReports.createdAt, at), lt(contentReports.id, id)),
        )!,
      );
    }

    const rows = await this.db.system((tx) =>
      tx
        .select({ report: contentReports, companyName: companies.name })
        .from(contentReports)
        .innerJoin(companies, eq(companies.id, contentReports.companyId))
        .where(and(...filters))
        .orderBy(desc(contentReports.createdAt), desc(contentReports.id))
        .limit(query.limit + 1),
    );
    const page = toPage(rows, query.limit, ({ report }) => ({
      at: report.createdAt,
      id: report.id,
    }));

    return {
      items: page.items.map(({ report, companyName }) => toAdminDto(report, companyName)),
      nextCursor: page.nextCursor,
    };
  }

  /** One report with the content itself. Looking at a company's picture is audited. */
  async get(id: string): Promise<AdminContentReportDetailDto> {
    const companyName = await this.enterCompanyOf(id);

    return this.db.tenant(async (tx) => {
      const [report] = await tx.select().from(contentReports).where(eq(contentReports.id, id));

      if (!report) {
        throw AppError.notFound('content_report');
      }

      await this.audit.record(tx, {
        action: 'admin.content_report_viewed',
        targetType: 'content_report',
        targetId: id,
        projectId: report.projectId,
      });

      return this.toDetail(tx, report, companyName);
    });
  }

  /** Every open report of the same render or video is settled together. */
  async resolve(id: string, input: ResolveContentReportDto): Promise<AdminContentReportDetailDto> {
    const companyName = await this.enterCompanyOf(id);
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const [report] = await tx
        .select()
        .from(contentReports)
        .where(eq(contentReports.id, id))
        .for('update');

      if (!report) {
        throw AppError.notFound('content_report');
      }

      if (report.status === 'resolved') {
        throw AppError.conflict('report_already_resolved', 'This report was already reviewed');
      }

      const { targetType, targetId } = targetOf(report);

      if (input.outcome === 'removed') {
        if (targetType === 'render') {
          await this.renders.takeDownInTx(tx, targetId);
          await this.videos.takeDownInTx(tx, { renderId: targetId });
        } else {
          await this.videos.takeDownInTx(tx, { videoId: targetId });
        }
      }

      const now = new Date();
      const settled = await tx
        .update(contentReports)
        .set({
          status: 'resolved',
          outcome: input.outcome,
          staffNote: input.note?.trim() || null,
          resolvedBy: actor.userId,
          resolvedAt: now,
          updatedAt: now,
          updatedBy: actor.userId,
        })
        .where(and(sameTarget(targetType, targetId), eq(contentReports.status, 'open')))
        .returning();

      for (const row of settled) {
        await this.audit.record(tx, {
          action: 'content_report.resolved',
          targetType: 'content_report',
          targetId: row.id,
          projectId: row.projectId,
          before: { status: 'open' },
          after: { status: 'resolved', outcome: input.outcome },
        });
        await this.events.publish(tx, {
          type: 'content_report.resolved',
          projectId: row.projectId,
          data: {
            reportId: row.id,
            outcome: input.outcome,
            targetType,
            targetId,
            reportedBy: row.createdBy,
          },
        });
      }

      return this.toDetail(
        tx,
        settled.find((row) => row.id === id)!,
        companyName,
      );
    });
  }

  /**
   * Finds the report's company (across companies, on purpose) and makes the rest of the request
   * act inside it, so staff changes go through the same row-level security as everyone's.
   */
  private async enterCompanyOf(reportId: string): Promise<string> {
    const [found] = await this.db.system((tx) =>
      tx
        .select({ companyId: companies.id, companyName: companies.name })
        .from(contentReports)
        .innerJoin(companies, eq(companies.id, contentReports.companyId))
        .where(eq(contentReports.id, reportId)),
    );

    if (!found) {
      throw AppError.notFound('content_report');
    }

    this.context.setTenant({ companyId: found.companyId, role: null });

    return found.companyName;
  }

  private async toDetail(
    tx: Tx,
    report: ReportRow,
    companyName: string,
  ): Promise<AdminContentReportDetailDto> {
    const made = report.renderId
      ? (await tx.select().from(renders).where(eq(renders.id, report.renderId)))[0]!
      : (await tx.select().from(designVideos).where(eq(designVideos.id, report.videoId!)))[0]!;
    const [file] = made.outputMediaId
      ? await tx.select().from(mediaAssets).where(eq(mediaAssets.id, made.outputMediaId))
      : [];

    return {
      ...toAdminDto(report, companyName),
      contentUrl: file ? await this.media.downloadUrl(file) : null,
      contentType: file?.contentType ?? null,
      askedFor: 'script' in made ? (made.script ?? made.prompt) : made.prompt,
      model: made.model,
    };
  }
}

function targetOf(row: ReportRow): { targetType: ReportTarget; targetId: string } {
  return row.renderId
    ? { targetType: 'render', targetId: row.renderId }
    : { targetType: 'video', targetId: row.videoId! };
}

function sameTarget(targetType: ReportTarget, targetId: string): SQL {
  return targetType === 'render'
    ? eq(contentReports.renderId, targetId)
    : eq(contentReports.videoId, targetId);
}

function toDto(row: ReportRow) {
  return {
    id: row.id,
    ...targetOf(row),
    projectId: row.projectId,
    reason: row.reason,
    details: row.details,
    status: row.status,
    outcome: row.outcome,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  };
}

function toAdminDto(row: ReportRow, companyName: string) {
  return {
    ...toDto(row),
    companyId: row.companyId,
    companyName,
    reportedBy: row.createdBy,
    staffNote: row.staffNote,
    resolvedBy: row.resolvedBy,
  };
}
