# Phase 0: Research and feasibility

Researched 24 November 2026 against the live pages. "Verbatim" means the quote was read in the
downloaded page.

## Verdict

| Capability                                  | Verdict                                                   |
| ------------------------------------------- | --------------------------------------------------------- |
| Official API with Editor / Editor (Limited) | **Not supported**                                         |
| Official API with channel-owner consent     | Documented; deletion of ASR tracks **unproven**           |
| Automated bulk clicking in Studio           | **Prohibited** without YouTube's prior written permission |
| A person deleting captions in Studio        | Documented and supported                                  |
| Private Studio endpoints                    | **Prohibited**                                            |
| Offline audit tool, queue, reports          | Feasible                                                  |

With the access described (Editor or Editor (Limited)), **no compliant route to automated bulk
removal exists today.** The unblocking step is B1 or B2 below, and neither is a coding task.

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

| ID  | Blocker                                               | Who can clear it | Evidence that clears it                                       |
| --- | ----------------------------------------------------- | ---------------- | ------------------------------------------------------------- |
| B1  | Editor roles cannot use YouTube APIs                  | Channel owner    | Owner signs in with OAuth as the channel and grants the scope |
| B2  | Studio automation needs written permission            | YouTube          | The written permission                                        |
| B3  | `captions.delete` on ASR tracks is unproven           | Channel owner    | One owner-approved trial on a disposable video, then verified |
| B4  | Default quota means roughly 40 days                   | Google           | Approved quota extension (or accept the duration)             |
| B5  | Regeneration and recovery behaviour unknown           | Owner, via B3    | Re-check the trial video after several days                   |
| B6  | No real Studio DOM evidence                           | User             | Captured page structure (see Phase 2 entry criteria)          |
| B7  | Reading the Studio DOM may count as "automated means" | User / YouTube   | User's decision, or B2. Until then: address bar only          |
| B8  | Name uses "YouTube"; branding rules not yet reviewed  | User             | Review before any Chrome Web Store submission                 |

B1 or B2 **and** B3 are required before live removal work starts.

## Permission review, 25 November 2026

Read again for Stage 2, on the pages linked above. Nothing has changed, and no permission is recorded.

| Question                                             | What the official page says                                           | Consequence                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| Can Editor or Editor (Limited) use the API?          | Invited users can't access "YouTube APIs"                             | Owner consent (B1) is the only API route              |
| May a program read Studio?                           | Automated means need "YouTube's prior written permission"             | Stays off (B7)                                        |
| May pages be scraped or undocumented APIs used?      | Developer Policies III.E.6 and III.D.7: no                            | Never built                                           |
| What documents an automatic track?                   | `trackKind` `ASR`: "generated using automatic speech recognition"     | The only confirming evidence in the classifier        |
| How does Studio mark an automatic or processing one? | Not stated in either Help page                                        | No wording is assumed                                 |
| Is the list from `captions.list` complete?           | The documented response has `kind`, `etag` and `items`, and no paging | Basis for `NO_CAPTIONS`; confirm on the first API run |
| Can the API delete an automatic track?               | Not stated                                                            | B3 stands                                             |

A person looking at a page they may open, and writing down what they see, is not automated access. This is an
engineering reading, not legal advice. Screenshots and records of the channel still need the owner's agreement.

Help says that for automatic captions one selects "Duplicate and edit". That describes an action and is not a
documented marking, so it is not evidence of a track's kind.

## User decisions, 24 November 2026

- **B1:** owner authorization must not be assumed. The API adapter stays optional, unbuilt and off.
- **B7:** real Studio reading is wanted eventually, using only authorized, policy-compliant,
  read-only methods. Until evidence (B6) and authorization exist it stays off; the extension reads
  the address bar only.

## User decision, 25 November 2026

- **B1:** channel-owner authorization for the official API has not been confirmed. The API stays unbuilt and
  off until it is. Real deletion stays off.

## Recommended route

1. **Owner-authorized official API (preferred).** The owner signs in. `trackKind === 'ASR'` gives
   strong classification evidence and no DOM is involved.
2. **Written permission for Studio automation.** Only if YouTube grants it.
3. **Human-performed removal with audit support.** The extension tracks which videos remain and a
   person deletes in Studio. Slow, but works with Editor access, subject to B7 for anything the
   extension reads from Studio pages.

Alternative worth asking the owner about: whether the goal could be met another way, for example by
uploading corrected manual captions.
