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

Never click Publish, Unpublish, Save or Edit in Studio. Click Delete only on the one track you approved in a pilot or session, on that track's own row. Never copy cookies, codes, passwords or
anything from developer tools.

## Stage 0: Before starting (no software)

1. Make sure you are allowed to look at these pages and to keep notes about them. Your Editor role is enough to look.
2. Write down your exact role: Editor or Editor (Limited).

Owner login is not possible and is never part of any stage.

## Stage 1: Page detection

Built in 0.5.0, corrected in 0.5.1, unchanged since. The extension reads the tab's address only. Nothing is
saved from Studio.

**Results.** Two kinds, never mixed:

- **User-reported:** what the user saw in their own Chrome with their own Studio. Nobody else has seen it.
- **Automated:** what tests prove in Chromium, on blank stand-in pages. They never open the real Studio.

| Test | User-reported, real Studio           | Automated, stand-in pages (`tests/e2e/connection.spec.ts`)                          |
| ---- | ------------------------------------ | ----------------------------------------------------------------------------------- |
| A    | **USER-REPORTED PASS**, 25 Nov. 2026 | A tab open before a reload is reported, with what to do                             |
| B    | **USER-REPORTED PASS**, 25 Nov. 2026 | All six browser rows OK, nothing else changes                                       |
| C    | **USER-REPORTED PASS**, 25 Nov. 2026 | The route follows a change of address without a reload                              |
| D    | **USER-REPORTED PASS**, 25 Nov. 2026 | Refresh, another tab in front, no Studio tab                                        |
| E    | **USER-REPORTED PASS**, 25 Nov. 2026 | A stopped background is woken and asked again                                       |
| F    | **USER-REPORTED PASS**, 25 Nov. 2026 | The stand-in page is unchanged. **No test can check the real channel: user's word** |

Project version when reported: 0.6.0. Confirmed by the user: tab detection, host permission, script registration,
script connection, page route, tracking of in-page navigation, tab switching, reconnection, stability, and
looking at a Studio subtitle page by hand.

Not reported, and not assumed: the two route lines, the build, the Chrome version, the exact role, what the
and what the subtitle page showed.

A connection is not permission: nothing here allows reading an account, a page or a subtitle.

**Prepare**

1. Open Studio in one tab and pick one public video. Note its subtitle rows: language, and whether you
   know each is automatic. Looking is enough; change nothing.
2. Open `chrome://extensions`, click the reload icon on the extension's card, and check the version (0.5.1 or newer).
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

## Stage 2: First example, without saving a page

Built in 0.7.0. The user looks at Studio and writes down what they see. The extension does not read Studio, and
no Studio page is saved. Needs:

- [x] Stage 1 A to F reported, with nothing changed on the channel
- [ ] A folder that is not synced (not OneDrive, Google Drive or a backed-up Desktop), for example
      `C:\studio-pilot`
- [ ] One **public** video that you **know** has automatic subtitles only, because nobody ever uploaded any.
      Knowing must not come from what Studio shows: that is the thing being studied

**Look**

1. In Studio choose **Subtitles**, then click that video. Wait for its language rows.
2. Look at each row: language, and every word, badge or icon in it. Open no menu, click no button in a row.
3. Press `Win+Shift+S` and select **only the rows and their column headings**. In the Snipping Tool, save to the
   folder above.

**Record**

4. Open the side panel: **Overview → Open diagnostics → Evidence**.
5. **1. Private words:** your name, your email, the channel name, its handle, the video's title, one per line.
6. **2. Choose what to look at:** `Automatic subtitles only`, `First`. Tick the three statements if they are true.
7. **3. Clean a screenshot:** choose the file. Everything is covered. Drag over only the language name, badge and
   column headings. **Review picture**, look at it at 4×, tick both statements, **Save cleaned picture**.
8. **4. Write down what you saw:** your role, then **Add subtitle row** for each row: language code, what you know
   it is, how you know, and the words beside it exactly as shown. Leave it empty if there are none.
9. **Review record**, read every line, tick both statements, **Save record**.

**Expected**

| Where               | Expected                                           |
| ------------------- | -------------------------------------------------- |
| 5. Collected so far | Automatic subtitles only: 1 of 2, 1 picture        |
| Classified as       | UNKNOWN. A person's account cannot confirm a track |
| Connection tab      | Unchanged: 0 of 7 reviewed, NOT VERIFIED, Off      |
| Studio              | The video's rows are as before                     |

