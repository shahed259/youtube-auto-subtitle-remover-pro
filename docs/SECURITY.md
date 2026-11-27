# Security

## Controls in this build

| Risk                                   | Control                                                                               | Proof                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------- |
| Unwanted removal                       | No live removal code, command or adapter method                                       | router, safety, mock-adapter tests        |
| Data leaving the device                | CSP `connect-src 'self'`; no network APIs (ESLint)                                    | e2e egress test, panel and worker         |
| Content script misuse                  | 1 KB, dependency-free, reads `location.href` on request only                          | e2e scan of built file; DOM unchanged     |
| Excess permission                      | `sidePanel` plus one host; no `tabs`, `cookies`, `scripting`                          | manifest test                             |
| Asking for more access                 | `permissions.contains` only; asking or changing is refused by lint and audit          | studio-tab, audit-build tests             |
| Stale or false page answer             | Same build, and the address Chrome reports, in the tab still in front                 | studio-tab tests, connection e2e          |
| Checks claimed that were never made    | Panel and background builds must match, or no result is shown                         | client-store tests, connection e2e        |
| Channel named in a screenshot          | IDs hidden until asked for; diagnostics file has none                                 | extension e2e, readiness tests            |
| Web page issuing commands              | Sender must be this extension's own page                                              | router tests                              |
| Malformed or hostile data              | Zod strict schemas at message, storage and page boundaries                            | router, models, studio-tab tests          |
| Demo data mistaken for real            | `source` on every record; incompatible identifier formats                             | models tests                              |
| Secrets in logs                        | Key and pattern redaction, size limits, 2,000-entry cap                               | logging tests                             |
| Wrong track removed                    | Exact identity from storage and a fresh look; doubt about identity excludes           | simulation, db-recovery tests             |
| Live access switched on by accident    | Compile-time flags; no live adapter exists                                            | registry tests                            |
| Simulation reaching something real     | Mock-only port type, schema rule, gate, handler, adapter and storage checks           | simulation tests                          |
| Track removed without approval         | Plan, kind counts and digest recomputed and compared; any change refuses              | simulation tests                          |
| Video or its settings changed          | No such command, port or method exists; removal acts on one track only                | router, safety, simulation tests          |
| Unapproved or outdated plan            | Recomputed on create; count, languages and digest must match                          | simulation tests                          |
| Unverified result called success       | Done requires proof; anything else is uncertain                                       | simulation, report tests                  |
| Spreadsheet formula injection          | Leading formula characters neutralized                                                | report tests                              |
| Write without authorization            | Checked on create, resume and before every item                                       | write-safety tests                        |
| Uncertain write repeated               | Never retried; channel stays locked until checked                                     | write-safety tests                        |
| Work on the wrong channel              | Lock, plus identity check before every batch                                          | queue tests                               |
| Corrupt settings                       | Fail safe: treated as emergency-stopped                                               | repository tests                          |
| Build contains something unapproved    | `npm run audit:build` checks files, manifest, CSP, APIs and addresses                 | audit-build tests, 50+ bad builds refused |
| Page detection mistaken for access     | Separate checks; an address is never a signal                                         | studio-readiness tests                    |
| Invented Studio selectors              | Every rule must cite reviewed evidence; registries are empty                          | studio-readiness tests                    |
| Secrets in a saved page                | Allowlist sanitizer; scripts dropped; wording off by default; not stored              | evidence tests, diagnostics e2e           |
| IDs that do not look like IDs          | IDs in the page's links and code banned exactly; other words must look real           | evidence tests, random IDs                |
| Names the tool cannot know             | Private words banned, then checked in the result; no file if any is left              | evidence tests, diagnostics e2e           |
| Private detail left in a screenshot    | All covered until uncovered; rest never copied; new file, no file details             | evidence e2e, every pixel checked         |
| Evidence saved without being read      | Contents shown, every statement ticked; any change asks again                         | evidence and diagnostics e2e              |
| A person's account taken as proof      | Records reach no registry; people and pages can only give UNKNOWN                     | caption-status, observation tests         |
| Empty or failed reading called empty   | `NO_CAPTIONS` only from a complete, documented, empty list                            | caption-status tests                      |
| Evidence committed by accident         | Evidence files, saved pages, pictures and archives ignored by Git                     | observation test                          |
| A note about the wrong video           | Refused unless that video is the one in front, checked in the background              | worklist tests, worklist e2e              |
| Notes taken for permission             | No such field; out of reach of jobs, removal and classification                       | worklist tests                            |
| Pages opened without a person          | One link per click; no tab is opened, moved or reloaded by code                       | worklist e2e, audit-build tests           |
| Hostile list or backup                 | Whole cells only, strict schemas, size limits, exact link addresses                   | worklist tests                            |
| Removal scope changed after approval   | Scope recomputed with digest; count typed back; consent reset on any change           | sessions tests, worklist e2e              |
| Batch before the process is proven     | Batch refused until a one-track pilot was removed and checked                         | sessions tests, worklist e2e              |
| Removal recorded for the wrong video   | Only the video in front, only tracks in scope, once per session                       | sessions tests, worklist e2e              |
| Wrong channel                          | Tied channel's page in front to start; another channel pauses the session             | sessions tests, worklist e2e              |
| Resuming in the wrong place            | Refused while another channel's page is in front                                      | large-worklist tests                      |
| A session left running after a restart | Paused on browser start and on extension reload or update; resumed only by the person | large-worklist tests, worklist e2e        |
| Earlier records lost                   | Track history is append-only; a backup never replaces a note with records             | large-worklist tests                      |
| A track whose identity is in doubt     | Set aside: never planned, never recorded until put back                               | large-worklist tests                      |
| Broken IDs imported                    | Reported with row numbers, never added or repaired                                    | large-worklist tests, worklist e2e        |
| A person's record taken as proof       | Named "checked by you"; "removed" needs all three checks; never "verified"            | sessions tests                            |
| Removal history lost                   | Notes with a removal cannot be rewritten, taken off or emptied with a session         | sessions tests                            |
| Reporting a failed capture             | Pilot report: numbers only, made even when the page is refused                        | evidence tests, diagnostics e2e           |
| Edited or unsafe evidence file         | Strict schema, re-scan and digest on the way in                                       | evidence tests                            |
| Records of two channels mixed          | Channel checked on plan, store, mark and before and after each batch                  | cross-channel tests                       |
| Stored data damaged                    | Integrity check; damaged records are never acted on                                   | db-recovery tests                         |
| Stop unreachable when worker fails     | Panel stores the stop itself; it can only engage it                                   | client-store tests, diagnostics e2e       |
| Compromised CI                         | Read-only token, no secrets, actions pinned to commits, no package scripts            | ci tests                                  |
| Remote or injected code                | CSP without `unsafe-*`; no `eval`; Zod JIT disabled                                   | manifest test, e2e console check          |

