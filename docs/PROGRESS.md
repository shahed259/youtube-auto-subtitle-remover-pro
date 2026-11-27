# Progress

| Phase                | Status                                                            |
| -------------------- | ----------------------------------------------------------------- |
| 0 Research           | Complete, 24 November 2026                                        |
| 1 Foundation         | Complete, 24 November 2026                                        |
| 2 Studio integration | Preparation done, 25 November 2026. Reading: blocked by B6 and B7 |
| 3 ASR detection      | Complete on demo data, 24 November 2026                           |
| 4 Queue and recovery | Complete on demo data, 24 November 2026                           |
| 5 Guarded removal    | Simulation complete, 25 November 2026. Live: not started          |
| 6 Dashboard          | Complete on demo data, 25 November 2026                           |
| 7 QA and production  | Done locally, 25 November 2026. CI runs on GitHub: see below      |

## Large lists and the first real pilot, version 0.11.0

27 November 2026. **User-reported:** the first supervised removal on the real channel. One automatic Bangla (bn)
track, Editor / Editor (Limited), deleted in Studio by the user, absent after reloading, recorded in the extension
as removed and checked. Not an automated or API result. The other tracks and the video's details are still to be
checked independently; no other real removal is recorded here.

| Question                                  | State         | Finding                                                |
| ----------------------------------------- | ------------- | ------------------------------------------------------ |
| Studio shows Delete on an automatic track | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026        |
| Studio shows Delete on an uploaded track  | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026        |
| Removing an automatic track by hand works | USER-REPORTED | One pilot: an automatic bn track, gone after F5        |
| Removing an uploaded track by hand works  | NOT VERIFIED  | No pilot on an uploaded or created track yet           |
| A removed track stays gone                | NOT VERIFIED  | Needs the later looks: after a day, a week and a month |
| A program may remove tracks in Studio     | NOT VERIFIED  | Needs YouTube's prior written permission               |

Built; the extension still removes nothing, clicks nothing and reads only the tab's address:

- **Later looks** at a day, a week and a month: still gone, came back, not sure, needs review. Due looks are
  counted and filterable. Only "still gone" settles a track.
- **Track history**, append-only: every removal, look and set-aside is kept. A removal that came back stays on
  file, and a new removal no longer leaves the video marked "came back" (fixed; it did in 0.10.0).
- **Set aside for review:** a track in doubt leaves every plan, and cannot be recorded, until put back.
- **Import:** broken IDs and links are listed with their row numbers and never added. Repeats, IDs already listed
  and other cells are counted, as before.
- **Batches** of 10, 25, 50 or 100 videos, 50 by default; a video's fitting tracks are never split.
- **Sessions** pause after a browser start and after an extension reload or update. Resuming is refused while
  another channel's page is in front, in the background as well as in the panel.
- **Dashboard:** imported, not inspected, with and without subtitles, tracks, removed and checked, still to
  remove, failed, not sure, came back, set aside, looks due, completed, needing review, remaining, percent.
  Session history. A data check of records that contradict each other, also part of the stored-data check.
- **Search** by video ID; filter by state or by "Later look due". **JSON report** (summary, sessions, tracks with
  history, flagged `recordedBy: person`, `verifiedByExtension: false`, `simulated: false`).
- **Backup** now holds the sessions too. Restoring never replaces a note that has records, however new the file;
  open sessions come back paused (or cancelled if one is open). Backups from 0.10.0 still read.
- A pilot whose track later came back still counts as passed (fixed: in 0.10.0 it stopped counting).
- Policy pages read again ([FEASIBILITY.md](FEASIBILITY.md)): no officially supported bulk route for this role.

Results, Windows 11, Node 24.22.1, Playwright Chromium (made-up IDs and stand-in pages only):

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 760 passed, 0 failed, 34 files. Mock channels of 10, 50, 100, 2,500 and 10,000 videos
  with automatic, uploaded and unknown tracks, several languages, empty lists and unchecked videos: batches of 10,
  25, 50 and 100, and successive batches covering every track exactly once
- Browser tests: 59 passed, 0 failed. New: import with a broken ID, pilot on an automatic bn track, a later look,
  a batch of at most 10, a browser restart leaving the session paused, search, and the JSON report
