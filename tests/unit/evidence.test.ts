import { describe, expect, it } from 'vitest';
import {
  bundleFileName,
  createBundle,
  DeclarationSchema,
  readBundle,
  type Declaration,
  type EvidenceBundle,
} from '@/core/evidence/bundle';
import { compare, featuresOf, inspect } from '@/core/evidence/inspect';
import {
  EvidenceError,
  MAX_DEPTH,
  MAX_NODES,
  sanitizationProblems,
  sanitize,
  textCandidates,
  type RawNode,
} from '@/core/evidence/sanitize';
import { pilotReport, type PilotInput } from '@/core/evidence/pilot';
import {
  idsIn,
  isBanned,
  MAX_IDS,
  parsePrivateWords,
  presentIn,
  remaining,
} from '@/core/evidence/private';
import { looksLikeId, looksLikeWords, sensitiveIn } from '@/core/evidence/sensitive';
import type { Scenario } from '@/core/studio/contract';

type Attrs = Record<string, string>;
const el = (tag: string, attrs: Attrs = {}, ...children: (RawNode | string)[]): RawNode => ({
  tag,
  attrs: Object.entries(attrs),
  children,
});

const SECRETS = [
  'someone@example.com',
  'someone%40example.com',
  `UC${'Ab1_'.repeat(5)}xy`,
  'dQw4w9WgXcQ',
  `AIza${'Ab1_'.repeat(8)}xyz`,
  'ya29.a0AfH6SMBxyz',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIx',
  'SAPISID=abc',
  '__Secure-3PSID',
  'LOGIN_INFO',
  'ID_TOKEN',
  'XSRF_TOKEN',
  '+880 1712 345678',
  '@MyChannelHandle',
  'https://studio.youtube.com/video/x',
  '//yt3.ggpht.com/abc',
  'www.example.com',
  'data:image/png;base64,AAAA',
  '1234567',
  '০১৭১২৩৪৫৬৭৮',
  'a1b2c3d4e5f6a7b8',
  'PLx1Y2z3A4b5C6d7E8f9',
];

/** Made up. Looks nothing like YouTube on purpose: it stands for "some page". */
const page = (...rows: RawNode[]): RawNode => el('body', {}, el('made-up-list', {}, ...rows));

const declared = (scenario: Scenario, uiLanguage = 'en'): Declaration => ({
  scenario,
  uiLanguage,
  capturedOn: '2026-11-25',
});

async function bundle(
  root: RawNode,
  scenario: Scenario = 'automatic-only',
  keep: string[] = [],
  uiLanguage = 'en',
): Promise<EvidenceBundle> {
  return createBundle(sanitize(root, new Set(keep)), declared(scenario, uiLanguage));
}

describe('recognising personal details', () => {
  it.each(SECRETS)('flags %s', (secret) => {
    expect(sensitiveIn(secret)).not.toBeNull();
    expect(sensitiveIn(`before ${secret} after`)).not.toBeNull();
  });

  it.each([
    'Automatic',
    'English (auto-generated)',
    'Published by creator',
    'বাংলা (স্বয়ংক্রিয়)',
    'Subtitles',
    'Last modified',
    'style-scope',
    'ytcp-video-list-cell-video',
    'column-12',
    'paper-icon-button-light',
    '2 of 30',
  ])('leaves %s alone', (text) => {
    expect(sensitiveIn(text)).toBeNull();
  });

  it('knows random identifiers from words', () => {
    for (const id of ['dQw4w9WgXcQ', 'aBcDeFgHiJk', 'f3a9c1d27be4']) {
      expect(looksLikeId(id), id).toBe(true);
    }
    for (const word of ['subtitles', 'VfPpkdBtnContainer', 'tooltip-text', 'row']) {
      expect(looksLikeId(word), word).toBe(false);
    }
  });
});

/** The same numbers every time, so a failure can be repeated. */
function randomIds(count: number, length: number, seed = 7): string[] {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state >>> 8) % 64;
  };
  return Array.from({ length: count }, () =>
    Array.from({ length }, () => letters[next()]).join(''),
  );
}

