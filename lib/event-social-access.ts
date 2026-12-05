// lib/event-social-access.ts
// SNS 投稿キュー API（キュー確認・完了）の認証を、2種類のキーに広げる
// ための共通ヘルパー。
//
// 接続の一本化（2026-12-05 決定）:
// - 従来の SNS 専用「連携キー」（ヘッダ X-Queue-Key）に加えて、
// - AI設定で発行した「AI編集キー」（ヘッダ X-AI-Key）でも確認できる。
// AI設定で Muse を接続済みの主催者は、SNS 用に別のキーを繋ぎ直す
// 必要がない。どちらか一方でも認証が通ればよい。
// データの持ち方は変えない（キーは従来どおり各コレクションにハッシュで
// 保存され、このヘルパーは照合だけを行う）。
import type { Firestore } from 'firebase-admin/firestore';
import { verifyQueueKey } from './event-social';
import { verifyAiEditKey } from './event-ai-edit';

/** どのキーで認証が通ったか。null は認証失敗。 */
export type SocialQueueAccess = 'queue-key' | 'ai-edit-key';

export async function verifySocialQueueAccess(
  db: Firestore,
  eventId: string,
  presented: {
    queueKey: string | null | undefined;
    aiKey: string | null | undefined;
  },
): Promise<SocialQueueAccess | null> {
  const queueKey =
    typeof presented.queueKey === 'string' ? presented.queueKey.trim() : '';
  if (queueKey) {
    if (await verifyQueueKey(db, eventId, queueKey)) return 'queue-key';
  }
  const aiKey =
    typeof presented.aiKey === 'string' ? presented.aiKey.trim() : '';
  if (aiKey) {
    const verified = await verifyAiEditKey(db, eventId, aiKey);
    if (verified) return 'ai-edit-key';
  }
  return null;
}
