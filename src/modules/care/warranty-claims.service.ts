import { HttpStatus, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  installedAssets,
  warrantyClaims,
  type WarrantyClaimStatus,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  CreateWarrantyClaimDto,
  DecideWarrantyClaimDto,
  ResolveWarrantyClaimDto,
  SubmitWarrantyClaimDto,
  WarrantyClaimDto,
  WarrantyClaimQueryDto,
} from './assets.dto.js';
import { AssetsService } from './assets.service.js';
import { warrantyState } from './care-dates.js';
import { ServiceVisitsService } from './service-visits.service.js';
import { toClaimDto, type WarrantyClaimRow } from './warranty-claim.mapper.js';

const MAX_LIST = 500;

/**
 * Warranty claims on installed assets: reported by the crew or the office, sent to the
 * manufacturer for product claims, decided, then resolved (often by replacing the asset, which
 * updates the register). Whether the warranty was still running is recorded when the claim is
 * made.
 */
@Injectable()
export class WarrantyClaimsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly assets: AssetsService,
    private readonly visits: ServiceVisitsService,
  ) {}

  async create(assetId: string, input: CreateWarrantyClaimDto): Promise<WarrantyClaimDto> {
    return this.db.tenant(async (tx) => {
      const id = input.id ?? newId();
      const asset = await this.assets.requireInTx(tx, assetId);
      const [replay] = await tx.select().from(warrantyClaims).where(eq(warrantyClaims.id, id));

      if (replay) {
        if (replay.assetId !== assetId) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return toClaimDto(replay, asset.name);
      }

      if (asset.status !== 'active') {
        throw AppError.conflict('asset_not_active', `This asset was already ${asset.status}`);
      }

      const visit = input.visitId
        ? await this.visits.requireWorkableInTx(tx, input.visitId, asset.propertyId)
        : null;
      const clock = await this.assets.clockInTx(tx);
      const endsOn =
        input.cover === 'product' ? asset.productWarrantyEndsOn : asset.laborWarrantyEndsOn;
      const { state } = warrantyState(endsOn, clock.today, clock.soonDays);
      const userId = this.context.requireActor().userId;
      const [created] = await tx
        .insert(warrantyClaims)
        .values({
          id,
          companyId: asset.companyId,
          assetId,
          propertyId: asset.propertyId,
          visitId: visit?.id ?? null,
          cover: input.cover,
          issue: input.issue,
          inWarranty: state === 'active' || state === 'ending_soon',
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'warranty_claim.created',
        targetType: 'warranty_claim',
        targetId: id,
        projectId: asset.projectId,
        after: pickAudited(created!),
        metadata: { assetId, visitId: visit?.id ?? null },
      });

      return toClaimDto(created!, asset.name);
    });
  }

  /** Sent to the manufacturer (or the claim is with whoever decides it). */
  async submit(id: string, input: SubmitWarrantyClaimDto): Promise<WarrantyClaimDto> {
    return this.transition(id, ['open'], 'submitted', () => ({
      manufacturerRef: input.manufacturerRef ?? null,
      submittedAt: new Date(),
    }));
  }

  async decide(id: string, input: DecideWarrantyClaimDto): Promise<WarrantyClaimDto> {
    return this.transition(
      id,
      ['open', 'submitted'],
      input.approved ? 'approved' : 'denied',
      () => ({
        decisionNotes: input.notes ?? null,
        decidedAt: new Date(),
      }),
    );
  }

  /**
   * Closes the claim. Resolving by replacing records the new asset in the register (or links the
   * replacement the crew already made on a visit).
   */
  async resolve(id: string, input: ResolveWarrantyClaimDto): Promise<WarrantyClaimDto> {
    return this.db.tenant(async (tx) => {
      const claim = await this.requireInTx(tx, id, true);
      const asset = await this.assets.requireInTx(tx, claim.assetId, true);

      requireStatus(claim, ['open', 'submitted', 'approved']);

      let replacementAssetId: string | null = null;

      if (input.replacement) {
        if (input.resolution !== 'replaced') {
          throw unprocessable(
            'replacement_not_expected',
            'Only a claim resolved by replacing takes a replacement',
          );
        }

        replacementAssetId = (
          await this.assets.replaceInTx(tx, asset, {
            id: input.replacement.id,
            fixtureId: input.replacement.fixtureId,
            accessoryId: input.replacement.accessoryId,
            name: input.replacement.name,
            serialNumber: input.replacement.serialNumber,
            replacedOn: input.replacement.replacedOn,
            laborWarranty: input.replacement.laborWarranty,
            reason: claim.issue,
          })
        ).id;
      } else if (input.resolution === 'replaced') {
        if (!asset.replacedById) {
          throw unprocessable(
            'replacement_required',
            'Say what replaced it, or replace the asset on a service visit first',
          );
        }

        replacementAssetId = asset.replacedById;
      }

      const [after] = await tx
        .update(warrantyClaims)
        .set({
          status: 'resolved',
          resolution: input.resolution,
          resolutionNotes: input.notes ?? null,
          replacementAssetId,
          resolvedAt: new Date(),
          ...this.touched(),
        })
        .where(eq(warrantyClaims.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'warranty_claim.resolved',
        targetType: 'warranty_claim',
        targetId: id,
        projectId: asset.projectId,
        before: pickAudited(claim),
        after: pickAudited(after!),
      });

      return toClaimDto(after!, asset.name);
    });
  }

  async list(query: WarrantyClaimQueryDto): Promise<WarrantyClaimDto[]> {
    return this.db.tenant(async (tx) => {
      const filters: SQL[] = [];

      if (query.status) {
        filters.push(eq(warrantyClaims.status, query.status));
      }

      if (query.propertyId) {
        filters.push(eq(warrantyClaims.propertyId, query.propertyId));
      }

      const rows = await tx
        .select()
        .from(warrantyClaims)
        .where(filters.length ? and(...filters) : undefined)
        .orderBy(desc(warrantyClaims.createdAt), desc(warrantyClaims.id))
        .limit(MAX_LIST);

      return this.toDtos(tx, rows);
    });
  }

  async get(id: string): Promise<WarrantyClaimDto> {
    return this.db.tenant(
      async (tx) => (await this.toDtos(tx, [await this.requireInTx(tx, id)]))[0]!,
    );
  }

  // ---- Internals ----

  private async transition(
    id: string,
    from: WarrantyClaimStatus[],
    to: WarrantyClaimStatus,
    values: () => Partial<WarrantyClaimRow>,
  ): Promise<WarrantyClaimDto> {
    return this.db.tenant(async (tx) => {
      const claim = await this.requireInTx(tx, id, true);

      requireStatus(claim, from);

      const [after] = await tx
        .update(warrantyClaims)
        .set({ ...values(), status: to, ...this.touched() })
        .where(eq(warrantyClaims.id, id))
        .returning();
      const asset = await this.assets.requireInTx(tx, claim.assetId);

      await this.audit.record(tx, {
        action: `warranty_claim.${to}`,
        targetType: 'warranty_claim',
        targetId: id,
        projectId: asset.projectId,
        before: pickAudited(claim),
        after: pickAudited(after!),
      });

      return toClaimDto(after!, asset.name);
    });
  }

  private async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<WarrantyClaimRow> {
    const query = tx.select().from(warrantyClaims).where(eq(warrantyClaims.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('warranty_claim');
    }

    return row;
  }

  private async toDtos(tx: Tx, rows: WarrantyClaimRow[]): Promise<WarrantyClaimDto[]> {
    const ids = [...new Set(rows.map((row) => row.assetId))];
    const names = new Map(
      ids.length
        ? (
            await tx
              .select({ id: installedAssets.id, name: installedAssets.name })
              .from(installedAssets)
              .where(inArray(installedAssets.id, ids))
          ).map((row) => [row.id, row.name])
        : [],
    );

    return rows.map((row) => toClaimDto(row, names.get(row.assetId) ?? 'Asset'));
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.actor?.userId ?? null,
      version: sql`${warrantyClaims.version} + 1`,
    };
  }
}

function requireStatus(claim: WarrantyClaimRow, allowed: WarrantyClaimStatus[]): void {
  if (!allowed.includes(claim.status)) {
    throw AppError.conflict('claim_status', `This claim is ${claim.status}`, {
      status: claim.status,
    });
  }
}

function unprocessable(code: string, message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
}

function pickAudited(row: WarrantyClaimRow): Record<string, unknown> {
  return {
    cover: row.cover,
    issue: row.issue,
    status: row.status,
    inWarranty: row.inWarranty,
    manufacturerRef: row.manufacturerRef,
    decisionNotes: row.decisionNotes,
    resolution: row.resolution,
    resolutionNotes: row.resolutionNotes,
    replacementAssetId: row.replacementAssetId,
  };
}
