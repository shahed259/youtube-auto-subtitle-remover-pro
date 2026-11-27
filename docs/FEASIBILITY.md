# Phase 0: Research and feasibility

Researched 24 November 2026 against the live pages. "Verbatim" means the quote was read in the
downloaded page.

## Verdict

| Capability                                  | Verdict                                                   |
| ------------------------------------------- | --------------------------------------------------------- |
| Official API with Editor / Editor (Limited) | **Not supported**                                         |
| Official API with the owner signed in       | **Closed.** Not possible on this project, permanently     |
| Automated bulk clicking in Studio           | **Prohibited** without YouTube's prior written permission |
| A person deleting captions in Studio        | Documented per language. For **Editors**: not stated      |
| A person noting what they see in Studio     | Feasible. Built in 0.8.0 (work list)                      |
| Private Studio endpoints                    | **Prohibited**                                            |
| Offline audit tool, queue, reports          | Feasible                                                  |

With the access described (Editor or Editor (Limited)), **no compliant route to automated bulk
removal exists today.** Unattended work needs B2, which is not a coding task. Work by a person, with the
extension keeping track, needs no API and no owner login.

## Findings

### Channel roles

Source: [Channel permissions](https://support.google.com/youtube/answer/9481328)

- Verbatim: "Even though the owner can access these features, invited users can't access: YouTube
  Music, YouTube Kids app, YouTube APIs".
- Editor (Limited): "Same permissions as Editor", "Same limitations as Editor", "Can't access revenue
  data".
- Subtitle Editor: "Can add, edit, publish and delete subtitles on eligible videos".
- In the supported-actions table, "Captions, private video sharing" is marked as supported in the
  "YT Studio on a computer" column and dashed for the Studio app and YouTube.

### Data API

Sources: [captions](https://developers.google.com/youtube/v3/docs/captions),
[captions.list](https://developers.google.com/youtube/v3/docs/captions/list),
[captions.delete](https://developers.google.com/youtube/v3/docs/captions/delete),
[quota](https://developers.google.com/youtube/v3/determine_quota_cost)

- `snippet.trackKind` is `ASR`, `forced` or `standard`. ASR is "A caption track generated using
  automatic speech recognition." This is the only documented machine-readable ASR signal found.
- `captions.list` and `captions.delete` cost 50 units each and need the `youtube.force-ssl` or
  `youtubepartner` scope. Default quota is 10,000 units per day for these methods.
- The delete page neither confirms nor excludes ASR tracks. Documented errors: 403 `forbidden`,
  404 `captionNotFound`.
- `isAutoSynced` is about timing of an uploaded track. It is **not** an ASR signal.

Quota estimate for 2,000 videos with one ASR track each, at the default quota:

| Step                          | Units       | Days   |
| ----------------------------- | ----------- | ------ |
| Audit (`list`)                | 100,000     | 10     |
| Delete                        | 100,000     | 10     |
| Verify afterwards (`list`)    | 100,000     | 10     |
| Re-check just before deletion | 100,000     | 10     |
| **Total with all safeguards** | **400,000** | **40** |

A quota extension is requested from Google; using several projects to multiply quota is prohibited.

### Studio

Sources: [Edit or remove captions](https://support.google.com/youtube/answer/2734705),
[Automatic captions](https://support.google.com/youtube/answer/6373554)

- Manual deletion is documented: Subtitles, then Options, Delete, Delete captions, per language.
- No bulk caption deletion was found in the Help pages searched.
- Whether deletion can be undone, and whether YouTube may regenerate automatic captions later, is
  **not stated** on those pages. Search-engine summaries claim deletion is permanent, but that
  sentence was not in the pages downloaded. Design assumption: **irreversible**.

### Policy

- [Terms of Service](https://www.youtube.com/t/terms): users may not "access the Service using any
  automated means (such as robots, botnets or scrapers) except" for public search engines or "with
  YouTube's prior written permission".
- [Developer Policies](https://developers.google.com/youtube/terms/developer-policies), verbatim:
  "must not, and must not encourage, enable, or require others to, directly or indirectly, scrape
  YouTube Applications"; "You must not use undocumented APIs without express permission"; "you must
  not automate or trigger views, uploads, comments, likes, dislikes, or other actions without the
  user's prior specific and express consent"; stored API data must be deleted or refreshed after
  30 calendar days in the cases described in III.E.4.

This is an engineering reading of the policies, not legal advice.

## Blockers

| ID  | Blocker                                              | Who can clear it | What clears it                                                |
| --- | ---------------------------------------------------- | ---------------- | ------------------------------------------------------------- |
| B1  | Editor roles cannot use YouTube APIs                 | Nobody: closed   | Owner login is not possible. Never asked for, never waited on |
| B2  | A program acting in Studio needs written permission  | YouTube          | The written permission                                        |
| B5  | Whether removed automatic tracks come back: unknown  | Evidence         | Looking again days after an allowed, hand-made removal        |
| B6  | No evidence of what Studio pages show                | User             | Stage 2 records and pictures, then page structure             |
| B7  | A program reading Studio may be "automated means"    | YouTube          | B2. Until then: address bar only                              |
| B8  | Name uses "YouTube"; branding rules not yet reviewed | User             | Review before any Chrome Web Store submission                 |
| B9  | Whether an Editor can remove caption tracks          | Evidence         | Stage 2 item 8 on an automatic and a manual track, only read  |
| B10 | No list of the channel's 2,000+ videos               | User             | Exports from Studio, or any list of their own                 |

B3 and B4 concerned the API and are closed with B1. Live removal by a program needs B2, B6, B7 and B9. Removal by a
person needs B9 and the user's explicit approval, and is not supported by the extension yet.

## Permission review, 25 November 2026

Read again for Stage 2, on the pages linked above. Nothing has changed, and no permission is recorded.

| Question                                             | What the official page says                                           | Consequence                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| Can Editor or Editor (Limited) use the API?          | Invited users can't access "YouTube APIs"                             | The API route is closed (B1)                          |
| May a program read Studio?                           | Automated means need "YouTube's prior written permission"             | Stays off (B7)                                        |
| May pages be scraped or undocumented APIs used?      | Developer Policies III.E.6 and III.D.7: no                            | Never built                                           |
| What documents an automatic track?                   | `trackKind` `ASR`: "generated using automatic speech recognition"     | The only confirming evidence in the classifier        |
| How does Studio mark an automatic or processing one? | Not stated in either Help page                                        | No wording is assumed                                 |
| Is the list from `captions.list` complete?           | The documented response has `kind`, `etag` and `items`, and no paging | Basis for `NO_CAPTIONS`; confirm on the first API run |
| Can the API delete an automatic track?               | Not stated                                                            | B3 stands                                             |

A person looking at a page they may open, and writing down what they see, is not automated access. This is an
engineering reading, not legal advice. Whoever makes a screenshot or record must be allowed to.

Help says that for automatic captions one selects "Duplicate and edit". That describes an action and is not a
documented marking, so it is not evidence of a track's kind.

## User decisions, 24 November 2026

- **B1:** owner authorization must not be assumed. The API adapter stays optional, unbuilt and off.
- **B7:** real Studio reading is wanted eventually, using only authorized, policy-compliant,
  read-only methods. Until evidence (B6) and authorization exist it stays off; the extension reads
  the address bar only.

## Permanent constraint, 25 November 2026

**Channel owner login is not possible.** Access is Editor and Editor (Limited) only. Nobody may be asked to sign in
as the owner, for the owner's credentials, or for owner OAuth, and nothing may depend on or wait for it. The API
adapter stays optional, unbuilt and inactive. This is not a reason to stop other work.

Consequence, stated plainly: the API's `trackKind` was the only documented, machine-readable sign of an automatic
track. Without it, `CONFIRMED_ASR` cannot be reached on the real channel today. Only reviewed Studio evidence and
a rule change could alter that.

## Options that need no owner login

Read on 25 November 2026.

| Option                                      | What the official page says                                                                                                                        | Use here                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Export from Studio, Analytics Advanced mode | "Export current view"; "Downloaded reports are limited to 500 rows" ([Help](https://support.google.com/youtube/answer/9717005))                    | Work list import, if it holds video IDs. Which columns it has and which roles may export: not stated |
| A person working in Studio                  | Steps to remove a language: Subtitles, Options, Delete ([Help](https://support.google.com/youtube/answer/2734705)). Undo and unpublish: not stated | Work list for looking. Removal support: not built                                                    |
| Editor's rights over captions               | "Can edit everything"; "Can't delete channel or published content" ([Help](https://support.google.com/youtube/answer/9481328))                     | Whether captions are "published content" is not stated: B9                                           |
| Turning automatic captions off in advance   | Not stated for ordinary videos ([Help](https://support.google.com/youtube/answer/6373554))                                                         | None                                                                                                 |
| Public data with an API key, no sign-in     | "unauthorized requests only retrieve public data" ([docs](https://developers.google.com/youtube/v3/getting-started))                               | Could list public videos. **Not built**: the API is inactive                                         |
| `contentDetails.caption` in that data       | "Indicates whether captions are available for the video." Whether automatic ones count: not stated                                                 | Cannot tell automatic from uploaded                                                                  |
| YouTube's written permission (B2)           | Terms: automated means "with YouTube's prior written permission"                                                                                   | The only route to unattended work                                                                    |

## Can Editor access inspect automatic captions? 26 November 2026

**No page documents a label that tells a person, or a program, that a track is automatic.** Read: caption settings,
adding captions, automatic captions, editing captions, transcript tips, Advanced mode, Analytics and Reporting
dimensions, channel permissions.

| Documented fact                                                                                                                                         | What it is worth                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| "For automatic captions, select Duplicate and edit" ([Help](https://support.google.com/youtube/answer/2734705))                                         | An action offered for automatic tracks. Worth looking for (item 8). Not a label  |
| "Automatic captions will be in the video's default language only." ([Help](https://support.google.com/youtube/answer/2734796))                          | Can only cast doubt on a track in another language. Never shows one is automatic |
| Reporting API dimensions name a caption's language and auto-translation ([docs](https://developers.google.com/youtube/reporting/v1/reports/dimensions)) | No dimension separates automatic from uploaded. The API is inactive here         |
| Editor: "Can view all channel data", "Can edit everything" ([Help](https://support.google.com/youtube/answer/9481328))                                  | Looking is covered. Export and removing captions are not mentioned               |

The classifier uses none of these.

| Status with Editor access                  | What                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Works today, user-reported on real Studio  | Detecting the Studio page and route (Stage 1 A to F)                                                         |
| Built, untested on real videos             | Work list, records, screenshot cleaner, page sanitizer, classification adapter (demo data only)              |
| Blocked until evidence                     | Reliable marks of automatic and uploaded tracks; what an Editor's menu offers; whether removed tracks return |
| Blocked until YouTube's written permission | Any program reading or acting in Studio; unattended work                                                     |
| Not possible with this access              | The official API; `CONFIRMED_ASR` or `CONFIRMED_MANUAL` on the real channel as the rules stand               |

## Requirement change, 26 November 2026: remove all caption tracks

The goal is removing every removable caption track, automatic or uploaded, in every language. Telling automatic
from manual is no longer needed, which removes the largest blocker (no documented way to tell them apart).

| Question                                    | Answer from the official pages                                                                                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How does a person remove a track in Studio? | Subtitles, the video, then for the language "in the 'Subtitles' column, select Options ... and then Delete", then "Delete captions"                         |
| Can an Editor do that?                      | Not stated. Editor: "Can edit everything"; "Can't delete channel or published content". The page names deleting subtitles only for the Subtitle Editor role |
| Can it be undone?                           | Not stated. Treat it as permanent                                                                                                                           |
| Do automatic captions come back afterwards? | Not stated (B5)                                                                                                                                             |
| Many videos at once?                        | No bulk caption deletion is described. A program doing it needs YouTube's written permission (B2)                                                           |

What this means:

- **Technically available today:** a person removing tracks one language and one video at a time in Studio, if their
  role allows it. Whether an Editor's role does is B9, checked by looking at the menu without clicking.
- **Permitted for a program:** nothing, without YouTube's written permission.
- **Before removing uploaded tracks:** they are someone's work and cannot be restored from Studio as far as Help
  says. Keep your own copies of the subtitle files you have. Whether Studio offers a download is not stated.

## Policy review and capability records, 27 November 2026

| Question                                  | State         | Finding                                                      |
| ----------------------------------------- | ------------- | ------------------------------------------------------------ |
| Studio shows Delete on an automatic track | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026              |
| Studio shows Delete on an uploaded track  | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026              |
| Removing an automatic track by hand works | USER-REPORTED | One pilot: an automatic bn track, gone after F5, 27 Nov 2026 |
| Removing an uploaded track by hand works  | NOT VERIFIED  | No pilot on an uploaded or created track yet                 |
| A removed track stays gone                | NOT VERIFIED  | Needs the later looks: after a day, a week and a month       |
| A program may remove tracks in Studio     | NOT VERIFIED  | Needs YouTube's prior written permission                     |

Read again today:

| Page                                                                         | What it says                                                                                                                                   |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [Terms of Service](https://www.youtube.com/t/terms) (effective 5 Jan 2022)   | No access "using any automated means (such as robots, botnets or scrapers)" except search engines or "with YouTube's prior written permission" |
| [Edit or remove captions](https://support.google.com/youtube/answer/2734705) | Subtitles, then "select Options and then Delete", then "Click Delete captions". Also: "Click Options and select Download subtitles"            |
| Same page                                                                    | Undoing a deletion: not stated                                                                                                                 |
| [Channel permissions](https://support.google.com/youtube/answer/9481328)     | Subtitle Editor: "Can add, edit, publish and delete subtitles". Editor: "Can edit everything". Nothing on tools or automation                  |
| [Automatic captions](https://support.google.com/youtube/answer/6373554)      | Whether automatic captions return after deletion: not stated                                                                                   |

What follows:

- **By hand:** the user reports that Studio shows Delete enabled to their role for both kinds. Using a control the
  interface offers, one action at a time, is ordinary use. Whether it works and stays done is what the pilot shows.
- **By a program:** still needs YouTube's prior written permission. A button being enabled is not that permission,
  so the extension does not click, type or delete anything in Studio, and the "Remove real subtitles with a program"
  capability stays not built.
- **Backup:** Help documents "Download subtitles" in the Options menu. Before removing an uploaded track, download it.
- **Coming back:** not documented either way. A later look is part of every removal.

## Capability review after the first pilot, 27 November 2026

The user reported the first supervised removal: one automatic Bangla (bn) track, removed in Studio by the user with
an Editor / Editor (Limited) account, absent after reloading, and recorded in the extension as removed and checked.
Official pages read again the same day:

| Page                                                                             | What it says                                                                                                                                                                           |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [captions.delete](https://developers.google.com/youtube/v3/docs/captions/delete) | Needs OAuth with the `youtube.force-ssl` or `youtubepartner` scope; `onBehalfOfContentOwner` is "intended exclusively for YouTube content partners". 50 quota units per call           |
| [captions.list](https://developers.google.com/youtube/v3/docs/captions/list)     | The same scopes, per video                                                                                                                                                             |
| [Channel permissions](https://support.google.com/youtube/answer/9481328)         | Editor: "Can edit everything". Editor (Limited): "Same permissions as Editor", without revenue data. Subtitle Editor: "Can add, edit, publish and delete subtitles on eligible videos" |
| [Add subtitles & captions](https://support.google.com/youtube/answer/2734796)    | Automatic captions "will automatically be published". Nothing on bulk deletion, or on whether removed ones return                                                                      |
| [Terms of Service](https://www.youtube.com/t/terms)                              | No access "using any automated means (such as robots, botnets or scrapers)" except search engines or "with YouTube's prior written permission"                                         |

Four separate things:

|     | What                                                                      | State                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Removing an **automatic** track by hand, in Studio, with this Editor role | User-verified once (USER-REPORTED). Whether it stays gone: NOT VERIFIED                                                                                                                                                     |
| B   | Removing an **uploaded or created** track by hand                         | NOT VERIFIED: no pilot yet. Delete is shown (user-reported)                                                                                                                                                                 |
| C   | Read-only tooling that is permitted                                       | The work list: it reads only the address of the tab in front, plans, and records what the person did. No page is read                                                                                                       |
| D   | Automation that needs more authorization                                  | Any program that clicks, deletes or reads Studio pages: YouTube's prior written permission. The Data API route needs an OAuth grant for the channel; Editor roles do not give API access and owner OAuth is impossible here |

Conclusion: no officially supported bulk mechanism is available to this user. Studio UI permission is not
authorization for unattended automation. The supported route stays removal by hand, one track at a time, with the
extension planning batches and recording the person's checks.

## Route

1. **Work list (built).** The user's own list; they open each page; the extension keeps their place, checks that
   the right video is open, and records what they saw.
2. **Evidence (Stage 2).** What the subtitle menu offers an Editor (B9), and how tracks are listed per video.
3. **Written permission (B2).** Only with it: a reader behind `liveStudioRead`, then anything unattended.
4. **Removal by a person, with tracking (built in 0.10.0).** Pilot first, then batches the user approves. The
   person removes each track in Studio; the extension records their checks.