- Large-channel tests: 4 passed, 0 failed. Work list of 10,000 IDs: a 10,125-row file checked in 87 ms, added and
  shown in 864 ms, one found in 10 ms, report 921 ms, backup 123 ms, restored in 343 ms. Simulated removal of every
  track of 2,500 demo videos: 249 s (limit 500 s)
- Security audit and production build: pass, 10 files, `dist` identical to the tested build. `npm audit`: 0
- Fault injection in a copy: 24 new rules broken one at a time. 21 were caught at once. Tests were added for the
  other three (history alone protecting a note, a pilot passing only by its own removal, a later look covering
  earlier checkpoints); all three are now caught. The second was a real gap; the other two are reachable only
  through restored data
- Found and fixed: a pilot stopped counting once its track came back; a track removed again kept "came back"
  and its video stayed in review; resuming was refused on another channel's page only in the panel. In the browser
  test, Chrome's browser-start event alone did not pause the session after a restart; with the install and update
  event added as well, it does. A real Chrome restart has not been tried
- No real Studio page was opened by any test, and no real caption was touched

## Supervised removal by hand, version 0.10.0

27 November 2026. **User-reported:** Studio shows Delete enabled to Editor / Editor (Limited) for automatic and
uploaded tracks. Recorded as three separate states:

| Question                                   | State         | Finding                                         |
| ------------------------------------------ | ------------- | ----------------------------------------------- |
| Studio shows Delete on an automatic track  | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026 |
| Studio shows Delete on an uploaded track   | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026 |
| Removing a track by hand works, stays gone | NOT VERIFIED  | Needs the pilot below, and a later look         |
| A program may remove tracks in Studio      | NOT VERIFIED  | Needs YouTube's prior written permission        |

Built, all of it recording what the person does; the extension removes nothing:

- Track inventory per video: language, kind, name, backup. Every kind is in scope.
- Channel tie, from a channel page in front. Another channel's page pauses the session.
- Pilot of one track; batches only after it passed. Scope with exact counts by kind and backup, a dry-run CSV,
  two statements and the count typed back. Consent resets when the scope changes or a start is refused.
- Per track: the documented Studio steps, then three checks after F5. Removed, not removed, or not sure. Not sure is
  settled only by looking again. Later looks: still gone, or came back (open again).
- Pause, resume, cancel, emergency stop (pauses the session), one open session, each track once per session.
- Work list states: to check, pending, removed (checked by you), failed, needs a look, no subtitles. Search by
  state, per-track CSV, backup and restore.
- Policies read again today ([FEASIBILITY.md](FEASIBILITY.md)). Help documents "Download subtitles" for backup.
- Unchanged: no program removal, permissions, page script, flags, the demo simulation and its safety checks.

Results, Windows 11, Node 24.22.1, Playwright Chromium (demo data and stand-in pages only):

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 711 passed, 0 failed, 33 files
- Browser tests: 58 passed, 0 failed, including a full pilot and batch with every check, pause, another channel,
  the emergency stop, "not sure" settled by looking again, and a track that came back
- Large-channel tests: 3 passed, 0 failed. Simulated removal of every track of 2,500 videos: 206 s (limit 500 s)
- Security audit and production build: pass, 10 files, identical to the tested build. `npm audit`: 0 vulnerabilities
- Fault injection in a copy: 17 session rules broken one at a time. 14 were caught at once; for the other three
  (scope membership, and the stop check on starting and on resuming) tests were added, and now catch them
- Found while testing and fixed: going to a channel page to approve made the panel lose the video; and consent stayed
  ticked after a refused start. Both changed in the panel, not in any check
- No real Studio page was opened by any test. Nothing removes a track: the person does, in Studio

## Real Studio findings, 27 November 2026 (user-reported)

| Check                                | Result     |
| ------------------------------------ | ---------- |
| Delete offered on an automatic track | NOT TESTED |
| Delete offered on an uploaded track  | NOT TESTED |
| 0.9.0 simulation on demo data        | NOT TESTED |

Nothing changes: B9 stays open, and no removal capability is claimed for Editor or Editor (Limited). Real deletion stays
disabled. Next: the looking-only test in [STUDIO_TEST_PLAN.md](STUDIO_TEST_PLAN.md). No code changed.

