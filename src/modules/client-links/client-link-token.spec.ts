import { newId } from '../../common/ids.js';
import { signClientLinkToken, verifyClientLinkToken } from './client-link-token.js';

const SECRET = 'a'.repeat(40);

describe('client link tokens', () => {
  it('round-trips the link id', () => {
    const id = newId();
    const token = signClientLinkToken(id, SECRET);

    expect(token).toMatch(/^[\w-]{22}\.[\w-]{43}$/);
    expect(verifyClientLinkToken(token, SECRET)).toBe(id);
  });

  it('refuses a tampered, re-signed or malformed token', () => {
    const token = signClientLinkToken(newId(), SECRET);
    const [id, sig] = token.split('.') as [string, string];
    const otherId = signClientLinkToken(newId(), SECRET).split('.')[0];

    expect(verifyClientLinkToken(`${otherId}.${sig}`, SECRET)).toBeNull();
    expect(verifyClientLinkToken(token, 'b'.repeat(40))).toBeNull();
    expect(
      verifyClientLinkToken(`${id}.${sig[0] === 'A' ? 'z' : 'A'}${sig.slice(1)}`, SECRET),
    ).toBeNull();
    expect(verifyClientLinkToken('nonsense', SECRET)).toBeNull();
    expect(verifyClientLinkToken('', SECRET)).toBeNull();
  });
});
