import { DevTokenVerifier } from './token-verifier.js';

describe('DevTokenVerifier', () => {
  const verifier = new DevTokenVerifier();

  it('accepts dev:<uid>:<email>', async () => {
    await expect(verifier.verify('dev:abc:sara@example.com')).resolves.toEqual({
      uid: 'abc',
      email: 'sara@example.com',
      name: null,
    });
  });

  it('accepts dev:<uid>', async () => {
    await expect(verifier.verify('dev:abc')).resolves.toMatchObject({ uid: 'abc', email: null });
  });

  it('rejects anything else', async () => {
    await expect(verifier.verify('eyJhbGciOi...')).rejects.toMatchObject({ code: 'invalid_token' });
    await expect(verifier.verify('dev:')).rejects.toMatchObject({ code: 'invalid_token' });
  });
});
