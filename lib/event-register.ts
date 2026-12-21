// lib/event-register.ts
// Push-taro 初詣 の参拝者登録（events/{eventId} 配下への配置）。
//
// - 本人確認は端末認証のみ（SMS電話認証は無い）。匿名認証の uid
//   （端末に保持される識別子）がその人の識別キーになり、電話番号は
//   一切集めない。登録は「タップで登録」。
// - members/{memberId}: 本人確認レコード。memberId は端末 uid の
//   SHA-256 ハッシュ（'device:' 接頭辞付き）で、uid そのものを
//   ドキュメントIDにしない。方式B（keep-phones）では日次リセットでも
//   残り、イベント終了時に消去される。
// - subscribers/{memberId}: プッシュ購読（FCMトークン）。同じ人でも
//   開く場所（ホーム画面のアプリ／ポータル経由のブラウザ／入れ直した
//   アイコン）ごとに別のトークンになるため、トークンは集合で保持し、
//   後から登録した場所が前の場所の通知を止めないようにする（上限
//   MAX_SUBSCRIBER_TOKENS 件、古い順に外す）。日次リセットでは消さない
//   （閉じている間のプッシュを届けるため）。消去とトピック解除は、
//   本人の通知オフ・引き継ぎ・終了処理・無効トークンの整理でのみ行う。
//   本人が通知をオフにした場合は pushOptOut を立て、許可済み端末の
//   自動付け直し（heal）で勝手に戻らないようにする。
// - 登録者数の上限では登録を止めない（初詣の決定: 上限なし）。
//   契約枠（subscriberCap）は料金段階のデータとして保持するだけで、
//   登録可否には使わない。
import { FieldValue } from 'firebase-admin/firestore';
import { db, messaging } from './firebase-admin';
import { isPortalEventMuted, recordPortalMembership } from './portal';
import { syncUnifiedPortalTile } from './portal-link';
import { EVENT_SUBCOLLECTIONS, EventConfig, jstDateString, localeTopic } from './event';
import { isLocale, normalizeLocale, SUPPORTED_LOCALES, type Locale } from './i18n';
import { getEvent } from './event-store';
import { memberIdForDevice } from './event-coupon';
import { getMemberAlias } from './member-alias';

export type RegistrationRejection =
  | 'not-live'
  | 'before-period'
  | 'after-period';

export type RegistrationDecision =
  | { allowed: true }
  | { allowed: false; reason: RegistrationRejection };

/**
 * 登録可否の判定（純粋関数）。
 * 状態が live で、開催期間内（JST の今日が startDate〜endDate）のときだけ
 * 登録できる。登録者数の上限では止めない（初詣は上限なし）。
 * 手動終了を受け付けたイベントは、期間内でも新規登録を受け付けない。
 */
export function evaluateRegistration(
  event: Pick<EventConfig, 'status' | 'startDate' | 'endDate' | 'manualEndAt'>,
  today: string,
): RegistrationDecision {
  if (event.status !== 'live') return { allowed: false, reason: 'not-live' };
  if (event.manualEndAt) return { allowed: false, reason: 'after-period' };
  if (today < event.startDate) return { allowed: false, reason: 'before-period' };
  if (today > event.endDate) return { allowed: false, reason: 'after-period' };
  return { allowed: true };
}

const REJECTION_RESPONSES: Record<
  RegistrationRejection,
  { status: number; error: string }
> = {
  'not-live': { status: 403, error: 'このイベントは現在登録を受け付けていません' },
  'before-period': { status: 403, error: 'このイベントはまだ開催前です' },
  'after-period': { status: 403, error: 'このイベントは終了しました' },
};

export type RegisterVisitorResult =
  | { ok: true; memberId: string; pushEnabled: boolean }
  | { ok: false; status: number; error: string };

function eventRef(eventId: string) {
  return db.collection('events').doc(eventId);
}

/** 1人分として保持する FCM トークンの上限（開く場所の数ぶん） */
export const MAX_SUBSCRIBER_TOKENS = 5;

