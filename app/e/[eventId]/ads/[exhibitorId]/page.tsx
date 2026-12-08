'use client';

// app/e/[eventId]/ads/[exhibitorId]/page.tsx
// 広告ページ（公開）。1件の広告の詳細: 画像・タイトル・本文・
// リンクと、付いているクーポン（取得ボタン付き）。
// 掲載が終わった広告は「見つかりません」になる（未承認・未入金の
// 広告は公開APIに出てこないため、ここでも存在しない扱い）。
// 描画は components/AdPageView.tsx に共用化してある（広告主側の
// 広告プレビューと見た目がずれないようにするため）。このページは
// データ取得だけを行う。
import { useParams } from 'next/navigation';
import { usePublicAds } from '@/components/AdsPublic';
import AdPageView from '@/components/AdPageView';

export default function AdDetailPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const { locale, eventName, ads } = usePublicAds(eventId);
  const ad = ads?.find((item) => item.exhibitorId === exhibitorId) ?? null;

  return (
    <AdPageView
      eventId={eventId}
      locale={locale}
      eventName={eventName}
      ad={ad}
      loading={ads === null}
    />
  );
}
