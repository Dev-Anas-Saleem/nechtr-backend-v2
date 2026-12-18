import { compactCode, normalizePhrase, phraseTokens } from '../../common/phrase.js';
import type { FixtureType } from '../../database/schema/index.js';

/** What the matcher needs to know about a catalog fixture. */
export interface MatchCandidate {
  id: string;
  brandName: string;
  model: string;
  name: string;
  fixtureType: FixtureType;
  wattage: number | null;
  colorTempK: number | null;
  beamAngleDeg: number | null;
  finish: string | null;
  aliases: string[];
}

export type MatchReason = 'nickname' | 'alias' | 'model' | 'name';
export type MatchConfidence = 'high' | 'medium' | 'low';

export interface MatchResult {
  candidate: MatchCandidate;
  /** 0 to 1. */
  score: number;
  confidence: MatchConfidence;
  reason: MatchReason;
}

/**
 * Words contractors use for each kind of fixture. Multi-word entries are checked before single
 * words, so "wall wash" wins over "wall".
 */
const TYPE_WORDS: ReadonlyArray<[string, FixtureType]> = [
  ['wall wash', 'wall_wash'],
  ['wall washer', 'wall_wash'],
  ['wall cap', 'hardscape'],
  ['under cap', 'hardscape'],
  ['in grade', 'well'],
  ['in ground', 'well'],
  ['tree mount', 'downlight'],
  ['string light', 'string'],
  ['up light', 'spot'],
  ['path light', 'path'],
  ['area light', 'path'],
  ['well light', 'well'],
  ['step light', 'step'],
  ['down light', 'downlight'],
  ['uplight', 'spot'],
  ['spot', 'spot'],
  ['spotlight', 'spot'],
  ['bullet', 'spot'],
  ['accent', 'spot'],
  ['flood', 'flood'],
  ['floodlight', 'flood'],
  ['path', 'path'],
  ['pathway', 'path'],
  ['mushroom', 'path'],
  ['pagoda', 'path'],
  ['well', 'well'],
  ['ingrade', 'well'],
  ['inground', 'well'],
  ['wash', 'wall_wash'],
  ['downlight', 'downlight'],
  ['moonlight', 'downlight'],
  ['step', 'step'],
  ['stair', 'step'],
  ['deck', 'step'],
  ['hardscape', 'hardscape'],
  ['paver', 'hardscape'],
  ['bollard', 'bollard'],
  ['underwater', 'underwater'],
  ['pond', 'underwater'],
  ['fountain', 'underwater'],
  ['submersible', 'underwater'],
  ['string', 'string'],
  ['bistro', 'string'],
  ['cafe', 'string'],
];

/** Words that say nothing about which fixture is meant. */
const FILLER = new Set([
  'a',
  'an',
  'the',
  'of',
  'and',
  'with',
  'for',
  'in',
  'on',
  'light',
  'lighting',
  'fixture',
  'lamp',
  'one',
  'ones',
  'unit',
  'those',
  'these',
  'that',
  'some',
  'more',
  'our',
  'my',
]);

const SPEC_TOKEN = /^(\d+(?:\.\d+)?)(w|k|deg)$/;

const NICKNAME_EXACT = 1;
const NICKNAME_CONTAINED = 0.9;
const ALIAS_EXACT = 0.95;
const MODEL_FOUND = 0.95;
/** The best a name-only match can score: never "certain" without a nickname, alias or model. */
const NAME_CEILING = 0.85;
/** "path lights" alone fits every path light, so it is never more than a medium guess. */
const TYPE_ONLY_CEILING = 0.55;
const MIN_SCORE = 0.25;

interface Prepared {
  candidate: MatchCandidate;
  tokens: Set<string>;
  specs: Map<string, string>;
  compactModel: string;
  aliases: Set<string>;
}

/**
 * Turns a phrase ("6 brass bullets 4 watt") into ranked catalog fixtures. Deterministic and
 * explainable: company nicknames first, then catalog aliases and model numbers, then a weighted
 * overlap of words, fixture type and specs. The caller strips the quantity before calling.
 */
export class FixtureMatcher {
  private readonly prepared: Prepared[];

  private readonly nicknames: Map<string, string>;

  /** `nicknames` maps a normalized phrase to a fixture id. */
  constructor(candidates: MatchCandidate[], nicknames: Map<string, string> = new Map()) {
    this.prepared = candidates.map(prepare);
    this.nicknames = nicknames;
  }

