// app/api/events/[eventId]/site/theme/route.test.ts
// お題の公開取得: 本人が分かる取得ではブロック相手の投稿を出さない。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySiteSettings } from '@/lib/event-site';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const mocks = vi.hoisted(() => ({
  memberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  listThemePosts: vi.fn(),
  listBlockedOtherMemberIds: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
}));
vi.mock('@/lib/event-auth', () => ({ getRequestAuth: vi.fn() }));
vi.mock('@/lib/event-coupon', () => ({ getExhibitor: vi.fn() }));
vi.mock('@/lib/event-store', () => ({ getEvent: mocks.getEvent }));
vi.mock('@/lib/event-site-pages', () => ({
  createThemePost: vi.fn(),
  listThemePosts: mocks.listThemePosts,
}));
vi.mock('@/lib/event-social', () => ({
  enqueueThemePostForSocial: vi.fn(),
}));
vi.mock('@/lib/member-friend-store', () => ({
  listBlockedOtherMemberIds: mocks.listBlockedOtherMemberIds,
}));

import { GET } from './route';

function post(id: string, memberId: string, text: string) {
  return {
    id,
    memberId,
    name: `${id}さん`,
    text,
    hidden: false,
    createdAt: '2027-01-01T00:00:00.000Z',
  };
}

const params = { params: Promise.resolve({ eventId: 'event-1' }) };

beforeEach(() => {
  vi.clearAllMocks();
  const settings = emptySiteSettings();
  settings.theme = { enabled: true, title: 'お題' };
  mocks.getEvent.mockResolvedValue({
    id: 'event-1',
    siteEnabled: true,
    siteSettings: settings,
  });
  mocks.listThemePosts.mockResolvedValue([
    post('p-b', B, 'Bの投稿'),
    post('p-a', A, 'Aの投稿'),
  ]);
  mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set());
});

describe('GET /api/events/[eventId]/site/theme', () => {
  it('ブロック相手の投稿は出さず、memberId も出さない', async () => {
    mocks.memberIdFromRequest.mockResolvedValue({ memberId: A });
    mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([B]));
    const response = await GET(
      new Request('http://localhost/api/events/event-1/site/theme'),
      params,
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.posts).toEqual([
      {
        id: 'p-a',
        name: 'p-aさん',
        text: 'Aの投稿',
        createdAt: '2027-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('匿名取得では全投稿が出る', async () => {
    mocks.memberIdFromRequest.mockResolvedValue({
      error: new Response(null, { status: 401 }),
    });
    const response = await GET(
      new Request('http://localhost/api/events/event-1/site/theme'),
      params,
    );
    const data = await response.json();
    expect(data.posts).toHaveLength(2);
    expect(mocks.listBlockedOtherMemberIds).not.toHaveBeenCalled();
  });
});
