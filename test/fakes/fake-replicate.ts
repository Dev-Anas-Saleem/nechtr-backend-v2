import type { DownloadedFile, Prediction } from '../../src/modules/rendering/replicate.client.js';

type Step = Omit<Prediction, 'id'> | Error;

/**
 * Stands in for Replicate. `steps` are the answers to successive status polls; the last one
 * repeats. An Error step makes that poll fail like a network error.
 */
export class FakeReplicateClient {
  configured = true;

  readonly created: { model: string; input: Record<string, unknown> }[] = [];

  steps: Step[] = [succeeded()];

  reset(steps: Step[]): void {
    this.configured = true;
    this.created.length = 0;
    this.steps = steps;
  }

  createPrediction(model: string, input: Record<string, unknown>): Promise<Prediction> {
    this.created.push({ model, input });

    return Promise.resolve({
      id: `pred-${this.created.length}`,
      status: 'starting',
      output: null,
      error: null,
    });
  }

  getPrediction(id: string): Promise<Prediction> {
    const step = this.steps.length > 1 ? this.steps.shift()! : this.steps[0]!;

    return step instanceof Error ? Promise.reject(step) : Promise.resolve({ ...step, id });
  }

  download(): Promise<DownloadedFile> {
    return Promise.resolve({
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      contentType: 'image/jpeg',
    });
  }
}

export function succeeded(): Omit<Prediction, 'id'> {
  return {
    status: 'succeeded',
    output: ['https://replicate.delivery/fake/render.jpg'],
    error: null,
    metrics: { predict_time: 12.5 },
  };
}

export function processing(): Omit<Prediction, 'id'> {
  return { status: 'processing', output: null, error: null };
}
