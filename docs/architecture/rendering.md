# Rendering: night renders through Replicate

```
app ── POST /v1/projects/{id}/scenes/{sceneId}/renders ──▶ API   (render.request)
        one transaction: freeze the design (placements + fixture specs) and the prompt into
        `renders`, enqueue `render.generate`, audit render.requested
        ◀── 202 { render (queued), job }
worker: RenderHandler
        1. presigned GET URL of the scene photo
        2. POST /v1/models/{owner}/{name}/predictions on Replicate
        3. save the prediction id on the render (a retry resumes it, never pays twice)
        4. poll GET /v1/predictions/{id} until succeeded, failed or canceled
        5. download the image (replicate.delivery only), PUT it to S3 as a `render` media asset,
           set renders.output_media_id, audit render.completed (actor: system)
app ── GET /v1/projects/{id}/renders/{renderId} or GET /v1/jobs/{jobId}
```

- **Status** comes from the job (`queued`, `rendering`, `succeeded`, `failed`), so the sweeper's
  deadline and stall handling show up on the render with no extra code. The one exception is
  `removed`: staff took the image down after a [report](content-reports.md).
- **Permission**: the person must have allowed `night_render`; checked on request and right before
  the photo is sent. See [AI permissions](ai-permissions.md).
- **Retries**: network errors, 429 and 5xx from Replicate retry with the job's backoff. A refused
  request (other 4xx) or a failed prediction fails at once with `provider_rejected` or
  `render_failed`.
- **Prompt**: `render-prompt.ts` turns the frozen design into text: each fixture's type, position
  (share of width and height), beam, aim, colour temperature, brightness and label, plus the
  catalog's render hints. It is deterministic and stored with the render.
- **Model**: `REPLICATE_RENDER_MODEL` (default `black-forest-labs/flux-kontext-pro`).
  `buildModelInput` maps prompt and photo onto that model's input names; add a case per model.
- Replicate deletes prediction inputs and outputs after an hour, which is why the image is copied
  to S3 right away.

## Next steps for render accuracy

- Draw fixture markers (or a light mask) on a copy of the photo and send it as a control image,
  so position does not depend on the model reading percentages from text.
- Webhooks instead of polling (`webhook-signature` HMAC check), once the API has a public URL.
- Record cost per render (`jobs.cost_micro_usd`) from prediction metrics.
