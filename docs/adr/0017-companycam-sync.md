# 0017: CompanyCam photos copied in by a resumable job, OAuth per company

**Status:** Accepted, 2026-12-22

## Context

Site photos should also come from CompanyCam, where many contractors already keep them. CompanyCam
has two APIs: v2 at `api.companycam.com`, which stops working on 1 September 2027, and the public
API v1 at `app.companycam.com/public_api/v1`, which replaces it. Each contractor has their own
account, and its tokens expire daily.

## Decision

- **Public API v1 only**, behind a `CompanyCamApi` class with a fake for development.
- **OAuth per company**, not pasted access tokens: those are tied to one person and expire.
- **The app finishes the connection.** CompanyCam returns to the web app, which sends the code with
  the user's own sign-in. A public callback would let someone attach a stranger's account to their
  company by sending them the approval link.
- **Photos are copied to our storage** instead of shown from CompanyCam, because renders,
  proposals and handover packs must keep working if the photo or the account goes away.
- **Someone picks the CompanyCam project.** Matching by address would guess wrong on multi-unit
  addresses and put one client's photos in another's project.
- **One sync job reads the whole list every time** and skips what `companycam_photos` already has.
  Photos can be uploaded days after they were taken, so "newer than the last sync" would miss some,
  and 100 photos cost one request.
- **Webhooks for speed, a scan for certainty**, as CompanyCam disables webhooks after errors.
- **Tokens encrypted by the application** (`SecretBox`), since they open an account outside Nechtr.

## Consequences

- Storage holds a second copy of each photo; the per-project limit bounds it.
- Edits made in CompanyCam after the copy do not show in Nechtr.
- A refresh holds a database connection during one call to CompanyCam, at most once a day per
  company.
- `SecretBox` and `INTEGRATIONS_SECRET` are ready for the next integration with stored tokens.
