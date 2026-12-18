import { compactCode, normalizePhrase } from './phrase.js';

describe('normalizePhrase', () => {
  it.each([
    ['Brass Bullets, 4 Watt', 'brass bullet 4w'],
    ['2700 Kelvin  path-lights', '2700k path light'],
    ['60° spot', '60deg spot'],
    ['12 volt transformer', '12v transformer'],
    ['50 ft of wire', '50ft of wire'],
    ['4.5W well lights', '4.5w well light'],
    ["contractor's switches", 'contractor switch'],
    ['Pôle lamps & boxes', 'pole lamp and box'],
    ['batteries', 'battery'],
    ['glass bus', 'glass bus'],
    ['end.', 'end'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhrase(input)).toBe(expected);
  });
});

describe('compactCode', () => {
  it('keeps only letters and digits', () => {
    expect(compactCode('LR-PATH 200')).toBe('lrpath200');
  });
});
