import type { FeatureFlags } from '@/core/flags';
import type { StudioConnection } from './connection';

export interface Capability {
  label: string;
  status: 'Available' | 'Off' | 'Not built';
  why: string;
}

/** What this build can and cannot do with a real channel, and what would have to change. */
export function capabilities(flags: FeatureFlags): readonly Capability[] {
  return [
    {
      label: 'Detect a Studio page',
      status: 'Available',
      why: 'From the address of the tab in front. The page itself is not read.',
    },
    {
      label: 'Confirm the signed-in channel',
      status: 'Not built',
      why: 'Needs reviewed page evidence and two independent signs. An address is not proof.',
    },
    {
      label: 'Read subtitles in Studio',
      status: flags.liveStudioRead ? 'Available' : 'Off',
      why: 'Needs reviewed page evidence and permission to read Studio with a program. An Editor role gives neither.',
    },
    {
      label: 'Use the official YouTube API',
      status: flags.youtubeApi ? 'Available' : 'Off',
      why: 'Optional and inactive. Editor and Editor (Limited) cannot use it, and nothing here depends on it.',
    },
    {
      label: 'Work list for real videos',
      status: 'Available',
      why: 'You open each video and write down what you see. Only the address is read.',
    },
    {
      label: 'Go through many videos by itself',
      status: 'Not built',
      why: 'YouTube’s terms bar automated access without its written permission. The work list is the alternative.',
    },
    {
      label: 'Remove real subtitles',
      status: 'Not built',
      why: 'Needs proof that your access can do it, YouTube’s written permission for a program, and your explicit approval.',
    },
  ];
}

export interface ChromePermission {
  label: string;
  status: 'Granted' | 'Blocked' | 'Not checked' | 'Not requested';
  why: string;
}

/** Chrome’s permissions for this extension. They say nothing about a role on a channel. */
export function chromePermissions(
  connection: StudioConnection | null,
): readonly ChromePermission[] {
  return [
    { label: 'Side panel', status: 'Granted', why: 'Shows this panel.' },
    {
      label: 'studio.youtube.com',
      status: !connection ? 'Not checked' : connection.siteAccess ? 'Granted' : 'Blocked',
      why: 'Chrome describes this as reading and changing the site. This build only reads the tab’s address.',
    },
    {
      label: 'Cookies, scripting, all tabs, other sites',
      status: 'Not requested',
      why: 'Not needed, so never asked for.',
    },
  ];
}
