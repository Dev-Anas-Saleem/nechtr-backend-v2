import type { ClosedCompanySummary } from '../../database/schema/index.js';

export interface ComposedEmail {
  subject: string;
  text: string;
  /** Plain text only: these are short, and carry at most one link. */
  html: null;
}

const date = (value: Date) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(value);

/** The link asked for on the public "delete my account" page. */
export function deletionLinkEmail(url: string, supportEmail: string): ComposedEmail {
  return compose('Confirm that you want to delete your Nechtr account', [
    'Someone, hopefully you, asked to delete the Nechtr account with this email address.',
    `See what will be deleted, and confirm, here:\n${url}`,
    'The link works for one hour. Nothing is deleted until you confirm on that page. If this was not you, ignore this email.',
    `Questions? Write to ${supportEmail}.`,
  ]);
}

/** Sent when everything is done; the last email the person gets. */
export function deletionDoneEmail(
  closed: readonly ClosedCompanySummary[],
  supportEmail: string,
): ComposedEmail {
  return compose('Your Nechtr account is deleted', [
    'Your Nechtr account, your sign-in and your personal details have been deleted, as you asked.',
    ...closed.map(
      (company) =>
        `${company.name} is closed. Everything in it will be erased after ${date(new Date(company.eraseAfter))}. If that was a mistake, write to us before then.`,
    ),
    `Questions? Write to ${supportEmail}.`,
  ]);
}

/** To everyone else in a company its last owner closed. */
export function companyClosedEmail(
  companyName: string,
  eraseAfter: Date,
  supportEmail: string,
): ComposedEmail {
  return compose(`${companyName} was closed on Nechtr`, [
    `The owner of ${companyName} deleted their Nechtr account and closed the company, so it can no longer be used.`,
    `Everything in it will be erased after ${date(eraseAfter)}. If the company should carry on, write to ${supportEmail} before then.`,
    'Your own Nechtr account still works.',
  ]);
}

/** To Nechtr support. */
export function avatarsToDeleteEmail(avatarIds: readonly string[]): ComposedEmail {
  return compose('Delete AI avatars in HeyGen', [
    'An account or company was deleted. Please delete these avatars, and any voice made for them, in HeyGen:',
    avatarIds.join('\n'),
  ]);
}

function compose(subject: string, paragraphs: string[]): ComposedEmail {
  return { subject, text: [...paragraphs, 'Nechtr'].join('\n\n'), html: null };
}
