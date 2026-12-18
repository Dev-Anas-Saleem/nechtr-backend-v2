/**
 * Normalizes what a contractor says or types about a part, so "Brass Bullets, 4 Watt" and
 * "brass bullet 4w" compare equal. Used for catalog aliases, company nicknames and matching.
 *
 * Steps: lower case, strip accents, join numbers to their unit (4w, 2700k, 60deg, 12v, 50ft),
 * drop punctuation, and singularize plain plurals. Tokens with digits are left as they are.
 */
export function normalizePhrase(text: string): string {
  return phraseTokens(text).join(' ');
}

export function phraseTokens(text: string): string[] {
  const units = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/(\d)['’]s\b/g, '$1')
    .replace(/['’]/g, '')
    .replace(/(\d+(?:\.\d+)?)\s*-?\s*(?:watts?|w)\b/g, '$1w')
    .replace(/(\d+)\s*-?\s*(?:kelvin|k)\b/g, '$1k')
    .replace(/(\d+)\s*-?\s*(?:°|degrees?\b|deg\b)/g, '$1deg')
    .replace(/(\d+)\s*-?\s*(?:volts?|v)\b/g, '$1v')
    .replace(/(\d+)\s*-?\s*(?:feet|foot|ft)\b/g, '$1ft');

  return units
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .split(' ')
    .filter((token) => token.length > 0)
    .map(singular);
}

/** Letters and digits only, for comparing model numbers: "LR-PATH 200" → "lrpath200". */
export function compactCode(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function singular(token: string): string {
  if (/\d/.test(token) || token.length <= 3) {
    return token;
  }

  if (token.endsWith('ies') && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }

  if (/(ches|shes|xes|sses)$/.test(token)) {
    return token.slice(0, -2);
  }

  if (token.endsWith('s') && !/(ss|us|is)$/.test(token)) {
    return token.slice(0, -1);
  }

  return token;
}
