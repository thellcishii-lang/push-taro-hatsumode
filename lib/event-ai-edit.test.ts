// lib/event-ai-edit.test.ts
// AI編集基盤のテスト:
// - キー素材の生成・ラベルの検証（純粋関数）
// - レート制限の判定（純粋関数）
// - サイト設定の差分要約（純粋関数）
// - キーの発行・照合・失効と編集履歴（フェイク Firestore）
import { describe, expect, it } from 'vitest';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  AI_EDIT_RATE_LIMIT_PER_DAY,
  AI_EDIT_RATE_LIMIT_PER_MINUTE,
  aiEditKeyLookupHash,
  consumeAiEditQuota,
  emptyAiEditQuotaState,
  evaluateAiEditQuota,
  findAiEditKeyEvent,
  generateAiEditKeyMaterial,
  issueAiEditKey,
  jstDayKey,
  listAiEditKeys,
  listAiEditLogs,
  parseAiEditKeyLabel,
  recordAiEditLog,
  revokeAiEditKey,
  summarizeSiteSettingsDiff,
  verifyAiEditKey,
} from './event-ai-edit';
import { hashQueueKey } from './event-social';
import { emptySiteSettings, type SiteSettings } from './event-site';

// ---- フェイク Firestore（参照チェーンつき） ----

interface DocEntry {
  data: Record<string, unknown>;
}

// docRef / collectionRef は parent 経由で互いを参照するため、
// 戻り値の型を明示する（暗黙の循環参照で TS が推論できない）。
interface FakeDocSnapshot {
  exists: boolean;
  id: string;
  data: () => Record<string, unknown> | undefined;
}
interface FakeQueryDoc {
  id: string;
  data: () => Record<string, unknown>;
  ref: FakeDocRef;
}
interface FakeDocRef {
  id: string;
  path: string;
  parent: FakeCollectionRef;
  get: () => Promise<FakeDocSnapshot>;
  set: (data: Record<string, unknown>) => Promise<void>;
  update: (data: Record<string, unknown>) => Promise<void>;
  collection: (name: string) => FakeCollectionRef;
}
interface FakeCollectionRef {
  parent: FakeDocRef | null;
  doc: (id?: string) => FakeDocRef;
  get: () => Promise<{ docs: FakeQueryDoc[] }>;
  where: (
    field: string,
    op: string,
    value: unknown,
  ) => { get: () => Promise<{ docs: FakeQueryDoc[] }> };
}

function createFakeDb(seed: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, DocEntry>(
    Object.entries(seed).map(([path, data]) => [path, { data: { ...data } }]),
  );
  let autoId = 0;

  // FieldValue.serverTimestamp() は、本番では読み戻し時に Timestamp
  // （toDate を持つ）になる。フェイクでも同じ形に倒す。
  const convert = (data: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      out[key] =
        value instanceof FieldValue
          ? { toDate: () => new Date() }
          : value;
    }
    return out;
  };

  function docRef(path: string): FakeDocRef {
    const id = path.split('/').pop() ?? path;
    return {
      id,
      path,
      parent: collectionRef(path.split('/').slice(0, -1).join('/')),
      get: async () => {
        const entry = store.get(path);
        return {
          exists: Boolean(entry),
          id,
          data: () => (entry ? { ...entry.data } : undefined),
        };
      },
      set: async (data: Record<string, unknown>) => {
        store.set(path, { data: convert(data) });
      },
      update: async (data: Record<string, unknown>) => {
        const existing = store.get(path)?.data ?? {};
        store.set(path, { data: { ...existing, ...convert(data) } });
      },
      collection: (name: string) => collectionRef(`${path}/${name}`),
    };
  }

  function collectionRef(path: string): FakeCollectionRef {
    const parentPath = path.split('/').slice(0, -1).join('/');
    const listDocs = (filter?: (data: Record<string, unknown>) => boolean) => {
      const prefix = `${path}/`;
      const docs: FakeQueryDoc[] = [];
      for (const [docPath, entry] of store) {
        if (!docPath.startsWith(prefix)) continue;
        const rest = docPath.slice(prefix.length);
        if (rest.includes('/')) continue;
        if (filter && !filter(entry.data)) continue;
        docs.push({
          id: rest,
          data: () => ({ ...entry.data }),
          ref: docRef(docPath),
        });
      }
      return { docs };
    };
    return {
      parent: parentPath ? docRef(parentPath) : null,
      doc: (id?: string) =>
        docRef(`${path}/${id ?? `auto-${++autoId}`}`),
      get: async () => listDocs(),
      where: (field: string, _op: string, value: unknown) => ({
        get: async () =>
          listDocs((data) => data[field] === value),
      }),
    };
  }

  type DocRef = ReturnType<typeof docRef>;
  const db = {
    collection: (name: string) => collectionRef(name),
    collectionGroup: (name: string) => ({
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => {
          const docs: {
            id: string;
            data: () => Record<string, unknown>;
            ref: DocRef;
          }[] = [];
          for (const [docPath, entry] of store) {
            const segments = docPath.split('/');
            if (segments.length < 2) continue;
            if (segments[segments.length - 2] !== name) continue;
            if (entry.data[field] !== value) continue;
            docs.push({
              id: segments[segments.length - 1],
              data: () => ({ ...entry.data }),
              ref: docRef(docPath),
            });
          }
          return { docs };
        },
      }),
    }),
    runTransaction: async (
      updateFunction: (transaction: {
        get: (ref: DocRef) => Promise<unknown>;
        update: (ref: DocRef, data: Record<string, unknown>) => void;
      }) => Promise<unknown>,
    ) => {
      const pending: Array<() => Promise<void>> = [];
      const transaction = {
        get: (ref: DocRef) => ref.get(),
        update: (ref: DocRef, data: Record<string, unknown>) => {
          pending.push(() => ref.update(data));
        },
      };
      const result = await updateFunction(transaction);
      for (const op of pending) await op();
      return result;
    },
  };
  return { db: db as unknown as Firestore, store };
}

