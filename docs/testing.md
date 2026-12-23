# Trying the backend end to end

Three levels, each building on the one before:

1. **No keys at all**: everything runs on your machine. Renders are "fake" (the photo is copied
   as the result), videos are a tiny placeholder clip, and pushes are printed in the worker log.
   Proves the whole flow works.
2. **Real renders and videos**: add a Replicate key (and a HeyGen key for avatar videos) and a
   real S3 bucket.
3. **Real sign-in and push**: add Firebase.

## 1. Run it locally with no keys

You need Docker and Node 22.

```bash
npm install
cp .env.example .env               # local defaults: dev sign-in, local S3, fake renders, logged pushes
docker compose up -d postgres redis s3
npm run db:migrate
npm run db:seed                    # demo brand, 6 fixtures, accessories, bundle rules, a supplier,
                                   # and a demo company with two clients for dev:anas
```

Then, in two terminals:

```bash
npm run start:dev                  # API on http://localhost:3000
npm run start:worker:dev           # worker: renders, videos, voice parsing, PDFs, email/SMS, notifications
```

`.env` is read automatically by the API, the worker, `db:migrate` and `db:seed`.

### The one-command check

With both running:

```bash
npm run smoke                      # or: npm run smoke -- ~/Pictures/yard.jpg
```

