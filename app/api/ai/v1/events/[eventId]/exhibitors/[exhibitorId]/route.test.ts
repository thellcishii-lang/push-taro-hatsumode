// app/api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]/route.test.ts
// AI編集の出店者1件の取得・変更・削除 API:
// - 認証で弾かれたら何もしない
// - 存在しない id は 404
// - 変更は送った項目だけ: 名前・メール・種類は管理画面と同じ編集処理、
//   プロフィールと ひとことは出店者ページ側の保存処理を通す
// - 削除は履歴ガード（409）をそのまま返し、成功時は履歴が残る
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class ExhibitorAccessError extends Error {
    readonly status: number;
    constructor(message: string, status = 400) {
      super(message);
      this.name = 'ExhibitorAccessError';
      this.status = status;
    }
  }
  return {
    requireAiEditKey: vi.fn(),
    getExhibitor: vi.fn(),
    updateExhibitorByOrganizer: vi.fn(),
    deleteExhibitorByOrganizer: vi.fn(),
    updateExhibitorProfile: vi.fn(),
    updateExhibitorChatComment: vi.fn(),
    updateExhibitorIntroSections: vi.fn(),
    updateExhibitorCompany: vi.fn(),
    updateExhibitorLpPage: vi.fn(),
    updateAdvertiserPageStyle: vi.fn(),
    recordAiEditLog: vi.fn(),
    ExhibitorAccessError,
  };
});

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  parseExhibitorKind: (value: unknown) =>
    value === 'advertiser' ? 'advertiser' : 'shop',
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
  normalizeExhibitorChatComment: (input: unknown) => {
    if (typeof input !== 'string') throw new Error('ひとことの形式が不正です');
    const comment = input.trim();
    if (comment.length > 60) {
      throw new Error('ひとことは60文字以内で入力してください');
    }
    return comment;
  },
  normalizeIntroSectionsInput: (input: unknown) => {
    if (!Array.isArray(input)) throw new Error('紹介セクションの形式が不正です');
    if (input.length > 2) throw new Error('紹介セクションは2段までです');
    return input;
  },
  normalizeAdvertiserPageStyle: (input: unknown) => {
    if (input === 'basic' || input === 'lp') return input;
    throw new Error('ページの形の指定が不正です');
  },
  mergeExhibitorCompanyInput: (
    current: Record<string, unknown>,
    raw: Record<string, unknown>,
  ) => ({ ...current, ...raw }),
  updateExhibitorIntroSections: mocks.updateExhibitorIntroSections,
  updateExhibitorProfile: mocks.updateExhibitorProfile,
  updateExhibitorChatComment: mocks.updateExhibitorChatComment,
  updateExhibitorCompany: mocks.updateExhibitorCompany,
  updateExhibitorLpPage: mocks.updateExhibitorLpPage,
  updateAdvertiserPageStyle: mocks.updateAdvertiserPageStyle,
}));
vi.mock('@/lib/exhibitor-access', () => ({
  ExhibitorAccessError: mocks.ExhibitorAccessError,
  updateExhibitorByOrganizer: mocks.updateExhibitorByOrganizer,
  deleteExhibitorByOrganizer: mocks.deleteExhibitorByOrganizer,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE, GET, PATCH } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

const EXHIBITOR = {
  id: EXHIBITOR_ID,
  kind: 'shop',
  name: 'test 屋台',
  description: '紹介文',
  chatComment: '',
  imageUrl: null,
  introSections: [],
  company: { overview: '', address: null, url: null, email: null, phone: null },
  pageStyle: 'basic',
  lpPage: null,
  email: 'exhibitor@example.com',
  hasAccessCode: true,
  lang: 'ja',
  billingSuspended: false,
};

function request(method: string, body?: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/exhibitors/${EXHIBITOR_ID}`,
    {
      method,
      headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, exhibitorId: EXHIBITOR_ID }),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, name: 'テスト神社 初詣', defaultLocale: 'ja' },
  });
  mocks.getExhibitor.mockResolvedValue(EXHIBITOR);
  mocks.updateExhibitorByOrganizer.mockResolvedValue({
    exhibitorId: EXHIBITOR_ID,
    email: EXHIBITOR.email,
  });
  mocks.deleteExhibitorByOrganizer.mockResolvedValue(undefined);
  mocks.updateExhibitorProfile.mockResolvedValue(undefined);
  mocks.updateExhibitorChatComment.mockResolvedValue(undefined);
  mocks.updateExhibitorIntroSections.mockResolvedValue(undefined);
  mocks.updateExhibitorCompany.mockResolvedValue(undefined);
  mocks.updateExhibitorLpPage.mockResolvedValue(undefined);
  mocks.updateAdvertiserPageStyle.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]', () => {
  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(401);
    expect(mocks.getExhibitor).not.toHaveBeenCalled();
  });

  it('存在しない id は 404', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(404);
  });

  it('出店者を返す', async () => {
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitor.id).toBe(EXHIBITOR_ID);
    expect(body.exhibitor.email).toBe(EXHIBITOR.email);
    // LP必須スロットの不足も一緒に出る
    expect(body.lpMissing).toContain('キャッチコピー');
  });
});

describe('PATCH /api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]', () => {
  it('存在しない id は 404 で、更新しない', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const response = await PATCH(request('PATCH', { name: '新しい名前' }), params);
    expect(response.status).toBe(404);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('名前だけの変更は、メール・種類を現在値で埋めて管理画面と同じ編集を通す', async () => {
    const response = await PATCH(request('PATCH', { name: '新しい名前' }), params);
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorByOrganizer).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
      name: '新しい名前',
      email: EXHIBITOR.email,
      kind: 'shop',
    });
    expect(mocks.updateExhibitorProfile).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorChatComment).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        action: 'update',
        target: `exhibitors/${EXHIBITOR_ID}`,
      }),
    );
  });

  it('プロフィールだけの変更は出店者ページ側の保存だけを通す', async () => {
    const response = await PATCH(
      request('PATCH', { description: '新しい紹介文' }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorProfile).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      { description: '新しい紹介文', imageUrl: null },
    );
  });

  it('紹介セクションだけの変更は紹介セクションの保存だけを通す', async () => {
    const sections = [
      { imageUrl: 'https://example.com/1.jpg', text: '一段目' },
      { imageUrl: null, text: '二段目' },
    ];
    const response = await PATCH(
      request('PATCH', { introSections: sections }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorProfile).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorIntroSections).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      sections,
    );
  });

  it('紹介セクションが3段以上なら 400 で保存しない', async () => {
    const response = await PATCH(
      request('PATCH', {
        introSections: [
          { imageUrl: null, text: 'a' },
          { imageUrl: null, text: 'b' },
          { imageUrl: null, text: 'c' },
        ],
      }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorIntroSections).not.toHaveBeenCalled();
  });

  it('ひとことは正規化して保存する', async () => {
    const response = await PATCH(
      request('PATCH', { chatComment: '  今年もよろしく  ' }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorChatComment).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      '今年もよろしく',
    );
  });

  it('LP必須スロット不足のまま pageStyle を lp にすると 400 で保存しない', async () => {
    const response = await PATCH(
      request('PATCH', { pageStyle: 'lp' }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.lpMissing).toContain('キャッチコピー');
    expect(mocks.updateAdvertiserPageStyle).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('lpPage と pageStyle を同時に送れば変更後の状態で判定して保存する', async () => {
    const response = await PATCH(
      request('PATCH', {
        lpPage: {
          catchCopy: '焼きたて熱々',
          shop: {
            menuItems: [{ name: 'たこ焼き8個', price: 600, couponPrice: 500 }],
            shopInfo: { hours: '9:00〜17:00', location: '境内・屋台エリア3番' },
          },
        },
        pageStyle: 'lp',
      }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorLpPage).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      expect.objectContaining({ catchCopy: '焼きたて熱々' }),
    );
    expect(mocks.updateAdvertiserPageStyle).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'lp',
    );
  });

  it('変更項目が無ければ 400 で、更新しない', async () => {
    const response = await PATCH(request('PATCH', {}), params);
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorProfile).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('メール重複は lib の 409 をそのまま返す', async () => {
    mocks.updateExhibitorByOrganizer.mockRejectedValue(
      new mocks.ExhibitorAccessError(
        'そのメールアドレスはこのイベントで既に登録されています',
        409,
      ),
    );
    const response = await PATCH(
      request('PATCH', { email: 'other@example.com' }),
      params,
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('既に登録されています');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]', () => {
  it('認証で弾かれたらそのエラーを返し、削除しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(request('DELETE'), params);
    expect(response.status).toBe(401);
    expect(mocks.deleteExhibitorByOrganizer).not.toHaveBeenCalled();
  });

  it('存在しない id は 404 で、削除しない', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const response = await DELETE(request('DELETE'), params);
    expect(response.status).toBe(404);
    expect(mocks.deleteExhibitorByOrganizer).not.toHaveBeenCalled();
  });

  it('履歴がある出店者は 409 で理由を返し、履歴を残さない', async () => {
    mocks.deleteExhibitorByOrganizer.mockRejectedValue(
      new mocks.ExhibitorAccessError(
        'この出店者にはクーポンが2件登録されているため削除できません',
        409,
      ),
    );
    const response = await DELETE(request('DELETE'), params);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('クーポンが2件登録されているため削除できません');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('削除でき、履歴が残る', async () => {
    const response = await DELETE(request('DELETE'), params);
    expect(response.status).toBe(200);
    expect(mocks.deleteExhibitorByOrganizer).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
    });
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.summary).toContain('出店者を削除しました');
    expect(body.summary).toContain('test 屋台');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        action: 'delete',
        target: `exhibitors/${EXHIBITOR_ID}`,
      }),
    );
  });
});
