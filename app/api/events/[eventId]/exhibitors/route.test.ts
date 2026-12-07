// app/api/events/[eventId]/exhibitors/route.test.ts
// 登録 POST が lib の mailSent（パスワードメールの送信成否）を捨てずに
// レスポンスへ返すことを検証する。画面側は mailSent=false のとき成功文と
// 別に警告を出すため、この受け渡しが要る。
// 編集 PATCH・削除 DELETE は、lib の ExhibitorAccessError のステータスと
// 理由（特に削除ガードの 409）をそのまま返すこと、所有者でなければ
// lib を呼ばずに弾くことを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  listExhibitors: vi.fn(),
  registerExhibitor: vi.fn(),
  updateExhibitorByOrganizer: vi.fn(),
  deleteExhibitorByOrganizer: vi.fn(),
  updateExhibitorIntroSections: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    listExhibitors: mocks.listExhibitors,
    parseExhibitorKind: (value: unknown) =>
      value === 'advertiser' ? 'advertiser' : 'shop',
    // 紹介セクションの保存だけモックに差し替える（検証は実物を使う）。
    updateExhibitorIntroSections: mocks.updateExhibitorIntroSections,
  };
});
vi.mock('@/lib/exhibitor-access', () => ({
  ExhibitorAccessError: class ExhibitorAccessError extends Error {
    status: number;
    constructor(message: string, status = 400) {
      super(message);
      this.status = status;
    }
  },
  registerExhibitor: mocks.registerExhibitor,
  updateExhibitorByOrganizer: mocks.updateExhibitorByOrganizer,
  deleteExhibitorByOrganizer: mocks.deleteExhibitorByOrganizer,
}));

import { DELETE, PATCH, POST } from './route';
import { ExhibitorAccessError } from '@/lib/exhibitor-access';

const EVENT_ID = 'event-1';
const EMAIL = 'exhibitor@example.com';

