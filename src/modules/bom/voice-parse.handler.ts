import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { voiceCaptures, type VoiceItem } from '../../database/schema/index.js';
import { AiPermissionsService } from '../ai-permissions/ai-permissions.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import { MatchingService } from './matching.service.js';
import { RulesTranscriptParser, TranscriptParser } from './transcript-parser.js';
import type { VoiceParsePayload } from './voice.service.js';

/**
 * Splits a spoken parts list into items and matches each to the catalog and the company's
 * nicknames. Safe to retry: it only writes the capture's items, and skips a capture that is past
 * parsing. Without the speaker's permission to use an outside AI service, the plain rules read the
 * list instead, so voice lists work either way.
 */
@Injectable()
@JobHandlerFor('bom.voice_parse')
export class VoiceParseHandler implements JobHandler<VoiceParsePayload> {
  private readonly rules = new RulesTranscriptParser();

  constructor(
    private readonly parser: TranscriptParser,
    private readonly matching: MatchingService,
    private readonly aiPermissions: AiPermissionsService,
  ) {}

  async handle(ctx: JobContext<VoiceParsePayload>): Promise<Record<string, unknown>> {
    const { captureId } = ctx.job.payload;
    const [capture] = await ctx.tenant((tx) =>
      tx.select().from(voiceCaptures).where(eq(voiceCaptures.id, captureId)),
    );

    if (!capture) {
      throw new PermanentJobError('voice_capture_not_found', 'The BOM was deleted');
    }

    if (capture.status !== 'parsing') {
      return { captureId, items: capture.items.length, skipped: true };
    }

    const mayUseParser =
      !this.parser.external ||
      (await ctx.tenant((tx) =>
        this.aiPermissions.isAllowedInTx(tx, capture.createdBy, 'voice_list'),
      ));
    const parsed = await (mayUseParser ? this.parser : this.rules).parse(
      capture.transcript,
      ctx.signal,
    );

    return ctx.tenant(async (tx) => {
      const results = await this.matching.matchInTx(
        tx,
        parsed.items.map((item) => item.phrase),
      );
      const items: VoiceItem[] = parsed.items.map((item, index) => ({
        index,
        raw: item.raw,
        quantity: item.quantity,
        phrase: item.phrase,
        matches: results[index]!.matches.map((match) => ({
          fixtureId: match.fixture.id,
          score: match.score,
          confidence: match.confidence,
          reason: match.reason,
        })),
      }));

      await tx
        .update(voiceCaptures)
        .set({ status: 'ready', parser: parsed.parser, items, updatedAt: new Date() })
        .where(eq(voiceCaptures.id, captureId));

      return {
        captureId,
        parser: parsed.parser,
        items: items.length,
        matched: items.filter((item) => item.matches[0]?.confidence === 'high').length,
      };
    });
  }
}
