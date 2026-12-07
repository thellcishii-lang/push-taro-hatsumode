'use client';

// app/e/[eventId]/exhibitors/[exhibitorId]/page.tsx
// 出店者ページ（公開）。お店の名前・紹介文・写真と、そのお店の
// 掲載中クーポンを出す。クーポンの取得そのものは来場者トップの
// クーポン一覧で行うため、ここでは取得への導線だけを示す。
// 認証なしで閲覧できる。お店の情報は原文のまま、画面の固定文だけ
// 4言語辞書で出す。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adCardStyle, adContainerStyle } from '@/components/AdsPublic';

interface ExhibitorProfile {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  introSections?: { imageUrl: string | null; text: string }[];
}

interface ExhibitorCoupon {
  id: string;
  title: string;
  description: string;
  imageUrl: string | null;
}

export default function ExhibitorPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [eventName, setEventName] = useState('');
  const [exhibitor, setExhibitor] = useState<ExhibitorProfile | null>(null);
  const [coupons, setCoupons] = useState<ExhibitorCoupon[]>([]);
  const [chatInfo, setChatInfo] = useState<{
    visible: boolean;
    inquiryAvailable: boolean;
    openAvailable: boolean;
  } | null>(null);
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
          setExhibitor(data.exhibitor as ExhibitorProfile);
          setCoupons((data.coupons as ExhibitorCoupon[]) ?? []);
          setChatInfo(
            (data.chat as {
              visible: boolean;
              inquiryAvailable: boolean;
              openAvailable: boolean;
            }) ?? null,
          );
        }
      } catch {
        // 取得できなければ「見つかりません」表示にする
      } finally {
        setLoaded(true);
      }
    })();
  }, [eventId, exhibitorId]);

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>

      {ownShop && (
        <p style={{ margin: '12px 0 0' }}>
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
        </p>
      )}

      {!loaded && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {loaded && !exhibitor && (
        <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
            {uiText(locale, 'exhibitorPageNotFound')}
          </h2>
        </section>
      )}
      {exhibitor && (
        <>
          <h1 style={{ fontSize: 22, fontWeight: 800, margin: '8px 0 0' }}>
            {exhibitor.name}
          </h1>
          {exhibitor.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={exhibitor.imageUrl}
              alt={exhibitor.name}
              style={{
                width: '100%',
                borderRadius: 16,
                marginTop: 12,
                display: 'block',
              }}
            />
          )}
          {exhibitor.description && (
            <p
              style={{
                fontSize: 14.5,
                lineHeight: 1.8,
                whiteSpace: 'pre-wrap',
                margin: '12px 0 0',
              }}
            >
              {exhibitor.description}
            </p>
          )}

          {(exhibitor.introSections ?? [])
            .filter((section) => section.imageUrl || section.text.trim())
            .map((section, index) => (
              <section key={index} style={{ marginTop: 20 }}>
                {section.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={section.imageUrl}
                    alt=""
                    style={{
                      width: '100%',
                      borderRadius: 16,
                      display: 'block',
                    }}
                  />
                )}
                {section.text && (
                  <p
                    style={{
                      fontSize: 14.5,
                      lineHeight: 1.8,
                      whiteSpace: 'pre-wrap',
                      margin: '12px 0 0',
                    }}
                  >
                    {section.text}
                  </p>
                )}
              </section>
            ))}

          {chatInfo?.visible &&
            (chatInfo.inquiryAvailable || chatInfo.openAvailable) && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  marginTop: 16,
                }}
              >
                {chatInfo.inquiryAvailable && (
                  <a
                    href={`/e/${eventId}/chat`}
                    style={{
                      display: 'block',
                      textAlign: 'center',
                      backgroundColor: '#19b8a6',
                      color: '#ffffff',
                      fontSize: 15,
                      fontWeight: 800,
                      borderRadius: 14,
                      padding: '12px 16px',
                      textDecoration: 'none',
                      boxShadow: '0 4px 14px rgba(25, 184, 166, 0.35)',
                    }}
                  >
                    💬 {uiText(locale, 'chatInquiryToShop')}
                  </a>
                )}
                {chatInfo.openAvailable && (
                  <a
                    href={`/e/${eventId}/chat/open/${exhibitorId}`}
                    style={{
                      display: 'block',
                      textAlign: 'center',
                      backgroundColor: '#ffffff',
                      color: '#0f766e',
                      fontSize: 15,
                      fontWeight: 800,
                      borderRadius: 14,
                      padding: '12px 16px',
                      textDecoration: 'none',
                      border: '2px solid #19b8a6',
                      boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
                    }}
                  >
                    💬 {uiText(locale, 'chatOpenShopTitle')}
                  </a>
                )}
              </div>
            )}

          <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 24 }}>
            {uiText(locale, 'exhibitorPageCoupons')}
          </h2>
          {coupons.length === 0 ? (
            <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
              {uiText(locale, 'exhibitorPageNoCoupons')}
            </p>
          ) : (
            <>
              {coupons.map((coupon) => (
                <section
                  key={coupon.id}
                  style={{ ...adCardStyle, padding: '14px 16px', marginTop: 10 }}
                >
                  {coupon.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={coupon.imageUrl}
                      alt=""
                      style={{
                        width: '100%',
                        borderRadius: 10,
                        display: 'block',
                        marginBottom: 10,
                      }}
                    />
                  )}
                  <h3 style={{ fontSize: 15.5, fontWeight: 800, margin: 0 }}>
                    {coupon.title}
                  </h3>
                  {coupon.description && (
                    <p
                      style={{
                        fontSize: 13.5,
                        color: '#475569',
                        lineHeight: 1.7,
                        whiteSpace: 'pre-wrap',
                        margin: '6px 0 0',
                      }}
                    >
                      {coupon.description}
                    </p>
                  )}
                </section>
              ))}
              <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
                {uiText(locale, 'exhibitorPageClaimNote')}
              </p>
            </>
          )}
        </>
      )}

      <p style={{ marginTop: 24 }}>
        <a
          href={`/e/${eventId}`}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, 'backToEvent')}
        </a>
      </p>
    </main>
  );
}
