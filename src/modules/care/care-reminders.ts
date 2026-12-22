import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, count, eq, or, sql, type SQL } from 'drizzle-orm';

import { newId } from '../../common/ids.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  careReminders,
  installedAssets,
  serviceAgreements,
  serviceVisits,
  type CareReminderKind,
} from '../../database/schema/index.js';
import { CustomersService } from '../customers/customers.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { JobHandlerFor, type JobContext, type JobHandler } from '../jobs/job-handler.js';
import { insertQueuedJob } from '../jobs/job-insert.js';
import { ServiceAgreementsService } from './service-agreements.service.js';
import { ServiceVisitsService } from './service-visits.service.js';

const BATCH = 200;

export interface CareRemindPayload {
  reminderId: string;
  kind: CareReminderKind;
  /** The agreement (or, for warranty_ending, the property). */
  targetId: string;
  /** The date it is about: the visit due date, the term end, the warranty end. */
  dueOn: string;
}

type Candidate = Record<string, unknown> & {
  company_id: string;
  target_id: string;
  due_on: string;
};

/** "Today" and the lead window in each company's own time zone and setting. */
const TODAY = sql.raw(`(now() AT TIME ZONE COALESCE(cs.timezone, 'America/Chicago'))::date`);
const HORIZON = sql.raw(
  `(now() AT TIME ZONE COALESCE(cs.timezone, 'America/Chicago'))::date + COALESCE(cs.care_reminder_days, 21)`,
);

/**
 * Worker side: every hour (CARE_REMINDER_INTERVAL_MS), finds what client care is coming up in
 * every company and queues one `care.remind` job for each, once (the care_reminders ledger):
 *
 * - visit_due: an agreement's next maintenance visit falls within the lead days
 * - renewal_due: an agreement's term ends within the lead days
 * - term_ended: an agreement's term is over
 * - warranty_ending: warranties at a property without a service plan end within the lead days
 */
@Injectable()
export class CareReminderScanner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CareReminderScanner.name);

  private timer?: NodeJS.Timeout;

  private running?: Promise<unknown>;

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.CARE_REMINDER_INTERVAL_MS);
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
      this.logger.error({ err: error }, 'Care reminder scan failed');
    } finally {
      this.running = undefined;
    }
  }

  /** Queues what is due across every company (deliberate system work). Returns counts by kind. */
  async scan(): Promise<Record<CareReminderKind, number>> {
    return this.db.system(async (tx) => {
      const queued = {
        visit_due: await this.queue(tx, 'visit_due', visitsDue()),
        renewal_due: await this.queue(tx, 'renewal_due', renewalsDue()),
        term_ended: await this.queue(tx, 'term_ended', termsEnded()),
        warranty_ending: await this.queue(tx, 'warranty_ending', warrantiesEnding()),
      };

      if (Object.values(queued).some((n) => n > 0)) {
        this.logger.log(queued, 'Care reminders queued');
      }

      return queued;
    });
  }

  private async queue(tx: Tx, kind: CareReminderKind, candidates: SQL): Promise<number> {
    const { rows } = await tx.execute<Candidate>(sql`
      SELECT c.company_id, c.target_id, c.due_on::text AS due_on
      FROM (${candidates}) c
      WHERE NOT EXISTS (
        SELECT 1 FROM care_reminders r
        WHERE r.company_id = c.company_id AND r.kind = ${kind}
          AND r.target_id = c.target_id AND r.due_on = c.due_on
      )
      AND EXISTS (SELECT 1 FROM companies co WHERE co.id = c.company_id AND co.deleted_at IS NULL)
      LIMIT ${BATCH}
    `);
    let queued = 0;

    for (const row of rows) {
      const reminderId = newId();
      const [claimed] = await tx
        .insert(careReminders)
        .values({
          id: reminderId,
          companyId: row.company_id,
          kind,
          targetId: row.target_id,
          dueOn: row.due_on,
        })
        .onConflictDoNothing()
        .returning();

      if (!claimed) {
        continue;
      }

      const payload: CareRemindPayload = {
        reminderId,
        kind,
        targetId: row.target_id,
        dueOn: row.due_on,
      };
      const job = await insertQueuedJob(tx, {
        companyId: row.company_id,
        type: 'care.remind',
        payload: { ...payload },
        idempotencyKey: `care.remind:${kind}:${row.target_id}:${row.due_on}`,
      });

      await tx
        .update(careReminders)
        .set({ jobId: job?.id ?? null })
        .where(eq(careReminders.id, reminderId));
      queued++;
    }

    return queued;
  }
}

function visitsDue() {
  return sql`
    SELECT a.company_id, a.id AS target_id, a.next_visit_due_on AS due_on
    FROM service_agreements a
    LEFT JOIN company_settings cs ON cs.company_id = a.company_id
    WHERE a.status = 'active' AND a.next_visit_due_on IS NOT NULL
      AND a.next_visit_due_on <= ${HORIZON}`;
}

function renewalsDue() {
  return sql`
    SELECT a.company_id, a.id AS target_id, a.term_ends_on AS due_on
    FROM service_agreements a
    LEFT JOIN company_settings cs ON cs.company_id = a.company_id
    WHERE a.status = 'active'
      AND a.term_ends_on >= ${TODAY} AND a.term_ends_on <= ${HORIZON}`;
}

