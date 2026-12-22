import { randomBytes } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companies, leadSources, type LeadFormSettings } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { ObjectStorage } from '../media/object-storage.js';
import { embedCode } from './lead-form-embed.js';
import { DEFAULT_FORM_SETTINGS, type LeadFormPageInput } from './lead-form-page.js';
import type {
  CreateLeadSourceDto,
  LeadSourceDto,
  UpdateLeadFormSettingsDto,
  UpdateLeadSourceDto,
} from './leads.dto.js';

export type LeadSourceRow = typeof leadSources.$inferSelect;

const AUDITED = [
  'name',
  'kind',
  'thankYouUrl',
  'defaultOwnerId',
  'active',
  'formSettings',
] as const;

/**
 * Where leads come from. A source can carry a public form key, which is how a contractor's website
 * form (or the Nechtr website) posts leads in without signing in.
 */
@Injectable()
export class LeadSourcesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async create(input: CreateLeadSourceDto): Promise<LeadSourceDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    assertThankYouUrl(input.thankYouUrl);

    const row = await this.db.tenant(async (tx) => {
      if (input.defaultOwnerId) {
        await this.companies.requireActiveMembersInTx(tx, [input.defaultOwnerId]);
      }

      const [created] = await tx
        .insert(leadSources)
        .values({
          id: newId(),
          companyId,
          name: input.name,
          kind: input.kind,
          formKey: input.publicForm ? newFormKey() : null,
          thankYouUrl: input.thankYouUrl ?? null,
          defaultOwnerId: input.defaultOwnerId ?? null,
          formSettings: mergeForm({}, input.form),
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'lead_source.created',
        targetType: 'lead_source',
        targetId: created!.id,
        after: { ...pickAudited(created!), publicForm: Boolean(created!.formKey) },
      });

      return created!;
    });

    return this.toDto(row);
  }

  async list(): Promise<LeadSourceDto[]> {
    const rows = await this.db.tenant((tx) =>
      tx.select().from(leadSources).orderBy(asc(leadSources.createdAt), asc(leadSources.id)),
    );

    return rows.map((row) => this.toDto(row));
  }

  async update(id: string, input: UpdateLeadSourceDto): Promise<LeadSourceDto> {
    const actor = this.context.requireActor();

    assertThankYouUrl(input.thankYouUrl);

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('lead source', this.toDto(before));
      }

      if (input.defaultOwnerId) {
        await this.companies.requireActiveMembersInTx(tx, [input.defaultOwnerId]);
      }

      const [after] = await tx
        .update(leadSources)
        .set({
          ...(input.name !== undefined && input.name !== null && { name: input.name }),
          ...(input.thankYouUrl !== undefined && { thankYouUrl: input.thankYouUrl }),
          ...(input.defaultOwnerId !== undefined && { defaultOwnerId: input.defaultOwnerId }),
          ...(input.form && { formSettings: mergeForm(before.formSettings, input.form) }),
          ...(input.active !== undefined && { active: input.active }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${leadSources.version} + 1`,
        })
        .where(eq(leadSources.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'lead_source.updated',
        targetType: 'lead_source',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return after!;
    });

    return this.toDto(row);
  }

  /** A new form address. The old one stops working at once (for a form flooded with spam). */
  async rotateFormKey(id: string): Promise<LeadSourceDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      await this.requireRow(tx, id, true);

      const [after] = await tx
        .update(leadSources)
        .set({
          formKey: newFormKey(),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${leadSources.version} + 1`,
        })
        .where(eq(leadSources.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'lead_source.form_key_rotated',
        targetType: 'lead_source',
        targetId: id,
      });

      return after!;
    });

    return this.toDto(row);
  }

  /** For leads: a source of the current company, inside the caller's transaction. */
  async requireInTx(tx: Tx, id: string): Promise<LeadSourceRow> {
    return this.requireRow(tx, id);
  }

  /**
   * For the public form route: the active source a form key belongs to. Looked up across
   * companies on purpose (the key is the only thing the form knows); the caller then acts inside
   * the source's company.
   */
  async findByFormKey(formKey: string): Promise<LeadSourceRow> {
    if (!/^[\w-]{16,64}$/.test(formKey)) {
      throw AppError.notFound('lead_form');
    }

    const [row] = await this.db.system((tx) =>
      tx
        .select({ source: leadSources })
        .from(leadSources)
        .innerJoin(companies, eq(companies.id, leadSources.companyId))
        .where(
          and(
            eq(leadSources.formKey, formKey),
            eq(leadSources.active, true),
            isNull(companies.deletedAt),
          ),
        ),
    );

    if (!row) {
      throw AppError.notFound('lead_form');
    }

    return row.source;
  }

  /** For the public form page: how the form looks, with the company's name and logo. */
  async formPage(formKey: string): Promise<Omit<LeadFormPageInput, 'pageUrl' | 'nonce'>> {
    const source = await this.findByFormKey(formKey);

    this.context.setTenant({ companyId: source.companyId, role: null });

    const company = await this.companies.getCurrent();
    const settings = await this.db.tenant((tx) => this.settings.getInTx(tx));

    return {
      companyName: company.name,
      logoUrl: settings.logoStorageKey
        ? (await this.storage.presignDownload(settings.logoStorageKey)).url
        : null,
      settings: { ...DEFAULT_FORM_SETTINGS, ...source.formSettings },
      thankYouUrl: source.thankYouUrl,
    };
  }

  formUrl(formKey: string): string {
    return new URL(`/v1/public/lead-forms/${formKey}`, this.env.PUBLIC_API_BASE_URL).toString();
  }

  private toDto(row: LeadSourceRow): LeadSourceDto {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      formUrl: row.formKey ? this.formUrl(row.formKey) : null,
      embedCode: row.formKey ? embedCode(this.formUrl(row.formKey)) : null,
      form: { ...DEFAULT_FORM_SETTINGS, ...row.formSettings },
      thankYouUrl: row.thankYouUrl,
      defaultOwnerId: row.defaultOwnerId,
      active: row.active,
      version: row.version,
      createdAt: row.createdAt,
    };
  }

  private async requireRow(tx: Tx, id: string, forUpdate = false): Promise<LeadSourceRow> {
    const query = tx.select().from(leadSources).where(eq(leadSources.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('lead_source');
    }

    return row;
  }
}

function newFormKey(): string {
  return randomBytes(18).toString('base64url');
}

/** Stores only what the company chose, so a later change of a default reaches everyone else. */
function mergeForm(before: LeadFormSettings, input?: UpdateLeadFormSettingsDto): LeadFormSettings {
  return Object.fromEntries(
    Object.entries({ ...before, ...withoutUndefined(input ?? {}) }).filter(
      ([, value]) => value !== null,
    ),
  );
}

function withoutUndefined(input: object): object {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

function assertThankYouUrl(url: string | null | undefined): void {
  if (url && !/^https:\/\/[^\s]+$/.test(url)) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'thank_you_url_invalid',
      'The thank-you page must be an https:// address',
    );
  }
}

function pickAudited(row: LeadSourceRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}