const EVENT_ID = 'event-1';
const keysPath = (keyId: string) =>
  `events/${EVENT_ID}/aiEditKeys/${keyId}`;

// ---- 純粋関数 ----

describe('generateAiEditKeyMaterial（キー素材）', () => {
  it('aikey_ 形式のIDと平文キーを生成し、毎回異なる', () => {
    const a = generateAiEditKeyMaterial();
    const b = generateAiEditKeyMaterial();
    expect(a.keyId).toMatch(/^aikey_[0-9a-f]{18}$/);
    expect(a.key.length).toBeGreaterThanOrEqual(40);
    expect(a.keyId).not.toBe(b.keyId);
    expect(a.key).not.toBe(b.key);
  });
});

describe('parseAiEditKeyLabel（ラベル検証）', () => {
  it('未指定は「AI」に倒す', () => {
    expect(parseAiEditKeyLabel(undefined)).toEqual({ ok: true, label: 'AI' });
    expect(parseAiEditKeyLabel('  ')).toEqual({ ok: true, label: 'AI' });
  });
  it('前後の空白を取り除く', () => {
    expect(parseAiEditKeyLabel(' 自宅のClaude ')).toEqual({
      ok: true,
      label: '自宅のClaude',
    });
  });
  it('長すぎるラベルと文字列以外は弾く', () => {
    expect(parseAiEditKeyLabel('x'.repeat(51)).ok).toBe(false);
    expect(parseAiEditKeyLabel(123).ok).toBe(false);
  });
});

describe('jstDayKey', () => {
  it('JST の日付を返す（UTC 15時 = JST 翌0時）', () => {
    expect(jstDayKey(new Date('2026-12-01T14:59:59Z'))).toBe('2026-12-01');
    expect(jstDayKey(new Date('2026-12-01T15:00:00Z'))).toBe('2026-12-02');
  });
});

describe('evaluateAiEditQuota（レート制限）', () => {
  const now = new Date('2026-12-01T10:30:00Z');

  it('範囲内なら消費して数える', () => {
    const result = evaluateAiEditQuota(emptyAiEditQuotaState(now), now);
    expect(result.allowed).toBe(true);
    expect(result.state.minuteCount).toBe(1);
    expect(result.state.dayCount).toBe(1);
  });

  it('1分の上限に達したら拒否し、消費しない', () => {
    const state = {
      ...emptyAiEditQuotaState(now),
      minuteCount: AI_EDIT_RATE_LIMIT_PER_MINUTE,
      dayCount: 10,
    };
    const result = evaluateAiEditQuota(state, now);
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(result.state.minuteCount).toBe(AI_EDIT_RATE_LIMIT_PER_MINUTE);
    }
  });

  it('1日の上限に達したら拒否する', () => {
    const state = {
      ...emptyAiEditQuotaState(now),
      dayCount: AI_EDIT_RATE_LIMIT_PER_DAY,
    };
    expect(evaluateAiEditQuota(state, now).allowed).toBe(false);
  });

  it('ウィンドウが変われば数え直す', () => {
    const state = {
      minuteKey: 0,
      minuteCount: AI_EDIT_RATE_LIMIT_PER_MINUTE,
      dayKey: '2026-11-30',
      dayCount: AI_EDIT_RATE_LIMIT_PER_DAY,
    };
    const result = evaluateAiEditQuota(state, now);
    expect(result.allowed).toBe(true);
    expect(result.state.minuteCount).toBe(1);
    expect(result.state.dayCount).toBe(1);
  });
});

