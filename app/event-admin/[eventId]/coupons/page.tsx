'use client';

// app/event-admin/[eventId]/coupons/page.tsx
// Push-taro 初詣 主催者向けの出店者・クーポン管理画面（管理画面③）。
// 上段が出店者管理（出店者の登録・編集・削除）、下段がクーポン管理
// （クーポンの投稿設定・認証待ちキュー・登録・一覧）。
// クーポンはイベント全体で上限あり。
// 出店者の編集・削除は登録ミスの手直し用（2026-12-05）。削除は履歴
// （クーポン・店舗課金・広告）がある出店者にはサーバーが理由を返して断る。
// 案内PDFの管理は設定画面（④）に移した（2026-11-11）。
// 画面の固定文は4言語辞書（lib/ui-text.ts の ADMIN_TEXT）。
// 見た目は承認済みモック準拠。ログイン後は共通シェル（components/AdminShell）
// を使い、PC は左サイドバー固定の2カラム、スマホはアコーディオンになる。
// フィードバック文は、出店者／クーポンそれぞれのフォームの直下に出す
// （以前は画面最下部にしか出ず、実利用で「何も起きない」ように見えた）。
// 登録成功時は追加された行までスクロールして一時的にハイライトし、
// 送信中はボタンの文言も「登録中…」に変えて手応えを出す。
// 出店者一覧は100社規模でも使えるよう、検索＋先頭2社＋アコーディオンにし、
// 行タップで下のクーポン一覧をその出店者だけに絞り込めるようにした。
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
import { openHonkeLink } from '@/lib/honke-handoff-client';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import CouponImagePicker from '@/components/CouponImagePicker';
import ExhibitorIntroSectionsEditor from '@/components/ExhibitorIntroSectionsEditor';
import type {
  ExhibitorCompany,
  ExhibitorIntroSection,
} from '@/lib/event-coupon';
import { AdminNav } from '../AdminNav';

interface Exhibitor {
  id: string;
  /** アカウントの種類（'shop' = 出店者 / 'advertiser' = 広告主） */
  kind?: string;
  name: string;
  email: string | null;
  hasAccessCode: boolean;
  /** お店の写真（お店ページのトップ画像）。未設定は null。 */
  imageUrl: string | null;
  /** お店ページの紹介セクション（画像＋文章、出店者最大2段・広告主最大3段）。 */
  introSections?: ExhibitorIntroSection[];
  /** 広告主の会社情報。 */
  company?: ExhibitorCompany;
  /** クーポン課金の対象かどうか（投稿方式「課金」の入金状態）。 */
  couponPaid?: boolean;
}

interface Coupon {
  id: string;
  exhibitorId: string;
  exhibitorName: string;
  title: string;
  description: string;
  keywords: string[];
  active: boolean;
  imageUrl: string | null;
  /** お店の投稿で主催者の認証待ちかどうか（旧データは未設定＝公開済み）。 */
  pendingApproval?: boolean;
}

type CouponPostingMode = 'immediate' | 'approval' | 'paid';

interface CouponSettings {
  enabled: boolean;
  mode: CouponPostingMode;
}

const VIOLET = '#B3352B';

/** クーポンオプションで増やせるイベント単位の上限（LP 記載）。 */
const COUPON_OPTION_MAX_CAP = 500;
/** 出店者一覧で既定表示する件数（残りはアコーディオンに畳む）。 */
const EXHIBITOR_PREVIEW_COUNT = 2;
/** クーポンオプションの購入先（本家の決済ページ）。 */
const HONKE_COUPON_OPTION_URL = 'https://push-taro.com/hatsumode-option';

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
  border: '1px solid #D9D4EC',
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

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 800,
  margin: 0,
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

