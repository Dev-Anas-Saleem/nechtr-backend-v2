import { signClientLinkToken } from '../client-links/client-link-token.js';
import { signDeletionToken, verifyDeletionToken } from './deletion-token.js';

describe('account deletion token', () => {
  const secret = 'a-secret-that-is-at-least-32-characters';
  const userId = '01a27f32-b979-7209-a33f-1441e0ca54eb';
  const now = new Date('2026-12-22T12:00:00Z');
  const later = new Date('2026-12-22T13:00:00Z');

  it('gives back the user id until it expires', () => {
    const token = signDeletionToken(userId, later, secret);

    expect(verifyDeletionToken(token, secret, now)).toBe(userId);
    expect(verifyDeletionToken(token, secret, later)).toBeNull();
  });

  it('refuses another secret, a changed user or expiry, and other tokens', () => {
    const token = signDeletionToken(userId, later, secret);
    const [, expiry, signature] = token.split('.');
    const other = '01a27f32-b979-7209-a33f-1441e0ca54ec';

    expect(verifyDeletionToken(token, `${secret}!`, now)).toBeNull();
    expect(verifyDeletionToken(`${other}.${expiry}.${signature}`, secret, now)).toBeNull();
    expect(verifyDeletionToken(`${userId}.zzzzzz.${signature}`, secret, now)).toBeNull();
    expect(verifyDeletionToken(signClientLinkToken(userId, secret), secret, now)).toBeNull();
    expect(verifyDeletionToken('', secret, now)).toBeNull();
  });
});
