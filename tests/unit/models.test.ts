import { describe, expect, it } from 'vitest';
import { LIVE_CHANNEL_ID, LIVE_VIDEO_ID } from '@/core/domain/ids';
import {
  ChannelSchema,
  SettingsPatchSchema,
  SettingsSchema,
  VideoSchema,
} from '@/core/domain/models';

const at = '2026-01-01T00:00:00.000Z';
const video = {
  videoId: 'mock:video-000001',
  channelId: 'mock:channel-0001',
  title: 'A',
  visibility: 'public',
  publishedAt: at,
  durationSeconds: 1,
  source: 'mock',
  captionAudit: 'not-inspected',
  trackCounts: { asr: 0, manual: 0, unknown: 0 },
  auditedAt: null,
  auditError: null,
  discoveredAt: at,
};

describe('mock and live data separation', () => {
  it('accepts consistent mock and live videos', () => {
    expect(VideoSchema.safeParse(video).success).toBe(true);
    const live = { videoId: 'abcdefghi_-', channelId: `UC${'x'.repeat(22)}`, source: 'live' };
    expect(VideoSchema.safeParse({ ...video, ...live }).success).toBe(true);
  });

  it.each([
    ['mock ids labelled live', { source: 'live' }],
    ['live video in a mock channel', { videoId: 'abcdefghi_-' }],
    ['live channel on a mock video', { channelId: `UC${'x'.repeat(22)}` }],
    ['unknown extra fields', { deleted: true }],
  ])('rejects %s', (_name, patch) => {
    expect(VideoSchema.safeParse({ ...video, ...patch }).success).toBe(false);
  });

  it('mock identifiers can never match live patterns', () => {
    expect(LIVE_VIDEO_ID.test(video.videoId)).toBe(false);
    expect(LIVE_CHANNEL_ID.test(video.channelId)).toBe(false);
  });

  it('rejects a mock channel labelled live', () => {
    const channel = { title: 'T', verification: 'unverified', updatedAt: at };
    const parse = (extra: object) => ChannelSchema.safeParse({ ...channel, ...extra }).success;
    expect(parse({ channelId: 'mock:channel-0001', source: 'mock' })).toBe(true);
    expect(parse({ channelId: 'mock:channel-0001', source: 'live' })).toBe(false);
  });
});

describe('settings', () => {
  it('defaults to audit mode', () => {
    expect(SettingsSchema.parse({})).toEqual({
      mode: 'audit',
      videoSection: null,
      worklistChannel: null,
      emergencyStop: false,
      logLevel: 'info',
    });
  });

  it('cannot represent any other mode', () => {
    expect(SettingsSchema.safeParse({ mode: 'live' }).success).toBe(false);
  });

  it.each([{ emergencyStop: false }, { mode: 'audit' }])('patch cannot carry %o', (patch) => {
    expect(SettingsPatchSchema.safeParse({ logLevel: 'info', ...patch }).success).toBe(false);
  });
});
