import { Injectable } from '@nestjs/common';

import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { DocumentContentBuilder } from './document-content.builder.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from './document-template.js';
import type { DocumentRow } from './documents.service.js';
import { renderProjectSummary } from './project-summary.template.js';

/** The design summary: every view of the property and its fixtures, no prices. */
@Injectable()
@DocumentTemplateFor('project_summary')
export class ProjectSummaryDocument implements DocumentTemplate {
  constructor(private readonly content: DocumentContentBuilder) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    const projectId = document.projectId;

    if (!projectId) {
      throw new PermanentJobError('no_project', 'A project summary needs a project');
    }

    const content = await ctx.tenant((tx) =>
      this.content.projectSummary(tx, { projectId, title: document.title, at: new Date() }),
    );

    return renderProjectSummary(content);
  }
}
