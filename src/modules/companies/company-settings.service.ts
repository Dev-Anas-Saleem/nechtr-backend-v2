import { HttpStatus, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companySettings } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { ObjectStorage } from '../media/object-storage.js';
import {
  LOGO_CONTENT_TYPES,
  type CompanySettingsDto,
  type CompleteLogoUploadDto,
  type CreateLogoUploadDto,
  type LogoContentType,
  type LogoUploadDto,
  type UpdateCompanySettingsDto,
} from './company-settings.dto.js';
import type { PricingSettings } from './pricing.js';

export type CompanySettingsRow = typeof companySettings.$inferSelect;

export type EffectiveSettings = Omit<
  CompanySettingsRow,
  'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'
>;

/** What a company gets before it saves anything. */
const DEFAULTS: Omit<EffectiveSettings, 'companyId'> = {
  currency: 'USD',
  timezone: 'America/Chicago',
  laborRateCents: 0,
  markupPercent: 0,
  taxRatePercent: 0,
  taxLabor: false,
  depositPercent: 0,
  proposalValidDays: 30,
  minFixtureVoltage: 10,
  maxFixtureVoltage: 15,
  transformerMaxLoadPercent: 80,
  ordersRequireDeposit: true,
  proposalTerms: null,
  warrantyTerms: null,
  careGuide: null,
  laborWarrantyMonths: 12,
  careReminderDays: 21,
  businessHours: [],
  contactEmail: null,
  contactPhone: null,
  website: null,
  address: null,
  logoStorageKey: null,
  version: 0,
};

const EDITABLE = [
  'currency',
  'timezone',
  'laborRateCents',
  'markupPercent',
  'taxRatePercent',
  'taxLabor',
  'depositPercent',
  'proposalValidDays',
  'minFixtureVoltage',
  'maxFixtureVoltage',
  'transformerMaxLoadPercent',
  'ordersRequireDeposit',
  'proposalTerms',
  'warrantyTerms',
  'careGuide',
  'laborWarrantyMonths',
  'careReminderDays',
  'businessHours',
  'contactEmail',
  'contactPhone',
  'website',
  'address',
] as const;

/** Fields that cannot be cleared: a null leaves them unchanged. */
const REQUIRED = new Set<string>([
  'currency',
  'timezone',
  'laborRateCents',
  'markupPercent',
  'taxRatePercent',
  'taxLabor',
  'depositPercent',
  'proposalValidDays',
  'minFixtureVoltage',
  'maxFixtureVoltage',
  'transformerMaxLoadPercent',
  'ordersRequireDeposit',
  'laborWarrantyMonths',
  'careReminderDays',
  'businessHours',
]);

/**
 * Company pricing and presentation settings (feature 1). Other modules read them with
 * `getInTx`, which always answers, with defaults before the first save.
 */
