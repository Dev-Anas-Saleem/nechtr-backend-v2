# Design videos: motion clips and AI avatar presentations

Roadmap 5.5. A finished night render becomes a short video the contractor can show at the kitchen
table or send to the homeowner. Two kinds, both made by the worker and ending with a notification,
like renders:

- **motion**: an image-to-video model on Replicate animates the render.
  - `lights_on` (default) starts on the daytime photo and ends on the night render, so the
    homeowner watches dusk fall and the lights come on.
  - `night_drift` is a slow camera push in over the night render.
- **presenter**: the contractor's AI avatar (HeyGen) talks through the design in front of the
  render, with a script built from the design that they can edit first.

```
app ── POST /v1/projects/{id}/videos { renderId, kind, ... } ──▶ API   (video.request)
        one transaction: check the render is finished, pick the presenter, freeze the prompt or
        the script into `design_videos`, enqueue `video.generate`, audit video.requested
        ◀── 202 { video (queued), job }
worker: VideoHandler
   motion:    presigned URLs of the photo and the render → Replicate prediction
              (start_image / end_image) → save the prediction id → poll → download
   presenter: presigned URL of the render → HeyGen POST /v3/videos (Idempotency-Key = video id)
              → save the HeyGen id → poll GET /v3/videos/{id} → download the presigned file
   both:      PUT to S3 as a `video` media asset, set output_media_id, audit video.completed
   job ends → notify.job_finished → "Your design video is ready" (in-app + push)
app ── GET /v1/projects/{id}/videos/{videoId} (download URL once succeeded)
```

## Routes

| Route                                                           | Permission              | What                                                  |
| --------------------------------------------------------------- | ----------------------- | ----------------------------------------------------- |
| `POST /v1/projects/{id}/videos`                                 | `video.request`         | make a video (202 with the job; `Idempotency-Key` ok) |
| `GET /v1/projects/{id}/videos/script?renderId=&presenterId=`    | `video.request`         | the default presenter script, to edit before asking   |
| `GET /v1/projects/{id}/videos[?renderId=]`, `GET .../{videoId}` | `project.read`          | videos, newest first, with status and download URL    |
| `POST/GET/PATCH/DELETE /v1/video-presenters`                    | `company.settings.edit` | the company's AI avatars (GET needs `company.read`)   |

Request body: `renderId`, `kind` (`motion` or `presenter`); motion takes `style` and
`durationSeconds` (5 or 10); presenter takes `presenterId` and `script` (up to 3,000 characters).
Options for the other kind are refused with 400 `invalid_video_options`.

Refusals: 409 `render_not_ready` (the render has no image yet), 409 `presenter_required` (no
`presenterId`, the requester has no avatar of their own and the company has more than one),
409 `style_not_supported` (`lights_on` with a model that cannot end on a frame).

403 `ai_permission_required` and 409 `presenter_permission_required` are about
[permission to use the AI services](ai-permissions.md).

## AI avatars (presenters)

The avatar is made in HeyGen (an avatar look or a digital twin from a short clip of the
contractor, and optionally a cloned voice). Nechtr stores its `avatarId`, an optional `voiceId`
(empty uses the avatar's own voice), a display `name` and which team member it is of (`userId`,
one live avatar per member). A presenter video without `presenterId` uses the requester's own
avatar, else the company's only one. Archiving keeps old videos' presenter name.

## The script

`video-script.ts` builds the default words from the render's frozen design, the client's first
name and the company name: a greeting, the fixture count by type ("3 path lights and 2
spotlights"), up to four labelled features ("the oak tree, the front walk"), the most common
colour temperature in words, and a closing line. It is deterministic, so the preview and the
video match. Whatever is sent (default or edited) is frozen on the video row.

## Recovery

- **Never pay twice.** The provider's job id is saved the moment it is accepted; a retry polls
  that job instead of starting another. HeyGen also gets our video id as `Idempotency-Key`, which
  covers a crash between its answer and our save.
- **Long waits are not stalls.** Videos take minutes, longer than `JOB_STALLED_AFTER_SECONDS`
  (300). The job runner now touches a running job's row a few times per stall window
  (`startHeartbeat` in `job-runner.service.ts`), so only a worker that really died is requeued.
  The attempt limit is 30 minutes and the job deadline 2 hours.
- **Errors**: network, 429 and 5xx retry with the job's backoff. A refused request or a failed
  video fails at once (`provider_rejected`, `video_failed`); a missing key gives
  `provider_not_configured`; a file over `VIDEO_MAX_BYTES` gives `video_too_large`.

## Providers

- **Motion**: `REPLICATE_VIDEO_MODEL`, default `kwaivgi/kling-v2.1`. `buildMotionInput`
  (`motion-video.ts`) maps the prompt and frames onto its inputs (`start_image`, `end_image` in
  `pro` mode, `duration`, `negative_prompt`); add a case and `supportsEndFrame` when switching.
  Like renders, Replicate fetches the images from presigned S3 URLs, so real videos need a real
  bucket. The input names are not yet checked against a live call.
- **Presenter**: HeyGen v3 (`/v3/videos`; v1 and v2 reached end of support on 31 October 2026),
  `x-api-key` header, 16:9 at 1080p, the render as the background image. HeyGen's default engine
  moves from Avatar IV to Avatar 6 on 1 January 2027; we leave `engine` unset to follow it.
- **Fake** (`VIDEO_PROVIDER=fake`, `AVATAR_PROVIDER=fake`, development only, refused in
  production): stores a 2 KB placeholder clip (`fake-video.ts`), so the flow runs with no keys.

## Next steps

- Share a video with the homeowner through a client link, next to the proposal.
- HeyGen and Replicate webhooks instead of polling, once the API has a public URL.
- Record cost per video from provider metrics; a per-company monthly video allowance with
  subscriptions (phase 6).
- List the account's HeyGen avatars and voices in the app when adding a presenter.
