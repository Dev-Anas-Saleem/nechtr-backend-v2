import type { warrantyClaims } from '../../database/schema/index.js';
import type { WarrantyClaimDto } from './assets.dto.js';

export type WarrantyClaimRow = typeof warrantyClaims.$inferSelect;

export function toClaimDto(row: WarrantyClaimRow, assetName: string): WarrantyClaimDto {
  return {
    id: row.id,
    assetId: row.assetId,
    assetName,
    propertyId: row.propertyId,
    visitId: row.visitId,
    cover: row.cover,
    issue: row.issue,
    status: row.status,
    inWarranty: row.inWarranty,
    manufacturerRef: row.manufacturerRef,
    decisionNotes: row.decisionNotes,
    resolution: row.resolution,
    resolutionNotes: row.resolutionNotes,
    replacementAssetId: row.replacementAssetId,
    submittedAt: row.submittedAt,
    decidedAt: row.decidedAt,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    version: row.version,
  };
}
