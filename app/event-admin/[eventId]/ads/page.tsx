'use client';

// app/event-admin/[eventId]/ads/page.tsx
// Push-taro 初詣 主催者向けの広告管理画面。
// 広告主・出店者が出した広告は、申請版（pending）がここで承認されて
// 初めて掲載版（live）になり、公開ページに出る。差し戻すと申請版は
// 破棄され、掲載版はそのまま残る。承認は料金が有料でも無料でも必要で、
// 有料の場合は入金確認（手動記録）も必要。クーポンも広告と一緒に
// 承認され、掲載と同時に有効化される（lib/event-ads.ts）。
// 画面の固定文は4言語辞書（lib/ui-text.ts の ADMIN_TEXT）。
// 広告設定（オン/オフ・掲載枠数・料金）と広告オプションの申し込みも
// ここに置く（2026-12-11、参拝者画面設定から移設。「広告は広告のところ」）。
// ログイン後は共通シェル（components/AdminShell）を使う。
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { AdminPasswordReset } from '@/components/AdminPasswordReset';
import type { Locale } from '@/lib/i18n';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  ADMIN_PAGE_BG,
  AdminBrandBar,
  ButtonSpinner,
  adminButtonContentStyle,
  adminErrorTextStyle,
  adminFeedbackStyle,
  adminPageTitleStyle,
} from '@/components/AdminBrand';
import { adminText, uiText } from '@/lib/ui-text';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';
import { AdsEnabledToggle } from '@/components/AdsEnabledToggle';
import CouponImagePicker from '@/components/CouponImagePicker';
import ExhibitorIntroSectionsEditor from '@/components/ExhibitorIntroSectionsEditor';
import type {
  ExhibitorCompany,
  ExhibitorIntroSection,
} from '@/lib/event-coupon';
import { OptionApplyBlock } from '@/components/OptionApplyBlock';

interface AdCouponContent {
  title: string;
  description: string;
}

interface AdContent {
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
  coupon: AdCouponContent | null;
}

interface AdPlacement {
  status: string;
  monthlyAmount: number;
  paidAt: string | null;
  paidNote: string | null;
  /** 発行済みの支払いリンク（未発行・入金確認後は null）。 */
  checkoutUrl?: string | null;
}

/** 支払いリンクを発行できる状態か（広告一覧APIの paymentLink）。 */
interface PaymentLinkAvailability {
  available: boolean;
  reason:
    | 'price-unset'
    | 'free'
    | 'billing-option-off'
    | 'stripe-not-configured'
    | null;
}

interface AdminAdItem {
  exhibitorId: string;
  shopName: string;
  /** アカウントの種類（'shop' = 出店者 / 'advertiser' = 広告主） */
  kind: string;
  ad: {
    live: AdContent | null;
    pending: AdContent | null;
    pendingSubmittedAt: string | null;
    approvedAt: string | null;
    lastRejectedAt: string | null;
    couponId: string | null;
  };
  placement: AdPlacement | null;
  published: boolean;
}

interface AdminAdvertiserItem {
  exhibitorId: string;
  name: string;
  email: string | null;
  /** パスワード発行済みかどうか（出店者一覧のバッジと同じ）。 */
  hasAccessCode: boolean;
  imageUrl: string | null;
  introSections: ExhibitorIntroSection[];
  company: ExhibitorCompany;
  /** 広告主ページの形（ベーシック／LP風）。旧応答では未設定。 */
  pageStyle?: 'basic' | 'lp';
  adStatus: 'none' | 'pending' | 'live';
  loginEnabled: boolean;
  placement: AdPlacement | null;
}

interface AdminAdsApplicationItem {
  id: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string | null;
  message: string | null;
  exhibitorId: string;
  status: 'awaiting_payment' | 'active';
  amount: number | null;
  checkoutUrl: string | null;
  createdAt: string;
  paidAt: string | null;
}

const VIOLET = '#B3352B';

/** 広告主一覧で既定表示する件数（残りはアコーディオンに畳む）。 */
const ADVERTISER_PREVIEW_COUNT = 2;

const containerStyle: React.CSSProperties = {
  padding: '20px 16px 48px',
  maxWidth: 880,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: ADMIN_PAGE_BG,
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 12,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 12,
};

const primaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(179, 53, 43, 0.25)',
};

const approveButtonStyle: React.CSSProperties = {
  padding: '8px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 12,
  border: 'none',
  backgroundColor: '#16a34a',
  color: '#ffffff',
  cursor: 'pointer',
};

const rejectButtonStyle: React.CSSProperties = {
  padding: '8px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 12,
  border: '1px solid #fca5a5',
  backgroundColor: '#ffffff',
  color: '#b91c1c',
  cursor: 'pointer',
};

const paymentButtonStyle: React.CSSProperties = {
  padding: '8px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 12,
  border: 'none',
  backgroundColor: VIOLET,
  color: '#ffffff',
  cursor: 'pointer',
};

const paymentSubButtonStyle: React.CSSProperties = {
  padding: '8px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 12,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  color: '#475569',
  cursor: 'pointer',
};

function linkBadgeStyle(linked: boolean): React.CSSProperties {
  return {
    display: 'inline-block',
    padding: '3px 12px',
    fontSize: 12,
    fontWeight: 700,
    borderRadius: 999,
    whiteSpace: 'nowrap',
    ...(linked
      ? { backgroundColor: '#D9F5E3', color: '#15803d' }
      : { backgroundColor: '#E8EAF1', color: '#5B6472' }),
  };
}