## Data

Stored in this Chrome profile's IndexedDB only: settings, demo
inventory, caption evidence, jobs, activity log, and the work list (video IDs the user added, and notes). Nothing is
sent anywhere. Removing the extension deletes it. IndexedDB is **not encrypted**: anyone with access
to the OS account can read it, so never store secrets there.

## Limits of these controls

- Extension CSP does not apply to content scripts. Those rely on lint rules and the built-file scan.
- ESLint restrictions are guard rails for development, not a sandbox.
- Redaction is pattern-based and is a backstop, not permission to log sensitive data.
- The write rules are proven on demo data only. They have never run against YouTube.
- Exported files are plain, unencrypted files wherever the browser saves them.
- The plan digest detects change; it is not a signature.
- After Chrome stops the worker, an open panel can show "Running" for about 5 seconds before it notices.
- A URL-derived channel ID is a hint and passes no safety gate.

- The sanitizer cannot tell a private phrase from a label. It relies on wording being off by default and
  on the person reading the file before sharing it.
- The extension cannot see whether a track is gone: it reads only the address. Removals on the real channel are
  what the person checked, after reloading. A channel tie comes from an address and is a hint.
- The screenshot cleaner cannot read a picture. Whatever the person uncovers is in the file.
- A record contains what the person typed. Private details they did not list, and that have no known shape, are
  caught only by their own reading.
- The build audit looks for known patterns in minified code. It backs up the CSP and the permission list,
  which are what actually prevent harm.

## Review triggers

Any change to `src/core/studio/registry.ts`, `READ_AUTHORIZATION`, `scripts/audit-rules.ts`, manifest permissions, hosts, CSP, message senders, ESLint restrictions, or
`LIVE_REMOVAL_IMPLEMENTED` needs explicit user approval and an update here.
