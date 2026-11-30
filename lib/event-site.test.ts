// lib/event-site.test.ts
// 特設サイトの検証・正規化とフェーズ判定の単体テスト。
import { describe, expect, it } from 'vitest';
import {
  emptySiteSettings,
  normalizeSiteBlocks,
  normalizeSiteEnabled,
  normalizeSitePageInput,
  normalizeSiteSettings,
  normalizeThemeColor,
  normalizeThemePostInput,
  parseSiteBlocks,
  parseSiteEnabled,
  parseSitePage,
  parseSiteSettings,
  parseThemeColor,
  parseThemePost,
  sitePhaseFor,
} from './event-site';

describe('siteEnabled', () => {
  it('parse は true のみ有効、未設定はオフ', () => {
    expect(parseSiteEnabled(true)).toBe(true);
    expect(parseSiteEnabled(undefined)).toBe(false);
    expect(parseSiteEnabled('true')).toBe(false);
  });
  it('normalize は未指定をオフに倒し、型違いを弾く', () => {
    expect(normalizeSiteEnabled(undefined)).toBe(false);
    expect(normalizeSiteEnabled(true)).toBe(true);
    expect(() => normalizeSiteEnabled('yes')).toThrow();
  });
});

describe('blocks', () => {
  it('全ブロック種を正規化できる', () => {
    const blocks = normalizeSiteBlocks([
      { type: 'text', text: '  リード文  ' },
      { type: 'heading-text', level: 3, heading: '御祭神', text: '本文' },
      { type: 'image', imageUrl: 'https://example.com/a.jpg' },
      {
        type: 'text-image',
        heading: '本殿',
        text: '説明',
        imageUrl: 'https://example.com/b.jpg',
        imageSide: 'left',
      },
      {
        type: 'images-row',
        imageUrls: [
          'https://example.com/1.jpg',
          'https://example.com/2.jpg',
          'https://example.com/3.jpg',
        ],
      },
    ]);
    expect(blocks[0]).toEqual({ type: 'text', text: 'リード文' });
    expect(blocks[1]).toMatchObject({ level: 3, heading: '御祭神' });
    expect(blocks[3]).toMatchObject({ level: 2, imageSide: 'left' });
    expect(blocks).toHaveLength(5);
  });

  it('見出しなしの見出しブロックや http 画像を弾く', () => {
    expect(() =>
      normalizeSiteBlocks([{ type: 'heading-text', heading: ' ', text: 'x' }]),
    ).toThrow();
    expect(() =>
      normalizeSiteBlocks([{ type: 'image', imageUrl: 'http://example.com/a.jpg' }]),
    ).toThrow();
    expect(() =>
      normalizeSiteBlocks([
        { type: 'images-row', imageUrls: ['https://example.com/1.jpg'] },
      ]),
    ).toThrow();
    expect(() => normalizeSiteBlocks([{ type: 'unknown' }])).toThrow();
  });

  it('parse は不正なブロックを捨てて残りを返す', () => {
    const blocks = parseSiteBlocks([
      { type: 'text', text: 'ok' },
      { type: 'image', imageUrl: 'http://bad.example.com/a.jpg' },
      { type: 'heading-text', heading: '', text: '見出しなし' },
      { type: 'images-row', imageUrls: ['https://example.com/1.jpg'] },
      null,
      { type: 'heading-text', level: 9, heading: '見出し', text: '' },
    ]);
    expect(blocks).toEqual([
      { type: 'text', text: 'ok' },
      { type: 'heading-text', level: 2, heading: '見出し', text: '' },
    ]);
  });

  it('リンクブロックはページ指定とURL指定のどちらか一方だけを受ける', () => {
    expect(
      normalizeSiteBlocks([
        { type: 'link', label: ' ルールはこちら ', pageId: 'page-1' },
      ]),
    ).toEqual([{ type: 'link', label: 'ルールはこちら', pageId: 'page-1' }]);
    expect(
      normalizeSiteBlocks([
        { type: 'link', label: '公式サイト', url: ' https://example.com/ ' },
      ]),
    ).toEqual([
      { type: 'link', label: '公式サイト', url: 'https://example.com/' },
    ]);
    // 両方指定は弾く
    expect(() =>
      normalizeSiteBlocks([
        {
          type: 'link',
          label: 'x',
          pageId: 'page-1',
          url: 'https://example.com/',
        },
      ]),
    ).toThrow();
    // どちらも無しは弾く
    expect(() =>
      normalizeSiteBlocks([{ type: 'link', label: 'x' }]),
    ).toThrow();
    expect(() =>
      normalizeSiteBlocks([{ type: 'link', label: 'x', pageId: ' ', url: '' }]),
    ).toThrow();
    // http の URL は弾く
    expect(() =>
      normalizeSiteBlocks([
        { type: 'link', label: 'x', url: 'http://example.com/' },
      ]),
    ).toThrow();
    // 文字なし・長すぎる文字は弾く
    expect(() =>
      normalizeSiteBlocks([{ type: 'link', label: ' ', url: 'https://e.com/' }]),
    ).toThrow();
    expect(() =>
      normalizeSiteBlocks([
        { type: 'link', label: 'あ'.repeat(41), url: 'https://e.com/' },
      ]),
    ).toThrow();
  });

  it('parse はリンクブロックを読み、不正なものは捨てる（両方あればページ優先）', () => {
    const blocks = parseSiteBlocks([
      { type: 'link', label: 'ページへ', pageId: 'page-9' },
      { type: 'link', label: '外部へ', url: 'https://example.com/' },
      {
        type: 'link',
        label: '両方',
        pageId: 'page-1',
        url: 'https://example.com/',
      },
      { type: 'link', label: '先なし' },
      { type: 'link', label: 'http', url: 'http://example.com/' },
      { type: 'link', label: ' ', pageId: 'page-1' },
    ]);
    expect(blocks).toEqual([
      { type: 'link', label: 'ページへ', pageId: 'page-9' },
      { type: 'link', label: '外部へ', url: 'https://example.com/' },
      { type: 'link', label: '両方', pageId: 'page-1' },
    ]);
  });

  it('ブロック数の上限を超えたら弾く', () => {
    const many = Array.from({ length: 31 }, () => ({ type: 'text', text: 'x' }));
    expect(() => normalizeSiteBlocks(many)).toThrow();
  });
});

