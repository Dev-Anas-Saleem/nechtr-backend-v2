# CompanyCam photo sync

Many contractors already photograph every job with CompanyCam. A company connects its account once,
links a CompanyCam project to a Nechtr project, and its photos come in as site photos, ready to use
on a scene. The sync goes one way: nothing in CompanyCam is changed, apart from the webhook Nechtr
registers there.

## Flow

```
settings   POST /v1/integrations/companycam/connect ─▶ authorizeUrl, opened in the browser
           contractor approves; CompanyCam returns to the app with ?code&state
           POST /v1/integrations/companycam/complete {code, state} ─▶ connected
project    GET  /v1/integrations/companycam/projects?q=oak hill ─▶ pick one
           PUT  /v1/projects/{id}/companycam {companyCamProjectId} ─▶ linked, sync queued
worker     companycam.sync: list photos, copy the new ones to S3, add them to the project's media
later      CompanyCam webhook, hourly check, or POST /v1/projects/{id}/companycam/sync
```

`GET /v1/projects/{id}/companycam` shows the link, whether a sync is running, how many photos came
in or were left out, and why the last sync failed. The photos are in `GET /v1/projects/{id}/media`.

Owners and admins (`company.settings.edit`) connect and disconnect. Anyone with `project.edit`
links projects and asks for a sync.

## Rules

- **A photo comes in once.** `companycam_photos` lists what a project has taken in. A retry, a
  second webhook or a relink never copies a photo again.
- **Copies stay.** Photos deleted, edited or moved in CompanyCam, unlinking and disconnecting all
  leave the photos in Nechtr, because a design may be built on them.
- **Format.** The original is used when it is JPEG, PNG or WebP and within
  `MEDIA_MAX_UPLOAD_BYTES`, else CompanyCam's web version. If neither fits, the photo is counted as
  skipped. The type is read from the file's bytes.
- **Limit.** `COMPANYCAM_MAX_PHOTOS_PER_PROJECT`, newest first.
- **Download failures** are not recorded, so the next attempt tries those photos again.

## Keeping up with new photos

CompanyCam calls `POST /v1/webhooks/companycam/{connectionId}` for `photo.created` and
`photo.updated` (which includes a move to another project). The call is checked against
`X-CompanyCam-Signature` and only says which project to look at; the photos are always read through
the API. Calls that arrive while a sync is waiting share it.

CompanyCam only calls https addresses, so no webhook is registered when `PUBLIC_API_BASE_URL` is
http, and it turns a webhook off after repeated errors. An hourly check of automatic links covers
both. It leaves out projects that are handed over, in service or lost.

## Tokens

Access tokens last a day and refresh tokens work once, so a refresh holds a lock on the connection
row and everyone else waits for the new pair. Tokens and the webhook secret are encrypted with
AES-256-GCM under `INTEGRATIONS_SECRET`. When CompanyCam refuses the refresh token, the connection
becomes `needs_reconnect`; connecting again picks up the same links. Connecting a different
CompanyCam account removes them.

The `state` ties the approval to the user and company that started it, for 15 minutes.

## Setting it up

1. In CompanyCam's web app, as an admin or manager: Integrations > Applications > New Application.
   It needs a paid plan or a trial.
2. Permissions: companies, projects and photos read; webhooks write and destroy.
3. Redirect address: `<WEB_APP_URL>/settings/integrations/companycam`, or set
   `COMPANYCAM_REDIRECT_URI`.
4. Set `COMPANYCAM_CLIENT_ID`, `COMPANYCAM_CLIENT_SECRET`, `INTEGRATIONS_SECRET` and
   `COMPANYCAM_PROVIDER=companycam` for the API and the worker.

CompanyCam has a [partner program](https://developers.companycam.com/partnering) for integrations
offered to all its customers. Ask them whether an application has to join it before other companies
can approve it.

## Trying it with a real account

The web app's return page does not exist yet. Until it does, register the redirect address
`http://localhost:5173/settings/integrations/companycam`, open `authorizeUrl` and approve. The page
that follows fails to load, but its address holds `code` and `state`; send both to `complete`.

## Not verified yet

Built from CompanyCam's published API description (public API v1) and tested against a stand-in
server, not a real account. Check first with a real one: the photo version names (`original`,
`web`), and that webhook payloads carry `project_id`.
