'use client';

// app/e/[eventId]/ads/page.tsx
// 広告一覧（公開ページ）。主催者の承認＋入金確認を通った広告だけが
// 承認が早い順に枠数まで並ぶ（選定はサーバー側 lib/event-ads.ts）。
// 認証なしで閲覧できる。広告の内容は広告主の原文のまま、
// 画面の固定文だけ4言語辞書で出す。
import { useParams } from 'next/navigation';
import { uiText } from '@/lib/ui-text';
import {
  AdCard,
  adContainerStyle,
  usePublicAds,
} from '@/components/AdsPublic';

export default function AdsIndexPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const { locale, eventName, ads } = usePublicAds(eventId);

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '6px 0 0' }}>
        {uiText(locale, 'adsTitle')}
      </h1>

      {ads === null && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {ads !== null && ads.length === 0 && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'adsEmpty')}
        </p>
      )}
      {ads?.map((ad) => (
        <AdCard key={ad.exhibitorId} eventId={eventId} ad={ad} locale={locale} />
      ))}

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