## All caption tracks, version 0.9.0

26 November 2026. **Requirement changed by the user: remove all caption tracks**, automatic, uploaded and created,
in every language. Real deletion stays disabled.

- The planner targets every track of every kind. It leaves out only a track that is not identified beyond doubt,
  whose latest inspection failed, that is still processing, already removed, or of a language not chosen. Tracks
  without a language form one group.
- Approval states how many automatic, uploaded and unidentified tracks it covers; the worker refuses any difference.
- Before each simulated removal: the stored record and a fresh look must identify the same track, unchanged. After:
  it must be gone and every other track identical. The pretend platform removes any track it has.
- Classification stays, for reports only. Panel wording no longer calls manual tracks protected.
- Work list: has subtitles, no subtitles or unclear; languages of every track.
- Tests now remove automatic, uploaded, forced, unrecognised and unidentified tracks in the simulation, and prove the
  next audit is short by exactly those, of each kind.
- Unchanged: queue, pause, resume, emergency stop, checkpoints, duplicate prevention, reports, permissions, flags.
  No command, port or method can change a video, its title, thumbnail or visibility.

Results, Windows 11, Node 24.22.1, Playwright Chromium (demo data and stand-in pages only):

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 696 passed, 0 failed, 32 files
- Browser tests: 57 passed, 0 failed
- Large-channel tests: 3 passed, 0 failed, after fixing the test itself: it looked for the old heading "Automatic
  tracks to include". The full simulation now removes about 2,900 tracks instead of 1,700 and took 210 to 255 s, so
  its limit was raised from 300 to 500 s in proportion. No limit on speed per track was loosened
- Security audit and production build: pass, 10 files, identical to the tested build. `npm audit`: 0 vulnerabilities
- Ten safety rules of the new planner and checks were broken one at a time in a copy: nine were caught at once, the
  tenth (the reason given for a track still processing) after a test was added
- GitHub CI: see the Actions page. Earlier runs were refused by the account's billing restriction

## Work without owner login, version 0.8.0

25 and 26 November 2026. **Permanent constraint recorded: owner login is not possible.** Every question, requirement and
next step that mentioned it is gone from the panel and the plans; a test keeps it out of what ships.

- **Work list for real videos.** Import of the user's own list (CSV, text, links; they pick the column), up to
  10,000 videos. They open each page; a note is accepted only while that video is in front. Progress, filters, skip,
  take back, CSV, backup and restore. It is a notebook: jobs, removal and classification cannot reach it.
- The import assumes no heading: every column is described, none is chosen when there are several, repeated and
  already listed videos and uneven rows are counted, and the user compares one ID first. Help does not say that an
  export holds video IDs; the panel no longer suggests it.
- Numbers-only report for the 10-video pilot.
- Read again: no page documents a label that tells an automatic track ([FEASIBILITY.md](FEASIBILITY.md)).
- Eighth evidence item: the entries of the subtitle menu, only read.
- Records made by 0.7.0 can still be opened.
- Database version 4 adds one table. Erasing demo data leaves the work list alone.
- **Corrected:** the notes said removal by hand "works with Editor access". Help does not say so (now B9).
- Official pages read for options that need no owner login ([FEASIBILITY.md](FEASIBILITY.md)).
- Permissions, content script, flags, classification and removal are unchanged.

Results, Windows 11, Node 24.22.1, Playwright Chromium (stand-in pages only):

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 694 passed, 0 failed, 32 files
- Browser tests: 57 passed, 0 failed. Large-channel tests: 3 passed, 0 failed
- Security audit and production build: pass, 10 files, identical to the tested build. `npm audit`: 0 vulnerabilities
- Eleven rules were broken one at a time in a copy: ten were caught at once, the eleventh after its test was
  strengthened
- Found in the review before committing and fixed: an export (CSV, Excel) put inside the project was not ignored by
  Git. None ever was there
- **GitHub CI did not test 0.7.0** (run 45664632324): GitHub refused to start the jobs because of the account's
  billing or spending limit. No step ran, so it says nothing about the code

## Stage 2: supervised evidence collection, version 0.7.0

25 November 2026. **Nothing has been collected or reviewed, and no Studio page has been read.** Steps:
[STUDIO_TEST_PLAN.md](STUDIO_TEST_PLAN.md).