/**
 * 購読者ドキュメントから有効な FCM トークンの一覧を取り出す（純関数）。
 * 新形式の fcmTokens（配列）と旧形式の fcmToken（単一）の両方を読む。
 */
export function subscriberTokens(
  data: Record<string, unknown> | null | undefined,
): string[] {
  if (!data) return [];
  const tokens: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'string' && value && !tokens.includes(value)) {
      tokens.push(value);
    }
  };
  if (Array.isArray(data.fcmTokens)) {
    for (const value of data.fcmTokens) push(value);
  }
  push(data.fcmToken);
  return tokens;
}

/**
 * 既存トークン集合へ新しいトークンを加える（純関数）。
 * 新しいトークンは末尾（最新）へ置き、上限を超えた分は古い順に外す。
 * 外したトークンは dropped で返し、呼び出し側がトピックから解除する。
 */
export function mergeSubscriberTokens(
  existing: string[],
  incoming: string,
  cap: number = MAX_SUBSCRIBER_TOKENS,
): { tokens: string[]; dropped: string[] } {
  const tokens = existing.filter((token) => token !== incoming);
  tokens.push(incoming);
  const dropped: string[] = [];
  while (tokens.length > cap) {
    const oldest = tokens.shift();
    if (oldest) dropped.push(oldest);
  }
  return { tokens, dropped };
}

/**
 * 言語別 FCM トピックの所属を「その言語のトピックだけ」に揃え直す。
 *
 * 配信は全言語のトピックへ送られ、未翻訳の言語には日本語の文面が
 * そのまま届く。そのため1つのトークンが2つの言語トピックに残ると、
 * 同じ通知が二重に届く。解除はベストエフォートで、失敗した解除や
 * トークンの差し替えがあると所属がずれていくので、登録・言語変更の
 * たびにここで揃え直して自己修復する。
 *
 * トークンは「開く場所」ごとに別になるため、本人の全トークンを
 * 同じ扱いにする。後から登録した場所が前の場所のトークンを
 * トピックから外して通知を止めることはしない。
 *
 * - droppedTokens（上限超過で集合から外したトークン）は全言語の
 *   トピックから外す。
 * - 保持中の全トークンは、自分の言語以外のトピックから外してから、
 *   自分の言語のトピックへ登録する。
 * - 個々の解除・登録の失敗は握りつぶし（警告ログのみ）、呼び出し元の
 *   登録・言語変更自体は必ず成功させる。
 */
async function syncLocaleTopicMembership(
  eventId: string,
  tokens: string[],
  lang: Locale,
  droppedTokens: string[] = [],
): Promise<void> {
  if (droppedTokens.length > 0) {
    for (const locale of SUPPORTED_LOCALES) {
      try {
        await messaging.unsubscribeFromTopic(
          droppedTokens,
          localeTopic(eventId, locale),
        );
      } catch (error) {
        console.warn('[EVENT] 外したトークンのトピック解除をスキップ:', error);
      }
    }
  }
  if (tokens.length === 0) return;
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === lang) continue;
    try {
      await messaging.unsubscribeFromTopic(tokens, localeTopic(eventId, locale));
    } catch (error) {
      console.warn('[EVENT] トピック解除をスキップ:', error);
    }
  }
  try {
    await messaging.subscribeToTopic(tokens, localeTopic(eventId, lang));
  } catch (error) {
    console.warn('[EVENT] FCMトピック登録をスキップ:', error);
  }
}

/**
 * 端末認証の参拝者登録。本人キーは匿名認証の uid（端末に保持される
 * 識別子）で、members レコードに電話番号は持たない。
 */