describe('random IDs', () => {
  const survives = (value: string) => {
    const { root } = sanitize(page(el('p', { class: value, id: value })), new Set());
    return JSON.stringify(root).includes(value);
  };

  it('almost never look like words, with or without a prefix', () => {
    const ids = randomIds(20_000, 11);
    for (const prefix of ['', 'row-', 'item_', 'video-row-']) {
      const missed = ids.filter((id) => looksLikeWords(prefix + id)).length;
      // Recognising IDs alone missed 9 to 16 in 100. Of 2,000,000 random ones, 15 in 10,000 pass here.
      expect(missed / ids.length, prefix).toBeLessThan(0.005);
    }
    const channels = randomIds(5_000, 22).map((id) => `UC${id}`);
    expect(channels.filter((id) => looksLikeWords(`row-${id}`))).toEqual([]);
  });

  it('never survive when a link on the page names them, however they look', () => {
    // The ones a pattern cannot tell from words, and the awkward shapes.
    const shapes = ['abcdefghijk', 'LooksLikeAb', 'row-of-item', '___________', 'aaa-bbb-ccc'];
    for (const id of [...shapes, ...randomIds(300, 11)]) {
      for (const link of [
        `https://studio.youtube.com/video/${id}/edit`,
        `/watch?v=${id}&t=1`,
        `https://youtu.be/${id}`,
        `https://i.ytimg.com/vi/${id}/default.jpg`,
      ]) {
        const root = page(
          el('a', { href: link }),
          el('div', { id: `row-${id}`, class: `cell ${id}`, 'data-testid': id }, id),
        );
        const ids = idsIn(root);
        expect(ids, link).toContain(id.toLowerCase());
        const { root: clean } = sanitize(root, new Set([id]), ids);
        expect(JSON.stringify(clean).toLowerCase()).not.toContain(id.toLowerCase());
        expect(remaining(clean, ids)).toBe(0);
        expect(textCandidates(root, ids).map((c) => c.text)).not.toContain(id);
      }
    }
  });

  // `B` stands for a backslash.
  it.each([
    '"B/videoB/IDB/edit"',
    '%2Fvideo%2FID%2Fedit',
    '"Bu002FvideoBu002FID"',
    '/watch?x=1&amp;v=ID&amp;t=2',
    '%3Fv%3DID%26t',
    'watch?x=1Bu0026vBu003DID"',
    '{B"videoIdB":B"IDB"}',
    "{'videoId': 'ID'}",
    'https://i.ytimg.com/vi_webp/ID/x.webp',
  ])('are found however the file writes them: %s', (text) => {
    const written = text.replaceAll('B', String.fromCharCode(92));
    for (const id of ['abcdefghijk', 'aB3-_dEfGhI', '-bcdefghij-']) {
      expect(idsIn(page(), written.replaceAll('ID', id))).toContain(id.toLowerCase());
    }
  });

  it.each(['%2Fchannel%2FID', '"Bu002FchannelBu002FID"', '"channelId":"ID"', 'x=ID;', 'ID'])(
    'are found for channels too: %s',
    (text) => {
      const written = text.replaceAll('B', String.fromCharCode(92));
      for (const id of [
        `UC${'a'.repeat(22)}`,
        `UC-${'b'.repeat(20)}-`,
        `UC${'aB3_'.repeat(5)}--`,
      ]) {
        const value = written.replace(/ID$|ID(?=[";])/, id);
        expect(idsIn(page(), value), value).toContain(id.toLowerCase());
      }
    },
  );

  it('are refused when there are too many to check, never half checked', () => {
    const links = randomIds(MAX_IDS + 50, 11).map((id) => el('a', { href: `/video/${id}/edit` }));
    expect(idsIn(page(...links)).length).toBeGreaterThan(MAX_IDS);
    expect(idsIn(page(...links.slice(0, 100))).length).toBe(100);
  });

  it('are found in code and settings too, which are searched but never kept', () => {
    const root = page(
      el('script', {}, 'x={"videoId":"abcdefghijk","channelId":"UC' + 'a'.repeat(22) + '"}'),
    );
    expect([...idsIn(root)].sort()).toEqual(['abcdefghijk', `uc${'a'.repeat(22)}`]);
    expect(survives('row')).toBe(true);
  });
});

describe('private words', () => {
  const words = (text: string) => parsePrivateWords(text).words;

  it('are read one per line, ignoring case and spacing, and say what was not used', () => {
    expect(words('  My   Channel \n\nJane\n')).toEqual(['my channel', 'jane']);
    expect(words('jane.doe@example.com')).toEqual(['jane.doe@example.com', 'jane.doe']);
    expect(words('@MyHandle')).toEqual(['@myhandle', 'myhandle']);
    expect(words('আমার চ্যানেল')).toEqual(['আমার চ্যানেল']);
    expect(parsePrivateWords('ab\n' + 'x'.repeat(201)).ignored).toBe(2);
    expect(
      parsePrivateWords(Array.from({ length: 60 }, (_, i) => `word${i}`).join('\n')).ignored,
    ).toBe(20);
  });

  it('never survive, wherever they are and whatever was ticked', () => {
    for (const word of ['jane', 'my channel', 'excel tutorial', 'আমার চ্যানেল', 'style-scope']) {
      const banned = words(word);
      const shown = word.toUpperCase();
      const root = page(
        el('div', { class: `row ${word}`, id: word, role: word, title: shown }, `About ${shown} `),
        el('div', { class: word.replace(' ', '  '), 'aria-label': `x ${word} y` }, word),
        el('p', { [word.replace(/[^a-z-]/g, 'x')]: '' }),
        el(`made-${word.replace(/[^a-z-]/g, '') || 'up'}`, {}),
      );
      const clean = sanitize(root, new Set([word, shown, `About ${shown}`, 'row']), banned);
      expect(remaining(clean.root, banned), word).toBe(0);
      expect(clean.removed.banned).toBeGreaterThan(0);
      expect(textCandidates(root, banned)).toEqual([]);
    }
  });

  it('stop a file from being made if one is still there', async () => {
    const root = page(el('made-up-row', { class: 'row jane' }));
    const careless = sanitize(root, new Set());
    await expect(createBundle(careless, declared('automatic-only'), ['jane'])).rejects.toThrow(
      'not clean',
    );
    const careful = sanitize(root, new Set(), ['jane']);
    expect((await createBundle(careful, declared('automatic-only'), ['jane'])).status).toBe(
      'NOT VERIFIED',
    );
  });

  it('are counted on the page, so a misspelling shows', () => {
    const root = page(el('p', { title: 'By JANE' }, 'My  Channel'));
    expect(presentIn(root, words('jane\nmy channel\nsomeone else'))).toBe(2);
    expect(isBanned('', ['x'])).toBe(false);
    expect(isBanned('anything', [])).toBe(false);
  });
});

describe('pilot report', () => {
  const root = page(
    el('made-up-row', { class: 'row jane', 'data-x': 'someone@example.com' }, 'My private title'),
    el('a', { href: '/video/abcdefghijk/edit' }),
  );
  const banned = [...idsIn(root), 'jane', 'private title'];
  const input: PilotInput = {
    appVersion: '1.0.0',
    build: 'testbuild',
    scenario: 'automatic-only',
    uiLanguage: 'en',
    facts: {
      kilobytes: 12,
      elements: 4,
      depth: 2,
      customElementTypes: 2,
      closedParts: 0,
      frames: 0,
    },
    problem: null,
    result: sanitize(root, new Set(['My private title']), banned),
    privateWords: { given: 2, onPage: 2, left: 0 },
    ids: { found: 1, left: 0 },
  };

  it('holds numbers and nothing from the page', () => {
    const text = JSON.stringify(pilotReport(input));
    expect(text).not.toMatch(/jane|private title|abcdefghijk|someone|made-up|row/i);
    expect(pilotReport(input)).toMatchObject({ kept: { elements: 4 }, sanitizer: 2 });
    // Apart from fixed names, only numbers.
    const values = (value: unknown): unknown[] =>
      typeof value === 'object' && value !== null ? Object.values(value).flatMap(values) : [value];
    const texts = values(pilotReport(input)).filter((v) => typeof v === 'string');
    expect(texts.sort()).toEqual(['1.0.0', 'automatic-only', 'en', 'evidence-pilot', 'testbuild']);
  });

  it('can be made when the page could not be used at all', () => {
    const failed = { ...input, facts: null, result: null, problem: 'too-large' as const };
    expect(pilotReport(failed)).toMatchObject({ problem: 'too-large', kept: null, removed: null });
  });
});

describe('sanitizing a saved page', () => {
  it('lets no secret through, wherever it is hidden', () => {
    for (const secret of SECRETS) {
      const root = page(
        el('a', { href: secret, title: secret, class: secret, id: secret }, secret),
        el('div', { 'data-x': secret, 'aria-label': secret, onclick: secret, role: secret }),
        el('script', {}, `window.ytcfg={"k":"${secret}"}`),
        el('style', {}, secret),
        el('template', {}, el('p', {}, secret)),
        el('iframe', { src: secret }),
        el('textarea', {}, secret),
        el('input', { value: secret, type: 'text' }),
        el('svg', {}, el('text', {}, secret)),
        el('img', { src: secret, alt: secret }),
        el('p', { 'aria-selected': secret, lang: secret, slot: `row ${secret}` }, secret),
      );
      // Even when the user asks for it to be kept.
      const { root: clean } = sanitize(root, new Set([secret, 'row']));
      expect(JSON.stringify(clean)).not.toContain(secret);
      expect(sanitizationProblems(clean)).toEqual([]);
    }
  });

  it('removes all wording unless it was picked, and keeps the structure', () => {
    const root = page(
      el('made-up-row', { class: 'row style-scope', 'is-asr': 'yes' }, '  My private\n title '),
      el(
        'made-up-row',
        { 'aria-selected': 'true' },
        el('span', { title: 'Automatic' }, 'Automatic'),
      ),
    );
    const none = sanitize(root, new Set());
    expect(JSON.stringify(none.root)).not.toMatch(/private|Automatic/);
    expect(none.removed.texts).toBe(3);

    const some = sanitize(root, new Set(['Automatic']));
    expect(some.root).toEqual({
      tag: 'body',
      attrs: {},
      text: [],
      children: [
        {
          tag: 'made-up-list',
          attrs: {},
          text: [],
          children: [
            {
              tag: 'made-up-row',
              attrs: { class: 'row style-scope', 'is-asr': '' },
              text: [],
              children: [],
            },
            {
              tag: 'made-up-row',
              attrs: { 'aria-selected': 'true' },
              text: [],
              children: [
                { tag: 'span', attrs: { title: 'Automatic' }, text: ['Automatic'], children: [] },
              ],
            },
          ],
        },
      ],
    });
  });

  it('empties pictures completely', () => {
    const root = page(el('svg', { class: 'icon' }, el('g', {}, el('path', { d: 'M0 0' }))));
    expect(sanitize(root, new Set()).root.children[0]?.children).toEqual([
      { tag: 'svg', attrs: { class: 'icon' }, text: [], children: [] },
    ]);
  });

  it('never drops wording by accident into the offered list', () => {
    const root = page(
      el('p', {}, 'Automatic'),
      el('p', {}, ' Automatic '),
      el('p', { 'aria-label': 'Options' }, 'x'.repeat(61)),
      el('script', {}, 'hidden'),
      el('p', {}, 'someone@example.com'),
    );
    expect(textCandidates(root)).toEqual([
      { text: 'Automatic', count: 2 },
      { text: 'Options', count: 1 },
    ]);
  });

  it('refuses pages that are too large or too deep', () => {
    let deep = el('p');
    for (let i = 0; i < MAX_DEPTH + 5; i += 1) deep = el('p', {}, deep);
    expect(() => sanitize(page(deep), new Set())).toThrow(EvidenceError);
    expect(() => textCandidates(page(deep))).toThrow(EvidenceError);
    const wide = el('p', {}, ...Array.from({ length: MAX_NODES + 1 }, () => el('i')));
    expect(() => sanitize(wide, new Set())).toThrow(EvidenceError);
    expect(() => sanitize(el('script'), new Set())).toThrow('no page content');
  });
});

describe('evidence files', () => {
  const root = page(el('made-up-row', { class: 'row' }, 'Automatic'));

  it('survive a round trip, always as not verified', async () => {
    const made = await bundle(root, 'automatic-only', ['Automatic']);
    const back = await readBundle(JSON.stringify(made));
    expect(back).toEqual(made);
    expect(back.status).toBe('NOT VERIFIED');
    expect(inspect(back)).toMatchObject({ status: 'NOT VERIFIED', wording: ['Automatic'] });
    expect(bundleFileName(made)).toMatch(/^studio-evidence_automatic-only_en_[0-9a-f]{8}\.json$/);
  });

  it('have the same digest for the same content, whatever the key order', async () => {
    const made = await bundle(root);
    const { declared: d, page: p, ...rest } = made;
    const reordered = JSON.stringify({ page: p, ...rest, declared: { ...d } });
    expect((await readBundle(reordered)).digest).toBe(made.digest);
    expect((await bundle(root)).digest).toBe(made.digest);
    expect((await bundle(root, 'manual-only')).digest).not.toBe(made.digest);
  });

  it('are refused when changed, incomplete, or claiming to be verified', async () => {
    const made = await bundle(root, 'automatic-only', ['Automatic']);
    const attempt = (change: object) => readBundle(JSON.stringify({ ...made, ...change }));
    await expect(attempt({ declared: declared('manual-only') })).rejects.toThrow('was changed');
    await expect(attempt({ status: 'VERIFIED' })).rejects.toThrow('not a sanitized');
    await expect(attempt({ sanitizer: 99 })).rejects.toThrow('not a sanitized');
    await expect(attempt({ extra: 1 })).rejects.toThrow('not a sanitized');
    await expect(readBundle('<html>')).rejects.toThrow('not a sanitized');
    await expect(readBundle('null')).rejects.toThrow('not a sanitized');
    await expect(readBundle('['.repeat(5_000))).rejects.toThrow('nested too deeply');
  });

  it('are refused when anything personal was put back', async () => {
    const made = await bundle(root);
    const bad = [
      { tag: 'p', attrs: {}, text: ['someone@example.com'], children: [] },
      { tag: 'p', attrs: { href: 'x' }, text: [], children: [] },
      { tag: 'p', attrs: { class: 'dQw4w9WgXcQ' }, text: [], children: [] },
      { tag: 'p', attrs: { 'aria-label': 'x'.repeat(61) }, text: [], children: [] },
      { tag: 'p', attrs: { onclick: '' }, text: [], children: [] },
      { tag: 'script', attrs: {}, text: [], children: [] },
      { tag: 'p', attrs: { 'aria-selected': 'Jane Doe' }, text: [], children: [] },
    ];
    for (const child of bad) {
      const text = JSON.stringify({ ...made, page: { ...made.page, children: [child] } });
      await expect(readBundle(text), JSON.stringify(child)).rejects.toThrow('not fully sanitized');
    }
  });

  it('accept only a plausible description', () => {
    const ok = declared('automatic-only', 'bn-BD');
    expect(DeclarationSchema.safeParse(ok).success).toBe(true);
    for (const change of [
      { uiLanguage: 'English please' },
      { uiLanguage: 'a@b.co' },
      { uiLanguage: `en${'-abcdefgh'.repeat(6)}` },
      { capturedOn: 'yesterday' },
      { scenario: 'guess' },
    ]) {
      expect(DeclarationSchema.safeParse({ ...ok, ...change }).success).toBe(false);
    }
  });

  it('become verified only through the reviewed registry, for the same description', async () => {
    const made = await bundle(root);
    const entry = {
      digest: made.digest,
      scenario: made.declared.scenario,
      uiLanguage: 'en',
      capturedOn: '2026-11-25',
      reviewedOn: '2026-11-26',
    };
    expect(inspect(made, [entry]).status).toBe('VERIFIED');
    expect(inspect(made, [{ ...entry, scenario: 'manual-only' }]).status).toBe('NOT VERIFIED');
    expect(inspect(made, [{ ...entry, uiLanguage: 'bn' }]).status).toBe('NOT VERIFIED');
  });
});

describe('comparing captures', () => {
  const auto = (n: string) => page(el('made-up-row', { class: `row auto ${n}` }, 'Automatic'));
  const manual = (n: string) => page(el('made-up-row', { class: `row ${n}` }, 'Creator'));
  const keep = ['Automatic', 'Creator'];

  it('lists only what every automatic capture has and no other capture has', async () => {
    const result = compare([
      await bundle(auto('one'), 'automatic-only', keep),
      await bundle(auto('two'), 'automatic-only', keep, 'bn'),
      await bundle(manual('one'), 'manual-only', keep),
      await bundle(manual('two'), 'manual-only', keep),
    ]);
    expect(result.candidates).toEqual([
      'attribute made-up-row[class~=auto]',
      'wording "Automatic"',
    ]);
    expect(result.gaps).toEqual([]);
  });

  it('says what is missing, and never counts the same capture twice', async () => {
    const one = await bundle(auto('one'), 'automatic-only', keep);
    const result = compare([one, one, one]);
    expect(result).toMatchObject({ candidates: [], automatic: 1, others: 0 });
    expect(result.gaps).toHaveLength(3);
    expect(compare([]).candidates).toEqual([]);
  });

  it('drops a feature that also appears on a manual or empty page', async () => {
    const result = compare([
      await bundle(auto('one'), 'automatic-only', keep),
      await bundle(manual('one'), 'manual-only', keep),
      await bundle(page(el('p', {}, 'Automatic')), 'no-subtitles', keep),
    ]);
    expect(result.candidates).not.toContain('wording "Automatic"');
  });

  it('describes features without wording that was not kept', async () => {
    const made = await bundle(auto('one'), 'automatic-only', []);
    expect([...featuresOf(made.page)].some((f) => f.startsWith('wording'))).toBe(false);
  });
});
