# Top-down lighting plan

The contractor draws the job from above: the yard's zones, where the transformer goes, each wire
run and every fixture on it. The plan measures the cable from the drawing, sends the lengths to the
site survey (so the voltage-drop check and the BOM use them), shows each fixture's voltage, and
prints an installer plan for the crew.

Module: `src/modules/plan`. Tables: `lighting_plans`, `plan_zones`, `plan_markers`,
`plan_fixtures`, `plan_fixture_placements`, `plan_wire_runs`, `plan_run_fixtures` (all tenant
tables with RLS). Decision record: [ADR 0008](../adr/0008-lighting-plan-geometry.md).

## The plan

One per project, at `/v1/projects/{projectId}/plan`. It is drawn over a base layer:

| `baseKind`  | Base                                                    | Plan units         |
| ----------- | ------------------------------------------------------- | ------------------ |
| `blank`     | A grid, 200 × 150 by default                            | Feet (scale 1)     |
| `satellite` | An aerial image of the property, uploaded by the app    | The image's pixels |
| `drawing`   | A site plan or survey drawing, photographed or exported | The image's pixels |

Images are uploaded like photos (`POST .../media/uploads`, then `complete`) and chosen with
`baseMediaId`; the plan takes the image's width and height when the upload sent them. The app
picks and captures the satellite image itself (which map provider and its terms are the app's
choice); the backend stores it like any photo.

**Scale.** Everything is stored in plan units, and `feetPerUnit` turns units into feet. Set it
directly, or send `scale: { a, b, distanceFt }`: two points on the plan and the real distance
between them, as a contractor measures the driveway (40 ft) on a satellite image. Changing the
scale moves nothing; every length is measured again when read.

`northDeg` (degrees clockwise from up) puts a north arrow on the printed plan.

## What is drawn on it

| Part     | Route               | What it is                                                     |
| -------- | ------------------- | -------------------------------------------------------------- |
| Zones    | `.../plan/zones`    | Named outlines (Front yard, Driveway), with a colour           |
| Markers  | `.../plan/markers`  | `transformer` (a survey transformer), `hub`, or `note`         |
| Fixtures | `.../plan/fixtures` | One physical catalog fixture: position, aim, rise, run, photos |
| Runs     | `.../plan/runs`     | A survey wire run: its path (the trunk) and its fixtures       |

Each has `POST`, `PATCH` (with `version`) and `DELETE`, and accepts client-made ids for offline
use. **Every write answers with the whole plan**, since moving one fixture can change run lengths,
zones and issues. Every change is audited (`lighting_plan.*`) against the project. Installers and
viewers can read the plan (`plan.read`); sales and up can draw it (`plan.edit`).

- A **zone** reports its area in square feet and the fixtures inside it (the smallest zone wins
  where zones overlap) with their watts. Zones will become switched zones for smart controls.
- A **transformer marker** places a transformer from the site survey; each goes on the plan once.
  Runs start at it.
- A **plan fixture** is one physical fixture. `placementIds` links it to its placements on scene
  photos (same catalog fixture), so one fixture shows on the plan and in every photo it appears
  in. A placement belongs to at most one plan fixture; linking it elsewhere moves it. `riseFt`
  adds cable climbing a wall or tree. `runId` puts it on a run.
- A **plan run** draws a survey wire run (once each). Its trunk starts at its transformer's marker
  and follows `path`. Removing a survey run removes it from the plan; its fixtures stay, unwired.

### How a run is measured

Each fixture on a run joins the trunk at the nearest point on it, by a straight leg:

```
Daisy chain: the trunk passes the fixtures       Hub: the trunk ends at the hub
T ────●────●────●  path                           T ──────────────── ◆ ─ A
     A    B    C   legs ≈ 0                                          ├── B
                                                                     └── C
```

The fixtures are ordered by where they join, from the transformer, which gives the survey's
`distanceFt` (trunk from the previous fixture) and `legFt` (the leg, plus `riseFt`). A run's
`cableFt` is the trunk up to its last fixture plus every leg; trunk drawn past the last fixture is
not counted. With an empty path, every fixture is wired straight from the transformer. The
geometry is pure functions in `plan-geometry.ts`, unit tested.

## Into the survey: `POST .../plan/sync-survey`

The survey stays the input of the voltage-drop check and the BOM. Sync replaces each drawn run's
fixture list in the survey with the plan's: in order, one entry per fixture, with its lengths and
label, and the plan fixture's id (`planFixtureId` on the survey run's fixtures). It needs
`plan.edit` and `survey.edit`, and is audited on each survey run (`reason: lighting_plan`) and on
the plan. `runIds` limits it to some runs.

Runs are skipped (`skipped[].reason`) when their transformer is not on the plan
(`transformer_not_placed`) or they have no fixtures on the plan (`no_fixtures`), so a half-drawn
plan never wipes what was typed into the survey.

Sync is explicit, like `boms/{id}/sync-survey`: the survey's numbers change only when the
contractor says so. Until then each plan run shows `inSync: false` and an issue.

## What `GET .../plan` adds

- Each run: `stops` (the fixtures in order with `distanceFt`, `legFt` and the `joint` where the
  leg leaves the trunk, for drawing), `trunkFt`, `cableFt`, the survey's `surveyCableFt`, and
  `inSync`.
- Each fixture: its `zoneId`, `runId`, `placementIds`, and `electrical` (volts and status from the
  voltage-drop check) once its run is in sync.
- `issues`, each with a `code`, `severity` and a message to show as is:

| Code                         | Severity | Meaning                                              |
| ---------------------------- | -------- | ---------------------------------------------------- |
| `run_transformer_not_placed` | error    | The run's transformer is not on the plan: no lengths |
| `run_out_of_sync`            | warning  | The survey has other fixtures or lengths: sync       |
| `run_no_fixtures`            | warning  | A drawn run with no fixtures on it                   |
| `transformer_not_placed`     | warning  | A survey transformer is not on the plan              |
| `run_not_drawn`              | warning  | A survey wire run is not drawn                       |
| `fixture_not_wired`          | warning  | A plan fixture is on no run                          |

- `totals`: fixtures, watts and drawn cable.

## The installer plan PDF

`POST .../plan/pdf` (`plan.read` and `document.create`) makes a `lighting_plan` document in the
worker, followed like any document at `GET /v1/documents/{id}`. Page one is the drawing: the base
image faded, zones, each run in its own colour with its cable length, legs dashed, the transformer,
numbered fixtures (run by run from the transformer, then unwired ones) with their aim, note
callouts, a scale bar and a north arrow. Then the fixture schedule (zone, run, rise, volts with
LOW or HIGH flagged), the wire runs (cable, gauge, tap, lowest volts), the transformers with their
load, and the notes. No prices, so it can go to the crew. A missing base image draws on white.

## Not yet

- Legs are straight lines. A leg that must bend around something can be drawn as part of the
  trunk for now.
- The as-built plan (what was actually installed) comes with install jobs in phase 7.
- The editor itself is client work: the backend stores geometry and measures it.
