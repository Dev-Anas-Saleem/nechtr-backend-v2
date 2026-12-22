import type { CompanyRole } from '../authz/permissions.js';
import { escapeHtml } from '../client-links/compose-message.js';

export interface InviteMessageInput {
  companyName: string;
  /** Who sent it, or null when their name isn't known. */
  inviterName: string | null;
  role: CompanyRole;
  url: string;
  expiresAt: Date;
  timezone: string;
}

const ROLE_WORDS: Record<CompanyRole, string> = {
  owner: 'an owner',
  admin: 'an admin',
  designer: 'a designer',
  sales: 'a salesperson',
  viewer: 'a viewer',
  installer: 'an installer',
};

export function roleWords(role: CompanyRole): string {
  return ROLE_WORDS[role];
}

/** The email that carries a team invite: who it is from, what they join, the link. */
export function composeInviteEmail(input: InviteMessageInput): {
  subject: string;
  text: string;
  html: string;
} {
  const until = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'long',
    timeZone: input.timezone,
  }).format(input.expiresAt);
  const sentence = `${input.inviterName ? `${input.inviterName} invited you` : "You're invited"} to join ${input.companyName} on Nechtr as ${roleWords(input.role)}.`;
  const footer = `The link works until ${until}. If you weren't expecting this, you can ignore it.`;

  return {
    subject: `Join ${input.companyName} on Nechtr`,
    text: ['Hello,', '', sentence, '', `Accept here: ${input.url}`, '', footer].join('\n'),
    html: `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f6f7;font-family:Helvetica,Arial,sans-serif;color:#1f1f24">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
<p style="margin:0 0 16px">Hello,</p>
<p style="margin:0 0 24px">${escapeHtml(sentence)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(input.url)}" style="display:inline-block;background:#1f1f24;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px">Accept the invite</a></p>
<p style="margin:0;color:#6b6b75;font-size:13px">${escapeHtml(footer)}</p>
</div></body></html>`,
  };
}
