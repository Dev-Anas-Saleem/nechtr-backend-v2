import { Injectable } from '@nestjs/common';
import { and, asc, eq, ne, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { checklistTemplates, type ChecklistTemplateItem } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  ChecklistTemplateDto,
  ChecklistTemplateItemDto,
  CreateChecklistTemplateDto,
  UpdateChecklistTemplateDto,
} from './installs.dto.js';

type TemplateRow = typeof checklistTemplates.$inferSelect;

/**
 * Nechtr's starting checklist for a low-voltage landscape lighting install, used until a company
 * writes its own. Placeholder wording until Matthew's install standard replaces it.
 */
export const BUILT_IN_CHECKLIST: { name: string; items: ChecklistTemplateItem[] } = {
  name: 'Standard install',
  items: [
    { section: 'Before you dig', title: 'Call 811 and wait for the utility marks', required: true },
    {
      section: 'Before you dig',
      title: 'Walk the plan with the client: fixtures and transformer',
      required: false,
    },
    { section: 'Before you dig', title: 'Before photos of every area', required: true },
    {
      section: 'Install',
      title: 'Mount the transformer on a GFCI outlet with an in-use cover',
      required: true,
    },
    { section: 'Install', title: 'Bury cable at least 6 inches deep', required: false },
    {
      section: 'Install',
      title: 'Waterproof every connection (direct-burial connectors)',
      required: true,
    },
    {
      section: 'Install',
      title: 'Set fixtures to the plan; note any change as as-built',
      required: false,
    },
    {
      section: 'Test',
      title: 'Measure the voltage at the last fixture of each run',
      required: true,
    },
    { section: 'Test', title: 'Set the timer or photocell', required: true },
    {
      section: 'Before you leave',
      title: 'Clean up: wire ends, packaging, mulch and sod put back',
      required: true,
    },
    { section: 'Before you leave', title: 'After photos of every area', required: true },
  ],
};

/** A company's install checklists. Jobs copy one when they are made. */
@Injectable()
export class ChecklistTemplatesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  /** The company's templates, default first; the built-in one when it has none. */
  async list(): Promise<ChecklistTemplateDto[]> {
    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(checklistTemplates)
        .orderBy(sql`${checklistTemplates.isDefault} DESC`, asc(checklistTemplates.name)),
    );

    return rows.length > 0 ? rows.map(toDto) : [builtInDto()];
  }

  async create(input: CreateChecklistTemplateDto): Promise<ChecklistTemplateDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const id = newId();

      if (input.isDefault) {
        await this.clearDefault(tx, id);
      }

      const [created] = await tx
        .insert(checklistTemplates)
        .values({
          id,
          companyId,
          name: input.name,
          items: input.items.map(toItem),
          isDefault: input.isDefault ?? false,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'checklist_template.created',
        targetType: 'checklist_template',
        targetId: id,
        after: audited(created!),
      });

      return toDto(created!);
    });
  }

  async update(id: string, input: UpdateChecklistTemplateDto): Promise<ChecklistTemplateDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.require(tx, id);

      if (before.version !== input.version) {
        throw AppError.versionConflict('checklist template', toDto(before));
      }

      if (input.isDefault) {
        await this.clearDefault(tx, id);
      }

      const [after] = await tx
        .update(checklistTemplates)
        .set({
          name: input.name ?? before.name,
          items: input.items ? input.items.map(toItem) : before.items,
          isDefault: input.isDefault ?? before.isDefault,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${checklistTemplates.version} + 1`,
        })
        .where(eq(checklistTemplates.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'checklist_template.updated',
        targetType: 'checklist_template',
        targetId: id,
        before: audited(before),
        after: audited(after!),
      });

      return toDto(after!);
    });
  }

  /** Jobs already made keep their copy. */
  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.require(tx, id);

      await tx.delete(checklistTemplates).where(eq(checklistTemplates.id, id));
      await this.audit.record(tx, {
        action: 'checklist_template.deleted',
        targetType: 'checklist_template',
        targetId: id,
        before: audited(before),
      });
    });
  }

  /** For install jobs: the template to copy (the one asked for, the default, or the built-in). */
  async resolveInTx(
    tx: Tx,
    id?: string,
  ): Promise<{ id: string | null; items: ChecklistTemplateItem[] }> {
    if (id) {
      const row = await this.require(tx, id);

      return { id: row.id, items: row.items };
    }

    const [row] = await tx
      .select()
      .from(checklistTemplates)
      .where(eq(checklistTemplates.isDefault, true));

    return row ? { id: row.id, items: row.items } : { id: null, items: BUILT_IN_CHECKLIST.items };
  }

  private async require(tx: Tx, id: string): Promise<TemplateRow> {
    const [row] = await tx
      .select()
      .from(checklistTemplates)
      .where(eq(checklistTemplates.id, id))
      .for('update');

    if (!row) {
      throw AppError.notFound('checklist_template');
    }

    return row;
  }

  private async clearDefault(tx: Tx, keepId: string): Promise<void> {
    await tx
      .update(checklistTemplates)
      .set({ isDefault: false, version: sql`${checklistTemplates.version} + 1` })
      .where(and(eq(checklistTemplates.isDefault, true), ne(checklistTemplates.id, keepId)));
  }
}

function toItem(item: ChecklistTemplateItemDto): ChecklistTemplateItem {
  return { title: item.title, section: item.section ?? null, required: item.required ?? false };
}

function toDto(row: TemplateRow): ChecklistTemplateDto {
  return {
    id: row.id,
    name: row.name,
    items: row.items,
    isDefault: row.isDefault,
    version: row.version,
  };
}

function builtInDto(): ChecklistTemplateDto {
  return { id: null, ...BUILT_IN_CHECKLIST, isDefault: true, version: 0 };
}

function audited(row: TemplateRow): Record<string, unknown> {
  return { name: row.name, items: row.items.length, isDefault: row.isDefault };
}