**Clean up:** move both files from Downloads to the folder, delete the original screenshot everywhere, also in
the Snipping Tool and Pictures, and empty the Recycle Bin.

**Check that nothing changed:** before step 1, note the video's rows (language, and the words beside each). After
cleaning up, press F5 on the video's Subtitles page and compare row by row. Any difference: stop and report it.

**Report** in words, without any ID, name or title. **Do not send files yet.**

```
Stage 2 pilot, example 1 (automatic only)
Version and build:
My role:
Language of Studio:
Number of subtitle rows:
Words or badges beside each row, exactly:
How I know the track is automatic:
Picture saved: yes / no          Record saved: yes / no
"Collected so far" showed:
Classified as:
Private words left in picture or record after my check: yes / no
Rows unchanged after F5: yes / no
Anything unclear or unexpected:
```

Item 8, the subtitle menu, is now the most important: it shows whether an Editor is offered removal at all (B9). Open
**Options** on an automatic row and on an uploaded row, only to read the entries: press `Esc` and click none.

Then the same for the other items, in the order the panel lists them, two videos each for the first two.

**What this can and cannot show.** Records and pictures show what a person sees for tracks whose origin is known.
They can show that a marking does **not** work, and which is worth studying. They contain no page structure, so
no reader can be written from them alone.

### Stage 2b: page structure (on hold)

Saving a page with `Ctrl+S` puts a complete, signed-in page on the computer, including codes that keep a person
signed in. The user's rule of 25 November 2026 is never to export complete authenticated HTML, so the first
example does not use it. The sanitizer still exists, folded away under **Page structure (on hold)**. Using it
needs the user's decision after Stage 2.

## Delete is offered to your role (B9)

User-reported on 27 November 2026, from the user's own Editor / Editor (Limited) account:

| Question                                  | State         | Finding                                                      |
| ----------------------------------------- | ------------- | ------------------------------------------------------------ |
| Studio shows Delete on an automatic track | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026              |
| Studio shows Delete on an uploaded track  | USER-REPORTED | Enabled, Editor / Editor (Limited), 27 Nov 2026              |
| Removing an automatic track by hand works | USER-REPORTED | One pilot: an automatic bn track, gone after F5, 27 Nov 2026 |
| Removing an uploaded track by hand works  | NOT VERIFIED  | No pilot on an uploaded or created track yet                 |
| A removed track stays gone                | NOT VERIFIED  | Needs the later looks: after a day, a week and a month       |
| A program may remove tracks in Studio     | NOT VERIFIED  | Needs YouTube's prior written permission                     |

## The first supervised removal: one track (0.10.0)

**Result, user-reported on 27 November 2026:** one automatic Bangla (bn) track, Editor / Editor (Limited), deleted
in Studio by the user, absent after reloading, recorded as removed and checked. Still to do: check the other tracks
and the video's details independently, and make the later looks (a day, a week, a month). An uploaded track has not
been piloted yet.

You remove one track in Studio yourself. The extension records what you checked. It removes nothing, clicks
nothing and reads only the tab's address. Stop at any step if something looks different from what is described.

**Choose**

- A **public** video you know well, with at least two tracks if possible, so you can see that the others stay.
- One **automatic** track is the safest first choice: nobody's work is lost. Choose an uploaded track only after
  downloading it.
- Not a video whose subtitles you or others depend on today.

**1. Prepare** (nothing changes on YouTube)

1. `chrome://extensions`: reload, check **0.10.0**. F5 in Studio.
2. **Overview → Open work list**. Add the video if it is not listed.
3. Open its Subtitles page in Studio. **Use the page in front** if there is no link yet.
4. Choose what you see, then **Add a track** for **every** track: language code, kind, and the name Studio shows if
   two look alike. **Save and next.**
5. Write down every track row yourself, on paper: language and the words beside it.

**2. Back up** (still nothing changes)

6. For an uploaded track: Studio, Options on its row, **Download subtitles** (as Help describes). Keep the file
   in a folder that is not synced and not in this project. In the work list set **Backup** to "Downloaded from
   Studio". For an automatic track, choose "Not needed" or "No copy".

**3. Approve** (still nothing changes)

