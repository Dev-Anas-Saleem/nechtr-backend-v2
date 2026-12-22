import { toPhoto, toProject } from './api/http-companycam-api.js';
import { photoTypeOf } from './api/photo-type.js';
import { CONNECT_STATE_TTL_MS, signConnectState, verifyConnectState } from './connect-state.js';
import { signCompanyCamWebhook, verifyCompanyCamWebhook } from './webhook-signature.js';

describe('CompanyCam connect state', () => {
  const who = { companyId: 'c-1', userId: 'u-1' };
  const token = signConnectState(who, 'secret', 1_000);

  it('accepts the same user and company in time', () => {
    expect(verifyConnectState(token, who, 'secret', 2_000)).toBe(true);
  });

  it('refuses someone else, a late return and a changed state', () => {
    expect(verifyConnectState(token, { ...who, userId: 'u-2' }, 'secret', 2_000)).toBe(false);
    expect(verifyConnectState(token, { ...who, companyId: 'c-2' }, 'secret', 2_000)).toBe(false);
    expect(verifyConnectState(token, who, 'secret', 1_000 + CONNECT_STATE_TTL_MS)).toBe(false);
    expect(verifyConnectState(token, who, 'other', 2_000)).toBe(false);
    expect(
      verifyConnectState(token.replace('u-1', 'u-2'), { ...who, userId: 'u-2' }, 'secret', 2_000),
    ).toBe(false);
    expect(verifyConnectState('nonsense', who, 'secret', 2_000)).toBe(false);
  });
});

describe('CompanyCam webhook signature', () => {
  it('matches Base64(HMAC-SHA1(token, body))', () => {
    const body = Buffer.from('The quick brown fox jumps over the lazy dog');

    // The well-known HMAC-SHA1 test value for key "key".
    const known = Buffer.from('de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9', 'hex').toString('base64');

    expect(signCompanyCamWebhook(body, 'key')).toBe(known);
    expect(verifyCompanyCamWebhook(body, known, 'key')).toBe(true);
    expect(verifyCompanyCamWebhook(body, known, 'other')).toBe(false);
    expect(verifyCompanyCamWebhook(body, 'short', 'key')).toBe(false);
  });
});

describe('CompanyCam records', () => {
  it('reads a project, naming it by its address when it has no name', () => {
    expect(
      toProject({ id: 7, name: '', address: { street_address_1: '1 Main St', city: 'Lincoln' } }),
    ).toEqual({
      id: '7',
      name: '1 Main St, Lincoln',
      address: '1 Main St, Lincoln',
      photoCount: null,
      url: null,
      archived: false,
    });
  });

  it('offers the original before the web version and leaves out thumbnails', () => {
    const photo = toPhoto({
      id: '9',
      status: 'active',
      processing_status: 'processed',
      uris: [
        { type: 'thumbnail', url: 'https://x/t.jpg' },
        { type: 'web', url: 'https://x/w.jpg' },
        { type: 'original', uri: 'https://x/o.jpg' },
      ],
      captured_at: '2026-12-20T16:00:00.000Z',
    });

    expect(photo).toMatchObject({ usable: true, urls: ['https://x/o.jpg', 'https://x/w.jpg'] });
    expect(photo.capturedAt?.toISOString()).toBe('2026-12-20T16:00:00.000Z');
    expect(toPhoto({ id: '9', status: 'deleted' }).usable).toBe(false);
    expect(toPhoto({ id: '9', processing_status: 'processing' }).usable).toBe(false);
  });

  it('tells photo types by their bytes', () => {
    expect(photoTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe1]))).toBe('image/jpeg');
    expect(photoTypeOf(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(photoTypeOf(Buffer.from('\0\0\0\x18ftypheic', 'latin1'))).toBeNull();
    expect(photoTypeOf(Buffer.alloc(0))).toBeNull();
  });
});
