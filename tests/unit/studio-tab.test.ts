import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readStudioConnection, readStudioContext } from '@/background/studio-tab';
import { connectionState, StudioConnectionSchema } from '@/core/studio/connection';
import { createManifest } from '@/manifest/manifest';

const query = vi.fn();
const sendMessage = vi.fn();
const contains = vi.fn();
const getManifest = vi.fn();

const VIDEO = 'https://studio.youtube.com/video/abcdefghijk/edit';
const OTHER_VIDEO = 'https://studio.youtube.com/video/zzzzzzzzzzz/edit';
const address = (videoId: string | null = 'abcdefghijk', section: string | null = 'edit') => ({
  evidence: 'url',
  channelId: null,
  videoId,
  section,
});
const answer = (context: unknown = address(), more: object = {}) => ({
  protocol: 2,
  build: 'testbuild',
  context,
  ...more,
});
const tab = (url: string, more: object = {}) => ({ id: 1, url, status: 'complete', ...more });
const ABSENT = new Error('Could not establish connection. Receiving end does not exist.');

/** The tab in front, reading by reading (the last one repeats), and Studio tabs anywhere. */
function browser(front: unknown[], anywhere: unknown[] = []) {
  const readings = [...front];
  query.mockImplementation((filter: { url?: string }) => {
    if (filter.url !== undefined) return Promise.resolve(anywhere);
    const now = readings.length > 1 ? readings.shift() : readings[0];
    return Promise.resolve(now === undefined ? [] : [now]);
  });
}