  match(phrase: string, limit = 3): MatchResult[] {
    const normalized = normalizePhrase(phrase);

    if (normalized.length === 0) {
      return [];
    }

    const best = new Map<string, { score: number; reason: MatchReason }>();
    const offer = (id: string, score: number, reason: MatchReason) => {
      const current = best.get(id);

      if (!current || score > current.score) {
        best.set(id, { score, reason });
      }
    };

    for (const [nickname, fixtureId] of this.nicknames) {
      if (nickname === normalized) {
        offer(fixtureId, NICKNAME_EXACT, 'nickname');
      } else if (containsWords(normalized, nickname)) {
        offer(fixtureId, NICKNAME_CONTAINED, 'nickname');
      }
    }

    const tokens = normalized.split(' ');
    const compactPhrase = compactCode(phrase);
    const phraseType = findType(normalized);
    const content = contentTokens(normalized);

    for (const item of this.prepared) {
      const id = item.candidate.id;

      if (item.aliases.has(normalized)) {
        offer(id, ALIAS_EXACT, 'alias');
      }

      if (item.compactModel.length >= 4 && compactPhrase.includes(item.compactModel)) {
        offer(id, MODEL_FOUND, 'model');
      }

      const nameScore = scoreByName(item, tokens, content, phraseType);

      if (nameScore >= MIN_SCORE) {
        offer(id, nameScore, 'name');
      }
    }

    const byId = new Map(this.prepared.map((item) => [item.candidate.id, item.candidate]));

    return [...best.entries()]
      .filter(([id]) => byId.has(id))
      .map(([id, { score, reason }]) => ({
        candidate: byId.get(id)!,
        score: round(score),
        confidence: confidenceOf(score),
        reason,
      }))
      .sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name))
      .slice(0, limit);
  }
}

export function confidenceOf(score: number): MatchConfidence {
  if (score >= 0.8) {
    return 'high';
  }

  return score >= 0.5 ? 'medium' : 'low';
}

function prepare(candidate: MatchCandidate): Prepared {
  const aliases = new Set(candidate.aliases.map(normalizePhrase).filter(Boolean));
  const words = [
    candidate.name,
    candidate.brandName,
    candidate.finish ?? '',
    candidate.model,
    ...aliases,
  ].flatMap(phraseTokens);
  const specs = new Map<string, string>();

  if (candidate.wattage !== null) {
    specs.set('w', `${round(candidate.wattage)}w`);
  }

  if (candidate.colorTempK !== null) {
    specs.set('k', `${candidate.colorTempK}k`);
  }

  if (candidate.beamAngleDeg !== null) {
    specs.set('deg', `${candidate.beamAngleDeg}deg`);
  }

  return {
    candidate,
    tokens: new Set(words.filter((word) => !FILLER.has(word))),
    specs,
    compactModel: compactCode(candidate.model),
    aliases,
  };
}

/**
 * Share of what the phrase says that this fixture satisfies: its content words (exact, or close
 * enough for a speech-to-text slip), its specs (4w, 2700k, 60deg) and its fixture type.
 */
function scoreByName(
  item: Prepared,
  tokens: string[],
  content: string[],
  phraseType: FixtureType | null,
): number {
  let total = 0;
  let matched = 0;
  let specMismatch = false;

  for (const token of content) {
    const spec = SPEC_TOKEN.exec(token);

    total += 1;

    if (spec) {
      const own = item.specs.get(spec[2]!);

      if (own === `${round(Number(spec[1]))}${spec[2]}`) {
        matched += 1;
      } else if (own) {
        specMismatch = true;
      }

      continue;
    }

    matched += wordMatch(token, item.tokens);
  }

  if (phraseType) {
    total += 1.5;
    matched += phraseType === item.candidate.fixtureType ? 1.5 : 0;
  }

  if (total === 0) {
    return 0;
  }

  let score = (matched / total) * NAME_CEILING;

  if (phraseType && phraseType !== item.candidate.fixtureType) {
    score *= 0.4;
  }

  if (specMismatch) {
    score *= 0.8;
  }

  if (content.length === 0 && tokens.length > 0) {
    score = Math.min(score, TYPE_ONLY_CEILING);
  }

  return score;
}

function wordMatch(token: string, candidateTokens: Set<string>): number {
  if (candidateTokens.has(token)) {
    return 1;
  }

  for (const other of candidateTokens) {
    if (
      token.length >= 4 &&
      other.length >= 4 &&
      (other.startsWith(token) || token.startsWith(other))
    ) {
      return 0.8;
    }

    if (
      token.length >= 5 &&
      Math.abs(token.length - other.length) <= 1 &&
      editDistanceAtMostOne(token, other)
    ) {
      return 0.8;
    }
  }

  return 0;
}

/** The phrase's fixture type, from the longest type word or pair of words it contains. */
function findType(normalized: string): FixtureType | null {
  for (const [words, type] of TYPE_WORDS) {
    if (containsWords(normalized, words)) {
      return type;
    }
  }

  return null;
}

/** Words that narrow down the fixture: not filler, and not a word that only names the type. */
function contentTokens(normalized: string): string[] {
  let rest = ` ${normalized} `;

  for (const [words] of TYPE_WORDS) {
    if (words.includes(' ')) {
      rest = rest.replaceAll(` ${words} `, ' ');
    }
  }

  const single = new Set(TYPE_WORDS.filter(([words]) => !words.includes(' ')).map(([w]) => w));

  return rest
    .split(' ')
    .filter((token) => token.length > 0 && !FILLER.has(token) && !single.has(token));
}

function containsWords(haystack: string, needle: string): boolean {
  return ` ${haystack} `.includes(` ${needle} `);
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }

  let i = 0;
  let j = 0;
  let edits = 0;

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }

    edits += 1;

    if (edits > 1) {
      return false;
    }

    if (a.length > b.length) {
      i += 1;
    } else if (b.length > a.length) {
      j += 1;
    } else {
      i += 1;
      j += 1;
    }
  }

  return edits + (a.length - i) + (b.length - j) <= 1;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
