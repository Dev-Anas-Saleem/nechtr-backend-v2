/**
 * What deleting an account does, in the words shown to people. The app, the web page and the
 * confirmation email all use these, so they can't promise different things. Keep them true: they
 * describe AccountDeletionService and AccountDeletionWorker. {days} is COMPANY_ERASE_AFTER_DAYS.
 */
export const DELETED_NOW = [
  'Your sign-in, name and email address',
  'Your devices, notifications, calendar feed and shopping cart',
  'Your AI avatar, so no new videos can be made with it',
  'Your membership of every company you belong to',
] as const;

const COMPANY_DELETED =
  'A company you close can’t be used from that moment. Its clients, projects, photos, renders, videos, documents and history are erased {days} days later. Until then Nechtr support can restore it.';

const COMPANY_DELETED_AT_ONCE =
  'A company you close can’t be used from that moment. Its clients, projects, photos, renders, videos, documents and history are erased within a day and can’t be restored.';

export const KEPT = [
  'Work you did for a company that carries on stays with that company, including presentation videos already made. Your name and email address are no longer on your account there, but may still appear in its history, and in documents and messages already sent.',
  'Stripe keeps its own records of payments, as the law requires. A company’s own Stripe account for client payments stays open and is closed in Stripe.',
  'Nechtr keeps the date an account was deleted, and when it allowed or stopped the use of outside AI services, without your name or email address.',
] as const;

export function companyDeletedWords(days: number): string {
  return days === 0 ? COMPANY_DELETED_AT_ONCE : COMPANY_DELETED.replace('{days}', String(days));
}
