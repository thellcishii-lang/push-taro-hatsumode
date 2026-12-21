'use client';

// components/AdsPublic.tsx
// 広告の公開ページ（広告一覧・広告ページ・クーポンページ・広告主
// ページ）で共用する部品: イベント情報と言語の取得、広告カード、
// クーポン取得ボタン。
// 言語の決まり方は参拝者画面と同じ（端末に保存された個人の選択 →
// イベントのデフォルト → 日本語）。広告の内容そのものは広告主が
// 書いた原文のまま出す（自動翻訳しない。画面の固定文だけ辞書）。
import { useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInAnonymously,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';

export interface PublicAd {
  exhibitorId: string;
  advertiserName: string;
  kind: string;
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
  coupon: { id: string; title: string; description: string } | null;
  company?: import('@/lib/event-coupon').ExhibitorCompany;
  introSections?: import('@/lib/event-coupon').ExhibitorIntroSection[];
  /** 広告主ページの形（ベーシック／LP風）。未設定はベーシック。 */
  pageStyle?: import('@/lib/event-coupon').AdvertiserPageStyle;
  /** LP風ページのスロット（lib/event-lp-page.ts）。未設定は null。 */
  lpPage?: import('@/lib/event-lp-page').ExhibitorLpPage | null;
}

export const AD_ACCENT = '#B3352B';

export const adContainerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 480,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#f8fafc',
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

export const adCardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
};

/** 公開ページ共通: イベント名・言語・広告一覧を読み込む。 */
export function usePublicAds(eventId: string): {
  locale: Locale;
  eventName: string;
  ads: PublicAd[] | null;
} {
  const [locale, setLocale] = useState<Locale>('ja');
  const [eventName, setEventName] = useState('');
  const [ads, setAds] = useState<PublicAd[] | null>(null);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(`event-locale:${eventId}`);
    } catch {
      // 保存が読めなくても続行する
    }
    if (stored) setLocale(normalizeLocale(stored));
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.event) {
          setEventName(String(data.event.name ?? ''));
          if (!stored) setLocale(normalizeLocale(data.event.defaultLocale));
        }
      } catch {
        // イベント名が無くても広告一覧は出す
      }
      try {
        const res = await fetch(`/api/events/${eventId}/ads/public`);
        const data = await res.json().catch(() => ({}));
        setAds(res.ok ? ((data.ads as PublicAd[]) ?? []) : []);
      } catch {
        setAds([]);
      }
    })();
  }, [eventId]);

  return { locale, eventName, ads };
}

/** 広告カード（一覧・広告主ページで共用）。
 * linkless=true のときはプレビュー用に、タイトルをリンクにしない
 * （見た目は同じで、たどれないだけ）。 */
