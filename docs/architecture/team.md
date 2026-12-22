# Team: invites, roles and leaving

Module `src/modules/team`. The company's member list stays in `companies`; the roles and what each
may do are in `src/modules/authz/permissions.ts`.

## Inviting

1. An owner or admin sends `POST /v1/companies/current/invites` with an email and a role. The
   worker emails a link, `WEB_APP_URL/invite/{token}`. The response has the same link
   (`acceptUrl`), to share another way.
2. The page behind the link calls `GET /v1/public/invitations/{token}` (no sign-in) to show the
   company, the role and who invited them.
3. After signing in or signing up, the app calls `POST /v1/me/invitations/accept` with the token,
   **without** `X-Company-Id` (they are not a member yet, so the header would be refused). The
   answer has the `companyId` to use from then on. Whoever sent the invite gets a notification.

Someone who installed the app and lost the link finds their invites with
`GET /v1/me/invitations` and answers with `invitationId`. That only works for an email Firebase
says is verified.

| Rule                    | How                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| The link is the key     | Whoever holds it can join once, with any sign-in address. The invited address and the user who joined are both in the audit log. |
| No owner invites        | Invite an admin, then change their role once they have joined.                                                                   |
| Expiry                  | `TEAM_INVITE_TTL_DAYS` (7). Resending keeps the link and starts the time again.                                                  |
| One open invite         | Per address and company (`409 invite_exists`). Cancel it to change the role.                                                     |
| Email limit             | 50 invite emails an hour per company, so an account can't be used for spam.                                                      |
| The email stays private | `GET /v1/messages/{id}` does not serve invite emails, because the link in them lets someone join.                                |

## Seats

A plan's seats cover active members of every role and open invites. An invite is refused with
`402 plan_limit_reached` (`metric: "seat"`) when none is left, and with `402 subscription_inactive`
once the trial or subscription has ended. Declined, cancelled and expired invites give their seat
back. Joining checks members against the plan once more, in case it shrank meanwhile. Nobody is
removed when a company moves to a smaller plan; it just can't add people.

## Roles, removing and leaving

- `PATCH /v1/companies/current/members/{userId}` changes a role, `DELETE` removes someone, and
  `POST /v1/companies/current/leave` is for leaving yourself.
- Admins manage everyone except owners; only an owner can make, change or remove an owner.
- A company always keeps an active owner (`409 last_owner`). To hand a company over, make the
  other person an owner, then step down or leave.
- Everything counts at once, because the auth guard reads the membership on each request. A
  removed member's row stays with status `removed`, so past work still names them, and they get
  no more notifications. Inviting them again brings the row back with the new role.
- Appointments, install jobs and leads assigned to someone who leaves stay assigned to them until
  the team reassigns them.

Every change to who works at a company locks its `companies` row first, so two owners can't step
down at the same moment and two invites can't take the last seat. New code that changes
memberships must do the same.
