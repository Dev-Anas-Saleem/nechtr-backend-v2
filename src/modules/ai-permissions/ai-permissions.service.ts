import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { aiPermissions, users, type AiFeature } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { PermanentJobError } from '../jobs/job-handler.js';
import { aiDisclosures, type AiDisclosure } from './ai-disclosures.js';
import type { AiPermissionDto } from './ai-permissions.dto.js';

type PermissionRow = typeof aiPermissions.$inferSelect;

/**
 * Permission to send personal data to outside AI services (App Store guideline 5.1.2(i)). A
 * person allows each feature after being told what is sent and to whom, and can take it back.
 * Checked when something is asked for and again by the worker just before anything is sent.
 *
 * A permission belongs to a person rather than a company, so changing one uses the system role;
 * its audit event has no company either.
 */
@Injectable()
export class AiPermissionsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Every feature that sends data out, with what to tell the person and what they said. */
  async list(): Promise<AiPermissionDto[]> {
    const { userId } = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const latest = await this.latest(tx, userId);

      return aiDisclosures(this.env).map((item) => toDto(item, latest.get(item.feature)));
    });
  }

  /** Records a "yes" to the text the person was shown. Saying it twice changes nothing. */
  async allow(feature: AiFeature, shownVersion: string): Promise<AiPermissionDto> {
    const { userId } = this.context.requireActor();
    const disclosure = this.requireDisclosure(feature);

    return this.db.system(async (tx) => {
      await lockUser(tx, userId);

      const before = (await this.latest(tx, userId)).get(feature);

      if (shownVersion !== disclosure.version) {
        throw AppError.conflict(
          'ai_disclosure_changed',
          'What is sent, or who gets it, has changed. Show the new text and ask again.',
          { permission: toDto(disclosure, before) },
        );
      }

      if (isAllowed(before, disclosure)) {
        return toDto(disclosure, before);
      }

      await this.endActive(tx, userId, feature);

      const [row] = await tx
        .insert(aiPermissions)
        .values({ id: newId(), userId, feature, disclosureVersion: disclosure.version })
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'ai_permission.allowed',
        targetType: 'user',
        targetId: userId,
        metadata: { feature, disclosureVersion: disclosure.version },
      });

      return toDto(disclosure, row);
    });
  }

  /** Takes a "yes" back. Work not yet sent to the AI service is then never sent. */
  async withdraw(feature: AiFeature): Promise<AiPermissionDto> {
    const { userId } = this.context.requireActor();
    const disclosure = this.requireDisclosure(feature);

    return this.db.system(async (tx) => {
      await lockUser(tx, userId);

      if (await this.endActive(tx, userId, feature)) {
        await this.audit.record(tx, {
          companyId: null,
          action: 'ai_permission.withdrawn',
          targetType: 'user',
          targetId: userId,
          metadata: { feature },
        });
      }

      return toDto(disclosure, (await this.latest(tx, userId)).get(feature));
    });
  }

  /**
   * For a request that will send data out: 403 `ai_permission_required` unless the caller allowed
   * it. The error carries the text to show, so the app can ask on the spot and try again.
   */
  async requireInTx(tx: Tx, feature: AiFeature): Promise<void> {
    const { userId } = this.context.requireActor();
    const disclosure = this.requireDisclosure(feature);
    const row = (await this.latest(tx, userId)).get(feature);

    if (!isAllowed(row, disclosure)) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'ai_permission_required',
        `${disclosure.title} send data to an outside AI service. Allow it first.`,
        { permission: toDto(disclosure, row) },
      );
    }
  }

  /** Whether a member of the current company allows a feature now. */
  async isAllowedInTx(tx: Tx, userId: string | null, feature: AiFeature): Promise<boolean> {
    const disclosure = aiDisclosures(this.env).find((item) => item.feature === feature);

    return Boolean(
      userId && disclosure && isAllowed((await this.latest(tx, userId)).get(feature), disclosure),
    );
  }

  /** For the worker, right before it sends anything: the person may have changed their mind. */
  async requireForJobInTx(tx: Tx, userId: string | null, feature: AiFeature): Promise<void> {
    if (!(await this.isAllowedInTx(tx, userId, feature))) {
      throw new PermanentJobError(
        'ai_permission_withdrawn',
        'Nothing was sent: the permission to use the outside AI service was taken back or needs to be given again',
      );
    }
  }

  private requireDisclosure(feature: AiFeature): AiDisclosure {
    const disclosure = aiDisclosures(this.env).find((item) => item.feature === feature);

    if (!disclosure) {
      throw AppError.notFound('ai_feature');
    }

    return disclosure;
  }

  /** The person's newest row per feature. */
  private async latest(tx: Tx, userId: string): Promise<Map<AiFeature, PermissionRow>> {
    const rows = await tx
      .selectDistinctOn([aiPermissions.feature])
      .from(aiPermissions)
      .where(eq(aiPermissions.userId, userId))
      .orderBy(aiPermissions.feature, desc(aiPermissions.allowedAt), desc(aiPermissions.id));

    return new Map(rows.map((row) => [row.feature, row]));
  }

  private async endActive(tx: Tx, userId: string, feature: AiFeature): Promise<boolean> {
    const ended = await tx
      .update(aiPermissions)
      .set({ withdrawnAt: new Date() })
      .where(
        and(
          eq(aiPermissions.userId, userId),
          eq(aiPermissions.feature, feature),
          isNull(aiPermissions.withdrawnAt),
        ),
      )
      .returning({ id: aiPermissions.id });

    return ended.length > 0;
  }
}

/** One change at a time per person, so two taps can't make two rows. */
async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
}

function isAllowed(row: PermissionRow | undefined, disclosure: AiDisclosure): boolean {
  return Boolean(row && !row.withdrawnAt && row.disclosureVersion === disclosure.version);
}

function toDto(disclosure: AiDisclosure, row: PermissionRow | undefined): AiPermissionDto {
  const { version, ...words } = disclosure;

  return {
    ...words,
    disclosureVersion: version,
    status: !row
      ? 'not_asked'
      : row.withdrawnAt
        ? 'withdrawn'
        : isAllowed(row, disclosure)
          ? 'allowed'
          : 'changed',
    allowedAt: row?.allowedAt ?? null,
  };
}