7. Open any page of your channel in Studio (Dashboard, for example). **Tie the list to the channel in front.**
8. Go back to the video in the work list. Under **Pilot**, tick the one track.
9. Read **What it means**. Tick both statements. Type **1**. **Approve the pilot.**

**4. Remove** (the only step that changes YouTube, and you do it)

10. Open the video's Subtitles page. The panel must say "This video is open in Studio."
11. In Studio, on **that track's row only**, Subtitles column: **Options → Delete → Delete captions**.
12. Press **F5**. Compare with your notes from step 5.
13. In the panel, tick only what is true: the track is gone; every other track is as before; title, thumbnail and
    visibility look as before. **Removed and checked**, or **Not removed**, or **Not sure**.

**5. Later**

14. After at least a day, open the video again: **Still gone** or **It came back**. Do this again after a week.
15. **Save tracks as CSV** and **Save backup**.

**Report**

```
Supervised pilot, one track
Version and build:
My role:
Kind of track: automatic / uploaded        Backup: downloaded / not needed / none
Delete steps matched Help: yes / no        Confirmation dialog appeared: yes / no
After F5: track gone / still there         Other tracks unchanged: yes / no
Title, thumbnail, visibility unchanged: yes / no
Recorded in the panel as:
Later look (date, result):
Anything unexpected:
```

**What happens next**

| Result                                  | Next                                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| Removed and checked, stays gone         | Batches open in the panel. Start small: one video with several tracks, then ten videos    |
| Not removed, refused, or an error shown | Stop. Report the wording. Your role may not be able to remove after all                   |
| Something else changed                  | Stop. Report it before anything else                                                      |
| It came back later                      | Removal works but does not last for automatic tracks; plan repeated looks before going on |

Even when removal by hand works, a program doing it needs YouTube's prior written permission.

## Working through a large list (0.11.0)

The same by-hand removal, organized for 2,000 videos and more. The extension removes nothing, clicks nothing and
reads only the tab's address. Delete only what a session approved, on that track's own row.

**1. Import** (nothing changes on YouTube)

1. `chrome://extensions`: reload, check **0.11.0**. F5 in Studio.
2. **Overview → Open work list → Add videos.** Choose a `.csv` or `.txt` file of your own with video IDs or
   links (watch, youtu.be, Shorts or Studio links), or paste the list. Not every Studio export holds IDs: every
   column is checked and you choose the one that does.
3. Read the preview: videos found, repeated, already on the list, other cells. Broken IDs are listed with their
   row numbers and never added. Fix them in the file and choose it again, or add them later.
4. Tick that you compared one ID with one of your videos, then **Add**. Videos already listed keep their notes.
5. **Save backup** straight away, and after every work session. Keep the files outside this project folder.

**2. Tie the channel**

6. Open your channel's Dashboard in Studio. **Tie the list to the channel in front.**

**3. Note the tracks, video by video**

7. Open the video's Subtitles page in Studio (**Open in Studio**). For every track: **Add a track**, language
   code, kind, and the name Studio shows if two look alike. Set **Backup**; download uploaded tracks first.
   **Save and next** moves on. "How to work through a video" in the panel lists the steps.

**4. Pilot an uploaded track** (recommended before uploaded tracks are batched)

8. The automatic pilot passed, so batches are open. Before removing uploaded tracks in bulk, do one uploaded
   track first as a batch of one video, and report it like the first pilot.

**5. Batches**

9. **Plan a removal session**: kinds, languages, "Only tracks with a backup", and **Videos in this batch, at most**
   (10, 25, 50 or 100; 50 is usual). Read the counts, **Save this scope as CSV**, **Review this scope**.
10. With your channel's page in front: tick both statements, type the number of tracks, **Approve and start**.
11. **Show the next video.** For each approved track: delete it in Studio on its own row, press **F5**, tick the
    three checks that are true, then **Removed and checked**, **Not removed** or **Not sure**.
12. A track you cannot identify for certain: **Set aside for review**. It leaves every plan until you put it back.
13. Pause any time. The session also pauses by itself when another channel's page is in front, when the
    emergency stop is pressed, and after Chrome restarts or the extension is reloaded. **Resume** yourself.

**6. Later looks and review**

14. The dashboard counts **Later looks due**. **Show → Later look due** lists the videos. Open each, press F5,
    and record **Still gone**, **It came back**, **Not sure** or **Needs review**.
