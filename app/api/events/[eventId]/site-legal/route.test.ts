// app/api/events/[eventId]/site-legal/route.test.ts
// 法務情報の個別保存 API:
// - 認証ガードで弾かれたらそのまま返し、保存しない
// - 特商法の電話番号が未入力なら 400 で保存しない（必須バリデーション）
// - 正常時は legal だけを差し替えて保存し、保存後の legal を返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  updateEvent: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));

import { GET, PUT } from './route';
import { emptySiteLegal, emptySiteSettings } from '@/lib/event-site';

const EVENT_ID = 'event-1';

function guardOk() {
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: {
      id: EVENT_ID,
      siteEnabled: true,
      siteSettings: emptySiteSettings(),
    },
  });
}

function putRequest(body: unknown) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/site-legal`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function getRequest() {
  return new Request(`http://localhost/api/events/${EVENT_ID}/site-legal`);
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateEvent.mockResolvedValue(undefined);
  guardOk();
});

describe('GET /api/events/[eventId]/site-legal', () => {
  it('現在の legal（未編集は全項目 null）を返す', async () => {
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.legal).toEqual(emptySiteLegal());
  });

  it('ガードで弾かれたらそのまま返す', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(403);
  });
});

describe('PUT /api/events/[eventId]/site-legal', () => {
  it('legal だけを差し替えて保存し、保存後の legal を返す', async () => {
    const response = await PUT(
      putRequest({ legal: { termsText: '独自の規約' } }),
      params,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.legal.termsText).toBe('独自の規約');
    expect(body.legal.tokusho).toBeNull();
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.siteSettings.legal.termsText).toBe('独自の規約');
    // 他のサイト設定は現在値のまま維持される
    expect(patch.siteSettings.themeColor).toBeNull();
    expect(patch.siteEnabled).toBeUndefined();
  });

  it('特商法の電話番号が未入力なら 400 で保存しない', async () => {
    const response = await PUT(
      putRequest({
        legal: { tokusho: { businessName: '森里神社', phone: '' } },
      }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('電話番号');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('特商法は電話番号があれば保存できる', async () => {
    const response = await PUT(
      putRequest({
        legal: {
          tokusho: { businessName: '森里神社', phone: '042-000-0000' },
        },
      }),
      params,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.legal.tokusho.businessName).toBe('森里神社');
    expect(body.legal.tokusho.phone).toBe('042-000-0000');
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
  });

  it('ガードで弾かれたら保存しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await PUT(
      putRequest({ legal: { termsText: '規約' } }),
      params,
    );
    expect(response.status).toBe(403);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
