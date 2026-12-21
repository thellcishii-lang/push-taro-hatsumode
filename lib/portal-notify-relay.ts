// lib/portal-notify-relay.ts
// 共通ポータル（マイポータル）への通知中継（サーバー側）。
//
// - 製品側の通知（チャット返信・主催者配信・年始プッシュ）を送る
//   タイミングで、本家の中継 API（POST /api/portal/notify）へも同じ
//   内容を渡す。マイポータルを入れた人は、初詣アプリを開いていなくても
//   ポータルのアイコン側で通知を受け取れる。
// - 製品側の通知は従来どおり送る（ポータル分は追加）。失敗しても
//   例外は投げず、製品側の送信を止めない。
// - シークレット未設定の環境では完全に無動作（portal-link と同じ）。
// - 配信の中継は、ポータル連携の控え（portalLinkSnapshot）がある
//   購読者だけに絞る（未連携の全員へ中継を叩かないため）。
//   通知オフ（pushOptOut）の購読者には中継しない。ポータル側の
//   参加先ミュートは本家側でも判定される。
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, type EventConfig } from './event';
import { resolveLocale, type Locale } from './i18n';
import {
  buildPortalNotifyBody,
  postPortalNotify,
  type PortalNotifyInput,
} from './portal-link-shared';

/** 連携が有効か（シークレット設定済みか）。 */
export function isPortalNotifyEnabled(): boolean {
  return Boolean(process.env.PORTAL_LINK_SECRET?.trim());
}

/** 1人分の中継。失敗しても false を返すだけ。 */
export async function relayPortalNotification(
  memberId: string,
  input: PortalNotifyInput,
): Promise<boolean> {
  if (!isPortalNotifyEnabled()) return false;
  try {
    return await postPortalNotify(buildPortalNotifyBody(memberId, input));
  } catch (error) {
    console.warn('[portal-notify] 中継をスキップ:', error);
    return false;
  }
}

/** 中継先として選ばれた購読者（本人キーと言語） */
export interface PortalRelayRecipient {
  memberId: string;
  locale: Locale;
}

/**
 * 購読者ドキュメント群から中継先を選ぶ（純粋関数）。
 * - ポータル連携の控え（portalLinkSnapshot）がある人だけ
 * - 通知オフ（pushOptOut）の人は除く
 * 言語は購読者の lang をイベント既定で解決する。
 */
export function selectPortalRelayRecipients(
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  eventDefaultLocale: unknown,
): PortalRelayRecipient[] {
  const recipients: PortalRelayRecipient[] = [];
  for (const doc of docs) {
    if (doc.data.pushOptOut === true) continue;
    if (!doc.data.portalLinkSnapshot) continue;
    recipients.push({
      memberId: doc.id,
      locale: resolveLocale(doc.data.lang, eventDefaultLocale),
    });
  }
  return recipients;
}

const MEMBER_PAGE_SIZE = 450;
const RELAY_CONCURRENCY = 20;

/**
 * 配信（主催者プッシュ・年始プッシュ）をポータル連携済みの購読者へ中継する。
 * 言語ごとの文面は呼び出し側が用意する。戻り値は中継できた件数。
 * 失敗しても例外は投げない（配信本体は成立させる）。
 */
export async function relayBroadcastToPortal(
  event: Pick<EventConfig, 'id' | 'defaultLocale' | 'appIconUrl'>,
  textForLocale: (locale: Locale) => { title: string; body: string },
): Promise<number> {
  if (!isPortalNotifyEnabled()) return 0;
  try {
    const subscribersRef = db
      .collection('events')
      .doc(event.id)
      .collection(EVENT_SUBCOLLECTIONS.subscribers);
    let relayed = 0;
    let lastId: string | null = null;
    for (;;) {
      let query = subscribersRef.orderBy('__name__').limit(MEMBER_PAGE_SIZE);
      if (lastId) query = query.startAfter(lastId);
      const snap = await query.get();
      if (snap.empty) break;
      const recipients = selectPortalRelayRecipients(
        snap.docs.map((doc) => ({
          id: doc.id,
          data: (doc.data() ?? {}) as Record<string, unknown>,
        })),
        event.defaultLocale,
      );
      for (let i = 0; i < recipients.length; i += RELAY_CONCURRENCY) {
        const chunk = recipients.slice(i, i + RELAY_CONCURRENCY);
        const results = await Promise.all(
          chunk.map((recipient) => {
            const text = textForLocale(recipient.locale);
            return relayPortalNotification(recipient.memberId, {
              title: text.title,
              body: text.body,
              destinationId: event.id,
              ...(event.appIconUrl ? { iconUrl: event.appIconUrl } : {}),
            });
          }),
        );
        relayed += results.filter(Boolean).length;
      }
      lastId = snap.docs[snap.docs.length - 1].id;
      if (snap.size < MEMBER_PAGE_SIZE) break;
    }
    return relayed;
  } catch (error) {
    console.warn('[portal-notify] 配信の中継をスキップ:', error);
    return 0;
  }
}
