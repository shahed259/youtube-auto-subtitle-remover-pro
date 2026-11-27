# Architecture

```
 YouTube Studio tab                 Extension (no network: CSP connect-src 'self')
+---------------------+   ask/reply  +--------------------+  commands  +------------------+
| studio.js           |<------------>| Service worker     |<-----------| Side panel       |
| reads URL only (P1) |              | router > services  |            | React + Zustand  |
+---------------------+              +---------+----------+            +--------+---------+
                                               | all writes                     | live reads
                                               v                                v
                                     +------------------------------------------------+
                                     | IndexedDB via Dexie repositories (Zod-checked) |
                                     +------------------------------------------------+
```

**Constraint:** owner login is not possible, permanently. Access is Editor and Editor (Limited). No component may
need the owner, and the API adapter (4) is optional and inactive.

## Components

| #   | Component                       | Location                                                          | Status                            |
| --- | ------------------------------- | ----------------------------------------------------------------- | --------------------------------- |
| 1   | Service worker                  | `src/background`                                                  | Phase 1 done                      |
| 2   | Studio content script           | `src/content/studio`                                              | Address bar only; answer checked  |
| 3   | Studio DOM adapter              | `src/core/studio` (contract only)                                 | No adapter; blocked by B6/B7      |
| 4   | Official API adapter (optional) | `src/adapters/youtube-api`                                        | Optional, inactive, not built     |
| 5   | Video inventory engine          | `src/background/services.ts`                                      | Mock import done; live in Phase 2 |
| 6   | Track classification (reports)  | `src/core/classification`                                         | Phase 3 done                      |
| 7   | Authorization and safety engine | `src/core/safety`                                                 | Phase 1: all gates, locked        |
| 8   | Persistent queue engine         | `src/core/queue`, `src/data/job-store.ts`, `src/background/queue` | Phase 4 done                      |
| 9   | Guarded removal engine          | `src/core/removal`, `simulation-handler.ts`                       | Simulation done; live not started |
| 10  | Verification engine             | `simulation-handler.ts`                                           | Done for simulation               |
| 11  | IndexedDB repository            | `src/data`                                                        | Phase 1 done                      |
| 12  | Dashboard UI                    | `src/sidepanel`                                                   | Done for demo data                |
| 13  | Reporting engine                | `src/core/reporting`                                              | Done: six reports, CSV and JSON   |
| 14  | Logging and recovery            | `src/core/logging`, job store                                     | Phase 4 done                      |
| 15  | Automated testing               | `tests`, `.github/workflows`                                      | Done; CI runs on GitHub           |
| 16  | Evidence tools                  | `src/core/evidence`, `components/diagnostics`                     | Done; no real evidence yet        |
| 17  | Maintenance                     | `src/data/maintenance.ts`                                         | Integrity check, erase            |

Paths for unstarted components are planned and do not exist yet.

## Decisions

- **Three-pass Vite build, no extension plugin.** Each context needs a different module format, and a
  50-line script is easier to audit than a plugin that rewrites the manifest.
- **Read-only port.** `StudioReadAdapter` has no write methods. Removal will be a separate port, so
  audit code can never hold a write capability.
- **Panel reads, worker writes.** Live queries keep every open panel in sync; one writer keeps
  invariants in one place.
- **Emergency stop is stored, not in memory.** Chrome stops service workers freely. Work re-checks it
  before every batch, and unreadable settings are treated as stopped.
- **Observation is separate from classification.** Adapters record what they saw; Phase 3 decides.

## Classification (Phase 3)

| Evidence                                                           | Verdict                          |
| ------------------------------------------------------------------ | -------------------------------- |
| `trackKind` is ASR, nothing contradicts it                         | `ASR`                            |
| `trackKind` is standard or forced, nothing contradicts it          | `MANUAL`                         |
| Kind missing, unrecognized, or a Studio marking alone              | `UNKNOWN`                        |
| ASR, but credited to the creator, synced on upload, or not serving | `UNKNOWN`                        |
| Manual, but named or marked automatic                              | `UNKNOWN`                        |
| Reported for another video, or twice with different details        | `UNKNOWN`                        |
| Any entry unreadable                                               | Inspection fails, nothing stored |

Since 26 November 2026 the verdict serves reports only: removal covers every kind. Language, label and
position never establish a verdict. `eligible` is kept for reports and means "confirmed automatic, known
language"; nothing reads it to decide a removal. Raw evidence and the rules version are
stored with every verdict.

### Caption status

`answerFor` (`core/classification/caption-status.ts`) turns one reading into answers. It wraps the rules above and
can only make them stricter. Stored verdicts and `RULES_VERSION` are unchanged.

| Answer             | Only when                                                                    |
| ------------------ | ---------------------------------------------------------------------------- |
| `CONFIRMED_ASR`    | Official API, complete list, kind `ASR`, nothing against it                  |
| `CONFIRMED_MANUAL` | Official API, complete list, kind `standard` or `forced`, nothing against it |
| `NO_CAPTIONS`      | Official API, complete list, no track. Describes the video                   |
| `UNKNOWN`          | Everything else, including everything from a Studio page or a person         |

