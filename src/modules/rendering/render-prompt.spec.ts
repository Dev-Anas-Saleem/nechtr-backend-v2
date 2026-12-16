import type { RenderFixtureSnapshot } from '../../database/schema/index.js';
import { buildRenderPrompt } from './render-prompt.js';

const spot: RenderFixtureSnapshot = {
  placementId: 'p1',
  fixtureId: 'f1',
  brandName: 'Lumen Ridge',
  model: 'SPOT-1',
  name: 'Brass bullet spot',
  fixtureType: 'spot',
  beamType: 'narrow_flood',
  beamAngleDeg: 35,
  colorTempK: 2700,
  lumens: 300,
  renderHints: {},
  x: 0.25,
  y: 0.8,
  aimDeg: 0,
  intensity: 0.9,
  label: 'Oak tree',
};

describe('buildRenderPrompt', () => {
  it('describes every fixture with position, beam, aim, colour and brightness', () => {
    const prompt = buildRenderPrompt([
      spot,
      {
        ...spot,
        placementId: 'p2',
        fixtureType: 'path',
        beamType: 'downward',
        beamAngleDeg: null,
        x: 0.6,
        y: 0.9,
        aimDeg: null,
        intensity: null,
        label: null,
        colorTempK: 2200,
        renderHints: { prompt: 'mushroom cap visible' },
      },
    ]);

    expect(prompt).toContain('these 2 low-voltage landscape lighting fixtures');
    expect(prompt).toContain(
      '1. A spotlight, at 25% from the left and 80% from the top, throwing a narrow flood beam (35°), aimed up, warm white light (2700K), bright, lighting the oak tree.',
    );
    expect(prompt).toContain(
      '2. A path light, at 60% from the left and 90% from the top, throwing a soft pool of light on the ground below it, amber light (2200K); mushroom cap visible.',
    );
    expect(prompt).toContain('Do not add any other lights');
  });

  it('turns aim angles into directions', () => {
    const aimed = (aimDeg: number) => buildRenderPrompt([{ ...spot, aimDeg }]);

    expect(aimed(90)).toContain('aimed right,');
    expect(aimed(180)).toContain('aimed down,');
    expect(aimed(315)).toContain('aimed up and to the left,');
    expect(aimed(359)).toContain('aimed up,');
  });

  it('prefers a named light colour from the catalog', () => {
    expect(
      buildRenderPrompt([{ ...spot, renderHints: { lightColor: 'moonlight blue' } }]),
    ).toContain('moonlight blue light');
  });

  it('is deterministic', () => {
    expect(buildRenderPrompt([spot])).toBe(buildRenderPrompt([spot]));
  });
});
