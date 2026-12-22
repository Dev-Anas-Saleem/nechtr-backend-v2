# 0017: Team invites

**Status:** Accepted, 2026-12-22

## Context

Companies had members and roles in the database but no way to add anyone. Plan seats were shown,
not enforced, because there was nothing to guard ([0011](0011-stripe-billing-and-connect.md)).

## Decision

- **The signed link is the key, not the email address.** Many people sign in with Apple, whose
  private relay address never matches the invited one, and a crew member's sign-in is often a
  personal address. The link works once, expires, can be cancelled, and never makes an owner.
- **The invite is its own table**, not a membership with status `invited`. The person usually has
  no user record yet, and one address can be invited again after an invite ends.
- **Verified email is the second way in**, because a link is lost when someone installs the app
  from the store first.
- **The token is an HMAC of the invite id**, the same scheme as homeowner links with a different
  purpose string, so nothing in `company_invites` opens an invite and one kind of link never
  passes for the other.
- **Open invites hold a seat**, so a company can't invite more people than can join.

## Consequences

- Someone who forwards their invite lets the other person join instead. The inviter is notified
  with the name of whoever joined, and can remove them.
- The web app needs a page at `/invite/{token}`, and the mobile app a universal link to it.