/** Runs the check with every wait skipped. */
async function check() {
  const pending = readStudioConnection();
  await vi.runAllTimersAsync();
  const connection = await pending;
  expect(StudioConnectionSchema.parse(connection)).toEqual(connection);
  return connection;
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const mock of [query, sendMessage, contains, getManifest]) mock.mockReset();
  contains.mockResolvedValue(true);
  getManifest.mockReturnValue(createManifest('1.0.0'));
  // Only what may be used exists, so calling anything else fails the test.
  vi.stubGlobal('chrome', {
    tabs: { query, sendMessage },
    permissions: { contains },
    runtime: { getManifest },
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('finding a Studio tab', () => {
  it.each([
    [[]],
    [[{ id: 1 }]],
    [[tab('https://www.youtube.com/')]],
    [[tab('http://studio.youtube.com/')]],
    [[tab('https://studio.youtube.com.evil.example/')]],
    [[{ url: VIDEO }]],
  ])('sends nothing to a tab that is not Studio: %j', async (front) => {
    browser(front);
    expect(await check()).toMatchObject({ tab: 'none', address: null, script: 'not-checked' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('tells a Studio tab behind another from none, without contacting it', async () => {
    browser([tab('https://www.youtube.com/')], [tab(VIDEO, { id: 2 })]);
    expect(await check()).toMatchObject({ tab: 'in-background', address: null });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('says when Chrome withholds site access, and looks no further', async () => {
    contains.mockResolvedValue(false);
    browser([{ id: 1, status: 'complete' }]);
    expect(await check()).toMatchObject({ siteAccess: false, tab: 'not-checked', address: null });
    expect(contains).toHaveBeenCalledWith({ origins: ['https://studio.youtube.com/*'] });
    expect(query).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('reports registration from the manifest Chrome loaded', async () => {
    browser([]);
    expect((await check()).registered).toBe(true);
    for (const scripts of [undefined, [], [{ matches: ['https://example.com/*'], js: ['a.js'] }]]) {
      getManifest.mockReturnValue({ ...createManifest('1.0.0'), content_scripts: scripts });
      const connection = await check();
      expect(connection.registered).toBe(false);
      expect(connectionState(connection)).toBe('not-registered');
    }
  });
});

describe('the page address', () => {
  it('is available from Chrome even when the content script is not', async () => {
    browser([tab(VIDEO)]);
    for (const failure of [ABSENT, new Error('The message port closed.')]) {
      sendMessage.mockRejectedValue(failure);
      const connection = await check();
      expect(connection).toMatchObject({ tab: 'in-front', address: address() });
      expect(connectionState(connection)).not.toBe('connected');
    }
  });

  it('is never given without a permitted Studio address', async () => {
    browser([tab('https://studio.youtube.com/')]);
    sendMessage.mockResolvedValue(answer(address(null, null)));
    expect(await check()).toMatchObject({ address: address(null, null), script: 'connected' });
  });
});

describe('verifying the content script', () => {
  it('connects when this build answers with the address Chrome reports', async () => {
    browser([tab(VIDEO)]);
    sendMessage.mockResolvedValue(answer());
    const connection = await check();
    expect(connection).toMatchObject({ tab: 'in-front', address: address(), script: 'connected' });
    expect(connectionState(connection)).toBe('connected');
    expect(sendMessage.mock.calls).toEqual([[1, { type: 'content.readContext' }, { frameId: 0 }]]);
  });

  it('gives a page that has just loaded a moment, then says it is absent', async () => {
    browser([tab(VIDEO)]);
    sendMessage.mockRejectedValueOnce(ABSENT).mockResolvedValue(answer());
    expect((await check()).script).toBe('connected');

    sendMessage.mockReset().mockRejectedValue(ABSENT);
    expect((await check()).script).toBe('no-receiver');
    expect(sendMessage).toHaveBeenCalledTimes(3);
  });

  it('does not blame a page that is still loading', async () => {
    browser([tab(VIDEO, { status: 'loading' })]);
    sendMessage.mockRejectedValue(ABSENT);
    expect((await check()).script).toBe('loading');
  });

  it.each([
    'The message port closed before a response was received.',
    'A listener indicated an asynchronous response, but the message channel closed.',
    'The page keeping the extension port is moved into back/forward cache.',
  ])('tells a script that went away from one that was never there: %s', async (text) => {
    browser([tab(VIDEO)]);
    sendMessage.mockRejectedValue(new Error(text));
    expect((await check()).script).toBe('no-reply');
  });

  it('gives up on a frozen tab', async () => {
    browser([tab(VIDEO)]);
    sendMessage.mockReturnValue(new Promise(() => undefined));
    expect(await check()).toMatchObject({ script: 'timed-out', address: address() });
  });

  it.each([
    null,
    undefined,
    'text',
    {},
    address(),
    answer(null),
    answer({ ...address(), verified: true }),
    answer(address('too-long-for-an-id')),
    answer(address('abcdefghijk', 'x'.repeat(41))),
    answer(address(), { extra: 1 }),
  ])('refuses a malformed answer: %j', async (raw) => {
    browser([tab(VIDEO)]);
    sendMessage.mockResolvedValue(raw);
    const { script } = await check();
    expect(['unreadable', 'no-reply']).toContain(script);
  });

  it.each([answer(address(), { build: 'older' }), answer(address(), { protocol: 1 })])(
    'refuses the script of another build: %j',
    async (raw) => {
      browser([tab(VIDEO)]);
      sendMessage.mockResolvedValue(raw);
      expect((await check()).script).toBe('other-build');
    },
  );

  it.each([
    ['another video', address('zzzzzzzzzzz')],
    ['another section', address('abcdefghijk', 'other')],
    ['no video', address(null, null)],
    ['a channel', { ...address(null, 'edit'), channelId: `UC${'a'.repeat(22)}` }],
  ])('does not believe an answer that names %s', async (_name, wrong) => {
    browser([tab(VIDEO)]);
    sendMessage.mockResolvedValue(answer(wrong));
    // Chrome's address stands; the script that contradicts it is not believed.
    expect(await check()).toMatchObject({ script: 'address-changed', address: address() });
    expect(sendMessage).toHaveBeenCalledTimes(3);
  });
});

describe('a page that changes during the check', () => {
  it('settles on the new page after in-page navigation', async () => {
    browser([tab(VIDEO), tab(OTHER_VIDEO)]);
    sendMessage.mockResolvedValueOnce(answer()).mockResolvedValue(answer(address('zzzzzzzzzzz')));
    expect(await check()).toMatchObject({
      script: 'connected',
      address: address('zzzzzzzzzzz'),
    });
  });

  it('reports no address while the page keeps changing', async () => {
    let n = 0;
    query.mockImplementation(() => {
      n += 1;
      return Promise.resolve([tab(n % 2 ? VIDEO : OTHER_VIDEO)]);
    });
    sendMessage.mockResolvedValue(answer());
    expect(await check()).toMatchObject({ address: null, script: 'address-changed' });
  });

  it.each([
    ['closed', [tab(VIDEO), undefined], [], 'none'],
    ['left', [tab(VIDEO), tab('https://a.example/', { id: 2 })], [tab(VIDEO)], 'in-background'],
    ['taken to another site', [tab(VIDEO), tab('https://a.example/')], [], 'none'],
  ])('drops the answer of a tab that was %s', async (_name, front, anywhere, expected) => {
    browser(front, anywhere);
    sendMessage.mockResolvedValue(answer());
    expect(await check()).toMatchObject({ tab: expected, address: null, script: 'not-checked' });
  });
});

describe('readStudioContext', () => {
  const read = async () => {
    const pending = readStudioContext().catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    return pending;
  };

  it('returns a context only when connected', async () => {
    browser([tab(VIDEO)]);
    sendMessage.mockResolvedValue(answer());
    expect(await read()).toEqual(address());
    sendMessage.mockRejectedValue(ABSENT);
    expect(await read()).toMatchObject({ code: 'STUDIO_UNAVAILABLE' });
    browser([]);
    expect(await read()).toMatchObject({ code: 'STUDIO_UNAVAILABLE' });
  });
});
