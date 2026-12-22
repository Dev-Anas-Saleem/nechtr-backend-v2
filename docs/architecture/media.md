# Media: photos and renders in S3

Photos and renders never pass through the API. The API hands out short-lived presigned URLs and
keeps a `media_assets` row that says where each file is and whether it arrived.

## Upload flow

```
app ── POST /v1/projects/{id}/media/uploads {contentType, byteSize} ──▶ API
        ◀── media (status=pending) + presigned PUT URL (15 min)
app ── PUT bytes, with the returned Content-Type header ─────────────▶ S3
app ── POST /v1/projects/{id}/media/{mediaId}/complete ──────────────▶ API
        API: HEAD the object → size and type match → status=ready, audit media.uploaded
                             → missing → 409 upload_missing (PUT again, then retry)
                             → too big or wrong type → delete object, status=failed
app ── PUT /v1/projects/{id}/scenes/{sceneId}/photo {mediaId, version} ─▶ API
```

- Accepted photo types: JPEG, PNG and WebP (the app converts HEIC to JPEG first). Size limit:
  `MEDIA_MAX_UPLOAD_BYTES`, checked when the upload starts and again on `complete`, because a
  presigned PUT cannot cap the size by itself.
- The content type is part of the signature, so a PUT with another `Content-Type` fails at S3.
- Keys: `companies/{companyId}/projects/{projectId}/media/{mediaId}.{ext}`. The company prefix
  allows per-company IAM conditions and cleanup later.
- Downloads: every `MediaDto` that is `ready` carries a presigned GET URL valid for
  `MEDIA_DOWNLOAD_URL_TTL_SECONDS`. CloudFront signed URLs replace these when the CDN lands.
- Photos also arrive from CompanyCam; the worker stores those itself (see
  [CompanyCam photo sync](companycam.md)).
- `ObjectStorage` is an abstract class; `S3ObjectStorage` is the real one and the e2e tests use an
  in-memory fake (`test/fakes/memory-object-storage.ts`).

## Still to come

- Lifecycle rule to expire objects of uploads left `pending` for more than a day
- Thumbnails, and image width and height read from the file instead of the app
- CloudFront in front of the bucket
