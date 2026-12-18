import { HttpStatus, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { voiceCaptures, type VoiceItem } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { toJobDto } from '../jobs/jobs.controller.js';
import { JobsService, type JobRow } from '../jobs/jobs.service.js';
import { BomsService, type NewLine } from './boms.service.js';
import { toFixtureRef } from './fixture-ref.js';
import { NicknamesService } from './nicknames.service.js';
import type {
  ApplyVoiceCaptureDto,
  CreateVoiceCaptureDto,
  VoiceAppliedDto,
  VoiceCaptureDto,
  VoiceCaptureRequestedDto,
} from './voice.dto.js';

export type VoiceCaptureRow = typeof voiceCaptures.$inferSelect;

export interface VoiceParsePayload {
  captureId: string;
  projectId: string;
  bomId: string;
}

/**
 * Voice-to-BOM, API side. A transcript is stored and a `bom.voice_parse` job enqueued in the same
 * transaction; the worker's VoiceParseHandler fills in the items. Applying adds the confirmed
 * items as `voice` lines and learns nicknames from the contractor's corrections.
 */
@Injectable()
export class VoiceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
    private readonly boms: BomsService,
    private readonly catalog: CatalogService,
    private readonly nicknames: NicknamesService,
  ) {}

  async request(
    projectId: string,
    bomId: string,
    input: CreateVoiceCaptureDto,
    idempotencyKey?: string,
  ): Promise<VoiceCaptureRequestedDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      await this.boms.requireInTx(tx, projectId, bomId);

      const captureId = newId();
      const job = await this.jobs.enqueue(tx, {
        type: 'bom.voice_parse',
        payload: { captureId, projectId, bomId } satisfies VoiceParsePayload,
        idempotencyKey,
      });

      if (job.payload.captureId !== captureId) {
        // A retried request: return the capture the first one made.
        const [existing] = await tx
          .select()
          .from(voiceCaptures)
          .where(eq(voiceCaptures.jobId, job.id));

        return { capture: await this.toDto(tx, existing!, job), job: toJobDto(job) };
      }

      const [created] = await tx
        .insert(voiceCaptures)
        .values({
          id: captureId,
          companyId,
          projectId,
          bomId,
          transcript: input.transcript,
          jobId: job.id,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'bom.voice_captured',
        targetType: 'voice_capture',
        targetId: captureId,
        projectId,
        metadata: { bomId, jobId: job.id, characters: input.transcript.length },
      });

      return { capture: await this.toDto(tx, created!, job), job: toJobDto(job) };
    });
  }

  async list(projectId: string, bomId: string): Promise<VoiceCaptureDto[]> {
    return this.db.tenant(async (tx) => {
      await this.boms.requireInTx(tx, projectId, bomId);

      const rows = await tx
        .select()
        .from(voiceCaptures)
        .where(eq(voiceCaptures.bomId, bomId))
        .orderBy(desc(voiceCaptures.createdAt), desc(voiceCaptures.id))
        .limit(50);
      const jobs = await this.jobs.findMany(
        tx,
        rows.flatMap((row) => (row.jobId ? [row.jobId] : [])),
      );

      return Promise.all(rows.map((row) => this.toDto(tx, row, jobs.get(row.jobId ?? ''))));
    });
  }

  async get(projectId: string, bomId: string, captureId: string): Promise<VoiceCaptureDto> {
    return this.db.tenant(async (tx) => {
      const row = await this.requireCapture(tx, projectId, bomId, captureId);
      const jobs = await this.jobs.findMany(tx, row.jobId ? [row.jobId] : []);

      return this.toDto(tx, row, jobs.get(row.jobId ?? ''));
    });
  }

  async apply(
    projectId: string,
    bomId: string,
    captureId: string,
    input: ApplyVoiceCaptureDto,
  ): Promise<VoiceAppliedDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const bom = await this.boms.requireInTx(tx, projectId, bomId, true);
      const capture = await this.requireCapture(tx, projectId, bomId, captureId, true);

      if (capture.status !== 'ready') {
        throw AppError.conflict(
          capture.status === 'applied' ? 'voice_already_applied' : 'voice_not_ready',
          capture.status === 'applied'
            ? 'This spoken list was already added to the BOM'
            : 'This spoken list is still being read. Try again in a moment.',
        );
      }

      const byIndex = new Map(capture.items.map((item) => [item.index, item]));
      const lines: NewLine[] = [];
      const corrections: Array<{ phrase: string; fixtureId: string }> = [];

      for (const choice of input.items) {
        const item = byIndex.get(choice.index);

        if (!item || Boolean(choice.fixtureId) === Boolean(choice.accessoryId)) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'voice_item_invalid',
            'Each item needs a known index and exactly one of fixtureId or accessoryId',
            { index: choice.index },
          );
        }

        lines.push({
          fixtureId: choice.fixtureId,
          accessoryId: choice.accessoryId,
          quantity: choice.quantity,
          source: 'voice',
          notes: `Said: "${item.raw}"`,
        });

        if (choice.fixtureId && needsNickname(item, choice.fixtureId)) {
          corrections.push({ phrase: item.phrase, fixtureId: choice.fixtureId });
        }
      }

      await this.boms.addLinesInTx(tx, bom, lines);

      const learned: string[] = [];

      for (const correction of corrections) {
        const phrase = await this.nicknames.learnInTx(tx, correction.phrase, correction.fixtureId);

        if (phrase) {
          learned.push(phrase);
        }
      }

      await tx
        .update(voiceCaptures)
        .set({
          status: 'applied',
          appliedAt: new Date(),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${voiceCaptures.version} + 1`,
        })
        .where(eq(voiceCaptures.id, captureId));
      await this.audit.record(tx, {
        action: 'bom.voice_applied',
        targetType: 'voice_capture',
        targetId: captureId,
        projectId,
        metadata: { bomId, lines: lines.length, learnedNicknames: learned },
      });

      return { bom: await this.boms.toDto(tx, bom), learnedNicknames: learned };
    });
  }

  private async requireCapture(
    tx: Tx,
    projectId: string,
    bomId: string,
    captureId: string,
    forUpdate = false,
  ): Promise<VoiceCaptureRow> {
    await this.boms.requireInTx(tx, projectId, bomId);

    const query = tx
      .select()
      .from(voiceCaptures)
      .where(and(eq(voiceCaptures.id, captureId), eq(voiceCaptures.bomId, bomId)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('voice_capture');
    }

    return row;
  }

  private async toDto(tx: Tx, row: VoiceCaptureRow, job?: JobRow): Promise<VoiceCaptureDto> {
    const fixtures = await this.catalog.findFixtures(
      tx,
      row.items.flatMap((item) => item.matches.map((match) => match.fixtureId)),
    );
    // The job can fail after its attempts or by the sweeper; the capture then never left parsing.
    const status = row.status === 'parsing' && job?.status === 'failed' ? 'failed' : row.status;

    return {
      id: row.id,
      bomId: row.bomId,
      transcript: row.transcript,
      status,
      parser: row.parser,
      items: row.items.map((item) => ({
        index: item.index,
        raw: item.raw,
        quantity: item.quantity,
        phrase: item.phrase,
        matches: item.matches.flatMap((match) => {
          const fixture = fixtures.get(match.fixtureId);

          return fixture
            ? [
                {
                  fixture: toFixtureRef(fixture),
                  score: match.score,
                  confidence: match.confidence,
                  reason: match.reason,
                },
              ]
            : [];
        }),
      })),
      jobId: row.jobId,
      appliedAt: row.appliedAt,
    };
  }
}

/**
 * The contractor picked something other than a confident top match, so the words they used are
 * worth remembering for this company.
 */
export function needsNickname(item: VoiceItem, fixtureId: string): boolean {
  const [top] = item.matches;

  return !top || top.fixtureId !== fixtureId || top.confidence !== 'high';
}
