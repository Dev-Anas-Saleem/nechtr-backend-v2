import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { paymentAccounts } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { StripeRedirectDto } from '../billing/billing.dto.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { StripeGateway } from '../stripe/stripe.gateway.js';
import type { PaymentAccountDto } from './payments.dto.js';

export type PaymentAccountRow = typeof paymentAccounts.$inferSelect;

/** The parts of a Stripe account object Nechtr reads from `account.updated`. */
export interface StripeAccountObject {
  id: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
  country?: string;
  requirements?: { currently_due?: string[] | null } | null;
}

/**
 * The contractor's own Stripe account (Connect), where clients' online payments go. The owner
 * sets it up once through Stripe's hosted onboarding; Stripe tells Nechtr by webhook when it can
 * take payments.
 */
@Injectable()
export class PaymentAccountsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly stripe: StripeGateway,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async get(): Promise<PaymentAccountDto> {
    return this.toDto(await this.db.tenant((tx) => this.findInTx(tx)));
  }

  /**
   * Stripe's onboarding page for the company's account, making the account first if needed.
   * Call again to continue an unfinished form; the link works once and expires in minutes.
   */
  async startOnboarding(): Promise<StripeRedirectDto> {
    const { companyId } = this.context.requireTenant();
    let account = await this.db.tenant((tx) => this.findInTx(tx));

    if (!account) {
      const company = await this.companies.getCurrent();
      const settings = await this.settings.get();
      const stripeAccountId = await this.stripe.createConnectedAccount(
        {
          email: settings.contactEmail ?? this.context.actor?.email ?? null,
          country: this.env.STRIPE_CONNECT_COUNTRY,
          businessName: company.name,
          metadata: { companyId },
        },
        `nechtr-account-${companyId}`,
      );

      account = await this.db.tenant(async (tx) => {
        await tx
          .insert(paymentAccounts)
          .values({
            companyId,
            stripeAccountId,
            country: this.env.STRIPE_CONNECT_COUNTRY,
            createdBy: this.context.actor?.userId ?? null,
            updatedBy: this.context.actor?.userId ?? null,
          })
          .onConflictDoNothing();
        await this.audit.record(tx, {
          action: 'payment_account.created',
          targetType: 'payment_account',
          targetId: companyId,
          metadata: { stripeAccountId },
        });

        return (await this.findInTx(tx))!;
      });
    }

    const base = this.env.WEB_APP_URL.replace(/\/+$/, '');
    const url = await this.stripe.createAccountLink(
      account.stripeAccountId,
      `${base}/settings/payments?onboarding=refresh`,
      `${base}/settings/payments?onboarding=done`,
    );

    return { url };
  }

  async findInTx(
    tx: Tx,
    companyId = this.context.requireTenant().companyId,
  ): Promise<PaymentAccountRow | null> {
    const [row] = await tx
      .select()
      .from(paymentAccounts)
      .where(eq(paymentAccounts.companyId, companyId));

    return row ?? null;
  }

  /** For Stripe webhooks: which company a connected account belongs to (cross-company lookup). */
  async findCompanyByAccount(stripeAccountId: string): Promise<string | null> {
    const [row] = await this.db.system((tx) =>
      tx
        .select({ companyId: paymentAccounts.companyId })
        .from(paymentAccounts)
        .where(eq(paymentAccounts.stripeAccountId, stripeAccountId)),
    );

    return row?.companyId ?? null;
  }

  /** Copies an `account.updated` webhook onto the row, ignoring events older than the last. */
  async applyStripeAccountInTx(
    tx: Tx,
    account: StripeAccountObject,
    eventCreatedAt: Date,
  ): Promise<{ applied: boolean; reason?: string }> {
    const before = await this.findInTx(tx);

    if (!before || before.stripeAccountId !== account.id) {
      return { applied: false, reason: 'not this company’s account' };
    }

    if (before.stripeSyncedAt && before.stripeSyncedAt.getTime() > eventCreatedAt.getTime()) {
      return { applied: false, reason: 'older than the last event applied' };
    }

    const [after] = await tx
      .update(paymentAccounts)
      .set({
        chargesEnabled: account.charges_enabled ?? false,
        payoutsEnabled: account.payouts_enabled ?? false,
        detailsSubmitted: account.details_submitted ?? false,
        country: account.country ?? before.country,
        requirementsDue: account.requirements?.currently_due ?? [],
        stripeSyncedAt: eventCreatedAt,
        updatedAt: new Date(),
        version: sql`${paymentAccounts.version} + 1`,
      })
      .where(eq(paymentAccounts.companyId, before.companyId))
      .returning();

    if (before.chargesEnabled !== after!.chargesEnabled) {
      await this.audit.record(tx, {
        action: after!.chargesEnabled ? 'payment_account.enabled' : 'payment_account.disabled',
        targetType: 'payment_account',
        targetId: before.companyId,
        before: { chargesEnabled: before.chargesEnabled },
        after: { chargesEnabled: after!.chargesEnabled },
      });
    }

    return { applied: true };
  }

  toDto(row: PaymentAccountRow | null): PaymentAccountDto {
    return {
      connected: row !== null,
      stripeAccountId: row?.stripeAccountId ?? null,
      chargesEnabled: row?.chargesEnabled ?? false,
      payoutsEnabled: row?.payoutsEnabled ?? false,
      detailsSubmitted: row?.detailsSubmitted ?? false,
      requirementsDue: row?.requirementsDue ?? [],
      country: row?.country ?? null,
      platformFeeBps: this.env.PAYMENTS_PLATFORM_FEE_BPS,
    };
  }
}
