import { createHmac, timingSafeEqual } from 'node:crypto';

/** CompanyCam signs the raw body: Base64(HMAC-SHA1(webhook token, body)). */
export function signCompanyCamWebhook(rawBody: Buffer | string, token: string): string {
  return createHmac('sha1', token).update(rawBody).digest('base64');
}

export function verifyCompanyCamWebhook(
  rawBody: Buffer,
  signature: string,
  token: string,
): boolean {
  const expected = Buffer.from(signCompanyCamWebhook(rawBody, token));
  const given = Buffer.from(signature);

  return expected.length === given.length && timingSafeEqual(expected, given);
}
