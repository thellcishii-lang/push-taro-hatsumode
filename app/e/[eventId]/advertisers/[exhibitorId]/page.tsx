'use client';

// app/e/[eventId]/advertisers/[exhibitorId]/page.tsx
// 広告主ページ（公開）。広告主の名前と、掲載中の広告・クーポンを出す。
// 掲載中の広告が無い広告主は公開APIに出てこないため、その場合は
// 「見つかりません」になる（v1 は掲載と広告主ページを一体で扱う）。
import { useParams } from 'next/navigation';
import { redeemText, uiText } from '@/lib/ui-text';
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

      {ad?.company &&
        (ad.company.overview ||
          ad.company.address ||
          ad.company.url ||
          ad.company.email ||
          ad.company.phone) && (
          <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
            <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>
              {redeemText(locale, 'companySectionTitle')}
            </h2>
            {ad.company.overview && (
              <p
                style={{
                  fontSize: 14.5,
                  margin: '10px 0 0',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.7,
                }}
              >
                {ad.company.overview}
              </p>
            )}
            {ad.company.address && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyAddressLabel')}
                </span>
                <br />
                {ad.company.address}
              </p>
            )}
            {ad.company.url && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyUrlLabel')}
                </span>
                <br />
                <a
                  href={ad.company.url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#B3352B', fontWeight: 700, wordBreak: 'break-all' }}
                >
                  {ad.company.url}
                </a>
              </p>
            )}
            {ad.company.email && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyEmailLabel')}
                </span>
                <br />
                <a
                  href={`mailto:${ad.company.email}`}
                  style={{ color: '#B3352B', fontWeight: 700, wordBreak: 'break-all' }}
                >
                  {ad.company.email}
                </a>
              </p>
            )}
            {ad.company.phone && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyPhoneLabel')}
                </span>
                <br />
                <a
                  href={`tel:${ad.company.phone}`}
                  style={{ color: '#B3352B', fontWeight: 700 }}
                >
                  {ad.company.phone}
                </a>
              </p>
            )}
          </section>
        )}

      {ad && ad.introSections && ad.introSections.length > 0 && (
        <section style={{ marginTop: 16 }}>
          {ad.introSections.map((section, index) => (
            <article
              key={index}
              style={{ ...adCardStyle, overflow: 'hidden', marginTop: index === 0 ? 0 : 14 }}
            >
              {section.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={section.imageUrl}
                  alt=""
                  style={{ width: '100%', maxHeight: 240, objectFit: 'cover', display: 'block' }}
                />
              )}
              {section.text && (
                <p
                  style={{
                    fontSize: 14.5,
                    margin: 0,
                    padding: '14px 16px',
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.7,
                  }}
                >
                  {section.text}
                </p>
              )}
            </article>
          ))}
        </section>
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