export async function registerEventVisitor(
  eventId: string,
  input: {
    deviceUid: string;
    fcmToken: string;
    lang?: string;
    now?: Date;
    /**
     * 登録のきっかけ。'heal' は許可済み端末が開いたときの自動付け直しで、
     * 本人が通知をオフにしている（pushOptOut）場合は登録し直さない。
     * 未指定・'explicit' は本人の明示的な有効化として扱い、オフを解除する。
     */
    source?: 'heal' | 'explicit';
  },
): Promise<RegisterVisitorResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }

  const now = input.now ?? new Date();
  const today = jstDateString(now);
  // ポータル引き継ぎで別名が付いた端末は、本人の memberId で登録する
  const baseMemberId = memberIdForDevice(input.deviceUid);
  const memberId =
    (await getMemberAlias(baseMemberId).catch(() => null)) ?? baseMemberId;
  const subscribersRef = eventRef(eventId).collection(EVENT_SUBCOLLECTIONS.subscribers);
  const membersRef = eventRef(eventId).collection(EVENT_SUBCOLLECTIONS.members);
  const subscriberRef = subscribersRef.doc(memberId);
  const memberRef = membersRef.doc(memberId);

  const [subscriberSnap, memberSnap] = await Promise.all([
    subscriberRef.get(),
    memberRef.get(),
  ]);
  const alreadyRegistered = subscriberSnap.exists;

  const decision = evaluateRegistration(event, today);
  if (!decision.allowed) {
    const response = REJECTION_RESPONSES[decision.reason];
    return { ok: false, status: response.status, error: response.error };
  }

  const batch = db.batch();
  if (!memberSnap.exists) {
    batch.set(memberRef, {
      authMethod: 'device',
      deviceUid: input.deviceUid,
      createdAt: FieldValue.serverTimestamp(),
      lastRegisteredAt: FieldValue.serverTimestamp(),
    });
  } else {
    batch.update(memberRef, { lastRegisteredAt: FieldValue.serverTimestamp() });
  }
  // 言語は個人の選択を優先し、無ければイベントのデフォルト言語で登録する
  const lang = normalizeLocale(input.lang, event.defaultLocale);
  const previousData = alreadyRegistered ? subscriberSnap.data() : undefined;
  // 本人が通知をオフにしている場合、許可済み端末の自動付け直し（heal）では
  // 勝手に戻さない。本人レコードだけ揃えて、購読には触れずに返す。
  // 明示的な有効化（バナーのタップ）ではこの分岐に入らず、オフが解除される。
  if (previousData?.pushOptOut === true && input.source === 'heal') {
    await batch.commit();
    return { ok: true, memberId, pushEnabled: false };
  }
  // トークンは開く場所ごとに別になるため、既存分へ加える形で保持する
  // （後から開いた場所が前の場所の通知を止めない）。上限を超えた古い
  // トークンは外し、トピックからも解除する。
  const { tokens, dropped } = mergeSubscriberTokens(
    subscriberTokens(previousData),
    input.fcmToken,
  );
  // merge で書く: 購読者ドキュメントには入場用QRの保存内容も載るため、
  // 上書きで消さない。
  batch.set(
    subscriberRef,
    {
      memberId,
      // 旧形式の読み取り（単一トークン前提の箇所）向けに最新分も残す
      fcmToken: input.fcmToken,
      fcmTokens: tokens,
      // 明示的な有効化でオフ状態を解除する
      pushOptOut: false,
      lang,
      registeredDate: today,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();

  // マルチテナント（ポータル）の参加先リストへ記録する（失敗しても
  // 登録自体は成立させる）。
  try {
    await recordPortalMembership(memberId, eventId);
  } catch (error) {
    console.warn('[portal] 参加先の記録に失敗:', error);
  }

  // 共通ポータル（本家）へも参加先タイルを登録する（失敗しても登録自体は
  // 成立させる。シークレット未設定の間は無動作）。
  try {
    await syncUnifiedPortalTile(event, memberId, { force: true });
  } catch (error) {
    console.warn('[portal-link] 共通ポータルへの登録に失敗:', error);
  }

  // 配信は言語別 FCM トピック宛て。所属を毎回揃え直す（失敗しても
  // 登録自体は成立させる）。ポータルで通知オフの間は付け直さない。
  const portalMuted = await isPortalEventMuted(eventId, memberId).catch(
    () => false,
  );
  if (!portalMuted) {
    await syncLocaleTopicMembership(eventId, tokens, lang, dropped);
  }

  return { ok: true, memberId, pushEnabled: true };
}

export type UpdateLanguageResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * 登録済み購読者の言語を変更する（参拝者画面の言語切替から呼ぶ）。
 * 購読者レコードの lang と、言語別 FCM トピックの付け替えを一緒に行う。
 */
export async function updateSubscriberLanguage(
  eventId: string,
  memberId: string,
  lang: Locale,
): Promise<UpdateLanguageResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  const ref = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '登録が見つかりません' };
  }
  const data = snap.data() ?? {};
  const previous = normalizeLocale(data.lang, event.defaultLocale);
  if (previous === lang) return { ok: true };

  await ref.update({ lang, updatedAt: FieldValue.serverTimestamp() });

  const tokens = subscriberTokens(data);
  const portalMuted =
    tokens.length > 0
      ? await isPortalEventMuted(eventId, memberId).catch(() => false)
      : false;
  if (tokens.length > 0 && !portalMuted) {
    // 旧言語だけでなく、自分の言語以外の全トピックから外して揃え直す
    // （過去に解除が失敗して残っていても、ここで修復される）。
    await syncLocaleTopicMembership(eventId, tokens, lang);
  }
  return { ok: true };
}

