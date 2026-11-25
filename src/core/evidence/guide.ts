import { z } from '@/core/zod';

/** What has to be identified, in the order it is best collected. */
export const CollectItemSchema = z.enum([
  'automatic-only',
  'manual-only',
  'several-languages',
  'both-same-language',
  'no-subtitles',
  'processing',
  'channel-identity',
  'caption-actions',
]);
export type CollectItem = z.infer<typeof CollectItemSchema>;

export interface GuideEntry {
  label: string;
  /** Different videos needed, so that a chance difference can be told apart. */
  needed: number;
  /** How to find a suitable example without guessing. */
  choose: string;
  open: string;
  look: readonly string[];
}

const VIDEO_PAGE = 'In Studio, choose Subtitles in the left menu, then click the video.';

/** Steps follow YouTube Help. What the page shows is for the user to report, so none is described. */
export const GUIDE: Record<CollectItem, GuideEntry> = {
  'automatic-only': {
    label: 'Automatic subtitles only',
    needed: 2,
    choose:
      'A public video for which you know that nobody ever uploaded or typed subtitles. Not one that only looks automatic.',
    open: VIDEO_PAGE,
    look: [
      'Each language row, and every word or badge beside it',
      'Whether the row says anything about who made the track',
    ],
  },
  'manual-only': {
    label: 'Manually uploaded subtitles only',
    needed: 2,
    choose: 'A public video whose subtitle file you or a colleague uploaded.',
    open: VIDEO_PAGE,
    look: [
      'Each language row, and every word or badge beside it',
      'What is missing here that an automatic example had',
    ],
  },
  'several-languages': {
    label: 'Several languages',
    needed: 1,
    choose: 'A public video with subtitles in two or more languages.',
    open: VIDEO_PAGE,
    look: ['One entry per row, with its language', 'How you know what each one is'],
  },
  'both-same-language': {
    label: 'Automatic and manual together',
    needed: 1,
    choose: 'A public video with an automatic and an uploaded track in the same language.',
    open: VIDEO_PAGE,
    look: ['Whether the two are separate rows', 'Which wording belongs to which'],
  },
  'no-subtitles': {
    label: 'No captions',
    needed: 1,
    choose: 'A public video that you know has no subtitles at all.',
    open: VIDEO_PAGE,
    look: ['What is shown in place of subtitle rows', 'Any wording that says there are none'],
  },
  processing: {
    label: 'Captions still processing',
    needed: 1,
    choose:
      'A recently published public video. Do not upload one for this. If you never see it, skip it.',
    open: VIDEO_PAGE,
    look: ['Wording that says it is not ready', 'Whether it already names a language'],
  },
  'channel-identity': {
    label: 'Signed-in channel',
    needed: 1,
    choose: 'The channel you work on. Answer yes or no only; never write the ID or name.',
    open: 'In Studio, look at the address bar, then click the picture at the top right. Press Esc after.',
    look: [
      'Whether the address contains an ID starting with UC',
      'Whether the page or menu shows that same ID, or the channel name',
    ],
  },
  'caption-actions': {
    label: 'Entries of the subtitle menu',
    needed: 1,
    choose:
      'An automatic track on a public video. Add an uploaded track as a second row if you can.',
    open: 'On the row, in the Subtitles column, open Options. Read the entries, press Esc, click none.',
    look: [
      'Every entry, and which are greyed out or missing',
      'Whether an automatic and an uploaded track offer the same entries',
    ],
  },
};

export const NEVER_CLICK =
  'Only look. Never click Delete, Edit, Publish, Unpublish or Save. Never open developer tools.';
