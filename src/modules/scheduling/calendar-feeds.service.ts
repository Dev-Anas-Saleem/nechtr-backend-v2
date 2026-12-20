import { createHash, randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import { calendarFeeds, companyMemberships } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import type { CalendarFeedDto, CalendarFeedStatusDto } from './appointments.dto.js';
import { AppointmentsService } from './appointments.service.js';
import { TEAM_WORDS } from './compose-appointment-message.js';
import { buildCalendar } from './ical.js';

const DAY_MS = 24 * 3600 * 1000;
/** How far back and ahead a feed reaches. */
const FEED_PAST_DAYS = 60;
const FEED_FUTURE_DAYS = 365;
/** last_used_at is written at most this often, so busy feeds don't write on every fetch. */
const TOUCH_EVERY_MS = 3600 * 1000;

/**
 * Read-only calendar feeds (iCalendar) of a member's appointments, for Google Calendar, Outlook
 * and Apple Calendar. Calendar apps can't sign in, so the address holds a random token; only its
 * hash is stored, and making a new feed turns the old address off.
 */
@Injectable()
export class CalendarFeedsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly companies: CompaniesService,
    private readonly appointments: AppointmentsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** A new feed address for the caller in the current company. The old address stops working. */
  async create(): Promise<CalendarFeedDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const token = randomBytes(24).toString('base64url');

    const row = await this.db.tenant(async (tx) => {
      await tx
        .update(calendarFeeds)
        .set({ revokedAt: new Date() })
        .where(and(eq(calendarFeeds.userId, actor.userId), isNull(calendarFeeds.revokedAt)));

      const [created] = await tx
        .insert(calendarFeeds)
        .values({ id: newId(), companyId, userId: actor.userId, tokenHash: hashToken(token) })
        .returning();

      await this.audit.record(tx, {
        action: 'calendar_feed.created',
        targetType: 'calendar_feed',
        targetId: created!.id,
      });

      return created!;
    });

    return { url: this.urlOf(token), createdAt: row.createdAt };
  }

  async status(): Promise<CalendarFeedStatusDto> {
    const actor = this.context.requireActor();
    const [row] = await this.db.tenant((tx) =>
      tx
        .select()
        .from(calendarFeeds)
        .where(and(eq(calendarFeeds.userId, actor.userId), isNull(calendarFeeds.revokedAt))),
    );

    return {
      active: Boolean(row),
      createdAt: row?.createdAt ?? null,
      lastUsedAt: row?.lastUsedAt ?? null,
    };
  }

  async revoke(): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const revoked = await tx
        .update(calendarFeeds)
        .set({ revokedAt: new Date() })
        .where(and(eq(calendarFeeds.userId, actor.userId), isNull(calendarFeeds.revokedAt)))
        .returning();

      for (const row of revoked) {
        await this.audit.record(tx, {
          action: 'calendar_feed.revoked',
          targetType: 'calendar_feed',
          targetId: row.id,
        });
      }
    });
  }

  /**
   * The feed behind a token, as iCalendar text. The token is looked up across companies on
   * purpose (it is all a calendar app has); the rest runs inside the feed's company. A revoked
   * token, or one of a member who left, is 404.
   */
  async render(token: string): Promise<string> {
    if (!/^[\w-]{20,64}$/.test(token)) {
      throw AppError.notFound('calendar_feed');
    }

    const [found] = await this.db.system((tx) =>
      tx
        .select({ feed: calendarFeeds, memberStatus: companyMemberships.status })
        .from(calendarFeeds)
        .innerJoin(
          companyMemberships,
          and(
            eq(companyMemberships.companyId, calendarFeeds.companyId),
            eq(companyMemberships.userId, calendarFeeds.userId),
          ),
        )
        .where(and(eq(calendarFeeds.tokenHash, hashToken(token)), isNull(calendarFeeds.revokedAt))),
    );

    if (!found || found.memberStatus !== 'active') {
      throw AppError.notFound('calendar_feed');
    }

    const { feed } = found;

    this.context.setTenant({ companyId: feed.companyId, role: null });

    const now = Date.now();
    const company = await this.companies.getCurrent();
    const items = await this.db.tenant(
      async (tx) => {
        if (!feed.lastUsedAt || now - feed.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
          await tx
            .update(calendarFeeds)
            .set({ lastUsedAt: new Date(now) })
            .where(eq(calendarFeeds.id, feed.id));
        }

        return this.appointments.forMemberInTx(
          tx,
          feed.userId,
          new Date(now - FEED_PAST_DAYS * DAY_MS),
          new Date(now + FEED_FUTURE_DAYS * DAY_MS),
        );
      },
      { companyId: feed.companyId, userId: null },
    );

    return buildCalendar({
      name: `${company.name} (Nechtr)`,
      events: items.map(({ row, party }) => ({
        uid: `${row.id}@nechtr`,
        sequence: row.version,
        updatedAt: row.updatedAt,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        summary: row.title,
        location: party.where,
        description: [
          TEAM_WORDS[row.type],
          party.client ? `Client: ${party.client.name}` : null,
          party.client?.phone ? `Phone: ${party.client.phone}` : null,
          row.notes,
        ]
          .filter(Boolean)
          .join('\n'),
        cancelled: row.status === 'cancelled',
      })),
    });
  }

  private urlOf(token: string): string {
    return new URL(`/v1/public/calendar/${token}.ics`, this.env.PUBLIC_API_BASE_URL).toString();
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