export type RegistrationStatusResult =
  | { ok: true; registered: boolean; pushEnabled: boolean }
  | { ok: false; status: number; error: string };

/**
 * 本人の購読者レコードが「いまの登録分」として残っているかを返す。
 *
 * 判定はトークンの有無そのもの（本人が通知をオフにした場合は除く）。
 * 購読は日次リセットでは消さないため、残っているレコードはイベント
 * 期間中ずっと有効な購読になる。registeredDate と今日の比較ではいけない:
 * 年越しの前倒しリセット（12月31日 21:00 実行・対象日は翌1月1日）を
 * またいだ登録は、registeredDate が 12月31日のまま元日の購読者として
 * 保持される（resetDateKeyFor が 1月1日分を済みとして扱うため）。
 *
 * pushEnabled は registered と同値で、画面が「通知が有効か」を
 * 現在の開き方ではなく本人の実際の購読で表示するために返す。
 */
export async function getVisitorRegistrationStatus(
  eventId: string,
  memberId: string,
): Promise<RegistrationStatusResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  const snap = await eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  const data = snap.exists ? snap.data() : undefined;
  const pushEnabled =
    snap.exists &&
    data?.pushOptOut !== true &&
    subscriberTokens(data).length > 0;
  return { ok: true, registered: pushEnabled, pushEnabled };
}

export type DisablePushResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * 本人が通知をオフにする。全トークンを全言語の FCM トピックから外し、
 * トークンを空にして pushOptOut を立てる（許可済み端末の自動付け直しで
 * 勝手に戻らないため）。購読者ドキュメント自体は残す（入場用QRの
 * 保存内容を消さない）。再度オンにする場合は、登録バナーの明示的な
 * 有効化で pushOptOut が解除され、その端末のトークンが登録される。
 * トピック解除の失敗は握りつぶし（警告ログのみ）、オフ自体は成立させる。
 */
export async function disableEventPush(
  eventId: string,
  memberId: string,
): Promise<DisablePushResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  const ref = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId);
  const snap = await ref.get();
  const tokens = snap.exists ? subscriberTokens(snap.data()) : [];

  if (tokens.length > 0) {
    for (const locale of SUPPORTED_LOCALES) {
      try {
        await messaging.unsubscribeFromTopic(tokens, localeTopic(eventId, locale));
      } catch (error) {
        console.warn('[EVENT] 通知オフのトピック解除をスキップ:', error);
      }
    }
  }

  if (snap.exists) {
    await ref.update({
      fcmTokens: [],
      fcmToken: '',
      pushOptOut: true,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    // レコードが無い場合も、自動付け直しで戻らないようオフ状態を記録する
    await ref.set(
      {
        memberId,
        fcmTokens: [],
        fcmToken: '',
        pushOptOut: true,
        lang: event.defaultLocale,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }
  return { ok: true };
}
