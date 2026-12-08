// app/api/organizers/me/route.test.ts
// 本人用契約者情報: 契約枠（contractSubscriberCap）が返ること、
// 無制限（null）と「レコード無し」を hasOrganizerRecord で
// 区別できることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUidFromRequest: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  shouldBlockForPasswordChange: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  getUidFromRequest: mocks.getUidFromRequest,
}));

vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
  shouldBlockForPasswordChange: mocks.shouldBlockForPasswordChange,
}));

const { GET } = await import('./route');

function request() {
  return new Request('http://localhost/api/organizers/me', {
    headers: { Authorization: 'Bearer token' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUidFromRequest.mockResolvedValue('owner-1');
  mocks.shouldBlockForPasswordChange.mockReturnValue(false);
});

describe('GET /api/organizers/me', () => {
  it('未認証は 401', async () => {
    mocks.getUidFromRequest.mockResolvedValue(null);
    const res = await GET(request());
    expect(res.status).toBe(401);
  });

  it('契約枠（数値）を返す', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({ subscriberCap: 100_000 });
    const res = await GET(request());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.hasOrganizerRecord).toBe(true);
    expect(data.contractSubscriberCap).toBe(100_000);
  });

  it('無制限の段階は contractSubscriberCap が null でレコードあり', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({ subscriberCap: null });
    const res = await GET(request());
    const data = await res.json();
    expect(data.hasOrganizerRecord).toBe(true);
    expect(data.contractSubscriberCap).toBeNull();
  });

  it('レコードが無いユーザーは hasOrganizerRecord が false', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue(null);
    const res = await GET(request());
    const data = await res.json();
    expect(data.hasOrganizerRecord).toBe(false);
    expect(data.contractSubscriberCap).toBeNull();
    expect(data.mustChangePassword).toBe(false);
  });
});
