import { createHmac, timingSafeEqual } from 'node:crypto';

/** How long someone has to approve access on CompanyCam's page. */
export const CONNECT_STATE_TTL_MS = 15 * 60_000;

export interface ConnectState {
  companyId: string;
  userId: string;
}

/**
 * The OAuth `state`: which user started connecting which company, and until when. The same
 * signed-in user must bring it back, so nobody can be tricked into connecting their CompanyCam
 * account to someone else's Nechtr company.
 */
export function signConnectState(state: ConnectState, secret: string, now = Date.now()): string {
  const body = `${state.companyId}.${state.userId}.${now + CONNECT_STATE_TTL_MS}`;

  return `${body}.${mac(body, secret).toString('base64url')}`;
}

export function verifyConnectState(
  token: string,
  expected: ConnectState,
  secret: string,
  now = Date.now(),
): boolean {
  const [companyId, userId, expiresAt, signature, ...rest] = token.split('.');

  if (!signature || rest.length > 0) {
    return false;
  }

  const given = Buffer.from(signature, 'base64url');
  const wanted = mac(`${companyId}.${userId}.${expiresAt}`, secret);

  return (
    given.length === wanted.length &&
    timingSafeEqual(given, wanted) &&
    companyId === expected.companyId &&
    userId === expected.userId &&
    Number(expiresAt) > now
  );
}

function mac(body: string, secret: string): Buffer {
  return createHmac('sha256', secret).update('nechtr.companycam-connect.v1').update(body).digest();
}
