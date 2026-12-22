import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  companies,
  companyClosures,
  companyMemberships,
  jobs,
  users,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { ClosedCompanyDto, CompanyClosureDto } from './accounts.dto.js';

const DAY_MS = 86_400_000;

/**
 * Closing a company when its last owner deletes their account, and restoring one that was closed
 * by mistake. Closing stops all use at once (see `companies.deleted_at` in the auth guard, the
 * public links, the job runner and the reminder scans); AccountDeletionWorker does the rest.
 */
@Injectable()
export class CompanyClosuresService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** In the owner's system transaction, with the companies row locked. */
  async closeInTx(
    tx: Tx,
    company: { companyId: string; companyName: string },
    byUserId: string,
  ): Promise<ClosedCompanyDto> {
    const now = new Date();
    const eraseAfter = new Date(now.getTime() + this.env.COMPANY_ERASE_AFTER_DAYS * DAY_MS);

    await tx
      .update(companies)
      .set({
        deletedAt: now,
        updatedAt: now,
        updatedBy: byUserId,
        version: sql`${companies.version} + 1`,
      })
      .where(eq(companies.id, company.companyId));
    await tx
      .insert(companyClosures)
      .values({ companyId: company.companyId, closedBy: byUserId, closedAt: now, eraseAfter });
    // Queued work (messages to clients, renders) must not go out for a company that has closed.
    await tx
      .update(jobs)
      .set({ status: 'cancelled', finishedAt: now, updatedAt: now })
      .where(and(eq(jobs.companyId, company.companyId), eq(jobs.status, 'queued')));
    await this.audit.record(tx, {
      companyId: company.companyId,
      action: 'company.closed',
      targetType: 'company',
      targetId: company.companyId,
      metadata: { reason: 'the owner deleted their account', eraseAfter },
    });

    return { companyId: company.companyId, companyName: company.companyName, eraseAfter };
  }

  /** Staff: closed companies that can still be restored, the next to be erased first. */
  async list(): Promise<CompanyClosureDto[]> {
    return this.db.system((tx) =>
      tx
        .select({
          companyId: companies.id,
          companyName: companies.name,
          closedAt: companyClosures.closedAt,
          closedBy: companyClosures.closedBy,
          eraseAfter: companyClosures.eraseAfter,
          lastError: companyClosures.lastError,
        })
        .from(companyClosures)
        .innerJoin(companies, eq(companies.id, companyClosures.companyId))
        .where(isNull(companyClosures.erasedAt))
        .orderBy(asc(companyClosures.eraseAfter), asc(companies.id))
        .limit(200),
    );
  }

  /**
   * Staff: reopens a closed company for a new owner, with everything in it. Its Nechtr
   * subscription was cancelled and CompanyCam disconnected, so the owner sets those up again.
   */
  async restore(companyId: string, ownerUserId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const [closure] = await tx
        .select()
        .from(companyClosures)
        .where(and(eq(companyClosures.companyId, companyId), isNull(companyClosures.erasedAt)))
        .for('update');

      if (!closure) {
        throw AppError.notFound('company_closure');
      }

      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, ownerUserId), isNull(users.deletedAt)));

      if (!owner) {
        throw AppError.notFound('user');
      }

      await tx
        .update(companies)
        .set({ deletedAt: null, updatedAt: new Date(), version: sql`${companies.version} + 1` })
        .where(eq(companies.id, companyId));
      await tx.delete(companyClosures).where(eq(companyClosures.companyId, companyId));
      await tx
        .insert(companyMemberships)
        .values({ id: newId(), companyId, userId: ownerUserId, role: 'owner' })
        .onConflictDoUpdate({
          target: [companyMemberships.companyId, companyMemberships.userId],
          set: {
            role: 'owner',
            status: 'active',
            updatedAt: new Date(),
            version: sql`${companyMemberships.version} + 1`,
          },
        });
      await this.audit.record(tx, {
        companyId,
        action: 'company.restored',
        targetType: 'company',
        targetId: companyId,
        metadata: { ownerUserId, closedAt: closure.closedAt },
      });
    });
  }
}
