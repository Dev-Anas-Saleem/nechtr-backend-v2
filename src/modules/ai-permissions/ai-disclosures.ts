import type { Env } from '../../config/env.js';
import type { AiFeature } from '../../database/schema/index.js';

export interface AiRecipient {
  name: string;
  /** What it does with the data, in a few words. */
  role: string;
  privacyUrl: string;
}

/** What a person is told before they allow a feature. The app shows all of it. */
export interface AiDisclosure {
  feature: AiFeature;
  title: string;
  purpose: string;
  dataSent: string[];
  recipients: AiRecipient[];
  note: string;
  /** Changes with the wording and with the recipients; a "yes" only counts for the same one. */
  version: string;
}

/**
 * Change this whenever the words below change in meaning, so that everyone is asked again. A
 * different recipient (another model owner in the settings) asks again by itself.
 */
const WORDING = '2026-12-23';

type EnvForDisclosures = Pick<
  Env,
  'REPLICATE_RENDER_MODEL' | 'REPLICATE_VIDEO_MODEL' | 'VOICE_PARSER'
>;

/** Makers of the models we run on Replicate, by the owner part of the model's name. */
const MODEL_MAKERS: Record<string, { name: string; privacyUrl: string }> = {
  'black-forest-labs': {
    name: 'Black Forest Labs',
    privacyUrl: 'https://bfl.ai/legal/privacy-policy',
  },
  kwaivgi: {
    name: 'Kling AI (Kuaishou)',
    privacyUrl: 'https://kling.ai/document-api/guides/protocols/privacy-policy',
  },
};

const REPLICATE: AiRecipient = {
  name: 'Replicate',
  role: 'Runs the AI model',
  privacyUrl: 'https://replicate.com/privacy',
};

const CLIENT_NOTE =
  'The photo shows your client’s home, so make sure they are happy for you to use it this way.';

/**
 * The features that send data to an outside AI service with the current settings, in the order to
 * show them. Keep the words true: they describe RenderHandler, VideoHandler and VoiceParseHandler.
 */
export function aiDisclosures(env: EnvForDisclosures): AiDisclosure[] {
  const disclosures = [
    {
      feature: 'night_render' as const,
      title: 'Night renders',
      purpose:
        'To turn a daytime photo into a picture of the property at night with the lights on.',
      dataSent: [
        'The property photo, with anything saved in the file, such as where and when it was taken',
        'The lights you placed: type, position, brightness and the labels you typed',
      ],
      recipients: [REPLICATE, modelMaker(env.REPLICATE_RENDER_MODEL)],
      note: CLIENT_NOTE,
    },
    {
      feature: 'motion_video' as const,
      title: 'Motion videos',
      purpose: 'To turn a night render into a short video clip.',
      dataSent: [
        'The property photo, with anything saved in the file, such as where and when it was taken',
        'The night render',
      ],
      recipients: [REPLICATE, modelMaker(env.REPLICATE_VIDEO_MODEL)],
      note: CLIENT_NOTE,
    },
    {
      feature: 'presenter_video' as const,
      title: 'AI avatar videos',
      purpose: 'To make a video of an AI avatar presenting the design.',
      dataSent: [
        'The night render of the property',
        'The script, which can include your client’s first name, the presenter’s name and your company’s name',
        'The presenter’s AI avatar and voice, which are kept at HeyGen',
      ],
      recipients: [
        {
          name: 'HeyGen',
          role: 'Makes the video with the avatar',
          privacyUrl: 'https://www.heygen.com/policy',
        },
      ],
      note: 'If the avatar is of you, this also lets your team make videos with it. The video shows your client’s home, so make sure they are happy with that.',
    },
    {
      feature: 'voice_list' as const,
      title: 'Smarter voice lists',
      purpose: 'To read a spoken parts list more accurately. Without it, voice lists still work.',
      dataSent: ['The text of what you said, not the recording'],
      recipients: [
        {
          name: 'Anthropic',
          role: 'Its AI, Claude, reads the text',
          privacyUrl: 'https://www.anthropic.com/privacy',
        },
      ],
      note: 'Leave out names and other personal details when you speak a parts list.',
    },
  ];

  return disclosures
    .filter(({ feature }) => feature !== 'voice_list' || env.VOICE_PARSER === 'anthropic')
    .map((disclosure) => ({
      ...disclosure,
      version: [WORDING, ...disclosure.recipients.map(({ name }) => slug(name))].join('/'),
    }));
}

function modelMaker(model: string): AiRecipient {
  const owner = model.split('/')[0]!;
  const maker = MODEL_MAKERS[owner];

  return {
    name: maker?.name ?? owner,
    role: 'Made the AI model and may process the data to run it',
    privacyUrl: maker?.privacyUrl ?? `https://replicate.com/${model}`,
  };
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
