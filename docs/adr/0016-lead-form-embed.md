# 0016: Website lead form served by the API and embedded as an iframe

**Status:** Accepted, 2026-12-22

## Context

Roadmap phase 9d. The form endpoint exists (phase 5.4), but a contractor had to write the form's
HTML. Their sites run on WordPress, Wix, Squarespace and hand-made pages, each with its own styles,
and most contractors can paste one line but not maintain a form. Nechtr's website needs one too.

## Decision

- **The API renders the form** as one self-contained HTML page at the form's own address, so the
  same address is the link to share, the page in the embed and the place posts go. No front-end
  build or separate host.
- **The embed is an iframe added by a small script.** The site's CSS can't break the form, posts
  are same-origin (no CORS list of contractor domains), and a fix reaches every site at once.
- **Any site may frame it** (`frame-ancestors *`): there is no signed-in session to abuse. The
  content security policy allows only the page's own style and script, by nonce.
- **Look and wording live on the lead source** as JSON holding only what was changed, so better
  defaults reach every form that didn't choose otherwise.
- **Messages between frame and site** carry only the height and "sent". The script checks the
  sender's origin and window, and follows only https thank-you pages.
- **The lead keeps the web page it came from**, cut down to the address and ad campaign tags.

## Consequences

- The form can't inherit a site's fonts; the color, theme and wording settings cover the rest.
- Search engines are told not to index the standalone page.
- Spam defence is still the hidden field, rate limits and key rotation. If bots get through, a
  challenge (Turnstile or similar) can be added on the page without contractors changing anything.
