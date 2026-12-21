export interface DocumentMessageInput {
  channel: 'email' | 'sms';
  companyName: string;
  customerName: string | null;
  title: string;
  url: string;
  note: string | null;
  expiresAt: Date;
  timezone: string;
  /**
   * view (default): a document to read; sign: a proposal to sign; signed: their signed copy;
   * pay: an invoice to pay.
   */
  intent?: MessageIntent;
}

export type MessageIntent = 'view' | 'sign' | 'signed' | 'pay';

const WORDS: Record<
  MessageIntent,
  {
    sms: string;
    sentence: string;
    button: string;
    subject: (title: string, company: string) => string;
  }
> = {
  view: {
    sms: 'is ready for you',
    sentence: 'sent you',
    button: 'Open it',
    subject: (title, company) => `${title} from ${company}`,
  },
  sign: {
    sms: 'is ready to review and sign',
    sentence: 'sent you a proposal to review and sign online:',
    button: 'Review and sign',
    subject: (title, company) => `${title} from ${company}: ready to sign`,
  },
  signed: {
    sms: 'is signed. Thank you! Your copy',
    sentence: 'thanks you for signing. Your signed copy of',
    button: 'Get your signed copy',
    subject: (title) => `Signed: ${title}`,
  },
  pay: {
    sms: 'is ready. View and pay online',
    sentence: 'sent you',
    button: 'View and pay',
    subject: (title, company) => `${title} from ${company}`,
  },
};

export interface ComposedMessage {
  subject: string | null;
  text: string;
  html: string | null;
}

/**
 * The words of the email or text that carries a document link to a homeowner. Plain and short:
 * who sent it, what it is, the link, and how long it works. The contractor's own note goes first.
 */
export function composeDocumentMessage(input: DocumentMessageInput): ComposedMessage {
  const firstName = input.customerName?.trim().split(/\s+/)[0] ?? null;
  const until = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'long',
    timeZone: input.timezone,
  }).format(input.expiresAt);
  const words = WORDS[input.intent ?? 'view'];

  if (input.channel === 'sms') {
    const note = input.note ? `${input.note.trim()} ` : '';

    return {
      subject: null,
      text: `${input.companyName}: ${note}"${input.title}" ${words.sms}: ${input.url}`,
      html: null,
    };
  }

  const greeting = firstName ? `Hi ${firstName},` : 'Hello,';
  const lines = [
    greeting,
    '',
    ...(input.note ? [input.note.trim(), ''] : []),
    `${input.companyName} ${words.sentence} "${input.title}".`,
    '',
    `Open it here: ${input.url}`,
    '',
    `The link works until ${until}.`,
    '',
    input.companyName,
  ];
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f6f7;font-family:Helvetica,Arial,sans-serif;color:#1f1f24">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>
${input.note ? `<p style="margin:0 0 16px;white-space:pre-line">${escapeHtml(input.note.trim())}</p>` : ''}
<p style="margin:0 0 24px">${escapeHtml(input.companyName)} ${escapeHtml(words.sentence)} <strong>${escapeHtml(input.title)}</strong>.</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(input.url)}" style="display:inline-block;background:#1f1f24;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px">${escapeHtml(words.button)}</a></p>
<p style="margin:0;color:#6b6b75;font-size:13px">The link works until ${escapeHtml(until)}. Reply to this email to reach ${escapeHtml(input.companyName)}.</p>
</div></body></html>`;

  return {
    subject: words.subject(input.title, input.companyName),
    text: lines.join('\n'),
    html,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A phone number in E.164 (+15125550100), or null. Ten-digit numbers are taken as US and Canada
 * (+1), where Nechtr's contractors are; anything else must already start with +.
 */
export function toE164(phone: string): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/[^\d]/g, '');

  if (trimmed.startsWith('+')) {
    return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
  }

  if (digits.length === 10) {
    return `+1${digits}`;
  }

  if (digits.length === 11 && digits.startsWith('1')) {
    return `+${digits}`;
  }

  return null;
}
