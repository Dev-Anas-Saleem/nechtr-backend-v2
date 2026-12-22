# Leads and scheduling

Roadmap step 5.4. Everything before the design: a homeowner asks for lights, the contractor calls
back, books a consultation or a night demo, and the lead becomes a client with a project. The
scheduling module is built once here; install days (phase 7) and service visits (phase 8) are
appointments too.

```
website form ──POST /v1/public/lead-forms/{formKey}──▶ lead (new) ──▶ owner notified (push)
team (phone, home show, referral) ──POST /v1/leads──────▶ lead (new)
                                                           │ PATCH status: contacted
                                                           ▼
POST /v1/appointments { leadId } ──────────────────────▶ lead (booked) + text to homeowner
                                                           │ reminder a day before (worker)
                                                           ▼
POST /v1/leads/{id}/convert ──▶ customer + property + project; the lead's appointments move
                                onto the project (lead.converted subscriber)
```

## Leads (`src/modules/leads`)

| Table          | What it holds                                                                     |
| -------------- | --------------------------------------------------------------------------------- |
| `lead_sources` | "Website form", "Parade of Homes", "Referral"; optional public form key and owner |
| `leads`        | contact, address, what they asked for, status, owner, and what it converted into  |

**Statuses**: `new` → `contacted` → `booked` → `converted`, or `lost` (with a reason) from any
of them. People set `new`, `contacted`, `booked` and `lost` with `PATCH /v1/leads/{id}`;
booking an appointment for a new or contacted lead sets `booked`; only `convert` sets
`converted`, and a converted lead's status can't change. `GET /v1/leads/pipeline` counts each
status for the board.

**Owner**: the team member working the lead. It defaults to the source's default owner, then to
whoever typed it in. Owners, like appointment assignees, must be active members
(`not_a_member`); the database backs this with a composite foreign key to
`company_memberships (company_id, user_id)`.

**Convert** (`POST /v1/leads/{id}/convert`, one transaction, audited, `lead.converted` event):

- a new customer from the lead's contact details, or `customerId` for a client you already have;
- a property at the lead's address, or `propertyId` (it must belong to that customer);
- a project at the property in the `design` stage (choose another with `stage`), unless
  `createProject: false`. Making the project needs `project.edit`, which the sales role does not
  have, so sales convert with `createProject: false` and a designer starts the project.

### The website form

`POST /v1/lead-sources` with `publicForm: true` gives the source a random form key. There are three
ways to use it, all ending in the same `POST` and the same lead:

