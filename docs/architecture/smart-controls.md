# Smart controls: linked controllers, zones, schedules and remote control

Roadmap phase 9a, the first step towards Pollinator hardware: after the install, the contractor
links the client's smart lighting controller to the property, so the office can see it is online,
switch zones, and set the lighting schedule without driving out. One module, `controls`, owns
these tables:

| Table                  | What it holds                                                                   |
| ---------------------- | ------------------------------------------------------------------------------- |
| `lighting_controllers` | a controller linked through its maker's cloud, its connection and schedule sync |
| `controller_zones`     | each switched output (channel), named and matched to a lighting plan zone       |
| `controller_schedules` | weekly programs: on at sunset + 15, off at 23:00, at 80%, for some or all zones |
| `controller_commands`  | everything sent to the controller, who asked and how it went                    |

```
install ──▶ link (serial + pairing code) ──▶ zones named ──▶ schedules saved ──▶ pushed to device
            claimed in the maker's cloud     matched to      sunset, clock      runs on its own,
            added to the asset register      plan zones      times, levels      offline too
                     │
                     └──▶ status scan every 15 min ──▶ offline? tell the office ──▶ back online
```

## Providers (the adapter)

No controller brand is chosen yet, so the module talks to hardware only through
`ControllerProvider` (`providers/controller-provider.ts`), one adapter per maker's cloud:

| Call          | Does                                                                         |
| ------------- | ---------------------------------------------------------------------------- |
| `claim`       | serial number + pairing code → the device's id, model, firmware and channels |
| `release`     | gives the device back when it is unlinked                                    |
| `status`      | online or not, firmware, each channel on/off and level                       |
| `setChannels` | switches or dims channels, returns the state after                           |
| `pushProgram` | replaces the device's whole program: schedules, its time zone, the location  |

Adapters throw `ControllerProviderError` with `device_not_found`, `invalid_pairing`,
`device_offline` or `provider_error` (and whether to retry), which the API and the worker turn
into the same error codes everywhere.

`ControllerProviders` lists the adapters this deployment can use (`GET /v1/control-providers`).
Today that is only **`fake`**, a pretend maker's cloud that is never on in production:

- serial numbers start with `FAKE-`; `FAKE-6CH-0001` has 6 channels, others 4; one with
  `OFFLINE` in it never answers;
- any pairing code works except `000000` (wrong code);
- device state is kept in the process, so the worker's view is what counts.

Adding Pollinator or a brand means one new adapter class, its credentials in the environment, and
one line in `ControllerProviders`. The schedule shape (`DeviceProgram`) is deliberately generic,
so each adapter maps it to its maker's format.

## Linking

`POST /v1/properties/{id}/controllers` with `provider`, `serialNumber`, `pairingCode`, and
optionally `projectId`, `assetId` and `location`:

1. checks the property, project and asset in a short read;
2. **claims the device** in the maker's cloud, outside any transaction, so no lock waits on it;
3. in one transaction: adds a `controller` asset to the property's register (unless `assetId`
   names one already there), records the controller and one zone per channel (`Zone 1`...),
   audits `controller.linked` and queues a first `refresh`.

A device can be linked by one company at a time: a unique index on `(provider, external_id)` for
linked rows works across companies (indexes ignore RLS), and a second link gets 409
`controller_already_linked`. Unlinking (`POST /v1/controllers/{id}/unlink`) keeps the row, its
zones, schedules and command history, and releases the device afterwards; linking it again makes
a new row. Controllers are never deleted.

The controller's `timezone` is the device's own, or the company's; schedules run on it.

## Zones

Each zone is a channel of the controller. `PATCH /v1/controllers/{id}/zones/{zoneId}` names it
("Front walk") and can match it to a zone of the job's lighting plan (`planZoneId`, which must be
on the plan of the controller's project). The zone keeps the last state the controller reported:
`on`, `level` (0 to 100 for dimmable zones) and when.

## Remote control

`POST /v1/controllers/{id}/commands` (202) with `kind`:

