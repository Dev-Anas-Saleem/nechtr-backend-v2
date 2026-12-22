import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companies, companyMemberships, users } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { MemberDto } from '../companies/companies.dto.js';
import type { UpdateMemberDto } from './team.dto.js';

type MembershipRow = typeof companyMemberships.$inferSelect;

/**
 * Changing roles, removing people and leaving. A removed membership keeps its row, so history
 * and past work still name the person. The auth guard reads the membership on every request, so
 * changes count at once.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  async changeRole(userId: string, input: UpdateMemberDto): Promise<MemberDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireForUpdateInTx(tx, userId);

      if (before.version !== input.version) {
        throw AppError.versionConflict('member', await this.toDtoInTx(tx, before));
      }

      if (before.role === input.role) {
        return this.toDtoInTx(tx, before);
      }

      this.requireOwnerFor(before.role, input.role);

      if (before.role === 'owner') {
        await this.requireAnotherOwnerInTx(tx, before);
      }

      const [after] = await tx
        .update(companyMemberships)
        .set({
          role: input.role,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${companyMemberships.version} + 1`,
        })
        .where(eq(companyMemberships.id, before.id))
        .returning();

      await this.audit.record(tx, {
        action: 'member.role_changed',
        targetType: 'user',
        targetId: userId,
        before: { role: before.role },
        after: { role: input.role },
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  async remove(userId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const member = await this.requireForUpdateInTx(tx, userId);

      this.requireOwnerFor(member.role);
      await this.endInTx(tx, member, 'member.removed');
    });
  }

  async leave(): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      await this.endInTx(tx, await this.requireForUpdateInTx(tx, actor.userId), 'member.left');
    });
  }

  private async endInTx(
    tx: Tx,
    member: MembershipRow,
    action: 'member.removed' | 'member.left',
  ): Promise<void> {
    if (member.role === 'owner') {
      await this.requireAnotherOwnerInTx(tx, member);
    }

    await tx
      .update(companyMemberships)
      .set({
        status: 'removed',
        updatedAt: new Date(),
        updatedBy: this.context.requireActor().userId,
        version: sql`${companyMemberships.version} + 1`,
      })
      .where(eq(companyMemberships.id, member.id));
    await this.audit.record(tx, {
      action,
      targetType: 'user',
      targetId: member.userId,
      before: { role: member.role, status: member.status },
      after: { role: member.role, status: 'removed' },
    });
  }

  /**
   * An active member. Locks the company row first, as every change to who works there does, so
   * two owners can't both step down at once and seats are never counted twice.
   */
  private async requireForUpdateInTx(tx: Tx, userId: string): Promise<MembershipRow> {
    const { companyId } = this.context.requireTenant();

    await tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .for('update');

    const [row] = await tx
      .select()
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.userId, userId),
          eq(companyMemberships.status, 'active'),
        ),
      );

    if (!row) {
      throw AppError.notFound('member');
    }

    return row;
  }

  /** Admins manage everyone except owners. */
  private requireOwnerFor(...roles: string[]): void {
    if (roles.includes('owner') && this.context.requireTenant().role !== 'owner') {
      throw AppError.forbidden('owner_required', 'Only an owner can add, change or remove owners');
    }
  }

  private async requireAnotherOwnerInTx(tx: Tx, member: MembershipRow): Promise<void> {
    const owners = await tx
      .select({ id: companyMemberships.id })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, member.companyId),
          eq(companyMemberships.role, 'owner'),
          eq(companyMemberships.status, 'active'),
        ),
      );

    if (!owners.some((owner) => owner.id !== member.id)) {
      throw AppError.conflict(
        'last_owner',
        'A company needs an owner. Make someone else an owner first.',
      );
    }
  }

  private async toDtoInTx(tx: Tx, row: MembershipRow): Promise<MemberDto> {
    const [user] = await tx.select().from(users).where(eq(users.id, row.userId));

    return {
      userId: row.userId,
      email: user?.email ?? null,
      displayName: user?.displayName ?? null,
      role: row.role,
      status: row.status,
      version: row.version,
    };
  }
}
