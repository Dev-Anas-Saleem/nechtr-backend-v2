import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';

export interface EmailMessage {
  to: string;
  /** Shown as the sender's name, e.g. "Glow Landscape Lighting". */
  fromName: string;
  /** Where the homeowner's reply goes: the company's contact email. */
  replyTo: string | null;
  subject: string;
  text: string;
  html: string | null;
}

/** Sends email to clients. Returns the provider's message id. */
export abstract class EmailSender {
  abstract readonly provider: string;

  abstract send(message: EmailMessage, signal?: AbortSignal): Promise<{ providerRef: string }>;
}

/** Amazon SES (v2 API). Credentials come from the default AWS chain, like S3. */
@Injectable()
export class SesEmailSender extends EmailSender {
  readonly provider = 'ses';

  private readonly client: SESv2Client;

  constructor(@Inject(APP_ENV) private readonly env: Env) {
    super();
    this.client = new SESv2Client({ region: env.AWS_REGION });
  }

  async send(message: EmailMessage, signal?: AbortSignal): Promise<{ providerRef: string }> {
    const res = await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: `${quoteName(message.fromName)} <${this.env.EMAIL_FROM}>`,
        Destination: { ToAddresses: [message.to] },
        ReplyToAddresses: message.replyTo ? [message.replyTo] : undefined,
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: 'UTF-8' },
            Body: {
              Text: { Data: message.text, Charset: 'UTF-8' },
              ...(message.html && { Html: { Data: message.html, Charset: 'UTF-8' } }),
            },
          },
        },
      }),
      { abortSignal: signal },
    );

    return { providerRef: res.MessageId ?? '' };
  }
}

/** Development: prints the email (with its link) in the worker log instead of sending it. */
@Injectable()
export class LogEmailSender extends EmailSender {
  readonly provider = 'log';

  private readonly logger = new Logger('Email');

  send(message: EmailMessage): Promise<{ providerRef: string }> {
    this.logger.log(
      { to: message.to, subject: message.subject, text: message.text },
      'Email (not sent: EMAIL_PROVIDER=log)',
    );

    return Promise.resolve({ providerRef: `log-${Date.now()}` });
  }
}

/** A display name safe inside a From header. */
function quoteName(name: string): string {
  return `"${name.replace(/[\r\n"\\]/g, ' ').trim()} via Nechtr"`;
}
