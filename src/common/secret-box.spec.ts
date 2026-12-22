import { SecretBox } from './secret-box.js';

describe('SecretBox', () => {
  const box = new SecretBox('a'.repeat(32));

  it('opens what it sealed, and never seals the same way twice', () => {
    const sealed = box.seal('token-123', 'row-1');

    expect(sealed).not.toContain('token-123');
    expect(box.seal('token-123', 'row-1')).not.toBe(sealed);
    expect(box.open(sealed, 'row-1')).toBe('token-123');
  });

  it('refuses another context, another secret and altered values', () => {
    const sealed = box.seal('token-123', 'row-1');
    const parts = sealed.split('.');

    parts[3] = Buffer.from('other-123').toString('base64url');

    expect(() => box.open(sealed, 'row-2')).toThrow('unable to authenticate data');
    expect(() => new SecretBox('b'.repeat(32)).open(sealed, 'row-1')).toThrow(
      'unable to authenticate data',
    );
    expect(() => box.open(parts.join('.'), 'row-1')).toThrow('unable to authenticate data');
    expect(() => box.open('token-123', 'row-1')).toThrow('Not a sealed secret');
  });
});
