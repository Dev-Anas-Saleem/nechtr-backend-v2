# Voice-to-BOM

A contractor says (or types) a parts list on site: "twelve brass bullets, six path lights and the
big transformer". Nechtr turns it into a bill of materials (BOM) they can check and order from.
The `bom` module owns this.

```
transcript ──▶ split into items ──▶ match each phrase ──▶ contractor confirms ──▶ BOM lines
 (phone STT)    quantity + phrase    nicknames, aliases,    corrections become     + bundle rules
                                     model, words, specs    company nicknames
```

## Matching phrases to the catalog

`POST /v1/bom/match` takes phrases without quantities and returns up to three catalog fixtures
for each, best first. The matcher (`src/modules/bom/fixture-matcher.ts`) is plain code, so every
result is explainable through its `reason`:

| Reason     | When                                                            | Score     |
| ---------- | --------------------------------------------------------------- | --------- |
| `nickname` | the phrase is, or contains, one of the company's nicknames      | 1.0 / 0.9 |
| `alias`    | the phrase is one of the fixture's catalog aliases              | 0.95      |
| `model`    | the phrase contains the model number (punctuation ignored)      | 0.95      |
| `name`     | share of the phrase's words, fixture type and specs that fit it | ≤ 0.85    |

For `name` matches:

- Words are normalized first (`common/phrase.ts`): lower case, singular, and numbers joined to
  their unit, so "4 Watt" is `4w`, "2700 Kelvin" is `2700k` and "60 degrees" is `60deg`.
- Fixture type words count for more than other words: "uplight", "bullet" and "accent" mean
  `spot`; "mushroom" and "pagoda" mean `path`; "in grade" means `well`; and so on. A fixture of a
  different type keeps only 40% of its score.
- A spec that disagrees (a 7w fixture for "4 watt") costs 20%.
- A word one letter off a fixture's word still counts (speech-to-text slips), at 80%.
- A phrase that only names a type ("path lights") is never more than `medium`, since it fits
  every path light.

Confidence is `high` from 0.8, `medium` from 0.5, otherwise `low`. The app adds `high` matches
straight away and asks about the rest.

## Aliases and nicknames

- **Catalog aliases** are names everyone uses for a fixture ("bullet"). Nechtr staff keep them on
  the fixture (`aliases` on `/v1/admin/catalog/fixtures`).
- **Company nicknames** are what one crew calls it ("the big brass one"):
  `GET/POST/DELETE /v1/bom/nicknames`, permission `bom.read` / `bom.edit`, audited. A phrase names
  one fixture per company; a second one is refused with `409 nickname_exists`.

Both are stored normalized, so "The Big Brass Ones" and "the big brass one" are the same nickname.

The whole active catalog is loaded for each match call. That is fine at a few thousand fixtures;
cache it when the catalog grows past that.

## Accessories and bundle rules

Accessories are catalog parts that go with fixtures: transformers (with `capacityW`), wire (unit
`ft`, sold in packs such as a 250 ft spool), connectors, hubs, stakes, lamps, timers. They are
global like fixtures: `GET /v1/catalog/accessories`, staff edit through
`/v1/admin/catalog/accessories`.

Bundle rules (`bundle_rules`) say which accessories a set of fixtures needs. A rule targets one
fixture, one fixture type, or every fixture, and has a mode:

| Mode          | Adds                                                             | Example                    |
| ------------- | ---------------------------------------------------------------- | -------------------------- |
| `per_fixture` | `quantity` for each matching fixture                             | 1 connector, 25 ft of wire |
| `per_group`   | `quantity` for every `groupSize` matching fixtures, rounded up   | 1 hub per 6 fixtures       |
| `per_watts`   | enough units for the fixtures' total watts at `loadFactor` (0.8) | 300 W transformers         |

Quantities round up to whole units, then to whole packs. Every line carries an `explanation`
("1 per fixture × 12 fixtures") so a contractor can check it.

Rules with no company are **Nechtr defaults**: every company reads them, only staff change them
(`/v1/admin/bundle-rules`). A company manages its own under `/v1/bom/bundle-rules` (permission
`company.settings.edit`), and can **replace** a default with its own version through
`replacesRuleId`; an inactive replacement switches the default off. RLS lets the app role read
`company_id IS NULL` rows but write only its own.

