'use client';

// app/e/[eventId]/advertisers/[exhibitorId]/page.tsx
// 広告主ページ（公開）。広告主の名前と、掲載中の広告・クーポンを出す。
// 掲載中の広告が無い広告主は公開APIに出てこないため、その場合は
// 「見つかりません」になる（v1 は掲載と広告主ページを一体で扱う）。
import { useParams } from 'next/navigation';
import { uiText } from '@/lib/ui-text';
import {
  AdCard,
  adCardStyle,
  adContainerStyle,
  usePublicAds,
} from '@/components/AdsPublic';

export default function AdvertiserPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const { locale, eventName, ads } = usePublicAds(eventId);
  const ad = ads?.find((item) => item.exhibitorId === exhibitorId) ?? null;

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>
      <p
        style={{
          fontSize: 12.5,
          fontWeight: 700,
          color: '#64748b',
          margin: '10px 0 0',
        }}
      >
        {uiText(locale, 'adsAdvertiser')}
      </p>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '4px 0 0' }}>
        {ad ? ad.advertiserName : ''}
      </h1>

      {ads === null && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {ads !== null && !ad && (
        <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
            {uiText(locale, 'adNotFoundTitle')}
          </h2>
          <p style={{ fontSize: 14, color: '#475569', margin: '8px 0 0' }}>
            {uiText(locale, 'adNotFoundBody')}
          </p>
        </section>
      )}
      {ad && (
        <>
          <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 22 }}>
            {uiText(locale, 'advertiserPageAds')}
          </h2>
          <AdCard eventId={eventId} ad={ad} locale={locale} />
        </>
      )}

      <p style={{ marginTop: 24 }}>
        <a
          href={`/e/${eventId}/ads`}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, 'adsTitle')}
        </a>
      </p>
    </main>
  );
}
