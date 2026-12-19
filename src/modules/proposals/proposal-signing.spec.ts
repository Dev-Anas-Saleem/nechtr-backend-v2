import { consentText, parseSignature } from './proposal-signing.service.js';

const PNG_1X1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('parseSignature', () => {
  it('accepts a PNG data URL', () => {
    expect(parseSignature(PNG_1X1).subarray(1, 4).toString()).toBe('PNG');
  });

  it('refuses anything that is not a small PNG', () => {
    for (const bad of [
      'data:image/jpeg;base64,/9j/4AAQ',
      'data:image/png;base64,AAAA',
      'not a data url',
      `data:image/png;base64,${Buffer.concat([
        Buffer.from(PNG_1X1.split(',')[1]!, 'base64'),
        Buffer.alloc(70 * 1024),
      ]).toString('base64')}`,
    ]) {
      expect(() => parseSignature(bad)).toThrow(/PNG data URL/);
    }
  });
});

describe('consentText', () => {
  it('names the company and says the signature counts like paper', () => {
    const text = consentText('Glow Lighting');

    expect(text).toContain('sign this proposal electronically');
    expect(text).toContain('same as signing on paper');
    expect(text).toContain('ask Glow Lighting for a paper copy');
  });
});