describe('settings', () => {
  it('未設定は既定値（空）に倒れる', () => {
    expect(parseSiteSettings(undefined)).toEqual(emptySiteSettings());
    expect(parseSiteSettings(null)).toEqual(emptySiteSettings());
  });

  it('正規化して往復できる', () => {
    const settings = normalizeSiteSettings({
      topVisual: {
        mode: 'scrub',
        images: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
      },
      topBlocks: [{ type: 'text', text: '説明' }],
      mapAddress: ' 森里村123 ',
      mapNote: '駐車場80台',
      notices: [{ date: '2026-12-28', text: ' 元日の交通規制 ' }],
      theme: { enabled: true, title: ' 今年の抱負 ' },
    });
    expect(settings.mapAddress).toBe('森里村123');
    expect(settings.notices[0].text).toBe('元日の交通規制');
    expect(settings.theme.title).toBe('今年の抱負');
    expect(parseSiteSettings(settings)).toEqual(settings);
  });

  it('スクラブ画像が8枚なら弾く', () => {
    const images = Array.from(
      { length: 8 },
      (_, i) => `https://example.com/${i}.jpg`,
    );
    expect(() =>
      normalizeSiteSettings({ topVisual: { mode: 'scrub', images } }),
    ).toThrow();
  });

  it('テーマカラーは #RRGGBB のみ受け付け、小文字化する', () => {
    expect(normalizeThemeColor(undefined)).toBeNull();
    expect(normalizeThemeColor(null)).toBeNull();
    expect(normalizeThemeColor('   ')).toBeNull();
    expect(normalizeThemeColor('#2F4A67')).toBe('#2f4a67');
    expect(() => normalizeThemeColor('2f4a67')).toThrow();
    expect(() => normalizeThemeColor('#12345')).toThrow();
    expect(() => normalizeThemeColor(123)).toThrow();
    expect(parseThemeColor('#ABC123')).toBe('#abc123');
    expect(parseThemeColor('red')).toBeNull();
    expect(parseThemeColor(undefined)).toBeNull();
    const settings = normalizeSiteSettings({ themeColor: '#83406A' });
    expect(settings.themeColor).toBe('#83406a');
    expect(parseSiteSettings(settings)).toEqual(settings);
    expect(parseSiteSettings({ themeColor: '変な色' }).themeColor).toBeNull();
  });

  it('告知の日付形式が違うと弾き、空行は捨てる', () => {
    expect(() =>
      normalizeSiteSettings({ notices: [{ date: '12/28', text: 'x' }] }),
    ).toThrow();
    const settings = normalizeSiteSettings({
      notices: [{ date: '', text: '' }],
    });
    expect(settings.notices).toEqual([]);
  });
});

