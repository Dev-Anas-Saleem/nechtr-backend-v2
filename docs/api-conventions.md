# API conventions

One REST API serves the mobile app, the web app and the web admin controls.

| Topic       | Rule                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Versioning  | In the path: `/v1/...`. Health probes are unversioned (`/health/live`, `/health/ready`). Admin routes live under `/v1/admin/...`.                 |
| Auth        | `Authorization: Bearer <Firebase ID token>`. Revoked tokens are refused.                                                                          |
| Company     | `X-Company-Id: <uuid>` on every company-scoped route. The caller must be an active member.                                                        |
| Permissions | Declared per route with `@RequirePermissions(...)` or `@RequirePlatformRoles(...)`; the role map is in `src/modules/authz/permissions.ts`.        |
| Ids         | UUID v7. Clients may create ids for records made offline.                                                                                         |
| Concurrency | Updates carry the `version` the client read. A stale version returns `409 version_conflict` with the current record.                              |
| Long work   | Returns `202 Accepted` with a job. Follow `GET /v1/jobs/{id}`.                                                                                    |
| Idempotency | Create and generate calls accept `Idempotency-Key`; a retry returns the first result.                                                             |
| Pagination  | Cursor based: `?limit=50&cursor=...` → `{ items, nextCursor }`.                                                                                   |
| Errors      | RFC 9457 problem details, `Content-Type: application/problem+json`, with a stable `code` (see below).                                             |
| Tracing     | Send or receive `X-Request-Id`; it appears in logs and error bodies.                                                                              |
| Contract    | OpenAPI 3 generated from code at `/docs/openapi.json` (non-production) or `npm run openapi:export`. Mobile and web clients are generated from it. |

## Offline creates

Projects and scenes accept an optional client-made UUID v7 `id`. Sending the same create again
(for example after a dropped connection) returns the record the first request made. An id that
another company already used returns `409 id_conflict`; generate a new one.

## Positions on a photo

Fixture placements use `x` and `y` as fractions of the photo's width and height, from the
top-left corner (`0..1`). `aimDeg` is the beam direction in degrees clockwise from straight up on
the photo. The same numbers work at any screen size and at the render's resolution.

## Error shape

```json
{
  "type": "urn:nechtr:error:permission_denied",
  "title": "forbidden",
  "status": 403,
  "code": "permission_denied",
  "detail": "Your role (viewer) cannot do this. Needs: company.settings.edit",
  "instance": "/v1/companies/current",
  "requestId": "01a27f32-b979-7209-a33f-1441e0ca54eb"
}
```

Clients branch on `code`, never on `detail`. Codes in use so far: `missing_token`,
`invalid_token`, `company_context_required`, `invalid_company_id`, `not_a_member`,
`permission_denied`, `platform_role_required`, `validation_failed` (with `errors[]`),
`version_conflict` (with `current`), `last_owner`, `owner_required`, `member_not_found`, `already_member`, `invite_exists`, `invite_not_found`, `invite_expired`, `invite_revoked`, `invite_declined`, `invite_accepted`, `id_conflict`, `invalid_cursor`, `company_not_found`,
`project_not_found`, `scene_not_found`, `media_not_found`, `file_too_large`, `upload_missing`,
`upload_rejected`, `upload_closed`, `media_not_usable`, `storage_not_configured`,
`fixture_not_found`, `brand_not_found`, `placement_not_found`, `scene_has_no_photo`, `scene_has_no_fixtures`, `render_not_found`,
`invalid_idempotency_key`, `notification_not_found`, `fixture_unavailable`, `fixture_exists`, `brand_exists`, `job_not_found`,
`account_deleted` (sign out and say the account is gone), `company_closed`,
`company_decision_required` (with `companies`), `invalid_company_decision`, `render_not_ready`,
`render_removed`, `video_removed`, `ai_permission_required` (403, with `permission`: show it, ask, retry),
`ai_disclosure_changed` (with `permission`), `ai_feature_not_found`, `presenter_permission_required`, `report_already_resolved`, `internal_error`.

## Endpoints so far

