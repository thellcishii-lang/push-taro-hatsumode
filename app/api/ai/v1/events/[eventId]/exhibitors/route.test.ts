// app/api/ai/v1/events/[eventId]/exhibitors/route.test.ts
// AI編集の出店者一覧・登録 API:
// - 認証で弾かれたら登録しない
// - 正常時は管理画面と同じ登録処理を通し、ログイン情報（この一度だけ
//   平文で分かるパスワードを含む）を返し、履歴が残る
// - 履歴の要約にはパスワードを含めない
// - 名前が無ければ 400、重複メールは lib の 400 をそのまま返す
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
    listExhibitors: vi.fn(),
    registerExhibitorWithAccessCode: vi.fn(),
    recordAiEditLog: vi.fn(),
    ExhibitorAccessError,
  };
});

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  listExhibitors: mocks.listExhibitors,
  parseExhibitorKind: (value: unknown) =>
    value === 'advertiser' ? 'advertiser' : 'shop',
}));
vi.mock('@/lib/exhibitor-access', () => ({
  ExhibitorAccessError: mocks.ExhibitorAccessError,
  exhibitorRedeemUrl: (eventId: string) =>
    `https://example.com/e/${eventId}/redeem`,
  exhibitorLoginUrl: (eventId: string) =>
    `https://example.com/e/${eventId}/redeem`,
  registerExhibitorWithAccessCode: mocks.registerExhibitorWithAccessCode,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, POST } from './route';

const EVENT_ID = 'event-1';
const ACCESS_CODE = 'ABCD2345XY';

const EXHIBITOR = {
  id: 'exhibitor-1',
  kind: 'shop',
  name: 'test 屋台',
  description: '',
  chatComment: '',
  imageUrl: null,
  email: 'exhibitor@example.com',
  hasAccessCode: true,
  lang: 'ja',
  billingSuspended: false,
};

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/exhibitors`, {
    method: 'POST',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function getRequest() {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/exhibitors`, {
    method: 'GET',
    headers: { 'X-AI-Key': 'secret' },
  });
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, name: 'テスト神社 初詣', defaultLocale: 'ja' },
  });
  mocks.listExhibitors.mockResolvedValue([EXHIBITOR]);
  mocks.registerExhibitorWithAccessCode.mockResolvedValue({
    exhibitorId: EXHIBITOR.id,
    email: EXHIBITOR.email,
    mailSent: true,
    accessCode: ACCESS_CODE,
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/events/[eventId]/exhibitors', () => {
  it('認証で弾かれたらそのエラーを返し、一覧を取得しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(401);
    expect(mocks.listExhibitors).not.toHaveBeenCalled();
  });

  it('出店者の一覧を返す', async () => {
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitors).toHaveLength(1);
    expect(body.exhibitors[0].id).toBe(EXHIBITOR.id);
    expect(body.exhibitors[0].email).toBe(EXHIBITOR.email);
  });
});

describe('POST /api/ai/v1/events/[eventId]/exhibitors', () => {
  it('認証で弾かれたらそのエラーを返し、登録しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(
      postRequest({ name: 'test 屋台', email: EXHIBITOR.email }),
      params,
    );
    expect(response.status).toBe(401);
    expect(mocks.registerExhibitorWithAccessCode).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('名前が無ければ 400 で、登録しない', async () => {
    const response = await POST(postRequest({ email: EXHIBITOR.email }), params);
    expect(response.status).toBe(400);
    expect(mocks.registerExhibitorWithAccessCode).not.toHaveBeenCalled();
  });

  it('登録でき、ログイン情報（平文パスワードとログインURL）を返し、履歴が残る', async () => {
    const response = await POST(
      postRequest({ name: 'test 屋台', email: EXHIBITOR.email }),
      params,
    );
    expect(response.status).toBe(201);
    expect(mocks.registerExhibitorWithAccessCode).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      name: 'test 屋台',
      email: EXHIBITOR.email,
      kind: 'shop',
      eventName: 'テスト神社 初詣',
    });
    const body = await response.json();
    expect(body.exhibitor.id).toBe(EXHIBITOR.id);
    expect(body.login.email).toBe(EXHIBITOR.email);
    expect(body.login.accessCode).toBe(ACCESS_CODE);
    expect(body.login.loginUrl).toBe(
      `https://example.com/e/${EVENT_ID}/redeem`,
    );
    expect(body.mailSent).toBe(true);
    // 履歴には登録の要約だけが残り、パスワードは含まれない
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'create', target: 'exhibitors' }),
    );
    const logEntry = mocks.recordAiEditLog.mock.calls[0][2];
    expect(logEntry.summary).toContain('出店者を登録しました');
    expect(logEntry.summary).not.toContain(ACCESS_CODE);
    expect(body.summary).not.toContain(ACCESS_CODE);
  });

  it('kind は advertiser をそのまま渡す', async () => {
    await POST(
      postRequest({
        name: '協賛社',
        email: 'sponsor@example.com',
        kind: 'advertiser',
      }),
      params,
    );
    expect(mocks.registerExhibitorWithAccessCode).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'advertiser' }),
    );
  });

  it('重複メールは lib の 400 をそのまま返し、履歴を残さない', async () => {
    mocks.registerExhibitorWithAccessCode.mockRejectedValue(
      new mocks.ExhibitorAccessError(
        'そのメールアドレスはこのイベントで既に登録されています',
        400,
      ),
    );
    const response = await POST(
      postRequest({ name: 'test 屋台', email: EXHIBITOR.email }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('既に登録されています');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
