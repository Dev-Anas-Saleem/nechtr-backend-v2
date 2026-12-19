# Client links, email and SMS

Homeowners never sign in to Nechtr. Everything they get is a link, sent by email or text.

```
POST /v1/documents/{id}/send {channel, to?, note?, expiresInDays?}     (document must be ready)
   one transaction ─┬─ INSERT client_links (expires_at)
                    ├─ INSERT messages (status=queued) + enqueue message.send
                    ├─ audit document.sent, domain event document.sent
                    └─ 201 {link: {url, ...}, message, job}
worker: MessageSendHandler → SES (email) or Twilio (SMS) → messages.status = sent, provider_ref

homeowner opens https://…/v1/public/links/<token>
   rate limit per IP → verify token signature → find link (system role: the one cross-company read)
   → revoked or expired: 410 → inside the link's company: view_count + 1
   → first view: audit client_link.viewed, domain event client_link.viewed
        → worker: ClientViewedNotifier → in-app notification + push to whoever sent it
   → browser: 302 to a short-lived PDF URL; other callers: JSON for a client web page
```

## Tokens

`<link id>.<HMAC-SHA256(link id, CLIENT_LINK_SECRET)>`, both base64url (66 characters). It can't
be guessed or edited, and the database stores nothing that opens a link: a database leak does not
leak working links. The row is what can turn a link off (`revoked_at`, `expires_at`). Rotating
`CLIENT_LINK_SECRET` breaks every link already sent, so treat it like a signing key.

## Channels

- **Email** through Amazon SES v2 (`EMAIL_PROVIDER=ses`): from `"<Company> via Nechtr" <EMAIL_FROM>`,
  reply-to the company's contact email, plain text and HTML.
- **SMS** through Twilio's Messages API (`SMS_PROVIDER=twilio`). Numbers are stored in E.164;
  ten-digit numbers are read as US or Canada. A 4xx from Twilio (bad number, opted out) fails the
  job at once; 5xx and 429 retry.
- **log** (default for both) prints the message and its link in the worker log, so the whole
  flow works locally with no accounts.
- `channel: "link"` only makes the link, for a QR code at the kitchen table or sharing by hand.

The channel defaults to the client's preferred one, then email, then text. Messages are kept as
history (`GET /v1/messages/{id}`). A message whose job failed shows as `failed` with the error.

## Proposal links

A link with `purpose: proposal` points at a proposal and its PDF. `GET /v1/public/links/{token}`
answers with `purpose: "proposal"` (and `document: null` while the PDF renders); the client page
then uses `/v1/public/links/{token}/proposal` to show, sign or decline it. Withdrawing or revising a
proposal revokes its links. After signing, the link lasts a year and opens the signed copy.

## Later

Invoices (pay), booking confirmations and handover packs will reuse the same links with new
`purpose` values, as proposals do (`purpose: proposal`, see [proposals](proposals.md)). Delivery webhooks from SES and Twilio (bounces, delivered)
and an unsubscribe list for marketing messages come with the first marketing feature.
