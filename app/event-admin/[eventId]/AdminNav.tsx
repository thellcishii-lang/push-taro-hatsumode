'use client';

// app/event-admin/[eventId]/AdminNav.tsx
// 管理画面の共通ナビ。
// AdminShell のサイドバー（PC）とアコーディオン（スマホ）の中に置かれる。
// plain=true のときはサイドバー用にカード枠なし、通常はスマホ用に
// 白カードの中にアイコン付きメニューを縦に並べる。
// 現在地はどちらもバイオレットの塗りつぶしで示す（承認済みモック準拠）。
// 構造: イベント内の画面では、先頭に「イベント一覧」への戻りリンク、
// その下にイベント名（見出し）、続いてイベントメニュー
// （ダッシュボード → AI連携（番号なし） → ①プッシュ消し込み → ②予約配信 →
// ③クーポン管理 → ④行事予定 → ⑤参拝者画面設定 → ⑥チャット →
// ⑦特設サイト編集 → ⑧広告管理 → ⑨課金管理 → ⑩SNS AI連携）
// を並べ、今どのイベントの中にいるかがサイドバーで分かるようにする。
// 番号はラベル文言（lib/ui-text.ts の nav* ）に含まれる丸数字と、
// 現在地判定に使う key の丸数字でそろえる（2026-12-08 の並び替えで確定）。
// イベントのダッシュボード（/event-admin/[eventId]）を開いた時点で
// サイドバーがこのイベントメニューに切り替わる。
// eventId が無い場合（主催者トップ）はイベント設定を現在地として出し、
// その下に AI連携と特設サイト編集への導線を出す。どちらもイベント単位
// なので、トップからは対象イベントを選んで渡す必要があり、
// aiEvents で受け取ったイベントが1つならそのイベントの画面へ直行、
// 複数ならイベント名付きで1行ずつ並べて選べるようにする。
// イベントが無い場合はどちらの行も出さない（2026-12-22、主催者トップ
// から特設サイトへ辿り着けないという指摘で特設サイト編集を追加）。
// 上限警告バナー（CapWarningBanner）は各画面のコンテンツ側で描画する。
import { Fragment, type ReactNode } from 'react';
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { ADMIN_CARD_BORDER, ADMIN_CARD_SHADOW, ADMIN_VIOLET } from '@/components/AdminBrand';
import { useEventHomeIcon } from '@/components/EventHomeIcon';

function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      {children}
    </svg>
  );
}

const eventIcon = (
  <NavIcon>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </NavIcon>
);

const dashboardIcon = (
  <NavIcon>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </NavIcon>
);

const timetableIcon = (
  <NavIcon>
    <path d="M8 6h13M8 12h13M8 18h13" />
    <circle cx="4" cy="6" r="1" fill="currentColor" />
    <circle cx="4" cy="12" r="1" fill="currentColor" />
    <circle cx="4" cy="18" r="1" fill="currentColor" />
  </NavIcon>
);

const settingsIcon = (
  <NavIcon>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M12 4.6v2.6M12 16.8v2.6M4.6 12h2.6M16.8 12h2.6M6.8 6.8l1.8 1.8M15.4 15.4l1.8 1.8M17.2 6.8l-1.8 1.8M8.6 15.4l-1.8 1.8" />
  </NavIcon>
);

const pushIcon = (
  <NavIcon>
    <path d="M22 2 11 13" />
    <path d="M22 2 15 22l-4-9-9-4z" />
  </NavIcon>
);

const scheduleIcon = (
  <NavIcon>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </NavIcon>
);

const couponsIcon = (
  <NavIcon>
    <path d="M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6z" />
    <path d="M13 5v2M13 11v2M13 17v2" />
  </NavIcon>
);

const billingIcon = (
  <NavIcon>
    <rect x="3" y="6" width="18" height="13" rx="2" />
    <path d="M3 10h18M7 15h4" />
  </NavIcon>
);

const gearIcon = (
  <NavIcon>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </NavIcon>
);

