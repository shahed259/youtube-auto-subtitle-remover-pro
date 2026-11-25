# Studio test plan

How to test against your real YouTube Studio with Editor or Editor (Limited) access. You operate Studio
by hand. The extension reads only the tab's address, and nothing in it can change YouTube. How to make
each capture is in [STUDIO_EVIDENCE.md](STUDIO_EVIDENCE.md).

Do one stage at a time. Each ends at a stop point.

## Stop rules, for every stage

Stop, close Studio and report what happened if:

- any subtitle, video or setting looks different from before
- the extension shows a real video, title or subtitle, or the "Reading a real channel" badge says Ready
- Studio shows a warning, CAPTCHA, sign-in prompt or access error you did not expect
- a sanitized file contains anything private

Never click Delete, Publish, Unpublish, Save or Edit in Studio. Never copy cookies, codes, passwords or
anything from developer tools.

## Stage 0: Agreement (no software)

1. Ask the channel owner to agree to the test and to sharing cleaned captures.
2. Write down your exact role: Editor or Editor (Limited).
3. Start the permission request (stage 5) now. It is likely to take longest, and is not a coding task.

**Continue when** the owner has agreed.

## Stage 1: Page detection

Nothing is saved from Studio in this stage.

1. Reload the extension at `chrome://extensions` and check that it shows 0.4.0.
2. Pick one public video. Write down its subtitle rows: language, and whether you know each is automatic.
3. Open Studio, go to **Subtitles**, and reload the tab. Open the side panel, then
   **Overview → Open diagnostics**.
4. Compare:

| Check                                                                                                                               | Expected     |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Reading a real channel                                                                                                              | NOT VERIFIED |
| Studio tab, Page address                                                                                                            | OK           |
| Page type, Studio page evidence, Automatic-caption indicator, Signed-in channel, Caption actions you have, Permission to read pages | NOT VERIFIED |
| Studio reading                                                                                                                      | Off          |

5. Repeat on that video's subtitles page, and on a tab that is not Studio, where Studio tab and Page
   address should say Unavailable.
6. Click **Save diagnostics** on the Subtitles page. The file holds states only; read it before sharing.
7. Look at the video again. Its subtitle rows must match your note from step 2.

If **Page address** is not OK, reload the tab once and try again, then report it.

**Continue when** every result matches and nothing changed.

## Stage 2: Pilot, one capture

The sanitizer has only been tried on invented pages, so it is tested on one real page first.

1. Make a sanitized file of one public, automatic-only video. Keep **no wording**.
2. Read the whole file in Notepad. Search it for the channel name, your name, your email, the video
   title, and the video and channel IDs.
3. Delete the saved page and its folder, and empty the Recycle Bin.
4. Report only yes or no: was anything private left, did the file look nearly empty, was there an error?

Do not share the file yet. If anything private is left, delete it and say what **kind** of thing it was.

**Continue when** the file is clean and not empty.

## Stage 3: Full captures

1. Collect the ten captures in the checklist, in order, including two automatic-only and two manual-only
   videos and a second Studio language.
2. Note the role used. If an Editor and an Editor (Limited) both exist already, each can do captures 8 and
   9 so they can be compared. Do not change anyone's role for this.
3. Do the final check in the checklist and put the files in `evidence-inbox/`.
4. Say when they are ready. Asking Claude to review them sends their content to Anthropic, so leave out
   anything the owner has not agreed to share.

**Continue when** every file passes the final check.

## Stage 4: Review (offline)

1. The files are inspected for differences between automatic and manual tracks. One difference seen once
   is not enough: it must hold for both videos of each kind and in both languages.
2. You confirm each finding against what you know about those videos.
3. Outcome: indicators found, not enough evidence, or no reliable indicator. The last two end here, and
   every Studio-only track stays unknown and protected.

Reviewing evidence does not switch anything on.

## Stage 5: Permission

One of these, in writing:

| Route                                           | Who decides   | Notes                                       |
| ----------------------------------------------- | ------------- | ------------------------------------------- |
| Owner signs in to the official API as channel   | Channel owner | Preferred. Reports automatic tracks plainly |
| Written permission for a program to read Studio | YouTube       | Needed for any reading of Studio pages      |

Neither Editor role gives either of these. If the owner chooses the API, stages 2 to 4 are not needed for
finding automatic tracks.

**Continue when** the permission exists and you have decided to use it.

## Stage 6: Read-only pilot (not built)

Only after stages 4 and 5, or the API route alone. Proposed limits, each needing your approval first:

1. Build the reader, with every rule citing a reviewed file, and test it on those files only.
2. One public video, started by you; compare with your own notes.
3. Then 10 videos of mixed kinds. Any automatic result you know is wrong switches it off again.
4. Then larger batches, at a pace the permission allows.

## Not part of this plan

Removing anything. That needs, separately: owner API consent or YouTube's written permission for that
action, one owner-approved trial, and your explicit approval.
