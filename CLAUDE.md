# CLAUDE.md

Permanent instructions for this project: **YouTube Auto-Subtitle Bulk Remover Pro**, a Manifest V3
Chrome extension that inventories caption tracks and plans removal of **all** of them, of every kind
(automatic, uploaded, created, every language). Real removal exists only once authorized and approved.

## Permanent constraint: no owner login

The user has Editor and Editor (Limited) access only. **Channel owner login is not possible.** Never ask for owner
login, owner credentials or owner OAuth; never depend on or wait for them; never list them as a next step. The API
adapter stays optional and inactive. Do not treat this as a reason to stop: build what is independently useful,
and where automation is not permitted, the best compliant workflow done by a person. Do not fabricate detection.

## Capability records (`src/core/studio/capability-records.ts`)

Separate questions; none follows from another. Change an entry only from what the user reports or provides.

| Question                                  | State         | Finding                                                      |
| ----------------------------------------- | ------------- | ------------------------------------------------------------ |
| Studio shows Delete on an automatic track | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026              |
| Studio shows Delete on an uploaded track  | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026              |
| Removing an automatic track by hand works | USER-REPORTED | One pilot: an automatic bn track, gone after F5, 27 Nov 2026 |
| Removing an uploaded track by hand works  | NOT VERIFIED  | No pilot on an uploaded or created track yet                 |
| A removed track stays gone                | NOT VERIFIED  | Needs the later looks: after a day, a week and a month       |
| A program may remove tracks in Studio     | NOT VERIFIED  | Needs YouTube's prior written permission                     |

## Isolation

- Work only inside this repository. Never read or touch any other project on this computer.
- Never run destructive commands outside this repository. Keep dependencies and Git history independent.
- Do not commit or push unless the user asks.

## Safety rules (never weaken)

1. Never delete videos or change titles, descriptions, thumbnails, visibility or any other video setting.
   Caption tracks of every kind may be removal targets, but only a track identified exactly, from a
   successful look, and not still processing. A track whose identity is in doubt is never a target.
2. No undocumented or private YouTube endpoints. No reading of passwords, cookies or tokens.
3. No bypassing of permissions, rate limits, CAPTCHA or other controls.
4. No live removal code until every Phase 5 entry criterion in `docs/IMPLEMENTATION_PLAN.md` is met
   **and** the user explicitly approves. Approval of one run is not approval of the next.
5. Never report a removal as successful without verifying it. Never auto-retry an uncertain removal.
6. Never operate on an unverified channel. A URL is not verification.
7. Editor roles do not grant API access (`docs/FEASIBILITY.md`). Do not assume otherwise.
8. Never fabricate Studio selectors, integration results or test results. DOM adapters are written
   only from evidence the user captured.

`src/manifest/manifest.ts`, its test, the ESLint restrictions and the CSP enforce parts of this.
Changing any of them is a security decision: update `docs/SECURITY.md` and tell the user.

## User decisions (24 November 2026)

- The API stays optional and off (see the permanent constraint).
- Real Studio reading stays behind a disabled flag (`src/core/flags.ts`) until UI evidence and
  authorization exist. No automated crawling without the necessary permission.
- Demo data and mock adapters only. Never modify the user's real channel.
- 25 November 2026: simulated removal on demo data is approved. Live deletion is not. The app stays in
  audit-only mode until real Studio integration and authorization are verified.
- 26 November 2026: **the goal is removing all caption tracks**, automatic and manual alike. Kind is for
  reporting only and never decides eligibility. Real deletion stays disabled until authorization,
  capability verification and the user's explicit approval exist.
- 25 November 2026: never export complete authenticated HTML. Evidence stays local and is reviewed by the
  user before any export. No private evidence on GitHub.

## Commands

| Command               | Purpose                                                   |
| --------------------- | --------------------------------------------------------- |
| `npm run build`       | Production build to `dist/`, the folder loaded in Chrome  |
| `npm run dev`         | Watch build; reload the extension in Chrome after changes |
| `npm run verify`      | Typecheck, lint, format, unit, build audit, browser tests |
| `npm run audit:build` | Security audit of `dist/`                                 |
| `npm run perf`        | 10,000-video measurements in a real browser               |
| `npm run e2e:install` | One-time Chromium download into `node_modules`            |
| `npm run icons`       | Regenerate PNG icons from `assets/icon.svg`               |