describe('summarizeSiteSettingsDiff（差分要約）', () => {
  const base: SiteSettings = emptySiteSettings();

  it('変更が無ければ空', () => {
    expect(
      summarizeSiteSettingsDiff(
        { siteEnabled: true, siteSettings: base },
        { siteEnabled: true, siteSettings: base },
      ),
    ).toEqual([]);
  });

  it('テーマカラーとお知らせの変更を要約する', () => {
    const after: SiteSettings = {
      ...base,
      themeColor: '#123abc',
      notices: [{ date: '2026-12-31', text: '元日は6時開門です' }],
    };
    const lines = summarizeSiteSettingsDiff(
      { siteEnabled: false, siteSettings: base },
      { siteEnabled: false, siteSettings: after },
    );
    expect(lines).toContain('テーマカラーを #123abc に変更しました');
    expect(lines).toContain('お知らせを 1 件に変更しました');
  });

  it('お題の有効化を要約する', () => {
    const after: SiteSettings = {
      ...base,
      theme: { enabled: true, title: '今年の抱負' },
    };
    expect(
      summarizeSiteSettingsDiff(
        { siteEnabled: true, siteSettings: base },
        { siteEnabled: true, siteSettings: after },
      ),
    ).toEqual(['お題を「今年の抱負」に変更しました']);
  });

  it('サイトの色の変更を要約する', () => {
    const after: SiteSettings = {
      ...base,
      colors: {
        registerButton: '#ff4500',
        pageBackground: null,
        themeBox: null,
        chatBox: null,
        couponButton: null,
      },
    };
    expect(
      summarizeSiteSettingsDiff(
        { siteEnabled: true, siteSettings: base },
        { siteEnabled: true, siteSettings: after },
      ),
    ).toEqual(['サイトの色を変更しました']);
  });

  it('主催者ページの変更を要約する', () => {
    const after: SiteSettings = {
      ...base,
      organizerName: '森里神社',
      organizerProfile: '森里の鎮守です。',
      organizerContact: '042-000-0000',
    };
    expect(
      summarizeSiteSettingsDiff(
        { siteEnabled: true, siteSettings: base },
        { siteEnabled: true, siteSettings: after },
      ),
    ).toEqual(['主催者ページの表示を変更しました']);
  });

  it('SEO設定の変更を要約する（null の項目は「自動」と出す）', () => {
    const after: SiteSettings = {
      ...base,
      seo: { title: '独自のタイトル', description: null, keywords: '初詣' },
    };
    expect(
      summarizeSiteSettingsDiff(
        { siteEnabled: true, siteSettings: base },
        { siteEnabled: true, siteSettings: after },
      ),
    ).toEqual([
      'SEO設定を変更しました（タイトル=独自のタイトル・ディスクリプション=自動・キーワード=初詣）',
    ]);
  });
});

// ---- Firestore 連携 ----

describe('AI編集キー（発行・照合・失効）', () => {
  it('発行したキーで照合でき、平文は保存されない', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, '自宅のClaude');
    const saved = store.get(keysPath(material.keyId))?.data;
    expect(saved?.keyHash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(saved)).not.toContain(material.key);
    expect(saved?.label).toBe('自宅のClaude');

    const verified = await verifyAiEditKey(db, EVENT_ID, material.key);
    expect(verified).toEqual({
      keyId: material.keyId,
      label: '自宅のClaude',
    });
  });

  it('違うキー・空のキーは通らない', async () => {
    const { db } = createFakeDb();
    await issueAiEditKey(db, EVENT_ID, 'AI');
    expect(await verifyAiEditKey(db, EVENT_ID, 'wrong-key')).toBeNull();
    expect(await verifyAiEditKey(db, EVENT_ID, '')).toBeNull();
    expect(await verifyAiEditKey(db, EVENT_ID, null)).toBeNull();
  });

  it('キーが1件も無いイベントでは通らない', async () => {
    const { db } = createFakeDb();
    expect(await verifyAiEditKey(db, EVENT_ID, 'anything')).toBeNull();
  });

  it('他のイベントのキーでは通らない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-2', 'AI');
    expect(await verifyAiEditKey(db, EVENT_ID, material.key)).toBeNull();
  });

  it('失効したキーは通らなくなり、一覧にも失効として出る', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, 'AI');
    expect(await revokeAiEditKey(db, EVENT_ID, material.keyId)).toBe(true);
    expect(await verifyAiEditKey(db, EVENT_ID, material.key)).toBeNull();

    const keys = await listAiEditKeys(db, EVENT_ID);
    expect(keys).toHaveLength(1);
    expect(keys[0].revoked).toBe(true);
    // ハッシュや平文は一覧に出ない
    expect(JSON.stringify(keys)).not.toContain('scrypt$');
    expect(JSON.stringify(keys)).not.toContain(material.key);
  });

  it('無いキーの失効は false', async () => {
    const { db } = createFakeDb();
    expect(await revokeAiEditKey(db, EVENT_ID, 'aikey_missing')).toBe(false);
  });
});

