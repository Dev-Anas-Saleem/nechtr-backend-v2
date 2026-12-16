import { Inject, Injectable } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PermanentJobError } from '../jobs/job-handler.js';

export type PredictionStatus = 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';

export interface Prediction {
  id: string;
  status: PredictionStatus;
  output: unknown;
  error: string | null;
  metrics?: { predict_time?: number };
}

export interface DownloadedFile {
  body: Uint8Array;
  contentType: string;
}

/**
 * Thin client for Replicate's HTTP API (https://replicate.com/docs/reference/http). Errors a retry
 * can fix (network, 429, 5xx) are thrown as plain errors; the rest as PermanentJobError.
 */
@Injectable()
export class ReplicateClient {
  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  get configured(): boolean {
    return Boolean(this.env.REPLICATE_API_TOKEN);
  }

  async createPrediction(
    model: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Prediction> {
    return this.request<Prediction>(`/models/${model}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ input }),
      signal,
    });
  }

  async getPrediction(id: string, signal: AbortSignal): Promise<Prediction> {
    return this.request<Prediction>(`/predictions/${encodeURIComponent(id)}`, { signal });
  }

  /** Output files on replicate.delivery need the API token too. */
  async download(url: string, signal: AbortSignal): Promise<DownloadedFile> {
    const res = await fetch(url, { headers: this.headers(), signal });

    await this.assertOk(res, 'download');

    return {
      body: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg',
    };
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const res = await fetch(`${this.env.REPLICATE_API_URL}${path}`, {
      ...init,
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
    });

    await this.assertOk(res, path);

    return (await res.json()) as T;
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.env.REPLICATE_API_TOKEN ?? ''}` };
  }

  private async assertOk(res: Response, what: string): Promise<void> {
    if (res.ok) {
      return;
    }

    const detail = (await res.text().catch(() => '')).slice(0, 500);
    const message = `Replicate ${what} returned ${res.status}: ${detail}`;

    if (res.status === 429 || res.status >= 500) {
      throw new Error(message);
    }

    throw new PermanentJobError('provider_rejected', message);
  }
}

/**
 * Maps the prompt and photo onto a model's input schema. Each image-editing model names its
 * inputs differently; add a case when switching REPLICATE_RENDER_MODEL.
 */
export function buildModelInput(
  model: string,
  prompt: string,
  imageUrl: string,
): Record<string, unknown> {
  switch (model) {
    case 'black-forest-labs/flux-kontext-pro':
    case 'black-forest-labs/flux-kontext-max':
      return {
        prompt,
        input_image: imageUrl,
        aspect_ratio: 'match_input_image',
        output_format: 'jpg',
        safety_tolerance: 2,
      };
    default:
      return { prompt, image: imageUrl };
  }
}

/**
 * Image models return one URL or a list of them. Only Replicate's own file host is accepted,
 * because the download sends the API token.
 */
export function firstOutputUrl(output: unknown): string | null {
  const value = Array.isArray(output) ? (output as unknown[])[0] : output;

  if (typeof value !== 'string' || !URL.canParse(value)) {
    return null;
  }

  const url = new URL(value);
  const trusted =
    url.hostname === 'replicate.delivery' || url.hostname.endsWith('.replicate.delivery');

  return url.protocol === 'https:' && trusted ? value : null;
}
