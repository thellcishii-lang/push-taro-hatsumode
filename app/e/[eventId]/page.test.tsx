// @vitest-environment jsdom
// 参拝者トップ画面（app/e/[eventId]/page.tsx）のテスト。
// 次の2つの E2E 対応（2026-12-07）を合わせて確認する:
// A. 登録完了表示（PR #85）:
//    1. 「登録が完了しました」に付く登録情報の扱いの説明は、常時表示せず
//       ボタンで開いたときだけ出す。
//    2. リセット・消去の説明は1か所に統一し、主催者のリセット設定
//       （full-daily / keep-phones / none）に連動した文言だけを出す。
//    3. 登録まわりの文言から電話番号への言及を無くす（端末認証のみで
//       電話番号は集めていないため）。
// B. 入口タイル（PR #86）:
//    「特設サイトを見る」と「チャット」の入口は縦積みの大きなボタン
//    ではなく、消込画面の入口と同じ2列タイルで並べる。チャットタイル
//    には未読バッジ（右上角）と SNS・お題のチップを引き続き出す。
//    片方だけのときはタイルが幅いっぱいになる。
// C. タイル完成形（2026-12-09）:
//    条件で出るもの（案内PDF・主催者リンク・広告・ガチャ・入場用QR）も
//    同じタイル列に入れ、全タイルの高さを 112px に固定する。ガチャと
//    入場用QRは常時表示をやめてタイルの展開先に移す。元日の羊の挨拶は
//    イベント名タブとタイル列の間に inline で出す。
//    あわせて、PR #100 のマージで巻き戻っていた PR #99 のアコーディオン
//    式タイル（同時に開けるのは1つ・開いたタイルの濃色化・中身への
//    スクロール・頭の閉じるボタン）を復元した状態で確認する。
// D. イベント名タブのボタン化（2026-12-09 追加E2E）:
//    特設サイトへの入口はタイル列からイベント名タブ（帯）自体の
//    ボタンに移し、特設サイトタイルは廃止した（残りのタイルは
//    チャット先頭で相対順そのまま、最大12タイル）。帯がボタンに
//    なるのは特設サイトが有効なイベントだけで、無効なら今まで
//    どおりの帯のまま。あわせて、チャットタイルの SNS・お題チップは
//    横一列に並べ、SNSチップの表記は短い「SNS」にした（縦積みだと
//    お題チップがタイルの下端からはみ出していた）。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UI_TEXT } from '@/lib/ui-text';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

// テストごとにイベントのリセット設定を差し替えるための共有ホルダ
const eventState = vi.hoisted(() => ({
  resetMode: 'full-daily' as 'full-daily' | 'keep-phones' | 'none',
}));

// テストごとに差し替える公開イベントとチャット集計の応答
const fixture = vi.hoisted(() => ({
  siteEnabled: true,
  chatVisible: true,
  themeEnabled: true,
  snsEnabled: true,
  totalUnread: 0,
  omikujiEnabled: false,
  gachaEnabled: false,
  admissionQrEnabled: false,
  appIconUrl: null as string | null,
  pushOffCalls: 0,
  bandDisplayName: null as string | null,
  notices: [] as unknown[],
  claims: [] as unknown[],
  coupons: [] as unknown[],
  scheduleEntries: [] as unknown[],
  pdfs: [] as unknown[],
  links: [] as unknown[],
  ads: [] as unknown[],
}));

// 元日の羊の挨拶を出すかどうか（テストごとに差し替える）
const sheepState = vi.hoisted(() => ({ show: false }));

const fakeUser = {
  uid: 'visitor-uid-1',
  getIdToken: async () => 'test-token',
};

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({
  auth: {},
  requestFCMToken: async () => null,
}));

vi.mock('@/lib/visitor-session', () => ({
  ensureVisitorUser: async () => fakeUser,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
}));

