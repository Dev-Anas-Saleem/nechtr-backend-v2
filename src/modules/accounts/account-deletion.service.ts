import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  accountDeletions,
  aiPermissions,
  calendarFeeds,
  companies,
  companyInvites,
  companyMemberships,
  companySubscriptions,
  deviceTokens,
  leadSources,
  marketplaceCarts,
  messages,
  notifications,
  users,
  videoPresenters,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  AccountDeletedDto,
  AccountDeletionPreviewDto,
  ClosedCompanyDto,
  CompanyDecisionDto,
  DeletionCompanyDto,
} from './accounts.dto.js';
import { CompanyClosuresService } from './company-closures.service.js';
import { companyDeletedWords, DELETED_NOW, KEPT } from './deletion-words.js';

/**
 * Deletes a person's account (App Store guideline 5.1.1(v), Google Play's account deletion
 * policy). A person belongs to companies rather than to one, so this works across them on
 * purpose, with the system role: it erases what is theirs everywhere, leaves a company's own
 * records with the company, and never leaves a company without an owner.
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly closures: CompanyClosuresService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** What deleting would do, to show before asking. Changes nothing. */
  async preview(userId: string): Promise<AccountDeletionPreviewDto> {
    return this.db.system(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)));

      if (!user) {
        throw alreadyDeleted();
      }

      return {
        email: user.email,
        companies: await this.companiesOf(tx, userId),
        deleted: [...DELETED_NOW, companyDeletedWords(this.env.COMPANY_ERASE_AFTER_DAYS)],
        kept: [...KEPT],
        companyEraseAfterDays: this.env.COMPANY_ERASE_AFTER_DAYS,
        supportEmail: this.env.SUPPORT_EMAIL,
      };
    });
  }

  /**
   * Deletes the account in one transaction. The request's actor must already be this user, so
   * the audit log says who did it. `verifiedEmail` is an address proven to be theirs, whose open
   * invites go too. The worker finishes with the sign-in and the email.
   */
  async delete(
    userId: string,
    source: 'app' | 'web',
    verifiedEmail: string | null,
    decisions: readonly CompanyDecisionDto[] = [],
  ): Promise<AccountDeletedDto> {
    return this.db.system(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .for('update');

      if (!user) {
        throw alreadyDeleted();
      }

      await this.lockCompaniesOf(tx, userId);

      const mine = await this.companiesOf(tx, userId);
      const byCompany = this.match(mine, decisions);
      const closed: ClosedCompanyDto[] = [];

      for (const company of mine) {
        const decision = byCompany.get(company.companyId);

        if (decision?.action === 'close') {
          closed.push(await this.closures.closeInTx(tx, company, userId));
          continue;
        }

        if (decision) {
          await this.transfer(tx, company, decision.newOwnerUserId!, userId);
        }

        await this.audit.record(tx, {
          companyId: company.companyId,
          action: 'member.left',
          targetType: 'user',
          targetId: userId,
          before: { role: company.role, status: 'active' },
          after: { role: company.role, status: 'removed' },
          metadata: { reason: 'account deleted' },
        });
      }

      const avatarIds = await this.eraseInTx(tx, userId);

      await this.eraseInvitesInTx(tx, userId, verifiedEmail);

      const now = new Date();

      await tx.insert(accountDeletions).values({
        id: newId(),
        userId,
        source,
        firebaseUid: user.firebaseUid,
        email: user.email,
        avatarIds,
        closedCompanies: closed.map((company) => ({
          name: company.companyName,
          eraseAfter: company.eraseAfter.toISOString(),
        })),
        requestedAt: now,
      });
      await this.audit.record(tx, {
        companyId: null,
        action: 'account.deleted',
        targetType: 'user',
        targetId: userId,
        metadata: { source, closedCompanyIds: closed.map((company) => company.companyId) },
      });

      return { deletedAt: now, closedCompanies: closed };
    });
  }

  /**
   * Locks the person's open companies, then all memberships in them, always in the same order, so
   * two owners leaving at once are handled one after the other and the second sees they are last.
   */
  private async lockCompaniesOf(tx: Tx, userId: string): Promise<void> {
    const mine = tx
      .select({ id: companyMemberships.companyId })
      .from(companyMemberships)
      .where(and(eq(companyMemberships.userId, userId), eq(companyMemberships.status, 'active')));
    const locked = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(inArray(companies.id, mine), isNull(companies.deletedAt)))
      .orderBy(asc(companies.id))
      .for('update');

    if (locked.length > 0) {
      await tx
        .select({ id: companyMemberships.id })
        .from(companyMemberships)
        .where(
          inArray(
            companyMemberships.companyId,
            locked.map((company) => company.id),
          ),
        )
        .orderBy(asc(companyMemberships.id))
        .for('update');
    }
  }

  private async companiesOf(tx: Tx, userId: string): Promise<DeletionCompanyDto[]> {
    const mine = await tx
      .select({
        companyId: companies.id,
        companyName: companies.name,
        role: companyMemberships.role,
        subscriptionId: companySubscriptions.stripeSubscriptionId,
        subscriptionStatus: companySubscriptions.status,
      })
      .from(companyMemberships)
      .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
      .leftJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
      .where(
        and(
          eq(companyMemberships.userId, userId),
          eq(companyMemberships.status, 'active'),
          isNull(companies.deletedAt),
        ),
      )
      .orderBy(asc(companies.name), asc(companies.id));
    const others =
      mine.length === 0
        ? []
        : await tx
            .select({
              companyId: companyMemberships.companyId,
              userId: users.id,
              displayName: users.displayName,
              email: users.email,
              role: companyMemberships.role,
            })
            .from(companyMemberships)
            .innerJoin(users, eq(users.id, companyMemberships.userId))
            .where(
              and(
                inArray(
                  companyMemberships.companyId,
                  mine.map((company) => company.companyId),
                ),
                eq(companyMemberships.status, 'active'),
                ne(companyMemberships.userId, userId),
              ),
            )
            .orderBy(asc(companyMemberships.createdAt), asc(companyMemberships.id));

    return mine.map((company) => {
      const team = others.filter((member) => member.companyId === company.companyId);
      const decisionRequired =
        company.role === 'owner' && !team.some((member) => member.role === 'owner');

      return {
        companyId: company.companyId,
        companyName: company.companyName,
        role: company.role,
        decisionRequired,
        possibleOwners: decisionRequired
          ? team.map((member) => ({
              userId: member.userId,
              displayName: member.displayName,
              email: member.email,
              role: member.role,
            }))
          : [],
        hasPaidSubscription:
          company.subscriptionId !== null &&
          ['active', 'past_due', 'trialing'].includes(company.subscriptionStatus ?? ''),
      };
    });
  }

  /** Pairs each company that needs a decision with exactly one that is possible. */
  private match(
    mine: readonly DeletionCompanyDto[],
    decisions: readonly CompanyDecisionDto[],
  ): Map<string, CompanyDecisionDto> {
    const byCompany = new Map(decisions.map((decision) => [decision.companyId, decision]));
    const open = mine.filter((company) => company.decisionRequired);

    for (const decision of decisions) {
      const company = open.find((candidate) => candidate.companyId === decision.companyId);
      const problem = !company
        ? 'Only a company you are the last owner of needs a decision'
        : byCompany.get(decision.companyId) !== decision
          ? 'There are two decisions for the same company'
          : decision.action === 'transfer' &&
              !company.possibleOwners.some((member) => member.userId === decision.newOwnerUserId)
            ? 'The new owner must be another active member of the company'
            : null;

      if (problem) {
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'invalid_company_decision', problem, {
          companyId: decision.companyId,
        });
      }
    }

    const undecided = open.filter((company) => !byCompany.has(company.companyId));

    if (undecided.length > 0) {
      throw AppError.conflict(
        'company_decision_required',
        'You are the only owner of a company. Hand it to another member or close it.',
        { companies: undecided },
      );
    }

    return byCompany;
  }

  private async transfer(
    tx: Tx,
    company: DeletionCompanyDto,
    newOwnerId: string,
    byUserId: string,
  ): Promise<void> {
    const before = company.possibleOwners.find((member) => member.userId === newOwnerId)!;

    await tx
      .update(companyMemberships)
      .set({
        role: 'owner',
        updatedAt: new Date(),
        updatedBy: byUserId,
        version: sql`${companyMemberships.version} + 1`,
      })
      .where(
        and(
          eq(companyMemberships.companyId, company.companyId),
          eq(companyMemberships.userId, newOwnerId),
        ),
      );
    await this.audit.record(tx, {
      companyId: company.companyId,
      action: 'member.role_changed',
      targetType: 'user',
      targetId: newOwnerId,
      before: { role: before.role },
      after: { role: 'owner' },
      metadata: { reason: 'the owner deleted their account' },
    });
  }

  /**
   * Removes or blanks everything that is about the person rather than the company's work. Rows
   * that record who did something keep the user id, which now leads to an empty user.
   * Returns the ids of their AI avatars at HeyGen.
   */
  private async eraseInTx(tx: Tx, userId: string): Promise<string[]> {
    const now = new Date();

    await tx
      .update(companyMemberships)
      .set({
        status: 'removed',
        updatedAt: now,
        updatedBy: userId,
        version: sql`${companyMemberships.version} + 1`,
      })
      .where(and(eq(companyMemberships.userId, userId), ne(companyMemberships.status, 'removed')));
    await tx.delete(deviceTokens).where(eq(deviceTokens.userId, userId));
    await tx.delete(notifications).where(eq(notifications.userId, userId));
    await tx.delete(marketplaceCarts).where(eq(marketplaceCarts.userId, userId));
    // Kept as a record of ids and dates, but nothing more is sent to an AI service in their name.
    await tx
      .update(aiPermissions)
      .set({ withdrawnAt: now })
      .where(and(eq(aiPermissions.userId, userId), isNull(aiPermissions.withdrawnAt)));
    await tx.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId));
    // New website leads go to the company's owners instead of to nobody.
    await tx
      .update(leadSources)
      .set({ defaultOwnerId: null, updatedAt: now, version: sql`${leadSources.version} + 1` })
      .where(eq(leadSources.defaultOwnerId, userId));

    const avatars = await tx
      .select({ id: videoPresenters.id, avatarId: videoPresenters.avatarId })
      .from(videoPresenters)
      .where(eq(videoPresenters.userId, userId));

    await tx
      .update(videoPresenters)
      .set({
        name: 'Deleted user',
        avatarId: 'deleted',
        voiceId: null,
        userId: null,
        archivedAt: sql`coalesce(${videoPresenters.archivedAt}, now())`,
        updatedAt: now,
        updatedBy: userId,
        version: sql`${videoPresenters.version} + 1`,
      })
      .where(eq(videoPresenters.userId, userId));
    await tx
      .update(users)
      .set({
        firebaseUid: `deleted:${userId}`,
        email: null,
        displayName: null,
        platformRole: null,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    return avatars.map((avatar) => avatar.avatarId);
  }

  /**
   * Blanks the address on invites the person accepted, and cancels the ones still open for their
   * address, with the emails that carried them. Other people's invites keep theirs, so only a
   * proven address counts: anyone can type someone else's.
   */
  private async eraseInvitesInTx(
    tx: Tx,
    userId: string,
    verifiedEmail: string | null,
  ): Promise<void> {
    const now = new Date();
    const erased = await tx
      .update(companyInvites)
      .set({
        email: sql`'deleted:' || ${companyInvites.id}`,
        revokedAt: sql`CASE WHEN ${companyInvites.acceptedAt} IS NULL AND ${companyInvites.declinedAt} IS NULL
          THEN coalesce(${companyInvites.revokedAt}, now()) ELSE ${companyInvites.revokedAt} END`,
        updatedAt: now,
        updatedBy: userId,
        version: sql`${companyInvites.version} + 1`,
      })
      .where(
        or(
          eq(companyInvites.acceptedBy, userId),
          verifiedEmail
            ? and(
                eq(companyInvites.email, verifiedEmail.toLowerCase()),
                isNull(companyInvites.acceptedAt),
              )
            : undefined,
        ),
      )
      .returning({ id: companyInvites.id });

    if (erased.length > 0) {
      await tx
        .update(messages)
        .set({
          recipient: 'deleted',
          status: sql`CASE ${messages.status} WHEN 'queued' THEN 'failed' ELSE ${messages.status} END`,
          updatedAt: now,
        })
        .where(
          inArray(
            messages.inviteId,
            erased.map((invite) => invite.id),
          ),
        );
    }
  }
}

function alreadyDeleted(): AppError {
  return AppError.unauthorized('account_deleted', 'This account has been deleted');
}
