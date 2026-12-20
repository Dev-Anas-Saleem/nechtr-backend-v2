import type { MotionStyle } from '../../database/schema/index.js';

export const MOTION_DURATIONS = [5, 10] as const;
export type MotionDuration = (typeof MOTION_DURATIONS)[number];

const KEEP =
  'Keep the house, plants, hardscape and every light exactly where they are. Do not add, remove or move any lights or objects. No people, no cars, no text.';

/**
 * The instruction for the image-to-video model. Deterministic, like the render prompt, so a video
 * can be explained and made again.
 */
export function buildMotionPrompt(style: MotionStyle): string {
  switch (style) {
    case 'lights_on':
      return [
        'The same home from the same camera position as dusk falls.',
        'The sky slowly darkens to a deep blue and the landscape lights fade on one after another, ending exactly on the night photo.',
        'The camera stays almost still, with a very slow, steady push in.',
        KEEP,
      ].join(' ');
    case 'night_drift':
      return [
        'A slow, smooth cinematic camera push in toward the home at night.',
        'The landscape lights stay on and steady, with natural falloff and soft shadows; leaves move gently in a light breeze.',
        KEEP,
      ].join(' ');
  }
}

/**
 * Models that can end on a given frame, which `lights_on` needs (it starts on the daytime photo
 * and ends on the night render). Add a model here and in buildMotionInput when switching
 * REPLICATE_VIDEO_MODEL.
 */
export function supportsEndFrame(model: string): boolean {
  return model === 'kwaivgi/kling-v2.1';
}

export interface MotionFrames {
  prompt: string;
  startImageUrl: string;
  /** Only for models where supportsEndFrame is true. */
  endImageUrl: string | null;
  durationSeconds: MotionDuration;
}

/**
 * Maps the prompt and frames onto a video model's input schema. Each model names its inputs
 * differently; add a case when switching REPLICATE_VIDEO_MODEL.
 */
export function buildMotionInput(model: string, frames: MotionFrames): Record<string, unknown> {
  switch (model) {
    case 'kwaivgi/kling-v2.1':
      // An end frame needs Kling's pro mode.
      return {
        prompt: frames.prompt,
        start_image: frames.startImageUrl,
        ...(frames.endImageUrl && { end_image: frames.endImageUrl }),
        mode: frames.endImageUrl ? 'pro' : 'standard',
        duration: frames.durationSeconds,
        negative_prompt: 'people, cars, text, watermark, new lights, flicker, distorted house',
      };
    default:
      return {
        prompt: frames.prompt,
        image: frames.startImageUrl,
        duration: frames.durationSeconds,
      };
  }
}