vi.mock('@/components/OmikujiSection', () => ({
  OmikujiSection: () => null,
}));
vi.mock('@/components/GachaSection', async () => {
  const React = await import('react');
  return {
    GachaSection: () => React.createElement('div', null, 'ガチャの中身'),
  };
});
vi.mock('@/components/NewYearSheepGreeting', async () => {
  const React = await import('react');
  return {
    NewYearSheepGreeting: (props: { inline?: boolean }) =>
      React.createElement(
        'div',
        { 'data-inline': String(Boolean(props.inline)) },
        '羊の挨拶',
      ),
  };
});
vi.mock('@/lib/new-year-greeting', () => ({
  shouldShowNewYearGreeting: () => sheepState.show,
  newYearGreetingStorageKey: (year: number) => `sheep-${year}`,
}));
vi.mock('@/components/VisitorSchedule', () => ({
  VisitorSchedule: () => null,
}));
vi.mock('@/components/SiteViewer', async () => {
  const React = await import('react');
  return {
    SiteViewer: () => React.createElement('div', null, '特設サイトビューア'),
  };
});
vi.mock('qrcode.react', () => ({
  QRCodeSVG: () => null,
}));
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    async start() {}
    async stop() {}
    async clear() {}
  },
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  // 言語切り替えテストが localStorage に残した選択を引き継がない
  window.localStorage.clear();
  // ポータル入口のテストが残したセッション印と URL を引き継がない
  window.sessionStorage.clear();
  window.history.replaceState(null, '', `/e/${EVENT_ID}`);
  eventState.resetMode = 'full-daily';
  fixture.siteEnabled = true;
  fixture.chatVisible = true;
  fixture.themeEnabled = true;
  fixture.snsEnabled = true;
  fixture.totalUnread = 0;
  fixture.omikujiEnabled = false;
  fixture.gachaEnabled = false;
  fixture.admissionQrEnabled = false;
  fixture.appIconUrl = null;
  fixture.pushOffCalls = 0;
  fixture.bandDisplayName = null;
  fixture.notices = [];
  fixture.claims = [];
  fixture.coupons = [];
  fixture.scheduleEntries = [];
  fixture.pdfs = [];
  fixture.links = [];
  fixture.ads = [];
  sheepState.show = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/registration-status')) {
        return jsonResponse({ registered: true, memberId: 'member-1' });
      }
      if (url.includes('/api/portal/add')) {
        return jsonResponse({ registered: true, added: false, memberId: 'member-1' });
      }
      if (url.includes('/notifications/off')) {
        fixture.pushOffCalls += 1;
        return jsonResponse({ ok: true, pushEnabled: false });
      }
      if (url.includes('info-pdfs')) {
        return jsonResponse({ pdfs: fixture.pdfs });
      }
      if (url.includes('/ads/public')) {
        return jsonResponse({ ads: fixture.ads });
      }
      if (url.includes('/admission-qr')) {
        return jsonResponse({ stored: false, content: null });
      }
      if (url.includes('schedule/public')) {
        return jsonResponse({ entries: fixture.scheduleEntries });
      }
      if (url.includes('coupons/public')) {
        return jsonResponse({ coupons: fixture.coupons });
      }
      if (url.includes('/my-claims')) {
        return jsonResponse({ claims: fixture.claims });
      }
      if (url.includes('/notices')) {
        return jsonResponse({ notices: fixture.notices });
      }
      if (url.includes('/public')) {
        return jsonResponse({
          event: {
            name: 'テスト神社',
            startDate: '2026-12-04',
            endDate: '2027-01-10',
            status: 'live',
            resetMode: eventState.resetMode,
            defaultLocale: 'ja',
            admissionQrEnabled: fixture.admissionQrEnabled,
            appIconUrl: fixture.appIconUrl,
            bandDisplayName: fixture.bandDisplayName,
            omikujiEnabled: fixture.omikujiEnabled,
            gachaEnabled: fixture.gachaEnabled,
            links: fixture.links,
            siteEnabled: fixture.siteEnabled,
            siteTheme: { enabled: fixture.themeEnabled, title: '今年の抱負' },
            siteChat: { visible: fixture.chatVisible },
          },
        });
      }
      if (url.includes('/chat')) {
        return jsonResponse({
          totalUnread: fixture.totalUnread,
          social: { enabled: fixture.snsEnabled },
        });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: VisitorTopPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<VisitorTopPage />);
  });
  // イベント取得 → 登録状態確認 → 完了フェーズ／チャット集計まで
  // 非同期に進めるため、数回フラッシュして描画を落ち着かせる
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return { container, root };
}

function findToggle(container: HTMLElement): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const toggle = buttons.find((b) =>
    (b.textContent ?? '').includes('登録情報の扱いについて'),
  );
  expect(toggle, '開閉ボタンがある').toBeTruthy();
  return toggle as HTMLButtonElement;
}

