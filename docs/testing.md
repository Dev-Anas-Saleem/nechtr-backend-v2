# Trying the backend end to end

Three levels, each building on the one before:

1. **No keys at all**: everything runs on your machine. Renders are "fake" (the photo is copied
   as the result) and pushes are printed in the worker log. Proves the whole flow works.
2. **Real renders**: add a Replicate key and a real S3 bucket.
3. **Real sign-in and push**: add Firebase.

## 1. Run it locally with no keys

You need Docker and Node 22.

```bash
npm install
cp .env.example .env               # local defaults: dev sign-in, local S3, fake renders, logged pushes
docker compose up -d postgres redis s3
npm run db:migrate
npm run db:seed                    # adds the "Nechtr Demo" brand with 6 sample fixtures
```

Then, in two terminals:

```bash
npm run start:dev                  # API on http://localhost:3000
npm run start:worker:dev           # worker: runs renders and notifications
```

`.env` is read automatically by the API, the worker, `db:migrate` and `db:seed`.

### The one-command check

With both running:

```bash
npm run smoke                      # or: npm run smoke -- ~/Pictures/yard.jpg
```

It does what the app will do and prints each step: sign in, create a company, a project and a
scene, upload a photo to storage, place two catalog fixtures, request a render, wait for it,
read the "render ready" notification and the project's audit history. It ends with
`All steps passed.`

### If something fails

- **`storage_not_configured` (503) on upload**: the API running on port 3000 has no `S3_BUCKET`.
  Usually an older API is still holding the port: a `docker compose up --build` API container or
  another terminal. Stop it (`docker compose --profile app down`, close other terminals), then start
  the API again from the repo folder. Its first log lines warn when `S3_BUCKET` is missing.
- **Postgres "superuser password is not specified"**: a Postgres container that compose did not
  create. `docker compose down -v`, remove it with `docker rm -f <name>`, then start again.

### Look around

- **Swagger UI**: http://localhost:3000/docs. Click **Authorize** and enter `dev:anas:anas@example.com`
  as the token, then add the `X-Company-Id` header on company routes.
- **Stored files**: http://localhost:9090/nechtr-media-dev lists the bucket (S3Mock has no
  console). Open a file with http://localhost:9090/nechtr-media-dev/<key>.
- **Pushes**: the worker log shows `Push (not sent: PUSH_PROVIDER=log)` with the title and data.

## 2. The flow by hand, with curl

With `AUTH_MODE=dev`, the token is `dev:<any-id>:<email>`. The same id is the same user.

