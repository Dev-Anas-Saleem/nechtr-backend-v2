import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';

import { RequestContext, type RequestStore } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import {
  accountDeletions,
  companies,
  companyClosures,
  companyMemberships,
  companySubscriptions,
  users,
  videoPresenters,
  type ClosureCleanup,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { SubscriptionsService } from '../billing/subscriptions.service.js';
import { CompanyCamConnectionsService } from '../companycam/companycam-connections.service.js';
import { SignInAccounts } from '../identity/sign-in-accounts.js';
import { ObjectStorage } from '../media/object-storage.js';
import { EmailSender } from '../notifications/channels/email-sender.js';
import { StripeGateway } from '../stripe/stripe.gateway.js';
import {
  avatarsToDeleteEmail,
  companyClosedEmail,
  deletionDoneEmail,
  type ComposedEmail,
} from './deletion-emails.js';

const BATCH = 20;
/** A claimed row is left alone this long, so a crashed worker's work is picked up again. */
const CLAIM_MS = 10 * 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
/** After this many failures the confirmation email is given up on (a dead mailbox). */
const MAX_EMAIL_ATTEMPTS = 10;

type DeletionRow = typeof accountDeletions.$inferSelect;
type ClosureRow = typeof companyClosures.$inferSelect;

/**
 * Worker side of account deletion: everything that happens outside Nechtr's database, or later.
 * A scan rather than jobs, because jobs belong to a company and give up after a deadline, while
 * a deletion must be carried out however long Firebase, Stripe or S3 is down. Each step can be
 * repeated safely.
 */
@Injectable()
export class AccountDeletionWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AccountDeletionWorker.name);

  private timer?: NodeJS.Timeout;

  private running?: Promise<unknown>;

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly signIns: SignInAccounts,
    private readonly subscriptions: SubscriptionsService,
    private readonly companyCam: CompanyCamConnectionsService,
    private readonly cls: ClsService<RequestStore>,
    private readonly context: RequestContext,
    private readonly stripe: StripeGateway,
    private readonly storage: ObjectStorage,
    private readonly email: EmailSender,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.ACCOUNT_DELETION_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    try {
      this.running = this.scan();
      await this.running;
    } catch (error) {
      this.logger.error({ err: error }, 'Account deletion scan failed');
    } finally {
      this.running = undefined;
    }
  }

  /** Works through what is due. One that fails is retried later and doesn't stop the rest. */
  async scan(): Promise<void> {
    for (const row of await this.claimDeletions()) {
      await this.finishDeletion(row).catch(async (error: unknown) => {
        this.logger.warn({ err: error, deletionId: row.id }, 'Account deletion step failed');
        await this.db.system((tx) =>
          tx
            .update(accountDeletions)
            .set(retryLater(row, error))
            .where(eq(accountDeletions.id, row.id)),
        );
      });
    }

    for (const row of await this.claimClosures()) {
      await this.advanceClosure(row).catch(async (error: unknown) => {
        this.logger.warn({ err: error, companyId: row.companyId }, 'Company closure step failed');
        await this.db.system((tx) =>
          tx
            .update(companyClosures)
            .set(retryLater(row, error))
            .where(eq(companyClosures.companyId, row.companyId)),
        );
      });
    }
  }

  // ---- The person ----

  private async claimDeletions(): Promise<DeletionRow[]> {
    return this.db.system(async (tx) => {
      const due = await tx
        .select({ id: accountDeletions.id })
        .from(accountDeletions)
        .where(
          and(
            isNull(accountDeletions.completedAt),
            lte(accountDeletions.nextAttemptAt, sql`now()`),
          ),
        )
        .orderBy(asc(accountDeletions.nextAttemptAt))
        .limit(BATCH)
        .for('update', { skipLocked: true });

      return due.length === 0
        ? []
        : tx
            .update(accountDeletions)
            .set(claimed(accountDeletions.attempts))
            .where(
              inArray(
                accountDeletions.id,
                due.map((row) => row.id),
              ),
            )
            .returning();
    });
  }

  private async finishDeletion(row: DeletionRow): Promise<void> {
    if (!row.signInDeletedAt && row.firebaseUid) {
      await this.signIns.delete(row.firebaseUid);
      await this.db.system((tx) =>
        tx
          .update(accountDeletions)
          .set({ signInDeletedAt: new Date(), firebaseUid: null })
          .where(eq(accountDeletions.id, row.id)),
      );
    }

    await this.reportAvatars(row.avatarIds);

    if (row.email && row.attempts <= MAX_EMAIL_ATTEMPTS) {
      await this.send(row.email, deletionDoneEmail(row.closedCompanies, this.env.SUPPORT_EMAIL));
    }

    await this.db.system((tx) =>
      tx
        .update(accountDeletions)
        .set({
          email: null,
          closedCompanies: [],
          avatarIds: [],
          completedAt: new Date(),
          lastError: null,
        })
        .where(eq(accountDeletions.id, row.id)),
    );
    this.logger.log({ deletionId: row.id }, 'Account deletion finished');
  }

  // ---- Their companies ----

  private async claimClosures(): Promise<ClosureRow[]> {
    return this.db.system(async (tx) => {
      const due = await tx
        .select({ companyId: companyClosures.companyId })
        .from(companyClosures)
        .where(
          and(isNull(companyClosures.completedAt), lte(companyClosures.nextAttemptAt, sql`now()`)),
        )
        .orderBy(asc(companyClosures.nextAttemptAt))
        .limit(BATCH)
        .for('update', { skipLocked: true });

      return due.length === 0
        ? []
        : tx
            .update(companyClosures)
            .set(claimed(companyClosures.attempts))
            .where(
              inArray(
                companyClosures.companyId,
                due.map((row) => row.companyId),
              ),
            )
            .returning();
    });
  }

  private async advanceClosure(row: ClosureRow): Promise<void> {
    if (!row.processedAt) {
      await this.subscriptions.cancelForClosedCompany(row.companyId);
      await this.disconnectCompanyCam(row.companyId);
      await this.tellMembers(row);
      await this.db.system((tx) =>
        tx
          .update(companyClosures)
          .set({
            processedAt: new Date(),
            attempts: 0,
            lastError: null,
            nextAttemptAt: row.eraseAfter,
          })
          .where(eq(companyClosures.companyId, row.companyId)),
      );
    }

    if (row.eraseAfter.getTime() > Date.now()) {
      return;
    }

    const cleanup = row.erasedAt ? row.cleanup : await this.erase(row.companyId);

    // The rows are gone, so a restore is no longer possible and the files can go.
    const files = await this.storage.deletePrefix(`companies/${row.companyId}/`);

    if (cleanup?.stripeCustomerId) {
      await this.stripe.deleteCustomer(cleanup.stripeCustomerId);
    }

    await this.reportAvatars(cleanup?.avatarIds ?? []);
    await this.db.system((tx) =>
      tx
        .update(companyClosures)
        .set({ cleanup: null, completedAt: new Date(), lastError: null })
        .where(eq(companyClosures.companyId, row.companyId)),
    );
    this.logger.log({ companyId: row.companyId, files }, 'Closed company erased');
  }

  /** Lets go of the company's CompanyCam account: its tokens and webhook. Repeating is harmless. */
  private async disconnectCompanyCam(companyId: string): Promise<void> {
    await this.cls.run(async () => {
      this.context.setTenant({ companyId, role: null });
      await this.companyCam.disconnect();
    });
  }

  /** Erases the company's rows, keeping only what is needed to finish the job elsewhere. */
  private async erase(companyId: string): Promise<ClosureCleanup> {
    return this.db.system(async (tx) => {
      const [subscription] = await tx
        .select({ customerId: companySubscriptions.stripeCustomerId })
        .from(companySubscriptions)
        .where(eq(companySubscriptions.companyId, companyId));
      const avatars = await tx
        .select({ avatarId: videoPresenters.avatarId })
        .from(videoPresenters)
        .where(eq(videoPresenters.companyId, companyId));
      const cleanup: ClosureCleanup = {
        stripeCustomerId: subscription?.customerId ?? null,
        avatarIds: avatars.map((row) => row.avatarId).filter((id) => id !== 'deleted'),
      };
      const { rows } = await tx.execute<{ erased: string }>(
        sql`SELECT erase_closed_company(${companyId}) AS erased`,
      );

      await tx
        .update(companyClosures)
        .set({ cleanup })
        .where(eq(companyClosures.companyId, companyId));
      await this.audit.record(tx, {
        companyId: null,
        action: 'company.erased',
        targetType: 'company',
        targetId: companyId,
        metadata: { rows: Number(rows[0]!.erased) },
      });

      return cleanup;
    });
  }

  private async tellMembers(row: ClosureRow): Promise<void> {
    const members = await this.db.system((tx) =>
      tx
        .select({ email: users.email, companyName: companies.name })
        .from(companyMemberships)
        .innerJoin(users, eq(users.id, companyMemberships.userId))
        .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
        .where(
          and(
            eq(companyMemberships.companyId, row.companyId),
            eq(companyMemberships.status, 'active'),
            isNotNull(users.email),
          ),
        ),
    );

    for (const member of members) {
      // One bad address must not keep the others from hearing, or the closure from finishing.
      await this.send(
        member.email!,
        companyClosedEmail(member.companyName, row.eraseAfter, this.env.SUPPORT_EMAIL),
      ).catch((error: unknown) =>
        this.logger.warn({ err: error, companyId: row.companyId }, 'Could not tell a member'),
      );
    }
  }

  // ---- Email ----

  /** HeyGen avatars are made by hand in HeyGen, so staff delete them by hand too. */
  private async reportAvatars(avatarIds: readonly string[]): Promise<void> {
    if (avatarIds.length > 0) {
      await this.send(this.env.SUPPORT_EMAIL, avatarsToDeleteEmail(avatarIds));
    }
  }

  private async send(to: string, words: ComposedEmail): Promise<void> {
    await this.email.send({
      to,
      fromName: 'Account support',
      replyTo: this.env.SUPPORT_EMAIL,
      ...words,
    });
  }
}

function claimed(attempts: typeof accountDeletions.attempts | typeof companyClosures.attempts) {
  return { attempts: sql`${attempts} + 1`, nextAttemptAt: new Date(Date.now() + CLAIM_MS) };
}

function retryLater(row: { attempts: number }, error: unknown) {
  const wait = Math.min(60_000 * 2 ** Math.min(row.attempts - 1, 10), MAX_BACKOFF_MS);

  return {
    nextAttemptAt: new Date(Date.now() + wait),
    lastError: (error instanceof Error ? error.message : String(error)).slice(0, 500),
  };
}