async function openInfo(container: HTMLElement) {
  const toggle = findToggle(container);
  await act(async () => {
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('参拝者登録画面の完了表示', () => {
  it('full-daily: 説明はボタンで開くまで出ず、開くと記録リセットと通知保持の文言が出る', async () => {
    eventState.resetMode = 'full-daily';
    const { container, root } = await renderPage();
    expect(container.textContent).toContain('登録が完了しました');
    // 閉じている間はリセットの説明は出ない
    expect(container.textContent).not.toContain('来場とクーポンの記録は毎日リセットされます');
    // 重複していた設定無関係の毎日リセット説明は、開いても出ない
    expect(container.textContent).not.toContain('通知登録は毎日リセットされます');
    await openInfo(container);
    expect(container.textContent).toContain('来場とクーポンの記録は毎日リセットされます');
    // 通知の登録は日次リセットで消えない
    expect(container.textContent).toContain('通知の登録はイベント期間中保持され');
    expect(container.textContent).not.toContain('通知登録は毎日リセットされます');
    expect(container.textContent).not.toContain('電話番号');
    await act(async () => root.unmount());
  });

  it('keep-phones: 開くと保持の文言が出て、毎日の消去文言は出ない', async () => {
    eventState.resetMode = 'keep-phones';
    const { container, root } = await renderPage();
    await openInfo(container);
    expect(container.textContent).toContain('会期中保持され');
    expect(container.textContent).not.toContain('来場とクーポンの記録は毎日リセットされます');
    expect(container.textContent).not.toContain('電話番号');
    await act(async () => root.unmount());
  });

  it('none: 開くと保持の文言が出て、消去の主張は出ない', async () => {
    eventState.resetMode = 'none';
    const { container, root } = await renderPage();
    await openInfo(container);
    expect(container.textContent).toContain(
      '登録情報はイベント期間中そのまま保持されます',
    );
    expect(container.textContent).not.toContain('消去');
    await act(async () => root.unmount());
  });
});

describe('登録まわりの文言に電話番号への言及が無い', () => {
  const registrationKeys = [
    'registerIntro',
    'doneTitle',
    'doneInfoToggle',
    'keepPhonesNote',
    'fullDailyNote',
    'noResetNote',
  ] as const;
  const phonePatterns = [/電話番号/, /电话号码/, /전화번호/, /phone/i];

  it('登録画面で使うキーの全言語に電話番号の文言が無い', () => {
    for (const key of registrationKeys) {
      const entry = UI_TEXT[key] as Record<string, string>;
      for (const [locale, text] of Object.entries(entry)) {
        for (const pattern of phonePatterns) {
          expect(text, `${key}.${locale}`).not.toMatch(pattern);
        }
      }
    }
  });

  it('削除した dailyResetNote キーは辞書に残っていない', () => {
    expect(UI_TEXT).not.toHaveProperty('dailyResetNote');
  });
});

function tileRow(container: HTMLElement) {
  // タイル列の場所は、常時出る「言語」タイルの親で特定する
  // （特設サイトタイルは廃止され、入口はイベント名タブに移った）。
  const languageTile = Array.from(
    container.querySelectorAll('button, a'),
  ).find((el) => el.textContent?.includes('言語'));
  return languageTile?.parentElement ?? null;
}

function eventBand(container: HTMLElement) {
  // 帯の中身は表示名（主見出し）＋開催期間（小さい行）。開催期間の行から辿る
  const period = Array.from(container.querySelectorAll('p')).find(
    (p) => p.textContent?.includes('開催期間'),
  );
  expect(period, '開催期間の行がある').toBeTruthy();
  return period!.parentElement as HTMLElement;
}

describe('参拝者トップの入口タイル', () => {
  it('イベント名タブが特設サイトへのボタンになり、タイル列の先頭はチャットになる', async () => {
    fixture.totalUnread = 3;
    const { container, root } = await renderPage();

    // 特設サイトタイルはタイル列に無い
    const row = tileRow(container);
    expect(row).not.toBeNull();
    expect(row!.style.display).toBe('grid');
    expect(row!.style.gridTemplateColumns).toBe('1fr 1fr');
    const tiles = Array.from(row!.children);
    expect(
      tiles.some((el) => el.textContent?.includes('特設サイトを見る')),
    ).toBe(false);

    // 代わりにイベント名タブ（帯）がボタンになっていて、ヒント行が出る
    const band = eventBand(container);
    expect(band.getAttribute('role')).toBe('button');
    expect(band.textContent).toContain('特設サイトを見る');

    // 帯を押すと特設サイトビューアが開く
    expect(container.textContent).not.toContain('特設サイトビューア');
    await act(async () => {
      band.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('特設サイトビューア');

    // タイル列の先頭はチャットタイル
    const chatTile = container.querySelector(
      `a[href="/e/${EVENT_ID}/chat"]`,
    ) as HTMLElement;
    expect(chatTile).not.toBeNull();
    expect(chatTile.parentElement).toBe(row);
    expect(tiles[0]).toBe(chatTile);
    expect(chatTile.textContent).toContain('チャット');
    // タイルは角丸の四角（消込画面の入口タイルと同じ見た目）
    expect(chatTile.style.borderRadius).toBe('16px');
    // 未読バッジはタイルの右上角に出る
    const badge = Array.from(chatTile.querySelectorAll('span')).find(
      (el) => el.textContent === '3',
    );
    expect(badge).toBeTruthy();
    expect(badge!.style.position).toBe('absolute');
    // SNS・お題のチップが横一列に並ぶ（SNSの表記は短い「SNS」）
    const leafSpans = Array.from(chatTile.querySelectorAll('span')).filter(
      (el) => el.querySelector('span') === null,
    );
    const snsChip = leafSpans.find((el) => el.textContent?.includes('SNS'));
    const themeChip = leafSpans.find((el) => el.textContent?.includes('お題'));
    expect(snsChip).toBeTruthy();
    expect(themeChip).toBeTruthy();
    expect(snsChip!.textContent).not.toContain('SNS投稿');
    const chipRow = snsChip!.parentElement as HTMLElement;
    expect(themeChip!.parentElement).toBe(chipRow);
    expect(chipRow.style.flexWrap).toBe('nowrap');

    await act(async () => root.unmount());
  });

  it('特設サイトが無効なら、帯はボタンにならず、チャットと言語の2タイルが2列で並ぶ', async () => {
    fixture.siteEnabled = false;
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('特設サイトを見る');
    // 帯はボタンではなく、今までどおりの header のまま
    const band = eventBand(container);
    expect(band.tagName).toBe('HEADER');
    expect(band.getAttribute('role')).toBeNull();
    const chatTile = container.querySelector(
      `a[href="/e/${EVENT_ID}/chat"]`,
    ) as HTMLElement;
    expect(chatTile).not.toBeNull();
    const row = chatTile.parentElement as HTMLElement;
    expect(row.style.display).toBe('grid');
    expect(row.style.gridTemplateColumns).toBe('1fr 1fr');
    // 言語タイルも同じ列に並ぶ（既定は閉じた状態で、言語ピルは出ない）
    const languageTile = Array.from(row.children).find((el) =>
      el.textContent?.includes('言語'),
    );
    expect(languageTile).toBeTruthy();
    expect(container.textContent).not.toContain('中文');

    await act(async () => root.unmount());
  });

  it('SNS・お題が無効で未読も無ければ、チップもバッジも出ない', async () => {
    fixture.snsEnabled = false;
    fixture.themeEnabled = false;
    fixture.totalUnread = 0;
    const { container, root } = await renderPage();

    const chatTile = container.querySelector(
      `a[href="/e/${EVENT_ID}/chat"]`,
    ) as HTMLElement;
    expect(chatTile).not.toBeNull();
    expect(chatTile.textContent).toContain('チャット');
    expect(chatTile.textContent).not.toContain('SNS投稿');
    expect(chatTile.textContent).not.toContain('お題');

    await act(async () => root.unmount());
  });
});

describe('参拝者トップのセクションタイル', () => {
  function seedSections() {
    fixture.claims = [1, 2].map((n) => ({
      claimId: `claim-${n}`,
      couponId: `coupon-${n}`,
      title: `取得クーポン${n}`,
      exhibitorName: `出店者${n}`,
      status: 'claimed',
    }));
    fixture.coupons = [1, 2].map((n) => ({
      id: `coupon-${n}`,
      title: `カタログクーポン${n}`,
      description: '説明',
      exhibitorName: `出店者${n}`,
      exhibitorId: `exhibitor-${n}`,
      keywords: [],
      imageUrl: null,
    }));
    fixture.notices = [1, 2, 3, 4, 5].map((n) => ({
      id: `notice-${n}`,
      title: `告知文${n}`,
      body: `本文${n}`,
      sentAt: '2026-12-08T10:00:00+09:00',
      attachment: null,
    }));
    fixture.scheduleEntries = [
      {
        id: 'schedule-1',
        title: '歳旦祭',
        date: '2027-01-01',
        startTime: '00:00',
        endTime: '',
        place: '',
        note: '',
      },
    ];
  }

  function findTile(container: HTMLElement, label: string) {
    const row = tileRow(container);
    expect(row).not.toBeNull();
    const tile = Array.from(row!.children).find((el) =>
      el.textContent?.includes(label),
    ) as HTMLElement | undefined;
    expect(tile, `タイル「${label}」がある`).toBeTruthy();
    return tile as HTMLElement;
  }

  async function click(el: HTMLElement) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }

  it('タイルは チャット→取得済みクーポン→クーポンカタログ→お知らせ→行事予定→言語→引き継ぎ・連携 の順に並ぶ', async () => {
    seedSections();
    const { container, root } = await renderPage();

    const row = tileRow(container);
    expect(row).not.toBeNull();
    const labels = Array.from(row!.children).map((el) => el.textContent ?? '');
    const order = [
      'チャット',
      '取得済みクーポン',
      'クーポンカタログ',
      'お知らせ',
      '行事予定',
      '言語',
      '引き継ぎ・連携',
    ];
    let lastIndex = -1;
    for (const label of order) {
      const idx = labels.findIndex((t) => t.includes(label));
      expect(idx, `タイル「${label}」がある`).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }
    // セクションタイルは入口タイルと同じ角丸16px
    const noticesTile = findTile(container, 'お知らせ');
    expect(noticesTile.style.borderRadius).toBe('16px');

    await act(async () => root.unmount());
  });

  it('既定では中身が出ず、お知らせタイルを押すと全件出て、もう一度押すと閉じる', async () => {
    seedSections();
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('告知文5');
    expect(container.textContent).not.toContain('取得クーポン1');
    expect(container.textContent).not.toContain('出店者1');

    await click(findTile(container, 'お知らせ'));
    for (const n of [1, 2, 3, 4, 5]) {
      expect(container.textContent).toContain(`告知文${n}`);
    }
    // 他のセクションは開かない
    expect(container.textContent).not.toContain('取得クーポン1');

    await click(findTile(container, 'お知らせ'));
    expect(container.textContent).not.toContain('告知文5');

    await act(async () => root.unmount());
  });

  it('取得済みクーポンとカタログのタイルも押すと中身が展開する', async () => {
    seedSections();
    const { container, root } = await renderPage();

    await click(findTile(container, '取得済みクーポン'));
    expect(container.textContent).toContain('取得クーポン1');
    expect(container.textContent).toContain('取得クーポン2');

    await click(findTile(container, 'クーポンカタログ'));
    expect(container.textContent).toContain('出店者1');
    expect(container.textContent).toContain('出店者2');
    // アコーディオン式: 別のタイルを開くと、先に開いていた方は閉じる
    expect(container.textContent).not.toContain('取得クーポン1');
    expect(
      findTile(container, '取得済みクーポン').getAttribute('aria-expanded'),
    ).toBe('false');

    await act(async () => root.unmount());
  });

  it('開いたタイルは濃く沈んで白文字になり、開くと中身へスクロールする', async () => {
    seedSections();
    const scrollSpy = vi.fn();
    const proto = window.HTMLElement.prototype as unknown as {
      scrollIntoView?: unknown;
    };
    const originalScroll = proto.scrollIntoView;
    proto.scrollIntoView = scrollSpy;
    try {
      const { container, root } = await renderPage();

      const tile = findTile(container, 'お知らせ');
      const closedBackground = tile.style.background;
      // 閉じているタイルは薄い地＋ブランド色の文字（読める組み合わせ）
      expect(tile.style.color).toBe('rgb(179, 53, 43)');
      expect(tile.style.boxShadow).toContain('inset');

      await click(tile);
      // 開いた中身の頭へスクロールする
      expect(scrollSpy).toHaveBeenCalled();

      const opened = findTile(container, 'お知らせ');
      // 開いたタイルは濃くなり、白文字で、少し沈む（押し込み表現）
      expect(opened.style.background).not.toBe(closedBackground);
      expect(opened.style.background).toContain('#B3352B');
      expect(opened.style.color).toBe('rgb(255, 255, 255)');
      expect(opened.style.transform).toBe('translateY(1px)');
      expect(opened.style.boxShadow).toContain('inset');

      await act(async () => root.unmount());
    } finally {
      proto.scrollIntoView = originalScroll;
    }
  });

  it('中身の頭にある閉じるボタンでも閉じられる', async () => {
    seedSections();
    const { container, root } = await renderPage();

    await click(findTile(container, 'お知らせ'));
    expect(container.textContent).toContain('告知文5');

    const closeButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('✕'),
    );
    expect(closeButton, '中身の頭に閉じるボタンがある').toBeTruthy();
    await click(closeButton as HTMLElement);

    expect(container.textContent).not.toContain('告知文5');
    expect(findTile(container, 'お知らせ').getAttribute('aria-expanded')).toBe(
      'false',
    );

    await act(async () => root.unmount());
  });

  it('イベント名は最上部のブランド行に出て、帯は表示名（未設定ならイベント名）が主見出しで、アイコンの色（#ff6b6b）の地に浮いている', async () => {
    const { container, root } = await renderPage();

    // イベント名は最上部のブランド行に出る
    const nameEl = Array.from(container.querySelectorAll('p')).find(
      (p) => p.textContent === 'テスト神社',
    );
    expect(nameEl, 'ブランド行にイベント名がある').toBeTruthy();
    const band = eventBand(container);
    // 表示名が未設定なら、帯の主見出しはイベント名
    const bandTitle = band.querySelector('h1');
    expect(bandTitle?.textContent).toBe('テスト神社');
    expect(band.textContent).toContain('開催期間');
    expect(band.style.background).toContain('#ff6b6b');
    // タイルと同じく浮かせる（外側の影＋内側のハイライト）
    expect(band.style.boxShadow).toContain('inset');
    expect(band.style.boxShadow).toContain('0 8px 20px');

    await act(async () => root.unmount());
  });

  it('表示名が設定されていると、帯の主見出しはその表示名になり、ブランド行はイベント名のまま', async () => {
    fixture.bandDisplayName = '今年もよろしくお願いします';
    const { container, root } = await renderPage();

    const band = eventBand(container);
    const bandTitle = band.querySelector('h1');
    expect(bandTitle?.textContent).toBe('今年もよろしくお願いします');
    expect(band.textContent).toContain('開催期間');
    // ブランド行は表示名ではなくイベント名のまま
    const nameEl = Array.from(container.querySelectorAll('p')).find(
      (p) => p.textContent === 'テスト神社',
    );
    expect(nameEl, 'ブランド行にイベント名がある').toBeTruthy();

    await act(async () => root.unmount());
  });

  it('言語タイルを押すと言語ピルが出て、選ぶと切り替わる', async () => {
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('中文');
    await click(findTile(container, '言語'));
    const zhPill = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '中文',
    );
    expect(zhPill).toBeTruthy();
    await click(zhPill as HTMLElement);
    // 切り替え後は中文ピルが選択状態になる（今までの切り替えの仕組み）
    const zhPillAfter = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '中文',
    );
    expect(zhPillAfter?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => root.unmount());
  });

  it('引き継ぎ・連携は言語タイルとは別で、押すと連携カードとポータル入口が出る', async () => {
    const { container, root } = await renderPage();

    // 上部の「連携」ピルは無い（ポータル入口は引き継ぎ・連携の中へ移した）
    const portalPill = Array.from(container.querySelectorAll('a')).find(
      (a) => a.textContent === '連携',
    );
    expect(portalPill).toBeFalsy();

    // 言語タイルを開いても連携カードは出ない
    await click(findTile(container, '言語'));
    expect(container.querySelector('[role="switch"]')).toBeNull();

    // 引き継ぎ・連携タイルを開くとカードとポータル入口が出る
    await click(findTile(container, '引き継ぎ・連携'));
    expect(container.querySelector('[role="switch"]')).not.toBeNull();
    const portalEntries = Array.from(container.querySelectorAll('a')).filter(
      (a) => a.textContent === 'マイポータルに追加',
    );
    // 入口は1つだけ（画面側とカード側で重なっていた分を一本化した）
    expect(portalEntries).toHaveLength(1);
    const aboutButton = Array.from(container.querySelectorAll('button')).find(
      (b) => (b.textContent || '').includes('共通ポータルとは？'),
    );
    expect(aboutButton).toBeTruthy();

    await act(async () => root.unmount());
  });

  it('おみくじが有効ならタイルが出て、押すと開閉する', async () => {
    fixture.omikujiEnabled = true;
    const { container, root } = await renderPage();

    const tile = findTile(container, 'おみくじ');
    expect(tile.getAttribute('aria-expanded')).toBe('false');
    await click(tile);
    expect(tile.getAttribute('aria-expanded')).toBe('true');

    await act(async () => root.unmount());
  });
});

describe('参拝者トップの条件タイル（タイル完成形）', () => {
  function seedAll() {
    fixture.claims = [
      {
        claimId: 'claim-1',
        couponId: 'coupon-1',
        title: '取得クーポン1',
        exhibitorName: '出店者1',
        status: 'claimed',
      },
    ];
    fixture.coupons = [
      {
        id: 'coupon-1',
        title: 'カタログクーポン1',
        description: '説明',
        exhibitorName: '出店者1',
        exhibitorId: 'exhibitor-1',
        keywords: [],
        imageUrl: null,
      },
    ];
    fixture.notices = [
      {
        id: 'notice-1',
        title: '告知文1',
        body: '本文1',
        sentAt: '2026-12-08T10:00:00+09:00',
        attachment: null,
      },
    ];
    fixture.scheduleEntries = [
      {
        id: 'schedule-1',
        title: '歳旦祭',
        date: '2027-01-01',
        startTime: '00:00',
        endTime: '',
        place: '',
        note: '',
      },
    ];
    fixture.omikujiEnabled = true;
    fixture.pdfs = [
      { id: 'pdf-1', title: '境内マップ', url: 'https://example.com/map.pdf' },
    ];
    fixture.links = [
      { title: '神社公式サイト', url: 'https://example.com/official' },
    ];
    fixture.ads = [{ id: 'ad-1' }];
    fixture.gachaEnabled = true;
    fixture.admissionQrEnabled = true;
  }

  function findTile(container: HTMLElement, label: string) {
    const row = tileRow(container);
    expect(row).not.toBeNull();
    const tile = Array.from(row!.children).find((el) =>
      el.textContent?.includes(label),
    ) as HTMLElement | undefined;
    expect(tile, `タイル「${label}」がある`).toBeTruthy();
    return tile as HTMLElement;
  }

  async function click(el: HTMLElement) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }

  it('条件が無ければ、案内PDF・関連リンク・広告・ガチャ・入場用QRのタイルは出ない', async () => {
    const { container, root } = await renderPage();
    const row = tileRow(container);
    expect(row).not.toBeNull();
    const labels = Array.from(row!.children).map((el) => el.textContent ?? '');
    for (const label of ['ご案内', '関連リンク', '広告', 'ガチャ', '入場用QR']) {
      expect(
        labels.some((t) => t.includes(label)),
        `タイル「${label}」は出ない`,
      ).toBe(false);
    }
    await act(async () => root.unmount());
  });

  it('条件が揃うと13タイルが決まった順序で並び、全タイルの高さが112pxでそろう', async () => {
    seedAll();
    const { container, root } = await renderPage();

    const row = tileRow(container);
    expect(row).not.toBeNull();
    const tiles = Array.from(row!.children) as HTMLElement[];
    expect(tiles.length).toBe(13);
    const order = [
      'チャット',
      'ご案内',
      '関連リンク',
      '広告',
      '取得済みクーポン',
      'クーポンカタログ',
      'お知らせ',
      '行事予定',
      'おみくじ',
      'ガチャ',
      '入場用QR',
      '言語',
      '引き継ぎ・連携',
    ];
    const labels = tiles.map((el) => el.textContent ?? '');
    let lastIndex = -1;
    for (const label of order) {
      const idx = labels.findIndex((t) => t.includes(label));
      expect(idx, `タイル「${label}」がある`).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }
    // 大きさの統一: 全タイルの高さが 112px に固定されている
    for (const tile of tiles) {
      expect(tile.style.height).toBe('112px');
    }

    await act(async () => root.unmount());
  });

  it('案内PDFタイルを押すとPDFへのリンクが出て、もう一度押すと閉じる', async () => {
    seedAll();
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('境内マップ');
    await click(findTile(container, 'ご案内'));
    const pdfLink = container.querySelector(
      'a[href="https://example.com/map.pdf"]',
    );
    expect(pdfLink).not.toBeNull();
    expect(pdfLink!.textContent).toContain('境内マップ');

    await click(findTile(container, 'ご案内'));
    expect(container.textContent).not.toContain('境内マップ');

    await act(async () => root.unmount());
  });

  it('関連リンクタイルを押すと主催者リンクが出る', async () => {
    seedAll();
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('神社公式サイト');
    await click(findTile(container, '関連リンク'));
    const link = container.querySelector(
      'a[href="https://example.com/official"]',
    );
    expect(link).not.toBeNull();
    expect(link!.textContent).toContain('神社公式サイト');

    await act(async () => root.unmount());
  });

  it('広告タイルは広告一覧への遷移タイルになる', async () => {
    seedAll();
    const { container, root } = await renderPage();

    const adsTile = findTile(container, '広告');
    expect(adsTile.tagName).toBe('A');
    expect(adsTile.getAttribute('href')).toBe(`/e/${EVENT_ID}/ads`);

    await act(async () => root.unmount());
  });

  it('ガチャは常時展開せず、タイルを押したときだけ中身が出る', async () => {
    seedAll();
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('ガチャの中身');
    await click(findTile(container, 'ガチャ'));
    expect(container.textContent).toContain('ガチャの中身');
    await click(findTile(container, 'ガチャ'));
    expect(container.textContent).not.toContain('ガチャの中身');

    await act(async () => root.unmount());
  });

  it('入場用QRは既定では出ず、タイルを押すとカード（登録ボタン）が出る', async () => {
    seedAll();
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('入場用QRを登録');
    const qrTile = findTile(container, '入場用QR');
    // タイルの補助行に保存状態（未登録）が出る
    expect(qrTile.textContent).toContain('未登録');
    await click(qrTile);
    expect(container.textContent).toContain('入場用QRを登録');

    await act(async () => root.unmount());
  });

  it('羊の挨拶はイベント名タブとタイル列の間に、inline で出る', async () => {
    sheepState.show = true;
    const { container, root } = await renderPage();

    const sheep = Array.from(container.querySelectorAll('div')).find(
      (el) => el.textContent === '羊の挨拶',
    );
    expect(sheep, '羊の挨拶が出る').toBeTruthy();
    expect(sheep!.getAttribute('data-inline')).toBe('true');

    const band = eventBand(container);
    const row = tileRow(container);
    expect(row).not.toBeNull();
    // 帯（イベント名タブ）の後、タイル列の前にある
    expect(
      band.compareDocumentPosition(sheep!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      sheep!.compareDocumentPosition(row!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await act(async () => root.unmount());
  });
});

describe('共通ポータルからの入口', () => {
  it('ポータルから開かれたら「マイポータルに戻る」が出て、トークンは URL から消える', async () => {
    window.history.replaceState(
      null,
      '',
      `/e/${EVENT_ID}?from=portal&portal_handoff=test-token`,
    );
    const { container, root } = await renderPage();
    const back = Array.from(container.querySelectorAll('a')).find((a) =>
      (a.textContent ?? '').includes('マイポータルに戻る'),
    );
    expect(back, '戻り導線がある').toBeTruthy();
    expect(back?.getAttribute('href')).toBe(
      'https://push-taro.com/api/portal/session?link_product=hatsumode&link_key=member-1',
    );
    expect(window.location.search).not.toContain('portal_handoff');
    await act(async () => root.unmount());
  });

  it('直接開いた場合は戻り導線が出ない', async () => {
    const { container, root } = await renderPage();
    expect(container.textContent).not.toContain('マイポータルに戻る');
    await act(async () => root.unmount());
  });
});

describe('ホーム画面アイコン（apple-touch-icon）', () => {
  function appleTouchIconLinks(): HTMLLinkElement[] {
    return Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="apple-touch-icon"]',
      ),
    );
  }

  it('アイコン未設定なら apple-touch-icon は差し込まれない', async () => {
    const { root } = await renderPage();
    expect(appleTouchIconLinks()).toEqual([]);
    await act(async () => root.unmount());
  });

  it('アイコン設定済みなら、画面上部のイベントアイコンもその画像になる', async () => {
    fixture.appIconUrl = 'https://example.com/custom-icon.png';
    const { container, root } = await renderPage();
    const headerIcon = container.querySelector(
      'img[src="https://example.com/custom-icon.png"]',
    );
    expect(headerIcon).toBeTruthy();
    await act(async () => root.unmount());
  });

  it('通知が有効ならオフにするボタンが出て、確認してオフにすると登録バナーに戻る', async () => {
    const click = async (el: Element) => {
      await act(async () => {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    };
    const { container, root } = await renderPage();
    const offButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '通知をオフにする',
    );
    expect(offButton).toBeTruthy();
    await click(offButton as Element);
    expect(container.textContent).toContain('通知をオフにしますか？');
    const yesButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'オフにする',
    );
    await click(yesButton as Element);
    expect(fixture.pushOffCalls).toBe(1);
    // オフ後は登録フェーズに戻り、再度オンにする入口が出る
    const registerButton = Array.from(container.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').includes('今すぐ有効化'),
    );
    expect(registerButton).toBeTruthy();
    await act(async () => root.unmount());
  });

  it('アイコン設定済みなら、その画像を指す apple-touch-icon が差し込まれ、片付けで外れる', async () => {
    fixture.appIconUrl = 'https://example.com/custom-icon.png';
    const { root } = await renderPage();
    const links = appleTouchIconLinks();
    expect(links.length).toBe(1);
    expect(links[0].getAttribute('href')).toBe(
      'https://example.com/custom-icon.png',
    );
    await act(async () => root.unmount());
    expect(appleTouchIconLinks()).toEqual([]);
  });
});
