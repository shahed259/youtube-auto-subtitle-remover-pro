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

Built in 0.5.0, corrected in 0.5.1. **Not passed until real results from your Chrome are reported.** The
extension reads the tab's address only. Nothing is saved from Studio.

**Prepare**

1. Open Studio in one tab and pick one public video. Note its subtitle rows: language, and whether you
   know each is automatic. Looking is enough; change nothing.
2. Open `chrome://extensions`, click the reload icon on the extension's card, and check that it says 0.5.1.
   Leave the Studio tab open and do not reload it yet.

**Test A, before reloading the Studio tab**

3. Click the Studio tab, open the side panel, then **Overview → Open diagnostics → Check again**. Expected:
   `Content script connected` is Unavailable and asks you to reload the tab; the other five rows under
   **Browser connection** are OK.

**Test B, channel page**

4. Reload the Studio tab (F5). Choose **Subtitles** in the left menu and wait until it has loaded.
5. Click **Check again** and compare:

| Section                   | Rows                                                                                                                                           | Expected     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Top                       | Reading a real channel                                                                                                                         | NOT VERIFIED |
| Browser connection        | Studio tab detected, Host permission granted, Content script registered, Content script connected, Page address available, Page route detected | OK           |
| Page evidence             | Page type verified, Studio page evidence, Automatic-caption indicator                                                                          | NOT VERIFIED |
| Account and authorization | Channel identity verified, Caption actions you have, Automation authorization verified                                                         | NOT VERIFIED |
| Account and authorization | Caption inspection available                                                                                                                   | Off          |

6. Write down the **Page route detected** line. It is expected to look like `/channel/…/` and a word. That
   word is not known in advance. The ID is left out.
7. Click **Save diagnostics** and read the file.

**Test C, video page**

8. Click the public video in the list, without reloading. The route is expected to change by itself to
   `/video/…/` and a word. Write it down.

**Test D, refresh and leaving**

9. Press F5. After it loads, all six browser rows should be OK again.
10. Click a tab that is not Studio: `Studio tab detected` should be Unavailable, "open, but not in front".
11. Close every Studio tab: it should say "is not open".

**Test E, after a pause**

12. Open Studio again, leave everything alone for two minutes, then click **Check again**. All six rows OK.

**Test F, nothing changed**

13. Open the video again. Its subtitle rows must match your note from step 1.

**Report**: A to F, both route lines, the version and build at the top of Diagnostics, any row that differed
with the text under it, the Chrome version, and your role. Leave out any ID or name, and say so.

If it says **No check could be made**, reload the extension, then the Studio tab, and open the panel again.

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
