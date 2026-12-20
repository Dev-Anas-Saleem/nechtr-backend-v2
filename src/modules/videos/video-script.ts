import type { FixtureType, RenderFixtureSnapshot } from '../../database/schema/index.js';

/** HeyGen takes up to 5,000 characters; a minute of speech is about 900. */
export const SCRIPT_MAX_LENGTH = 3000;

export interface ScriptInput {
  /** The client's name as the contractor saved it, or null for a draft with no client. */
  clientName: string | null;
  companyName: string;
  presenterName: string;
  /** The design frozen in the render the video is made from. */
  design: RenderFixtureSnapshot[];
}

const FIXTURE_NAMES: Record<FixtureType, [one: string, many: string]> = {
  path: ['path light', 'path lights'],
  spot: ['spotlight', 'spotlights'],
  flood: ['floodlight', 'floodlights'],
  well: ['in-ground well light', 'in-ground well lights'],
  wall_wash: ['wall wash light', 'wall wash lights'],
  downlight: ['downlight', 'downlights'],
  step: ['step light', 'step lights'],
  hardscape: ['hardscape light', 'hardscape lights'],
  bollard: ['bollard light', 'bollard lights'],
  underwater: ['underwater light', 'underwater lights'],
  string: ['run of string lights', 'runs of string lights'],
};

/**
 * The default words for a presenter video: a short, friendly walk through the design that the
 * contractor can edit before sending. Deterministic, so the preview and the video match.
 */
export function buildPresenterScript(input: ScriptInput): string {
  const firstName = input.clientName?.trim().split(/\s+/)[0];
  const sentences = [
    `Hi ${firstName || 'there'}, I'm ${input.presenterName} with ${input.companyName}.`,
    'Behind me is your home after dark, with the lighting design we put together for you.',
  ];

  if (input.design.length > 0) {
    sentences.push(
      `It uses ${input.design.length} low-voltage ${input.design.length === 1 ? 'fixture' : 'fixtures'}: ${fixtureList(input.design)}.`,
    );
  }

  const features = featureList(input.design);

  if (features) {
    sentences.push(`We light up ${features}, so the best parts of your yard come alive at night.`);
  }

  const tone = lightTone(input.design);

  if (tone) {
    sentences.push(`Everything glows in ${tone}.`);
  }

  sentences.push(
    'Have a look at the proposal, and let me know if you have any questions.',
    "We'd love to bring this to life for you.",
  );

  return sentences.join(' ');
}

/** "3 path lights, 2 spotlights and 1 wall wash light", most used first. */
function fixtureList(design: RenderFixtureSnapshot[]): string {
  const counts = new Map<FixtureType, number>();

  for (const fixture of design) {
    counts.set(fixture.fixtureType, (counts.get(fixture.fixtureType) ?? 0) + 1);
  }

  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, count]) => `${count} ${FIXTURE_NAMES[type][count === 1 ? 0 : 1]}`);

  return joinAnd(parts);
}

/** Up to four of the things the fixtures are aimed at, in placement order. */
function featureList(design: RenderFixtureSnapshot[]): string | null {
  const labels: string[] = [];

  for (const fixture of design) {
    const label = fixture.label?.trim().toLowerCase();

    if (label && !labels.includes(label)) {
      labels.push(label);
    }
  }

  return labels.length > 0 ? joinAnd(labels.slice(0, 4).map((label) => `the ${label}`)) : null;
}

/** The most common colour temperature, in words. */
function lightTone(design: RenderFixtureSnapshot[]): string | null {
  const counts = new Map<number, number>();

  for (const fixture of design) {
    if (fixture.colorTempK) {
      counts.set(fixture.colorTempK, (counts.get(fixture.colorTempK) ?? 0) + 1);
    }
  }

  const [kelvin] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [];

  if (!kelvin) {
    return null;
  }

  return kelvin <= 2400
    ? 'a soft amber light'
    : kelvin <= 3000
      ? 'a warm white light'
      : kelvin <= 4000
        ? 'a clean, neutral white light'
        : 'a crisp, cool white light';
}

function joinAnd(parts: string[]): string {
  return parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
}
