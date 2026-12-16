import { AppError } from '../errors/app-error.js';
import {
  decodeCursor,
  decodeTextCursor,
  encodeCursor,
  encodeTextCursor,
  toPage,
} from './cursor.js';

describe('cursor', () => {
  it('round-trips a timestamp and id', () => {
    const at = new Date('2026-12-16T10:00:00.123Z');
    const cursor = encodeCursor(at, 'abc');

    expect(decodeCursor(cursor)).toEqual({ at, id: 'abc' });
  });

  it('refuses a malformed cursor', () => {
    expect(() => decodeCursor('not-a-cursor')).toThrow(AppError);
  });

  it('returns a next cursor only when there are more rows', () => {
    const at = new Date('2026-12-16T10:00:00Z');
    const rows = [1, 2, 3].map((n) => ({ id: String(n), at }));

    expect(toPage(rows, 3, (r) => r).nextCursor).toBeNull();

    const page = toPage(rows, 2, (r) => r);

    expect(page.items).toHaveLength(2);
    expect(decodeCursor(page.nextCursor!)).toEqual({ at, id: '2' });
  });

  it('round-trips a text key, including separators', () => {
    const cursor = encodeTextCursor('Spot | 12V', 'id-1');

    expect(decodeTextCursor(cursor)).toEqual({ value: 'Spot | 12V', id: 'id-1' });
    expect(() => decodeTextCursor('bm9wZQ')).toThrow(AppError);
  });
});