It does what the app will do and prints each step: sign in, create a company, invite an installer
who joins through the emailed link, create a project and a scene, upload a photo to storage, place two catalog fixtures, request a render, wait for it,
read the "render ready" notification and the project's audit history. Then design videos: a
"lights on" clip from the render (daytime photo to night), the company's AI avatar added, its
script previewed, and a presenter video made, each with its "video ready" notification. Then the
Voice-to-BOM
part: start a parts list (BOM) from the design, send a spoken list as text, confirm the matches
(one by hand, which teaches the company a nickname), price it with the demo supplier and export
the order CSV. Then the site survey: measured areas, the garage outlet, a catalog transformer and
two wire runs, one too long for the 12 V tap; the voltage-drop check flags its fixtures, applying
the suggestion fixes it, and the BOM gets cable by gauge and the transformer from the survey. Then
the lighting plan: a blank grid in feet, the transformer and a zone, the front walk run drawn with
four path lights and the photo's fixture (linked to its placement); the plan measures the run,
sends the lengths to the survey, shows each fixture's voltage, and the worker prints the installer
plan PDF. Then the business side: create the client and their property first (the project
belongs to that property), set the company's labor rate, markup, tax and deposit, move the project
to the `proposed` stage, make a branded PDF, email it to the client as a secure link, open that
link as the homeowner (no sign-in) and read the "opened your link" notification. Then
proposals: write one with good, better and best options from the BOM, send it (prices freeze, the
PDF is made, the project moves to `proposed`), open it as the homeowner, choose "Better" and sign,
then check the signed copy (one extra page: the signature certificate), the project at `won`, and
the "signed proposal" notification. Then leads and booking: add a lead source with a website
form, change its heading and load the ready-made form and its embed script, post the form as a homeowner (no sign-in), read the "new lead" notification, book a night
demo for the lead (it becomes `booked` and the homeowner's text shows in the worker log), see a
second booking at the same time refused with `schedule_conflict`, move the demo an hour, convert
the lead into a client, property and project (the demo moves onto the project), and read the team
calendar feed. Then getting paid: the company's free trial and render count, Stripe onboarding
(fake), a signed `account.updated` webhook that turns online payments on, a deposit invoice from the
signed proposal emailed as a link, the homeowner opening it and paying (a signed
`checkout.session.completed` webhook), and the invoice marked paid with a "paid" notification. Then
delivery: supplier orders drafted from the signed option's BOM (one per supplier), sent (the
supplier's email shows in the worker log), confirmed and received; the install job with the
company checklist and an install day, every step ticked, an after photo, cable used and a moved
light written to the plan, then completed (`installed`); the handover with timer settings, the
night walkthrough booked, every light aimed, a punch item, the client's sign-off with it as a
follow-up (`handed_over`), the handover pack PDF, and the final invoice the sign-off drafted,
issued and paid by check. Then the marketplace: brands
browsed, the same wire compared between two suppliers, one cart filled from both and checked out
into one shop stock order per supplier, both sent. Then client care: the asset register the sign-off built (lights and
transformers with warranty dates), a "Care Plus" plan sold for the property (the project moves to
`in_service` and the first term's invoice is drafted), the first maintenance visit opened and
booked two weeks out, its checklist ticked, one light cleaned and a labor warranty claim opened
on it, and the visit completed with its service report PDF sent to the client. Then smart
controls: the client's controller linked with a fake serial number and pairing code (it joins the
asset register and comes online), a zone named, two zones switched on from the office, and a
"Dusk to 11" sunset schedule pushed to the controller with this week's on and off times. Last come the app store rules: the render reported to Nechtr support, and a second person's
account deleted together with the company they own. It ends with `All steps passed.` and prints the client link,
which you can open in a browser to see the signed PDF.

Voice parsing needs no key: `VOICE_PARSER=rules` (the default) reads the transcript with built-in
rules. `db:seed` is safe to run again; it updates the demo data in place.

Email and SMS need no keys either: `EMAIL_PROVIDER=log` and `SMS_PROVIDER=log` (the defaults)
print each message, with its link, in the worker log as `Email (not sent: ...)`.

CompanyCam needs no account: `COMPANYCAM_PROVIDER=fake` is a made-up one with two projects. To try
a real account, see [CompanyCam photo sync](architecture/companycam.md#trying-it-with-a-real-account).

Smart controllers need no hardware: outside production the `fake` provider links any serial
starting with `FAKE-` (pairing code anything but `000000`). See
[smart controls](architecture/smart-controls.md#providers-the-adapter).

Stripe needs no keys: `STRIPE_PROVIDER=fake` returns fake links, and the smoke test signs its own
webhooks with `STRIPE_WEBHOOK_SECRET`. For Stripe test mode see
[billing and payments](architecture/billing-and-payments.md#setting-it-up-for-real). Set
`EMAIL_PROVIDER=ses` or `SMS_PROVIDER=twilio` to send for real (see
[operations](operations.md#environment-variables)).

`db:seed` also makes "Demo Landscape Lighting", owned by the dev user `anas`, with two clients,
their properties and a project each. It prints the `X-Company-Id` to use with
`dev:anas:anas@example.com`. The demo company buys from the demo supplier and has draft proposal
1001 (good, better, best) on the Johnson project, ready to send, and a site survey on the same
project whose "Back oaks" run fails the voltage-drop check until you apply the suggestion. The
same project has a lighting plan with both runs drawn; `POST .../plan/sync-survey` sends its
lengths to the survey and `POST .../plan/pdf` prints it. It also has a lead pipeline: a
"Website form" source (the seed prints its form address; open it in a browser to
see and send the form), three leads (new, contacted, booked)
and a night demo booked two days ahead. Its Stripe account is a connected fake that can take
payments, and `anas` is made a `super_admin`, so `/v1/admin` routes work with the same token. The
company has its own install checklist (a copy of the built-in one to edit), and the demo supplier
takes orders by email (`orders@demo-supply.example`, printed in the worker log). Running
`db:seed` on a database seeded before adds these to the existing demo company.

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

# Client and their property (one call), then a project at that property
CUSTOMER=$(curl -s -X POST $API/v1/customers "${H[@]}" -d '{"name":"Dana Johnson",
  "email":"dana@example.com","phone":"(512) 555-0100","preferredChannel":"email",
  "property":{"addressLine1":"12 Oak Lane","city":"Austin","region":"TX","postalCode":"78701"}}')
PROPERTY=$(echo "$CUSTOMER" | jq -r '.properties[0].id')

# Project and scene
PROJECT=$(curl -s -X POST $API/v1/projects "${H[@]}" \
  -d "{\"name\":\"Johnson residence\",\"propertyId\":\"$PROPERTY\"}" | jq -r .id)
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
# Allow the outside AI services first, as the app does after showing what is sent and to whom.
curl -s $API/v1/me/ai-permissions "${H[@]}" | jq -r '.[] | "\(.feature) \(.disclosureVersion)"' |
  while read -r FEATURE VERSION; do
    curl -s -X POST $API/v1/me/ai-permissions/$FEATURE/allow "${H[@]}" \
      -d "{\"disclosureVersion\":\"$VERSION\"}" | jq -c '{feature, status}'
  done

RENDER=$(curl -s -X POST $API/v1/projects/$PROJECT/scenes/$SCENE/renders "${H[@]}" | jq -r .render.id)
curl -s $API/v1/projects/$PROJECT/renders/$RENDER "${H[@]}" | jq '{status, error, url: .output.url}'

# Notification and history
curl -s $API/v1/notifications "${H[@]}" | jq '.items[0], .unreadCount'
curl -s "$API/v1/audit-events?projectId=$PROJECT" "${H[@]}" | jq '[.items[].action]'
```

### Voice-to-BOM by hand

Continuing in the same shell, with `$PROJECT` from above:

```bash
# Start a BOM from the placed fixtures; bundle rules add wire, transformers, connectors, stakes
BOM=$(curl -s -X POST $API/v1/projects/$PROJECT/boms "${H[@]}" -d '{"name":"Parts"}' | jq -r .id)

# The phone turns speech into text and sends the transcript (202 Accepted, parsed by the worker)
CAPTURE=$(curl -s -X POST $API/v1/projects/$PROJECT/boms/$BOM/voice "${H[@]}" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"transcript":"six mushroom lights and four brass bullets"}' | jq -r .capture.id)
curl -s $API/v1/projects/$PROJECT/boms/$BOM/voice/$CAPTURE "${H[@]}" \
  | jq '.status, [.items[] | {index, quantity, phrase, top: .matches[0].fixture.name}]'

# Confirm: one entry per item, with the fixture you mean (a different one than the top match
# is remembered as a company nickname)
curl -s -X POST $API/v1/projects/$PROJECT/boms/$BOM/voice/$CAPTURE/apply "${H[@]}" \
  -d '{"items":[{"index":0,"fixtureId":"<id>","quantity":6}]}' | jq .learnedNicknames

# Suppliers, pricing and the order file
curl -s $API/v1/suppliers "${H[@]}" | jq '.[] | {id, name}'
curl -s -X PUT $API/v1/company-suppliers/<supplier id> "${H[@]}" -d '{"discountPct":10,"preferred":true}'
curl -s $API/v1/projects/$PROJECT/boms/$BOM/pricing "${H[@]}" | jq '.[0] | {subtotalCents, missingLineIds}'
curl -s "$API/v1/projects/$PROJECT/boms/$BOM/export.csv?supplierId=<supplier id>" "${H[@]}"
```

### Pricing, a PDF and the client link by hand

Continuing with `$PROJECT` (it must belong to a property whose client has an email):

```bash
# Company pricing: read the version, then change what you need
V=$(curl -s $API/v1/companies/current/settings "${H[@]}" | jq .version)
curl -s -X PATCH $API/v1/companies/current/settings "${H[@]}" \
  -d "{\"version\":$V,\"laborRateCents\":8500,\"markupPercent\":35,\"taxRatePercent\":8.25}"

# Move the project along the pipeline (lead, design, proposed, won, ...)
PV=$(curl -s $API/v1/projects/$PROJECT "${H[@]}" | jq .version)
curl -s -X PATCH $API/v1/projects/$PROJECT "${H[@]}" -d "{\"version\":$PV,\"stage\":\"proposed\"}"

# Branded PDF (202 Accepted, made by the worker). Poll until status is ready
DOC=$(curl -s -X POST $API/v1/projects/$PROJECT/documents "${H[@]}" \
  -H "Idempotency-Key: $(uuidgen)" -d '{"kind":"project_summary"}' | jq -r .document.id)
curl -s $API/v1/documents/$DOC "${H[@]}" | jq '{status, pageCount, downloadUrl}'

# Send it to the client as a secure link (email or sms); the worker log shows the message
SENT=$(curl -s -X POST $API/v1/documents/$DOC/send "${H[@]}" -d '{"channel":"email"}')
curl -s $API/v1/messages/$(echo "$SENT" | jq -r .message.id) "${H[@]}" | jq '{status, recipient}'

# The homeowner's side, no sign-in: a browser is redirected to the PDF, JSON shows the summary
curl -s -H 'Accept: application/json' "$(echo "$SENT" | jq -r .link.url)" | jq
curl -s $API/v1/notifications "${H[@]}" | jq '.items[0].title'
```

### A proposal, sent and signed, by hand

```bash
# Good, better and best: from a BOM of the project, or a cost typed in, plus labor and a discount
PROP=$(curl -s -X POST $API/v1/projects/$PROJECT/proposals "${H[@]}" -d '{
  "options":[{"name":"Good","materialCostCents":120000,"laborHours":6},
             {"name":"Better","materialCostCents":185000,"laborHours":9,"discountCents":10000},
             {"name":"Best","materialCostCents":290000,"laborHours":14}],
  "recommendedOption":1}' | jq -r .id)
curl -s $API/v1/proposals/$PROP "${H[@]}" | jq '.options[] | {name, total: .price.totalCents}'

# Send it: prices freeze, the PDF is made, the project moves to proposed
URL=$(curl -s -X POST $API/v1/proposals/$PROP/send "${H[@]}" -d '{"channel":"email"}' | jq -r .link.url)
TOKEN=${URL##*/}

# The homeowner's side, no sign-in: read it, choose an option, sign (wait a second for the PDF)
OPTION=$(curl -s $API/v1/public/links/$TOKEN/proposal | jq -r '.options[1].id')
curl -s -X POST $API/v1/public/links/$TOKEN/proposal/sign -H 'Content-Type: application/json' \
  -d "{\"optionId\":\"$OPTION\",\"signerName\":\"Pat Johnson\",\"agree\":true}" | jq '{status, signedAt}'

# The contractor's side: the evidence, the signed copy, and the project now won
curl -s $API/v1/proposals/$PROP/signature "${H[@]}" | jq '{optionName, totalCents, documentSha256, ipAddress}'
curl -s $API/v1/projects/$PROJECT "${H[@]}" | jq .stage
```

### A site survey and the voltage-drop check, by hand

```bash
S=$API/v1/projects/$PROJECT/survey
curl -s -X POST $S "${H[@]}" -d '{"soilType":"clay","hasIrrigation":true}' | jq .id
OUTLET=$(curl -s -X POST $S/power-sources "${H[@]}" \
  -d '{"label":"Garage outlet","kind":"outlet","circuitAmps":20,"gfci":true}' | jq -r .id)

# A catalog transformer (capacity and taps come with it) and a long run of spotlights
TX_MODEL=$(curl -s "$API/v1/catalog/accessories?q=DEMO-TX-300" "${H[@]}" | jq -r '.items[0].id')
SPOT=$(curl -s "$API/v1/catalog/fixtures?q=DEMO-SPOT-35" "${H[@]}" | jq -r '.items[0].id')
TX=$(curl -s -X POST $S/transformers "${H[@]}" \
  -d "{\"label\":\"T1\",\"accessoryId\":\"$TX_MODEL\",\"powerSourceId\":\"$OUTLET\"}" | jq -r .id)
curl -s -X POST $S/wire-runs "${H[@]}" -d "{\"label\":\"Back oaks\",\"transformerId\":\"$TX\",
  \"gaugeAwg\":12,\"tapV\":12,\"fixtures\":[{\"fixtureId\":\"$SPOT\",\"distanceFt\":220,\"quantity\":6}]}" | jq '{cableFt, totalWatts}'

# Volts at each fixture, the transformer load, and the fix; then apply it
curl -s $S/electrical-check "${H[@]}" | jq '{ok, issues: [.issues[].message], fix: [.runs[].suggestion]}'
curl -s -X POST $S/electrical-check/apply "${H[@]}" -d '{}' | jq '{ok, runs: [.runs[] | {label, gaugeAwg, tapV, lowestVoltage}]}'

# Cable and the transformer onto a BOM
curl -s -X POST $API/v1/projects/$PROJECT/boms/$BOM/sync-survey "${H[@]}" \
  | jq '[.lines[] | select(.source=="survey") | {quantity, item: (.accessory.name // .description), explanation}]'
```

### A lighting plan, by hand

Continues from the survey above (`$S`, `$TX`, `$SPOT`), on a blank grid in feet:

```bash
P=$API/v1/projects/$PROJECT/plan
RUN=$(curl -s $S "${H[@]}" | jq -r '.wireRuns[0].id')
curl -s -X POST $P "${H[@]}" -d '{"width":200,"height":150,"northDeg":0}' | jq .base
curl -s -X POST $P/markers "${H[@]}" -d "{\"kind\":\"transformer\",\"transformerId\":\"$TX\",\"x\":10,\"y\":60}" > /dev/null

# Draw the run: transformer → along y=110 → up the fence; then the oaks beside it
PLAN_RUN=$(curl -s -X POST $P/runs "${H[@]}" \
  -d "{\"wireRunId\":\"$RUN\",\"path\":[{\"x\":10,\"y\":110},{\"x\":140,\"y\":110},{\"x\":140,\"y\":30}]}" | jq -r '.runs[0].id')
for Y in 95 80 65 50; do
  curl -s -X POST $P/fixtures "${H[@]}" \
    -d "{\"fixtureId\":\"$SPOT\",\"x\":143,\"y\":$Y,\"runId\":\"$PLAN_RUN\"}" > /dev/null
done

# Measured lengths and issues; then send them to the survey and see the volts
curl -s $P "${H[@]}" | jq '{runs: [.runs[] | {label, cableFt, surveyCableFt, inSync}], issues: [.issues[].message]}'
curl -s -X POST $P/sync-survey "${H[@]}" -d '{}' | jq '{synced, volts: [.plan.fixtures[].electrical.voltage]}'

# The installer plan PDF (follow GET /v1/documents/{id} until ready)
curl -s -X POST $P/pdf "${H[@]}" | jq '.document | {id, status}'
```

### On Windows (PowerShell)

`npm run smoke` works the same in PowerShell. For calls by hand, `Invoke-RestMethod` replaces
curl and jq:

```powershell
$API = "http://localhost:3000"
$H = @{ Authorization = "Bearer dev:anas:anas@example.com" }
$company = Invoke-RestMethod -Method Post "$API/v1/companies" -Headers $H `
  -ContentType "application/json" -Body '{"name":"Glow Lighting"}'
$H["X-Company-Id"] = $company.id

$customer = Invoke-RestMethod -Method Post "$API/v1/customers" -Headers $H `
  -ContentType "application/json" -Body (@{
    name = "Dana Johnson"; email = "dana@example.com"; preferredChannel = "email"
    property = @{ addressLine1 = "12 Oak Lane"; city = "Austin"; region = "TX"; postalCode = "78701" }
  } | ConvertTo-Json)
$project = Invoke-RestMethod -Method Post "$API/v1/projects" -Headers $H `
  -ContentType "application/json" `
  -Body (@{ name = "Johnson residence"; propertyId = $customer.properties[0].id } | ConvertTo-Json)
$bom = Invoke-RestMethod -Method Post "$API/v1/projects/$($project.id)/boms" -Headers $H `
  -ContentType "application/json" -Body '{"name":"Parts","fromDesign":false}'

$voice = @{ transcript = "six mushroom lights and four brass bullets" } | ConvertTo-Json
$req = Invoke-RestMethod -Method Post "$API/v1/projects/$($project.id)/boms/$($bom.id)/voice" `
  -Headers ($H + @{ "Idempotency-Key" = [guid]::NewGuid().ToString() }) `
  -ContentType "application/json" -Body $voice
Start-Sleep 2
$capture = Invoke-RestMethod "$API/v1/projects/$($project.id)/boms/$($bom.id)/voice/$($req.capture.id)" -Headers $H
$capture.items | Select-Object quantity, phrase, @{ n = "match"; e = { $_.matches[0].fixture.name } }

# A PDF for the project, emailed to the client as a secure link
$doc = Invoke-RestMethod -Method Post "$API/v1/projects/$($project.id)/documents" `
  -Headers ($H + @{ "Idempotency-Key" = [guid]::NewGuid().ToString() }) `
  -ContentType "application/json" -Body '{"kind":"project_summary"}'
Start-Sleep 3
$sent = Invoke-RestMethod -Method Post "$API/v1/documents/$($doc.document.id)/send" -Headers $H `
  -ContentType "application/json" -Body '{"channel":"email"}'
Start-Process $sent.link.url        # opens the PDF in your browser, as the homeowner would

# A proposal with good, better and best options, sent, then signed as the homeowner
$proposal = Invoke-RestMethod -Method Post "$API/v1/projects/$($project.id)/proposals" -Headers $H `
  -ContentType "application/json" -Body (@{
    options = @(
      @{ name = "Good"; materialCostCents = 120000; laborHours = 6 },
      @{ name = "Better"; materialCostCents = 185000; laborHours = 9; discountCents = 10000 },
      @{ name = "Best"; materialCostCents = 290000; laborHours = 14 }
    ); recommendedOption = 1
  } | ConvertTo-Json -Depth 3)
$sentProposal = Invoke-RestMethod -Method Post "$API/v1/proposals/$($proposal.id)/send" -Headers $H `
  -ContentType "application/json" -Body '{"channel":"email"}'
$token = $sentProposal.link.url.Split("/")[-1]
Start-Sleep 2
$view = Invoke-RestMethod "$API/v1/public/links/$token/proposal"
$view.options | Select-Object name, @{ n = "total"; e = { $_.price.totalCents / 100 } }
Invoke-RestMethod -Method Post "$API/v1/public/links/$token/proposal/sign" `
  -ContentType "application/json" `
  -Body (@{ optionId = $view.options[1].id; signerName = "Dana Johnson"; agree = $true } | ConvertTo-Json)
Start-Sleep 3
Start-Process $sentProposal.link.url   # now opens the signed copy with its certificate

# The seeded demo survey: its "Back oaks" run fails the voltage-drop check until you apply the fix
$HD = @{ Authorization = "Bearer dev:anas:anas@example.com"; "X-Company-Id" = "<id printed by db:seed>" }
$demo = (Invoke-RestMethod "$API/v1/projects?limit=10" -Headers $HD).items |
  Where-Object name -like "Johnson*"
$check = Invoke-RestMethod "$API/v1/projects/$($demo.id)/survey/electrical-check" -Headers $HD
$check.issues | Select-Object severity, message
$check.runs | Select-Object label, lowestVoltage, @{ n = "fix"; e = { $_.suggestion.summary } }
$fixed = Invoke-RestMethod -Method Post "$API/v1/projects/$($demo.id)/survey/electrical-check/apply" `
  -Headers $HD -ContentType "application/json" -Body '{}'
$fixed.ok

# Leads and booking: a website form post (no sign-in), then book, convert and get the feed
$source = Invoke-RestMethod -Method Post "$API/v1/lead-sources" -Headers $H `
  -ContentType "application/json" -Body '{"name":"Website form","kind":"website_form","publicForm":true}'
Start-Process $source.formUrl   # the ready-made form; $source.embedCode puts it in a website
Invoke-RestMethod -Method Post $source.formUrl -ContentType "application/json" -Body (@{
    name = "Morgan Diaz"; phone = "(512) 555-0199"; addressLine1 = "88 Cedar Ct"; city = "Austin"
    message = "Path lights and two oaks" } | ConvertTo-Json)
$lead = (Invoke-RestMethod "$API/v1/leads?sourceId=$($source.id)" -Headers $H).items[0]
$start = [DateTime]::UtcNow.Date.AddDays(2).AddHours(1)
$demo = Invoke-RestMethod -Method Post "$API/v1/appointments" -Headers $H `
  -ContentType "application/json" -Body (@{
    type = "night_demo"; leadId = $lead.id
    startsAt = $start.ToString("o"); endsAt = $start.AddHours(1).ToString("o") } | ConvertTo-Json)
$demo | Select-Object title, where, startsAt, reminderDueAt   # the text is in the worker log
$lead = Invoke-RestMethod "$API/v1/leads/$($lead.id)" -Headers $H   # status: booked
$client = Invoke-RestMethod -Method Post "$API/v1/leads/$($lead.id)/convert" -Headers $H `
  -ContentType "application/json" -Body (@{ version = $lead.version } | ConvertTo-Json)
$client | Select-Object customerId, propertyId, projectId
$feed = Invoke-RestMethod -Method Post "$API/v1/calendar-feed" -Headers $H
Invoke-WebRequest $feed.url | Select-Object -ExpandProperty Content   # iCalendar text

# Design videos from a finished render ($P = a project id, $R = one of its succeeded render ids)
$clip = Invoke-RestMethod -Method Post "$API/v1/projects/$P/videos" -Headers $H `
  -ContentType "application/json" -Body (@{ renderId = $R; kind = "motion"; style = "lights_on" } | ConvertTo-Json)
Start-Sleep 3
(Invoke-RestMethod "$API/v1/projects/$P/videos/$($clip.video.id)" -Headers $H) | Select-Object status, @{ n = "url"; e = { $_.output.url } }
$me = Invoke-RestMethod "$API/v1/me" -Headers $H
Invoke-RestMethod -Method Post "$API/v1/video-presenters" -Headers $H -ContentType "application/json" `
  -Body (@{ name = "Anas"; avatarId = "<HeyGen avatar id>"; userId = $me.id } | ConvertTo-Json)
$script = Invoke-RestMethod "$API/v1/projects/$P/videos/script?renderId=$R" -Headers $H
$script.script                       # edit it if you like, then send it back
$talk = Invoke-RestMethod -Method Post "$API/v1/projects/$P/videos" -Headers $H `
  -ContentType "application/json" -Body (@{ renderId = $R; kind = "presenter"; script = $script.script } | ConvertTo-Json)
```

### Using Claude to read transcripts (optional)

The rules parser handles plain lists ("six path lights and two wall washers"). For messier
speech, set `VOICE_PARSER=anthropic` and `ANTHROPIC_API_KEY=...` in `.env` and restart the
worker. Claude only turns the words into items; matching to the catalog stays the same. If the
call fails, the worker falls back to the rules parser, so a capture never fails because of it.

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

### Real design videos

With level 3 working (real S3 and a Replicate key), motion videos need only
`VIDEO_PROVIDER=replicate` in `.env`. The default model is `kwaivgi/kling-v2.1`; a `lights_on`
clip uses its `pro` mode (start and end frame) and takes a few minutes. Presenter videos need a
HeyGen account with API access:

1. Make your avatar in HeyGen (an avatar look, or a digital twin from a short clip of you) and,
   if you like, clone your voice. Copy the avatar id (and voice id) from HeyGen.
2. In `.env`: `AVATAR_PROVIDER=heygen` and `HEYGEN_API_KEY=...`. Restart the worker.
3. `PATCH /v1/video-presenters/{id}` the seeded "Anas" avatar with your real `avatarId` (and
   `voiceId`), or add one with `POST /v1/video-presenters`.

As with renders, the first real video is also the check that the providers' input names are
right; a refusal fails the video with `provider_rejected` and the provider's message.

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
