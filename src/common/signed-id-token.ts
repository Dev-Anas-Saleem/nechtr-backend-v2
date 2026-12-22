import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Tokens for links sent to people outside the app: `<row id>.<signature>`, both base64url. The
 * signature is an HMAC-SHA256 of the id, so a token can't be guessed or altered, and the
 * database never stores anything that opens a link. Expiry and revocation live on the row.
 *
 * `purpose` is part of the signature, so a token made for one kind of link never opens another.
 */
export function signIdToken(purpose: string, rowId: string, secret: string): string {
  const id = Buffer.from(rowId.replace(/-/g, ''), 'hex');

  return `${id.toString('base64url')}.${mac(purpose, id, secret).toString('base64url')}`;
}

/** The row id in a well-formed, correctly signed token; otherwise null. */
export function verifyIdToken(purpose: string, token: string, secret: string): string | null {
  const match = /^([\w-]{22})\.([\w-]{43})$/.exec(token);

  if (!match) {
    return null;
  }

  const id = Buffer.from(match[1]!, 'base64url');
  const given = Buffer.from(match[2]!, 'base64url');
  const expected = mac(purpose, id, secret);

  if (id.length !== 16 || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  const hex = id.toString('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function mac(purpose: string, id: Buffer, secret: string): Buffer {
  return createHmac('sha256', secret).update(purpose).update(id).digest();
}
