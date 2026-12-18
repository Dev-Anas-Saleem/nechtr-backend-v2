import { Injectable } from '@nestjs/common';

import { DatabaseService, type Tx } from '../../database/database.service.js';
import { CatalogService, type FixtureWithBrand } from '../catalog/catalog.service.js';
import type { PhraseMatchesDto } from './bom.dto.js';
import { FixtureMatcher, type MatchResult } from './fixture-matcher.js';
import { toFixtureRef } from './fixture-ref.js';
import { NicknamesService } from './nicknames.service.js';

export interface PhraseMatches {
  phrase: string;
  matches: Array<MatchResult & { fixture: FixtureWithBrand }>;
}

/**
 * Matches phrases against the catalog and the company's nicknames. The whole active catalog is
 * loaded per call; that is a few thousand rows at most and keeps matching in plain code. Move it
 * to a cache when the catalog grows past that.
 */
@Injectable()
export class MatchingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly catalog: CatalogService,
    private readonly nicknames: NicknamesService,
  ) {}

  async match(phrases: string[], limit = 3): Promise<PhraseMatchesDto[]> {
    const results = await this.db.tenant((tx) => this.matchInTx(tx, phrases, limit));

    return results.map((result) => ({
      phrase: result.phrase,
      matches: result.matches.map((match) => ({
        fixture: toFixtureRef(match.fixture),
        score: match.score,
        confidence: match.confidence,
        reason: match.reason,
      })),
    }));
  }

  /** For other services in this module, inside their transaction. */
  async matchInTx(tx: Tx, phrases: string[], limit = 3): Promise<PhraseMatches[]> {
    const fixtures = await this.catalog.listActiveFixtures(tx);
    const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
    const matcher = new FixtureMatcher(fixtures, await this.nicknames.phraseMap(tx));

    return phrases.map((phrase) => ({
      phrase,
      matches: matcher.match(phrase, limit).map((match) => ({
        ...match,
        fixture: byId.get(match.candidate.id)!,
      })),
    }));
  }
}
