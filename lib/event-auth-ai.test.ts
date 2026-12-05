// lib/event-auth-ai.test.ts
// requireAiEditKey（AI編集キーの認証ガード）の検証:
// - イベントなし=404、キー不一致=401、パスワード変更ゲート=403、
//   レート制限超過=429、正常時は keyId とイベントを返す。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  verifyAiEditKey: vi.fn(),
  findAiEditKeyEvent: vi.fn(),
  consumeAiEditQuota: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  shouldBlockForPasswordChange: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: {},
  authAdmin: { verifyIdToken: vi.fn() },
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  verifyAiEditKey: mocks.verifyAiEditKey,
  findAiEditKeyEvent: mocks.findAiEditKeyEvent,
  consumeAiEditQuota: mocks.consumeAiEditQuota,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
  shouldBlockForPasswordChange: mocks.shouldBlockForPasswordChange,
}));

import { requireAiEditKey, requireAiEditKeyDiscovery } from './event-auth';

const EVENT_ID = 'event-1';
const EVENT = { id: EVENT_ID, ownerUid: 'owner-1', name: 'テスト神社' };

function requestWithKey(key?: string) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}`, {
    headers: key ? { 'X-AI-Key': key } : {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue(EVENT);
  mocks.verifyAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    label: '自宅のClaude',
  });
  mocks.consumeAiEditQuota.mockResolvedValue({ allowed: true });
  mocks.findOrganizerByOwnerUid.mockResolvedValue(null);
  mocks.shouldBlockForPasswordChange.mockReturnValue(false);
});

describe('requireAiEditKey', () => {
  it('正常時は keyId・ラベル・イベントを返す', async () => {
    const result = await requireAiEditKey(requestWithKey('secret'), EVENT_ID);
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.keyId).toBe('aikey_1');
      expect(result.keyLabel).toBe('自宅のClaude');
      expect(result.event).toBe(EVENT);
    }
  });

  it('イベントが無ければ 404', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const result = await requireAiEditKey(requestWithKey('secret'), EVENT_ID);
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.status).toBe(404);
    expect(mocks.verifyAiEditKey).not.toHaveBeenCalled();
  });

  it('キーが一致しなければ 401 で、クォータは消費しない', async () => {
    mocks.verifyAiEditKey.mockResolvedValue(null);
    const result = await requireAiEditKey(requestWithKey('wrong'), EVENT_ID);
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.status).toBe(401);
    expect(mocks.consumeAiEditQuota).not.toHaveBeenCalled();
  });

  it('初回パスワード変更が未完了なら 403', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({ id: 'org-1' });
    mocks.shouldBlockForPasswordChange.mockReturnValue(true);
    const result = await requireAiEditKey(requestWithKey('secret'), EVENT_ID);
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.status).toBe(403);
    expect(mocks.findOrganizerByOwnerUid).toHaveBeenCalledWith('owner-1');
  });

  it('レート制限を超えたら 429', async () => {
    mocks.consumeAiEditQuota.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
    });
    const result = await requireAiEditKey(requestWithKey('secret'), EVENT_ID);
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.status).toBe(429);
      const body = await result.error.json();
      expect(body.retryAfterSeconds).toBe(30);
    }
  });
});

describe('requireAiEditKeyDiscovery', () => {
  beforeEach(() => {
    mocks.findAiEditKeyEvent.mockResolvedValue({
      eventId: EVENT_ID,
      keyId: 'aikey_1',
      label: '自宅のClaude',
    });
  });

  function discoveryRequest(key?: string) {
    return new Request('http://localhost/api/ai/v1/events', {
      headers: key ? { 'X-AI-Key': key } : {},
    });
  }

  it('キーだけで所属イベントを特定して返す', async () => {
    const result = await requireAiEditKeyDiscovery(discoveryRequest('secret'));
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.keyId).toBe('aikey_1');
      expect(result.keyLabel).toBe('自宅のClaude');
      expect(result.event).toBe(EVENT);
    }
    expect(mocks.findAiEditKeyEvent).toHaveBeenCalledWith({}, 'secret');
    expect(mocks.getEvent).toHaveBeenCalledWith(EVENT_ID);
    expect(mocks.consumeAiEditQuota).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      'aikey_1',
    );
  });

  it('キーが特定できなければ 401 で、クォータは消費しない', async () => {
    mocks.findAiEditKeyEvent.mockResolvedValue(null);
    const result = await requireAiEditKeyDiscovery(discoveryRequest('wrong'));
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.status).toBe(401);
    expect(mocks.getEvent).not.toHaveBeenCalled();
    expect(mocks.consumeAiEditQuota).not.toHaveBeenCalled();
  });

  it('イベントが無ければ 404', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const result = await requireAiEditKeyDiscovery(discoveryRequest('secret'));
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.status).toBe(404);
    expect(mocks.consumeAiEditQuota).not.toHaveBeenCalled();
  });

  it('初回パスワード変更が未完了なら 403', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({ id: 'org-1' });
    mocks.shouldBlockForPasswordChange.mockReturnValue(true);
    const result = await requireAiEditKeyDiscovery(discoveryRequest('secret'));
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.status).toBe(403);
  });

  it('レート制限を超えたら 429', async () => {
    mocks.consumeAiEditQuota.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
    });
    const result = await requireAiEditKeyDiscovery(discoveryRequest('secret'));
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.status).toBe(429);
      const body = await result.error.json();
      expect(body.retryAfterSeconds).toBe(30);
    }
  });
});
