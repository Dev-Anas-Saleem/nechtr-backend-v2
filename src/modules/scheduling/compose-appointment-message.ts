import type { AppointmentType } from '../../database/schema/index.js';
import { escapeHtml, type ComposedMessage } from '../client-links/compose-message.js';

export type AppointmentNoticeKind = 'booked' | 'rescheduled' | 'cancelled' | 'reminder';

/** What an appointment is called when talking to a homeowner. */
const CLIENT_WORDS: Record<AppointmentType, string> = {
  consultation: 'lighting consultation',
  night_demo: 'night lighting demo',
  site_survey: 'site visit',
  install: 'lighting installation',
  walkthrough: 'night walkthrough',
  service_visit: 'service visit',
  other: 'appointment',
};

/** What it is called on the team's calendar. */
export const TEAM_WORDS: Record<AppointmentType, string> = {
  consultation: 'Consultation',
  night_demo: 'Night demo',
  site_survey: 'Site survey',
  install: 'Install',
  walkthrough: 'Walkthrough',
  service_visit: 'Service visit',
  other: 'Appointment',
};

export interface AppointmentMessageInput {
  kind: AppointmentNoticeKind;
  channel: 'email' | 'sms';
  type: AppointmentType;
  companyName: string;
  clientName: string | null;
  startsAt: Date;
  timezone: string;
  /** The address or place, when known. */
  where: string | null;
  /** How to reach the company to change it. */
  contactPhone: string | null;
}

/** "Tue, Jan 12, 6:30 PM CST" in the company's time zone. */
export function formatWhen(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
    timeZoneName: 'short',
  }).format(at);
}

/**
 * The text or email a homeowner gets about an appointment: booked, moved, cancelled or coming up.
 * Short and plain: who, what, when, where, and how to change it.
 */
export function composeAppointmentMessage(input: AppointmentMessageInput): ComposedMessage {
  const what = CLIENT_WORDS[input.type];
  const when = formatWhen(input.startsAt, input.timezone);
  const at = input.where && input.kind !== 'cancelled' ? ` at ${input.where}` : '';
  const sentence = {
    booked: `Your ${what} is booked for ${when}${at}.`,
    rescheduled: `Your ${what} has moved to ${when}${at}.`,
    cancelled: `Your ${what} on ${when} is cancelled.`,
    reminder: `Reminder: your ${what} is ${when}${at}.`,
  }[input.kind];
  const change =
    input.kind === 'cancelled'
      ? `To book a new time, reply${input.contactPhone ? ` or call ${input.contactPhone}` : ''}.`
      : `To change it, reply${input.contactPhone ? ` or call ${input.contactPhone}` : ''}.`;

  if (input.channel === 'sms') {
    return { subject: null, text: `${input.companyName}: ${sentence} ${change}`, html: null };
  }

  const firstName = input.clientName?.trim().split(/\s+/)[0] ?? null;
  const greeting = firstName ? `Hi ${firstName},` : 'Hello,';
  const subject = {
    booked: `Booked: your ${what} with ${input.companyName}`,
    rescheduled: `New time: your ${what} with ${input.companyName}`,
    cancelled: `Cancelled: your ${what} with ${input.companyName}`,
    reminder: `Reminder: your ${what} with ${input.companyName}`,
  }[input.kind];
  const text = [greeting, '', sentence, '', change, '', input.companyName].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f6f7;font-family:Helvetica,Arial,sans-serif;color:#1f1f24">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>
<p style="margin:0 0 16px"><strong>${escapeHtml(sentence)}</strong></p>
<p style="margin:0 0 24px">${escapeHtml(change)}</p>
<p style="margin:0;color:#6b6b75;font-size:13px">${escapeHtml(input.companyName)}</p>
</div></body></html>`;

  return { subject, text, html };
}