describe('sitePhaseFor', () => {
  const base = {
    status: 'live',
    startDate: '2027-01-01',
    endDate: '2027-01-15',
    finalizedAt: null,
  };
  it('期間前は before、期間内は active、終了日翌日から ended', () => {
    expect(sitePhaseFor(base, '2026-12-31')).toBe('before');
    expect(sitePhaseFor(base, '2027-01-01')).toBe('active');
    expect(sitePhaseFor(base, '2027-01-15')).toBe('active');
    expect(sitePhaseFor(base, '2027-01-16')).toBe('ended');
  });
  it('終了状態・終了処理済みは期間内でも ended', () => {
    expect(sitePhaseFor({ ...base, status: 'ended' }, '2027-01-03')).toBe(
      'ended',
    );
    expect(
      sitePhaseFor({ ...base, finalizedAt: '2027-01-16T00:00:00Z' }, '2027-01-03'),
    ).toBe('ended');
  });
});

describe('site page input', () => {
  it('タイトル必須・並び順の範囲を検証する', () => {
    expect(() => normalizeSitePageInput({ title: ' ' })).toThrow();
    const input = normalizeSitePageInput({
      title: '由緒・歴史',
      topImageUrl: '',
      blocks: [],
      published: true,
      sortOrder: 2,
    });
    expect(input.topImageUrl).toBeNull();
    expect(input.published).toBe(true);
    expect(() => normalizeSitePageInput({ title: 'x', sortOrder: -1 })).toThrow();
  });

  it('parseSitePage は欠けた項目を既定値に倒す', () => {
    const page = parseSitePage('p1', { title: '境内のご案内' });
    expect(page).toMatchObject({
      id: 'p1',
      title: '境内のご案内',
      topImageUrl: null,
      blocks: [],
      published: false,
      sortOrder: 0,
    });
  });
});

describe('theme post input', () => {
  it('本文必須・長さを検証する', () => {
    expect(() => normalizeThemePostInput({ text: ' ' })).toThrow();
    expect(normalizeThemePostInput({ text: ' 抱負 ' })).toEqual({
      name: '',
      text: '抱負',
    });
    expect(() =>
      normalizeThemePostInput({ text: 'あ'.repeat(201) }),
    ).toThrow();
    expect(() =>
      normalizeThemePostInput({ text: 'ok', name: 'あ'.repeat(21) }),
    ).toThrow();
  });

  it('parseThemePost は hidden と本文を防御的に読む', () => {
    const post = parseThemePost('t1', { text: '本文', hidden: true });
    expect(post).toMatchObject({ id: 't1', text: '本文', hidden: true, name: '' });
  });
});
