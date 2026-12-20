# 0009: Scheduling: lock-then-check conflicts, scanned reminders, hashed feed tokens

**Status:** Accepted, 2026-12-20

## Context

Leads and booking (roadmap 5.4) add a team calendar that phases 7 and 8 reuse for install days and
service visits. Three things needed a decision: how to stop a member being booked twice when two
people book at the same moment; how to send a homeowner a reminder at a time that may be days
away and may move; and how calendar apps, which can't sign in, read a member's appointments.

## Decision

- **Conflicts: a per-member advisory lock, then a query.** Booking, moving or reassigning takes
  `pg_advisory_xact_lock` on `schedule:<company>:<user>` for each assignee (in sorted order, so two
  bookings never deadlock), then looks for overlapping `scheduled` appointments. The lock lasts to
  the end of the transaction, so the second of two simultaneous bookings sees the first.
  `allowOverlap` skips the check but still takes the locks.
  An exclusion constraint (`tstzrange && ...`, btree_gist) was rejected for now: it needs the time
  range copied onto every assignee row and kept in step on each move and status change, and it
  can't be turned off for the intentional overlaps contractors make. The check is one indexed
  query per booking.
- **Reminders: a due time on the row and a worker scan.** The job framework has no delayed jobs
  (BullMQ delays would live only in Redis, against ADR 0004). Each appointment stores
  `reminder_due_at`; the worker claims due rows with `FOR UPDATE SKIP LOCKED`, marks them
  `reminder_queued_at` and inserts an `appointment.remind` job keyed by appointment and start time
  in the same transaction. A move resets both fields, so it gets its own reminder; the handler
  re-checks status and start time, so a cancelled or moved appointment sends nothing. A partial
  index keeps the scan to the rows that still owe a reminder.
- **Calendar feeds: a random token in the address, stored hashed.** Calendar apps fetch a URL with
  no headers, so the token is the key. It is 24 random bytes; only its SHA-256 is stored, so the
  database can't leak working addresses. One live feed per member per company (partial unique
  index); a new one revokes the old. The feed checks membership on every fetch, so leaving the
  company turns it off. A signed token (like client links) was rejected because it can't be
  revoked one by one without storing it anyway.

## Consequences

- Reminders go out within one scan interval (a minute) of their due time, and not at all if the
  worker is down past the start (it marks them too late rather than texting after the visit).
- Overlap checks are per member only; travel time between jobs is not considered yet.
- Feeds are read-only. Two-way sync with Google and Outlook is a separate, later step.