const aiIcon = (
  <NavIcon>
    <path d="M12 3.5 13.7 8.6 19 10.3 13.7 12 12 17.1 10.3 12 5 10.3 10.3 8.6z" />
    <path d="M18.6 15.6l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z" />
  </NavIcon>
);

const itemBaseStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '12px 14px',
  fontSize: 15,
  fontWeight: 700,
  borderRadius: 12,
  textDecoration: 'none',
};

const itemLinkStyle: React.CSSProperties = {
  ...itemBaseStyle,
  color: '#26233B',
};

const itemCurrentStyle: React.CSSProperties = {
  ...itemBaseStyle,
  backgroundColor: ADMIN_VIOLET,
  color: '#ffffff',
  boxShadow: '0 4px 12px rgba(179, 53, 43, 0.30)',
};

const cardNavStyle: React.CSSProperties = {
  marginTop: 18,
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
  padding: 10,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

const plainNavStyle: React.CSSProperties = {
  marginTop: 8,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

// 特設サイト編集の真下に置く「特設サイトを開く」の小さな行
// （公開サイトを別タブで開く。編集画面の下部にあるボタンと同じ導線を
// 左カラムにも置く、2026-12-22 の指摘）。
const itemSubLinkStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '4px 14px 8px 46px',
  fontSize: 13,
  fontWeight: 700,
  color: '#B3352B',
  textDecoration: 'none',
};

const backLinkStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '8px 14px',
  fontSize: 13.5,
  fontWeight: 600,
  color: '#64748b',
  textDecoration: 'none',
};

const eventNameStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '12px 14px 6px',
  fontSize: 16,
  fontWeight: 800,
  color: '#26233B',
};

