import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

import type { DocumentKind } from '../../database/schema/index.js';
import type { JobContext } from '../jobs/job-handler.js';
import type { DocumentRow } from './documents.service.js';

export interface RenderedPdf {
  bytes: Uint8Array;
  pageCount: number;
}

/**
 * Turns one kind of document into a PDF. Runs in the worker inside the document's company
 * (`ctx.tenant`). Lives in the module that owns the data (proposals render their own), so the
 * documents module never reads another module's tables.
 */
export interface DocumentTemplate {
  render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf>;
}

/** Marks a worker provider as the template for a kind: `@DocumentTemplateFor('proposal')`. */
export const DocumentTemplateFor = DiscoveryService.createDecorator<DocumentKind>();

/** Finds every @DocumentTemplateFor(...) provider at start-up (worker only). */
@Injectable()
export class DocumentTemplateRegistry implements OnModuleInit {
  private readonly byKind = new Map<string, DocumentTemplate>();

  constructor(private readonly discovery: DiscoveryService) {}

  onModuleInit(): void {
    for (const wrapper of this.discovery.getProviders({ metadataKey: DocumentTemplateFor.KEY })) {
      const kind = this.discovery.getMetadataByDecorator(DocumentTemplateFor, wrapper);

      if (!kind || !wrapper.instance) {
        continue;
      }

      if (this.byKind.has(kind)) {
        throw new Error(`Two document templates for ${kind}`);
      }

      this.byKind.set(kind, wrapper.instance as DocumentTemplate);
    }
  }

  get(kind: string): DocumentTemplate | undefined {
    return this.byKind.get(kind);
  }
}