`POST /v1/bom/bundle-preview` shows what the company's rules add for a list of fixtures without
saving anything. The rule engine is plain code in `src/modules/bom/bundle-rules.ts`.

## Bills of materials

A project can have several BOMs (options for the client, or install phases):
`/v1/projects/:projectId/boms`, permissions `bom.read` and `bom.edit`, every change audited
against the project. Each line is a catalog fixture, a catalog accessory, or a custom line
("Trenching, 40 ft"), and records where it came from:

| Source   | Comes from                                   | Changes when                                |
| -------- | -------------------------------------------- | ------------------------------------------- |
| `design` | fixtures placed on the project's live scenes | `POST .../sync-design` replaces them        |
| `bundle` | bundle rules over all fixture lines          | any fixture line is added, changed, removed |
| `voice`  | a confirmed spoken parts list                | only by hand                                |
| `manual` | added or changed by hand                     | only by hand                                |

Creating a BOM copies the design by default (`fromDesign: false` starts it empty). Changing the
quantity of a bundle line turns it into a manual line that keeps its `ruleId`, and from then on
that rule is skipped for this BOM; set it to 0 to drop the accessory. Bundle lines cannot be
deleted, since the next recompute would bring them back.

`GET .../boms/:bomId/export.csv` gives Type, Brand, Model, Name, Quantity, Unit, Source and Notes,
leaving out lines at 0 and escaping cells that a spreadsheet would run as formulas.

## Voice-to-BOM

1. The app turns speech into text on the phone (iOS and Android both have on-device
   speech-to-text) and sends the transcript: `POST /v1/projects/:projectId/boms/:bomId/voice`
   (`bom.edit`, `Idempotency-Key` supported). It returns `202` with the capture and its job.
2. The worker's `bom.voice_parse` job (queue `voice`) splits the transcript into items and
   matches each phrase as above, then marks the capture `ready`.
3. The app shows each item with its matches (`GET .../voice/:captureId`). High-confidence items
   can be ticked by default; the contractor fixes the rest, picking another match or any catalog
   fixture or accessory.
4. `POST .../voice/:captureId/apply` adds the chosen items as `voice` lines (bundle rules are
   reapplied) and returns the BOM. A capture is applied once.

**Learning:** when the contractor picks anything but a confident top match, the item's words
become a company nickname for the fixture they picked (`nickname.learned` in the audit log), so
the same words match straight away next time.

**Parsers** (`VOICE_PARSER`):

- `rules` (default, free, no network): items end at commas, full stops and new lines, and at
  "and" / "plus" when a quantity follows. Reads digits, number words ("twenty four"), "a dozen",
  "a couple of", and trailing counts ("x 8"); a number followed by a unit ("4 watt") is a spec,
  not a count. Filler like "okay so we'll need" is dropped.
- `anthropic`: Claude (`VOICE_PARSER_MODEL`, default `claude-opus-5-5`, effort `low`) returns the
  items as structured output. It copes better with rambling speech and changes of mind ("make
  that eight"). Any failure, including a refusal, falls back to the rules, so a parse never fails
  because of the LLM. Matching stays deterministic either way: the LLM only splits the sentence.

The transcript goes to Claude only if the speaker allowed `voice_list`
([AI permissions](ai-permissions.md)); otherwise the rules read it.

A capture whose job failed reports `status: failed`.

## Suppliers and pricing

The `suppliers` module owns suppliers and their price lists. Like the catalog they are global and
kept by Nechtr staff (`/v1/admin/suppliers`, `PUT .../:supplierId/items` adds or updates prices
per fixture or accessory, in cents per unit, per foot for wire). Contractors see active
suppliers at `GET /v1/suppliers`.

A company links the suppliers it buys from at `PUT /v1/company-suppliers/:supplierId` (account
number, discount off list price, and one `preferred`), permission `company.settings.edit`,
audited. RLS keeps a company's accounts and discounts to itself.

`GET .../boms/:bomId/pricing` prices a BOM by every linked supplier (or one, with
`?supplierId=`): net unit price after the discount, line totals, list and net subtotals, and
`missingLineIds` for catalog lines the supplier has no price for. The preferred supplier comes
first, then the one with fewest missing lines, then the cheapest. Custom lines are never priced.
`export.csv?supplierId=` adds the supplier's SKU, unit price, line total and a subtotal row.

Orders to suppliers are made from the signed BOM ([delivery](delivery.md)) or from the
[marketplace](marketplace.md).
