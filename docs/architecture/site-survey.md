# Site survey and the voltage-drop check

The contractor walks the property before designing: measures the beds, walks and walls, finds an
outdoor outlet, picks where the transformer goes and roughs out the wire runs. The survey records
that, and the voltage-drop check turns the wiring into answers a contractor can act on: "Oak
uplight 3 gets 9.4 V", "use the 14 V tap", "this run needs 10 AWG", "the transformer is at 92%".

Module: `src/modules/site`. Tables: `site_surveys`, `site_survey_areas`, `site_power_sources`,
`site_transformers`, `site_wire_runs`, `site_wire_run_fixtures` (all tenant tables with RLS).

## What a survey holds

One survey per project, at `/v1/projects/{projectId}/survey`:

| Part          | What it is                                                                   |
| ------------- | ---------------------------------------------------------------------------- |
| The survey    | Visit date, soil, irrigation, obstacles, existing lighting, access notes     |
| Areas         | Measured parts of the yard: walkway 40 × 4 ft, facade 60 ft long, oak 35 ft  |
| Power sources | Outlets and the panel: GFCI, circuit amps, in-use cover, a photo             |
| Transformers  | Usually a catalog model (capacity and taps copied in), plugged into a source |
| Wire runs     | Cable from a transformer, its gauge and tap, and its fixtures in order       |

`GET .../survey` returns all of it. Areas, power sources, transformers and runs each have their
own `POST`, `PATCH` (with `version`) and `DELETE`, and accept client-made ids for offline use.
`PATCH .../survey` with `status: completed` marks the visit done and publishes
`site_survey.completed`. Every change is audited against the project. Installers can read the
survey (they dig the trenches); sales and up can edit it.

### How a run is described

Fixtures are listed in order from the transformer. Each has `distanceFt`, the cable from the
previous point (the first from the transformer), and `legFt`, a branch from the run to the fixture:

```
Daisy chain                          Hub
T ──30── A ──10── B ──15── C         T ──80── (hub) ─┬─ 12 ─ A
distanceFt 30, 10, 15; legs 0        │               ├─ 15 ─ B
                                     distanceFt 80, 0, 0; legs 12, 15, 9
```

A run's cable is the sum of distances plus every leg (`cableFt` on the run).

## The check

`GET .../survey/electrical-check` computes everything live from the runs, the catalog and the
company's rules; nothing is stored, so it is never stale. `POST .../electrical-check/apply` sets
each run's gauge and tap to the suggestion (audited) and returns the check again.

The engine (`electrical.ts`) is pure functions with unit tests, like the bundle rules engine:

- **Cable:** two conductors, so a foot of run is two feet of copper. Resistance per gauge is NEC
  Chapter 9 Table 8 (stranded copper, 75 °C), which is conservative for buried cable.
- **Fixtures:** LED drivers draw constant power, so a fixture draws more current as its voltage
  sags. Voltages and currents are solved together by iteration (they settle in a few rounds).
- **Segments:** each length of cable carries the current of every fixture beyond it; a leg
  carries one fixture's current.
- **Ranges:** a fixture must get between its catalog `minVoltage` and `maxVoltage`; with none,
  the company's `minFixtureVoltage` and `maxFixtureVoltage` (defaults 10 and 15 V).
- **Current:** a run may carry at most `MAX_RUN_AMPS` for its gauge (UL 1838 limits a landscape
  circuit to 25 A; thinner cable less).
- **Transformers:** load is what the runs draw at their taps, wire losses included, against the
  rating. Above the company's `transformerMaxLoadPercent` (default 80) it warns and names the
  smallest catalog transformer that fits; above 100% it is an error.
- **Outlets:** the transformers on an outlet are checked against 80% of its circuit, at their full
  rating (a transformer can draw that much), since the outlet must carry them.

### Suggestions

For a run that fails, or has no tap chosen, the check tries the run's own gauge at each of its
transformer's taps from the lowest, then thicker gauges (12, 10, 8, 6 AWG). The first that keeps
every fixture in range and the current within the cable's limit is the suggestion, in plain words
("Use 10 AWG cable on the 14 V tap"). The lowest working tap is chosen so the nearest fixture
doesn't get too much. When nothing works, the issue says to split the run or move the transformer.

Every issue has a `severity` (`error` makes `ok` false; `warning` doesn't), a stable `code` and a
message to show as is.

| Code                        | Severity | Meaning                                                      |
| --------------------------- | -------- | ------------------------------------------------------------ |
| `fixture_low_voltage`       | error    | A fixture gets less than its range                           |
| `fixture_high_voltage`      | error    | A fixture gets more than its range (tap too high, run short) |
| `run_over_current`          | error    | More current than the cable carries: split the run           |
| `run_cannot_be_fixed`       | error    | No gauge or tap fixes it                                     |
| `tap_not_on_transformer`    | error    | The run's tap isn't one of the transformer's                 |
| `transformer_overloaded`    | error    | Over 100% of the rating                                      |
| `transformer_high_load`     | warning  | Over the company's limit                                     |
| `transformer_no_model_fits` | warning  | No catalog transformer is big enough: split the load         |
| `circuit_overloaded`        | warning  | The outlet's circuit is too small for its transformers       |
| `run_no_tap`                | warning  | No tap chosen; checked on the suggested one                  |
| `fixture_no_wattage`        | warning  | The catalog has no wattage; counted as 0 W                   |

## Catalog data it needs

- Fixtures: `wattage`, and `minVoltage` / `maxVoltage` when the maker gives a range.
- Transformers (accessories of kind `transformer`): `capacityW` and `tapsV`.
- Wire (kind `wire`): `gaugeAwg` and `packSize` (the spool).

## Into the BOM

`POST /v1/projects/{projectId}/boms/{bomId}/sync-survey` replaces the BOM's `survey` lines:

- **Cable** by gauge: the runs' cable plus 10% slack (`WIRE_SLACK_PERCENT`), rounded up to whole
  spools, from the catalog wire of that gauge (the transformers' brand first). With no catalog wire
  of a gauge, a custom line says what to buy.
- **Transformers:** each catalog model once per transformer; a typed-in one as a custom line.

While a BOM has survey lines, bundle rules that add wire or transformers are skipped, so cable
isn't counted twice; other bundle lines (connectors, stakes) stay. A survey line changed by hand
becomes `manual` and the next sync leaves it alone, like bundle lines.

## Not yet

- Lengths are typed in. The top-down lighting plan (next) will draw runs and give their lengths.
- Fixtures on a run are catalog fixtures, not linked to placements on photos; the plan will link
  one physical fixture to its plan position and photo placements.
- Halogen lamps (constant resistance) are modelled as constant power, which slightly overstates
  their drop: on the safe side.
- The default ranges and limits are conservative placeholders until the install standard is
  confirmed; companies can change them in their settings.