15. **Show → Needs a look**: settle "not sure" records by looking again. A track that came back is open again
    and goes into the next batch.

**7. Reports**

16. **Save report as JSON** (summary, sessions, every track with its history) and **Save tracks as CSV**. They name
    your videos: keep them on this computer.

**Stop** if Studio shows anything other than the documented menu, if any other track or the video changes, or if
the data check on the dashboard reports a problem. Report what you saw, without IDs or titles.

## Stage 3: Full captures

Needs the decision on page structure (Stage 2b).

1. Collect the ten captures in the checklist, in order, including two automatic-only and two manual-only
   videos and a second Studio language.
2. Note the role used. If an Editor and an Editor (Limited) both exist already, each can do captures 8 and
   9 so they can be compared. Do not change anyone's role for this.
3. Do the final check in the checklist and put the files in `evidence-inbox/`.
4. Say when they are ready. Asking Claude to review them sends their content to Anthropic, so leave out
   anything you are not allowed to share.

**Continue when** every file passes the final check.

## Stage 4: Review (offline)

1. The files are inspected for differences between automatic and manual tracks. One difference seen once
   is not enough: it must hold for both videos of each kind and in both languages.
2. You confirm each finding against what you know about those videos.
3. Outcome: indicators found, not enough evidence, or no reliable indicator. The last two end here, and
   every Studio-only track stays unknown and protected.

Reviewing evidence does not switch anything on.

## Stage 5: Permission

Reading Studio with a program, or acting in it unattended, needs YouTube's prior written permission (B2, B7). An
Editor role does not give it. There is no other route to unattended work.

**Without it,** work goes on in the work list, by hand.

## Stage 6: Read-only pilot (not built)

Only after stages 4 and 5. Proposed limits, each needing your approval first:

1. Build the reader, with every rule citing a reviewed file, and test it on those files only.
2. One public video, started by you; compare with your own notes.
3. Then 10 videos of mixed kinds. Any automatic result you know is wrong switches it off again.
4. Then larger batches, at a pace the permission allows.

## Work list: by hand, in parallel (built in 0.8.0)

Needs no permission from YouTube beyond your access: you open each page, and the extension reads its address only.

**Get a list**

1. For the pilot, 10 videos: copy the addresses of 10 public videos you know well, one per line, into a text file in
   a folder that is not synced. Include some automatic only, some uploaded, one with both and one with none.
2. For the whole channel, check first what an export holds. In Studio: Analytics, Advanced mode, **Export current
   view**. At most 500 rows each. **Help does not say which columns there are, or that video IDs are among them.**
   Open the file and look. If the extension says no column holds video IDs, the export cannot be used.
3. Never use a file that came from anywhere but your own Studio or your own notes.

**Add it**

4. **Overview → Open work list → Add videos.** Choose the file, or paste.
5. Compare the number of rows and columns with the file. Choose the column with the videos: nothing is chosen for
   you if there is more than one column. Check the repeated, already listed and left out counts.
6. Compare the ID shown with the address of one of your videos. Tick, then **Add**.

**The first 10 videos**

7. Before starting, write down the subtitle rows of two of them: language, and the words beside each.
8. Open the Subtitles page of one listed video by hand, then **Use the page in front**. Links then appear.
9. **Open in Studio**. Wait for "This video is open in Studio." Look, choose what you see and how you know, **Save
   and next**. Close the tab. Choose "I cannot tell" whenever you are not certain.
10. Never click Edit, Delete, Publish, Unpublish or Save in Studio. Open no menu in this pilot.
11. After five, close Chrome and open it again: the count must still be 5.
12. **Save backup**, then **Save numbers only** and read it.
13. Press F5 on the two videos of step 7: every row must be as written down.

Expected: a note is accepted only while that video is in front; nothing on the page changes; the Connection tab still
says NOT VERIFIED and Off.

```
Work list pilot
Version and build:
My role:
Numbers file (paste it, it names no video):
Export tried: yes / no     Did it hold video IDs: yes / no     Number of columns:
Count after restarting Chrome:
Backup saved: yes / no
Rows of the two videos unchanged after F5: yes / no
How often I could not tell:
Anything wrong, unclear or slow:
```

## Not part of this plan

Removing anything. By a program, it needs YouTube's written permission, reviewed evidence, one supervised trial and
your explicit approval. By a person, it needs B9 and your explicit approval.
