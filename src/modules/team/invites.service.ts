import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RateLimiter } from '../../common/rate-limiter.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  companies,
  companyInvites,
  companyMemberships,
  users,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyRole } from '../authz/permissions.js';
import { EntitlementsService } from '../billing/entitlements.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { MessagesService } from '../notifications/messages.service.js';
import { composeInviteEmail } from './compose-invite.js';
import { signInviteToken, verifyInviteToken } from './invite-token.js';
import type {
  AnswerInvitationDto,
  CreateInviteDto,
  InvitationDto,
  InviteDto,
  JoinedCompanyDto,
} from './team.dto.js';

type InviteRow = typeof companyInvites.$inferSelect;
type CompanyRow = typeof companies.$inferSelect;

const DAY_MS = 86_400_000;

/** Invite emails a company may send per hour, so an account can't be used to send spam. */
const EMAILS_PER_HOUR = 50;

/**
 * Inviting people to a company by email. The link's signed token is the key: whoever opens it
 * can join with any sign-in, because Apple's private addresses never match the invited one.
 * Without the link, an invite is found by the caller's verified email.
 */
@Injectable()
export class InvitesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly entitlements: EntitlementsService,
    private readonly settings: CompanySettingsService,
    private readonly messages: MessagesService,
    private readonly events: DomainEventsService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  // ---- The company's side ----

  async list(): Promise<InviteDto[]> {
    const { companyId } = this.context.requireTenant();

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(companyInvites)
        .where(and(eq(companyInvites.companyId, companyId), unanswered()))
        .orderBy(desc(companyInvites.createdAt), desc(companyInvites.id));

      return this.toDtosInTx(tx, rows);
    });
  }

  async create(input: CreateInviteDto): Promise<InviteDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const email = input.email.trim().toLowerCase();

    await this.limitEmails(companyId);

    return this.db.tenant(async (tx) => {
      const company = await this.lockCompanyInTx(tx, companyId);

      await this.requireNotMemberInTx(tx, companyId, email);
      await this.replaceExpiredInTx(tx, companyId, email);
      await this.entitlements.requireSeatInTx(tx, 'invite');

      const [invite] = await tx
        .insert(companyInvites)
        .values({
          id: newId(),
          companyId,
          email,
          role: input.role,
          expiresAt: this.expiry(),
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'invite.created',
        targetType: 'company_invite',
        targetId: invite!.id,
        after: { email, role: input.role },
      });
      await this.emailInTx(tx, company, invite!);

      return (await this.toDtosInTx(tx, [invite!]))[0]!;
    });
  }

  async resend(id: string): Promise<InviteDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    await this.limitEmails(companyId);

    return this.db.tenant(async (tx) => {
      const company = await this.lockCompanyInTx(tx, companyId);
      const before = await this.requireUnansweredInTx(tx, companyId, id);

      // An expired invite gave its seat back, so it needs a free one again.
      if (isExpired(before)) {
        await this.entitlements.requireSeatInTx(tx, 'invite');
      }

      const [invite] = await tx
        .update(companyInvites)
        .set({
          expiresAt: this.expiry(),
          lastSentAt: new Date(),
          sendCount: sql`${companyInvites.sendCount} + 1`,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${companyInvites.version} + 1`,
        })
        .where(eq(companyInvites.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'invite.resent',
        targetType: 'company_invite',
        targetId: id,
        metadata: { email: invite!.email, sendCount: invite!.sendCount },
      });
      await this.emailInTx(tx, company, invite!);

      return (await this.toDtosInTx(tx, [invite!]))[0]!;
    });
  }

  async revoke(id: string): Promise<void> {
    const { companyId } = this.context.requireTenant();

    await this.db.tenant(async (tx) => {
      await this.lockCompanyInTx(tx, companyId);
      const invite = await this.requireUnansweredInTx(tx, companyId, id);

      await this.closeInTx(tx, invite, 'invite.revoked', { revokedAt: new Date() });
    });
  }

  // ---- The invited person's side ----

  /** What a link is for, before signing in. */
  async preview(token: string): Promise<InvitationDto> {
    const invite = await this.findByToken(token);

    assertOpen(invite);

    const [invitation] = await this.findOpenInvitations(eq(companyInvites.id, invite.id));

    if (!invitation) {
      throw AppError.notFound('invite');
    }

    return invitation;
  }

  async listMine(): Promise<InvitationDto[]> {
    const { verifiedEmail } = this.context.requireActor();

    return verifiedEmail ? this.findOpenInvitations(eq(companyInvites.email, verifiedEmail)) : [];
  }

  /**
   * Makes the caller a member. The company comes from the invite, not from a header, and the
   * rest runs inside that company. Accepting twice returns the same answer.
   */
  async accept(input: AnswerInvitationDto): Promise<JoinedCompanyDto> {
    const actor = this.context.requireActor();
    const { id, companyId } = await this.findForCaller(input);

    this.context.setTenant({ companyId, role: null });

    return this.db.tenant(async (tx) => {
      const company = await this.lockCompanyInTx(tx, companyId);
      const invite = await this.requireInTx(tx, id);
      const [membership] = await tx
        .select()
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, companyId),
            eq(companyMemberships.userId, actor.userId),
          ),
        );
      const active = membership?.status === 'active';

      if (invite.acceptedBy === actor.userId && active) {
        return { companyId, companyName: company.name, role: membership.role };
      }

      assertOpen(invite);

      if (active) {
        throw AppError.conflict('already_member', 'You are already a member of this company');
      }

      await this.entitlements.requireSeatInTx(tx, 'join');

      // Someone who was removed and invited again gets their old row back, with the new role.
      await tx
        .insert(companyMemberships)
        .values({
          id: newId(),
          companyId,
          userId: actor.userId,
          role: invite.role,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoUpdate({
          target: [companyMemberships.companyId, companyMemberships.userId],
          set: {
            role: invite.role,
            status: 'active',
            updatedAt: new Date(),
            updatedBy: actor.userId,
            version: sql`${companyMemberships.version} + 1`,
          },
        });
      await tx
        .update(companyInvites)
        .set({
          acceptedAt: new Date(),
          acceptedBy: actor.userId,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${companyInvites.version} + 1`,
        })
        .where(eq(companyInvites.id, id));
      await this.audit.record(tx, {
        action: 'member.joined',
        targetType: 'user',
        targetId: actor.userId,
        after: { role: invite.role },
        metadata: { inviteId: id, invitedEmail: invite.email, invitedBy: invite.createdBy },
      });

      const [user] = await tx.select().from(users).where(eq(users.id, actor.userId));

      await this.events.publish(tx, {
        type: 'member.joined',
        data: {
          userId: actor.userId,
          name: user?.displayName ?? user?.email ?? invite.email,
          role: invite.role,
          invitedBy: invite.createdBy,
        },
      });

      return { companyId, companyName: company.name, role: invite.role };
    });
  }

  async decline(input: AnswerInvitationDto): Promise<void> {
    const { id, companyId } = await this.findForCaller(input);

    this.context.setTenant({ companyId, role: null });
    await this.db.tenant(async (tx) => {
      await this.lockCompanyInTx(tx, companyId);
      const invite = await this.requireInTx(tx, id);

      assertOpen(invite);
      await this.closeInTx(tx, invite, 'invite.declined', { declinedAt: new Date() });
    });
  }

  // ---- Finding invites across companies: the caller isn't a member yet, so the system role ----

  private async findByToken(token: string): Promise<InviteRow> {
    const id = verifyInviteToken(token, this.env.CLIENT_LINK_SECRET);
    const [invite] = id
      ? await this.db.system((tx) =>
          tx.select().from(companyInvites).where(eq(companyInvites.id, id)),
        )
      : [];

    if (!invite) {
      throw AppError.notFound('invite');
    }

    return invite;
  }

  /** By the link's token, or by id when it was sent to the caller's verified email. */
  private async findForCaller(input: AnswerInvitationDto): Promise<InviteRow> {
    if (input.token) {
      return this.findByToken(input.token);
    }

    const { invitationId } = input;
    const { verifiedEmail } = this.context.requireActor();

    if (!invitationId) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'invitation_required',
        'Send the token from the invite link, or an invitationId',
      );
    }

    const [invite] = verifiedEmail
      ? await this.db.system((tx) =>
          tx
            .select()
            .from(companyInvites)
            .where(
              and(eq(companyInvites.id, invitationId), eq(companyInvites.email, verifiedEmail)),
            ),
        )
      : [];

    if (!invite) {
      throw AppError.notFound('invite');
    }

    return invite;
  }

  private async findOpenInvitations(filter: SQL): Promise<InvitationDto[]> {
    const rows = await this.db.system((tx) =>
      tx
        .select({
          id: companyInvites.id,
          companyName: companies.name,
          role: companyInvites.role,
          email: companyInvites.email,
          inviterName: users.displayName,
          expiresAt: companyInvites.expiresAt,
        })
        .from(companyInvites)
        .innerJoin(companies, eq(companies.id, companyInvites.companyId))
        .leftJoin(users, eq(users.id, companyInvites.createdBy))
        .where(
          and(
            filter,
            unanswered(),
            gt(companyInvites.expiresAt, new Date()),
            isNull(companies.deletedAt),
            isNull(companies.suspendedAt),
          ),
        )
        .orderBy(desc(companyInvites.createdAt))
        .limit(100),
    );

    return rows;
  }

  // ---- Shared steps, inside the company ----

  /** Locks the company row, as every change to who works there does (see MembersService). */
  private async lockCompanyInTx(tx: Tx, companyId: string): Promise<CompanyRow> {
    const [company] = await tx
      .select()
      .from(companies)
      .where(eq(companies.id, companyId))
      .for('update');

    if (!company || company.deletedAt) {
      throw AppError.notFound('company');
    }

    if (company.suspendedAt) {
      throw AppError.forbidden(
        'company_suspended',
        'This company is suspended. Contact Nechtr support.',
      );
    }

    return company;
  }

  private async requireInTx(tx: Tx, id: string): Promise<InviteRow> {
    const [invite] = await tx.select().from(companyInvites).where(eq(companyInvites.id, id));

    if (!invite) {
      throw AppError.notFound('invite');
    }

    return invite;
  }

  private async requireUnansweredInTx(tx: Tx, companyId: string, id: string): Promise<InviteRow> {
    const [invite] = await tx
      .select()
      .from(companyInvites)
      .where(and(eq(companyInvites.companyId, companyId), eq(companyInvites.id, id), unanswered()));

    if (!invite) {
      throw AppError.notFound('invite');
    }

    return invite;
  }

  private async requireNotMemberInTx(tx: Tx, companyId: string, email: string): Promise<void> {
    const [member] = await tx
      .select({ userId: users.id })
      .from(companyMemberships)
      .innerJoin(users, eq(users.id, companyMemberships.userId))
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.status, 'active'),
          sql`lower(${users.email}) = ${email}`,
        ),
      );

    if (member) {
      throw AppError.conflict('already_member', `${email} is already on your team`, member);
    }
  }

  /** One unanswered invite per address: a live one is a conflict, an expired one makes way. */
  private async replaceExpiredInTx(tx: Tx, companyId: string, email: string): Promise<void> {
    const [existing] = await tx
      .select()
      .from(companyInvites)
      .where(
        and(eq(companyInvites.companyId, companyId), eq(companyInvites.email, email), unanswered()),
      );

    if (!existing) {
      return;
    }

    if (!isExpired(existing)) {
      throw AppError.conflict(
        'invite_exists',
        `${email} already has an open invite. Resend it, or cancel it to change the role.`,
        { inviteId: existing.id },
      );
    }

    await this.closeInTx(tx, existing, 'invite.revoked', { revokedAt: new Date() });
  }

  private async closeInTx(
    tx: Tx,
    invite: InviteRow,
    action: 'invite.revoked' | 'invite.declined',
    change: { revokedAt: Date } | { declinedAt: Date },
  ): Promise<void> {
    await tx
      .update(companyInvites)
      .set({
        ...change,
        updatedAt: new Date(),
        updatedBy: this.context.requireActor().userId,
        version: sql`${companyInvites.version} + 1`,
      })
      .where(eq(companyInvites.id, invite.id));
    await this.audit.record(tx, {
      action,
      targetType: 'company_invite',
      targetId: invite.id,
      metadata: { email: invite.email, role: invite.role },
    });
  }

  private async emailInTx(tx: Tx, company: CompanyRow, invite: InviteRow): Promise<void> {
    const actor = this.context.requireActor();
    const [inviter] = await tx.select().from(users).where(eq(users.id, actor.userId));
    const settings = await this.settings.getInTx(tx);
    const words = composeInviteEmail({
      companyName: company.name,
      inviterName: inviter?.displayName ?? null,
      role: invite.role as CompanyRole,
      url: this.urlOf(invite.id),
      expiresAt: invite.expiresAt,
      timezone: settings.timezone,
    });

    await this.messages.queueInTx(tx, {
      channel: 'email',
      recipient: invite.email,
      subject: words.subject,
      body: words.text,
      html: words.html,
      inviteId: invite.id,
      fromName: company.name,
      replyTo: settings.contactEmail,
    });
  }

  private async toDtosInTx(tx: Tx, rows: InviteRow[]): Promise<InviteDto[]> {
    const statuses = await this.messages.inviteStatusesInTx(
      tx,
      rows.map((row) => row.id),
    );

    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      status: isExpired(row) ? 'expired' : 'pending',
      acceptUrl: this.urlOf(row.id),
      emailStatus: statuses.get(row.id) ?? null,
      expiresAt: row.expiresAt,
      lastSentAt: row.lastSentAt,
      invitedBy: row.createdBy,
      createdAt: row.createdAt,
    }));
  }

  private async limitEmails(companyId: string): Promise<void> {
    await this.limiter.hit(`team-invites:${companyId}`, EMAILS_PER_HOUR, 3600);
  }

  private urlOf(inviteId: string): string {
    const base = this.env.WEB_APP_URL.replace(/\/+$/, '');

    return `${base}/invite/${signInviteToken(inviteId, this.env.CLIENT_LINK_SECRET)}`;
  }

  private expiry(): Date {
    return new Date(Date.now() + this.env.TEAM_INVITE_TTL_DAYS * DAY_MS);
  }
}

function unanswered(): SQL | undefined {
  return and(
    isNull(companyInvites.acceptedAt),
    isNull(companyInvites.declinedAt),
    isNull(companyInvites.revokedAt),
  );
}

function isExpired(invite: InviteRow): boolean {
  return invite.expiresAt.getTime() <= Date.now();
}

/** 410 with the reason when an invite can no longer be answered. */
function assertOpen(invite: InviteRow): void {
  const gone = (code: string, message: string) => new AppError(HttpStatus.GONE, code, message);

  if (invite.acceptedAt) {
    throw gone('invite_accepted', 'This invite was already used');
  }

  if (invite.declinedAt) {
    throw gone('invite_declined', 'This invite was declined. Ask for a new one.');
  }

  if (invite.revokedAt) {
    throw gone('invite_revoked', 'This invite was cancelled by the company');
  }

  if (isExpired(invite)) {
    throw gone('invite_expired', 'This invite has expired. Ask for a new one.');
  }
}
