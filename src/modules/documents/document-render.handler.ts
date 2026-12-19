import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { documents } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import { ObjectStorage } from '../media/object-storage.js';
import { DocumentContentBuilder } from './document-content.builder.js';
import { renderProjectSummary } from './project-summary.template.js';

export interface DocumentRenderPayload {
  documentId: string;
}

/**
 * Renders a document's PDF, stores it under the document's key and marks it ready with its size,
 * page count and SHA-256. A retry after the upload but before the update writes the same key
 * again, which is harmless; a ready document is never rendered twice.
 */
@Injectable()
@JobHandlerFor('document.render')
export class DocumentRenderHandler implements JobHandler<DocumentRenderPayload> {
  constructor(
    private readonly content: DocumentContentBuilder,
    private readonly storage: ObjectStorage,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
  ) {}

  async handle(ctx: JobContext<DocumentRenderPayload>): Promise<Record<string, unknown>> {
    const { documentId } = ctx.job.payload;
    const [document] = await ctx.tenant((tx) =>
      tx.select().from(documents).where(eq(documents.id, documentId)),
    );

    if (!document) {
      throw new PermanentJobError('document_not_found', `Document ${documentId} is gone`);
    }

    if (document.status === 'ready') {
      return { documentId, alreadyReady: true };
    }

    if (!document.projectId) {
      throw new PermanentJobError('no_project', 'A project summary needs a project');
    }

    const projectId = document.projectId;
    const content = await ctx.tenant((tx) =>
      this.content.projectSummary(tx, { projectId, title: document.title, at: new Date() }),
    );
    const { bytes, pageCount } = await renderProjectSummary(content);
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    await this.storage.put(document.storageKey, bytes, 'application/pdf');
    await ctx.tenant(async (tx) => {
      await tx
        .update(documents)
        .set({
          status: 'ready',
          byteSize: bytes.byteLength,
          pageCount,
          sha256,
          renderedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));
      await this.audit.record(tx, {
        action: 'document.rendered',
        targetType: 'document',
        targetId: documentId,
        projectId,
        metadata: { sha256, pageCount, byteSize: bytes.byteLength },
      });
      await this.events.publish(tx, {
        type: 'document.ready',
        projectId,
        data: { documentId, kind: document.kind, sha256 },
      });
    });

    return { documentId, pageCount, byteSize: bytes.byteLength, sha256 };
  }
}