function postRequest() {
  return new Request(`http://localhost/api/events/${EVENT_ID}/exhibitors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'テスト出店者', email: EMAIL }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { name: 'テストイベント', defaultLocale: 'ja' },
  });
  mocks.listExhibitors.mockResolvedValue([
    { id: 'exh-1', name: 'テスト出店者', email: EMAIL, hasAccessCode: true, lang: 'ja' },
  ]);
});

describe('POST /api/events/[eventId]/exhibitors', () => {
  it('メール送信成功時は mailSent=true を返す', async () => {
    mocks.registerExhibitor.mockResolvedValue({
      exhibitorId: 'exh-1',
      email: EMAIL,
      mailSent: true,
    });
    const response = await POST(postRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.mailSent).toBe(true);
    expect(body.exhibitor.id).toBe('exh-1');
    // コード自体はレスポンスに含めない。
    expect(body).not.toHaveProperty('accessCode');
    expect(body.exhibitor).not.toHaveProperty('accessCode');
  });

  it('写真URLを渡すと lib へそのまま渡る', async () => {
    mocks.registerExhibitor.mockResolvedValue({
      exhibitorId: 'exh-1',
      email: EMAIL,
      mailSent: true,
    });
    const response = await POST(
      new Request(`http://localhost/api/events/${EVENT_ID}/exhibitors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'テスト出店者',
          email: EMAIL,
          imageUrl: 'https://example.com/shop.jpg',
        }),
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.registerExhibitor).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: 'https://example.com/shop.jpg' }),
    );
  });

  it('https でない写真URLは 400 で、lib を呼ばない', async () => {
    const response = await POST(
      new Request(`http://localhost/api/events/${EVENT_ID}/exhibitors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'テスト出店者',
          email: EMAIL,
          imageUrl: 'http://example.com/shop.jpg',
        }),
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.registerExhibitor).not.toHaveBeenCalled();
  });

  it('メール送信失敗でも登録は 201 で成立し、mailSent=false を返す', async () => {
    mocks.registerExhibitor.mockResolvedValue({
      exhibitorId: 'exh-1',
      email: EMAIL,
      mailSent: false,
    });
    const response = await POST(postRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.mailSent).toBe(false);
    expect(body.exhibitor.id).toBe('exh-1');
  });
});

function patchRequest(payload: Record<string, unknown>) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/exhibitors`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function deleteRequest(payload: Record<string, unknown>) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/exhibitors`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

describe('PATCH /api/events/[eventId]/exhibitors', () => {
  it('編集でき、更新後の出店者を返す', async () => {
    mocks.updateExhibitorByOrganizer.mockResolvedValue({
      exhibitorId: 'exh-1',
      email: 'fixed@example.com',
    });
    mocks.listExhibitors.mockResolvedValue([
      { id: 'exh-1', name: '直した出店者', email: 'fixed@example.com', kind: 'advertiser' },
    ]);
    const response = await PATCH(
      patchRequest({
        exhibitorId: 'exh-1',
        name: '直した出店者',
        email: 'fixed@example.com',
        kind: 'advertiser',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitor.name).toBe('直した出店者');
    expect(mocks.updateExhibitorByOrganizer).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      exhibitorId: 'exh-1',
      name: '直した出店者',
      email: 'fixed@example.com',
      kind: 'advertiser',
    });
  });

  it('写真URLを渡すと lib へ渡り、null で外せる', async () => {
    mocks.updateExhibitorByOrganizer.mockResolvedValue({
      exhibitorId: 'exh-1',
      email: EMAIL,
    });
    const withPhoto = await PATCH(
      patchRequest({
        exhibitorId: 'exh-1',
        name: '名前',
        email: EMAIL,
        kind: 'shop',
        imageUrl: 'https://example.com/shop.jpg',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(withPhoto.status).toBe(200);
    expect(mocks.updateExhibitorByOrganizer).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: 'https://example.com/shop.jpg' }),
    );

    const cleared = await PATCH(
      patchRequest({
        exhibitorId: 'exh-1',
        name: '名前',
        email: EMAIL,
        kind: 'shop',
        imageUrl: null,
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(cleared.status).toBe(200);
    expect(mocks.updateExhibitorByOrganizer).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: null }),
    );
  });

  it('https でない写真URLは 400 で、lib を呼ばない', async () => {
    const response = await PATCH(
      patchRequest({
        exhibitorId: 'exh-1',
        name: '名前',
        email: EMAIL,
        imageUrl: 'http://example.com/shop.jpg',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
  });

  it('紹介セクションが来ていれば、アカウント更新に続けて保存する', async () => {
    mocks.updateExhibitorByOrganizer.mockResolvedValue({
      exhibitorId: 'exh-1',
      email: EMAIL,
    });
    mocks.updateExhibitorIntroSections.mockResolvedValue(undefined);
    const sections = [
      { imageUrl: 'https://example.com/1.jpg', text: '一段目' },
      { imageUrl: null, text: '二段目' },
    ];
    const response = await PATCH(
      patchRequest({
        exhibitorId: 'exh-1',
        name: 'テスト出店者',
        email: EMAIL,
        kind: 'shop',
        introSections: sections,
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorIntroSections).toHaveBeenCalledWith(
      EVENT_ID,
      'exh-1',
      sections,
    );
  });

  it('紹介セクションが不正なら 400 で、アカウント更新もしない', async () => {
    const response = await PATCH(
      patchRequest({
        exhibitorId: 'exh-1',
        name: 'テスト出店者',
        email: EMAIL,
        kind: 'shop',
        introSections: [
          { imageUrl: null, text: 'a' },
          { imageUrl: null, text: 'b' },
          { imageUrl: null, text: 'c' },
        ],
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
    expect(mocks.updateExhibitorIntroSections).not.toHaveBeenCalled();
  });

  it('メールの重複は lib の 409 と理由をそのまま返す', async () => {
    mocks.updateExhibitorByOrganizer.mockRejectedValue(
      new ExhibitorAccessError(
        'そのメールアドレスはこのイベントで既に登録されています',
        409,
      ),
    );
    const response = await PATCH(
      patchRequest({ exhibitorId: 'exh-1', name: '名前', email: EMAIL, kind: 'shop' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('既に登録されています');
  });

  it('所有者でなければ lib を呼ばずに弾く', async () => {
    const { NextResponse } = await import('next/server');
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await PATCH(
      patchRequest({ exhibitorId: 'exh-1', name: '名前', email: EMAIL }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(403);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
  });

  it('exhibitorId が無ければ 400', async () => {
    const response = await PATCH(patchRequest({ name: '名前', email: EMAIL }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorByOrganizer).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/events/[eventId]/exhibitors', () => {
  it('履歴のない出店者を削除できる', async () => {
    mocks.deleteExhibitorByOrganizer.mockResolvedValue(undefined);
    const response = await DELETE(deleteRequest({ exhibitorId: 'exh-1' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(mocks.deleteExhibitorByOrganizer).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      exhibitorId: 'exh-1',
    });
  });

  it('履歴がある場合は lib の 409 と理由をそのまま返す', async () => {
    mocks.deleteExhibitorByOrganizer.mockRejectedValue(
      new ExhibitorAccessError(
        'この出店者にはクーポンが2件登録されているため削除できません',
        409,
      ),
    );
    const response = await DELETE(deleteRequest({ exhibitorId: 'exh-1' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('削除できません');
  });

  it('所有者でなければ lib を呼ばずに弾く', async () => {
    const { NextResponse } = await import('next/server');
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await DELETE(deleteRequest({ exhibitorId: 'exh-1' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(403);
    expect(mocks.deleteExhibitorByOrganizer).not.toHaveBeenCalled();
  });
});