describe('findAiEditKeyEvent（キーからのイベント発見）', () => {
  it('発行したキーから所属イベントを特定でき、検索用ハッシュが保存される', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, '自宅のClaude');
    const saved = store.get(keysPath(material.keyId))?.data;
    expect(saved?.keyLookupHash).toBe(aiEditKeyLookupHash(material.key));
    // 検索用ハッシュから平文は復元できない（SHA-256 の16進文字列のみ）
    expect(saved?.keyLookupHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(saved)).not.toContain(material.key);

    const resolved = await findAiEditKeyEvent(db, material.key);
    expect(resolved).toEqual({
      eventId: EVENT_ID,
      keyId: material.keyId,
      label: '自宅のClaude',
    });
  });

  it('複数イベントにキーがあっても、返るのはキーの所属イベントだけ', async () => {
    const { db } = createFakeDb();
    await issueAiEditKey(db, EVENT_ID, 'AI');
    const other = await issueAiEditKey(db, 'event-2', 'AI');
    const resolved = await findAiEditKeyEvent(db, other.key);
    expect(resolved?.eventId).toBe('event-2');
    expect(resolved?.keyId).toBe(other.keyId);
  });

  it('失効したキー・未知のキー・空のキーは特定できない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, 'AI');
    await revokeAiEditKey(db, EVENT_ID, material.keyId);
    expect(await findAiEditKeyEvent(db, material.key)).toBeNull();
    expect(await findAiEditKeyEvent(db, 'unknown-key')).toBeNull();
    expect(await findAiEditKeyEvent(db, '')).toBeNull();
    expect(await findAiEditKeyEvent(db, null)).toBeNull();
  });

  it('検索用ハッシュの無い旧キーは引けない（再発行が必要）', async () => {
    const legacyKey = 'legacy-key-123';
    const { db } = createFakeDb({
      [keysPath('aikey_legacy')]: {
        keyHash: await hashQueueKey(legacyKey),
        label: 'AI',
        revokedAt: null,
      },
    });
    // イベント配下の照合では通るが、発見では引けない
    expect(await verifyAiEditKey(db, EVENT_ID, legacyKey)).not.toBeNull();
    expect(await findAiEditKeyEvent(db, legacyKey)).toBeNull();
  });
});

describe('consumeAiEditQuota（レート制限の消費）', () => {
  it('消費でき、最終利用が記録される', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, 'AI');
    const now = new Date('2026-12-01T10:30:00Z');
    const result = await consumeAiEditQuota(db, EVENT_ID, material.keyId, now);
    expect(result).toEqual({ allowed: true });
    const saved = store.get(keysPath(material.keyId))?.data;
    expect(saved?.quotaMinuteCount).toBe(1);
    expect(saved?.quotaDayCount).toBe(1);
    expect(saved?.lastUsedAt).toBeDefined();
  });

  it('上限まで消費したら次は拒否する', async () => {
    const now = new Date('2026-12-01T10:30:00Z');
    const state = emptyAiEditQuotaState(now);
    const { db } = createFakeDb({
      [keysPath('aikey_test')]: {
        keyHash: 'scrypt$dummy',
        label: 'AI',
        quotaMinuteKey: state.minuteKey,
        quotaMinuteCount: AI_EDIT_RATE_LIMIT_PER_MINUTE,
        quotaDayKey: state.dayKey,
        quotaDayCount: 10,
      },
    });
    const result = await consumeAiEditQuota(db, EVENT_ID, 'aikey_test', now);
    expect(result.allowed).toBe(false);
  });
});

describe('編集履歴', () => {
  it('記録して新しい順に読める', async () => {
    const { db } = createFakeDb();
    await recordAiEditLog(db, EVENT_ID, {
      keyId: 'aikey_1',
      keyLabel: '自宅のClaude',
      action: 'create',
      target: 'notices',
      summary: 'お知らせを追加しました',
    });
    const logs = await listAiEditLogs(db, EVENT_ID);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      keyId: 'aikey_1',
      keyLabel: '自宅のClaude',
      action: 'create',
      target: 'notices',
      summary: 'お知らせを追加しました',
    });
  });
});