```bash
API=http://localhost:3000
AUTH="Authorization: Bearer dev:anas:anas@example.com"

# Company (you become its owner). Every later call names it with X-Company-Id.
COMPANY=$(curl -s -X POST $API/v1/companies -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"name":"Glow Lighting"}' | jq -r .id)
H=(-H "$AUTH" -H "X-Company-Id: $COMPANY" -H 'Content-Type: application/json')

# Project and scene
PROJECT=$(curl -s -X POST $API/v1/projects "${H[@]}" -d '{"name":"Johnson residence"}' | jq -r .id)
SCENE=$(curl -s -X POST $API/v1/projects/$PROJECT/scenes "${H[@]}" -d '{"name":"Front yard"}' | jq -r .id)

# Photo: ask for an upload URL, PUT the file there, then confirm
SIZE=$(wc -c < yard.jpg)
UPLOAD=$(curl -s -X POST $API/v1/projects/$PROJECT/media/uploads "${H[@]}" \
  -d "{\"contentType\":\"image/jpeg\",\"byteSize\":$SIZE}")
MEDIA=$(echo "$UPLOAD" | jq -r .media.id)
curl -s -X PUT "$(echo "$UPLOAD" | jq -r .upload.url)" -H 'Content-Type: image/jpeg' --data-binary @yard.jpg
curl -s -X POST $API/v1/projects/$PROJECT/media/$MEDIA/complete "${H[@]}"
curl -s -X PUT $API/v1/projects/$PROJECT/scenes/$SCENE/photo "${H[@]}" \
  -d "{\"mediaId\":\"$MEDIA\",\"version\":1}"

# Pick fixtures from the catalog and place them (x and y are 0..1 of the photo)
curl -s "$API/v1/catalog/fixtures?fixtureType=spot" -H "$AUTH" | jq '.items[] | {id, name}'
FIXTURE=<an id from the list>
curl -s -X POST $API/v1/projects/$PROJECT/scenes/$SCENE/placements "${H[@]}" \
  -d "{\"fixtureId\":\"$FIXTURE\",\"x\":0.3,\"y\":0.75,\"aimDeg\":0,\"label\":\"Oak tree\"}"

# Render (202 Accepted). Poll until status is succeeded (a few seconds when fake, up to a minute on Replicate)
RENDER=$(curl -s -X POST $API/v1/projects/$PROJECT/scenes/$SCENE/renders "${H[@]}" | jq -r .render.id)
curl -s $API/v1/projects/$PROJECT/renders/$RENDER "${H[@]}" | jq '{status, error, url: .output.url}'

# Notification and history
curl -s $API/v1/notifications "${H[@]}" | jq '.items[0], .unreadCount'
curl -s "$API/v1/audit-events?projectId=$PROJECT" "${H[@]}" | jq '[.items[].action]'
```

## 3. Real night renders (Replicate)

Replicate downloads the scene photo from a URL, so the photo must be somewhere the internet can
reach. The local S3Mock is not, so use a real S3 bucket for this level.

1. **Replicate key**: create one at replicate.com (Account, API tokens). Billing must be set up.
2. **S3 bucket**: create a private bucket (for example `nechtr-media-dev`) and an IAM user or
   profile with `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on it. To upload from a
   browser later (the web app), also add a CORS rule allowing `PUT` from your web origin.
3. In `.env`:

   ```bash
   RENDER_PROVIDER=replicate
   REPLICATE_API_TOKEN=r8_...
   S3_BUCKET=<your bucket>
   AWS_REGION=<its region>
   # remove S3_ENDPOINT and S3_FORCE_PATH_STYLE, and use your AWS keys or AWS_PROFILE
   ```

4. Restart the API and worker, then `npm run smoke -- path/to/a/real/yard-photo.jpg`. Use a
   real daytime photo of a house; the sample image is too small for a meaningful render.

The first real render is also the check that the model's input names are right
(`black-forest-labs/flux-kontext-pro`, see `buildModelInput` in `replicate.client.ts`). If
Replicate refuses the request, the render fails with `provider_rejected` and the message
Replicate gave; the worker log has the full response. A render usually takes 10 to 60 seconds.

## 4. Real sign-in and push (Firebase)

1. Create a Firebase project and enable a sign-in method (email/password is simplest).
2. Create a service account key (Project settings, Service accounts) and put the JSON on one line
   in `FIREBASE_SERVICE_ACCOUNT_JSON`, or point `GOOGLE_APPLICATION_CREDENTIALS` at the file.
3. In `.env`: `AUTH_MODE=firebase`, `FIREBASE_PROJECT_ID=<project id>`, `PUSH_PROVIDER=fcm`.
4. The app signs in with the Firebase SDK and sends the ID token as `Authorization: Bearer …`.
   After sign-in it calls `POST /v1/me/devices` with its FCM token; renders then push to it.

Without the app yet, you can get an ID token from the Firebase Auth REST API
(`accounts:signInWithPassword`) for a test user and use it with curl or Swagger.

## Automated tests

```bash
npm test             # unit tests, no services needed
npm run test:e2e     # the real API and worker against PostgreSQL and Redis (fakes for S3,
                     # Replicate and push); needs: docker compose up -d postgres redis
```
