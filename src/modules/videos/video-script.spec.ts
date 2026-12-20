import type { RenderFixtureSnapshot } from '../../database/schema/index.js';
import { buildPresenterScript } from './video-script.js';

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

const path = (label: string | null): RenderFixtureSnapshot => ({
  ...spot,
  fixtureType: 'path',
  colorTempK: 2200,
  label,
});

describe('buildPresenterScript', () => {
  it('greets the client by first name and walks through the design', () => {
    const script = buildPresenterScript({
      clientName: '  Pat   Johnson ',
      companyName: 'Glow Co',
      presenterName: 'Matthew',
      design: [
        spot,
        path('Front walk'),
        path('front walk'),
        path(null),
        { ...spot, label: 'Stone wall' },
      ],
    });

    expect(script).toContain("Hi Pat, I'm Matthew with Glow Co.");
    expect(script).toContain('It uses 5 low-voltage fixtures: 3 path lights and 2 spotlights.');
    expect(script).toContain('We light up the oak tree, the front walk and the stone wall,');
    expect(script).toContain('Everything glows in a soft amber light.');
  });

  it('stays sensible with no client, no labels and no colour', () => {
    const script = buildPresenterScript({
      clientName: null,
      companyName: 'Glow Co',
      presenterName: 'Sam',
      design: [{ ...spot, label: null, colorTempK: null, fixtureType: 'string' }],
    });

    expect(script).toContain('Hi there,');
    expect(script).toContain('It uses 1 low-voltage fixture: 1 run of string lights.');
    expect(script).not.toContain('We light up');
    expect(script).not.toContain('Everything glows');
  });

  it('is deterministic', () => {
    const input = { clientName: 'Pat', companyName: 'Glow Co', presenterName: 'M', design: [spot] };

    expect(buildPresenterScript(input)).toBe(buildPresenterScript(input));
  });
});
