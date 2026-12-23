# Permission to use outside AI services

Apple ([guideline 5.1.2(i)](https://developer.apple.com/app-store/review/guidelines/)): "You must
clearly disclose where personal data will be shared with third parties, including with third-party
AI, and obtain explicit permission before doing so." App Review wants three things before anything
is sent: what is sent, who gets it, and a yes. Module: `src/modules/ai-permissions`. Decision:
[ADR 0020](../adr/0020-ai-permissions.md).

## What a person can allow

| Feature           | Sent                                                           | To                             |
| ----------------- | -------------------------------------------------------------- | ------------------------------ |
| `night_render`    | the yard photo (with its file details), placed lights, labels  | Replicate, Black Forest Labs   |
| `motion_video`    | the yard photo (with its file details), the night render       | Replicate, Kling AI (Kuaishou) |
| `presenter_video` | the night render, the script (client's first name), the avatar | HeyGen                         |
| `voice_list`      | the text of a spoken parts list, never the recording           | Anthropic                      |

`voice_list` only exists while `VOICE_PARSER=anthropic`. The words are in `ai-disclosures.ts` and
must stay true: change them together with what the handlers send.

## In the app

1. `GET /v1/me/ai-permissions` gives each feature's text and `status`.
2. Before the first render or video, show the whole text (`purpose`, `dataSent`, `recipients` with
   their privacy links, `note`) with **Allow** and **Not now**, equally easy to tap.
3. On Allow: `POST /v1/me/ai-permissions/{feature}/allow` with the `disclosureVersion` shown.
4. Settings > Privacy lists them all, each with a switch: `POST .../{feature}/withdraw`.

Asking for a render or video without permission answers `403 ai_permission_required` with the text
in `permission`, so the app can also ask at that moment and try again. "Not now" must leave the rest
of the app working.

| Status      | Meaning                                                               |
| ----------- | --------------------------------------------------------------------- |
| `not_asked` | never answered                                                        |
| `allowed`   | the only one that lets data out                                       |
| `withdrawn` | taken back                                                            |
| `changed`   | allowed before, but what is sent or who gets it is now different: ask |

## How it is enforced

- **On request**: `AiPermissionsService.requireInTx`, before it counts against the plan.
- **In the worker**, right before sending: `requireForJobInTx`. Work still waiting when the person
  takes permission back fails with `ai_permission_withdrawn` and nothing is sent. Something already
  sent is finished and stored. Finished renders and videos stay.
- **Someone else's avatar**: a presenter linked to a team member also needs that member's
  `presenter_video` permission, or the request gets `409 presenter_permission_required`.
- **Voice lists** never fail: without permission our own rules read the transcript.
- The fake providers send nothing, but the request still asks, so the app's screen can be tried
  without keys.

A new AI feature needs an entry in `AI_FEATURES` and `ai-disclosures.ts`, and both checks.

## The record

`ai_permissions` holds one row per yes: person, feature, the version of the text, when, and when it
ended. It is audited as `ai_permission.allowed` and `ai_permission.withdrawn`. Permissions belong to
the person, not the company, and end when they delete their account.

The version is a date (`WORDING`) plus the recipients. Change the date when the meaning of the words
changes; another model owner in the settings changes it by itself. Either way everyone is asked again.

## Not covered by code

- The privacy policy must name these companies and say what they get.
- The homeowner is not a Nechtr user. The text reminds contractors to check with them; the terms of
  service should too.
- HeyGen's privacy policy says it may use input to improve its models unless you opt out, and
  handles business customers under their contract. Settle this with HeyGen before launch.
- Photos are sent as uploaded, including any location saved in the file.
