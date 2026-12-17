import { AppError } from '../errors/app-error.js';

/**
 * Keyset pagination cursor: the sort timestamp and id of the last row of a page, base64url
 * encoded. Opaque to clients. Pages stay stable while new rows are added.
 */
export interface Cursor {
  at: Date;
  id: string;
}

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string): Cursor {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');

  if (!id || Number.isNaN(at.getTime())) {
    throw AppError.badRequest('invalid_cursor', 'The pagination cursor is not valid');
  }

  return { at, id };
}

/** Splits a `limit + 1` result into a page and the cursor for the next one. */
export function toPage<T>(
  rows: T[],
  limit: number,
  key: (row: T) => { at: Date; id: string },
): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items.at(-1);

  if (rows.length <= limit || !last) {
    return { items, nextCursor: null };
  }

  const { at, id } = key(last);

  return { items, nextCursor: encodeCursor(at, id) };
}

/** Cursor for lists sorted by a text column (a name), then id. */
export function encodeTextCursor(value: string, id: string): string {
  return Buffer.from(JSON.stringify([value, id])).toString('base64url');
}

export function decodeTextCursor(cursor: string): { value: string; id: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));

    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return { value: parsed[0], id: parsed[1] };
    }
  } catch {
    // Fall through to the error below.
  }

  throw AppError.badRequest('invalid_cursor', 'The pagination cursor is not valid');
}
