import { signIdToken, verifyIdToken } from '../../common/signed-id-token.js';

const PURPOSE = 'nechtr.team-invite.v1';

/** The token in a team invite's link (see signed-id-token.ts), signed with CLIENT_LINK_SECRET. */
export function signInviteToken(inviteId: string, secret: string): string {
  return signIdToken(PURPOSE, inviteId, secret);
}

/** The invite id in a well-formed, correctly signed token; otherwise null. */
export function verifyInviteToken(token: string, secret: string): string | null {
  return verifyIdToken(PURPOSE, token, secret);
}