function termsEnded() {
  return sql`
    SELECT a.company_id, a.id AS target_id, a.term_ends_on AS due_on
    FROM service_agreements a
    LEFT JOIN company_settings cs ON cs.company_id = a.company_id
    WHERE a.status = 'active' AND a.term_ends_on < ${TODAY}`;
}

/** One reminder per property and end date, for properties not on a service plan. */
function warrantiesEnding() {
  return sql`
    SELECT x.company_id, x.property_id AS target_id, x.ends_on AS due_on
    FROM (
      SELECT ia.company_id, ia.property_id, ia.product_warranty_ends_on AS ends_on
      FROM installed_assets ia WHERE ia.status = 'active' AND ia.product_warranty_ends_on IS NOT NULL
      UNION
      SELECT ia.company_id, ia.property_id, ia.labor_warranty_ends_on AS ends_on
      FROM installed_assets ia WHERE ia.status = 'active' AND ia.labor_warranty_ends_on IS NOT NULL
    ) x
    LEFT JOIN company_settings cs ON cs.company_id = x.company_id
    WHERE x.ends_on >= ${TODAY} AND x.ends_on <= ${HORIZON}
      AND NOT EXISTS (
        SELECT 1 FROM service_agreements a
        WHERE a.property_id = x.property_id AND a.status = 'active'
      )`;
}

/**
 * Acts on one reminder, if it still applies: opens the maintenance visit, rolls the term over,
 * or publishes the event that tells the office (see CareReminderNotifier).
 */
@Injectable()
@JobHandlerFor('care.remind')
export class CareRemindHandler implements JobHandler<CareRemindPayload> {
  constructor(
    private readonly agreements: ServiceAgreementsService,
    private readonly visits: ServiceVisitsService,
    private readonly customers: CustomersService,
    private readonly events: DomainEventsService,
  ) {}

  async handle(ctx: JobContext<CareRemindPayload>): Promise<Record<string, unknown>> {
    const { kind, targetId, dueOn } = ctx.job.payload;

    return ctx.tenant(async (tx) => {
      if (kind === 'warranty_ending') {
        return this.warrantyEnding(tx, targetId, dueOn);
      }

      const [agreement] = await tx
        .select()
        .from(serviceAgreements)
        .where(eq(serviceAgreements.id, targetId))
        .for('update');

      if (!agreement || agreement.status !== 'active') {
        return { done: false, reason: 'agreement no longer active' };
      }

      if (kind === 'term_ended') {
        return this.agreements.rollOverInTx(tx, targetId, dueOn);
      }

      const client = (await this.customers.clientSummaries(tx, [agreement.propertyId])).get(
        agreement.propertyId,
      );

      if (kind === 'renewal_due') {
        if (agreement.termEndsOn !== dueOn) {
          return { done: false, reason: 'term changed' };
        }

        await this.events.publish(tx, {
          type: 'service_agreement.renewal_due',
          projectId: agreement.projectId,
          data: {
            agreementId: agreement.id,
            planName: agreement.planName,
            termEndsOn: agreement.termEndsOn,
            autoRenew: agreement.autoRenew,
            clientName: client?.name ?? null,
            soldBy: agreement.createdBy,
          },
        });

        return { done: true };
      }

      // visit_due
      if (agreement.nextVisitDueOn !== dueOn) {
        return { done: false, reason: 'visit date moved' };
      }

      const [open] = await tx
        .select({ id: serviceVisits.id })
        .from(serviceVisits)
        .where(
          and(
            eq(serviceVisits.agreementId, agreement.id),
            eq(serviceVisits.kind, 'maintenance'),
            eq(serviceVisits.status, 'open'),
          ),
        );
      const visit =
        open ??
        (await this.visits.createInTx(tx, {
          kind: 'maintenance',
          projectId: agreement.projectId,
          agreementId: agreement.id,
          title: `Maintenance visit: ${agreement.planName}`,
          dueOn,
        }));

      await this.events.publish(tx, {
        type: 'service_visit.due',
        projectId: agreement.projectId,
        data: {
          visitId: visit.id,
          agreementId: agreement.id,
          dueOn,
          clientName: client?.name ?? null,
          soldBy: agreement.createdBy,
        },
      });

      return { done: true, visitId: visit.id, opened: !open };
    });
  }

  private async warrantyEnding(
    tx: Tx,
    propertyId: string,
    endsOn: string,
  ): Promise<Record<string, unknown>> {
    const [covered] = await tx
      .select({ id: serviceAgreements.id })
      .from(serviceAgreements)
      .where(
        and(eq(serviceAgreements.propertyId, propertyId), eq(serviceAgreements.status, 'active')),
      );

    if (covered) {
      return { done: false, reason: 'on a service plan now' };
    }

    const [ending] = await tx
      .select({ n: count() })
      .from(installedAssets)
      .where(
        and(
          eq(installedAssets.propertyId, propertyId),
          eq(installedAssets.status, 'active'),
          or(
            eq(installedAssets.productWarrantyEndsOn, endsOn),
            eq(installedAssets.laborWarrantyEndsOn, endsOn),
          ),
        ),
      );

    if (!ending?.n) {
      return { done: false, reason: 'nothing ends then any more' };
    }

    const client = (await this.customers.clientSummaries(tx, [propertyId])).get(propertyId);

    await this.events.publish(tx, {
      type: 'warranty.ending',
      projectId: null,
      data: { propertyId, endsOn, assets: ending.n, clientName: client?.name ?? null },
    });

    return { done: true, assets: ending.n };
  }
}