export default function EventCouponAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [exhibitors, setExhibitors] = useState<Exhibitor[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [couponCap, setCouponCap] = useState(100);
  // クーポンの投稿設定（全体オンオフ・投稿方式）。正本はイベント設定。
  const [couponSettings, setCouponSettings] = useState<CouponSettings>({
    enabled: true,
    mode: 'immediate',
  });
  const [couponSettingsMessage, setCouponSettingsMessage] = useState('');
  const [queueMessage, setQueueMessage] = useState('');
  const [eventName, setEventName] = useState('');
  const [exhibitorName, setExhibitorName] = useState('');
  const [exhibitorEmail, setExhibitorEmail] = useState('');
  const [couponForm, setCouponForm] = useState({
    exhibitorId: '',
    title: '',
    description: '',
    keywords: '',
  });
  // 登録フォームで選択中のクーポン画像（アップロード済み URL）。
  const [couponImageUrl, setCouponImageUrl] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [exhibitorMessage, setExhibitorMessage] = useState('');
  // パスワードメールの送信失敗だけを伝える警告（成功文とは別に出す）。
  const [exhibitorMailWarning, setExhibitorMailWarning] = useState('');
  const [couponMessage, setCouponMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // 送信中フォーム（ボタンの文言を「登録中…」に切り替えるため）。
  const [pendingForm, setPendingForm] = useState<'exhibitor' | 'coupon' | null>(null);
  // 登録直後にスクロール＋ハイライトする行。
  const [highlight, setHighlight] = useState<{ kind: 'exhibitor' | 'coupon'; id: string } | null>(null);
  // 出店者一覧の検索文字列、アコーディオンの開閉、クーポン一覧の出店者絞り込み。
  const [exhibitorSearch, setExhibitorSearch] = useState('');
  const [exhibitorsExpanded, setExhibitorsExpanded] = useState(false);
  const [couponExhibitorFilter, setCouponExhibitorFilter] = useState<string | null>(null);
  // 出店者の編集（行の下に開くインラインフォーム）と削除。
  const [editingExhibitorId, setEditingExhibitorId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{
    name: string;
    email: string;
    kind: 'shop' | 'advertiser';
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
    kind: 'shop',
    imageUrl: null,
    introSections: [],
    company: { overview: '', address: '', url: '', email: '', phone: '' },
  });
  // 登録フォームで選択中のお店の写真（アップロード済み URL）。
  const [exhibitorImageUrl, setExhibitorImageUrl] = useState<string | null>(null);
  const [editError, setEditError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // 編集・削除の結果は一覧の近くに出す（成功文と、削除を断られた理由）。
  const [exhibitorListMessage, setExhibitorListMessage] = useState('');
  const [exhibitorListError, setExhibitorListError] = useState('');

  // 追加された行が見える位置までスクロールし、しばらくハイライトする。
  useEffect(() => {
    if (!highlight) return;
    const el = document.getElementById(`admin-row-${highlight.kind}-${highlight.id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = setTimeout(() => setHighlight(null), 2600);
    return () => clearTimeout(timer);
  }, [highlight]);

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

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [exData, cpData, evData] = await Promise.all([
        callApi(`/api/events/${eventId}/exhibitors`),
        callApi(`/api/events/${eventId}/coupons`),
        callApi(`/api/events/${eventId}`),
      ]);
      setExhibitors(exData.exhibitors ?? []);
      setCoupons(cpData.coupons ?? []);
      if (typeof evData.event?.couponCap === 'number') setCouponCap(evData.event.couponCap);
      const loadedSettings = evData.event?.couponSettings as
        | CouponSettings
        | undefined;
      if (
        loadedSettings &&
        typeof loadedSettings.enabled === 'boolean' &&
        (loadedSettings.mode === 'immediate' ||
          loadedSettings.mode === 'approval' ||
          loadedSettings.mode === 'paid')
      ) {
        setCouponSettings(loadedSettings);
      }
      if (typeof evData.event?.name === 'string') setEventName(evData.event.name);
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(e instanceof Error ? e.message : adminText(locale, 'loadFailed'));
    }
  }, [user, eventId, callApi, locale]);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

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

  const handleAddExhibitor = async () => {
    setBusy(true);
    setPendingForm('exhibitor');
    setExhibitorMessage('');
    setExhibitorMailWarning('');
    try {
      const result = await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'POST',
        body: JSON.stringify({
          name: exhibitorName,
          email: exhibitorEmail,
          kind: 'shop',
          imageUrl: exhibitorImageUrl ?? undefined,
        }),
      });
      setExhibitorName('');
      setExhibitorEmail('');
      setExhibitorImageUrl(null);
      if (result?.mailSent === false) {
        // 登録は成立しているがパスワードメールが送れていない。「送信しました」
        // という成功文は出さず、警告だけを出す（警告文自体が登録の成立も伝える）。
        setExhibitorMailWarning(adminText(locale, 'exhibitorAddedMailFailed'));
      } else {
        setExhibitorMessage(adminText(locale, 'exhibitorAdded'));
      }
      await loadAll();
      const newId = typeof result?.exhibitor?.id === 'string' ? result.exhibitor.id : null;
      if (newId) {
        // 新規行が検索やアコーディオンの外に隠れないよう、検索を解除して
        // 一覧を展開してからハイライトする（スクロール＆ハイライトの担保）。
        setExhibitorSearch('');
        setExhibitorsExpanded(true);
        setHighlight({ kind: 'exhibitor', id: newId });
      }
    } catch (e) {
      setExhibitorMessage(e instanceof Error ? e.message : adminText(locale, 'exhibitorAddFailed'));
    } finally {
      setBusy(false);
      setPendingForm(null);
    }
  };

  // パスワード再発行。再発行すると旧パスワードは即失効し、新パスワードが
  // 登録メールへ送られる。メール未登録の旧出店者は、その場でメールを
  // 入力してもらってから発行する（移行手段）。
  const [reissuingId, setReissuingId] = useState<string | null>(null);
  const handleReissueExhibitor = async (exhibitor: Exhibitor) => {
    if (!window.confirm(adminText(locale, 'exhibitorReissueConfirm'))) return;
    let email = exhibitor.email;
    if (!email) {
      const entered = window.prompt(adminText(locale, 'exhibitorEmailPrompt'));
      if (!entered || !entered.trim()) return;
      email = entered.trim();
    }
    setBusy(true);
    setReissuingId(exhibitor.id);
    setExhibitorMessage('');
    setExhibitorMailWarning('');
    try {
      const result = await callApi(`/api/events/${eventId}/exhibitors/${exhibitor.id}/password`, {
        method: 'POST',
        body: JSON.stringify(email !== exhibitor.email ? { email } : {}),
      });
      if (result?.mailSent === false) {
        // パスワード自体は差し替わっているが、メールが届いていない状態。
        // 送信済みの成功文は出さず、失敗が分かる警告を出す。
        setExhibitorMailWarning(adminText(locale, 'exhibitorReissueMailFailed'));
      } else {
        setExhibitorMessage(adminText(locale, 'exhibitorReissued'));
      }
      await loadAll();
    } catch (e) {
      setExhibitorMessage(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorReissueFailed'),
      );
    } finally {
      setBusy(false);
      setReissuingId(null);
    }
  };

  // 出店者の編集フォームを開く（現在の値を入れた状態で）。
  const handleStartEditExhibitor = (exhibitor: Exhibitor) => {
    setEditingExhibitorId(exhibitor.id);
    setEditForm({
      name: exhibitor.name,
      email: exhibitor.email ?? '',
      kind: exhibitor.kind === 'advertiser' ? 'advertiser' : 'shop',
      imageUrl: exhibitor.imageUrl ?? null,
      introSections: exhibitor.introSections ?? [],
      company: {
        overview: exhibitor.company?.overview ?? '',
        address: exhibitor.company?.address ?? '',
        url: exhibitor.company?.url ?? '',
        email: exhibitor.company?.email ?? '',
        phone: exhibitor.company?.phone ?? '',
      },
    });
    setEditError('');
    setExhibitorListMessage('');
    setExhibitorListError('');
  };

  // 出店者の編集を保存する。パスワードは変わらない（サーバー側で触らない）。
  const handleSaveExhibitor = async (exhibitor: Exhibitor) => {
    setBusy(true);
    setEditError('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'PATCH',
        body: JSON.stringify({
          exhibitorId: exhibitor.id,
          name: editForm.name,
          email: editForm.email,
          kind: editForm.kind,
          imageUrl: editForm.imageUrl,
          // 紹介セクションはお店・広告主どちらのページにもある項目
          // （段数の上限は種類で判定される）。
          introSections: editForm.introSections,
          // 会社情報は広告主だけの項目。
          ...(editForm.kind === 'advertiser'
            ? { company: editForm.company }
            : {}),
        }),
      });
      setEditingExhibitorId(null);
      setExhibitorListMessage(adminText(locale, 'exhibitorUpdated'));
      await loadAll();
    } catch (e) {
      // メール重複（409）などの理由はフォームの中にそのまま出す。
      setEditError(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorUpdateFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  // 出店者の削除。履歴（クーポン・店舗課金・広告）がある出店者はサーバーが
  // 409 で理由を返して断るので、その理由を一覧の近くにそのまま出す。
  const handleDeleteExhibitor = async (exhibitor: Exhibitor) => {
    if (
      !window.confirm(
        adminText(locale, 'exhibitorDeleteConfirm', { name: exhibitor.name }),
      )
    )
      return;
    setBusy(true);
    setDeletingId(exhibitor.id);
    setExhibitorListMessage('');
    setExhibitorListError('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'DELETE',
        body: JSON.stringify({ exhibitorId: exhibitor.id }),
      });
      if (editingExhibitorId === exhibitor.id) setEditingExhibitorId(null);
      setExhibitorListMessage(adminText(locale, 'exhibitorDeleted'));
      await loadAll();
    } catch (e) {
      setExhibitorListError(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorDeleteFailed'),
      );
    } finally {
      setBusy(false);
      setDeletingId(null);
    }
  };

  // クーポン画像のアップロード（主催者向け API）。FormData で送るため
  // callApi（JSON 固定）ではなく、投稿写真と同じ生 fetch で行う。
  const uploadCouponPhoto = useCallback(
    async (file: File): Promise<string> => {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/events/${eventId}/coupons/photo`, {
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

  // お店の写真のアップロード（主催者向け API、クーポン画像と同じ生 fetch）。
  const uploadExhibitorPhoto = useCallback(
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

  // 一覧カードでの画像の差し替え・取り外し（その場で保存する）。
  const handleCouponImageChange = async (
    coupon: Coupon,
    url: string | null,
  ) => {
    try {
      const result = await callApi(
        `/api/events/${eventId}/coupons/${coupon.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ imageUrl: url }),
        },
      );
      const saved = result?.coupon as Coupon | undefined;
      setCoupons((current) =>
        current.map((c) =>
          c.id === coupon.id
            ? { ...c, imageUrl: saved?.imageUrl ?? url }
            : c,
        ),
      );
    } catch (e) {
      setCouponMessage(
        e instanceof Error
          ? e.message
          : adminText(locale, 'couponImageSaveFailed'),
      );
    }
  };

  const handleAddCoupon = async () => {
    setBusy(true);
    setPendingForm('coupon');
    setCouponMessage('');
    try {
      const result = await callApi(`/api/events/${eventId}/coupons`, {
        method: 'POST',
        body: JSON.stringify({
          exhibitorId: couponForm.exhibitorId,
          title: couponForm.title,
          description: couponForm.description || undefined,
          keywords: couponForm.keywords
            .split(/[,、]/)
            .map((k) => k.trim())
            .filter(Boolean),
          imageUrl: couponImageUrl ?? undefined,
        }),
      });
      setCouponForm({ ...couponForm, title: '', description: '', keywords: '' });
      setCouponImageUrl(null);
      setCouponMessage(adminText(locale, 'couponAdded'));
      // 別出店者で絞り込み中だと新規行が見えないため、絞り込みを外してから表示する。
      setCouponExhibitorFilter(null);
      await loadAll();
      const newId = typeof result?.coupon?.id === 'string' ? result.coupon.id : null;
      if (newId) setHighlight({ kind: 'coupon', id: newId });
    } catch (e) {
      setCouponMessage(e instanceof Error ? e.message : adminText(locale, 'couponAddFailed'));
    } finally {
      setBusy(false);
      setPendingForm(null);
    }
  };

  // クーポンの投稿設定の保存（イベント設定への PATCH）。
  const handleSaveCouponSettings = async () => {
    setBusy(true);
    setCouponSettingsMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ couponSettings }),
      });
      setCouponSettingsMessage(adminText(locale, 'couponSettingsSaved'));
      await loadAll();
    } catch (e) {
      setCouponSettingsMessage(
        e instanceof Error ? e.message : adminText(locale, 'apiError', { status: '' }),
      );
    } finally {
      setBusy(false);
    }
  };

  // 認証待ちクーポンの認証（公開する）。
  const handleApproveCoupon = async (coupon: Coupon) => {
    setBusy(true);
    setQueueMessage('');
    try {
      await callApi(`/api/events/${eventId}/coupons/${coupon.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setQueueMessage(adminText(locale, 'couponApprovedDone'));
      await loadAll();
    } catch (e) {
      setQueueMessage(
        e instanceof Error ? e.message : adminText(locale, 'apiError', { status: '' }),
      );
    } finally {
      setBusy(false);
    }
  };

  // 認証待ちクーポンの却下（投稿を削除する）。
  const handleRejectCoupon = async (coupon: Coupon) => {
    if (!window.confirm(adminText(locale, 'couponRejectConfirm'))) return;
    setBusy(true);
    setQueueMessage('');
    try {
      await callApi(`/api/events/${eventId}/coupons/${coupon.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setQueueMessage(adminText(locale, 'couponRejectedDone'));
      await loadAll();
    } catch (e) {
      setQueueMessage(
        e instanceof Error ? e.message : adminText(locale, 'apiError', { status: '' }),
      );
    } finally {
      setBusy(false);
    }
  };

  // クーポン課金の手動入金確認（課金管理画面の切り替えと同じ正本）。
  const handleManualCouponPaid = async (coupon: Coupon) => {
    setBusy(true);
    setQueueMessage('');
    try {
      await callApi(
        `/api/events/${eventId}/exhibitors/${coupon.exhibitorId}/coupon-paid`,
        { method: 'POST', body: JSON.stringify({ paid: true }) },
      );
      setQueueMessage(adminText(locale, 'couponManualPaidDone'));
      await loadAll();
    } catch (e) {
      setQueueMessage(
        e instanceof Error ? e.message : adminText(locale, 'apiError', { status: '' }),
      );
    } finally {
      setBusy(false);
    }
  };

  // 出店者行のタップで、その出店者のクーポンだけに絞り込む（同じ行をもう一度
  // タップすると解除）。絞り込んだらクーポン一覧の先頭までスクロールする。
  const handleSelectExhibitor = (exhibitor: Exhibitor) => {
    const selecting = couponExhibitorFilter !== exhibitor.id;
    setCouponExhibitorFilter(selecting ? exhibitor.id : null);
    if (selecting) {
      document
        .getElementById('admin-coupons-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // 出店者一覧の表示対象。検索中は一致したものをすべて出し、未検索時は
  // 先頭 EXHIBITOR_PREVIEW_COUNT 社だけを既定表示（残りはアコーディオン）。
  const exhibitorQuery = exhibitorSearch.trim().toLowerCase();
  // 広告主は広告管理で扱うため、この一覧にはお店だけを出す。
  const shops = exhibitors.filter((exhibitor) => exhibitor.kind !== 'advertiser');
  const matchedExhibitors = exhibitorQuery
    ? shops.filter(
        (exhibitor) =>
          exhibitor.name.toLowerCase().includes(exhibitorQuery) ||
          (exhibitor.email ?? '').toLowerCase().includes(exhibitorQuery),
      )
    : shops;
  const visibleExhibitors =
    exhibitorQuery || exhibitorsExpanded
      ? matchedExhibitors
      : matchedExhibitors.slice(0, EXHIBITOR_PREVIEW_COUNT);
  const hiddenExhibitorCount = matchedExhibitors.length - EXHIBITOR_PREVIEW_COUNT;
  // クーポン一覧の絞り込み対象。対象の出店者がもう存在しない場合は絞らない。
  const filterExhibitor = couponExhibitorFilter
    ? (exhibitors.find((exhibitor) => exhibitor.id === couponExhibitorFilter) ?? null)
    : null;
  const visibleCoupons = filterExhibitor
    ? coupons.filter((coupon) => coupon.exhibitorId === filterExhibitor.id)
    : coupons;
  // 認証待ちのクーポン（お店の投稿で、まだ公開されていないもの）。
  const pendingCoupons = coupons.filter((coupon) => coupon.pendingApproval);
  // 投稿方式「課金」で未入金の店舗のクーポンはグレーアウトし、
  // 入金（Stripe 自動／手動確認）までは認証できない。
  const exhibitorById = new Map(exhibitors.map((e) => [e.id, e]));
  const isUnpaidCoupon = (coupon: Coupon) =>
    couponSettings.mode === 'paid' &&
    exhibitorById.get(coupon.exhibitorId)?.couponPaid !== true;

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

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav eventId={eventId} eventName={eventName} current="③" locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'exhibitorsCouponsPageTitle')}</h1>
      <CapWarningBanner locale={locale} />
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
      <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
        <a
          href={`/event-admin/${eventId}/coupons/print`}
          target="_blank"
          rel="noreferrer"
          style={{
            padding: '10px 18px',
            fontWeight: 700,
            fontSize: 13.5,
            border: '1px solid #D9D4EC',
            borderRadius: 12,
            backgroundColor: '#ffffff',
            color: VIOLET,
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {adminText(locale, 'downloadListButton')}
        </a>
      </div>

      <section style={{ marginTop: 22 }}>
        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'exhibitorManagementTitle', { count: String(shops.length) })}
        </h2>
        {shops.length > 0 && (
          <>
            <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
              {adminText(locale, 'exhibitorFilterHint')}
            </p>
            <input
              style={{ ...inputStyle, marginTop: 10 }}
              type="search"
              value={exhibitorSearch}
              onChange={(e) => setExhibitorSearch(e.target.value)}
              placeholder={adminText(locale, 'exhibitorSearchPlaceholder')}
              aria-label={adminText(locale, 'exhibitorSearchPlaceholder')}
            />
            {exhibitorListMessage && (
              <p style={adminFeedbackStyle}>{exhibitorListMessage}</p>
            )}
            {exhibitorListError && (
              <p style={adminErrorTextStyle}>{exhibitorListError}</p>
            )}
            <div style={{ ...cardStyle, padding: '4px 20px', marginTop: 12 }}>
              {visibleExhibitors.map((exhibitor, i) => (
                <Fragment key={exhibitor.id}>
                <div
                  id={`admin-row-exhibitor-${exhibitor.id}`}
                  onClick={() => handleSelectExhibitor(exhibitor)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 14,
                    padding: '11px 0',
                    cursor: 'pointer',
                    borderBottom: i < visibleExhibitors.length - 1 ? '1px solid #F0EDF8' : 'none',
                    transition: 'background-color 0.5s ease',
                    ...(couponExhibitorFilter === exhibitor.id
                      ? {
                          backgroundColor: '#F5F3FF',
                          borderRadius: 8,
                          padding: '11px 10px',
                          margin: '0 -10px',
                        }
                      : null),
                    ...(highlight?.kind === 'exhibitor' && highlight.id === exhibitor.id
                      ? {
                          backgroundColor: '#F3EFFF',
                          borderRadius: 8,
                          padding: '11px 10px',
                          margin: '0 -10px',
                        }
                      : null),
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600, display: 'block' }}>{exhibitor.name}</span>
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
                      {exhibitor.email ?? ''}
                    </span>
                  </span>
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      flexShrink: 0,
                    }}
                  >
                    <span style={linkBadgeStyle(exhibitor.hasAccessCode)}>
                      {exhibitor.hasAccessCode
                        ? adminText(locale, 'exhibitorHasPassword')
                        : adminText(locale, 'exhibitorNoPassword')}
                    </span>
                    {exhibitor.kind === 'shop' && (
                      <a
                        href={`/e/${eventId}/exhibitors/${exhibitor.id}`}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          // 行タップの絞り込みに伝播させない。
                          e.stopPropagation();
                        }}
                        style={{
                          padding: '5px 12px',
                          fontSize: 12.5,
                          fontWeight: 600,
                          borderRadius: 999,
                          border: '1px solid #D9D4EC',
                          backgroundColor: '#ffffff',
                          color: VIOLET,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          textDecoration: 'none',
                        }}
                      >
                        {adminText(locale, 'exhibitorViewPageButton')}
                      </a>
                    )}
                    <button
                      onClick={(e) => {
                        // 行タップの絞り込みに伝播させない（従来どおり再発行だけを行う）。
                        e.stopPropagation();
                        void handleReissueExhibitor(exhibitor);
                      }}
                      disabled={busy}
                      style={{
                        padding: '5px 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        borderRadius: 999,
                        border: '1px solid #D9D4EC',
                        backgroundColor: '#ffffff',
                        color: VIOLET,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        opacity: busy ? 0.6 : 1,
                      }}
                    >
                      {reissuingId === exhibitor.id && <ButtonSpinner />}
                      {adminText(locale, 'exhibitorReissueButton')}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleStartEditExhibitor(exhibitor);
                      }}
                      disabled={busy}
                      style={{
                        padding: '5px 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        borderRadius: 999,
                        border: '1px solid #D9D4EC',
                        backgroundColor: '#ffffff',
                        color: VIOLET,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        opacity: busy ? 0.6 : 1,
                      }}
                    >
                      {adminText(locale, 'exhibitorEditButton')}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteExhibitor(exhibitor);
                      }}
                      disabled={busy}
                      style={{
                        padding: '5px 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        borderRadius: 999,
                        border: '1px solid #D9D4EC',
                        backgroundColor: '#ffffff',
                        color: '#b91c1c',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        opacity: busy ? 0.6 : 1,
                      }}
                    >
                      {deletingId === exhibitor.id && <ButtonSpinner />}
                      {adminText(locale, 'exhibitorDeleteButton')}
                    </button>
                  </span>
                </div>
                {editingExhibitorId === exhibitor.id && (
                  <div
                    style={{
                      backgroundColor: '#F5F3FF',
                      border: '1px solid #DDD6FE',
                      borderRadius: 12,
                      padding: 16,
                      margin: '2px 0 12px',
                    }}
                  >
                    <label style={labelStyle}>
                      {adminText(locale, 'exhibitorNameLabel')}
                      <input
                        style={inputStyle}
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                      />
                    </label>
                    <label style={labelStyle}>
                      {adminText(locale, 'exhibitorEmailLabel')}
                      <input
                        style={inputStyle}
                        type="email"
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                      />
                    </label>
                    <label style={labelStyle}>
                      {adminText(locale, 'exhibitorKindLabel')}
                      <select
                        style={inputStyle}
                        value={editForm.kind}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            kind: e.target.value as 'shop' | 'advertiser',
                          })
                        }
                      >
                        <option value="shop">{adminText(locale, 'adsKindShop')}</option>
                        <option value="advertiser">
                          {adminText(locale, 'adsKindAdvertiser')}
                        </option>
                      </select>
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
                        uploadFile={uploadExhibitorPhoto}
                        showUrlInput
                        labels={{
                          label: adminText(locale, 'exhibitorImageLabel'),
                          select: adminText(locale, 'couponImageSelectButton'),
                          remove: adminText(locale, 'couponImageRemoveButton'),
                          uploading: adminText(locale, 'couponImageUploading'),
                          uploadFailed: adminText(locale, 'couponImageUploadFailed'),
                          urlLabel: adminText(locale, 'exhibitorImageUrlLabel'),
                          urlPlaceholder: 'https://…',
                        }}
                      />
                    </div>
                    <div style={{ marginBottom: 12 }}>
                        <p style={{ fontSize: 12, color: '#64748b', margin: 0 }}>
                          {adminText(
                            locale,
                            editForm.kind === 'advertiser'
                              ? 'exhibitorIntroNoteAdvertiser'
                              : 'exhibitorIntroNote',
                          )}
                        </p>
                        <ExhibitorIntroSectionsEditor
                          maxSections={editForm.kind === 'advertiser' ? 3 : 2}
                          sections={editForm.introSections}
                          onChange={(introSections) =>
                            setEditForm({ ...editForm, introSections })
                          }
                          uploadFile={uploadExhibitorPhoto}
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
                          disabled={busy}
                        />
                      </div>
                    {editForm.kind === 'advertiser' && (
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
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        onClick={() => void handleSaveExhibitor(exhibitor)}
                        disabled={busy || !editForm.name.trim() || !editForm.email.trim()}
                        style={{ ...primaryButtonStyle, padding: '9px 18px', fontSize: 13.5 }}
                      >
                        <span style={adminButtonContentStyle}>
                          {busy && <ButtonSpinner />}
                          {adminText(locale, 'saveButton')}
                        </span>
                      </button>
                      <button
                        onClick={() => setEditingExhibitorId(null)}
                        disabled={busy}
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
                </Fragment>
              ))}
              {matchedExhibitors.length === 0 && (
                <p style={{ fontSize: 13, color: '#64748b', padding: '12px 0', margin: 0 }}>
                  {adminText(locale, 'exhibitorSearchNoMatch')}
                </p>
              )}
              {!exhibitorQuery && matchedExhibitors.length > EXHIBITOR_PREVIEW_COUNT && (
                <button
                  type="button"
                  onClick={() => setExhibitorsExpanded((v) => !v)}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '11px 0',
                    background: 'none',
                    border: 'none',
                    borderTop: '1px solid #F0EDF8',
                    color: VIOLET,
                    fontSize: 13.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {exhibitorsExpanded
                    ? adminText(locale, 'exhibitorShowLess')
                    : adminText(locale, 'exhibitorShowMore', {
                        count: String(hiddenExhibitorCount),
                      })}
                </button>
              )}
            </div>
          </>
        )}
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <label style={labelStyle}>
            {adminText(locale, 'exhibitorNameLabel')}
            <input style={inputStyle} value={exhibitorName} onChange={(e) => setExhibitorName(e.target.value)} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'exhibitorEmailLabel')}
            <input style={inputStyle} type="email" value={exhibitorEmail} onChange={(e) => setExhibitorEmail(e.target.value)} />
          </label>
          <p style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
            {adminText(locale, 'exhibitorEmailNote')}
          </p>
          <div style={{ marginBottom: 12 }}>
            <CouponImagePicker
              imageUrl={exhibitorImageUrl}
              onChange={setExhibitorImageUrl}
              uploadFile={uploadExhibitorPhoto}
              showUrlInput
              labels={{
                label: adminText(locale, 'exhibitorImageLabel'),
                select: adminText(locale, 'couponImageSelectButton'),
                remove: adminText(locale, 'couponImageRemoveButton'),
                uploading: adminText(locale, 'couponImageUploading'),
                uploadFailed: adminText(locale, 'couponImageUploadFailed'),
                urlLabel: adminText(locale, 'exhibitorImageUrlLabel'),
                urlPlaceholder: 'https://…',
              }}
            />
          </div>
          <button onClick={handleAddExhibitor} disabled={busy || !exhibitorName.trim() || !exhibitorEmail.trim()} style={primaryButtonStyle}>
            <span style={adminButtonContentStyle}>
              {pendingForm === 'exhibitor' && <ButtonSpinner />}
              {pendingForm === 'exhibitor'
                ? adminText(locale, 'addingLabel')
                : adminText(locale, 'addExhibitorButton')}
            </span>
          </button>
          {exhibitorMessage && <p style={adminFeedbackStyle}>{exhibitorMessage}</p>}
          {exhibitorMailWarning && <p style={adminErrorTextStyle}>{exhibitorMailWarning}</p>}
        </div>
      </section>

      <section id="admin-coupons-section" style={{ marginTop: 30 }}>
        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'couponsPageTitle')}
        </h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'couponsCountTitle', { count: String(coupons.length), cap: String(couponCap) })}
        </p>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 2 }}>
          {adminText(locale, 'capNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>
            {adminText(locale, 'couponSettingsTitle')}
          </div>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 14,
              fontWeight: 600,
              marginTop: 14,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={couponSettings.enabled}
              onChange={(e) =>
                setCouponSettings({
                  ...couponSettings,
                  enabled: e.target.checked,
                })
              }
            />
            {adminText(locale, 'couponSettingsEnabledLabel')}
          </label>
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 6 }}>
            {adminText(locale, 'couponSettingsEnabledNote')}
          </p>
          <p style={{ fontSize: 13, fontWeight: 600, marginTop: 16, marginBottom: 0 }}>
            {adminText(locale, 'couponSettingsModeLabel')}
          </p>
          {(
            [
              ['immediate', 'couponModeImmediate'],
              ['approval', 'couponModeApproval'],
              ['paid', 'couponModePaid'],
            ] as const
          ).map(([mode, key]) => (
            <label
              key={mode}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                marginTop: 10,
                cursor: couponSettings.enabled ? 'pointer' : 'default',
                opacity: couponSettings.enabled ? 1 : 0.5,
              }}
            >
              <input
                type="radio"
                name="coupon-posting-mode"
                value={mode}
                checked={couponSettings.mode === mode}
                disabled={!couponSettings.enabled}
                onChange={() =>
                  setCouponSettings({ ...couponSettings, mode })
                }
              />
              {adminText(locale, key)}
            </label>
          ))}
          <button
            onClick={() => void handleSaveCouponSettings()}
            disabled={busy}
            style={{ ...primaryButtonStyle, marginTop: 16 }}
          >
            <span style={adminButtonContentStyle}>
              {busy && <ButtonSpinner />}
              {adminText(locale, 'saveButton')}
            </span>
          </button>
          {couponSettingsMessage && (
            <p style={adminFeedbackStyle}>{couponSettingsMessage}</p>
          )}
        </div>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>
            {adminText(locale, 'couponPendingQueueTitle', {
              count: String(pendingCoupons.length),
            })}
          </div>
          {pendingCoupons.length === 0 && (
            <p style={{ fontSize: 13, color: '#64748b', marginTop: 8 }}>
              {adminText(locale, 'couponPendingQueueEmpty')}
            </p>
          )}
          {pendingCoupons.map((coupon) => (
            <div
              key={coupon.id}
              style={{
                display: 'flex',
                gap: 12,
                alignItems: 'center',
                marginTop: 14,
                borderTop: '1px solid #F0EDF8',
                paddingTop: 14,
                ...(isUnpaidCoupon(coupon)
                  ? { opacity: 0.55, filter: 'grayscale(1)' }
                  : null),
              }}
            >
              {coupon.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={coupon.imageUrl}
                  alt=""
                  style={{
                    width: 56,
                    height: 56,
                    objectFit: 'cover',
                    borderRadius: 10,
                    flexShrink: 0,
                  }}
                />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                  {coupon.title}
                  <span
                    style={{
                      display: 'inline-block',
                      marginLeft: 8,
                      padding: '2px 10px',
                      fontSize: 11.5,
                      fontWeight: 700,
                      borderRadius: 999,
                      backgroundColor: '#FEF3C7',
                      color: '#b45309',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {adminText(locale, 'couponPendingBadge')}
                  </span>
                  {isUnpaidCoupon(coupon) && (
                    <span
                      style={{
                        display: 'inline-block',
                        marginLeft: 6,
                        padding: '2px 10px',
                        fontSize: 11.5,
                        fontWeight: 700,
                        borderRadius: 999,
                        backgroundColor: '#E8EAF1',
                        color: '#5B6472',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {adminText(locale, 'couponUnpaidBadge')}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12.5, color: '#475569' }}>
                  {coupon.exhibitorName}
                </div>
                {coupon.description && (
                  <p style={{ fontSize: 13, margin: '2px 0 0' }}>
                    {coupon.description}
                  </p>
                )}
              </div>
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  flexShrink: 0,
                  flexWrap: 'wrap',
                }}
              >
                {isUnpaidCoupon(coupon) && (
                  <button
                    onClick={() => void handleManualCouponPaid(coupon)}
                    disabled={busy}
                    style={{
                      padding: '8px 16px',
                      fontSize: 13.5,
                      fontWeight: 700,
                      borderRadius: 12,
                      border: '1px solid #16a34a',
                      backgroundColor: '#ffffff',
                      color: '#15803d',
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'couponManualPaidButton')}
                  </button>
                )}
                <button
                  onClick={() => void handleApproveCoupon(coupon)}
                  disabled={busy || isUnpaidCoupon(coupon)}
                  style={{
                    ...primaryButtonStyle,
                    padding: '8px 16px',
                    fontSize: 13.5,
                    opacity: isUnpaidCoupon(coupon) ? 0.5 : 1,
                  }}
                >
                  {adminText(locale, 'couponApproveButton')}
                </button>
                <button
                  onClick={() => void handleRejectCoupon(coupon)}
                  disabled={busy}
                  style={{
                    padding: '8px 16px',
                    fontSize: 13.5,
                    fontWeight: 600,
                    borderRadius: 12,
                    border: '1px solid #D9D4EC',
                    backgroundColor: '#ffffff',
                    color: '#b91c1c',
                    cursor: 'pointer',
                  }}
                >
                  {adminText(locale, 'couponRejectButton')}
                </button>
              </div>
            </div>
          ))}
          {queueMessage && <p style={adminFeedbackStyle}>{queueMessage}</p>}
        </div>
        <div
          style={{
            ...cardStyle,
            marginTop: 12,
            padding: 24,
            backgroundColor: '#F5F3FF',
            border: '1px solid #DDD6FE',
          }}
        >
          <div style={{ fontWeight: 800, fontSize: 15, color: '#4C1D95' }}>
            {adminText(locale, 'couponOptionTitle')}
          </div>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
            {adminText(locale, 'couponOptionBody', { cap: String(couponCap) })}
          </p>
          {couponCap >= COUPON_OPTION_MAX_CAP ? (
            <p style={{ fontSize: 13, fontWeight: 600, color: '#b45309', marginTop: 8 }}>
              {adminText(locale, 'couponOptionMaxNote')}
            </p>
          ) : (
            <button
              type="button"
              onClick={() =>
                void openHonkeLink({
                  purpose: 'coupon-option',
                  eventId,
                  fallbackUrl: `${HONKE_COUPON_OPTION_URL}?eventId=${eventId}`,
                })
              }
              style={{
                ...primaryButtonStyle,
                marginTop: 10,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {adminText(locale, 'couponOptionButton')}
            </button>
          )}
        </div>
        {filterExhibitor && (
          <div
            style={{
              ...cardStyle,
              marginTop: 12,
              padding: '12px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              backgroundColor: '#F5F3FF',
              border: '1px solid #DDD6FE',
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 600, color: '#4C1D95' }}>
              {adminText(locale, 'couponFilterLabel', {
                name: filterExhibitor.name,
                count: String(visibleCoupons.length),
              })}
            </span>
            <button
              type="button"
              onClick={() => setCouponExhibitorFilter(null)}
              style={{
                padding: '5px 12px',
                fontSize: 12.5,
                fontWeight: 600,
                borderRadius: 999,
                border: '1px solid #D9D4EC',
                backgroundColor: '#ffffff',
                color: VIOLET,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {adminText(locale, 'couponFilterClear')}
            </button>
          </div>
        )}
        {filterExhibitor && visibleCoupons.length === 0 && (
          <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
            {adminText(locale, 'couponsFilteredEmpty')}
          </p>
        )}
        {visibleCoupons.map((coupon) => (
          <article
            key={coupon.id}
            id={`admin-row-coupon-${coupon.id}`}
            style={{
              ...cardStyle,
              padding: '18px 20px',
              marginTop: 12,
              transition: 'background-color 0.5s ease, border-color 0.5s ease',
              ...(highlight?.kind === 'coupon' && highlight.id === coupon.id
                ? { backgroundColor: '#F3EFFF', borderColor: VIOLET }
                : null),
              ...(isUnpaidCoupon(coupon)
                ? { opacity: 0.55, filter: 'grayscale(1)' }
                : null),
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{coupon.title}</div>
              {coupon.pendingApproval && (
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 999,
                    backgroundColor: '#FEF3C7',
                    color: '#b45309',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {adminText(locale, 'couponPendingBadge')}
                </span>
              )}
              {isUnpaidCoupon(coupon) && (
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 999,
                    backgroundColor: '#E8EAF1',
                    color: '#5B6472',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {adminText(locale, 'couponUnpaidBadge')}
                </span>
              )}
              {!coupon.active && (
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 999,
                    backgroundColor: '#E8EAF1',
                    color: '#5B6472',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {adminText(locale, 'badgeInactive')}
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
              {coupon.exhibitorName}
              {coupon.keywords.length > 0 &&
                adminText(locale, 'keywordsSuffix', { keywords: coupon.keywords.join('、') })}
            </div>
            {coupon.description && <p style={{ fontSize: 13, marginTop: 2 }}>{coupon.description}</p>}
            {(coupon.pendingApproval || isUnpaidCoupon(coupon)) && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                {isUnpaidCoupon(coupon) && (
                  <button
                    onClick={() => void handleManualCouponPaid(coupon)}
                    disabled={busy}
                    style={{
                      padding: '8px 16px',
                      fontSize: 13.5,
                      fontWeight: 700,
                      borderRadius: 12,
                      border: '1px solid #16a34a',
                      backgroundColor: '#ffffff',
                      color: '#15803d',
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'couponManualPaidButton')}
                  </button>
                )}
                {coupon.pendingApproval && (
                  <button
                    onClick={() => void handleApproveCoupon(coupon)}
                    disabled={busy || isUnpaidCoupon(coupon)}
                    style={{
                      ...primaryButtonStyle,
                      padding: '8px 16px',
                      fontSize: 13.5,
                      opacity: isUnpaidCoupon(coupon) ? 0.5 : 1,
                    }}
                  >
                    {adminText(locale, 'couponApproveButton')}
                  </button>
                )}
              </div>
            )}
            <div style={{ marginTop: 10 }}>
              <CouponImagePicker
                imageUrl={coupon.imageUrl ?? null}
                onChange={(url) => void handleCouponImageChange(coupon, url)}
                uploadFile={uploadCouponPhoto}
                labels={{
                  label: adminText(locale, 'couponImageLabel'),
                  select: adminText(locale, 'couponImageSelectButton'),
                  remove: adminText(locale, 'couponImageRemoveButton'),
                  uploading: adminText(locale, 'couponImageUploading'),
                  uploadFailed: adminText(locale, 'couponImageUploadFailed'),
                }}
              />
            </div>
          </article>
        ))}
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <label style={labelStyle}>
            {adminText(locale, 'exhibitorSelectLabel')}
            <select
              style={inputStyle}
              value={couponForm.exhibitorId}
              onChange={(e) => setCouponForm({ ...couponForm, exhibitorId: e.target.value })}
            >
              <option value="">{adminText(locale, 'selectPlaceholder')}</option>
              {exhibitors.map((exhibitor) => (
                <option key={exhibitor.id} value={exhibitor.id}>
                  {exhibitor.name}
                </option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponTitleLabel')}
            <input style={inputStyle} value={couponForm.title} onChange={(e) => setCouponForm({ ...couponForm, title: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponDescLabel')}
            <input style={inputStyle} value={couponForm.description} onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponKeywordsLabel')}
            <input style={inputStyle} value={couponForm.keywords} onChange={(e) => setCouponForm({ ...couponForm, keywords: e.target.value })} placeholder={adminText(locale, 'couponKeywordsPlaceholder')} />
          </label>
          <div style={{ marginBottom: 12 }}>
            <CouponImagePicker
              imageUrl={couponImageUrl}
              onChange={setCouponImageUrl}
              uploadFile={uploadCouponPhoto}
              labels={{
                label: adminText(locale, 'couponImageLabel'),
                select: adminText(locale, 'couponImageSelectButton'),
                remove: adminText(locale, 'couponImageRemoveButton'),
                uploading: adminText(locale, 'couponImageUploading'),
                uploadFailed: adminText(locale, 'couponImageUploadFailed'),
              }}
            />
          </div>
          <button
            onClick={handleAddCoupon}
            disabled={busy || !couponForm.exhibitorId || !couponForm.title.trim() || coupons.length >= couponCap}
            style={primaryButtonStyle}
          >
            <span style={adminButtonContentStyle}>
              {pendingForm === 'coupon' && <ButtonSpinner />}
              {pendingForm === 'coupon'
                ? adminText(locale, 'addingLabel')
                : adminText(locale, 'addCouponButton')}
            </span>
          </button>
          {couponMessage && <p style={adminFeedbackStyle}>{couponMessage}</p>}
        </div>
      </section>
    </AdminShell>
  );
}
