import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { documents, type DocumentStatus } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { toJobDto } from '../jobs/jobs.controller.js';
import { JobsService, type JobRow } from '../jobs/jobs.service.js';
import { ObjectStorage } from '../media/object-storage.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { CreateDocumentDto, DocumentDto, DocumentRequestedDto } from './documents.dto.js';

export type DocumentRow = typeof documents.$inferSelect;

/**
 * Branded PDFs made by the worker (`document.render`). The API creates the row and its job in
 * one transaction; the PDF appears in object storage when the job succeeds.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly storage: ObjectStorage,
  ) {}

  async create(
    projectId: string,
    input: CreateDocumentDto,
    idempotencyKey?: string,
  ): Promise<DocumentRequestedDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    const { document, job } = await this.db.tenant(async (tx) => {
      const project = await this.projects.requireInTx(tx, projectId);
      const documentId = newId();
      const job = await this.jobs.enqueue(tx, {
        type: 'document.render',
        payload: { documentId },
        idempotencyKey,
      });

      if (job.payload.documentId !== documentId) {
        // A retried request: return the document the first one made.
        const [existing] = await tx.select().from(documents).where(eq(documents.jobId, job.id));

        return { document: existing!, job };
      }

      const client = project.propertyId
        ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
        : undefined;
      const [created] = await tx
        .insert(documents)
        .values({
          id: documentId,
          companyId,
          projectId,
          customerId: client?.customerId ?? null,
          kind: input.kind,
          title: `Lighting design: ${project.name}`,
          storageKey: `companies/${companyId}/documents/${documentId}.pdf`,
          jobId: job.id,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'document.requested',
        targetType: 'document',
        targetId: documentId,
        projectId,
        metadata: { kind: input.kind, jobId: job.id },
      });

      return { document: created!, job };
    });

    return { document: await this.toDto(document, job), job: toJobDto(job) };
  }

  async listForProject(projectId: string): Promise<DocumentDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const rows = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.projectId, projectId), isNull(documents.deletedAt)))
        .orderBy(desc(documents.createdAt), desc(documents.id))
        .limit(100);

      return this.toDtos(tx, rows);
    });
  }

  async get(id: string): Promise<DocumentDto> {
    return this.db.tenant(async (tx) => {
      const [dto] = await this.toDtos(tx, [await this.requireInTx(tx, id)]);

      return dto!;
    });
  }

  /** For other modules (client links, messages): a live document of the current company. */
  async requireInTx(tx: Tx, id: string): Promise<DocumentRow> {
    const [row] = await tx
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), isNull(documents.deletedAt)));

    if (!row) {
      throw AppError.notFound('document');
    }

    return row;
  }

  /** For other modules: the document's status, with a failed job counted as failed. */
  async statusInTx(tx: Tx, row: DocumentRow): Promise<DocumentStatus> {
    const jobs = await this.jobs.findMany(tx, row.jobId ? [row.jobId] : []);

    return statusOf(row, row.jobId ? jobs.get(row.jobId) : undefined);
  }

  /** A short-lived link to the PDF. Only for ready documents. */
  async downloadUrl(row: DocumentRow): Promise<string> {
    return (await this.storage.presignDownload(row.storageKey)).url;
  }

  private async toDtos(tx: Tx, rows: DocumentRow[]): Promise<DocumentDto[]> {
    const jobs = await this.jobs.findMany(
      tx,
      rows.flatMap((row) => (row.jobId ? [row.jobId] : [])),
    );

    return Promise.all(
      rows.map((row) => this.toDto(row, row.jobId ? jobs.get(row.jobId) : undefined)),
    );
  }

  private async toDto(row: DocumentRow, job: JobRow | undefined): Promise<DocumentDto> {
    const status = statusOf(row, job);

    return {
      id: row.id,
      projectId: row.projectId,
      customerId: row.customerId,
      kind: row.kind,
      title: row.title,
      status,
      error:
        status === 'failed' && job?.error
          ? { code: job.error.code, message: job.error.message }
          : null,
      byteSize: row.byteSize,
      pageCount: row.pageCount,
      sha256: row.sha256,
      downloadUrl: status === 'ready' ? await this.downloadUrl(row) : null,
      jobId: row.jobId,
      renderedAt: row.renderedAt,
      createdAt: row.createdAt,
    };
  }
}

function statusOf(row: DocumentRow, job: JobRow | undefined): DocumentStatus {
  if (row.status !== 'pending') {
    return row.status;
  }

  return job?.status === 'failed' || job?.status === 'cancelled' ? 'failed' : 'pending';
}
