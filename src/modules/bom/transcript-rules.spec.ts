import { parseTranscriptRules } from './transcript-rules.js';

function simple(text: string): Array<[number, string]> {
  return parseTranscriptRules(text).map((item) => [item.quantity, item.phrase]);
}

describe('parseTranscriptRules', () => {
  it('splits a typical spoken list', () => {
    expect(
      simple(
        "Okay so we'll need twelve brass bullets, six path lights and four well lights. " +
          'Also a 300 watt transformer',
      ),
    ).toEqual([
      [12, 'brass bullets'],
      [6, 'path lights'],
      [4, 'well lights'],
      [1, '300 watt transformer'],
    ]);
  });

  it('reads digits, compound number words and groups', () => {
    expect(simple('24 spots; twenty four uplights; a dozen pagodas; a couple of floods')).toEqual([
      [24, 'spots'],
      [24, 'uplights'],
      [12, 'pagodas'],
      [2, 'floods'],
    ]);
    expect(simple('one hundred and twenty connectors')).toEqual([[120, 'connectors']]);
    expect(simple('120 feet of wire')).toEqual([[1, '120 feet of wire']]);
  });

  it('keeps "and" inside a name when no quantity follows', () => {
    expect(simple('six black and bronze path lights')).toEqual([
      [6, 'black and bronze path lights'],
    ]);
  });

  it('treats a number followed by a unit as a spec, not a count', () => {
    expect(simple('4 watt bullets')).toEqual([[1, '4 watt bullets']]);
    expect(simple('ten 4.5 watt well lights')).toEqual([[10, '4.5 watt well lights']]);
    expect(simple('a 60 degree spot')).toEqual([[1, '60 degree spot']]);
  });

  it('reads a trailing count', () => {
    expect(simple('LR-PATH-200 x 8, brass bullet x3')).toEqual([
      [8, 'lr-path-200'],
      [3, 'brass bullet'],
    ]);
  });

  it('drops filler and empty pieces', () => {
    expect(simple("um, uh, let's do 3 of the big brass ones please...")).toEqual([
      [3, 'big brass ones'],
    ]);
    expect(simple('  ')).toEqual([]);
  });

  it('keeps the words as heard', () => {
    expect(parseTranscriptRules('give me 6 bollards')[0]!.raw).toBe('give me 6 bollards');
  });
});