- `set_zones` with `zones: [{ zoneId, on, level? }]` (level only for dimmable zones)
- `all_on` (optional `level`) and `all_off`
- `refresh`: ask for its state now

The command is a row plus a `controller.command` job written in the same transaction (queue
`control`); the API never waits on a device. The worker sends it, records the state the device
reports back, and marks the command `succeeded` or `failed` with the reason. A device that does
not answer is tried again (3 attempts in all, a few seconds apart), then the command fails and the
controller shows offline. The app polls the command or the controller. `GET .../commands` is the
property's remote-control history; every send and result is in the audit log.

## Schedules

`POST /v1/controllers/{id}/schedules`:

```json
{
  "name": "Dusk to 11",
  "days": [0, 1, 2, 3, 4, 5, 6],
  "on": { "trigger": "sunset", "offsetMinutes": 15 },
  "off": { "trigger": "time", "time": "23:00" },
  "level": 80,
  "zoneIds": []
}
```

Triggers are `time` (a clock time, `HH:MM`, in the controller's time zone) or `sunset` /
`sunrise` with an offset of up to 4 hours either way. An off time that is not after the on time
is the next morning (sunset to sunrise). Empty `zoneIds` means every zone. Up to 20 per controller.

Every change (create, update, delete, a new time zone) sets the controller's `scheduleSync` to
`pending` and queues a `sync_schedules` command that pushes the **whole** program, with the
property's map location for sun times. The controller then runs it on its own, so the lights keep
their schedule when the internet is down. `synced` (with `schedulesSyncedAt`) or `failed` (with
`scheduleSyncError`) follows; a newer push in the queue keeps it `pending`.
`POST .../schedules/sync` pushes it again by hand (after a device reset).

`GET /v1/controllers/{id}/schedule-preview?days=7` shows when the lights will come on and go off,
as real instants: clock times through the time zone (daylight saving included), sunset and
sunrise worked out at the property (`sun-times.ts`, the NOAA formulas, good to a minute or two).
Without a map location on the property, sun times come back null with a note.

## Status and offline notices

Every `CONTROL_STATUS_INTERVAL_MS` (default 15 minutes) the worker's `ControllerStatusScanner`
queues a `controller.check` job for each linked controller not checked that long, across all
companies (system role; rows locked with `SKIP LOCKED` and stamped as queued, so two workers never
queue the same check). The check asks the device and records it like a command's reply.

When a controller goes from online to offline, or back, `ControllerState` publishes
`controller.offline` / `controller.online`, and the notifications module tells whoever linked it
(else the company's first owner): "Controller offline: Pat Johnson". `GET
/v1/controllers?connection=offline` is the call list.

## Permissions

| Permission        | Who                        | Allows                                          |
| ----------------- | -------------------------- | ----------------------------------------------- |
| `control.read`    | everyone in the company    | controllers, zones, schedules, history, preview |
| `control.operate` | installer, sales and up    | switching zones, all on/off, refresh            |
| `control.manage`  | installer, designer and up | link, unlink, name zones, schedules             |

Installers link and set up the controller at the install; sales can switch lights on for a demo.

## Trying it

`npm run db:seed` gives the demo company a "Demo Hub" (fake, 4 named zones) at the first client's
property. `npm run smoke` links a new fake controller, switches zones, saves a sunset schedule and
previews it. In Swagger, link one yourself with serial `FAKE-4CH-1234` and pairing code `123456`.

## Open questions

- **Which controllers first.** Pollinator's own hardware (and its API), or existing brands
  contractors already install (FX Luminaire Luxor, Kichler, Hunter, Novolink and others), each
  with its own cloud and partner terms. Each is one adapter.
- **Per-contractor accounts.** The adapters assume Nechtr holds one partner account per maker and
  claims devices with the pairing code. Brands that need each contractor (or homeowner) to sign
  in with OAuth would add a per-company connection with stored tokens.
- **Homeowner control.** Today only the company's people control the lights. Letting the client
  switch them from a client link or their own app is a later step.
- **Offline sensitivity.** One missed check marks a controller offline. If real devices drop off
  Wi-Fi briefly, wait for two misses before telling the office.