1. **Embed the ready-made form.** Paste the source's `embedCode` where the form should appear
   (WordPress "Custom HTML" block, Squarespace "Code" block, or any page's HTML):

   ```html
   <script src="https://api.nechtr.com/v1/public/lead-forms/FORM_KEY/embed.js" async></script>
   ```

2. **Share a link.** `formUrl` opened in a browser is the same form as a page, for a text
   message, a social profile or a QR code on a yard sign.
3. **Build your own form** that posts to `formUrl`, as below.

**The ready-made form** (`lead-form-page.ts`, `lead-form-embed.ts`) shows the company's name or
logo, and takes its wording and look from the source's `form`: `heading`, `intro`, `messageLabel`, `buttonLabel`,
`successMessage`, `accentColor`, `theme` (`light` or `dark`) and `askAddress`.
`PATCH /v1/lead-sources/{id}` changes only the fields sent; `null` puts one back to its default.

- The embed is an iframe that grows with the form, so the website's styles and the form's can't
  break each other and `CORS_ORIGINS` needs no change. See [ADR 0016](../adr/0016-lead-form-embed.md).
- After sending, the visitor sees `successMessage`, or the whole page goes to `thankYouUrl`. The
  embedding page also gets a `nechtr:lead-sent` event on `document`, for ad conversion tags.
- `lead.pageUrl` is the web page the form was on. Only the address and ad tags (`utm_*`, `gclid`
  and the like) are kept; other query parameters may be private and are dropped.
- **Nechtr's own website** uses the same form, for contractors interested in Nechtr: make a company
  for Nechtr in the app, add a source of kind `nechtr` (its own
  `messageLabel`, `askAddress: false`), and paste its `embedCode` into the site.
  Passing homeowners on to contractors is a later step; it needs rules for who gets each lead.

A form of your own needs no code at all:

```html
<form method="post" action="https://api.nechtr.com/v1/public/lead-forms/FORM_KEY">
  <input name="name" required />
  <input name="email" type="email" />
  <input name="phone" />
  <input name="addressLine1" />
  <input name="city" />
  <textarea name="message"></textarea>
  <!-- spam trap: hide it with CSS; people leave it empty, bots fill it in -->
  <input name="_gotcha" style="display:none" tabindex="-1" autocomplete="off" />
  <button>Send</button>
</form>
```

- A browser form post (`application/x-www-form-urlencoded`, `Accept: text/html`) is sent on to the
  source's `thankYouUrl` with 303, or gets a plain page (thanks, or a request for contact details). JSON callers get 202. A JSON
  `fetch` from another site also needs that site in `CORS_ORIGINS`; a plain form post does not.
- An email or a phone number is required (`contact_required`).
- The form key is the only thing the post knows, so the source is looked up across companies on
  purpose (`DatabaseService.system()`), and the rest runs inside the source's company.
- Abuse: the per-IP public limit, a per-form limit (`LEAD_FORM_RATE_LIMIT_PER_MINUTE`), the hidden
  `_gotcha` field (dropped quietly, still 202), and the same name and contact from the same form
  within 10 minutes counted once. `POST /v1/lead-sources/{id}/rotate-form-key` gives the form a
  new address and turns the old one off at once; `active: false` turns the form off.
- A form lead notifies its owner (or the company's first owner) by push: `lead.created`, handled
  by `LeadArrivedNotifier`.

## Scheduling (`src/modules/scheduling`)

| Table                   | What it holds                                                                   |
| ----------------------- | ------------------------------------------------------------------------------- |
| `appointments`          | type, status, time, lead / property / project, location, client notice settings |
| `appointment_assignees` | team members on an appointment                                                  |
| `calendar_feeds`        | one live calendar feed per member, by SHA-256 of its token                      |

**Types**: `consultation`, `night_demo`, `site_survey`, `install`, `walkthrough`,
`service_visit`, `other`. **Statuses**: `scheduled`, `completed`, `no_show` (set with `PATCH`),
`cancelled` (`POST .../cancel`, which can tell the client; a cancelled appointment can't be edited).

**Who and where.** An appointment points at a lead (before there is a client), a property, a
project, or none of them (a showroom visit). Booking a project fills in its property; booking a
converted lead fills in what it became. `client` and `where` in the response come from the
property's customer, else the lead; `location` overrides the address.

**No double booking.** Booking, moving or reassigning checks every assignee for an overlapping
`scheduled` appointment (`[startsAt, endsAt)`, so back-to-back is fine) and answers 409
`schedule_conflict` with the clashes. `allowOverlap: true` books anyway (a crew lead dropping by
two jobs). Two bookings at the same moment are serialized by a transaction-scoped advisory lock
per member (`pg_advisory_xact_lock`), so both can't pass the check. See
[ADR 0009](../adr/0009-scheduling-conflicts-reminders-feeds.md).

`GET /v1/schedule/busy?from&to&userIds` returns each member's booked blocks, to find a slot.
`GET /v1/appointments` needs `from` and `to` (at most 93 days apart), unless it filters by
`leadId`, `projectId` or `propertyId`.

### Telling the homeowner

With `notifyClient` (the default), the client gets a text or email when the appointment is booked,
moved or cancelled, and a reminder `reminderMinutes` before it (default 1440, a day; `null` for
none). Messages go through the notifications module (`messages` table, `message.send` job), in the
company's time zone and with its contact phone. The channel: email when they prefer email; else a
text when the phone number can take one; else email. Nothing is sent to a client who can't be
reached, or for an appointment in the past.

**Reminders** are claimed by a worker scan (`AppointmentReminderScanner`, every
`APPOINTMENT_REMINDER_INTERVAL_MS`): appointments that are scheduled, due
(`reminder_due_at <= now()`) and not yet queued are marked `reminder_queued_at` and get an
`appointment.remind` job, keyed by appointment and start time. `FOR UPDATE SKIP LOCKED` lets
several workers scan at once. The handler sends nothing if the appointment was cancelled or moved
since. Moving an appointment computes a new due time and clears `reminder_queued_at`, so the new
time gets its own reminder; one booked inside its reminder window gets none (the booking message
just told them).

### Calendar feeds

`POST /v1/calendar-feed` gives the caller a private iCalendar address of their own appointments
(60 days back, a year ahead) to paste into Google Calendar ("From URL"), Outlook ("Subscribe from
web") or Apple Calendar. The address is shown once; only the token's SHA-256 is stored. Making a
new one, `DELETE /v1/calendar-feed`, or leaving the company turns the old address off (404).
Calendar apps refresh it every few hours; changes show up then. Two-way sync with Google and
Outlook is a later step if crews need it.

## Permissions

| Permission      | Roles                                     |
| --------------- | ----------------------------------------- |
| `lead.read`     | viewer, sales, designer, admin, owner     |
| `lead.edit`     | sales, designer, admin, owner             |
| `lead.delete`   | admin, owner                              |
| `schedule.read` | installer, viewer and up                  |
| `schedule.edit` | sales, designer, admin, owner             |
| sources, forms  | `company.settings.edit` (admin and owner) |

Installers see the calendar (and their feed) but not leads.

## Events

`lead.created`, `lead.converted`, `appointment.scheduled`, `appointment.rescheduled`,
`appointment.cancelled`, `appointment.completed` (outcome `completed` or `no_show`). Phase 7 hangs
install jobs on these.