- **Stage 1 tests A to F: USER-REPORTED PASS.** Shown apart from automated evidence in the test plan.
- Guided collection of seven items in the Evidence tab: what to choose, open and look at, and how many.
- Records say what a person saw and how they know. A guess, or Studio's own wording, is recorded but does not
  count. They have no field for an ID, title or address. Row order is never used.
- Screenshot cleaner: everything is covered until uncovered; covered pixels and file details are never copied.
- Every evidence file is shown and ticked before it can be saved; any change asks again.
- Classification adapter with four answers. A page or a person can only give `UNKNOWN`; a page can never give
  `NO_CAPTIONS`. Works on demo data only and refuses a real channel. Stored verdicts and rules are unchanged.
- Saved pages are no longer part of the first example: the user's rule is never to export complete
  authenticated HTML. The sanitizer is kept, folded away.
- Official rules read again: unchanged ([FEASIBILITY.md](FEASIBILITY.md)).
- Permissions, content script, background, flags and database are unchanged. Removal does not exist.

Results, Windows 11, Node 24.22.1, Playwright Chromium (automated evidence, no real Studio page):

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 671 passed, 0 failed, 31 files
- Browser tests: 52 passed, 0 failed
- Large-channel tests: 3 passed, 0 failed
- Security audit and production build: pass, 10 files, identical to the tested build. `npm audit`: 0
  vulnerabilities
- Eleven safety rules were broken one at a time in a copy: all eleven were caught
- Found in the review before committing and fixed: a raw saved page or screenshot put inside the project was not
  ignored by Git. None ever was there
- GitHub CI: the Actions page is the current source

Still needed before any subtitle can be read: B6 (reviewed captures, 0 of 7), a decision on page structure, B7 or
B1 (permission, none recorded), a verified channel, and a reviewed `RULES_VERSION` change.

## Stage 2: evidence pilot prepared, version 0.6.0

25 November 2026. Nothing has been captured or reviewed, and no Studio page has been read. Steps:
[STUDIO_TEST_PLAN.md](STUDIO_TEST_PLAN.md).

- **Defect found in review, before any real page was used:** IDs were recognised by shape only, which missed
  9.4% of random video IDs, and 15.6% behind a prefix such as `row-`. A list of 30 videos would have leaked
  some. Fixed: IDs the saved file names anywhere are banned exactly, and other attribute words must look like
  words. A last review found that only the body was searched; now the head, code and encoded links are too. Of 2,000,000 random IDs that appear nowhere else, 0.15% still pass the second check.
- Private words (names, email, title) are banned, then looked for in the result. No file can be made without
  any, or while one is left.
- A pilot report holds numbers only, and can be made even when a page is refused.
- Pages up to 40 MB are read; too many elements, depth or IDs is a refusal, never a partial check.
- Evidence files made by 0.5.1 or older are not accepted. None is known to exist.
- The connection code is unchanged since 0.5.1. Permissions are unchanged.

Results, Windows 11, Node 24.22.1, Playwright Chromium:

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 639 passed, 0 failed, 29 files
- Browser tests: 47 passed, 0 failed
- Security audit and production build: pass, 10 files

Still needed before any subtitle can be read: B6 (reviewed captures, 0 of 7), B7 or B1 (permission, none
recorded), a verified channel, and a reviewed `RULES_VERSION` change.

## Stage 1: Studio page detection, version 0.5.1

Built 25 November 2026. **Tests A to F: USER-REPORTED PASS in the user's own Chrome, 25 November 2026**
([STUDIO_TEST_PLAN.md](STUDIO_TEST_PLAN.md)). Not reported: the route lines, build, Chrome version and role.
Automated tests here use blank stand-in pages and are separate evidence.

**Reported by the user with 0.5.0:** site access and Studio tab OK, content script and page address
unavailable.

- **Cause, reproduced in a real browser with the same result:** the Studio tab was open before the extension
  was reloaded. Chrome adds a content script only when a page loads. The report did not include the text
  under the row. The user has since seen it connect after refreshing Studio, which fits this cause.
- **Why it looked worse than it was:** the page address was taken from the content script, although Chrome
  reports it with the permission the extension already has.