@Injectable()
export class CompanySettingsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly storage: ObjectStorage,
  ) {}

  async get(): Promise<CompanySettingsDto> {
    return this.toDto(await this.db.tenant((tx) => this.getInTx(tx)));
  }

  async update(input: UpdateCompanySettingsDto): Promise<CompanySettingsDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.getInTx(tx, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('company settings', await this.toDto(before));
      }

      const changes = pickEditable(input);

      assertVoltageRange(
        changes.minFixtureVoltage ?? before.minFixtureVoltage,
        changes.maxFixtureVoltage ?? before.maxFixtureVoltage,
      );

      const after = await this.save(tx, companyId, actor.userId, before, changes);

      await this.audit.record(tx, {
        action: 'company.settings_updated',
        targetType: 'company',
        targetId: companyId,
        before: pickAudited(before),
        after: pickAudited(after),
      });

      return after;
    });

    return this.toDto(row);
  }

  /** Step 1 of a logo change: a presigned PUT to a new key. */
  async createLogoUpload(input: CreateLogoUploadDto): Promise<LogoUploadDto> {
    const { companyId } = this.context.requireTenant();
    const uploadId = newId();

    return {
      uploadId,
      upload: await this.storage.presignUpload(
        logoKey(companyId, uploadId, input.contentType),
        input.contentType,
      ),
    };
  }

  /** Step 2: checks what arrived, then makes it the logo (audited). */
  async completeLogoUpload(input: CompleteLogoUploadDto): Promise<CompanySettingsDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const key = logoKey(companyId, input.uploadId, input.contentType);
    const stored = await this.storage.head(key);

    if (!stored) {
      throw AppError.conflict('upload_missing', 'Nothing was uploaded for this logo yet');
    }

    if (stored.byteSize > 5 * 1024 * 1024 || stored.contentType !== input.contentType) {
      await this.storage.delete(key);
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'upload_rejected',
        'The logo must be a PNG or JPEG of at most 5 MB, sent with the content type you named',
      );
    }

    const row = await this.db.tenant(async (tx) => {
      const before = await this.getInTx(tx, true);
      const after = await this.save(tx, companyId, actor.userId, before, { logoStorageKey: key });

      await this.audit.record(tx, {
        action: 'company.logo_changed',
        targetType: 'company',
        targetId: companyId,
        metadata: { storageKey: key, previous: before.logoStorageKey },
      });

      return after;
    });

    return this.toDto(row);
  }

  /** For other modules: the current company's settings, with defaults before the first save. */
  async getInTx(tx: Tx, forUpdate = false): Promise<EffectiveSettings> {
    const { companyId } = this.context.requireTenant();
    const query = tx.select().from(companySettings).where(eq(companySettings.companyId, companyId));
    const [row] = forUpdate ? await query.for('update') : await query;

    return row ?? { ...DEFAULTS, companyId };
  }

  /** The subset `priceJob` needs. */
  static pricing(settings: EffectiveSettings): PricingSettings {
    return {
      laborRateCents: settings.laborRateCents,
      markupPercent: settings.markupPercent,
      taxRatePercent: settings.taxRatePercent,
      taxLabor: settings.taxLabor,
      depositPercent: settings.depositPercent,
    };
  }

  private async save(
    tx: Tx,
    companyId: string,
    userId: string,
    before: EffectiveSettings,
    changes: Partial<CompanySettingsRow>,
  ): Promise<CompanySettingsRow> {
    if (before.version === 0) {
      // First save. Two first saves at once: the loser gets a version conflict, like any update.
      const [created] = await tx
        .insert(companySettings)
        .values({ ...changes, companyId, createdBy: userId, updatedBy: userId })
        .onConflictDoNothing()
        .returning();

      if (!created) {
        throw AppError.versionConflict('company settings', null);
      }

      return created;
    }

    const [updated] = await tx
      .update(companySettings)
      .set({
        ...changes,
        updatedAt: new Date(),
        updatedBy: userId,
        version: sql`${companySettings.version} + 1`,
      })
      .where(eq(companySettings.companyId, companyId))
      .returning();

    return updated!;
  }

  private async toDto(row: EffectiveSettings): Promise<CompanySettingsDto> {
    return {
      currency: row.currency,
      timezone: row.timezone,
      laborRateCents: row.laborRateCents,
      markupPercent: row.markupPercent,
      taxRatePercent: row.taxRatePercent,
      taxLabor: row.taxLabor,
      depositPercent: row.depositPercent,
      proposalValidDays: row.proposalValidDays,
      minFixtureVoltage: row.minFixtureVoltage,
      maxFixtureVoltage: row.maxFixtureVoltage,
      transformerMaxLoadPercent: row.transformerMaxLoadPercent,
      ordersRequireDeposit: row.ordersRequireDeposit,
      proposalTerms: row.proposalTerms,
      warrantyTerms: row.warrantyTerms,
      careGuide: row.careGuide,
      laborWarrantyMonths: row.laborWarrantyMonths,
      careReminderDays: row.careReminderDays,
      businessHours: row.businessHours,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      website: row.website,
      address: row.address,
      logoUrl: row.logoStorageKey
        ? (await this.storage.presignDownload(row.logoStorageKey)).url
        : null,
      version: row.version,
    };
  }
}

function assertVoltageRange(min: number, max: number): void {
  if (min >= max) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation_failed',
      'minFixtureVoltage must be lower than maxFixtureVoltage',
      {
        errors: [
          { field: 'minFixtureVoltage', messages: ['must be lower than maxFixtureVoltage'] },
        ],
      },
    );
  }
}

type EditableValues = Partial<Pick<CompanySettingsRow, (typeof EDITABLE)[number]>>;

function pickEditable(input: UpdateCompanySettingsDto): EditableValues {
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

function pickAudited(row: EffectiveSettings): Record<string, unknown> {
  return Object.fromEntries(EDITABLE.map((key) => [key, row[key]]));
}

function logoKey(companyId: string, uploadId: string, contentType: LogoContentType): string {
  return `companies/${companyId}/branding/logo-${uploadId}.${LOGO_CONTENT_TYPES[contentType]}`;
}
