import type {
  PushMessage,
  PushResult,
  PushSender,
} from '../../src/modules/notifications/push-sender.js';

/** Records pushes. Tokens listed in `invalid` are reported back as gone. */
export class FakePushSender implements PushSender {
  readonly sent: { tokens: string[]; message: PushMessage }[] = [];

  readonly invalid = new Set<string>();

  send(tokens: string[], message: PushMessage): Promise<PushResult> {
    this.sent.push({ tokens, message });

    return Promise.resolve({
      delivered: tokens.filter((token) => !this.invalid.has(token)).length,
      invalidTokens: tokens.filter((token) => this.invalid.has(token)),
    });
  }
}
