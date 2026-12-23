# Account deletion

Apple ([guideline 5.1.1(v)](https://developer.apple.com/support/offering-account-deletion-in-your-app/))
and Google Play ([account deletion](https://support.google.com/googleplay/android-developer/answer/13327111))
both require that people can delete their account from inside the app. Google also wants a web
address that works without the app. Module: `src/modules/accounts`. Decision:
[ADR 0019](../adr/0019-account-deletion-and-company-closing.md).

## In the app

1. `GET /v1/me/deletion` says what would happen: the person's companies, which need a decision, and
   the sentences to show (`deleted`, `kept`). Show them all; the stores require saying what is kept.
2. If they signed in with Apple, call `revokeTokenWithAuthorizationCode` in the Firebase SDK. Apple
   requires it and only the app can do it.
3. `POST /v1/me/deletion` with `{"confirm": "DELETE", "companies": [...]}`, then sign out.

A person who is a company's **last owner** must decide about it, or gets
`409 company_decision_required`:

- `{"companyId", "action": "transfer", "newOwnerUserId"}`: another active member becomes owner.
- `{"companyId", "action": "close"}`: see below. The only choice when they are its only member.

Everyone else simply leaves their companies. The company rows are locked first, so two owners
deleting at the same moment can't leave a company without one.

## On the web

`/v1/public/account-deletion` is a plain HTML page: what is deleted and kept, and a form for the
email address. If it has an account, a link that works for an hour is emailed; the answer is the
same either way. The link shows the same choices as the app, and only its button deletes. Three
links per address per hour. People who sign in without an email address write to `SUPPORT_EMAIL`.

## What happens to the data

At once, in one transaction:

| Data                                                           | What happens                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------------- |
| name, email, sign-in id, staff role                            | blanked; the empty `users` row keeps ids valid                  |
| devices, notifications, carts, calendar feeds                  | deleted                                                         |
| AI avatar (`video_presenters`)                                 | blanked and archived; support is emailed to delete it at HeyGen |
| permissions for outside AI services                            | ended; dates and ids stay                                       |
| memberships                                                    | `removed`                                                       |
| team invites they accepted, or open for their verified address | address blanked, open ones cancelled                            |
| website forms that assign leads to them                        | assigned to nobody                                              |
| projects, documents, finished videos, audit history            | stay with the company                                           |

Then `AccountDeletionWorker` deletes the Firebase sign-in and emails a confirmation. Until it has,
their token answers `401 account_deleted` instead of making a new account. It retries with growing
pauses for as long as it takes, and afterwards `account_deletions` holds only dates and ids.

The words shown to people are in `deletion-words.ts`. Change them together with the behaviour.

## Closing a company

`companies.deleted_at` is set and a `company_closures` row is written. From that moment:

- its routes answer `403 company_closed`, and it is no longer in `GET /v1/me`
- its homeowner links answer 410, and its website forms 404
- queued jobs are cancelled, others are not started, and reminder scans skip it; only Stripe
  webhooks are still applied, so that money that arrives is recorded
- the worker cancels its Nechtr subscription at Stripe, disconnects CompanyCam (tokens and webhook)
  and emails the other members

After `COMPANY_ERASE_AFTER_DAYS` (30) the worker erases it. Rows go first, through
`erase_closed_company()`, which finds every table with a `company_id`; then its files in S3, its
Stripe customer, and a note to support about avatars. Each step can be repeated. What stays is an
empty `companies` row called "Deleted company" and the closure dates.

Until then a super admin can undo it: `GET /v1/admin/company-closures`, then
`POST /v1/admin/company-closures/{companyId}/restore` with the new owner's user id. An owner who
deleted their account signs up again first. They also subscribe and connect CompanyCam again.

`company_closures.last_error` and `account_deletions.last_error` say why something is stuck.

## Not covered

- The contractor's own connected Stripe account, which is theirs, and Stripe's payment records.
- Database backups and old versions of files in S3: see [operations](../operations.md#app-store-pages).
