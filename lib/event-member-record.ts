// lib/event-member-record.ts
// 参拝者の本人確認レコード（members）の存在確認と自己修復。
//
// 日次リセット（full-daily）は members / claims / redemptions を消すが、
// プッシュ購読（subscribers）は消さない（2026-12-21 の決定。閉じている
// 間のプッシュを届けるため）。そのため、リセットをまたいだ登録済み
// 参拝者は「購読はあるが members が無い」状態になる。画面は購読の有無で
// 登録済み（done）と判定しておみくじ等を出すのに、抽選・取得 API が
// members の有無だけで未登録と判定すると、登録済みの人が
// 「先にイベントへ登録してください」で止まる（2027-01-01 元日に発生:
// 12月31日21時の前倒しリセットで members が消え、おみくじが引けなかった）。
//
// ここでは、members が無くても有効な購読（トークンがあり、本人が
// 通知オフにしていない）があれば登録済みとして扱い、members を
// その場で復元する。購読も無い端末は従来どおり未登録。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS } from './event';

/** 購読者ドキュメントが有効な購読を持つか（純関数）。 */
export function hasActiveSubscription(
  data: Record<string, unknown> | null | undefined,
): boolean {
  if (!data || data.pushOptOut === true) return false;
  if (
    Array.isArray(data.fcmTokens) &&
    data.fcmTokens.some((t) => typeof t === 'string' && t)
  ) {
    return true;
  }
  return typeof data.fcmToken === 'string' && data.fcmToken.length > 0;
}

/**
 * 本人確認レコードがあるか確認し、無ければ購読から復元する。
 * 戻り値 true = 登録済みとして進めてよい / false = 未登録。
 */
export async function ensureMemberRecord(
  eventId: string,
  memberId: string,
): Promise<boolean> {
  const eventRef = db.collection('events').doc(eventId);
  const memberRef = eventRef
    .collection(EVENT_SUBCOLLECTIONS.members)
    .doc(memberId);
  const memberSnap = await memberRef.get();
  if (memberSnap.exists) return true;

  const subscriberSnap = await eventRef
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  if (!subscriberSnap.exists || !hasActiveSubscription(subscriberSnap.data())) {
    return false;
  }

  // 日次リセットで消えた本人確認レコードを復元する。deviceUid は
  // ここでは分からない（memberId はそのハッシュ）ため持たせず、
  // 次回の登録・自動付け直しで通常のレコードに揃う。
  await memberRef.set(
    {
      authMethod: 'device',
      restoredFromSubscriber: true,
      createdAt: FieldValue.serverTimestamp(),
      lastRegisteredAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return true;
}
