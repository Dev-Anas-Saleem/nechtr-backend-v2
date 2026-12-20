import type { DownloadedFile } from '../../src/modules/rendering/replicate.client.js';
import type { AvatarVideoRequest, HeyGenVideo } from '../../src/modules/videos/heygen.client.js';

type Step = Omit<HeyGenVideo, 'id'> | Error;

/**
 * Stands in for HeyGen. `steps` are the answers to successive status polls; the last one repeats.
 * An Error step makes that poll fail like a network error.
 */
export class FakeHeyGenClient {
  configured = true;

  readonly created: { input: AvatarVideoRequest; idempotencyKey: string }[] = [];

  steps: Step[] = [completed()];

  reset(steps: Step[]): void {
    this.configured = true;
    this.created.length = 0;
    this.steps = steps;
  }

  createAvatarVideo(
    input: AvatarVideoRequest,
    idempotencyKey: string,
  ): Promise<{ videoId: string }> {
    this.created.push({ input, idempotencyKey });

    return Promise.resolve({ videoId: `hg-${this.created.length}` });
  }

  getVideo(id: string): Promise<HeyGenVideo> {
    const step = this.steps.length > 1 ? this.steps.shift()! : this.steps[0]!;

    return step instanceof Error ? Promise.reject(step) : Promise.resolve({ ...step, id });
  }

  download(): Promise<DownloadedFile> {
    return Promise.resolve({ body: new Uint8Array([0, 0, 0, 0x20]), contentType: 'video/mp4' });
  }
}

export function completed(): Omit<HeyGenVideo, 'id'> {
  return {
    status: 'completed',
    videoUrl: 'https://files.heygen.ai/fake/video.mp4',
    durationSeconds: 41.6,
    failureCode: null,
    failureMessage: null,
  };
}

export function heygenProcessing(): Omit<HeyGenVideo, 'id'> {
  return {
    status: 'processing',
    videoUrl: null,
    durationSeconds: null,
    failureCode: null,
    failureMessage: null,
  };
}
