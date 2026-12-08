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
// 出店者本人が自店ページを見たときの「出店者画面に戻る」ボタンは、
// ページ描画そのものには含めず、このページ側で描画の外（上）に
// 置く（プレビューに出てしまう・参拝者の画面に混ざるのを防ぐ）。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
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
    <>
      {ownShop && (
        <div
          style={{
            padding: '16px 16px 0',
            maxWidth: 480,
            margin: '0 auto',
            boxSizing: 'border-box',
            fontFamily: 'sans-serif',
            backgroundColor: '#f8fafc',
          }}
        >
          <a
            href={`/e/${eventId}/redeem`}
            style={{
              display: 'block',
              textAlign: 'center',
              backgroundColor: '#B3352B',
              color: '#ffffff',
              fontSize: 15,
              fontWeight: 800,
              borderRadius: 14,
              padding: '12px 16px',
              textDecoration: 'none',
              boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
            }}
          >
            {uiText(locale, 'backToExhibitor')}
          </a>
        </div>
      )}
      <ShopPageView
        eventId={eventId}
        locale={locale}
        eventName={eventName}
        exhibitor={exhibitor}
        coupons={coupons}
        chatInfo={chatInfo}
        loaded={loaded}
      />
    </>
  );
}
