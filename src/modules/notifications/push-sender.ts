import { Inject, Injectable, Logger } from '@nestjs/common';
import { getMessaging } from 'firebase-admin/messaging';

import { getFirebaseApp } from '../../common/firebase.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

export interface PushMessage {
  title: string;
  body: string;
  /** Delivered to the app with the message, to open the right screen. */
  data: Record<string, string>;
}

export interface PushResult {
  delivered: number;
  /** Tokens the push service says are gone (app removed, token rotated). Delete them. */
  invalidTokens: string[];
}

/** Sends push notifications to device tokens. */
export abstract class PushSender {
  abstract send(tokens: string[], message: PushMessage): Promise<PushResult>;
}

const GONE = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

/** Firebase Cloud Messaging: one API for iOS (through APNs), Android and web. */
@Injectable()
export class FcmPushSender extends PushSender {
  constructor(@Inject(APP_ENV) private readonly env: Env) {
    super();
  }

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    if (tokens.length === 0) {
      return { delivered: 0, invalidTokens: [] };
    }

    const res = await getMessaging(getFirebaseApp(this.env)).sendEachForMulticast({
      tokens,
      notification: { title: message.title, body: message.body },
      data: message.data,
    });
    const invalidTokens = res.responses.flatMap((response, index) =>
      !response.success && GONE.has(response.error?.code ?? '') ? [tokens[index]!] : [],
    );

    return { delivered: res.successCount, invalidTokens };
  }
}

/** Development: logs pushes instead of sending them. */
@Injectable()
export class LogPushSender extends PushSender {
  private readonly logger = new Logger('Push');

  send(tokens: string[], message: PushMessage): Promise<PushResult> {
    this.logger.log({ devices: tokens.length, ...message }, 'Push (not sent: PUSH_PROVIDER=log)');

    return Promise.resolve({ delivered: tokens.length, invalidTokens: [] });
  }
}
