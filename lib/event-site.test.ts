// lib/event-site.test.ts
// 特設サイトの検証・正規化とフェーズ判定の単体テスト。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAQ_ITEMS,
  DEFAULT_PRIVACY_TEXT,
  DEFAULT_SNS_FILTERS,
  DEFAULT_TERMS_TEXT,
  MAX_ORGANIZER_CONTACT_LENGTH,
  MAX_ORGANIZER_NAME_LENGTH,
  MAX_ORGANIZER_PROFILE_LENGTH,
  defaultSiteSeo,
  emptySiteLegal,
  emptySiteSeo,
  emptySiteSettings,
  extractAreaNames,
  normalizeSiteBlocks,
  normalizeSiteColorRequest,
  normalizeSiteColors,
  normalizeSiteEnabled,
  normalizeSiteLegal,
  normalizeSitePageInput,
  normalizeSiteSeo,
  normalizeSiteSettings,
  normalizeThemeColor,
  normalizeThemePostInput,
  normalizeTokusho,
  parseSiteBlocks,
  parseSiteColorRequest,
  parseSiteColors,
  parseSiteEnabled,
  parseSiteLegal,
  parseSitePage,
  parseSiteSeo,
  parseSiteSettings,
  parseThemeColor,
  parseThemePost,
  parseTokusho,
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

  it('主催者ページの項目（主催者名・紹介文・連絡先）を正規化して往復できる', () => {
    const settings = normalizeSiteSettings({
      organizerName: ' 森里神社 ',
      organizerProfile: ' 森里の鎮守です。 ',
      organizerContact: ' 042-000-0000 ',
    });
    expect(settings.organizerName).toBe('森里神社');
    expect(settings.organizerProfile).toBe('森里の鎮守です。');
    expect(settings.organizerContact).toBe('042-000-0000');
    expect(parseSiteSettings(settings)).toEqual(settings);
    // 未設定・型違いは空文字に倒れる（導入前のイベント互換）
    expect(emptySiteSettings().organizerName).toBe('');
    expect(emptySiteSettings().organizerProfile).toBe('');
    expect(emptySiteSettings().organizerContact).toBe('');
    expect(parseSiteSettings({ organizerName: 42 }).organizerName).toBe('');
    // 上限を超えたら保存時に弾き、読み取り時は上限で切る
    expect(() =>
      normalizeSiteSettings({
        organizerName: 'あ'.repeat(MAX_ORGANIZER_NAME_LENGTH + 1),
      }),
    ).toThrow();
    expect(() =>
      normalizeSiteSettings({
        organizerProfile: 'あ'.repeat(MAX_ORGANIZER_PROFILE_LENGTH + 1),
      }),
    ).toThrow();
    expect(() =>
      normalizeSiteSettings({
        organizerContact: 'あ'.repeat(MAX_ORGANIZER_CONTACT_LENGTH + 1),
      }),
    ).toThrow();
    expect(
      parseSiteSettings({
        organizerProfile: 'あ'.repeat(MAX_ORGANIZER_PROFILE_LENGTH + 20),
      }).organizerProfile,
    ).toHaveLength(MAX_ORGANIZER_PROFILE_LENGTH);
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

  it('サイトの色はキーごとに #RRGGBB だけ残し、それ以外は null に倒す', () => {
    // colors 自体が無い・null・オブジェクトでない場合は null（全エリア既定）
    expect(normalizeSiteColors(undefined)).toBeNull();
    expect(normalizeSiteColors(null)).toBeNull();
    expect(normalizeSiteColors('red')).toBeNull();
    expect(parseSiteColors(undefined)).toBeNull();
    expect(parseSiteColors(null)).toBeNull();
    // 空オブジェクトは全キー null のオブジェクトになる
    expect(normalizeSiteColors({})).toEqual({
      registerButton: null,
      pageBackground: null,
      themeBox: null,
      chatBox: null,
      couponButton: null,
    });
    // 有効なキーは小文字化して残り、無効・型違い・未指定は null
    // （1キーの形式違いで全体を弾かない）
    expect(
      normalizeSiteColors({
        registerButton: '#FF4500',
        pageBackground: '変な色',
        themeBox: null,
        chatBox: 123,
        couponButton: '#19B8A6',
      }),
    ).toEqual({
      registerButton: '#ff4500',
      pageBackground: null,
      themeBox: null,
      chatBox: null,
      couponButton: '#19b8a6',
    });
    expect(parseSiteColors({ registerButton: '#FF4500' })).toEqual({
      registerButton: '#ff4500',
      pageBackground: null,
      themeBox: null,
      chatBox: null,
      couponButton: null,
    });
    // 設定一式の往復でも落ちない
    const settings = normalizeSiteSettings({
      colors: { pageBackground: '#FFF8EE', themeBox: '#8A5A2B' },
    });
    expect(settings.colors).toEqual({
      registerButton: null,
      pageBackground: '#fff8ee',
      themeBox: '#8a5a2b',
      chatBox: null,
      couponButton: null,
    });
    expect(parseSiteSettings(settings)).toEqual(settings);
    expect(parseSiteSettings({}).colors).toBeNull();
    expect(emptySiteSettings().colors).toBeNull();
  });

  it('色リクエストは色・対象・日時がそろったときだけ残し、ISOに正規化する', () => {
    // 未指定・null・オブジェクトでない場合は null（未送信）
    expect(normalizeSiteColorRequest(undefined)).toBeNull();
    expect(normalizeSiteColorRequest(null)).toBeNull();
    expect(normalizeSiteColorRequest('#ff4500')).toBeNull();
    expect(parseSiteColorRequest(undefined)).toBeNull();
    expect(parseSiteColorRequest(null)).toBeNull();
    // 正常系: 色は小文字化、日時は ISO 8601 に正規化される
    expect(
      normalizeSiteColorRequest({
        hex: '#FF4500',
        area: 'theme',
        updatedAt: '2026-12-07T11:03:00+09:00',
      }),
    ).toEqual({
      hex: '#ff4500',
      area: 'theme',
      updatedAt: '2026-12-07T02:03:00.000Z',
    });
    // colors のキーも対象にできる
    expect(
      parseSiteColorRequest({
        hex: '#8a5a2b',
        area: 'themeBox',
        updatedAt: '2026-12-07T02:03:00.000Z',
      }),
    ).toEqual({
      hex: '#8a5a2b',
      area: 'themeBox',
      updatedAt: '2026-12-07T02:03:00.000Z',
    });
    // どれか1つでも形式が合わなければ、リクエスト自体を null に倒す
    expect(
      normalizeSiteColorRequest({
        hex: '変な色',
        area: 'theme',
        updatedAt: '2026-12-07T02:03:00.000Z',
      }),
    ).toBeNull();
    expect(
      normalizeSiteColorRequest({
        hex: '#ff4500',
        area: '背景ぜんぶ',
        updatedAt: '2026-12-07T02:03:00.000Z',
      }),
    ).toBeNull();
    expect(
      normalizeSiteColorRequest({
        hex: '#ff4500',
        area: 'theme',
        updatedAt: '2026年12月7日',
      }),
    ).toBeNull();
    expect(
      parseSiteColorRequest({ hex: '#ff4500', area: 'theme' }),
    ).toBeNull();
    // 設定一式の往復でも落ちない
    const settings = normalizeSiteSettings({
      colorRequest: {
        hex: '#FF4500',
        area: 'theme',
        updatedAt: '2026-12-07T11:03:00+09:00',
      },
    });
    expect(settings.colorRequest).toEqual({
      hex: '#ff4500',
      area: 'theme',
      updatedAt: '2026-12-07T02:03:00.000Z',
    });
    expect(parseSiteSettings(settings)).toEqual(settings);
    expect(parseSiteSettings({}).colorRequest).toBeNull();
    expect(emptySiteSettings().colorRequest).toBeNull();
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

  it('タイムテーブルを正規化して往復できる（補足なしは項目を持たない）', () => {
    const settings = normalizeSiteSettings({
      timetable: [
        { time: '06:00', title: ' 開門 ', note: '' },
        { time: '09:00', title: '御朱印受付開始', note: ' 授与所にて ' },
        { time: '', title: '', note: '' },
      ],
    });
    expect(settings.timetable).toEqual([
      { time: '06:00', title: '開門' },
      { time: '09:00', title: '御朱印受付開始', note: '授与所にて' },
    ]);
    expect(parseSiteSettings(settings)).toEqual(settings);
    expect(parseSiteSettings({}).timetable).toEqual([]);
  });

  it('タイムテーブルの時刻形式・長さ・件数を検証する', () => {
    for (const time of ['6:00', '24:00', '12:60', '9時', '']) {
      expect(() =>
        normalizeSiteSettings({ timetable: [{ time, title: '開門' }] }),
      ).toThrow();
    }
    // 時刻だけ入れて予定が空なら弾く
    expect(() =>
      normalizeSiteSettings({ timetable: [{ time: '06:00', title: ' ' }] }),
    ).toThrow();
    expect(() =>
      normalizeSiteSettings({
        timetable: [{ time: '06:00', title: 'あ'.repeat(41) }],
      }),
    ).toThrow();
    expect(() =>
      normalizeSiteSettings({
        timetable: [{ time: '06:00', title: '開門', note: 'あ'.repeat(81) }],
      }),
    ).toThrow();
    const many = Array.from({ length: 31 }, () => ({
      time: '06:00',
      title: '開門',
    }));
    expect(() => normalizeSiteSettings({ timetable: many })).toThrow();
  });

  it('parse はタイムテーブルの不正な行を捨て、長すぎる文字は切る', () => {
    const settings = parseSiteSettings({
      timetable: [
        { time: '15:00', title: '祈祷受付終了' },
        { time: '25:00', title: '不正な時刻' },
        { time: '06:00', title: ' ' },
        { time: '06:00', title: 'あ'.repeat(50), note: 'い'.repeat(100) },
        'not-a-record',
      ],
    });
    expect(settings.timetable).toEqual([
      { time: '15:00', title: '祈祷受付終了' },
      { time: '06:00', title: 'あ'.repeat(40), note: 'い'.repeat(80) },
    ]);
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
      introImageSide: 'left',
      blocks: [],
      published: false,
      sortOrder: 0,
    });
  });

  it('introImageSide は未指定で左、右が選べて、それ以外は弾く', () => {
    expect(normalizeSitePageInput({ title: '由緒' }).introImageSide).toBe(
      'left',
    );
    expect(
      normalizeSitePageInput({ title: '由緒', introImageSide: 'right' })
        .introImageSide,
    ).toBe('right');
    expect(
      normalizeSitePageInput({ title: '由緒', introImageSide: 'left' })
        .introImageSide,
    ).toBe('left');
    expect(() =>
      normalizeSitePageInput({ title: '由緒', introImageSide: 'center' }),
    ).toThrow();
    expect(() =>
      normalizeSitePageInput({ title: '由緒', introImageSide: 1 }),
    ).toThrow();
  });

  it('parseSitePage の introImageSide は right 以外を左に倒す', () => {
    expect(
      parseSitePage('p1', { title: 'x', introImageSide: 'right' })
        .introImageSide,
    ).toBe('right');
    expect(
      parseSitePage('p1', { title: 'x', introImageSide: 'center' })
        .introImageSide,
    ).toBe('left');
    expect(parseSitePage('p1', { title: 'x' }).introImageSide).toBe('left');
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

describe('SNS AI連携設定（snsPostEnabled / snsFilters）', () => {
  it('未設定はオフ＋既定の確認フィルター3件', () => {
    const settings = parseSiteSettings(undefined);
    expect(settings.snsPostEnabled).toBe(false);
    expect(settings.snsFilters).toEqual([...DEFAULT_SNS_FILTERS]);
    expect(DEFAULT_SNS_FILTERS).toHaveLength(3);
  });

  it('正規化して往復できる（空のフィルターは捨てる）', () => {
    const settings = normalizeSiteSettings({
      snsPostEnabled: true,
      snsFilters: [' 悪口 ', '', '個人情報'],
    });
    expect(settings.snsPostEnabled).toBe(true);
    expect(settings.snsFilters).toEqual(['悪口', '個人情報']);
    expect(parseSiteSettings(settings)).toEqual(settings);
  });

  it('明示的に空にしたら空のまま（既定に戻さない）', () => {
    const settings = normalizeSiteSettings({ snsFilters: [] });
    expect(settings.snsFilters).toEqual([]);
    expect(parseSiteSettings({ snsFilters: [] }).snsFilters).toEqual([]);
  });

  it('11件以上・長すぎるフィルターは弾く（保存時）／読み取り時は丸める', () => {
    const many = Array.from({ length: 11 }, (_, i) => `条件${i}`);
    expect(() => normalizeSiteSettings({ snsFilters: many })).toThrow();
    expect(() => normalizeSiteSettings({ snsFilters: ['あ'.repeat(61)] })).toThrow();
    expect(parseSiteSettings({ snsFilters: many }).snsFilters).toHaveLength(10);
  });

  it('壊れた値は防御的に読む（配列でなければ既定、真偽でなければオフ）', () => {
    expect(parseSiteSettings({ snsFilters: 'x' }).snsFilters).toEqual([
      ...DEFAULT_SNS_FILTERS,
    ]);
    expect(parseSiteSettings({ snsPostEnabled: 'yes' }).snsPostEnabled).toBe(false);
  });
});

describe('法務情報（legal）', () => {
  it('未設定は全項目 null（未編集）で、既定文面が用意されている', () => {
    expect(parseSiteSettings(undefined).legal).toEqual(emptySiteLegal());
    expect(parseSiteLegal(undefined)).toEqual({
      termsText: null,
      privacyText: null,
      faqItems: null,
      tokusho: null,
    });
    expect(normalizeSiteLegal(undefined)).toEqual(emptySiteLegal());
    expect(DEFAULT_TERMS_TEXT).toContain('端末認証');
    expect(DEFAULT_PRIVACY_TEXT).toContain('個人情報を取得しません');
    expect(DEFAULT_FAQ_ITEMS.length).toBeGreaterThan(0);
  });

  it('本文は前後の空白を落として往復できる。空文字は null に倒す', () => {
    const legal = normalizeSiteLegal({
      termsText: '  独自の規約  ',
      privacyText: '',
    });
    expect(legal.termsText).toBe('独自の規約');
    expect(legal.privacyText).toBeNull();
    expect(parseSiteLegal(legal)).toEqual(legal);
    expect(parseSiteSettings({ legal }).legal).toEqual(legal);
  });

  it('長すぎる本文は保存時に弾き、読み取り時は丸める', () => {
    const tooLong = 'あ'.repeat(10001);
    expect(() => normalizeSiteLegal({ termsText: tooLong })).toThrow();
    expect(parseSiteLegal({ termsText: tooLong }).termsText).toHaveLength(
      10000,
    );
  });

  it('FAQ は空行を捨て、質問・回答の欠けた行は保存時に弾く', () => {
    const legal = normalizeSiteLegal({
      faqItems: [
        { q: ' 質問1 ', a: ' 回答1 ' },
        { q: '', a: '' },
      ],
    });
    expect(legal.faqItems).toEqual([{ q: '質問1', a: '回答1' }]);
    expect(() =>
      normalizeSiteLegal({ faqItems: [{ q: '質問だけ', a: '' }] }),
    ).toThrow();
    expect(normalizeSiteLegal({ faqItems: [] }).faqItems).toBeNull();
  });

  it('FAQ の読み取りは壊れた行を捨て、1件も残らなければ null', () => {
    expect(
      parseSiteLegal({
        faqItems: [{ q: '質問', a: '' }, { q: 1, a: '回答' }, 'x'],
      }).faqItems,
    ).toBeNull();
    expect(
      parseSiteLegal({ faqItems: [{ q: '質問', a: '回答' }] }).faqItems,
    ).toEqual([{ q: '質問', a: '回答' }]);
  });

  it('特商法は電話番号が必須（未入力・形式不正は保存できない）', () => {
    expect(normalizeTokusho(null)).toBeNull();
    expect(normalizeTokusho(undefined)).toBeNull();
    expect(() =>
      normalizeTokusho({ businessName: '森里神社', phone: '' }),
    ).toThrow('電話番号を入力してください');
    expect(() => normalizeTokusho({ phone: '電話番号' })).toThrow();
    expect(() =>
      normalizeTokusho({ phone: '0120-000-000', email: 'not-an-email' }),
    ).toThrow();
  });

  it('特商法は整形して往復でき、空の追記は null になる', () => {
    const tokusho = normalizeTokusho({
      businessName: ' 森里神社 ',
      representativeName: '山田太郎',
      address: '埼玉県飯能市…',
      phone: '042-000-0000',
      email: 'info@example.com',
      additionalNote: ' ',
    });
    expect(tokusho).toEqual({
      businessName: '森里神社',
      representativeName: '山田太郎',
      address: '埼玉県飯能市…',
      phone: '042-000-0000',
      email: 'info@example.com',
      additionalNote: null,
    });
    expect(parseTokusho(tokusho)).toEqual(tokusho);
    expect(parseTokusho({ businessName: '', phone: '' })).toBeNull();
    expect(parseTokusho('x')).toBeNull();
  });

  it('設定一式の往復でも legal が保たれる', () => {
    const settings = normalizeSiteSettings({
      legal: {
        termsText: '規約',
        faqItems: [{ q: 'q', a: 'a' }],
        tokusho: { businessName: '主催者', phone: '03-0000-0000' },
      },
    });
    expect(settings.legal.termsText).toBe('規約');
    expect(settings.legal.tokusho?.phone).toBe('03-0000-0000');
    expect(parseSiteSettings(settings)).toEqual(settings);
    expect(emptySiteSettings().legal).toEqual(emptySiteLegal());
  });
});

describe('SEO設定（seo）', () => {
  it('未設定は全項目 null（未編集）', () => {
    expect(parseSiteSettings(undefined).seo).toEqual(emptySiteSeo());
    expect(parseSiteSeo(undefined)).toEqual({
      title: null,
      description: null,
      keywords: null,
    });
    expect(normalizeSiteSeo(undefined)).toEqual(emptySiteSeo());
    expect(emptySiteSettings().seo).toEqual(emptySiteSeo());
  });

  it('前後の空白を落として往復できる。空文字は null（自動）に倒す', () => {
    const seo = normalizeSiteSeo({
      title: '  独自のタイトル  ',
      description: '',
      keywords: '初詣、神社',
    });
    expect(seo).toEqual({
      title: '独自のタイトル',
      description: null,
      keywords: '初詣、神社',
    });
    expect(parseSiteSeo(seo)).toEqual(seo);
    expect(parseSiteSettings({ seo }).seo).toEqual(seo);
  });

  it('上限を超える項目は保存時に弾き、読み取り時は丸める', () => {
    expect(() =>
      normalizeSiteSeo({ title: 'あ'.repeat(61) }),
    ).toThrow('タイトルは60文字までです');
    expect(() =>
      normalizeSiteSeo({ description: 'あ'.repeat(161) }),
    ).toThrow('ディスクリプションは160文字までです');
    expect(() =>
      normalizeSiteSeo({ keywords: 'あ'.repeat(201) }),
    ).toThrow('キーワードは200文字までです');
    expect(parseSiteSeo({ title: 'あ'.repeat(100) }).title).toHaveLength(60);
    expect(
      parseSiteSeo({ description: 'あ'.repeat(300) }).description,
    ).toHaveLength(160);
    expect(parseSiteSeo({ keywords: 'あ'.repeat(300) }).keywords).toHaveLength(
      200,
    );
  });

  it('壊れた値は保存時に弾き、読み取り時は null に倒す', () => {
    expect(() => normalizeSiteSeo('x')).toThrow();
    expect(() => normalizeSiteSeo({ title: 1 })).toThrow();
    expect(parseSiteSeo('x')).toEqual(emptySiteSeo());
    expect(parseSiteSeo({ title: 1, description: '説明' })).toEqual({
      title: null,
      description: '説明',
      keywords: null,
    });
  });

  it('設定一式の往復でも seo が保たれる', () => {
    const settings = normalizeSiteSettings({
      seo: { title: 'タイトル', keywords: '初詣' },
    });
    expect(settings.seo.title).toBe('タイトル');
    expect(settings.seo.description).toBeNull();
    expect(parseSiteSettings(settings)).toEqual(settings);
  });
});

describe('SEO の自動生成（defaultSiteSeo）', () => {
  const input = {
    eventName: '森里神社 初詣',
    mapAddress: '埼玉県飯能市中藤下郷23-21',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
  };

  it('イベントの実データから決定的に組み立てる', () => {
    const seo = defaultSiteSeo(input);
    expect(seo).toEqual(defaultSiteSeo(input));
    expect(seo.title).toBe('森里神社 初詣｜初詣特設サイト');
    expect(seo.description).toContain('森里神社 初詣');
    expect(seo.description).toContain('2026年12月1日');
    expect(seo.description).toContain('2027年1月31日');
    expect(seo.description).toContain('埼玉県飯能市中藤下郷23-21');
    expect(seo.keywords).toContain('森里神社 初詣');
    expect(seo.keywords).toContain('埼玉県');
    expect(seo.keywords).toContain('飯能市');
  });

  it('住所が無ければ会場の文を省き、期間が無ければ期間の文を省く', () => {
    const seo = defaultSiteSeo({
      eventName: 'テスト神社 初詣',
      mapAddress: '',
      startDate: '',
      endDate: '',
    });
    expect(seo.description).not.toContain('会場は');
    expect(seo.description).not.toContain('開催期間は');
    expect(seo.keywords).toBe('テスト神社 初詣、初詣、Push-taro');
  });

  it('長いイベント名でも上限内に収まる', () => {
    const seo = defaultSiteSeo({
      ...input,
      eventName: 'あ'.repeat(100),
      mapAddress: '埼玉県飯能市'.padEnd(300, 'あ'),
    });
    expect(seo.title.length).toBeLessThanOrEqual(60);
    expect(seo.description.length).toBeLessThanOrEqual(160);
    expect(seo.keywords.length).toBeLessThanOrEqual(200);
  });

  it('住所から都道府県と市区町村を取り出す', () => {
    expect(extractAreaNames('埼玉県飯能市中藤下郷23-21')).toEqual({
      prefecture: '埼玉県',
      city: '飯能市',
    });
    expect(extractAreaNames('東京都千代田区千代田1-1')).toEqual({
      prefecture: '東京都',
      city: '千代田区',
    });
    expect(extractAreaNames('北海道札幌市中央区北1条')).toEqual({
      prefecture: '北海道',
      city: '札幌市',
    });
    expect(extractAreaNames('')).toEqual({ prefecture: '', city: '' });
    expect(extractAreaNames('住所なし')).toEqual({ prefecture: '', city: '' });
  });
});

describe('独自ドメインの申請ミラー（customDomain）', () => {
  it('未設定は null で、既定値にも null が入る', () => {
    expect(parseSiteSettings(undefined).customDomain).toBeNull();
    expect(emptySiteSettings().customDomain).toBeNull();
    expect(normalizeSiteSettings({}).customDomain).toBeNull();
  });

  it('正規化して往復できる（ホスト名は小文字化される）', () => {
    const settings = normalizeSiteSettings({
      customDomain: { hostname: 'Hatsumode.Example.JP', status: 'pending' },
    });
    expect(settings.customDomain).toEqual({
      hostname: 'hatsumode.example.jp',
      status: 'pending',
    });
    expect(parseSiteSettings(settings)).toEqual(settings);
  });

  it('壊れたミラーは保存時に弾き、読み取り時は null に倒す', () => {
    expect(() =>
      normalizeSiteSettings({ customDomain: { hostname: 'nodot', status: 'pending' } }),
    ).toThrow();
    expect(() =>
      normalizeSiteSettings({ customDomain: { hostname: 'example.com', status: 'x' } }),
    ).toThrow();
    expect(
      parseSiteSettings({ customDomain: { hostname: 'nodot', status: 'pending' } })
        .customDomain,
    ).toBeNull();
    expect(
      parseSiteSettings({ customDomain: { hostname: 'example.com', status: 'x' } })
        .customDomain,
    ).toBeNull();
    expect(parseSiteSettings({ customDomain: 'example.com' }).customDomain).toBeNull();
  });
});
