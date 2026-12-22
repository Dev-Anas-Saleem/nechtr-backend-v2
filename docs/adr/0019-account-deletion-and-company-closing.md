# 0019: Accounts are deleted at once; closed companies are erased after a wait

**Status:** Accepted, 2026-12-22

## Context

Apple and Google require in-app account deletion that deletes data, not just access. In Nechtr a
person belongs to companies, and a company's projects, contracts and audit history belong to the
company. Contracts and audit rows point at the people who made them, and the audit log is
append-only for every database role.

## Decision

- **The person's account goes immediately**, in one transaction. The `users` row stays as an empty
  tombstone, so history still resolves to "someone who left" and no foreign key has to change.
- **A company never ends up without an owner.** The last owner hands it over or closes it.
- **A closed company is unusable at once and erased 30 days later.** One person's tap can end a
  whole team's work, so there is a window in which staff can undo it.
- **One `SECURITY DEFINER` function erases a company**, deleting from every table with a
  `company_id` in a single statement. New tables are covered without anyone remembering, the order
  of foreign keys doesn't matter, and no role gets `DELETE` on tenant data or the audit log. The
  function checks for itself that the company is closed and due.
- **A worker scan with its own tables, not jobs**, does what lies outside the database. Jobs belong
  to a company, which is what is being deleted, and give up at a deadline; a deletion must not.
- **The web page is served by the API** and uses a signed one-hour link instead of a sign-in, so it
  needs no Firebase web app.

## Consequences

- Every tenant table needs its own `company_id`, also child tables.
- New public routes and worker scans must skip closed companies (`companies.deleted_at`).
- Presenter videos already made stay with the company, and people are told so before they confirm.
- Backups are not touched; their retention must match the privacy policy.
