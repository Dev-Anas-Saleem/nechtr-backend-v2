# 0010: Design videos: one job type, poll with a runner heartbeat, frozen inputs

**Status:** Accepted, 2026-12-20

## Context

Roadmap 5.5 adds short videos of a design: a motion clip from the night render (Replicate) and the
contractor's AI avatar presenting it (HeyGen). Both are paid, take minutes rather than seconds,
and must survive worker restarts without paying twice. Three things needed a decision: how the
two kinds fit the job framework, how a job that legitimately runs for ten minutes avoids being
treated as stalled, and what a video is made from.

## Decision

- **One job type, `video.generate`, on the `video` queue, for both kinds.** The row in
  `design_videos` says which provider runs it. Both kinds share the same recovery, storage,
  audit and notification code; only the provider calls differ.
- **Poll, with a heartbeat in the job runner.** Like renders, the handler saves the provider's
  job id as soon as it is accepted and polls until it ends. The runner now touches a running
  job's `updated_at` every third of `JOB_STALLED_AFTER_SECONDS`, conditional on the same attempt,
  so the sweeper only requeues attempts whose worker really died. This helps every long job, not
  just videos. Webhooks were rejected for now: the API has no public URL in development, and a
  webhook still needs polling as the fallback.
- **Every video starts from a finished render**, and what is sent to the provider (the motion
  prompt, or the avatar's script) is frozen on the row when it is requested. A video can always
  be explained, and changing the design later does not change a video already sent.
- **Avatars are made in HeyGen; Nechtr stores their ids** (`video_presenters`, one live avatar per
  member). Making digital twins needs the contractor's consent and HeyGen's own flow; copying it
  would add no value.
- **HeyGen v3**, since v1 and v2 reached end of support on 31 October 2026.

## Consequences

- A worker that dies mid-video is detected within `JOB_STALLED_AFTER_SECONDS`, and the retry
  resumes the same provider job.
- Each heartbeat is one small UPDATE per running job every 100 s by default.
- The Kling input names (`start_image`, `end_image`, `mode`) and HeyGen's response shape are coded
  from their documentation and still need one check with real keys.
