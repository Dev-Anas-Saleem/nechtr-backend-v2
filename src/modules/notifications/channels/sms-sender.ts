import { Inject, Injectable, Logger } from '@nestjs/common';

import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { PermanentJobError } from '../../jobs/job-handler.js';

export interface SmsMessage {
  /** E.164, e.g. +15125550100. */
  to: string;
  text: string;
}

/** Sends text messages to clients. Returns the provider's message id. */
export abstract class SmsSender {
  abstract readonly provider: string;

  abstract send(message: SmsMessage, signal?: AbortSignal): Promise<{ providerRef: string }>;
}

/** Twilio's Messages API, called directly (one POST, no SDK needed). */
@Injectable()
export class TwilioSmsSender extends SmsSender {
  readonly provider = 'twilio';

  constructor(@Inject(APP_ENV) private readonly env: Env) {
    super();
  }

  async send(message: SmsMessage, signal?: AbortSignal): Promise<{ providerRef: string }> {
    const sid = this.env.TWILIO_ACCOUNT_SID!;
    const from = this.env.TWILIO_FROM!;
    const form = new URLSearchParams({ To: message.to, Body: message.text });

    form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from);

    const res = await fetch(`${this.env.TWILIO_API_URL}/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${this.env.TWILIO_AUTH_TOKEN!}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form,
      signal,
    });
    const body = (await res.json().catch(() => ({}))) as {
      sid?: string;
      code?: number;
      message?: string;
    };

    if (!res.ok) {
      const error = `Twilio ${res.status}${body.code ? ` (${body.code})` : ''}: ${body.message ?? ''}`;

      // 4xx other than rate limiting means the request itself is wrong (bad number, opted out).
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new PermanentJobError('sms_rejected', error);
      }

      throw new Error(error);
    }

    return { providerRef: body.sid ?? '' };
  }
}

/** Development: prints the text (with its link) in the worker log instead of sending it. */
@Injectable()
export class LogSmsSender extends SmsSender {
  readonly provider = 'log';

  private readonly logger = new Logger('Sms');

  send(message: SmsMessage): Promise<{ providerRef: string }> {
    this.logger.log({ to: message.to, text: message.text }, 'Text (not sent: SMS_PROVIDER=log)');

    return Promise.resolve({ providerRef: `log-${Date.now()}` });
  }
}