| Method and path                                                       | Permission                                 | Purpose                                                              |
| --------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------- |
| `GET /health/live`, `GET /health/ready`                               | public                                     | probes                                                               |
| `GET /v1/me`                                                          | signed in                                  | user and memberships                                                 |
| `GET, POST /v1/me/deletion`                                           | signed in                                  | what deleting the account would do; delete it                        |
| `GET /v1/me/ai-permissions`                                           | signed in                                  | what each AI feature sends to whom, and whether they allowed it      |
| `POST /v1/me/ai-permissions/{feature}/allow`, `…/withdraw`            | signed in                                  | allow it, or take that back                                          |
| `GET, POST /v1/public/account-deletion[/{token}]`                     | public, rate limited                       | web page to delete an account without the app                        |
| `POST /v1/companies`                                                  | signed in                                  | create a company; caller becomes owner                               |
| `GET /v1/companies/current`                                           | `company.read`                             | current company                                                      |
| `PATCH /v1/companies/current`                                         | `company.settings.edit`                    | update name, settings, branding                                      |
| `GET, PATCH /v1/companies/current/settings`                           | `company.read` / `company.settings.edit`   | labor rate, markup, tax, deposit, terms, hours, contact              |
| `POST /v1/companies/current/logo/uploads`, `…/logo/complete`          | `company.settings.edit`                    | upload the logo (presigned PUT)                                      |
| `GET /v1/companies/current/members`                                   | `company.members.read`                     | members                                                              |
| `PATCH, DELETE /v1/companies/current/members/{userId}`                | `company.members.manage`                   | change a role, remove a member                                       |
| `POST /v1/companies/current/leave`                                    | `company.read`                             | leave the company yourself                                           |
| `GET, POST /v1/companies/current/invites`                             | `company.members.manage`                   | open invites; invite someone by email                                |
| `POST /v1/companies/current/invites/{id}/resend`, `…/revoke`          | `company.members.manage`                   | email it again, or cancel it                                         |
| `GET /v1/public/invitations/{token}`                                  | public, rate limited                       | what an invite link is for                                           |
| `GET /v1/me/invitations`                                              | signed in                                  | open invites to the caller's verified email                          |
| `POST /v1/me/invitations/accept`, `…/decline`                         | signed in                                  | answer an invite, by `token` or `invitationId`                       |
| `GET /v1/audit-events`                                                | `audit.read`                               | audit history, filter by target or project                           |
| `POST /v1/customers`                                                  | `customer.edit`                            | add a client, optionally with a first property                       |
| `GET /v1/customers?q=`                                                | `customer.read`                            | clients; search name, email, phone                                   |
| `GET, PATCH /v1/customers/{id}`                                       | `customer.read` / `customer.edit`          | one client with properties; update                                   |
| `DELETE /v1/customers/{id}`                                           | `customer.delete`                          | soft delete with their properties                                    |
| `GET, POST /v1/customers/{id}/properties`                             | `customer.read` / `customer.edit`          | a client's properties                                                |
| `GET, PATCH, DELETE …/properties/{propertyId}`                        | `customer.*`                               | one property                                                         |
| `POST /v1/projects`                                                   | `project.edit`                             | create a project at a property (`propertyId`)                        |
| `GET /v1/projects`                                                    | `project.read`                             | list; filter by `stage`, `propertyId`, `customerId`, search with `q` |
| `GET /v1/projects/{id}`                                               | `project.read`                             | one project                                                          |
| `PATCH /v1/projects/{id}`                                             | `project.edit`                             | update with `version`                                                |
| `DELETE /v1/projects/{id}`                                            | `project.delete`                           | soft delete                                                          |
| `POST /v1/projects/{id}/scenes`                                       | `project.edit`                             | add a scene                                                          |
| `GET /v1/projects/{id}/scenes`                                        | `project.read`                             | scenes in display order                                              |
| `GET, PATCH, DELETE /v1/projects/{id}/scenes/{sceneId}`               | `project.read` / `project.edit`            | one scene                                                            |
| `POST /v1/projects/{id}/media/uploads`                                | `project.edit`                             | start a photo upload (presigned PUT)                                 |
| `POST /v1/projects/{id}/media/{mediaId}/complete`                     | `project.edit`                             | confirm the upload                                                   |
| `GET /v1/projects/{id}/media[/{mediaId}]`                             | `project.read`                             | files with download URLs                                             |
| `PUT /v1/projects/{id}/scenes/{sceneId}/photo`                        | `project.edit`                             | choose or clear a scene's photo                                      |
| `GET, POST /v1/projects/{id}/scenes/{sceneId}/placements`             | `project.read` / `project.edit`            | fixtures placed on the photo                                         |
| `PATCH, DELETE …/placements/{placementId}`                            | `project.edit`                             | move, aim, swap or remove                                            |
| `POST /v1/projects/{id}/scenes/{sceneId}/renders`                     | `render.request`                           | request a night render (202 + job)                                   |
| `GET /v1/projects/{id}/renders[/{renderId}]`                          | `project.read`                             | renders with status and image URL                                    |
| `POST /v1/projects/{id}/renders/{renderId}/reports`                   | `project.read`                             | report a render to Nechtr                                            |
| `POST /v1/projects/{id}/videos/{videoId}/reports`                     | `project.read`                             | report a design video to Nechtr                                      |
| `POST /v1/projects/{id}/documents`                                    | `document.create`                          | make a PDF (202 + job)                                               |
| `GET /v1/projects/{id}/documents`, `GET /v1/documents/{id}`           | `document.read`                            | documents with download link when ready                              |
| `POST /v1/documents/{id}/send`                                        | `document.send`                            | email or text a secure link (or only make one)                       |
| `GET /v1/documents/{id}/links`                                        | `document.read`                            | links with view counts                                               |
| `POST /v1/client-links/{id}/revoke`                                   | `document.send`                            | turn a link off                                                      |
| `GET /v1/messages/{id}`                                               | `document.read`                            | an email or text and whether it went out                             |
| `GET /v1/public/links/{token}[/document]`                             | public, rate limited                       | what a homeowner's link opens                                        |
| `GET /v1/notifications?unreadOnly=`                                   | `company.read`                             | the caller's notifications, with `unreadCount`                       |
| `POST /v1/notifications/{id}/read`, `POST /v1/notifications/read-all` | `company.read`                             | mark read                                                            |
| `POST /v1/me/devices`, `DELETE /v1/me/devices/{id}`                   | signed in                                  | register a device for push, or stop                                  |
| `GET /v1/catalog/brands`                                              | signed in                                  | fixture brands                                                       |
| `GET /v1/catalog/fixtures[/{id}]`                                     | signed in                                  | search by `q`, `brandId`, `fixtureType`, `beamType`                  |
| `GET /v1/marketplace/items[/{id}]`, `/brands`, `/suppliers`           | `order.read`                               | everything for sale, with each supplier's offer                      |
| `GET /v1/marketplace/cart`, `PUT, DELETE …/cart/items/{offerId}`      | `order.edit`                               | the caller's cart                                                    |
| `POST /v1/marketplace/cart/checkout`                                  | `order.edit`                               | one draft order per supplier                                         |
| `GET, POST /v1/admin/catalog/brands`, `PATCH …/{id}`                  | platform `super_admin` or `catalog_editor` | edit brands                                                          |
| `GET, POST /v1/admin/catalog/fixtures`, `PATCH …/{id}`                | platform `super_admin` or `catalog_editor` | edit or retire fixtures                                              |
| `GET /v1/jobs/{id}`                                                   | `job.read`                                 | job status and result                                                |
| `GET /v1/admin/content-reports[/{id}]`, `POST …/{id}/resolve`         | platform `super_admin` or `support`        | review reports: take the content down or keep it                     |
| `GET /v1/admin/company-closures`                                      | platform `super_admin` or `support`        | closed companies that can still be restored                          |
| `POST /v1/admin/company-closures/{companyId}/restore`                 | platform `super_admin`                     | reopen one for a new owner                                           |
| `GET /v1/admin/companies`                                             | platform `super_admin` or `support`        | admin list of companies                                              |
