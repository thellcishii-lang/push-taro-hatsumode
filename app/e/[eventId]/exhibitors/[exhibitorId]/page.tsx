'use client';

// app/e/[eventId]/exhibitors/[exhibitorId]/page.tsx
// 出店者ページ（公開）。お店の名前・紹介文・写真と、そのお店の
// 掲載中クーポンを出す。クーポンの取得そのものは来場者トップの
// クーポン一覧で行うため、ここでは取得への導線だけを示す。
// 認証なしで閲覧できる。お店の情報は原文のまま、画面の固定文だけ
// 4言語辞書で出す。
// 描画は components/ShopPageView.tsx に共用化してある（出店者側の
// お店プレビューと見た目がずれないようにするため）。このページは
// データ取得だけを行う。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import ShopPageView, {
  type ShopPageChatInfo,
  type ShopPageCoupon,
  type ShopPageExhibitor,
} from '@/components/ShopPageView';

export default function ExhibitorPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [eventName, setEventName] = useState('');
  const [exhibitor, setExhibitor] = useState<ShopPageExhibitor | null>(null);
  const [coupons, setCoupons] = useState<ShopPageCoupon[]>([]);
  const [chatInfo, setChatInfo] = useState<ShopPageChatInfo | null>(null);
  const [loaded, setLoaded] = useState(false);
  // この端末のセッションが、この店の出店者本人なら true。
  // 出店者が自店ページの確認から消込画面へ戻れる導線を出すために使う
  // （お店ページのリンクは来場者向けの画面にしか行けないため）。
  const [ownShop, setOwnShop] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      if (!u) {
        setOwnShop(false);
        return;
      }
      (async () => {
        try {
          const idToken = await u.getIdToken();
          const res = await fetch(`/api/events/${eventId}/exhibitor-me`, {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (!res.ok) {
            setOwnShop(false);
            return;
          }
          const data = await res.json().catch(() => ({}));
          setOwnShop(data.exhibitor?.id === exhibitorId);
        } catch {
          setOwnShop(false);
        }
      })();
    });
    return unsub;
  }, [eventId, exhibitorId]);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(`event-locale:${eventId}`);
    } catch {
      // 保存が読めなくても続行する
    }
    if (stored) setLocale(normalizeLocale(stored));
    (async () => {
      let loc: Locale = stored ? normalizeLocale(stored) : 'ja';
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.event) {
          setEventName(String(data.event.name ?? ''));
          if (!stored) {
            loc = normalizeLocale(data.event.defaultLocale);
            setLocale(loc);
          }
        }
      } catch {
        // イベント名が無くてもお店ページは出す
      }
      try {
        const res = await fetch(
          `/api/events/${eventId}/exhibitors/${exhibitorId}?lang=${loc}`,
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.exhibitor) {
          setExhibitor(data.exhibitor as ShopPageExhibitor);
          setCoupons((data.coupons as ShopPageCoupon[]) ?? []);
          setChatInfo((data.chat as ShopPageChatInfo) ?? null);
        }
      } catch {
        // 取得できなければ「見つかりません」表示にする
      } finally {
        setLoaded(true);
      }
    })();
  }, [eventId, exhibitorId]);

  return (
    <ShopPageView
      eventId={eventId}
      locale={locale}
      eventName={eventName}
      exhibitor={exhibitor}
      coupons={coupons}
      chatInfo={chatInfo}
      ownShop={ownShop}
      loaded={loaded}
    />
  );
}
