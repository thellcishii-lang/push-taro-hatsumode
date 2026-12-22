// app/api/ai/v1/events/[eventId]/site-settings/route.test.ts
// AI編集のサイト設定 API:
// - 認証ガードで弾かれたらそのまま返し、保存しない
// - 正常時は管理画面と同じ検証を通して保存し、要約と履歴が残る
// - 検証エラーは 400 で文章の理由を返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  updateEvent: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));
vi.mock('@/lib/event-ai-edit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/event-ai-edit')>()),
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, PUT } from './route';
import { emptySiteSettings } from '@/lib/event-site';

const EVENT_ID = 'event-1';

function guardOk() {
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      siteEnabled: true,
      siteSettings: emptySiteSettings(),
      bandDisplayName: null,
    },
  });
}

function putRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/site-settings`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'secret' },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  guardOk();
});

describe('PUT /api/ai/v1/events/[eventId]/site-settings', () => {
  it('認証で弾かれたらそのエラーを返し、保存しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await PUT(putRequest({ siteSettings: emptySiteSettings() }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('正常時は保存し、要約を返して履歴を残す', async () => {
    const siteSettings = {
      ...emptySiteSettings(),
      themeColor: '#123abc',
      notices: [{ date: '2026-12-31', text: '元日は6時開門です' }],
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.themeColor).toBe('#123abc');
    expect(body.summary).toContain('テーマカラーを #123abc に変更しました');
    expect(body.summary).toContain('お知らせを 1 件に変更しました');
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ siteEnabled: true }),
    );
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        keyId: 'aikey_1',
        target: 'site-settings',
        summary: body.summary,
      }),
    );
  });

  it('SEO設定（seo）を読み書きできる', async () => {
    const siteSettings = {
      ...emptySiteSettings(),
      seo: { title: 'AIが書いたタイトル', description: null, keywords: '初詣' },
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.seo).toEqual({
      title: 'AIが書いたタイトル',
      description: null,
      keywords: '初詣',
    });
    expect(body.summary).toContain('SEO設定を変更しました');
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.siteSettings.seo.title).toBe('AIが書いたタイトル');
  });

  it('主催者ページの項目（organizerName 等）を読み書きできる', async () => {
    const siteSettings = {
      ...emptySiteSettings(),
      organizerName: '森里神社',
      organizerProfile: '森里の鎮守です。',
      organizerContact: '042-000-0000',
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.organizerName).toBe('森里神社');
    expect(body.siteSettings.organizerProfile).toBe('森里の鎮守です。');
    expect(body.siteSettings.organizerContact).toBe('042-000-0000');
    expect(body.summary).toContain('主催者ページの表示を変更しました');
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.siteSettings.organizerName).toBe('森里神社');
  });

  it('サイトの色（colors）を読み書きできる', async () => {
    const siteSettings = {
      ...emptySiteSettings(),
      colors: {
        registerButton: '#FF4500',
        pageBackground: null,
        themeBox: '#8A5A2B',
        chatBox: null,
        couponButton: null,
      },
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    // 有効なキーは小文字化して往復し、null のキーはそのまま残る
    expect(body.siteSettings.colors).toEqual({
      registerButton: '#ff4500',
      pageBackground: null,
      themeBox: '#8a5a2b',
      chatBox: null,
      couponButton: null,
    });
    expect(body.summary).toContain('サイトの色を変更しました');
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.siteSettings.colors.registerButton).toBe('#ff4500');
  });

  it('色リクエスト（colorRequest）を GET で読み、PUT で往復できる', async () => {
    const stored = {
      ...emptySiteSettings(),
      colorRequest: {
        hex: '#ff4500',
        area: 'theme' as const,
        updatedAt: '2026-12-07T02:03:00.000Z',
      },
    };
    mocks.requireAiEditKey.mockResolvedValue({
      keyId: 'aikey_1',
      keyLabel: '自宅のClaude',
      event: {
        id: EVENT_ID,
        ownerUid: 'owner-1',
        siteEnabled: true,
        siteSettings: stored,
      },
    });
    const getResponse = await GET(
      new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/site-settings`, {
        headers: { 'X-AI-Key': 'secret' },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(getResponse.status).toBe(200);
    const getBody = await getResponse.json();
    expect(getBody.siteSettings.colorRequest).toEqual({
      hex: '#ff4500',
      area: 'theme',
      updatedAt: '2026-12-07T02:03:00.000Z',
    });

    // AI が色リクエストを読んでテーマカラーへ適用する往復:
    // colorRequest は消さずにそのまま含めて送る
    const siteSettings = {
      ...emptySiteSettings(),
      themeColor: '#FF4500',
      colorRequest: {
        hex: '#FF4500',
        area: 'theme',
        updatedAt: '2026-12-07T12:00:00+09:00',
      },
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.colorRequest).toEqual({
      hex: '#ff4500',
      area: 'theme',
      updatedAt: '2026-12-07T03:00:00.000Z',
    });
    expect(body.summary).toContain('色リクエストを #ff4500 に更新しました');
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.siteSettings.colorRequest.hex).toBe('#ff4500');
  });

  it('色のキーが形式違いでも null に倒して保存する（全体は弾かない）', async () => {
    const siteSettings = {
      ...emptySiteSettings(),
      colors: {
        registerButton: 'orange',
        pageBackground: '#FFF8EE',
        themeBox: null,
        chatBox: null,
        couponButton: null,
      },
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.colors).toEqual({
      registerButton: null,
      pageBackground: '#fff8ee',
      themeBox: null,
      chatBox: null,
      couponButton: null,
    });
  });

  it('SEO の上限を超えるタイトルは 400 で保存しない', async () => {
    const siteSettings = {
      ...emptySiteSettings(),
      seo: { title: 'あ'.repeat(61), description: null, keywords: null },
    };
    const response = await PUT(putRequest({ siteSettings }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('タイトルは60文字までです');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('siteEnabled を省略したら現在値を維持する', async () => {
    const response = await PUT(
      putRequest({ siteSettings: emptySiteSettings() }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ siteEnabled: true }),
    );
  });

  it('表示名（bandDisplayName）を保存でき、要約にも入る', async () => {
    const response = await PUT(
      putRequest({
        siteSettings: emptySiteSettings(),
        bandDisplayName: '高麗神社',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.bandDisplayName).toBe('高麗神社');
    expect(body.summary).toContain(
      '参拝者トップの表示名を「高麗神社」に変更しました',
    );
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ bandDisplayName: '高麗神社' }),
    );
  });

  it('表示名を省略したら現在値を維持し、null で未設定に戻せる', async () => {
    const response = await PUT(
      putRequest({ siteSettings: emptySiteSettings() }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ bandDisplayName: null }),
    );

    const cleared = await PUT(
      putRequest({
        siteSettings: emptySiteSettings(),
        bandDisplayName: null,
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(cleared.status).toBe(200);
    const clearedBody = await cleared.json();
    expect(clearedBody.bandDisplayName).toBeNull();
  });

  it('60文字を超える表示名は 400 で保存しない', async () => {
    const response = await PUT(
      putRequest({
        siteSettings: emptySiteSettings(),
        bandDisplayName: 'あ'.repeat(61),
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('表示名は60文字以内');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('不正な設定は 400 で理由を返し、保存しない', async () => {
    const response = await PUT(
      putRequest({ siteSettings: { themeColor: 'red' } }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('テーマカラー');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});

describe('GET /api/ai/v1/events/[eventId]/site-settings', () => {
  it('現在の設定を返す', async () => {
    const response = await GET(
      new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/site-settings`, {
        headers: { 'X-AI-Key': 'secret' },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteEnabled).toBe(true);
    expect(body.siteSettings).toEqual(emptySiteSettings());
    expect(body.bandDisplayName).toBeNull();
  });
});
