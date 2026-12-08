'use client';

// components/PageHero.tsx
// 特設サイト（本家 push-taro.com のお店ページ・広告主ページ）と
// 同じ形の「ヒーロー＋赤帯＋戻るリンク」。アプリ側のお店ページ・
// 広告ページ・広告主ページの描画本体（ShopPageView / AdPageView /
// AdvertiserPageView）で共用する。
// ヒーロー: 写真を全幅で敷き、下部に影のグラデーションを重ねて
// イベント名・タイトル・説明文を白文字で載せる。写真が無いときは
// テーマ色（アプリのアクセント色 #B3352B）の地にタイトルを載せる。
// 赤帯: 名前（店名・広告主名）＋イベント名を載せる全幅のバー。
// 戻るリンク: 帯の直下に出す一覧への戻り。プレビューでは
// たどれない見た目だけの要素にする。
// 置き場所の都合で、親（adContainerStyle の余白）を打ち消す
// マイナスマージンで左右と上を端まで広げている。
import { AD_ACCENT } from '@/components/AdsPublic';

export function PageHero({
  imageUrl,
  sub,
  title,
  description,
}: {
  imageUrl: string | null;
  sub: string;
  title: string;
  description?: string;
}) {
  return (
    <div
      style={{
        position: 'relative',
        height: 300,
        overflow: 'hidden',
        backgroundColor: imageUrl ? '#2a1e17' : AD_ACCENT,
        margin: '-16px -16px 0',
      }}
    >
      {imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(to top, rgba(20, 10, 5, 0.62), rgba(20, 10, 5, 0) 55%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 18,
          right: 18,
          bottom: 16,
          color: '#ffffff',
        }}
      >
        {sub && (
          <div
            style={{ fontSize: 11.5, letterSpacing: '0.14em', opacity: 0.92 }}
          >
            {sub}
          </div>
        )}
        <h1
          style={{
            fontSize: 27,
            fontWeight: 800,
            margin: '4px 0 0',
            lineHeight: 1.25,
          }}
        >
          {title}
        </h1>
        {description && (
          <p
            style={{
              margin: '8px 0 0',
              fontSize: 13,
              lineHeight: 1.65,
              whiteSpace: 'pre-wrap',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

export function PageBar({ name, sub }: { name: string; sub: string }) {
  return (
    <div
      style={{
        backgroundColor: AD_ACCENT,
        color: '#ffffff',
        padding: '11px 16px',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        gap: '2px 14px',
        margin: '0 -16px',
      }}
    >
      <span style={{ fontSize: 15, fontWeight: 800, letterSpacing: '0.04em' }}>
        {name}
      </span>
      {sub && (
        <span style={{ fontSize: 12.5, fontWeight: 700, opacity: 0.95 }}>
          {sub}
        </span>
      )}
    </div>
  );
}

const BACK_LINK_STYLE: React.CSSProperties = {
  display: 'inline-block',
  marginTop: 14,
  fontSize: 13,
  fontWeight: 700,
  color: AD_ACCENT,
  textDecoration: 'none',
};

export function PageBackLink({
  href,
  label,
  preview = false,
}: {
  href: string;
  label: string;
  preview?: boolean;
}) {
  if (preview) {
    return <span style={BACK_LINK_STYLE}>← {label}</span>;
  }
  return (
    <a href={href} style={BACK_LINK_STYLE}>
      ← {label}
    </a>
  );
}
