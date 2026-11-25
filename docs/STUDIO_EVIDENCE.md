# Studio evidence checklist

What to collect from your own YouTube Studio account before any real integration can be written. Until
then every Studio check in the extension shows **NOT VERIFIED**.

**Start with a written record and a cleaned screenshot** ([STUDIO_TEST_PLAN.md](STUDIO_TEST_PLAN.md), Stage 2). They
need no saved page. "Sanitized file" below means page structure, which is **on hold** until you and the owner
decide on it.

Collecting this does not change your channel. You only look, take screenshots and save pages by hand.

## Before you start

- [ ] Get the channel owner's agreement to share these captures.
- [ ] Use a computer, in Chrome, at 100% zoom.
- [ ] Pick videos that are already **public** and not sensitive. Never use a private or unlisted one.
- [ ] Work in a folder that is not synced (not OneDrive, Google Drive or Desktop backup).
- [ ] Open menus only to photograph them, then press `Esc`. **Never click Delete, Publish or Save.**

## What to collect

| #   | Capture                                    | Form                        |
| --- | ------------------------------------------ | --------------------------- |
| 1   | Subtitles list                             | Screenshot + sanitized file |
| 2   | A video with automatic subtitles only      | Screenshot + sanitized file |
| 3   | A video with manual subtitles only         | Screenshot + sanitized file |
| 4   | Automatic and manual, same language        | Screenshot + sanitized file |
| 5   | A video with several languages             | Screenshot + sanitized file |
| 6   | A video with no subtitles                  | Screenshot + sanitized file |
| 7   | A video whose subtitles are processing     | Screenshot + sanitized file |
| 8   | Signed-in channel                          | Screenshot                  |
| 9   | Subtitle options menu                      | Screenshot                  |
| 10  | Captures 1 to 3 in another Studio language | Screenshot + sanitized file |

Items 2 and 3 need **two different videos each**, so that chance differences can be told apart. If you
never see item 7, say so; it can come later. If you cannot open a page, that is useful evidence too: say
what you saw instead.

### 1. Subtitles list

1. Sign in to [studio.youtube.com](https://studio.youtube.com) and choose **Subtitles** in the left menu.
2. Wait until the list has loaded, then take a screenshot.

### 2 to 7. One video's subtitles

1. In the Subtitles list, click a video.
2. Make sure every language row is visible, with its **Subtitles** column. Take a screenshot.
3. Note how you know the track is automatic or manual. Example: "I never uploaded any file for this
   video." **What you know matters more than what the page says.**

YouTube's Help pages do not state how Studio marks automatic subtitles, so nobody should assume it.

### 8. Signed-in channel

1. In Studio, click the profile picture at the top right and take a screenshot of the menu that opens.
2. Cover the name, handle, email and picture. Leave the **layout and labels** visible.
3. Write down, separately and privately: does the address bar show a channel ID starting with `UC`, and
   does anything else on the page show the same ID? Answer yes or no. Do not send the ID.

YouTube Help says the channel ID in account settings is shown to the primary owner only, so as an Editor
you may not find it. That is worth reporting.

### 9. Subtitle options menu

1. On an automatic track, hover over the **Subtitles** column and open **Options** (or **More**).
2. Take a screenshot of the open menu, then press `Esc`.
3. Do the same on a manual track.
4. Write down which entries are missing or greyed out, and your exact role (Editor or Editor (Limited)).

### 10. Another language

In Studio, change the display language (profile picture, then **Language**), repeat captures 1 to 3, and
change it back. This shows which parts do not depend on English wording.

## How to make a sanitized file (on hold)

A saved Studio page contains far more than you can see, **including codes that keep you signed in**.

> Never share the saved page itself. Share only the file the extension makes from it.

1. On the page, press `Ctrl+S` (`Cmd+S` on a Mac) and choose **Webpage, Complete**. "HTML only" does not
   contain the list you see.
2. Open the extension, then **Overview → Open diagnostics → Evidence → Page structure (on hold)**.
3. Type your private words, one per line: names, email, channel name, handle, video title. Then choose the
   saved `.html` file. Both stay on your device and are not stored. Private words and IDs **left** must be 0,
   or no file can be made.
4. Under **Wording to keep**, tick only labels made by YouTube, such as a status or a column heading.
   Never tick titles, names or anything you wrote. If unsure, leave it out.
5. Choose what the page shows, the Studio language (`en` for English, `bn` for Bangla) and the date.
6. Click **Review file**, read every word listed, tick both statements, then **Save sanitized file**.
7. Open the saved `.json` file in Notepad and read it. If you see anything private, delete it and tell
   me what got through.
8. **Delete the saved page** and the folder of the same name next to it, then empty the Recycle Bin.

The tool removes scripts, links, images, IDs, settings and all wording you did not tick. IDs named anywhere
in the page and your private words are removed exactly. Other IDs are recognised by shape, which can miss
about 15 in 10,000, and a short phrase you did not list is not known to be private. That is why wording is
off by default and you read the file yourself. Parts of a page that Chrome
does not include when saving will be missing; the screenshots cover those.

## How to clean a screenshot

Use **3. Clean a screenshot** in the Evidence tab. It works the safe way round: everything is covered until you
uncover it, the covered parts are never copied, and file details are not carried over. By hand, if you must:

1. **Crop first.** Leave out the address bar, bookmarks, other tabs, notifications and the taskbar.
2. **Cover, do not blur.** Draw a solid filled box in Paint. Blur, pixelation and highlighter can be undone.
3. Cover: names, handles, emails, profile pictures, channel and video IDs, video titles and thumbnails,
   subscriber or revenue numbers, comments, and other people's names.
4. Keep: column headings, language names, badges, status words, icons and menu entries.
5. Save as a **new PNG**, close it, and open it again to check that the boxes are part of the picture.
6. Name it by number only, such as `02-automatic-a-en.png`.

## Final check before sharing

- [ ] No saved `.html` page, and no folder of page files, is included.
- [ ] No email, name, handle, picture, ID, title or link is visible in any file.
- [ ] No password, cookie, code, token or developer-tools output is included. I will never ask for these.
- [ ] Each file is named with its capture number.
- [ ] Your notes say, for each video, how you know what kind of track it has.

Put the files in `evidence-inbox/` inside this project. Git ignores that folder, so nothing in it can be
committed by accident.

## Permission, which evidence cannot replace

| Need                                                       | Who can give it |
| ---------------------------------------------------------- | --------------- |
| Permission to read Studio pages with a program (B7)        | YouTube         |
| or: consent to use the official API as the channel (B1)    | Channel owner   |
| Proof that an automatic track can be removed that way (B3) | Channel owner   |

An Editor role is neither: it gives no API access and does not permit automated use of Studio. See
[FEASIBILITY.md](FEASIBILITY.md).

## What happens next

1. I review each file and look for differences between automatic and manual captures.
2. You confirm the findings. Reviewed files are recorded in `src/core/studio/registry.ts` by their digest.
3. Only then can a reader be written, and every rule in it must cite one of those files. A test refuses
   any rule that does not.
4. It stays switched off until permission is recorded and you approve switching it on.
5. Removing anything is a separate decision, with its own conditions and your explicit approval.

Navigation steps were checked against YouTube Help
([captions](https://support.google.com/youtube/answer/2734705),
[automatic captions](https://support.google.com/youtube/answer/6373554),
[channel ID](https://support.google.com/youtube/answer/3250431)) on 25 November 2026. The profile and
language menus are not described there, so those steps may need adjusting to what you see.
