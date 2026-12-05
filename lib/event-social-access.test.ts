// lib/event-social-access.test.ts
// SNS キュー認証の一本化（連携キー / AI編集キーのどちらでも通る）の検証。
import { describe, expect, it } from 'vitest';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { verifySocialQueueAccess } from './event-social-access';
import {
  issueQueueKey,
  revokeQueueKey,
} from './event-social';
import { issueAiEditKey, revokeAiEditKey } from './event-ai-edit';

interface DocEntry {
  data: Record<string, unknown>;
}

function createFakeDb() {
  const store = new Map<string, DocEntry>();

  const convert = (data: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      out[key] =
        value instanceof FieldValue ? { toDate: () => new Date() } : value;
    }
    return out;
  };

  function docRef(path: string) {
    const id = path.split('/').pop() ?? path;
    return {
      id,
      path,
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

  function collectionRef(path: string) {
    let autoId = 0;
    return {
      doc: (id?: string) => docRef(`${path}/${id ?? `auto-${++autoId}`}`),
      get: async () => {
        const prefix = `${path}/`;
        const docs: { id: string; data: () => Record<string, unknown> }[] = [];
        for (const [docPath, entry] of store) {
          if (!docPath.startsWith(prefix)) continue;
          const rest = docPath.slice(prefix.length);
          if (rest.includes('/')) continue;
          docs.push({ id: rest, data: () => ({ ...entry.data }) });
        }
        return { docs };
      },
    };
  }

  const db = {
    collection: (name: string) => collectionRef(name),
  };
  return { db: db as unknown as Firestore, store };
}

const EVENT_ID = 'event-1';

describe('verifySocialQueueAccess（SNSキュー認証の一本化）', () => {
  it('連携キー（X-Queue-Key）で通る', async () => {
    const { db } = createFakeDb();
    const material = await issueQueueKey(db, EVENT_ID);
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: material.key,
        aiKey: null,
      }),
    ).resolves.toBe('queue-key');
  });

  it('AI編集キー（X-AI-Key）でも通る', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, 'AI');
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: null,
        aiKey: material.key,
      }),
    ).resolves.toBe('ai-edit-key');
  });

  it('両方のキーが発行されていても、それぞれ通る', async () => {
    const { db } = createFakeDb();
    const queueMaterial = await issueQueueKey(db, EVENT_ID);
    const aiMaterial = await issueAiEditKey(db, EVENT_ID, 'AI');
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: queueMaterial.key,
        aiKey: null,
      }),
    ).resolves.toBe('queue-key');
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: null,
        aiKey: aiMaterial.key,
      }),
    ).resolves.toBe('ai-edit-key');
  });

  it('間違ったキー・キー無しは通らない', async () => {
    const { db } = createFakeDb();
    await issueQueueKey(db, EVENT_ID);
    await issueAiEditKey(db, EVENT_ID, 'AI');
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: 'wrong-key',
        aiKey: null,
      }),
    ).resolves.toBeNull();
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: null,
        aiKey: 'wrong-key',
      }),
    ).resolves.toBeNull();
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, { queueKey: null, aiKey: null }),
    ).resolves.toBeNull();
  });

  it('失効したキーは通らない', async () => {
    const { db } = createFakeDb();
    const queueMaterial = await issueQueueKey(db, EVENT_ID);
    await revokeQueueKey(db, EVENT_ID, queueMaterial.keyId);
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: queueMaterial.key,
        aiKey: null,
      }),
    ).resolves.toBeNull();

    const aiMaterial = await issueAiEditKey(db, EVENT_ID, 'AI');
    await revokeAiEditKey(db, EVENT_ID, aiMaterial.keyId);
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: null,
        aiKey: aiMaterial.key,
      }),
    ).resolves.toBeNull();
  });

  it('別のイベントのキーは通らない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-2', 'AI');
    await expect(
      verifySocialQueueAccess(db, EVENT_ID, {
        queueKey: null,
        aiKey: material.key,
      }),
    ).resolves.toBeNull();
  });
});
