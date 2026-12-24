// lib/ai-connect-token.test.ts
// AI連携URLの1回限りトークン（2026-12-24 石井さん決定）:
// - 最初の1回だけ開けてキーが取り出せる。2回目は開けない
// - 発行から24時間で期限切れ
// - キー失効後は開けない
// - 保存はハッシュ＋暗号文のみ（キー平文・トークン平文は保存しない）
import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import {
  AI_CONNECT_TOKEN_TTL_MS,
  aiConnectTokenDoc,
  consumeAiConnectToken,
  createAiConnectTokenMaterial,
  decryptAiConnectKey,
  encryptAiConnectKey,
  evaluateAiConnectToken,
} from './ai-connect-token';

const NOW = new Date('2026-12-24T03:00:00.000Z');
const TEST_KEY = 'test-api-key-xyz';

/** 最小の Firestore フェイク（doc 参照・トランザクションだけ）。 */
function fakeDb() {
  const store = new Map<string, Record<string, unknown>>();
  const makeRef = (path: string) => ({
    path,
    collection: (name: string) => ({
      doc: (id: string) => makeRef(`${path}/${name}/${id}`),
    }),
  });
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => makeRef(`${name}/${id}`),
    }),
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        get: async (ref: { path: string }) => ({
          exists: store.has(ref.path),
          data: () => store.get(ref.path),
        }),
        update: (ref: { path: string }, data: Record<string, unknown>) => {
          store.set(ref.path, { ...store.get(ref.path), ...data });
        },
      };
      return fn(tx);
    },
  };
  return { db: db as never, store };
}

function seed(
  store: Map<string, Record<string, unknown>>,
  opts: {
    kind?: 'organizer' | 'exhibitor';
    revoked?: boolean;
    now?: Date;
    /** 旧発行分（トークンに出店者ID・区別が無い形）を再現する */
    legacyExhibitor?: boolean;
  } = {},
) {
  const material = createAiConnectTokenMaterial(TEST_KEY, opts.now ?? NOW);
  const kind = opts.kind ?? 'organizer';
  const { ref, data } = aiConnectTokenDoc(fakeDb().db, material, {
    kind,
    eventId: 'evt-1',
    keyId: 'aikey_1',
    exhibitorId:
      kind === 'exhibitor' && !opts.legacyExhibitor ? 'exh-9' : null,
    exhibitorKind:
      kind === 'exhibitor' && !opts.legacyExhibitor ? 'advertiser' : null,
  });
  store.set((ref as unknown as { path: string }).path, data);
  const keyCollection = kind === 'organizer' ? 'aiEditKeys' : 'exhibitorAiKeys';
  store.set(`events/evt-1/${keyCollection}/aikey_1`, {
    revokedAt: opts.revoked ? Timestamp.fromDate(NOW) : null,
    ...(kind === 'exhibitor' ? { exhibitorId: 'exh-9' } : {}),
  });
  if (kind === 'exhibitor') {
    store.set('events/evt-1/exhibitors/exh-9', { kind: 'advertiser' });
  }
  return material;
}

describe('ai-connect-token（暗号化）', () => {
  it('トークンで暗号化したキーは同じトークンでだけ復号できる', () => {
    const cipher = encryptAiConnectKey('token-a', TEST_KEY);
    expect(cipher).not.toContain(TEST_KEY);
    expect(decryptAiConnectKey('token-a', cipher)).toBe(TEST_KEY);
    expect(decryptAiConnectKey('token-b', cipher)).toBeNull();
  });

  it('素材は24時間期限で、保存用IDにトークン平文を含まない', () => {
    const material = createAiConnectTokenMaterial(TEST_KEY, NOW);
    expect(material.expiresAt.getTime() - NOW.getTime()).toBe(
      AI_CONNECT_TOKEN_TTL_MS,
    );
    expect(material.docId).not.toContain(material.token);
    expect(material.cipher).not.toContain(TEST_KEY);
  });
});

describe('evaluateAiConnectToken（開ける状態の判定）', () => {
  const base = {
    kind: 'organizer',
    eventId: 'evt-1',
    keyId: 'aikey_1',
    cipher: 'x.y.z',
    consumedAt: null,
    expiresAt: Timestamp.fromDate(new Date(NOW.getTime() + 1000)),
  };
  it('期限内・未消費なら開ける', () => {
    expect(evaluateAiConnectToken(base, NOW).ok).toBe(true);
  });
  it('消費済みは開けない', () => {
    expect(
      evaluateAiConnectToken(
        { ...base, consumedAt: Timestamp.fromDate(NOW) },
        NOW,
      ).ok,
    ).toBe(false);
  });
  it('24時間経過後は開けない', () => {
    const material = createAiConnectTokenMaterial(TEST_KEY, NOW);
    const data = {
      ...base,
      expiresAt: Timestamp.fromDate(material.expiresAt),
    };
    const after24h = new Date(NOW.getTime() + AI_CONNECT_TOKEN_TTL_MS);
    expect(evaluateAiConnectToken(data, after24h).ok).toBe(false);
    const justBefore = new Date(after24h.getTime() - 1000);
    expect(evaluateAiConnectToken(data, justBefore).ok).toBe(true);
  });
});

describe('consumeAiConnectToken（1回限り消費）', () => {
  it('主催者: 最初の1回だけキーが返り、2回目は null', async () => {
    const { db, store } = fakeDb();
    const material = seed(store);
    const first = await consumeAiConnectToken(db, material.token, NOW);
    expect(first).toEqual({
      kind: 'organizer',
      eventId: 'evt-1',
      key: TEST_KEY,
      exhibitorId: null,
      exhibitorKind: null,
    });
    const second = await consumeAiConnectToken(db, material.token, NOW);
    expect(second).toBeNull();
    // 消費後は暗号文が消えている
    const doc = [...store.values()].find((d) => 'cipher' in d);
    expect(doc?.cipher).toBeNull();
    expect(doc?.consumedAt).toBeTruthy();
  });

  it('出店者・広告主: キーと一緒にIDと区別が返る（接続メッセージ用）', async () => {
    const { db, store } = fakeDb();
    const material = seed(store, { kind: 'exhibitor' });
    const first = await consumeAiConnectToken(db, material.token, NOW);
    expect(first).toEqual({
      kind: 'exhibitor',
      eventId: 'evt-1',
      key: TEST_KEY,
      exhibitorId: 'exh-9',
      exhibitorKind: 'advertiser',
    });
    expect(await consumeAiConnectToken(db, material.token, NOW)).toBeNull();
  });

  it('旧発行分（トークンにID・区別なし）でもキーと出店者レコードから揃う', async () => {
    const { db, store } = fakeDb();
    const material = seed(store, { kind: 'exhibitor', legacyExhibitor: true });
    const first = await consumeAiConnectToken(db, material.token, NOW);
    expect(first?.exhibitorId).toBe('exh-9');
    expect(first?.exhibitorKind).toBe('advertiser');
  });

  it('24時間経過後は開けない', async () => {
    const { db, store } = fakeDb();
    const material = seed(store);
    const after = new Date(NOW.getTime() + AI_CONNECT_TOKEN_TTL_MS + 1000);
    expect(await consumeAiConnectToken(db, material.token, after)).toBeNull();
  });

  it('キー失効後は開けない', async () => {
    const { db, store } = fakeDb();
    const material = seed(store, { revoked: true });
    expect(await consumeAiConnectToken(db, material.token, NOW)).toBeNull();
  });

  it('存在しないトークンは null', async () => {
    const { db } = fakeDb();
    expect(await consumeAiConnectToken(db, 'no-such-token', NOW)).toBeNull();
  });
});
