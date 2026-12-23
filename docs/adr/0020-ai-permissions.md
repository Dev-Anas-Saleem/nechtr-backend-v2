# 0020: Each person allows each AI feature, and the worker checks again

**Status:** Accepted, 2026-12-23

## Context

Apple requires explicit permission before personal data goes to third-party AI. Yard photos, scripts
and avatars go to Replicate (and the makers of the models it runs), HeyGen and, optionally,
Anthropic.

## Decision

- **Per person, not per company.** Apple's rule is about the user of the app; an owner can't agree
  for the team.
- **Per feature, not per vendor or all at once.** Someone can have night renders without sending
  photos to the video model's maker. Each question stays short and names its own recipients.
- **The server enforces it**, on request and again just before sending. The app only asks.
- **A yes counts for the exact text and recipients shown.** The version includes the recipients, so
  switching to another company's model asks again without anyone remembering.
- **Rows are never reused**, which makes the table the proof of consent.
- **Voice lists fall back** to our own parser instead of being refused, because we have one.

## Consequences

- Everyone, including existing users, is asked before their next render or video.
- A change to the wording's meaning needs a new `WORDING` date, and interrupts everyone once.
- A team member's avatar can't be used until they have said yes in their own app.
