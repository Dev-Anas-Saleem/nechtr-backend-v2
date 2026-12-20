import { Inject, Injectable } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PermanentJobError } from '../jobs/job-handler.js';
import type { DownloadedFile } from '../rendering/replicate.client.js';

export interface AvatarVideoRequest {
  avatarId: string;
  /** Null speaks with the avatar's own voice. */
  voiceId: string | null;
  script: string;
  /** Shown behind the avatar: the night render. */
  backgroundImageUrl: string;
  title: string;
}

export type HeyGenVideoStatus = 'pending' | 'waiting' | 'processing' | 'completed' | 'failed';

export interface HeyGenVideo {
  id: string;
  status: HeyGenVideoStatus;
  videoUrl: string | null;
  durationSeconds: number | null;
  failureCode: string | null;
  failureMessage: string | null;
}

interface VideoData {
  id?: string;
  video_id?: string;
  status?: string;
  video_url?: string | null;
  duration?: number | null;
  failure_code?: string | null;
  failure_message?: string | null;
}

/**
 * Thin client for HeyGen's v3 video API (https://developers.heygen.com/reference/create-video;
 * v1 and v2 reached end of support on 31 October 2026). Errors a retry can fix (network, 429,
 * 5xx) are thrown as plain errors; the rest as PermanentJobError.
 */
@Injectable()
export class HeyGenClient {
  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  get configured(): boolean {
    return Boolean(this.env.HEYGEN_API_KEY);
  }

  /**
   * Starts an avatar video. `idempotencyKey` (our video id) makes a retry after a lost response
   * return the same HeyGen video instead of paying for a second one.
   */
  async createAvatarVideo(
    input: AvatarVideoRequest,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<{ videoId: string }> {
    const body = {
      type: 'avatar',
      avatar_id: input.avatarId,
      ...(input.voiceId && { voice_id: input.voiceId }),
      script: input.script,
      background: { type: 'image', url: input.backgroundImageUrl },
      aspect_ratio: '16:9',
      resolution: '1080p',
      output_format: 'mp4',
      title: input.title,
    };
    const res = await this.request<{ data?: VideoData }>('/v3/videos', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': idempotencyKey },
      signal,
    });
    const videoId = res.data?.video_id ?? res.data?.id;

    if (!videoId) {
      throw new PermanentJobError('provider_rejected', 'HeyGen returned no video id');
    }

    return { videoId };
  }

  async getVideo(id: string, signal: AbortSignal): Promise<HeyGenVideo> {
    const res = await this.request<{ data?: VideoData }>(`/v3/videos/${encodeURIComponent(id)}`, {
      signal,
    });

    return toVideo(id, res.data ?? {});
  }

  /**
   * The finished file, from HeyGen's presigned URL. The API key is not sent with it, and only
   * https is followed.
   */
  async download(url: string, signal: AbortSignal): Promise<DownloadedFile> {
    if (!URL.canParse(url) || new URL(url).protocol !== 'https:') {
      throw new PermanentJobError(
        'video_failed',
        'HeyGen returned a video address that is not https',
      );
    }

    const res = await fetch(url, { signal });

    await this.assertOk(res, 'download');

    return {
      body: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get('content-type')?.split(';')[0]?.trim() || 'video/mp4',
    };
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const res = await fetch(`${this.env.HEYGEN_API_URL}${path}`, {
      ...init,
      headers: {
        'x-api-key': this.env.HEYGEN_API_KEY ?? '',
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init.headers as Record<string, string> | undefined),
      },
    });

    await this.assertOk(res, path);

    return (await res.json()) as T;
  }

  private async assertOk(res: Response, what: string): Promise<void> {
    if (res.ok) {
      return;
    }

    const detail = (await res.text().catch(() => '')).slice(0, 500);
    const message = `HeyGen ${what} returned ${res.status}: ${detail}`;

    if (res.status === 429 || res.status >= 500) {
      throw new Error(message);
    }

    throw new PermanentJobError('provider_rejected', message);
  }
}

const STATUSES = new Set<string>(['pending', 'waiting', 'processing', 'completed', 'failed']);

export function toVideo(id: string, data: VideoData): HeyGenVideo {
  const status = data.status && STATUSES.has(data.status) ? data.status : 'processing';

  return {
    id,
    status: status as HeyGenVideoStatus,
    videoUrl: data.video_url ?? null,
    durationSeconds: typeof data.duration === 'number' ? data.duration : null,
    failureCode: data.failure_code ?? null,
    failureMessage: data.failure_message ?? null,
  };
}
