import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companies, companyMemberships, users } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyDto, MemberDto, UpdateCompanyDto } from './companies.dto.js';

type CompanyRow = typeof companies.$inferSelect;

@Injectable()
export class CompaniesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

  /** Creates a company and makes the caller its owner, in one transaction with its audit event. */
  async create(name: string): Promise<CompanyDto> {
    const actor = this.context.requireActor();
    const companyId = newId();

    const company = await this.db.tenant(
      async (tx) => {
        const [row] = await tx
          .insert(companies)
          .values({ id: companyId, name, createdBy: actor.userId, updatedBy: actor.userId })
          .returning();

        await tx.insert(companyMemberships).values({
          id: newId(),
          companyId,
          userId: actor.userId,
          role: 'owner',
          createdBy: actor.userId,
          updatedBy: actor.userId,
        });
        await this.audit.record(tx, {
          companyId,
          action: 'company.created',
          targetType: 'company',
          targetId: companyId,
          after: { name },
        });

        return row!;
      },
      { companyId, userId: actor.userId },
    );

    return toDto(company);
  }

  async getCurrent(): Promise<CompanyDto> {
    const { companyId } = this.context.requireTenant();
    const [row] = await this.db.tenant((tx) =>
      tx
        .select()
        .from(companies)
        .where(and(eq(companies.id, companyId), isNull(companies.deletedAt))),
    );

    if (!row) {
      throw AppError.notFound('company');
    }

    return toDto(row);
  }

  async updateCurrent(input: UpdateCompanyDto): Promise<CompanyDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    const updated = await this.db.tenant(async (tx) => {
      const [before] = await tx
        .select()
        .from(companies)
        .where(eq(companies.id, companyId))
        .for('update');

      if (!before) {
        throw AppError.notFound('company');
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('company', toDto(before));
      }

      const [after] = await tx
        .update(companies)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.settings !== undefined && { settings: input.settings }),
          ...(input.branding !== undefined && { branding: input.branding }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${companies.version} + 1`,
        })
        .where(eq(companies.id, companyId))
        .returning();

      await this.audit.record(tx, {
        action: 'company.updated',
        targetType: 'company',
        targetId: companyId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return after!;
    });

    return toDto(updated);
  }

  /**
   * For other modules: checks that every user id is an active member of the current company
   * (lead owners, appointment assignees). 422 `not_a_member` names the ones that are not.
   */
  async requireActiveMembersInTx(tx: Tx, userIds: readonly string[]): Promise<void> {
    const ids = [...new Set(userIds)];

    if (ids.length === 0) {
      return;
    }

    const { companyId } = this.context.requireTenant();
    const rows = await tx
      .select({ userId: companyMemberships.userId })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.status, 'active'),
          inArray(companyMemberships.userId, ids),
        ),
      );
    const found = new Set(rows.map((row) => row.userId));
    const missing = ids.filter((id) => !found.has(id));

    if (missing.length > 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'not_a_member',
        'Only active members of this company can be chosen',
        { userIds: missing },
      );
    }
  }

  async listMembers(): Promise<MemberDto[]> {
    const { companyId } = this.context.requireTenant();

    return this.db.tenant((tx) =>
      tx
        .select({
          userId: companyMemberships.userId,
          email: users.email,
          displayName: users.displayName,
          role: companyMemberships.role,
          status: companyMemberships.status,
          version: companyMemberships.version,
        })
        .from(companyMemberships)
        .innerJoin(users, eq(users.id, companyMemberships.userId))
        .where(eq(companyMemberships.companyId, companyId))
        .orderBy(companyMemberships.createdAt),
    );
  }
}

function pickAudited(row: CompanyRow): Record<string, unknown> {
  return { name: row.name, settings: row.settings, branding: row.branding };
}

function toDto(row: CompanyRow): CompanyDto {
  return {
    id: row.id,
    name: row.name,
    settings: row.settings,
    branding: row.branding,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
