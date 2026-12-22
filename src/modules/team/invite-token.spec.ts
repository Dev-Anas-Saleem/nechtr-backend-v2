import { signClientLinkToken, verifyClientLinkToken } from '../client-links/client-link-token.js';
import { signInviteToken, verifyInviteToken } from './invite-token.js';

const secret = 'a-test-secret-that-is-long-enough-to-use';
const id = '01a27f32-b979-7209-a33f-1441e0ca54eb';

describe('invite tokens', () => {
  it('opens with the secret that signed it, and no other', () => {
    const token = signInviteToken(id, secret);

    expect(verifyInviteToken(token, secret)).toBe(id);
    expect(verifyInviteToken(token, `${secret}-other`)).toBeNull();
    expect(verifyInviteToken(`x${token.slice(1)}`, secret)).toBeNull();
    expect(verifyInviteToken('nonsense', secret)).toBeNull();
  });

  it("never passes for a homeowner's link, or the other way around", () => {
    expect(verifyClientLinkToken(signInviteToken(id, secret), secret)).toBeNull();
    expect(verifyInviteToken(signClientLinkToken(id, secret), secret)).toBeNull();
  });
});