- **Found on the way:** Chrome reads panel files from disk at once but keeps the old background until the
  extension is reloaded. The new panel then claimed checks the old background had never made. Local test
  runs caused this by rebuilding `dist`, the folder the user had loaded.

**Fixed**

- The address comes from Chrome, so it no longer depends on the content script.
- The content script must answer, be this very build, and name the address Chrome reports.
- The panel and background compare builds. If they differ, no check is claimed at all.
- Separate causes: no host permission, not registered, not open, not in front, loading, no script, no reply,
  timed out, unreadable, another build, page changed. Each says what to do.
- A frozen tab times out after 2 seconds. A page that just loaded gets up to three tries.
- A stopped background is woken and asked once more.
- Tests build into `test-dist` and never touch `dist`.
- Channel and video IDs are hidden until asked for, and routes leave them out.

Permissions are unchanged. New browser calls only ask questions: `permissions.contains` and
`runtime.getManifest`. `scripting` would repair old tabs by itself but is a larger permission, so it was
not added. The extension never reloads a tab either: that could lose unsaved work.

Results, Windows 11, Node 24.22.1, Playwright Chromium:

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 614 passed, 0 failed, 29 files
- Browser tests: 44 passed, 0 failed, including 8 connection tests that reload the extension through
  `chrome://extensions`, replace its files, stop its background and freeze the tab
- Security audit and production build: pass, 10 files

## Results, version 0.4.0

Windows 11, Node 24.22.1, Playwright Chromium:

- Typecheck, lint (zero warnings) and format check: pass
- Unit and integration tests: 552 passed, 0 failed, 29 files
- Security audit of the build: pass, 10 files
- Browser tests: 34 passed, 0 failed
- Large-channel tests: 3 passed, 0 failed
- Production build: pass. `npm audit`: 0 vulnerabilities
- A clean copy installed with `npm ci --ignore-scripts`, as CI does: every non-browser check passes, and
  its build is byte-for-byte identical

**GitHub CI:** each run's result is on the repository's Actions page, which is the only current source.

- First run (commit `c9d47c6`): everything passed on Linux and macOS. On Windows one of 34 browser tests
  failed, so the package job was skipped.
- Cause: the test, not the queue. It gave the batch in progress 300 ms to end after Pause, and the runner
  took longer. Delaying that step by 600 ms in a copy reproduced the same numbers (49, then 98).
- Fix: no check of Pause or Stop depends on elapsed time any more. `tests/unit/pause.test.ts` pauses an
  audit and a writing job at every point of a run. Browser tests compare stored records, and the
  append-only checkpoints show a batch that ran between two looks.
- Nine ways of breaking Pause were tried in a copy: eight were caught. The ninth removed an early exit
  that repeats the check in `claim`, so no work was handed out.
- Second run (commit `867199e`): all browser tests passed on all three systems. On Windows one of 551 unit
  tests failed. It gave a write attempt 5 ms, which ran out while the start was still being saved. The
  engine did the safe thing: nothing was written and the item became uncertain.
- Fix: time limits in write tests now run out when the test says so, and that case has its own test. With
  every storage change delayed in a copy, the old test failed the same way and all 144 queue-related
  tests passed three times.

## Measured in the browser

| What                                   | Time                               |
| -------------------------------------- | ---------------------------------- |
| Load 10,000 demo videos                | 0.7 s                              |
| Audit 10,000                           | 94 s                               |
| Longest frame while auditing           | 61 ms                              |
| Video list, search                     | 0.2 s, 12 ms                       |
| Exports                                | 0.5 to 1.2 s each                  |
| Check every stored record              | 1.0 s                              |
| Audit per video, 2,000 to 8,000 videos | 6.9 to 9.2 ms (grows a little)     |
| Simulate every track of 2,500 videos   | 126 s, including uncertain results |

The demo adds about 12 ms of pretend delay per video. A real channel would be far slower.

## Complete workflow, one browser test

Load 2,500, audit, export, approve 791 Bangla tracks, pause, resume, emergency stop, release, restart the
browser in the middle of removing, finish, export, restart again, audit again. All pass. After the second
restart every exported row is identical; after the last audit the manual and unknown tracks are the same
ones and only the verified tracks are gone.

