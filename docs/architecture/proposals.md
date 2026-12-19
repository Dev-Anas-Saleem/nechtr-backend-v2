# Proposals and e-signature

A contractor writes a proposal with good, better and best options at the kitchen table, sends it,
and the homeowner picks one and signs on their phone. No DocuSign: see
[ADR 0006](../adr/0006-own-e-signature.md).

```
draft ──send──▶ sent ──client signs──▶ signed      (project → won)
  │               ├───client declines─▶ declined
  │               ├───withdraw────────▶ withdrawn  (links turned off)
  │               └───revise──────────▶ withdrawn + a new draft (revision_of)
  └─delete        "expired" = sent and past valid_until (shown, not stored)
```

## Options and prices

A proposal has one to four options. Each option takes its materials from a BOM of the project at
the best supplier (preferred first, then fewest unpriced lines, then cheapest), or from a cost
typed in by hand, plus labor hours and a discount. `priceJob` (companies/pricing.ts) turns that
into the client's price with the company's markup, labor rate, tax and deposit, so the app's
preview, the PDF and the signature agree to the cent. The client never sees cost or markup.

Drafts are priced live on every read. **Sending freezes** a proposal: each option's items and
price are copied onto it (`proposal_options.items`, `.price`) and the pricing settings onto the
proposal (`proposals.pricing`). A later change to the BOM, the catalog or the rates never changes
what the client saw or signed. To change a sent proposal, revise it.

Sending refuses a proposal that would quote a wrong price: no options, an option totalling zero,
or BOM parts no supplier prices (`option_has_unpriced_lines`; type in the material cost instead).

## Sending

```
POST /v1/proposals/{id}/send {channel?, to?, note?, expiresInDays?}
  one transaction ─┬─ first send: freeze options, sent_at, valid_until = now + valid_days
                   │    INSERT documents (kind proposal) + enqueue document.render
                   │    project → proposed (forward only), domain event proposal.sent
                   ├─ INSERT client_links (purpose proposal, proposal_id, document_id)
                   ├─ INSERT messages + enqueue message.send ("ready to review and sign")
                   └─ audit proposal.sent
```

Sending again makes a new link (email, text, or `channel: "link"` for a QR code at the table) to
the same frozen proposal. A link lasts the longer of `CLIENT_LINK_TTL_DAYS` and the days left to
sign.

## Signing

The homeowner's page (to be built from the Figma designs) uses the public routes, with the token
from the link:

| Route                                            | What it does                                                   |
| ------------------------------------------------ | -------------------------------------------------------------- |
| `GET /v1/public/links/{token}/proposal`          | Options, prices, terms, consent text, PDF link                 |
| `POST /v1/public/links/{token}/proposal/sign`    | `{optionId, signerName, signerEmail?, signatureImage?, agree}` |
| `POST /v1/public/links/{token}/proposal/decline` | `{reason?}`                                                    |

`sign`, in one transaction: lock the proposal; it must be `sent`, not expired, and its PDF ready
(`409 proposal_not_ready` while it renders, a second or two); insert the signature; proposal →
`signed`; start the signed copy (`signed_proposal`); project → `won`; audit `proposal.signed`;
publish `proposal.signed`; extend the link to a year and point it at the signed copy; queue the
client's copy by email (or text).

### The evidence

`proposal_signatures` keeps, once per proposal: signer name and email, typed or drawn (PNG, at
most 60 KB), the exact consent words shown, the option, total and deposit, the PDF signed and its
SHA-256, IP address, user agent and time. The link it was signed through is recorded too: it was
sent to the client's own email or phone, which is how we know who signed. **Neither database role
can update or delete a signature** (grants are SELECT and INSERT only).

### The signed copy

The `signed_proposal` template loads the proposal PDF from storage, checks its SHA-256 against
the one recorded at signing (and fails permanently if they differ), and appends a **signature
certificate**: what was signed, who, when (company time zone and UTC), from where, how, and the
consent text. The proposal pages are copied unchanged. Contractors read the evidence at
`GET /v1/proposals/{id}/signature`.

## Who is told

`ProposalOutcomeNotifier` (worker) tells whoever sent the proposal, in the app and by push, when
the client signs ("Pat Johnson signed proposal 1004 · Better, $1,918.38. Deposit due: $959.19.") or
declines (with their reason). The first view of a link already tells them through
`client_link.viewed`.

## Permissions

`proposal.read`: viewer and up. `proposal.edit` and `proposal.send`: sales and up. Installers see
no proposals, since they carry prices.

## Later

A one-time code by email or text before signing (for higher-value jobs), collecting the deposit
on signing (with Stripe, phase 6), change orders after signing, and render images in the PDF.
