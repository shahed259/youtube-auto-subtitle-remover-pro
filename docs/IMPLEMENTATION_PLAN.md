# Implementation plan

**Permanent constraint:** owner login is not possible. No phase asks for it, depends on it or waits for it.

Every phase also requires: `npm run verify` passes, safety rules in `CLAUDE.md` hold, and
`docs/PROGRESS.md` records actual results.

## Phase 0: Research and feasibility

- [x] Role, API, quota, Studio and policy limits documented with sources
- [x] Blockers listed, each with who can clear it and what evidence does
- [x] Unverified claims labelled as such

## Phase 1: Foundation

- [x] Strict TypeScript, ESLint, Prettier, Vitest and Playwright run clean
- [x] MV3 build loads in a real Chromium with no console errors
- [x] Permissions limited to `sidePanel` and `https://studio.youtube.com/*`, pinned by a test
- [x] Network egress from extension pages and worker blocked, proven in the browser
- [x] IndexedDB schema, repositories and restart survival tested
- [x] Messages validated; untrusted senders refused
- [x] Mock adapter covers ASR, manual, forced, unknown and no-caption cases
- [x] Emergency stop latches and halts work between batches
- [x] No removal code, command or adapter method exists

## Phase 2: Studio integration

Entry: B6 cleared (user supplies captured page evidence) and B7 cleared (authorization to read Studio
pages). Evidence needed, with names, emails and titles of private videos removed:

1. The Subtitles list page and one video's Subtitles page, saved as HTML
2. Examples of: automatic only, manual only, both in one language, several languages, no subtitles,
   and one still processing
3. What identifies the signed-in channel on the page
4. The same pages in another interface language, to prove nothing depends on English wording

What to capture and how to clean it: [STUDIO_EVIDENCE.md](STUDIO_EVIDENCE.md). Prepared, 25 November 2026:

- [x] Connection, page and identity checks, shown as NOT VERIFIED in Diagnostics
- [x] Versioned adapter contract; rules without reviewed evidence are refused
- [x] Local sanitizer and inspector for captures the user provides
- [x] Stage 1 page detection built, 25 November 2026 ([STUDIO_TEST_PLAN.md](STUDIO_TEST_PLAN.md))
- [x] Stage 1 tests A to F: USER-REPORTED PASS, 25 November 2026
- [x] Stage 2 guided collection built: records, screenshot cleaner, review before every file
- [x] Classification adapter built (`CONFIRMED_ASR`, `CONFIRMED_MANUAL`, `UNKNOWN`, `NO_CAPTIONS`), demo data only
- [ ] Stage 2: first real example recorded by the user
- [ ] Decision on page structure (Stage 2b), made by the user
- [x] Work list for real videos built (0.8.0): import, by-hand notes, backup, 10,000 videos
- [ ] Work list used on real videos, reported by the user
- [x] Delete shown for automatic and uploaded tracks: USER-REPORTED, 27 November 2026
- [x] Supervised removal by hand built (0.10.0): track inventory, pilot, sessions, checks, later looks
- [ ] Pilot: one track removed by hand and checked, reported by the user
- [ ] Later look at the pilot track, reported by the user

Then: adapter behind `liveStudioRead`, registered only in `src/adapters/registry.ts`. Because Studio
evidence alone currently gives `UNKNOWN`, accepting a Studio marker also needs a reviewed
`RULES_VERSION` change.

- [ ] Each selector cites a stored, anonymized evidence fixture
- [ ] Unknown page shape produces "unsupported", never a guess
- [ ] Channel verification needs at least two independent signals, plus user confirmation
- [ ] Channel change mid-session invalidates verification at once
- [ ] Inventory of 2,000+ videos is resumable and de-duplicated
- [ ] Caption inspection is read-only, proven by a DOM-mutation test

## Phase 3: Track classification (for reports since 26 November 2026)

Removal no longer depends on it: every kind is removed alike.

- [x] Output is `ASR`, `MANUAL` or `UNKNOWN`; only strong evidence yields `ASR`
- [x] Language, position or label text alone never yields `ASR`; conflicting evidence yields `UNKNOWN`
- [x] Evidence stored with every result; multiple languages covered
- [x] Exhaustive and property-style tests show no manual or unknown track is ever eligible

## Phase 4: Queue and recovery

- [x] Pause, resume, cancel and emergency stop tested at every state
- [x] Checkpoints are atomic; worker killed at any step recovers without repeating work
- [x] Items in flight when interrupted become `uncertain` and need human review
- [x] One job per channel; channel lock enforced and re-checked before every batch
- [x] Repeated requests and late results have no effect
- [x] Retries back off and are bounded; refusals and rate limits pause the job
- [x] Finished results are reconciled with storage before a job completes

## Phase 5: Guarded removal

Mock removal may be built any time after Phase 4. **Live entry, all required:**

1. B2 and B7 (YouTube's written permission) cleared, with evidence recorded
2. B6 and B9 cleared by reviewed evidence; one supervised trial on one video that the user explicitly approves
3. Safety tests from Phases 3 and 4 pass
4. The user explicitly approves live work in writing

Mock, done 25 November 2026:

- [x] Every exactly identified, settled track can be a target, of any kind (26 November 2026)
- [x] Approval names how many of each kind; a different count is refused
- [x] Pause, resume, cancel, emergency stop, crash recovery
- [x] Fresh re-check immediately before each simulated removal
- [x] Per-job approval naming count and languages, recomputed and compared
- [x] Success recorded only after a second look; uncertain is never retried automatically
- [x] Any change to another track stops the job

Live: nothing started.

**Removal by a person, with tracking** (built in 0.10.0, used by nobody yet). Needs B9, the user's explicit approval, and a design that: shows
one video at a time, refuses unclear ones, asks for a fresh look first, records only what the person did,
never calls it verified without a second look, and looks again days later (B5).

## Phase 6: Dashboard

- [x] Statistics, video list, review queue, progress, history, failures, settings
- [x] CSV (with formula-injection protection) and JSON export of six reports

## Phase 7: QA and production

- [x] Integration, security, performance and 2,500+ record simulations (10,000 in the browser)
- [x] Database recovery, cross-channel and error-handling tests
- [x] Security audit of the built extension
- [x] GitHub Actions workflow written for Linux, Windows and macOS
- [x] GitHub Actions running (results: PROGRESS.md and the Actions page)
- [ ] Branding review (B8)
