// app/api/ai/v1/me/profile/route.test.ts
// 出店者・広告主の自分専用キーによるプロフィールAPI（LP風ページ分）:
// - GET は pageStyle・lpPage・lpMissing（LP必須の不足）を返す
// - PATCH は lpPage を検証して保存する（出店者も pageStyle を持てる）
// - pageStyle を 'lp' にするとき、必須スロットが不足していれば
//   400 で何も保存しない（同じリクエストの lpPage / company は
//   変更後の状態として判定に数える）
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  getExhibitor: vi.fn(),
  updateExhibitorProfile: vi.fn(),
  updateExhibitorIntroSections: vi.fn(),
  updateExhibitorChatComment: vi.fn(),
  updateExhibitorCompany: vi.fn(),
  updateExhibitorLpPage: vi.fn(),
  updateAdvertiserPageStyle: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  normalizeAdvertiserPageStyle: (input: unknown) => {
    if (input === 'basic' || input === 'lp') return input;
    throw new Error('ページの形の指定が不正です');
  },
  normalizeExhibitorProfileInput: (input: {
    description?: unknown;
    imageUrl?: unknown;
  }) => ({
    description:
      typeof input.description === 'string' ? input.description.trim() : '',
    imageUrl:
      typeof input.imageUrl === 'string' && input.imageUrl
        ? input.imageUrl
        : null,
  }),
  normalizeIntroSectionsInput: (input: unknown) => {
    if (!Array.isArray(input)) throw new Error('紹介セクションの形式が不正です');
    return input;
  },
  normalizeExhibitorChatComment: (input: unknown) =>
    typeof input === 'string' ? input.trim() : '',
  mergeExhibitorCompanyInput: (
    current: Record<string, unknown>,
    raw: Record<string, unknown>,
  ) => ({ ...current, ...raw }),
  updateExhibitorProfile: mocks.updateExhibitorProfile,
  updateExhibitorIntroSections: mocks.updateExhibitorIntroSections,
  updateExhibitorChatComment: mocks.updateExhibitorChatComment,
  updateExhibitorCompany: mocks.updateExhibitorCompany,
  updateExhibitorLpPage: mocks.updateExhibitorLpPage,
  updateAdvertiserPageStyle: mocks.updateAdvertiserPageStyle,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, PATCH } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

const FULL_SHOP_LP = {
  catchCopy: '焼きたて熱々',
  shop: {
    menuItems: [{ name: 'たこ焼き8個', price: 600, couponPrice: 500 }],
    shopInfo: { hours: '9:00〜17:00', location: '境内・屋台エリア3番' },
  },
};

// 保存のたびに変わる出店者ドキュメント（モックの実体）
let exhibitor: Record<string, unknown>;

function guard(kind: 'shop' | 'advertiser') {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: { id: EVENT_ID, name: 'テスト神社 初詣' },
    exhibitor,
  };
}

