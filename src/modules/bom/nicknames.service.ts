import { HttpStatus, Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { normalizePhrase } from '../../common/phrase.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companyNicknames } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService, type FixtureWithBrand } from '../catalog/catalog.service.js';
import type { CreateNicknameDto, NicknameDto } from './bom.dto.js';
import { toFixtureRef } from './fixture-ref.js';

type NicknameRow = typeof companyNicknames.$inferSelect;

/**
 * A company's own names for catalog fixtures. Added by hand, or learned when a contractor corrects
 * a voice match. Matching checks them before anything else.
 */
@Injectable()
export class NicknamesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly catalog: CatalogService,
  ) {}

  async list(): Promise<NicknameDto[]> {
    return this.db.tenant(async (tx) => {
      const rows = await tx.select().from(companyNicknames).orderBy(asc(companyNicknames.phrase));

      return this.withFixtures(tx, rows);
    });
  }

  async create(input: CreateNicknameDto): Promise<NicknameDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const phrase = requirePhrase(input.phrase);

    return this.db.tenant(async (tx) => {
      await this.catalog.requireActiveFixtures(tx, [input.fixtureId]);

      const [existing] = await tx
        .select()
        .from(companyNicknames)
        .where(eq(companyNicknames.phrase, phrase));

      if (existing) {
        if (existing.id === id && existing.fixtureId === input.fixtureId) {
          const [replay] = await this.withFixtures(tx, [existing]);

          return replay!;
        }

        const [current] = await this.withFixtures(tx, [existing]);

        throw AppError.conflict('nickname_exists', `"${phrase}" already names a fixture`, {
          current,
        });
      }

      const [created] = await tx
        .insert(companyNicknames)
        .values({
          id,
          companyId,
          phrase,
          fixtureId: input.fixtureId,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: companyNicknames.id })
        .returning();

      if (!created) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      await this.audit.record(tx, {
        action: 'nickname.created',
        targetType: 'nickname',
        targetId: id,
        after: { phrase, fixtureId: input.fixtureId },
      });

      const [dto] = await this.withFixtures(tx, [created]);

      return dto!;
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const [before] = await tx
        .delete(companyNicknames)
        .where(eq(companyNicknames.id, id))
        .returning();

      if (!before) {
        throw AppError.notFound('nickname');
      }

      await this.audit.record(tx, {
        action: 'nickname.deleted',
        targetType: 'nickname',
        targetId: id,
        before: { phrase: before.phrase, fixtureId: before.fixtureId },
      });
    });
  }

  /**
   * For voice corrections: makes `phrase` name `fixtureId` for the company, adding the nickname
   * or pointing an existing one at the new fixture. Returns the normalized phrase when something
   * changed, null when it already named that fixture or normalizes to nothing.
   */
  async learnInTx(tx: Tx, text: string, fixtureId: string): Promise<string | null> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const phrase = normalizePhrase(text);

    if (phrase.length === 0) {
      return null;
    }

    const [existing] = await tx
      .select()
      .from(companyNicknames)
      .where(eq(companyNicknames.phrase, phrase))
      .for('update');

    if (existing?.fixtureId === fixtureId) {
      return null;
    }

    if (existing) {
      await tx
        .update(companyNicknames)
        .set({
          fixtureId,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${companyNicknames.version} + 1`,
        })
        .where(eq(companyNicknames.id, existing.id));
    }

    const id = existing?.id ?? newId();

    if (!existing) {
      await tx.insert(companyNicknames).values({
        id,
        companyId,
        phrase,
        fixtureId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      });
    }

    await this.audit.record(tx, {
      action: 'nickname.learned',
      targetType: 'nickname',
      targetId: id,
      before: existing ? { phrase, fixtureId: existing.fixtureId } : null,
      after: { phrase, fixtureId },
      metadata: { from: 'voice' },
    });

    return phrase;
  }

  /** Normalized phrase → fixture id, for the matcher. */
  async phraseMap(tx: Tx): Promise<Map<string, string>> {
    const rows = await tx
      .select({ phrase: companyNicknames.phrase, fixtureId: companyNicknames.fixtureId })
      .from(companyNicknames);

    return new Map(rows.map((row) => [row.phrase, row.fixtureId]));
  }

  private async withFixtures(tx: Tx, rows: NicknameRow[]): Promise<NicknameDto[]> {
    const fixtures = await this.catalog.findFixtures(
      tx,
      rows.map((row) => row.fixtureId),
    );

    return rows.map((row) => toNicknameDto(row, fixtures.get(row.fixtureId)!));
  }
}

function requirePhrase(text: string): string {
  const phrase = normalizePhrase(text);

  if (phrase.length === 0) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'phrase_empty',
      'A nickname needs at least one letter or number',
    );
  }

  return phrase;
}

function toNicknameDto(row: NicknameRow, fixture: FixtureWithBrand): NicknameDto {
  return {
    id: row.id,
    phrase: row.phrase,
    fixture: toFixtureRef(fixture),
    createdAt: row.createdAt,
    version: row.version,
  };
}