- A page or person that claims a track kind, sync flag or status is refused: only the API documents those.
- `getCaptionClassifier` is the only way to the adapter, and refuses a real channel. On demo data the pretend
  platform stands in for the official API.
- `answerFromPage` is where a future page reader plugs in. Today all its answers are `UNKNOWN`.

## Work list (real videos, by hand)

```
user's own list -> parse (user picks the column) -> workItems (IndexedDB, apart from demo data)
user opens a page by hand or by one link -> Chrome reports its address -> note accepted only if the ID matches
```

- `core/worklist`: IDs, what a person saw, how they know. No title, name, permission or removal field exists.
- A note is refused by the background unless that video is in front, so it cannot land on another video.
- Links use the address section of a page the user had open. Without one there is no link.
- States: to check, has subtitles, no subtitles, unclear. Which kind they are is kept for reports. None permits anything.
- Nothing that runs jobs, removes, classifies or runs in the page may import it; a test checks.

## Removal by hand, with sessions (0.10.0)

```
note a video: every track (language, kind, name if needed, backup)
  -> tie the list to a channel (its Studio page in front)
  -> pilot: one track, scope approved (two statements, count typed back)
  -> person removes it in Studio, presses F5, ticks: gone, others unchanged, video unchanged
  -> recorded "removed, checked by you"; pilot passed
  -> batch: choose kinds, languages, backed-up only -> dry run -> approve -> same per track
  -> later look: still gone, or came back (open again)
```

| Rule                                                     | Where                                       |
| -------------------------------------------------------- | ------------------------------------------- |
| Every kind planned alike; uncertain and removed ones not | `planSession` in `core/worklist/session.ts` |
| Scope recomputed and compared, digest included           | `worklist.startSession` in the router       |
| One open session; tied channel's page in front to start  | router, `WorklistRepository.startSession`   |
| Pilot of exactly one track before any batch              | `pilotPassed`                               |
| Record: in scope, once, video in front, not stopped      | router, `WorklistRepository.recordRemoval`  |
| "Removed" needs all three checks                         | `RemovalSchema`                             |
| Uncertain settled only by looking again                  | `resolve`                                   |
| Came back: the track is open again                       | `recheck`                                   |
| Another channel's page in front: session paused          | `SessionCard` in the panel                  |
| Emergency stop pauses the session; release resumes none  | `safety.engageStop`                         |

The extension never acts on the page. Its whole view of Studio is the tab's address, so it cannot see whether a
track is gone; the person's checks are the record, and they are named as such everywhere.

## Large lists, history and later looks (0.11.0)

| Concern                                          | Where                                                          |
| ------------------------------------------------ | -------------------------------------------------------------- |
| Track history, append-only, one entry per record | `TrackEventSchema`, `WorklistRepository` (`append`)            |
| Later looks at a day, a week and a month         | `CHECKPOINTS`, `dueCheckpoint` in `core/worklist/models.ts`    |
| Set aside: never planned or recorded             | `planSession`, `openTargets`, `recordRemoval`                  |
| Batches of 10, 25, 50 or 100 videos              | `SessionFilterSchema.videoLimit`, `planSession`                |
| Dashboard and session history                    | `summarize`, `sessionHistory` in `core/worklist/dashboard.ts`  |
| Records that contradict each other               | `checkWorklist`, also part of the stored-data check            |
| Broken IDs in an import, with rows               | `looksMalformed`, `videosInColumn` in `core/worklist/parse.ts` |
| Backup with sessions; records never overwritten  | `backupOf` (schema 2), `WorklistRepository.restore`            |
| Pause after a browser start or extension reload  | `pauseAfterRestart` in `background/index.ts`                   |

A record made before 0.11.0 has no history; its removal record stands in for it in reports.

## Queue (Phase 4)

```
job:   running <-> paused -> completed | cancelled
item:  pending -> in-flight -> done | failed | skipped | uncertain | cancelled
                  in-flight -> retry-wait -> in-flight
```

1. **Confirm** the adapter is on the locked channel.
2. **Claim** a batch in one transaction, which also checks the emergency stop and the channel lock.
3. **Run** attempts with a timeout and an abort signal.
4. **Confirm again.** If the channel is no longer the right one, reads are thrown away and changes become
   uncertain.
5. **Commit** results, item states, counts and checkpoint in one transaction. Each attempt has an id;
   results from any other attempt are discarded.
6. When drained, **reconcile** finished items with stored results, check that every item is accounted
   for, then complete.

| Event                      | Read job                       | Write job (none exists)         |
| -------------------------- | ------------------------------ | ------------------------------- |
| Transient error or timeout | Retry, up to 4 attempts        | Uncertain; pause                |
| Permanent error            | Failed; can be retried by hand | Failed; never retried           |
| Refused or rate limited    | Job pauses, no attempt used    | Uncertain; pause                |
| Ten failures in a row      | Job pauses                     | Job pauses                      |
| Worker or browser stops    | Item returns to the queue      | Uncertain; channel stays locked |
| Emergency stop or cancel   | Item released                  | Uncertain if it had started     |