function patchRequest(body: unknown) {
  return new Request('http://localhost/api/ai/v1/me/profile', {
    method: 'PATCH',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  exhibitor = {
    id: EXHIBITOR_ID,
    kind: 'shop',
    name: 'たこ焼き八福',
    description: '紹介文',
    imageUrl: null,
    chatComment: '',
    introSections: [],
    company: { overview: '', address: null, url: null, email: null, phone: null },
    pageStyle: 'basic',
    lpPage: null,
  };
  mocks.requireExhibitorAiKey.mockImplementation(async () => guard('shop'));
  mocks.getExhibitor.mockImplementation(async () => exhibitor);
  mocks.updateExhibitorLpPage.mockImplementation(
    async (_eventId: string, _id: string, lpPage: unknown) => {
      exhibitor = { ...exhibitor, lpPage };
    },
  );
  mocks.updateAdvertiserPageStyle.mockImplementation(
    async (_eventId: string, _id: string, pageStyle: string) => {
      exhibitor = { ...exhibitor, pageStyle };
    },
  );
  mocks.updateExhibitorCompany.mockImplementation(
    async (_eventId: string, _id: string, company: unknown) => {
      exhibitor = { ...exhibitor, company };
    },
  );
  mocks.updateExhibitorProfile.mockResolvedValue(undefined);
  mocks.updateExhibitorIntroSections.mockResolvedValue(undefined);
  mocks.updateExhibitorChatComment.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/me/profile', () => {
  it('出店者にも pageStyle・lpPage・lpMissing が返る', async () => {
    const res = await GET(
      new Request('http://localhost/api/ai/v1/me/profile', {
        headers: { 'X-AI-Key': 'secret' },
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      profile: { pageStyle: string; lpPage: unknown; lpMissing: string[] };
    };
    expect(json.profile.pageStyle).toBe('basic');
    expect(json.profile.lpPage).toBeNull();
    expect(json.profile.lpMissing).toEqual([
      'キャッチコピー',
      'メニュー・価格',
      '営業時間',
      '出店場所',
    ]);
  });
});

describe('PATCH /api/ai/v1/me/profile（LPページ）', () => {
  it('lpPage を検証して保存し、不足が lpMissing に残る', async () => {
    const res = await PATCH(
      patchRequest({
        lpPage: {
          catchCopy: '焼きたて熱々',
          shop: { menuItems: [{ name: 'たこ焼き8個', price: 600 }] },
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.updateExhibitorLpPage).toHaveBeenCalledTimes(1);
    expect(mocks.updateExhibitorLpPage).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      expect.objectContaining({
        catchCopy: '焼きたて熱々',
        shop: expect.objectContaining({
          menuItems: [expect.objectContaining({ name: 'たこ焼き8個', price: 600 })],
        }),
      }),
    );
    const json = (await res.json()) as {
      profile: { lpMissing: string[] };
      summary: string;
    };
    expect(json.profile.lpMissing).toEqual(['営業時間', '出店場所']);
    expect(json.summary).toContain('LPページ');
  });

  it('必須スロット不足のまま pageStyle を lp にすると 400 で何も保存しない', async () => {
    const res = await PATCH(patchRequest({ pageStyle: 'lp' }));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string; lpMissing: string[] };
    expect(json.lpMissing).toContain('キャッチコピー');
    expect(json.error).toContain('必須項目が不足しています');
    expect(mocks.updateAdvertiserPageStyle).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorLpPage).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('lpPage と pageStyle を同時に送れば変更後の状態で判定して通る', async () => {
    const res = await PATCH(
      patchRequest({ lpPage: FULL_SHOP_LP, pageStyle: 'lp' }),
    );
    expect(res.status).toBe(200);
    expect(mocks.updateExhibitorLpPage).toHaveBeenCalledTimes(1);
    expect(mocks.updateAdvertiserPageStyle).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'lp',
    );
    const json = (await res.json()) as {
      profile: { pageStyle: string; lpMissing: string[] };
    };
    expect(json.profile.pageStyle).toBe('lp');
    expect(json.profile.lpMissing).toEqual([]);
  });

  it('LP化済みの状態で必須を欠く lpPage への差し替えは 400', async () => {
    exhibitor = {
      ...exhibitor,
      pageStyle: 'lp',
      lpPage: {
        catchCopy: '焼きたて熱々',
        shop: {
          sellingPoints: [],
          menuItems: [
            { name: 'たこ焼き8個', description: '', price: 600, couponPrice: null, imageUrl: null, badge: '' },
          ],
          story: null,
          galleryImages: [],
          shopInfo: { hours: '9:00〜17:00', location: '境内', access: '', payment: '', period: '' },
        },
        advertiser: null,
      },
    };
    const res = await PATCH(
      patchRequest({ lpPage: { catchCopy: 'キャッチだけ' } }),
    );
    expect(res.status).toBe(400);
    expect(mocks.updateExhibitorLpPage).not.toHaveBeenCalled();
  });

  it('出店者も pageStyle を変更できる（basic のままなら必須不足でも可）', async () => {
    const res = await PATCH(patchRequest({ pageStyle: 'basic' }));
    expect(res.status).toBe(200);
    expect(mocks.updateAdvertiserPageStyle).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'basic',
    );
  });

  it('不正な価格の lpPage は 400 で保存しない', async () => {
    const res = await PATCH(
      patchRequest({
        lpPage: {
          shop: { menuItems: [{ name: '商品', price: 500, couponPrice: 600 }] },
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(mocks.updateExhibitorLpPage).not.toHaveBeenCalled();
  });

  it('広告主は同じリクエストの company でアクセス・問い合わせ先を満たせる', async () => {
    exhibitor = { ...exhibitor, kind: 'advertiser', name: 'ゆの里' };
    mocks.requireExhibitorAiKey.mockImplementation(async () =>
      guard('advertiser'),
    );
    const res = await PATCH(
      patchRequest({
        lpPage: {
          catchCopy: '参拝の帰り道に',
          advertiser: {
            benefits: [{ title: '源泉かけ流し', dataTags: ['泉温42℃'] }],
            plans: [{ name: '日帰り入浴', price: 1000 }],
          },
        },
        company: { address: '飯能市…', phone: '042-000-0000' },
        pageStyle: 'lp',
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.updateAdvertiserPageStyle).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'lp',
    );
  });

  it('変更項目が無ければ 400（lpPage を含む案内）', async () => {
    const res = await PATCH(patchRequest({}));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain('lpPage');
  });
});
