import { signIdToken, verifyIdToken } from '../../common/signed-id-token.js';

const PURPOSE = 'nechtr.client-link.v1';

/** The token in a homeowner's link (see signed-id-token.ts), signed with CLIENT_LINK_SECRET. */
export function signClientLinkToken(linkId: string, secret: string): string {
  return signIdToken(PURPOSE, linkId, secret);
}

/** The link id in a well-formed, correctly signed token; otherwise null. */
export function verifyClientLinkToken(token: string, secret: string): string | null {
  return verifyIdToken(PURPOSE, token, secret);
}
