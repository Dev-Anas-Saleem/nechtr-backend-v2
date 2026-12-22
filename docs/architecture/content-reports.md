# Reports of AI content

Google Play's [AI-generated content policy](https://support.google.com/googleplay/android-developer/answer/13985936)
requires a way to report offensive AI content without leaving the app, and Apple's
[guideline 1.2](https://developer.apple.com/app-store/review/guidelines/) asks for reports with
timely answers. Night renders and design videos are both AI content. Module:
`src/modules/content-reports`.

## In the app

Put "Report" next to every render and video:

- `POST /v1/projects/{id}/renders/{renderId}/reports`
- `POST /v1/projects/{id}/videos/{videoId}/reports`

with a `reason` (`sexual`, `violent`, `hateful`, `illegal_or_dangerous`, `real_person`,
`inaccurate`, `other`) and optional `details`. Anyone who can see the project can report. Reporting
the same thing again while the first report is open returns the first one.

Support is emailed at `SUPPORT_EMAIL` with the reason only; pictures and the person's words stay in
the admin controls. The reporter gets a notification (`content_report.resolved`) with the outcome.

## Review by Nechtr staff

- `GET /v1/admin/content-reports`: open reports across companies, newest first.
- `GET /v1/admin/content-reports/{id}`: the image or video, and what the AI was asked for. Audited
  in the company's history as `admin.content_report_viewed`.
- `POST /v1/admin/content-reports/{id}/resolve` with `removed` or `kept`, and a note for staff.

`removed` deletes the file for good. A render also takes the videos made from it with it. Both then
show status `removed` with no output, and can't be used for anything new. All open reports of the
same item are settled together. `kept` changes nothing, and it can be reported again.

`inaccurate` reports are worth reading even when kept: they show where renders go wrong.

## Good to know

- A PDF that was already made with a render in it still contains it. Take the document's link down
  with `POST /v1/client-links/{id}/revoke` if that matters.
- Suspected child sexual abuse material must be reported to NCMEC and preserved, which US law
  requires. **Do not resolve such a report**: `removed` deletes the evidence. Escalate it first.
