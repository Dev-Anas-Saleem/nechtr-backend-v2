/** One item a contractor said: how many, and the words for the part. */
export interface ParsedItem {
  /** The words as heard, for showing next to the match. */
  raw: string;
  quantity: number;
  /** The part, without quantity or filler ("brass bullet 4 watt"). */
  phrase: string;
}

const UNITS: Record<string, number> = {
  zero: 0,
  a: 1,
  an: 1,
  one: 1,
  single: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const GROUPS: Array<[RegExp, number]> = [
  [/^(?:a |one )?dozen\b/, 12],
  [/^(?:a )?couple(?: of)?\b/, 2],
  [/^(?:a )?pair(?: of)?\b/, 2],
  [/^(?:a )?few\b/, 3],
];

/** Words that start a request without naming a part. Removed from the front, repeatedly. */
const LEADING_FILLER =
  /^(?:um+|uh+|er+|so|ok(?:ay)?|alright|and|plus|also|then|next|maybe|like|about|around|roughly|approximately|let'?s (?:do|put|go with|add|use)|let me (?:get|have)|we(?:'ll| will)? (?:need|want|use|do)|i(?:'d| would)? (?:need|want|like)|i(?:'ll| will) take|give me|put (?:in|down)|throw in|add|we've got|we have|there(?:'s| is| are)|go with)\b\s*/;

/** Units that follow a number when it is a spec, not a count ("4 watt"). */
const SPEC_UNIT =
  /^(?:w|watts?|k|kelvin|°|deg(?:rees?)?|v|volts?|ft|feet|foot|'|"|in(?:ch(?:es)?)?|mm|%)\b/;

/**
 * Splits a spoken parts list into items with plain rules, no AI. Items end at commas, full stops,
 * semicolons and new lines, and at "and" / "plus" / "also" when a quantity follows ("six spots and
 * four path lights"). A missing quantity means one.
 */
export function parseTranscriptRules(transcript: string): ParsedItem[] {
  const items: ParsedItem[] = [];

  for (const chunk of splitItems(transcript)) {
    const item = parseItem(chunk);

    if (item) {
      items.push(item);
    }
  }

  return items;
}

function splitItems(transcript: string): string[] {
  const coarse = transcript
    .toLowerCase()
    .replace(/[’]/g, "'")
    .split(/[,;\n\r!?]+|\.(?!\d)/);
  const pieces: string[] = [];

  for (const part of coarse) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    let current: string[] = [];

    for (let i = 0; i < words.length; i += 1) {
      const word = words[i]!;

      if (
        /^(?:and|plus|also|then)$/.test(word) &&
        current.length > 0 &&
        current.at(-1) !== 'hundred'
      ) {
        const rest = words.slice(i + 1).join(' ');

        if (readQuantity(stripFiller(rest))) {
          pieces.push(current.join(' '));
          current = [];
          continue;
        }
      }

      current.push(word);
    }

    if (current.length > 0) {
      pieces.push(current.join(' '));
    }
  }

  return pieces;
}

function parseItem(chunk: string): ParsedItem | null {
  const raw = chunk.trim();
  let rest = stripFiller(raw);
  let quantity = 1;
  const leading = readQuantity(rest);

  if (leading) {
    quantity = leading.value;
    rest = leading.rest;
  } else {
    const trailing = /\s+(?:x|times|qty|quantity)\s*(\d+)$|\s+x(\d+)$/.exec(rest);

    if (trailing) {
      quantity = Number(trailing[1] ?? trailing[2]);
      rest = rest.slice(0, trailing.index);
    }
  }

  const phrase = rest
    .replace(/^(?:x\s+|of\s+)?(?:the\s+|those\s+|these\s+|our\s+)?/, '')
    .replace(/\s+(?:please|each|total|in total)$/, '')
    .trim();

  if (!/[a-z]/.test(phrase) || quantity <= 0) {
    return null;
  }

  return { raw, quantity, phrase };
}

function stripFiller(text: string): string {
  let rest = text.trim();
  let previous = '';

  while (rest !== previous) {
    previous = rest;
    rest = rest.replace(LEADING_FILLER, '').trim();
  }

  return rest;
}

/** A count at the start: digits ("12", "12x"), number words ("twenty four"), or "a dozen". */
function readQuantity(text: string): { value: number; rest: string } | null {
  for (const [pattern, value] of GROUPS) {
    const match = pattern.exec(text);

    if (match) {
      return { value, rest: text.slice(match[0].length).trim() };
    }
  }

  const digits = /^(\d+)\s*(?:x\b|×)?\s*/.exec(text);

  if (digits) {
    const rest = text.slice(digits[0].length);

    if (SPEC_UNIT.test(rest) || /^\d/.test(rest)) {
      return null;
    }

    return { value: Number(digits[1]), rest: rest.trim() };
  }

  const words = text.split(/\s+/);
  let value = 0;
  let used = 0;

  for (const word of words) {
    const article = word === 'a' || word === 'an';

    if (article && used > 0) {
      break;
    }

    if (word in UNITS && value % 10 === 0 && (used === 0 || value >= 20)) {
      value += UNITS[word]!;
    } else if (word in TENS && value % 100 === 0) {
      value += TENS[word]!;
    } else if (word === 'hundred' && used > 0 && value < 10) {
      value *= 100;
    } else if (word === 'and' && value >= 100) {
      // "one hundred and twenty"
    } else {
      break;
    }

    used += 1;
  }

  if (used === 0) {
    return null;
  }

  const rest = words.slice(used).join(' ');

  // "a 4 watt spot" counts one; "four watt spots" is a spec, so no count.
  if (SPEC_UNIT.test(rest) && !/^(?:a|an)$/.test(words[0]!)) {
    return null;
  }

  return { value, rest };
}