After any interruption the job is paused and a person resumes it. While a job runs, the worker keeps
itself awake with a documented API call every 20 seconds, and an open panel checks in every 5 seconds.
Neither needs an extra permission.

## Simulated removal

The pretend platform (`simRemovals`) is separate from the job's own records, so results are read back
rather than assumed. One item is one track, and one item runs at a time.

1. **Plan** (`buildPlan`, pure). Every track of every kind is a target unless one reason excludes it: not
   identified beyond doubt (record damaged, or reported twice differently, or for another video), latest
   inspection failed, still processing, already removed, or its language not chosen.
2. **Approve.** The panel shows the plan with how many tracks of each kind it holds; the worker rebuilds it
   and refuses any difference, including in those counts.
3. **Check.** The stored record again, then a fresh look that must find the same track, unchanged and
   identified beyond doubt. Otherwise the item is `skipped`.
4. **Begin.** `beginWrite` re-checks stop, job, lock and attempt, and stores that a write is starting,
   in one transaction. A crash before this point costs nothing; after it, the item is `uncertain`.
5. **Remove** on the pretend platform, which refuses any track it does not have.
6. **Verify.** The track must be gone and every other track identical. Still there or unreadable:
   `uncertain`, pause. Another track changed: `uncertain`, hard stop.

Uncertain items are settled by looking ("Check results"). If looking cannot settle them, a person can
accept them as unresolved; they are recorded as outcome unknown, never as removed.

Every step is appended to `operations` in the same transaction as the change it describes.

## Browser connection

```
panel --(build must match)--> background --1 permission? 2 registered? 3 tab in front? 4 its address
                                         --5 ask script--> Studio tab: { protocol, build, address }
                                         --6 still the same tab and address?
```

- Steps 1 to 4 come from Chrome. Only step 5 needs the content script, so losing it loses nothing else.
- Connected means: answered, same build, same address, and the user is still on that page.
- Every check starts from nothing. No state is kept, so a stopped background or a reload cannot leave an old
  result behind, and the newest check always wins in the panel.
- The check never injects, reloads, opens or changes a tab.
- `__BUILD_ID__` is a hash of `src` and the version: same source, same ID.

## Studio readiness

Seeing a page and having verified access to a channel are separate, and only the first can happen today.

| Layer                          | What it does now                                                    |
| ------------------------------ | ------------------------------------------------------------------- |
| `connection.ts`                | One fact per field: permission, registration, tab, address, script  |
| `registry.ts`                  | Verified evidence, readers and indicators: all empty                |
| `contract.ts`                  | What a reader must satisfy; every rule must cite reviewed evidence  |
| `identity.ts`                  | Two independent signals plus the user's confirmation, per page view |
| `readiness.ts`                 | All checks must be OK; today `liveReadAllowed` is always false      |
| `core/evidence/sanitize.ts`    | Keeps page structure; removes everything not known to be harmless   |
| `core/evidence/private.ts`     | IDs found on the page and private words: exact bans, then a check   |
| `core/evidence/guide.ts`       | The seven things to identify: where to look, at what, how many      |
| `core/evidence/observation.ts` | What a person saw and how they know. Never reaches the classifier   |
| `core/evidence/redaction.ts`   | Screenshot cleaning: covered until uncovered                        |
| `core/evidence/pilot.ts`       | Numbers about one attempt, nothing from the page                    |
| `core/evidence/inspect.ts`     | Describes and compares captures; its results reach nothing else     |

- **Adapters get plain data.** `StudioDomAdapter.parse` receives a frozen `PageNode`, never a live page, so
  there is nothing to click or change.
- **Versioned.** A changed rule is a new version. Two different readers for one page means none is used.
- **No guesses.** Page types come from a verified reader only. An address section is shown, not interpreted.
- **Indicators.** `markerFrom` returns `null` unless reviewed evidence backs the indicator. Even then a
  Studio marker alone gives `UNKNOWN` until a reviewed `RULES_VERSION` change.

## Damage and failure

| Event                              | What happens                                                        |
| ---------------------------------- | ------------------------------------------------------------------- |
| Storage fails during any change    | The whole change is undone; a running job pauses                    |
| A job record is damaged            | Other jobs recover; nothing new can start until it is dealt with    |
| A work item is missing or damaged  | The job pauses instead of claiming to be complete                   |
| A lock has no job                  | Released at start                                                   |
| A track contradicts its evidence   | Never planned                                                       |
| The database is from a newer build | Not opened, so it cannot be overwritten                             |
| A screen fails                     | That screen shows an error; the stop and other screens keep working |
| The worker does not answer a stop  | The panel stores the stop itself; work re-reads it before acting    |

Diagnostics, **Stored data** checks every record and can erase demo data. Erasing is refused if any record
is not clearly demo data.

## Failures belong to the video

A failed inspection is stored on the video (`auditError`) with its cause and total attempts, so it
survives job deletion and is never shown as "not inspected". A later success clears it. A failed
re-audit keeps the earlier result but marks it and blocks simulation for that video.
