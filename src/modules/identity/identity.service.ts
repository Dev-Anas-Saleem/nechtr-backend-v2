import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { DatabaseService } from '../../database/database.service.js';
import {
  accountDeletions,
  companies,
  companyMemberships,
  users,
} from '../../database/schema/index.js';
import {
  isCompanyRole,
  isPlatformRole,
  type CompanyRole,
  type PlatformRole,
} from '../authz/permissions.js';
import type { VerifiedToken } from './token-verifier.js';

export interface IdentityUser {
  id: string;
  firebaseUid: string;
  email: string | null;
  displayName: string | null;
  platformRole: PlatformRole | null;
}

export interface MembershipSummary {
  companyId: string;
  companyName: string;
  role: CompanyRole;
}

@Injectable()
export class IdentityService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Finds the user for a verified Firebase identity, creating it on first sign-in. Runs with the
   * system role because, before this lookup, we do not yet know who the caller is.
   */
  async resolveUser(token: VerifiedToken): Promise<IdentityUser> {
    const row = await this.db.system(async (tx) => {
      const [existing] = await tx.select().from(users).where(eq(users.firebaseUid, token.uid));

      if (existing) {
        return existing;
      }

      // Deleted here, but the worker has not removed the Firebase sign-in yet. Without this, the
      // app's next request would quietly make the person a new, empty account.
      const [deleted] = await tx
        .select({ id: accountDeletions.id })
        .from(accountDeletions)
        .where(eq(accountDeletions.firebaseUid, token.uid));

      if (deleted) {
        throw AppError.unauthorized('account_deleted', 'This account has been deleted');
      }

      const [created] = await tx
        .insert(users)
        .values({
          id: newId(),
          firebaseUid: token.uid,
          email: token.email,
          displayName: token.name,
        })
        .onConflictDoNothing({ target: users.firebaseUid })
        .returning();

      if (created) {
        return created;
      }

      // Lost a race with a parallel first request from the same user.
      const [winner] = await tx.select().from(users).where(eq(users.firebaseUid, token.uid));

      return winner!;
    });

    return {
      id: row.id,
      firebaseUid: row.firebaseUid,
      email: row.email,
      displayName: row.displayName,
      platformRole: isPlatformRole(row.platformRole) ? row.platformRole : null,
    };
  }

  /**
   * The caller's active role in a company, or null if they are not an active member. `suspended`
   * is true when Nechtr staff have suspended the company, `closed` when its owner closed it.
   */
  async findActiveRole(
    userId: string,
    companyId: string,
  ): Promise<{ role: CompanyRole; suspended: boolean; closed: boolean } | null> {
    const [membership] = await this.db.tenant(
      (tx) =>
        tx
          .select({
            role: companyMemberships.role,
            suspendedAt: companies.suspendedAt,
            deletedAt: companies.deletedAt,
          })
          .from(companyMemberships)
          .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
          .where(
            and(
              eq(companyMemberships.userId, userId),
              eq(companyMemberships.companyId, companyId),
              eq(companyMemberships.status, 'active'),
            ),
          ),
      { userId, companyId: null },
    );

    return membership && isCompanyRole(membership.role)
      ? {
          role: membership.role,
          suspended: membership.suspendedAt !== null,
          closed: membership.deletedAt !== null,
        }
      : null;
  }

  async listMemberships(userId: string): Promise<MembershipSummary[]> {
    const rows = await this.db.tenant(
      (tx) =>
        tx
          .select({
            companyId: companies.id,
            companyName: companies.name,
            role: companyMemberships.role,
          })
          .from(companyMemberships)
          .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
          .where(
            and(
              eq(companyMemberships.userId, userId),
              eq(companyMemberships.status, 'active'),
              isNull(companies.deletedAt),
            ),
          )
          .orderBy(companies.name),
      { userId, companyId: null },
    );

    return rows.filter((row): row is MembershipSummary => isCompanyRole(row.role));
  }
}
