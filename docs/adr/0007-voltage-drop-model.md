# 0007: Voltage drop computed live from a constant-power model

**Status:** Accepted, 2026-12-19

## Context

Contractors quote low-voltage lighting from a site visit. If the far fixtures on a run get too
little voltage they look dim or flicker, and the fix after install (new cable, a bigger
transformer) comes out of the contractor's margin. The usual tools are rules of thumb ("100 ft
of 12/2 per 100 W") or the textbook formula with current taken as watts ÷ 12 V.

## Decision

- **Model LED fixtures as constant power**, solving voltages and currents together by iteration.
  As voltage sags, an LED driver draws more current, which the watts ÷ 12 V shortcut misses; on
  long runs that is the difference between 9.8 V and 10.3 V at the last fixture.
- **Resistance from NEC Chapter 9, Table 8 at 75 °C**, both conductors counted. Conservative for
  cable in cool ground, so the check errs toward thicker wire or a higher tap.
- **Compute on every read, store nothing.** The check is cheap (microseconds per run) and depends
  on the runs, the catalog and the company's rules; a stored result would go stale whenever any of
  them changed. Applying a suggestion writes ordinary run fields (gauge, tap), audited.
- **Ranges per fixture, defaults per company.** The catalog holds each fixture's rated range; a
  company sets the range for fixtures without one and its transformer load limit.
- **Keep the engine pure** (`src/modules/site/electrical.ts`), like the bundle rules engine, so it
  is unit-tested by hand-checked numbers and can later run in the app for instant feedback.

## Consequences

- Results match what a meter will read more closely than the rules of thumb, and the reasons are
  shown per fixture.
- Halogen lamps are slightly overstated (they draw less as voltage drops), which is on the safe
  side.
- The defaults (10 to 15 V, 80% load, current limits per gauge) are placeholders until Nechtr's
  install standard is confirmed; changing them is a settings change, not a code change.
