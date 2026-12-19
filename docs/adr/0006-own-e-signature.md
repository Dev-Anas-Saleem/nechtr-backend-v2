# 0006: Our own e-signature instead of DocuSign

**Status:** Accepted, 2026-12-19

## Context

Homeowners sign proposals on the spot. DocuSign and similar services charge per envelope,
send the client to their own branded page, and add a webhook round trip before the job is won.
In the US, the ESIGN Act and UETA make an electronic signature valid when there is intent to sign,
consent to do business electronically, the signature is tied to the record signed, and the signer
can keep a copy.

## Decision

Sign inside Nechtr, through the client link the proposal was sent with:

- **Consent and intent:** the client ticks a box next to the exact consent words, types their name
  (and may draw a signature), and presses sign. The words are stored with the signature.
- **Tied to the record:** the signature stores the SHA-256 of the PDF they were shown; the signed
  copy refuses to build if the stored PDF differs, and appends a signature certificate.
- **Who signed:** the link was sent to the client's own email or phone and is signed with
  `CLIENT_LINK_SECRET`; IP address and device are recorded.
- **A copy to keep:** the client gets the signed copy by email or text; the link lasts a year.
- **Can't be changed:** signatures are insert-only for both database roles.

## Consequences

- No per-envelope cost and no third party in the signing path; the client stays on the
  contractor's branded page.
- Identity rests on control of the email or phone the link went to. A one-time code before
  signing can be added for high-value jobs without changing the model.
- We own the legal wording. The consent text is in `proposal-signing.service.ts`; changing it
  only affects new signatures, since each one stores the words it was shown.
- Outside the US (eIDAS "advanced" signatures, for example) this may not be enough; revisit
  before selling there.
