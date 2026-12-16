import { isDeepStrictEqual } from 'node:util';

import type { AuditChanges } from '../../database/schema/audit.js';

/** Fields never written to the audit log, either noise or values that must not be copied. */
const IGNORED_FIELDS = new Set(['updatedAt', 'updatedBy', 'version', 'createdAt', 'createdBy']);

/**
 * Field-level diff between two snapshots of a record: `{ field: { from, to } }` for every field
 * that changed. A missing `before` means the record was created; a missing `after`, deleted.
 */
export function diffChanges(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): AuditChanges {
  const changes: AuditChanges = {};
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);

  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) {
      continue;
    }

    const from = before?.[key] ?? null;
    const to = after?.[key] ?? null;

    if (!isDeepStrictEqual(from, to)) {
      changes[key] = { from, to };
    }
  }

  return changes;
}