## Found and fixed while hardening

- One damaged job record stopped recovery for every job.
- A job could be called complete while a work item was missing or damaged.
- A channel lock without a job could never be released.
- An emergency stop that could not be saved did not cut running work short.
- The stop depended on the service worker answering. The panel now stores it itself if needed.
- A result read while the channel changed was filed under the old channel.
- Two channels with the same video ID could overwrite each other's tracks.
- The video list and review queue did not separate channels.
- Loading demo data deleted the old data first, so an interruption left half a channel.
- One broken record or screen blanked the whole panel.
- A database from a newer version was opened and could have been overwritten.
- Very long text could freeze the log redaction and the evidence check.
- Seen on screen: an evidence file kept the previous file's description.

### Deliberate breakage check

49 safety-critical lines broken one at a time on a copy outside the working tree: 40 caught at first. The
other 9 were covered by a second layer; tests were added for each and all 49 are now caught.

## Audit quality review, 25 November 2026

**The 8 failures are intentional.** The demo adapter makes 0.3% of inspections fail permanently, chosen by
a fixed roll. Recomputed without the adapter, the roll selects videos 13, 563, 888, 985, 1389, 1812, 1969
and 2003: exactly the 8 that failed. With faults off, all 2,500 succeed. They are still reported as failed.

| Checked            | Result                                                                 |
| ------------------ | ---------------------------------------------------------------------- |
| Temporary failures | All 34 designed ones retried once and succeeded                        |
| Permanent failures | Tried once, not retried automatically                                  |
| Review queue       | 192 videos, exactly those with an unidentified track                   |
| Outcomes           | 1,367 automatic, 419 mixed, 321 manual, 193 none, 192 review, 8 failed |
| Tracks             | 1,893 automatic, 1,034 manual, 192 unknown; matches ground truth       |
| Persistence        | Results and failures survive restarts and job deletion                 |

Defects this review found, all fixed and tested:

- Failures were kept on the job only, so the video showed as "Not inspected".
- The time estimate ignored saving and was about 25% too optimistic.
- Retrying a failure erased its attempt count.
- A finished job was titled by its scope, "Videos not inspected yet".
- Retry was offered for permanent failures with no hint that it would not help.

## Simulation

A Bangla-only run in the browser: 791 tracks approved, 784 removed and verified, 7 not removed (refused
or not applied, all built into the demo). The next audit found exactly 784 fewer automatic tracks and the
same 1,034 manual and 192 unknown ones.

Found by looking at the screen, then fixed: an uncertain removal showed the advice for a failed read
("Usually temporary. Retry"). Removals now have their own guidance, tested for every error.

### Deliberate breakage check

39 safety-critical lines in the new code were broken one at a time: 33 were caught at first, 6 were hidden
by a second layer. Tests were added for those 6 and all are now caught. Run by hand, not part of
`npm run verify`. An interrupted run once left the manual-track guard deleted in the working tree; the test
suite failed until it was restored, and such checks now run on a copy.

## Earlier checks

- Phase 4: 27 lines broken the same way; 26 caught, one test tightened.
- Classifier checked over 11,340 evidence combinations.
- Real service worker kill and real browser restart, mid-audit.
- Phase 1: with `connect-src` loosened in a temporary copy, the blocked worker request was allowed, so
  the egress test is measuring the CSP.

## Not verified

- Real YouTube Studio, the YouTube API, and any real caption track: never contacted.
- Classifier rules and removal checks against real data. The demo data is invented.
- The docked side panel (including saving files from it) in the user's own Chrome.

## Known limitations

- Studio evidence alone always gives `UNKNOWN`, so a Studio-only audit would confirm no automatic
  tracks until real evidence justifies a rule change.
- `isAutoSynced` and status checks may prove too cautious on real ASR tracks.
- A simulation pauses at every uncertain result and waits for a person, by design.
- Job history keeps the latest 20 finished jobs; export before then to keep older history.
- Reports and search work in memory; tested at 10,000 videos, and 25,000 without a browser.
- The sanitizer has only been tried on invented pages. Chrome leaves some page parts out when saving.
- If a record is too damaged to show that it is demo data, erasing is refused; removing the extension is
  then the only way to clear it.
