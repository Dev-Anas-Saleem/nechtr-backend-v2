import type {
  EmailMessage,
  EmailSender,
} from '../../src/modules/notifications/channels/email-sender.js';
import type { SmsMessage, SmsSender } from '../../src/modules/notifications/channels/sms-sender.js';

/** Records emails instead of sending them. */
export class FakeEmailSender implements EmailSender {
  readonly provider = 'fake';

  readonly sent: EmailMessage[] = [];

  send(message: EmailMessage): Promise<{ providerRef: string }> {
    this.sent.push(message);

    return Promise.resolve({ providerRef: `fake-email-${this.sent.length}` });
  }
}

/** Records texts instead of sending them. */
export class FakeSmsSender implements SmsSender {
  readonly provider = 'fake';

  readonly sent: SmsMessage[] = [];

  send(message: SmsMessage): Promise<{ providerRef: string }> {
    this.sent.push(message);

    return Promise.resolve({ providerRef: `fake-sms-${this.sent.length}` });
  }
}
