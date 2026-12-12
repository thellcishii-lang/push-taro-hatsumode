'use client';

// app/e/[eventId]/advertisers/[exhibitorId]/page.tsx
// 広告主ページ（公開）。広告主の名前と、掲載中の広告・クーポンを出す。
// 掲載中の広告が無い広告主は公開APIに出てこないため、その場合は
// 「見つかりません」になる（v1 は掲載と広告主ページを一体で扱う）。
// 描画は components/AdvertiserPageView.tsx に共用化してある
// （広告主側の広告主ページプレビューと見た目がずれないようにするため）。
// このページはデータ取得だけを行う。
import { useParams } from 'next/navigation';
import { usePublicAds } from '@/components/AdsPublic';
import AdvertiserPageView from '@/components/AdvertiserPageView';

export default function AdvertiserPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const { locale, eventName, ads } = usePublicAds(eventId);
  const ad = ads?.find((item) => item.exhibitorId === exhibitorId) ?? null;

  return (
    <AdvertiserPageView
      eventId={eventId}
      locale={locale}
      eventName={eventName}
      ad={ad}
      loading={ads === null}
    />
  );
}