/** 一覧の行ボタン（出店者一覧と同じ丸ボタン）。 */
const rowButtonStyle: React.CSSProperties = {
  padding: '5px 12px',
  fontSize: 12.5,
  fontWeight: 600,
  borderRadius: 999,
  border: '1px solid #D9D4EC',
  backgroundColor: '#ffffff',
  color: VIOLET,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

const badgeStyle = (bg: string): React.CSSProperties => ({
  backgroundColor: bg,
  color: '#ffffff',
  borderRadius: 6,
  padding: '3px 10px',
  fontWeight: 700,
  fontSize: 12,
});

function dateLabel(iso: string | null, locale: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function AdPreview({
  content,
  locale,
}: {
  content: AdContent;
  locale: Locale;
}) {
  return (
    <div style={{ marginTop: 10 }}>
      {content.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={content.imageUrl}
          alt={content.title}
          style={{
            width: 240,
            maxWidth: '100%',
            height: 150,
            objectFit: 'cover',
            borderRadius: 10,
            border: '1px solid #e2e8f0',
            display: 'block',
          }}
        />
      )}
      <p style={{ fontSize: 15, fontWeight: 800, margin: '10px 0 0' }}>
        {content.title}
      </p>
      {content.text && (
        <p style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
          {content.text}
        </p>
      )}
      {content.linkUrl && (
        <p style={{ fontSize: 13, margin: '6px 0 0', wordBreak: 'break-all' }}>
          <a href={content.linkUrl} target="_blank" rel="noreferrer">
            {content.linkUrl}
          </a>
        </p>
      )}
      {content.coupon && (
        <div
          style={{
            marginTop: 10,
            padding: '10px 12px',
            border: '1px dashed #cbd5e1',
            borderRadius: 10,
            backgroundColor: '#f8fafc',
          }}
        >
          <span style={badgeStyle('#0e7490')}>
            {adminText(locale, 'adsCouponLabel')}
          </span>
          <p style={{ fontSize: 14, fontWeight: 700, margin: '8px 0 0' }}>
            {content.coupon.title}
          </p>
          {content.coupon.description && (
            <p style={{ fontSize: 13, margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
              {content.coupon.description}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function EventAdsAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [eventName, setEventName] = useState('');
  const [ads, setAds] = useState<AdminAdItem[]>([]);
  const [adsEnabled, setAdsEnabled] = useState(false);
  const [adsOptionEnabled, setAdsOptionEnabled] = useState(true);
  const [adsPrice, setAdsPrice] = useState<number | null>(null);
  const [paymentLinkAvailability, setPaymentLinkAvailability] =
    useState<PaymentLinkAvailability | null>(null);
  const [issuingLinkId, setIssuingLinkId] = useState<string | null>(null);
  const [copiedLinkUrl, setCopiedLinkUrl] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState('');
  const [advertisers, setAdvertisers] = useState<AdminAdvertiserItem[]>([]);
  const [applications, setApplications] = useState<AdminAdsApplicationItem[]>([]);
  const [adsApplicationEnabled, setAdsApplicationEnabled] = useState(false);
  const [advertiserName, setAdvertiserName] = useState('');
  const [advertiserEmail, setAdvertiserEmail] = useState('');
  const [advertiserMessage, setAdvertiserMessage] = useState('');
  const [addingAdvertiser, setAddingAdvertiser] = useState(false);
  // パスワード再発行中の広告主（出店者一覧と同じ再発行APIを使う）。
  const [reissuingId, setReissuingId] = useState<string | null>(null);
  // 広告主の編集（行の下に開くインラインフォーム。出店者一覧と同じ形）と削除。
  const [editingAdvertiserId, setEditingAdvertiserId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{
    name: string;
    email: string;
    imageUrl: string | null;
    introSections: ExhibitorIntroSection[];
    company: {
      overview: string;
      address: string;
      url: string;
      email: string;
      phone: string;
    };
  }>({
    name: '',
    email: '',
    imageUrl: null,
    introSections: [],
    company: { overview: '', address: '', url: '', email: '', phone: '' },
  });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // 広告主一覧のアコーディオンの開閉（既定は先頭2社だけ表示）。
  const [advertisersExpanded, setAdvertisersExpanded] = useState(false);
  const [togglingApplication, setTogglingApplication] = useState(false);
  // 広告設定フォーム（オン/オフ・掲載枠数・料金）。初期値はイベント取得で入れる。
  const [settingsEnabled, setSettingsEnabled] = useState(false);
  const [settingsSlots, setSettingsSlots] = useState('5');
  const [settingsPrice, setSettingsPrice] = useState('');
  const [settingsMessage, setSettingsMessage] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  /** 広告オプションの申込リンク（未設定なら null＝受付準備中）。 */
  const [adsPaymentLink, setAdsPaymentLink] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const callApi = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const res = await fetch(path, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...(init?.headers ?? {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data.error ?? adminText(locale, 'apiError', { status: String(res.status) }));
      return data;
    },
    [user, locale],
  );

  const loadAds = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}/ads`);
      setAds((data.ads as AdminAdItem[]) ?? []);
      setAdvertisers((data.advertisers as AdminAdvertiserItem[]) ?? []);
      setApplications((data.applications as AdminAdsApplicationItem[]) ?? []);
      setAdsApplicationEnabled(data.adsApplicationEnabled === true);
      setAdsEnabled(data.adsEnabled === true);
      setAdsOptionEnabled(data.adsOptionEnabled === true);
      setAdsPrice(typeof data.adsPrice === 'number' ? data.adsPrice : null);
      setPaymentLinkAvailability(
        data.paymentLink && typeof data.paymentLink === 'object'
          ? (data.paymentLink as PaymentLinkAvailability)
          : null,
      );
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(e instanceof Error ? e.message : adminText(locale, 'loadFailed'));
    }
  }, [user, eventId, callApi, locale]);

  const loadEventName = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}`);
      if (typeof data.event?.name === 'string') setEventName(data.event.name);
      setSettingsEnabled(data.event?.adsEnabled === true);
      setSettingsSlots(String(data.event?.adsSlots ?? 5));
      setSettingsPrice(
        typeof data.event?.adsPrice === 'number' ? String(data.event.adsPrice) : '',
      );
      setAdsPaymentLink(
        typeof data.options?.adsPaymentLink === 'string'
          ? data.options.adsPaymentLink
          : null,
      );
    } catch {
      // 名前が読み込めなくても広告管理は止めない
    }
  }, [user, eventId, callApi]);

  useEffect(() => {
    if (user) {
      void loadAds();
      void loadEventName();
    }
  }, [user, loadAds, loadEventName]);

  const handleLogin = async () => {
    setBusy(true);
    setMessage('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setMessage(adminText(locale, 'loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddAdvertiser = async () => {
    setAddingAdvertiser(true);
    setAdvertiserMessage('');
    try {
      const result = await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'POST',
        body: JSON.stringify({
          name: advertiserName,
          email: advertiserEmail,
          kind: 'advertiser',
        }),
      });
      setAdvertiserName('');
      setAdvertiserEmail('');
      setAdvertiserMessage(
        adminText(
          locale,
          result?.mailSent === false
            ? 'adsAdvertiserAddedMailFailed'
            : 'adsAdvertiserAdded',
        ),
      );
      await loadAds();
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsAdvertiserAddFailed'),
      );
    } finally {
      setAddingAdvertiser(false);
    }
  };

  // 広告主のパスワード再発行。再発行すると旧パスワードは即失効し、
  // 新パスワードが登録メールへ送られる（広告主表記のメール。出店者と
  // 同じAPI・同じ仕組み）。メール未登録なら、その場で入力してもらう。
  const handleReissueAdvertiser = async (advertiser: AdminAdvertiserItem) => {
    if (!window.confirm(adminText(locale, 'advertiserReissueConfirm'))) return;
    let email = advertiser.email;
    if (!email) {
      const entered = window.prompt(adminText(locale, 'exhibitorEmailPrompt'));
      if (!entered || !entered.trim()) return;
      email = entered.trim();
    }
    setReissuingId(advertiser.exhibitorId);
    setActionMessage('');
    try {
      const result = await callApi(
        `/api/events/${eventId}/exhibitors/${advertiser.exhibitorId}/password`,
        {
          method: 'POST',
          body: JSON.stringify(email !== advertiser.email ? { email } : {}),
        },
      );
      setActionMessage(
        adminText(
          locale,
          result?.mailSent === false
            ? 'exhibitorReissueMailFailed'
            : 'exhibitorReissued',
        ),
      );
      await loadAds();
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorReissueFailed'),
      );
    } finally {
      setReissuingId(null);
    }
  };

  // 広告主の編集フォームを開く（現在の値を入れた状態で）。
  const handleStartEditAdvertiser = (advertiser: AdminAdvertiserItem) => {
    setEditingAdvertiserId(advertiser.exhibitorId);
    setEditForm({
      name: advertiser.name,
      email: advertiser.email ?? '',
      imageUrl: advertiser.imageUrl ?? null,
      introSections: advertiser.introSections ?? [],
      company: {
        overview: advertiser.company?.overview ?? '',
        address: advertiser.company?.address ?? '',
        url: advertiser.company?.url ?? '',
        email: advertiser.company?.email ?? '',
        phone: advertiser.company?.phone ?? '',
      },
    });
    setEditError('');
    setActionMessage('');
  };

  // 広告主の編集を保存する（出店者と同じAPI。種類は広告主のまま）。
  // パスワードは変わらない（サーバー側で触らない）。
  const handleSaveAdvertiser = async (advertiser: AdminAdvertiserItem) => {
    setEditSaving(true);
    setEditError('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'PATCH',
        body: JSON.stringify({
          exhibitorId: advertiser.exhibitorId,
          name: editForm.name,
          email: editForm.email,
          kind: 'advertiser',
          imageUrl: editForm.imageUrl,
          introSections: editForm.introSections,
          company: editForm.company,
        }),
      });
      setEditingAdvertiserId(null);
      setActionMessage(adminText(locale, 'advertiserUpdated'));
      await loadAds();
    } catch (e) {
      setEditError(
        e instanceof Error ? e.message : adminText(locale, 'advertiserUpdateFailed'),
      );
    } finally {
      setEditSaving(false);
    }
  };

  // 広告主の削除。履歴（クーポン・店舗課金・広告）がある広告主はサーバーが
  // 409 で理由を返して断るので、その理由をそのまま出す。
  const handleDeleteAdvertiser = async (advertiser: AdminAdvertiserItem) => {
    if (
      !window.confirm(
        adminText(locale, 'advertiserDeleteConfirm', { name: advertiser.name }),
      )
    )
      return;
    setDeletingId(advertiser.exhibitorId);
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'DELETE',
        body: JSON.stringify({ exhibitorId: advertiser.exhibitorId }),
      });
      if (editingAdvertiserId === advertiser.exhibitorId)
        setEditingAdvertiserId(null);
      setActionMessage(adminText(locale, 'advertiserDeleted'));
      await loadAds();
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'advertiserDeleteFailed'),
      );
    } finally {
      setDeletingId(null);
    }
  };

  // 広告主ページ画像のアップロード（出店者と同じAPI）。
  const uploadAdvertiserPhoto = useCallback(
    async (file: File): Promise<string> => {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/events/${eventId}/exhibitors/photo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.url !== 'string') {
        throw new Error(
          data.error ?? adminText(locale, 'couponImageUploadFailed'),
        );
      }
      return data.url as string;
    },
    [user, eventId, locale],
  );

  const handleToggleApplication = async (enabled: boolean) => {
    setTogglingApplication(true);
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ adsApplicationEnabled: enabled }),
      });
      setAdsApplicationEnabled(enabled);
      setActionMessage(adminText(locale, 'adsApplicationToggleSaved'));
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setTogglingApplication(false);
    }
  };

  const handleSaveAdsSettings = async () => {
    const slots = Number(settingsSlots);
    const price = settingsPrice.trim() === '' ? null : Number(settingsPrice);
    setSettingsSaving(true);
    setSettingsMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          adsEnabled: settingsEnabled,
          adsSlots: slots,
          adsPrice: price,
        }),
      });
      setAdsEnabled(settingsEnabled);
      setAdsPrice(price);
      setSettingsMessage(
        adminText(
          locale,
          settingsEnabled ? 'adsSettingsSavedOn' : 'adsSettingsSavedOff',
        ),
      );
    } catch (e) {
      setSettingsMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsSettingsSaveFailed'),
      );
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleReview = async (item: AdminAdItem, action: 'approve' | 'reject') => {
    setActingId(item.exhibitorId);
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}/ads/${item.exhibitorId}/${action}`, {
        method: 'POST',
      });
      await loadAds();
      setActionMessage(
        adminText(locale, action === 'approve' ? 'adsApprovedMessage' : 'adsRejectedMessage'),
      );
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setActingId(null);
    }
  };

  const handlePayment = async (
    item: { exhibitorId: string },
    action: 'paid' | 'unpaid' | 'canceled',
  ) => {
    setActingId(item.exhibitorId);
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}/ads/${item.exhibitorId}/payment`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await loadAds();
      setActionMessage(adminText(locale, 'adsPaymentDoneMessage'));
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setActingId(null);
    }
  };

  const handleIssuePaymentLink = async (item: { exhibitorId: string }) => {
    setIssuingLinkId(item.exhibitorId);
    setActionMessage('');
    try {
      await callApi(
        `/api/events/${eventId}/ads/${item.exhibitorId}/payment-link`,
        { method: 'POST' },
      );
      await loadAds();
      setActionMessage(adminText(locale, 'adsPaymentLinkIssuedMessage'));
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setIssuingLinkId(null);
    }
  };

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkUrl(url);
    } catch {
      // コピーできなくてもリンク自体は表示されている
    }
  };

  if (!authReady) return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;

  if (!user) {
    return (
      <main style={{ ...containerStyle, maxWidth: 480 }}>
        <AdminBrandBar right={<AdminLanguageSelect locale={locale} onChange={setLocale} />} />
        <section style={{ ...cardStyle, padding: 24, marginTop: 16 }}>
          <h1 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 16px' }}>{adminText(locale, 'adminLoginTitle')}</h1>
          <label style={labelStyle}>
            {adminText(locale, 'emailLabel')}
            <input style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'passwordLabel')}
            <input style={inputStyle} type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button onClick={handleLogin} disabled={busy} style={{ ...primaryButtonStyle, width: '100%' }}>
            <span style={adminButtonContentStyle}>
              {busy && <ButtonSpinner />}
              {adminText(locale, 'loginButton')}
            </span>
          </button>
          {message && <p style={{ color: '#b91c1c', marginTop: 12, fontSize: 14 }}>{message}</p>}
          <AdminPasswordReset locale={locale} email={email} />
        </section>
      </main>
    );
  }

  const paidRequired = adsPrice !== null && adsPrice > 0;
  // 広告主一覧は先頭 ADVERTISER_PREVIEW_COUNT 社だけを既定表示し、
  // 残りはアコーディオンに畳む（出店者一覧と同じ形）。
  const visibleAdvertisers = advertisersExpanded
    ? advertisers
    : advertisers.slice(0, ADVERTISER_PREVIEW_COUNT);
  const hiddenAdvertiserCount = advertisers.length - ADVERTISER_PREVIEW_COUNT;
  const pendingItems = ads.filter((item) => item.ad.pending);
  const liveItems = ads.filter((item) => item.ad.live);

  const paymentLinkUnavailableText = ():
    | 'adsPaymentLinkUnavailablePriceUnset'
    | 'adsPaymentLinkUnavailableBillingOptionOff'
    | 'adsPaymentLinkUnavailableStripeNotConfigured'
    | null => {
    switch (paymentLinkAvailability?.reason) {
      case 'price-unset':
        return 'adsPaymentLinkUnavailablePriceUnset';
      case 'billing-option-off':
        return 'adsPaymentLinkUnavailableBillingOptionOff';
      case 'stripe-not-configured':
        return 'adsPaymentLinkUnavailableStripeNotConfigured';
      default:
        return null;
    }
  };

  const paymentBlock = (item: { exhibitorId: string; placement: AdPlacement | null }) => {
    // 料金0円は支払い自体が無いので出さない。料金未設定の間は
    // 発行できない理由だけを見せる（料金を入れれば発行できる）。
    if (adsPrice === 0) return null;
    const status = item.placement?.status ?? 'unpaid';
    const acting = actingId === item.exhibitorId;
    const issuing = issuingLinkId === item.exhibitorId;
    const linkAvailable = paymentLinkAvailability?.available === true;
    const unavailableKey = paymentLinkUnavailableText();
    const checkoutUrl =
      status !== 'active' ? (item.placement?.checkoutUrl ?? null) : null;
    return (
      <div
        style={{
          marginTop: 12,
          paddingTop: 12,
          borderTop: '1px solid #e2e8f0',
        }}
      >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        {status === 'active' ? (
          <span style={badgeStyle('#16a34a')}>
            {adminText(locale, 'adsPaymentPaidBadge')}
          </span>
        ) : status === 'canceled' ? (
          <span style={badgeStyle('#64748b')}>
            {adminText(locale, 'adsPaymentCanceledBadge')}
          </span>
        ) : (
          <span style={badgeStyle('#d97706')}>
            {adminText(locale, 'adsPaymentUnpaidBadge')}
          </span>
        )}
        {item.placement?.monthlyAmount ? (
          <span style={{ fontSize: 12.5, color: '#64748b' }}>
            {adminText(locale, 'adsAmountLabel', {
              amount: item.placement.monthlyAmount.toLocaleString(),
            })}
          </span>
        ) : null}
        {item.placement?.paidAt && (
          <span style={{ fontSize: 12.5, color: '#64748b' }}>
            {adminText(locale, 'adsPaidAtLabel', {
              date: dateLabel(item.placement.paidAt, locale),
            })}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {status !== 'active' && (
          <>
            <button
              onClick={() => void handleIssuePaymentLink(item)}
              disabled={issuing || acting || !linkAvailable}
              style={{
                ...paymentSubButtonStyle,
                opacity: issuing || acting || !linkAvailable ? 0.6 : 1,
              }}
            >
              <span style={adminButtonContentStyle}>
                {issuing && <ButtonSpinner />}
                {adminText(
                  locale,
                  checkoutUrl
                    ? 'adsReissuePaymentLinkButton'
                    : 'adsIssuePaymentLinkButton',
                )}
              </span>
            </button>
            {paidRequired && (
              <button
                onClick={() => void handlePayment(item, 'paid')}
                disabled={acting}
                style={{ ...paymentButtonStyle, opacity: acting ? 0.6 : 1 }}
              >
                {adminText(locale, 'adsMarkPaidButton')}
              </button>
            )}
          </>
        )}
        {status === 'active' && (
          <>
            <button
              onClick={() => void handlePayment(item, 'unpaid')}
              disabled={acting}
              style={{ ...paymentSubButtonStyle, opacity: acting ? 0.6 : 1 }}
            >
              {adminText(locale, 'adsMarkUnpaidButton')}
            </button>
            <button
              onClick={() => void handlePayment(item, 'canceled')}
              disabled={acting}
              style={{ ...rejectButtonStyle, opacity: acting ? 0.6 : 1 }}
            >
              {adminText(locale, 'adsCancelPaymentButton')}
            </button>
          </>
        )}
      </div>
      {status !== 'active' && !linkAvailable && unavailableKey && (
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 8 }}>
          {adminText(locale, unavailableKey)}
        </p>
      )}
      {checkoutUrl && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            {adminText(locale, 'adsPaymentLinkLabel')}
          </div>
          <div
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              marginTop: 6,
              flexWrap: 'wrap',
            }}
          >
            <code
              style={{
                fontSize: 12.5,
                backgroundColor: '#f5f3ff',
                border: '1px solid #D9D4EC',
                borderRadius: 8,
                padding: '8px 10px',
                wordBreak: 'break-all',
                flex: 1,
                minWidth: 240,
              }}
            >
              {checkoutUrl}
            </code>
            <button
              onClick={() => void handleCopyLink(checkoutUrl)}
              style={paymentSubButtonStyle}
            >
              {copiedLinkUrl === checkoutUrl
                ? adminText(locale, 'billingCopied')
                : adminText(locale, 'billingCopyButton')}
            </button>
          </div>
        </div>
      )}
      </div>
    );
  };

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav eventId={eventId} eventName={eventName} current="⑧" locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'adsPageTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
        {adminText(locale, 'adsPageNote')}
      </p>
      {!adsOptionEnabled && (
        <section style={{ ...cardStyle, padding: '16px 20px', marginTop: 14 }}>
          <OptionApplyBlock
            eventId={eventId}
            kind="ads"
            paymentLink={adsPaymentLink}
            locale={locale}
            user={user}
          />
        </section>
      )}
      {adsOptionEnabled && (
        <section style={{ marginTop: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>
            {adminText(locale, 'adsSettingsTitle')}
          </h2>
          <div style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}>
            <div style={{ marginBottom: 16 }}>
              <AdsEnabledToggle
                checked={settingsEnabled}
                onChange={setSettingsEnabled}
                label={adminText(locale, 'adsEnabledLabel')}
                onText={adminText(locale, 'adsStatusOn')}
                offText={adminText(locale, 'adsStatusOff')}
              />
            </div>
            {/* オンのときだけ下の設定（掲載枠数・料金）を編集できる */}
            <label
              style={{
                display: 'block',
                fontSize: 13,
                fontWeight: 600,
                marginBottom: 16,
                opacity: settingsEnabled ? 1 : 0.5,
              }}
            >
              {adminText(locale, 'adsSlotsLabel')}
              <input
                style={inputStyle}
                type="number"
                min={1}
                max={50}
                value={settingsSlots}
                disabled={!settingsEnabled}
                onChange={(e) => setSettingsSlots(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <label
              style={{
                display: 'block',
                fontSize: 13,
                fontWeight: 600,
                opacity: settingsEnabled ? 1 : 0.5,
              }}
            >
              {adminText(locale, 'adsPriceLabel')}
              <input
                style={inputStyle}
                type="number"
                min={0}
                value={settingsPrice}
                disabled={!settingsEnabled}
                onChange={(e) => setSettingsPrice(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <p style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>
              {adminText(locale, 'adsPriceNote')}
            </p>
            <button
              onClick={() => void handleSaveAdsSettings()}
              disabled={settingsSaving}
              style={{ ...primaryButtonStyle, marginTop: 12 }}
            >
              <span style={adminButtonContentStyle}>
                {settingsSaving && <ButtonSpinner />}
                {adminText(locale, 'adsSettingsSaveButton')}
              </span>
            </button>
            {settingsMessage && (
              <p style={adminFeedbackStyle}>{settingsMessage}</p>
            )}
          </div>
        </section>
      )}
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
      {actionMessage && <p style={adminFeedbackStyle}>{actionMessage}</p>}


      {adsOptionEnabled && (
        <>
      <section style={{ ...cardStyle, padding: '16px 20px', marginTop: 20 }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 14,
            fontWeight: 700,
          }}
        >
          <input
            type="checkbox"
            checked={adsApplicationEnabled}
            disabled={togglingApplication}
            onChange={(e) => void handleToggleApplication(e.target.checked)}
          />
          {adminText(locale, 'adsApplicationToggleLabel')}
        </label>
        <p style={{ fontSize: 12.5, color: '#64748b', margin: '8px 0 0' }}>
          {adminText(locale, 'adsApplicationToggleNote')}
        </p>
      </section>

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'adsApplicationsSectionTitle')}
      </h2>
      {applications.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'adsNoApplications')}
        </p>
      ) : (
        applications.map((application) => (
          <article
            key={application.id}
            style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: 15 }}>{application.companyName}</span>
              {application.status === 'awaiting_payment' ? (
                <span style={badgeStyle('#d97706')}>
                  {adminText(locale, 'adsApplicationAwaitingPaymentBadge')}
                </span>
              ) : (
                <span style={badgeStyle('#16a34a')}>
                  {adminText(locale, 'adsApplicationActiveBadge')}
                </span>
              )}
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {adminText(locale, 'adsSubmittedAtLabel', {
                  date: dateLabel(application.createdAt, locale),
                })}
              </span>
            </div>
            <p style={{ fontSize: 13.5, margin: '8px 0 0' }}>
              {adminText(locale, 'adsApplicationContactLabel', {
                name: application.contactName,
              })}
              {' / '}
              {application.email}
              {application.phone ? ` / ${application.phone}` : ''}
              {application.amount !== null
                ? ` / ${adminText(locale, 'adsAmountLabel', { amount: application.amount.toLocaleString() })}`
                : ''}
            </p>
            {application.message && (
              <p style={{ fontSize: 13.5, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                {application.message}
              </p>
            )}
          </article>
        ))
      )}

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 32 }}>
        {adminText(locale, 'adsAdvertisersSectionTitle')}
      </h2>
      {advertisers.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'adsNoAdvertisers')}
        </p>
      ) : (
        <>
        {visibleAdvertisers.map((advertiser) => (
          <Fragment key={advertiser.exhibitorId}>
          <article
            style={{ ...cardStyle, padding: '14px 20px', marginTop: 10 }}
          >
            {/* 出店者一覧と同じ形: 左に名前＋メール、右にバッジと操作ボタン */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                fontSize: 14,
              }}
            >
              <span style={{ minWidth: 0 }}>
                <span style={{ fontWeight: 600, display: 'block' }}>
                  {advertiser.name}
                </span>
                <span
                  style={{
                    display: 'block',
                    fontSize: 12,
                    color: '#64748b',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {advertiser.email ?? ''}
                </span>
              </span>
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span
                  style={badgeStyle(
                    advertiser.adStatus === 'live'
                      ? '#16a34a'
                      : advertiser.adStatus === 'pending'
                        ? '#d97706'
                        : '#64748b',
                  )}
                >
                  {adminText(
                    locale,
                    advertiser.adStatus === 'live'
                      ? 'adsAdvertiserStatusLive'
                      : advertiser.adStatus === 'pending'
                        ? 'adsAdvertiserStatusPending'
                        : 'adsAdvertiserStatusNone',
                  )}
                </span>
                <span
                  style={badgeStyle(
                    advertiser.pageStyle === 'lp' ? '#7c3aed' : '#64748b',
                  )}
                >
                  {adminText(
                    locale,
                    advertiser.pageStyle === 'lp'
                      ? 'adsPageStyleLpBadge'
                      : 'adsPageStyleBasicBadge',
                  )}
                </span>
                {!advertiser.loginEnabled && (
                  <span style={badgeStyle('#b91c1c')}>
                    {adminText(locale, 'adsAdvertiserLoginDisabledBadge')}
                  </span>
                )}
                <span style={linkBadgeStyle(advertiser.hasAccessCode)}>
                  {advertiser.hasAccessCode
                    ? adminText(locale, 'exhibitorHasPassword')
                    : adminText(locale, 'exhibitorNoPassword')}
                </span>
                <a
                  href={`/e/${eventId}/advertisers/${advertiser.exhibitorId}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ ...rowButtonStyle, textDecoration: 'none' }}
                >
                  {adminText(locale, 'exhibitorViewPageButton')}
                </a>
                <button
                  onClick={() => void handleReissueAdvertiser(advertiser)}
                  disabled={reissuingId !== null}
                  style={{
                    ...rowButtonStyle,
                    opacity: reissuingId !== null ? 0.6 : 1,
                  }}
                >
                  {reissuingId === advertiser.exhibitorId && <ButtonSpinner />}
                  {adminText(locale, 'exhibitorReissueButton')}
                </button>
                <button
                  onClick={() => handleStartEditAdvertiser(advertiser)}
                  disabled={editSaving}
                  style={{
                    ...rowButtonStyle,
                    opacity: editSaving ? 0.6 : 1,
                  }}
                >
                  {adminText(locale, 'exhibitorEditButton')}
                </button>
                <button
                  onClick={() => void handleDeleteAdvertiser(advertiser)}
                  disabled={deletingId !== null}
                  style={{
                    ...rowButtonStyle,
                    color: '#b91c1c',
                    opacity: deletingId !== null ? 0.6 : 1,
                  }}
                >
                  {deletingId === advertiser.exhibitorId && <ButtonSpinner />}
                  {adminText(locale, 'exhibitorDeleteButton')}
                </button>
              </span>
            </div>
            {paymentBlock(advertiser)}
            {editingAdvertiserId === advertiser.exhibitorId && (
              <div
                style={{
                  backgroundColor: '#F5F3FF',
                  border: '1px solid #DDD6FE',
                  borderRadius: 12,
                  padding: 16,
                  margin: '12px 0 2px',
                }}
              >
                <label style={labelStyle}>
                  {adminText(locale, 'adsAdvertiserNameLabel')}
                  <input
                    style={inputStyle}
                    value={editForm.name}
                    onChange={(e) =>
                      setEditForm({ ...editForm, name: e.target.value })
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {adminText(locale, 'advertiserEmailLabel')}
                  <input
                    style={inputStyle}
                    type="email"
                    value={editForm.email}
                    onChange={(e) =>
                      setEditForm({ ...editForm, email: e.target.value })
                    }
                  />
                </label>
                <p style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>
                  {adminText(locale, 'exhibitorEditEmailNote')}
                </p>
                <div style={{ marginBottom: 12 }}>
                  <CouponImagePicker
                    imageUrl={editForm.imageUrl}
                    onChange={(url) =>
                      setEditForm({ ...editForm, imageUrl: url })
                    }
                    uploadFile={uploadAdvertiserPhoto}
                    showUrlInput
                    labels={{
                      label: adminText(locale, 'exhibitorImageLabel'),
                      select: adminText(locale, 'couponImageSelectButton'),
                      remove: adminText(locale, 'couponImageRemoveButton'),
                      uploading: adminText(locale, 'couponImageUploading'),
                      uploadFailed: adminText(
                        locale,
                        'couponImageUploadFailed',
                      ),
                      urlLabel: adminText(locale, 'exhibitorImageUrlLabel'),
                      urlPlaceholder: 'https://…',
                    }}
                  />
                </div>
                <div style={{ marginBottom: 12 }}>
                  <p style={{ fontSize: 12, color: '#64748b', margin: 0 }}>
                    {adminText(locale, 'exhibitorIntroNoteAdvertiser')}
                  </p>
                  <ExhibitorIntroSectionsEditor
                    maxSections={3}
                    sections={editForm.introSections}
                    onChange={(introSections) =>
                      setEditForm({ ...editForm, introSections })
                    }
                    uploadFile={uploadAdvertiserPhoto}
                    pickerLabels={{
                      select: adminText(locale, 'couponImageSelectButton'),
                      remove: adminText(locale, 'couponImageRemoveButton'),
                      uploading: adminText(locale, 'couponImageUploading'),
                      uploadFailed: adminText(
                        locale,
                        'couponImageUploadFailed',
                      ),
                    }}
                    labels={{
                      sectionTitle: (index) =>
                        adminText(locale, 'exhibitorIntroSectionTitle', {
                          n: String(index + 1),
                        }),
                      imageUrlLabel: adminText(
                        locale,
                        'exhibitorIntroImageUrlLabel',
                      ),
                      textLabel: adminText(
                        locale,
                        'exhibitorIntroTextLabel',
                      ),
                      addButton: adminText(
                        locale,
                        'exhibitorIntroAddButton',
                      ),
                      removeButton: adminText(
                        locale,
                        'exhibitorIntroRemoveButton',
                      ),
                    }}
                    inputStyle={inputStyle}
                    labelStyle={labelStyle}
                    disabled={editSaving}
                  />
                </div>
                <div style={{ marginBottom: 12 }}>
                  <p
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      margin: '0 0 6px',
                    }}
                  >
                    {adminText(locale, 'exhibitorCompanyTitle')}
                  </p>
                  <label style={labelStyle}>
                    {adminText(locale, 'exhibitorCompanyOverviewLabel')}
                    <textarea
                      style={{ ...inputStyle, minHeight: 72 }}
                      value={editForm.company.overview}
                      maxLength={1000}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          company: {
                            ...editForm.company,
                            overview: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label style={labelStyle}>
                    {adminText(locale, 'exhibitorCompanyAddressLabel')}
                    <input
                      style={inputStyle}
                      value={editForm.company.address}
                      maxLength={200}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          company: {
                            ...editForm.company,
                            address: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label style={labelStyle}>
                    {adminText(locale, 'exhibitorCompanyUrlLabel')}
                    <input
                      style={inputStyle}
                      value={editForm.company.url}
                      placeholder="https://…"
                      inputMode="url"
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          company: {
                            ...editForm.company,
                            url: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label style={labelStyle}>
                    {adminText(locale, 'exhibitorCompanyEmailLabel')}
                    <input
                      style={inputStyle}
                      type="email"
                      value={editForm.company.email}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          company: {
                            ...editForm.company,
                            email: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label style={labelStyle}>
                    {adminText(locale, 'exhibitorCompanyPhoneLabel')}
                    <input
                      style={inputStyle}
                      value={editForm.company.phone}
                      inputMode="tel"
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          company: {
                            ...editForm.company,
                            phone: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    onClick={() => void handleSaveAdvertiser(advertiser)}
                    disabled={
                      editSaving ||
                      !editForm.name.trim() ||
                      !editForm.email.trim()
                    }
                    style={{
                      ...primaryButtonStyle,
                      padding: '9px 18px',
                      fontSize: 13.5,
                    }}
                  >
                    <span style={adminButtonContentStyle}>
                      {editSaving && <ButtonSpinner />}
                      {adminText(locale, 'saveButton')}
                    </span>
                  </button>
                  <button
                    onClick={() => setEditingAdvertiserId(null)}
                    disabled={editSaving}
                    style={{
                      padding: '9px 18px',
                      fontSize: 13.5,
                      fontWeight: 600,
                      borderRadius: 12,
                      border: '1px solid #D9D4EC',
                      backgroundColor: '#ffffff',
                      color: VIOLET,
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'cancelButton')}
                  </button>
                </div>
                {editError && <p style={adminErrorTextStyle}>{editError}</p>}
              </div>
            )}
          </article>
          </Fragment>
        ))}
        {advertisers.length > ADVERTISER_PREVIEW_COUNT && (
          <button
            type="button"
            aria-expanded={advertisersExpanded}
            onClick={() => setAdvertisersExpanded((v) => !v)}
            style={{
              display: 'block',
              width: '100%',
              padding: '11px 0',
              background: 'none',
              border: 'none',
              color: VIOLET,
              fontSize: 13.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {advertisersExpanded
              ? adminText(locale, 'exhibitorShowLess')
              : adminText(locale, 'exhibitorShowMore', {
                  count: String(hiddenAdvertiserCount),
                })}
          </button>
        )}
        </>
      )}
      <div style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}>
        <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 12 }}>
          {adminText(locale, 'adsAddAdvertiserTitle')}
        </div>
        <label style={labelStyle}>
          {adminText(locale, 'adsAdvertiserNameLabel')}
          <input
            style={inputStyle}
            value={advertiserName}
            onChange={(e) => setAdvertiserName(e.target.value)}
          />
        </label>
        <label style={labelStyle}>
          {adminText(locale, 'advertiserEmailLabel')}
          <input
            style={inputStyle}
            type="email"
            value={advertiserEmail}
            onChange={(e) => setAdvertiserEmail(e.target.value)}
          />
        </label>
        <button
          onClick={() => void handleAddAdvertiser()}
          disabled={addingAdvertiser || !advertiserName.trim() || !advertiserEmail.trim()}
          style={{ ...primaryButtonStyle, opacity: addingAdvertiser ? 0.6 : 1 }}
        >
          <span style={adminButtonContentStyle}>
            {addingAdvertiser && <ButtonSpinner />}
            {addingAdvertiser
              ? adminText(locale, 'addingLabel')
              : adminText(locale, 'adsAddAdvertiserButton')}
          </span>
        </button>
        {advertiserMessage && <p style={adminFeedbackStyle}>{advertiserMessage}</p>}
      </div>
        </>
      )}

      {adsOptionEnabled && (
        <>
      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'adsPendingSectionTitle')}
      </h2>
      {pendingItems.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'adsNoPending')}
        </p>
      ) : (
        pendingItems.map((item) => (
          <article
            key={item.exhibitorId}
            style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: 15 }}>{item.shopName}</span>
              <span style={badgeStyle(item.kind === 'advertiser' ? '#7c3aed' : '#0e7490')}>
                {adminText(
                  locale,
                  item.kind === 'advertiser' ? 'adsKindAdvertiser' : 'adsKindShop',
                )}
              </span>
              <span style={badgeStyle('#d97706')}>
                {adminText(locale, 'adsPendingBadge')}
              </span>
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {adminText(locale, 'adsSubmittedAtLabel', {
                  date: dateLabel(item.ad.pendingSubmittedAt, locale),
                })}
              </span>
              <span style={{ flex: 1 }} />
              <button
                onClick={() => void handleReview(item, 'approve')}
                disabled={actingId === item.exhibitorId}
                style={{ ...approveButtonStyle, opacity: actingId === item.exhibitorId ? 0.6 : 1 }}
              >
                <span style={adminButtonContentStyle}>
                  {actingId === item.exhibitorId && <ButtonSpinner />}
                  {adminText(locale, 'adsApproveButton')}
                </span>
              </button>
              <button
                onClick={() => void handleReview(item, 'reject')}
                disabled={actingId === item.exhibitorId}
                style={{ ...rejectButtonStyle, opacity: actingId === item.exhibitorId ? 0.6 : 1 }}
              >
                {adminText(locale, 'adsRejectButton')}
              </button>
            </div>
            {item.ad.pending && <AdPreview content={item.ad.pending} locale={locale} />}
            {paymentBlock(item)}
          </article>
        ))
      )}

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 32 }}>
        {adminText(locale, 'adsLiveSectionTitle')}
      </h2>
      {liveItems.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'adsNoEntries')}
        </p>
      ) : (
        liveItems.map((item) => (
          <article
            key={item.exhibitorId}
            style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: 15 }}>{item.shopName}</span>
              <span style={badgeStyle(item.kind === 'advertiser' ? '#7c3aed' : '#0e7490')}>
                {adminText(
                  locale,
                  item.kind === 'advertiser' ? 'adsKindAdvertiser' : 'adsKindShop',
                )}
              </span>
              {item.published ? (
                <span style={badgeStyle('#16a34a')}>
                  {adminText(locale, 'adsLiveBadge')}
                </span>
              ) : (
                <span style={badgeStyle('#64748b')}>
                  {adminText(locale, 'adsApprovedBadge')}
                </span>
              )}
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {adminText(locale, 'adsApprovedAtLabel', {
                  date: dateLabel(item.ad.approvedAt, locale),
                })}
              </span>
              {item.ad.pending && (
                <span style={badgeStyle('#d97706')}>
                  {adminText(locale, 'adsPendingBadge')}
                </span>
              )}
            </div>
            {item.ad.live && <AdPreview content={item.ad.live} locale={locale} />}
            {paymentBlock(item)}
          </article>
        ))
      )}
        </>
      )}
    </AdminShell>
  );
}