export function AdCard({
  eventId,
  ad,
  locale,
  linkless = false,
}: {
  eventId: string;
  ad: PublicAd;
  locale: Locale;
  linkless?: boolean;
}) {
  return (
    <article style={{ ...adCardStyle, overflow: 'hidden', marginTop: 12 }}>
      {ad.imageUrl &&
        (linkless ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={ad.imageUrl}
            alt={ad.title}
            style={{ width: '100%', height: 180, objectFit: 'cover', display: 'block' }}
          />
        ) : (
          <a href={`/e/${eventId}/ads/${ad.exhibitorId}`} style={{ display: 'block' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={ad.imageUrl}
              alt={ad.title}
              style={{ width: '100%', height: 180, objectFit: 'cover', display: 'block' }}
            />
          </a>
        ))}
      <div style={{ padding: '14px 16px' }}>
        <p style={{ fontSize: 12, fontWeight: 700, color: '#64748b', margin: 0 }}>
          {uiText(locale, 'adsAdvertiser')}:{' '}
          {linkless ? (
            ad.advertiserName
          ) : (
            <a
              href={`/e/${eventId}/advertisers/${ad.exhibitorId}`}
              style={{ color: AD_ACCENT }}
            >
              {ad.advertiserName}
            </a>
          )}
        </p>
        <h3 style={{ fontSize: 17, fontWeight: 800, margin: '6px 0 0' }}>
          {linkless ? (
            ad.title
          ) : (
            <a
              href={`/e/${eventId}/ads/${ad.exhibitorId}`}
              style={{ color: '#0f172a', textDecoration: 'none' }}
            >
              {ad.title}
            </a>
          )}
        </h3>
        {ad.text && (
          <p
            style={{
              fontSize: 14,
              color: '#334155',
              margin: '6px 0 0',
              whiteSpace: 'pre-wrap',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {ad.text}
          </p>
        )}
        {ad.coupon && (
          <p style={{ fontSize: 13.5, fontWeight: 700, color: AD_ACCENT, margin: '10px 0 0' }}>
            🎫 {ad.coupon.title}
          </p>
        )}
      </div>
    </article>
  );
}

/**
 * クーポン取得ボタン。取得には端末認証＋イベント登録が必要:
 * 未登録の端末には登録への案内を出す（登録はプッシュ許可を含むため
 * イベントページ側で行う）。登録済みならその場で取得する。
 */
export function CouponClaimButton({
  eventId,
  couponId,
  locale,
}: {
  eventId: string;
  couponId: string;
  locale: Locale;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [state, setState] = useState<
    'idle' | 'busy' | 'claimed' | 'already' | 'needsRegister' | 'error'
  >('idle');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (!u) {
        signInAnonymously(auth).catch(() => {
          // 失敗しても画面は止めない（ボタンの処理でも再試行する）
        });
      }
    });
    return unsub;
  }, []);

  const handleClaim = async () => {
    setState('busy');
    try {
      // 復元待ち込みの共通ヘルパーで用意する（出店者・主催者など既存の
      // セッションがある端末では、それを壊さずそのまま使う）。
      const current = user ?? (await ensureVisitorUser(auth));
      if (!current) throw new Error('no user');
      const idToken = await current.getIdToken();
      const statusRes = await fetch(
        `/api/events/${eventId}/registration-status`,
        { headers: { Authorization: `Bearer ${idToken}` } },
      );
      const statusData = await statusRes.json().catch(() => ({}));
      if (!statusRes.ok || statusData.registered !== true) {
        setState('needsRegister');
        return;
      }
      const res = await fetch(
        `/api/events/${eventId}/coupons/${couponId}/claim`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error('claim failed');
      setState(data.alreadyClaimed ? 'already' : 'claimed');
    } catch {
      setState('error');
    }
  };

  if (state === 'claimed' || state === 'already') {
    return (
      <p style={{ fontSize: 14.5, fontWeight: 700, color: '#15803d', margin: '12px 0 0' }}>
        ✓ {uiText(locale, state === 'claimed' ? 'adClaimDone' : 'adAlreadyClaimed')}
      </p>
    );
  }
  if (state === 'needsRegister') {
    return (
      <div style={{ marginTop: 12 }}>
        <p style={{ fontSize: 13.5, color: '#475569', margin: 0 }}>
          {uiText(locale, 'adRegisterFirst')}
        </p>
        <a
          href={`/e/${eventId}`}
          style={{
            display: 'block',
            textAlign: 'center',
            marginTop: 10,
            padding: '13px 20px',
            fontWeight: 700,
            fontSize: 15,
            backgroundColor: AD_ACCENT,
            color: '#ffffff',
            borderRadius: 14,
            textDecoration: 'none',
            boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
          }}
        >
          {uiText(locale, 'adGoRegister')}
        </a>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 12 }}>
      <button
        onClick={() => void handleClaim()}
        disabled={state === 'busy'}
        style={{
          width: '100%',
          padding: '13px 20px',
          fontWeight: 700,
          fontSize: 15,
          backgroundColor: AD_ACCENT,
          color: '#ffffff',
          border: 'none',
          borderRadius: 14,
          cursor: 'pointer',
          opacity: state === 'busy' ? 0.6 : 1,
          boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
        }}
      >
        🎫 {uiText(locale, 'adClaimButton')}
      </button>
      {state === 'error' && (
        <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 8 }}>
          {uiText(locale, 'adClaimFailed')}
        </p>
      )}
    </div>
  );
}
