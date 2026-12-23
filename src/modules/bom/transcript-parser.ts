import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { parseTranscriptRules, type ParsedItem } from './transcript-rules.js';

export type ParserName = 'rules' | 'anthropic';

export interface ParsedTranscript {
  items: ParsedItem[];
  /** The parser that produced the items. `rules` also when the LLM call failed. */
  parser: ParserName;
}

/** Splits a spoken parts list into quantities and phrases. */
export abstract class TranscriptParser {
  /** Sends the transcript to an outside AI service, which needs the speaker's permission. */
  abstract readonly external: boolean;

  abstract parse(transcript: string, signal: AbortSignal): Promise<ParsedTranscript>;
}

/** Plain rules, no network: the default, and what tests and local runs use. */
@Injectable()
export class RulesTranscriptParser extends TranscriptParser {
  readonly external = false;

  parse(transcript: string): Promise<ParsedTranscript> {
    return Promise.resolve({ items: parseTranscriptRules(transcript), parser: 'rules' });
  }
}

const ItemsSchema = z.object({
  items: z.array(
    z.object({
      raw: z.string(),
      quantity: z.number().int(),
      phrase: z.string(),
    }),
  ),
});

const INSTRUCTIONS = `You turn what a landscape lighting contractor said on site into a parts list.
Return one item per part they want, in the order they said them:
- quantity: how many, as a whole number (1 when they did not say).
- phrase: the words that name the part, as said, without the quantity or filler. Keep brand,
  model numbers, nicknames, finish, wattage, color temperature and beam angle words.
- raw: the stretch of the transcript the item came from.
Leave out talk that names no part. If they change their mind ("make that eight"), keep only the
final quantity. Do not invent parts or guess catalog names.`;

/**
 * Claude reads the transcript and returns items as structured output. Any failure (network,
 * refusal, bad output) falls back to the rules, so a parse never fails because of the LLM.
 */
@Injectable()
export class AnthropicTranscriptParser extends TranscriptParser {
  readonly external = true;

  private readonly logger = new Logger('VoiceParser');

  private readonly client: Anthropic;

  constructor(@Inject(APP_ENV) private readonly env: Env) {
    super();
    this.client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 });
  }

  async parse(transcript: string, signal: AbortSignal): Promise<ParsedTranscript> {
    try {
      const response = await this.client.messages.parse(
        {
          model: this.env.VOICE_PARSER_MODEL,
          max_tokens: 16000,
          system: INSTRUCTIONS,
          output_config: { effort: 'low', format: zodOutputFormat(ItemsSchema) },
          messages: [{ role: 'user', content: transcript }],
        },
        { signal },
      );

      if (response.stop_reason === 'refusal' || !response.parsed_output) {
        throw new Error(`no parsed output (stop_reason ${response.stop_reason})`);
      }

      const items = response.parsed_output.items
        .map((item) => ({ ...item, phrase: item.phrase.trim() }))
        .filter((item) => item.quantity > 0 && /[a-z]/i.test(item.phrase));

      return { items, parser: 'anthropic' };
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }

      this.logger.warn(`Falling back to rules: ${(error as Error).message}`);

      return { items: parseTranscriptRules(transcript), parser: 'rules' };
    }
  }
}

export const transcriptParserProvider = {
  provide: TranscriptParser,
  inject: [APP_ENV],
  useFactory: (env: Env): TranscriptParser =>
    env.VOICE_PARSER === 'anthropic'
      ? new AnthropicTranscriptParser(env)
      : new RulesTranscriptParser(),
};
