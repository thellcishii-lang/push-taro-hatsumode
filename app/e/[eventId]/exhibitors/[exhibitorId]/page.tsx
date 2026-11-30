'use client';

// app/e/[eventId]/exhibitors/[exhibitorId]/page.tsx
// 出店者ページ（公開）。お店の名前・紹介文・写真と、そのお店の
// 掲載中クーポンを出す。クーポンの取得そのものは来場者トップの
// クーポン一覧で行うため、ここでは取得への導線だけを示す。
// 認証なしで閲覧できる。お店の情報は原文のまま、画面の固定文だけ
// 4言語辞書で出す。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adCardStyle, adContainerStyle } from '@/components/AdsPublic';

interface ExhibitorProfile {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
}

interface ExhibitorCoupon {
  id: string;
  title: string;
  description: string;
}

export default function ExhibitorPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [eventName, setEventName] = useState('');
  const [exhibitor, setExhibitor] = useState<ExhibitorProfile | null>(null);
  const [coupons, setCoupons] = useState<ExhibitorCoupon[]>([]);
  const [loaded, setLoaded] = useState(false);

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
                borderRadius: 14,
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
