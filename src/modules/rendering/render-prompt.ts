import type { RenderFixtureSnapshot } from '../../database/schema/index.js';

const FIXTURE_WORDS: Record<RenderFixtureSnapshot['fixtureType'], string> = {
  path: 'path light',
  spot: 'spotlight',
  flood: 'floodlight',
  well: 'in-ground well light',
  wall_wash: 'wall wash light',
  downlight: 'downlight',
  step: 'step light',
  hardscape: 'hardscape light',
  bollard: 'bollard light',
  underwater: 'underwater light',
  string: 'string lights',
};

const BEAM_WORDS: Record<NonNullable<RenderFixtureSnapshot['beamType']>, string> = {
  narrow_spot: 'a tight, narrow spot beam',
  spot: 'a spot beam',
  narrow_flood: 'a narrow flood beam',
  flood: 'a flood beam',
  wide_flood: 'a wide flood beam',
  wash: 'a soft, even wash',
  omni: 'light in every direction',
  downward: 'a soft pool of light on the ground below it',
};

/**
 * Builds the instruction for the image model from a frozen design. Deterministic: the same design
 * always gives the same prompt, so a render can be explained and reproduced.
 */
export function buildRenderPrompt(design: RenderFixtureSnapshot[]): string {
  const lines = design.map((fixture, index) => `${index + 1}. ${describeFixture(fixture)}`);

  return [
    'Turn this daytime photo of a home into a photorealistic night photo, shortly after dusk, with a dark blue sky.',
    'Keep the house, plants, hardscape, camera angle and framing exactly as they are. Do not add, move or remove any objects.',
    `The only outdoor lights are these ${design.length} low-voltage landscape lighting fixtures, at the positions given as a share of the photo's width from the left and height from the top:`,
    ...lines,
    'Do not add any other lights, lamps or glowing fixtures. Light falls off naturally and casts realistic shadows.',
  ].join('\n');
}

function describeFixture(fixture: RenderFixtureSnapshot): string {
  const parts = [
    `A ${FIXTURE_WORDS[fixture.fixtureType]}`,
    `at ${percent(fixture.x)} from the left and ${percent(fixture.y)} from the top`,
  ];

  if (fixture.beamType) {
    const angle = fixture.beamAngleDeg ? ` (${fixture.beamAngleDeg}°)` : '';

    parts.push(`throwing ${BEAM_WORDS[fixture.beamType]}${angle}`);
  }

  if (fixture.aimDeg !== null) {
    parts.push(`aimed ${direction(fixture.aimDeg)}`);
  }

  parts.push(colour(fixture));

  const intensity = fixture.intensity ?? fixture.renderHints.intensity;

  if (intensity !== undefined && intensity !== null) {
    parts.push(brightness(intensity));
  }

  if (fixture.label) {
    parts.push(`lighting the ${fixture.label.toLowerCase()}`);
  }

  const extra = fixture.renderHints.prompt ? `; ${fixture.renderHints.prompt}` : '';

  return `${parts.join(', ')}${extra}.`;
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

const DIRECTIONS = [
  'up',
  'up and to the right',
  'right',
  'down and to the right',
  'down',
  'down and to the left',
  'left',
  'up and to the left',
];

/** 0 is straight up on the photo, clockwise. */
function direction(aimDeg: number): string {
  return DIRECTIONS[Math.round(aimDeg / 45) % DIRECTIONS.length]!;
}

function colour(fixture: RenderFixtureSnapshot): string {
  const named = fixture.renderHints.lightColor;

  if (named) {
    return `${named} light`;
  }

  const kelvin = fixture.colorTempK ?? 2700;
  const tone =
    kelvin <= 2400
      ? 'amber'
      : kelvin <= 3000
        ? 'warm white'
        : kelvin <= 4000
          ? 'neutral white'
          : 'cool white';

  return `${tone} light (${kelvin}K)`;
}

function brightness(intensity: number): string {
  return intensity < 0.35 ? 'dim' : intensity < 0.7 ? 'medium brightness' : 'bright';
}