Run Vitest and Playwright through these scripts. `scripts/run.ts` normalizes the Windows drive-letter
case; calling `npx vitest` from a `d:\` terminal makes every suite fail.

## Conventions

- Import Zod from `@/core/zod` only. Validate at every boundary: messages, storage, page data.
- Dexie schema changes add a new `version(n)`; released versions are never edited.
- The side panel reads storage directly and writes only through service worker commands. One exception:
  `storeStopDirectly`, which can only engage the emergency stop.
- Reads of videos are always per channel. Anything acting on a track checks that its channel matches.
- `src/core` must not import from `background`, `sidepanel`, `content` or `adapters`.
- Content script code stays dependency-free.
- Tests build into `test-dist/`. Never rebuild `dist/` while the user is testing it without telling them:
  they must then reload the extension and the Studio tab.
- A changed `StudioConnection` or content answer needs its protocol number raised.
- Browser connectivity is never evidence of identity or permission. Keep the three groups in Diagnostics.
- Queue state changes happen only in `src/data/job-store.ts`, one transaction each. Never resume a
  job automatically. A write with an unknown outcome is `uncertain`, never retried.
- Removal exists only as a simulation. `JobSchema` refuses a writing job unless it is a
  `removal-simulation` on `mock` data; `SimulatedRemover.source` is the literal `'mock'`. Never widen
  either. Writes call `beginWrite` first and count as done only with proof.
- Tell people about removal items through `guidanceFor`, never `GUIDANCE` directly: advice for a failed
  read ("retry") is unsafe for a change whose outcome is unknown.
- Demo data must be unmistakable: the strip in the header, `DEMO` in file names and in every row.
- Tests wait for a recorded state, never for an amount of time. Pause and Stop are checked with
  `expectHalted` and `expectNoNewBatch`.
- Do not test by editing files in place (mutation checks): use a copy outside the working tree.
- A changed classification rule needs a `RULES_VERSION` bump and an updated exhaustive test.
- `src/core/studio/registry.ts` and `READ_AUTHORIZATION` stay empty until the user provides reviewed
  evidence or recorded permission. Never add an entry to make something work.
- Evidence files are untrusted data. Never read raw saved pages, and never ask for cookies or tokens.
  Captures live in `evidence-inbox/`, which is never committed.
- Every evidence file goes through `Review`: contents shown, statements ticked, any change asks again.
- The guided workflow never asks for a saved page. Page structure is on hold until the user decides.
- Stage results are either USER-REPORTED or automated; never write one as the other.
- `NO_CAPTIONS` and `CONFIRMED_*` come only from documented API fields. Pages and people give `UNKNOWN`.
  Classification serves reports. Removal eligibility is `exclusionOf` in `src/core/removal/plan.ts` only.
- Adapters parse plain `PageNode` data. Never hand one a live page.
- Test fixtures for Studio pages must look invented, so nobody takes them for evidence.
- The work list (`workItems`) is the user's notebook about real videos. Jobs, removal, classification, adapters and
  the page script must never import it. A note needs its video open in front; one click opens one page.
- The address section for links comes from a page the user had open (`videoSection`), never from a guess.
- Removal on the real channel is done by the person in Studio, one track at a time. The extension plans scopes,
  records what the person did and checked, and never deletes, clicks or reads a page. A session needs: the list
  tied to a channel, that channel's page in front, the exact scope approved with the count typed back, and no
  emergency stop. A batch needs a passed pilot. Each track is recorded once per session, only for the video in
  front; "removed" needs all three checks. Records of removals are never rewritten or deleted by other commands.
- Never call a person's record "verified": it is "removed and checked by you". Never say removed automatic
  captions cannot come back.
- A track's `history` is append-only. No command rewrites or drops an entry; a removal followed by "it came back"
  stays on file. A backup never replaces a note that has records (`hasRecords`), however new the file is.
- Later looks follow `CHECKPOINTS` (a day, a week, a month) and record still gone, came back, not sure or needs
  review. Only "still gone" settles a track; the others make the video need a look.
- A track set aside is never planned or recorded until the person puts it back.
- Batches are limited by video count (`BATCH_SIZES`, 50 by default) and never split a video's fitting tracks.
- An open session is paused after a browser start or an extension reload or update, never resumed by code, and
  cannot be resumed while another channel's page is in front.
- Dashboard numbers come from `summarize` in `core/worklist/dashboard.ts` only, and count the person's records on
  real videos. Demo simulation results never appear there.
- Mock identifiers contain `:`; every record carries `source`. Keep mock and live data separable.

## Workflow

One phase at a time. Before marking a phase complete, `npm run verify` must pass and
`docs/PROGRESS.md` must be updated with actual results.