export function AdminNav({
  eventId,
  eventName,
  current,
  locale,
  plain = false,
  aiEvents,
}: {
  eventId?: string;
  /** イベント内の画面で、メニューの見出しとしてそのイベント名を出す。 */
  eventName?: string;
  current: string;
  locale: Locale;
  /** サイドバー内ではカード枠なしにする（AdminShell が指定）。 */
  plain?: boolean;
  /** 主催者トップ（eventId なし）でのみ使う、AI連携への導線の対象イベント。 */
  aiEvents?: Array<{ id: string; name: string }>;
}) {
  // イベント内の画面では、主催者が管理画面をホーム画面に追加した
  // ときも、そのイベントのアイコン（主催者設定）になるようにする
  // （共通処理: components/EventHomeIcon.tsx）。主催者トップ
  // （eventId なし）では何もしない。
  useEventHomeIcon(eventId ?? '', {
    manifestHref: eventId
      ? `/api/manifest/event/${eventId}/admin`
      : undefined,
  });

  const items: Array<{
    key: string;
    href: string;
    label: string;
    icon: ReactNode;
    /** 行の真下に出す小さな別タブ導線（特設サイトを開く）。 */
    subLink?: { href: string; label: string };
  }> = eventId
    ? [
        { key: 'ダッシュボード', href: `/event-admin/${eventId}`, label: adminText(locale, 'navDashboard'), icon: dashboardIcon },
        // AI連携は番号なしでダッシュボードの直下に置く（2026-12-08 の並び替え）。
        { key: 'AI連携', href: `/event-admin/${eventId}/ai`, label: adminText(locale, 'navAiSettings'), icon: aiIcon },
        { key: '①', href: `/event-admin/${eventId}/push`, label: adminText(locale, 'navPush'), icon: pushIcon },
        { key: '②', href: `/event-admin/${eventId}/schedule`, label: adminText(locale, 'navSchedule'), icon: scheduleIcon },
        { key: '③', href: `/event-admin/${eventId}/coupons`, label: adminText(locale, 'navCoupons'), icon: couponsIcon },
        { key: '④', href: `/event-admin/${eventId}/timetable`, label: adminText(locale, 'navTimetable'), icon: timetableIcon },
        { key: '⑤', href: `/event-admin/${eventId}/settings`, label: adminText(locale, 'navConfig'), icon: gearIcon },
        { key: '⑥', href: `/event-admin/${eventId}/chat`, label: adminText(locale, 'navChat'), icon: pushIcon },
        {
          key: '⑦',
          href: `/event-admin/${eventId}/site`,
          label: adminText(locale, 'navSite'),
          icon: dashboardIcon,
          subLink: {
            href: `https://push-taro.com/hatsumode/site/${eventId}`,
            label: adminText(locale, 'siteOpenSiteButton'),
          },
        },
        { key: '⑧', href: `/event-admin/${eventId}/ads`, label: adminText(locale, 'navAds'), icon: couponsIcon },
        // 課金は別料金オプション。ナビは常時出し、オプション OFF の
        // 契約では課金ページ側で案内文を出す（API が 404 を返す）。
        { key: '⑨', href: `/event-admin/${eventId}/billing`, label: adminText(locale, 'navBilling'), icon: billingIcon },
        { key: '⑩', href: `/event-admin/${eventId}/social`, label: adminText(locale, 'navSocial'), icon: pushIcon },
      ]
    : [
        { key: '設定', href: '/event-admin', label: adminText(locale, 'navSettings'), icon: settingsIcon },
        // AI連携はイベント単位なので、トップではイベント設定の直下に
        // 対象イベントへの行を出す（1つなら素の「AI連携」、複数なら
        // イベント名付きで1行ずつ）。ラベルは AI連携画面の見出しと
        // 同じ aiSettingsTitle を使う（navAiSettings は
        // イベント内メニュー専用）。
        ...(aiEvents ?? []).map((ev) => ({
          key: `AI設定:${ev.id}`,
          href: `/event-admin/${ev.id}/ai`,
          label:
            (aiEvents ?? []).length > 1
              ? `${adminText(locale, 'aiSettingsTitle')}（${ev.name}）`
              : adminText(locale, 'aiSettingsTitle'),
          icon: aiIcon,
        })),
        // 特設サイト編集もイベント単位。AI連携と同じ対象イベントで、
        // その下に同じ形（1つなら素のラベル、複数ならイベント名付き）で出す。
        ...(aiEvents ?? []).map((ev) => ({
          key: `特設サイト編集:${ev.id}`,
          href: `/event-admin/${ev.id}/site`,
          label:
            (aiEvents ?? []).length > 1
              ? `${adminText(locale, 'navSiteEditTitle')}（${ev.name}）`
              : adminText(locale, 'navSiteEditTitle'),
          icon: dashboardIcon,
          subLink: {
            href: `https://push-taro.com/hatsumode/site/${ev.id}`,
            label: adminText(locale, 'siteOpenSiteButton'),
          },
        })),
      ];
  return (
    <nav style={plain ? plainNavStyle : cardNavStyle}>
      {eventId && (
        <>
          <a href="/event-admin" style={backLinkStyle}>
            ← {adminText(locale, 'eventsListTitle')}
          </a>
          {eventName && (
            <div style={eventNameStyle}>
              <span style={{ display: 'flex', color: ADMIN_VIOLET }}>{eventIcon}</span>
              {eventName}
            </div>
          )}
        </>
      )}
      {items.map((item) => (
        <Fragment key={item.href}>
          {item.key === current ? (
            <span style={itemCurrentStyle} aria-current="page">
              <span style={{ display: 'flex', color: '#ffffff' }}>{item.icon}</span>
              {item.label}
            </span>
          ) : (
            <a href={item.href} style={itemLinkStyle}>
              <span style={{ display: 'flex', color: ADMIN_VIOLET }}>{item.icon}</span>
              {item.label}
            </a>
          )}
          {item.subLink && (
            <a
              href={item.subLink.href}
              target="_blank"
              rel="noreferrer"
              style={itemSubLinkStyle}
            >
              {item.subLink.label} ↗
            </a>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
