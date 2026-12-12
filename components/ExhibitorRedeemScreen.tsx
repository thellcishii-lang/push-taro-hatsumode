'use client';

// components/ExhibitorRedeemScreen.tsx
// Push-taro 初詣 の出店者用 消込専用画面（広告主の入口と共用）。
// 入口は2つ: 出店者は /e/[eventId]/redeem（消込ログイン）、広告主は
// /e/[eventId]/advertiser（広告主ログイン）。広告主は消し込みをしない
// ので、出店者のログイン画面に着地させない（2026-12-12 指摘）。
// ログイン後の画面はアカウントの種類（kind）で出し分ける従来どおり。
// メール+パスワード（イベント専用アクセスコード）でログインし、自社の
// クーポンだけを消し込む。ログインはサーバー照合（exhibitor-login API）が
// 発行するカスタムトークンでセッション化する。出店者は Firebase Auth の
// アカウントを持たない（Auth は主催者だけ）。
// 他社のクーポンかどうかはサーバー側（消込API）が判定するので、
// ここで他社のQRを読んでも 403 で弾かれる。
// カメラ読み取りの作法は本家の店舗画面（app/shop）に合わせている。
// 画面の固定文は4言語辞書（lib/ui-text.ts）。出店者の言語は
// 出店者レコードに保存され、次回ログイン時も引き継がれる。
// 見た目は承認済みモック（出店者）準拠: 白地に紫のブランド名、会社名＋
// 言語セグメントのバー、紫の角枠つきスキャナー、大きなスキャンボタン、
// 緑の結果カード、自社クーポンはアイコン＋進捗バーつきの行で出す。
// 自社クーポンの作成・編集・削除もこの画面で行う（イベントのクーポン
// 設定に従い、認証オン／課金の方式では作成分は主催者の認証待ちになる）。
// ブースで立ったまま使うため、スキャンボタンと結果表示は大きく作る。
// 結果表示はスキャン部のすぐ下に出す（ページ末尾には出さない）。
// 上部の入口（チャット・特設サイト・お店ページ）は、影のある
// 「浮いたボタン」に統一する（components/redeem-button-styles.ts）。
// 並びは2列×2段の角丸タイル（グリッド）。
// 「お店ページを編集／会社情報を編集」のタイルは、編集パネル
// （ExhibitorProfileSection）を重ね表示で開く。編集エリアは
// 2026-12-07 の仕様で画面下部には置かない（丸ごと重ね表示へ移した）。
// チャットの入口には未読バッジを出す: 出所は出店者チャットと同じ
// 集計 API の totalUnread で、表示時と重ね表示を閉じた時に取り直す。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
  signInWithCustomToken,
  signOut,
} from 'firebase/auth';
import { Html5Qrcode } from 'html5-qrcode';
import { auth } from '@/lib/firebase-client';
import {
  SUPPORTED_LOCALES,
  normalizeLocale,
  type Locale,
} from '@/lib/i18n';
import { redeemText, uiText } from '@/lib/ui-text';
import {
  isExhibitorSessionForEvent,
  parseExhibitorSessionUid,
} from '@/lib/exhibitor-session-uid';
import PasswordInput from '@/components/PasswordInput';
import CouponImagePicker from '@/components/CouponImagePicker';
import ExhibitorProfileSection from '@/components/ExhibitorProfileSection';
import { SiteViewer } from '@/components/SiteViewer';
import { useEventHomeIcon } from '@/components/EventHomeIcon';
import {
  specialSiteUrl,
  useEmbeddedView,
  withEmbedMarker,
} from '@/lib/site-viewer';
import {
  redeemEntryGridStyle,
  redeemEntryTileBadgeStyle,
  redeemEntryTileIconStyle,
  redeemEntryTileStyle,
  redeemNeutralButtonShadow,
  redeemPrimaryButtonShadow,
} from '@/components/redeem-button-styles';

interface Exhibitor {
  id: string;
  name: string;
  lang: string;
  /** アカウントの種類（'shop' = 出店者 / 'advertiser' = 広告主）。exhibitor-me が返す。 */
  kind?: string;
}

interface OwnCoupon {
  id: string;
  title: string;
  description: string;
  keywords?: string[];
  active: boolean;
  imageUrl?: string | null;
  /** 主催者の認証待ちかどうか（認証されるまで参拝者には出ない）。 */
  pendingApproval?: boolean;
  claimedCount?: number;
  redeemedCount?: number;
}

interface CouponSettingsState {
  enabled: boolean;
  mode: 'immediate' | 'approval' | 'paid';
}

interface RedeemResult {
  ok: boolean;
  text: string;
  at: Date;
}

const VIOLET = '#B3352B';
const VIOLET_BRIGHT = '#C84A38';

// モックの言語セグメントは短い表記（EN など）。保存・送信は従来どおり locale で行う。
const PILL_LABELS: Record<Locale, string> = {
  ja: '日本語',
  en: 'EN',
  zh: '中文',
  ko: '한국어',
};

const containerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 480,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#f8fafc',
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '12px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 16,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const primaryButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '14px 20px',
  fontWeight: 700,
  fontSize: 16,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: redeemPrimaryButtonShadow,
};

const scanButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '19px 16px',
  fontWeight: 800,
  fontSize: 19,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 14,
  cursor: 'pointer',
  boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 10,
};

const stopButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '16px 20px',
  fontWeight: 700,
  fontSize: 17,
  backgroundColor: '#ffffff',
  color: '#b91c1c',
  border: '2px solid #ef4444',
  borderRadius: 14,
  cursor: 'pointer',
  boxShadow: redeemNeutralButtonShadow,
};

const logoutButtonStyle: React.CSSProperties = {
  padding: '7px 13px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 999,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  color: '#475569',
  cursor: 'pointer',
  flexShrink: 0,
  boxShadow: redeemNeutralButtonShadow,
};

function formatTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function ExhibitorRedeemScreen({
  audience = 'shop',
}: {
  /** 入口の種類。'advertiser' は広告主ログインの見出しで出す。 */
  audience?: 'shop' | 'advertiser';
} = {}) {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useState<Locale>('ja');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [exhibitor, setExhibitor] = useState<Exhibitor | null>(null);
  const [exhibitorError, setExhibitorError] = useState('');
  const [coupons, setCoupons] = useState<OwnCoupon[]>([]);
  // クーポンの投稿設定（イベント側）と、自分のクーポン課金対象かどうか。
  // exhibitor-coupons の GET が一緒に返す。作成フォームの出し分けに使う。
  const [couponSettings, setCouponSettings] =
    useState<CouponSettingsState | null>(null);
  const [couponPaid, setCouponPaid] = useState(false);
  // クーポン作成フォームと、その結果メッセージ。
  const [newCoupon, setNewCoupon] = useState({
    title: '',
    description: '',
    keywords: '',
  });
  const [newCouponImageUrl, setNewCouponImageUrl] = useState<string | null>(
    null,
  );
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponFormMessage, setCouponFormMessage] = useState('');
  // クーポンのインライン編集（開いているクーポンとフォームの値）。
  const [editingCouponId, setEditingCouponId] = useState<string | null>(null);
  const [couponEditForm, setCouponEditForm] = useState({
    title: '',
    description: '',
    keywords: '',
    imageUrl: null as string | null,
  });
  const [couponEditMessage, setCouponEditMessage] = useState('');
  const [manualClaimId, setManualClaimId] = useState('');
  const [result, setResult] = useState<RedeemResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  // 特設サイト入口の表示判定（exhibitor-me の応答で決まる）とビューアの開閉
  const [siteEnabled, setSiteEnabled] = useState(false);
  const [siteOpen, setSiteOpen] = useState(false);
  // お店ページの重ね表示（別タブで開くと戻り先が参拝者ページになるため、
  // 消込画面の上に iframe で重ね、閉じれば元の状態に戻る）
  const [shopPreviewOpen, setShopPreviewOpen] = useState(false);
  // 出店者チャットも同じ重ね表示で開く（消込画面から出る入口は
  // すべて重ね表示に統一し、閉じれば必ず消込画面に戻れるようにする）
  const [chatPreviewOpen, setChatPreviewOpen] = useState(false);
  // 編集パネル（AI連携・プレビュー・広告）の重ね表示の開閉。
  // 編集エリアは画面下部に置かず、この重ね表示の中だけに出す。
  const [editPanelOpen, setEditPanelOpen] = useState(false);
  // チャットの未読合計（「チャットを開く」入口のバッジ用）。
  // iframe を開かなくても新着が分かるように、消込画面の時点で出す。
  const [chatUnread, setChatUnread] = useState(0);
  // 万一この画面自体が iframe 内に出た場合は、入口を通常遷移にする
  // （iframe の入れ子禁止。lib/site-viewer.ts 参照）
  const embedded = useEmbeddedView();
  const scannerRef = useRef<Html5Qrcode | null>(null);

  // お店がこの画面をホーム画面に追加したときも、そのイベントの
  // アイコン（主催者設定）になるようにする。manifest は出店者画面
  // 専用（start_url = この画面）、アイコンは公開 API から取る
  // （共通処理: components/EventHomeIcon.tsx）。
  useEventHomeIcon(eventId, {
    manifestHref: `/api/manifest/event/${eventId}/exhibitor`,
  });

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
    } catch {
      // 保存が読めなくても日本語で続行する
    }
  }, [eventId]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const callApi = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error(redeemText(locale, 'loginRequired'));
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
        throw new Error(data.error ?? redeemText(locale, 'apiError', { status: String(res.status) }));
      return data;
    },
    [user, locale],
  );

  const loadCoupons = useCallback(async () => {
    const data = await callApi(`/api/events/${eventId}/exhibitor-coupons`);
    setCoupons(data.coupons ?? []);
    const settings = data.couponSettings as CouponSettingsState | undefined;
    if (
      settings &&
      typeof settings.enabled === 'boolean' &&
      (settings.mode === 'immediate' ||
        settings.mode === 'approval' ||
        settings.mode === 'paid')
    ) {
      setCouponSettings(settings);
    }
    setCouponPaid(data.couponPaid === true);
  }, [callApi, eventId]);

  // チャットの未読合計の取得。出所は出店者チャットのハブが使うのと
  // 同じ集計 API（GET /api/events/{eventId}/chat/exhibitor）で、
  // 応答の totalUnread（全スレッドの未読合計）をそのまま使う。
  // 画面表示時と、チャットの重ね表示を閉じたタイミングで呼び直す。
  // 取得に失敗したらバッジは出さない（入口自体はそのまま使う）。
  const loadChatUnread = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/chat/exhibitor`,
      )) as { totalUnread?: unknown };
      const total = data.totalUnread;
      setChatUnread(
        typeof total === 'number' && total > 0 ? Math.floor(total) : 0,
      );
    } catch {
      setChatUnread(0);
    }
  }, [callApi, eventId]);

  // クーポン画像のアップロード（出店者向け API）。FormData で送るため
  // callApi（JSON 固定）ではなく、SNS投稿写真と同じ生 fetch で行う。
  const uploadCouponPhoto = useCallback(
    async (file: File): Promise<string> => {
      if (!user) throw new Error(redeemText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(
        `/api/events/${eventId}/exhibitor-coupons/photo`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
          body: form,
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.url !== 'string') {
        throw new Error(
          data.error ?? redeemText(locale, 'couponImageUploadFailed'),
        );
      }
      return data.url as string;
    },
    [user, eventId, locale],
  );

  // 自社クーポンの画像の差し替え・取り外し（その場で保存する）。
  const [couponImageMessage, setCouponImageMessage] = useState('');
  const handleCouponImageChange = async (
    coupon: OwnCoupon,
    url: string | null,
  ) => {
    setCouponImageMessage('');
    try {
      const data = (await callApi(
        `/api/events/${eventId}/exhibitor-coupons/${coupon.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ imageUrl: url }),
        },
      )) as { coupon?: OwnCoupon };
      setCoupons((current) =>
        current.map((c) =>
          c.id === coupon.id
            ? { ...c, imageUrl: data.coupon?.imageUrl ?? url }
            : c,
        ),
      );
      setCouponImageMessage(redeemText(locale, 'couponImageSaved'));
    } catch (e) {
      setCouponImageMessage(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'couponImageSaveFailed'),
      );
    }
  };

  const splitKeywords = (value: string): string[] =>
    value
      .split(/[,、]/)
      .map((k) => k.trim())
      .filter(Boolean);

  // 自社クーポンの新規作成。認証オン／課金の方式では、作成した
  // クーポンは認証待ちになり、一覧に「認証待ち」と出る。
  const handleCreateCoupon = async () => {
    setCouponBusy(true);
    setCouponFormMessage('');
    try {
      const data = (await callApi(`/api/events/${eventId}/exhibitor-coupons`, {
        method: 'POST',
        body: JSON.stringify({
          title: newCoupon.title,
          description: newCoupon.description || undefined,
          keywords: splitKeywords(newCoupon.keywords),
          imageUrl: newCouponImageUrl ?? undefined,
        }),
      })) as { coupon?: OwnCoupon };
      setNewCoupon({ title: '', description: '', keywords: '' });
      setNewCouponImageUrl(null);
      setCouponFormMessage(
        data.coupon?.pendingApproval
          ? redeemText(locale, 'couponCreatedPending')
          : redeemText(locale, 'couponCreated'),
      );
      await loadCoupons();
    } catch (e) {
      setCouponFormMessage(
        e instanceof Error ? e.message : redeemText(locale, 'couponImageSaveFailed'),
      );
    } finally {
      setCouponBusy(false);
    }
  };

  // 自社クーポンの編集フォームを開く（現在の値を入れた状態で）。
  const handleStartEditCoupon = (coupon: OwnCoupon) => {
    setEditingCouponId(coupon.id);
    setCouponEditForm({
      title: coupon.title,
      description: coupon.description,
      keywords: (coupon.keywords ?? []).join(', '),
      imageUrl: coupon.imageUrl ?? null,
    });
    setCouponEditMessage('');
  };

  // 自社クーポンの編集を保存する。公開状態と認証待ち状態は変わらない。
  const handleSaveCouponEdit = async (coupon: OwnCoupon) => {
    setCouponBusy(true);
    setCouponEditMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitor-coupons/${coupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: couponEditForm.title,
          description: couponEditForm.description,
          keywords: splitKeywords(couponEditForm.keywords),
          imageUrl: couponEditForm.imageUrl,
        }),
      });
      setEditingCouponId(null);
      setCouponFormMessage(redeemText(locale, 'couponEditSaved'));
      await loadCoupons();
    } catch (e) {
      setCouponEditMessage(
        e instanceof Error ? e.message : redeemText(locale, 'couponImageSaveFailed'),
      );
    } finally {
      setCouponBusy(false);
    }
  };

  // 自社クーポンの削除。取得記録が残っているものはサーバーが 409 で
  // 断るので、その理由をそのまま出す。
  const handleDeleteCoupon = async (coupon: OwnCoupon) => {
    if (!window.confirm(redeemText(locale, 'couponDeleteConfirm'))) return;
    setCouponBusy(true);
    setCouponFormMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitor-coupons/${coupon.id}`, {
        method: 'DELETE',
      });
      if (editingCouponId === coupon.id) setEditingCouponId(null);
      setCouponFormMessage(redeemText(locale, 'couponDeleted'));
      await loadCoupons();
    } catch (e) {
      setCouponFormMessage(
        e instanceof Error ? e.message : redeemText(locale, 'couponImageSaveFailed'),
      );
    } finally {
      setCouponBusy(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    // Auth のセッションはオリジンに1つだけ。別イベントの出店者セッションが
    // 生きている状態でこの画面を開くと、exhibitor-me は必ず 403 になり、
    // 「このイベントに登録されていない」という誤った案内になっていた。
    // セッションがこのイベントの出店者のものでない間は取得自体をせず、
    // 下のログインフォームでこのイベント用にログインし直してもらう。
    if (!isExhibitorSessionForEvent(user.uid, eventId)) return;
    (async () => {
      try {
        const me = await callApi(`/api/events/${eventId}/exhibitor-me`);
        setExhibitor(me.exhibitor);
        setSiteEnabled(me.siteEnabled === true);
        // 出店者レコードの言語（個人の選択）が画面の初期言語になる
        if (me.exhibitor?.lang) setLocale(normalizeLocale(me.exhibitor.lang));
        setExhibitorError('');
        await loadCoupons();
        await loadChatUnread();
      } catch (e) {
        setExhibitor(null);
        setExhibitorError(
          e instanceof Error ? e.message : redeemText(locale, 'exhibitorLoadFailed'),
        );
      }
    })();
    // locale は初期言語の確定にだけ使い、変更時の再取得は handleLocaleChange 側で行う
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, eventId, callApi]);

  const handleLocaleChange = async (next: Locale) => {
    setLocale(next);
    try {
      window.localStorage.setItem(`event-locale:${eventId}`, next);
    } catch {
      // 保存できなくても画面の切替は有効にする
    }
    if (user && exhibitor) {
      try {
        await callApi(`/api/events/${eventId}/exhibitor-me`, {
          method: 'PATCH',
          body: JSON.stringify({ lang: next }),
        });
        await loadCoupons();
      } catch {
        // 保存に失敗しても画面の切替は止めない
      }
    }
  };

  const languagePills = (
    <div
      role="group"
      aria-label={uiText(locale, 'language')}
      style={{
        display: 'inline-flex',
        backgroundColor: '#eef1f5',
        borderRadius: 999,
        padding: 3,
        gap: 2,
        flexShrink: 0,
      }}
    >
      {SUPPORTED_LOCALES.map((l) => {
        const selected = l === locale;
        return (
          <button
            key={l}
            onClick={() => void handleLocaleChange(l)}
            aria-pressed={selected}
            style={{
              padding: '6px 12px',
              fontSize: 13.5,
              fontWeight: 700,
              borderRadius: 999,
              border: 'none',
              backgroundColor: selected ? VIOLET : 'transparent',
              color: selected ? '#ffffff' : '#475569',
              boxShadow: selected ? redeemPrimaryButtonShadow : 'none',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {PILL_LABELS[l]}
          </button>
        );
      })}
    </div>
  );

  const brandRow = (right?: React.ReactNode) => (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <p style={{ fontSize: 21, fontWeight: 800, color: VIOLET, margin: 0, letterSpacing: -0.2 }}>
        Push-taro 初詣
      </p>
      {right}
    </div>
  );

  const resultCard = result && (
    <div
      role="status"
      style={{
        ...cardStyle,
        marginTop: 16,
        padding: '16px',
        display: 'flex',
        gap: 14,
        alignItems: 'flex-start',
        backgroundColor: result.ok ? '#f0fdf4' : '#fef2f2',
        border: `2px solid ${result.ok ? '#22c55e' : '#ef4444'}`,
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: 50,
          height: 50,
          borderRadius: '50%',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 26,
          fontWeight: 800,
          color: '#ffffff',
          backgroundColor: result.ok ? '#16a34a' : '#dc2626',
        }}
      >
        {result.ok ? '✓' : '✕'}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: 8,
          }}
        >
          {result.ok ? (
            <p style={{ fontSize: 20, fontWeight: 800, color: '#15803d', margin: 0 }}>
              {redeemText(locale, 'redeemDoneTitle')}
            </p>
          ) : (
            <span />
          )}
          <span style={{ fontSize: 12.5, color: '#64748b', whiteSpace: 'nowrap' }}>
            {redeemText(locale, 'resultTime', { time: formatTime(result.at) })}
          </span>
        </div>
        <p
          style={{
            fontSize: 16,
            fontWeight: 700,
            color: result.ok ? '#166534' : '#b91c1c',
            margin: result.ok ? '4px 0 0' : '2px 0 0',
          }}
        >
          {result.text}
        </p>
      </div>
    </div>
  );

  const handleLogin = async () => {
    setBusy(true);
    setResult(null);
    try {
      // メール+パスワード（コード）をサーバーで照合し、返ってきた
      // カスタムトークンでこのイベント専用のセッションを作る。
      const res = await fetch(`/api/events/${eventId}/exhibitor-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.customToken !== 'string') {
        throw new Error('login failed');
      }
      await signInWithCustomToken(auth, data.customToken);
    } catch {
      setResult({ ok: false, text: redeemText(locale, 'loginFailed'), at: new Date() });
    } finally {
      setBusy(false);
    }
  };

  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotMessage, setForgotMessage] = useState('');

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setForgotMessage(redeemText(locale, 'forgotPasswordNeedEmail'));
      return;
    }
    setForgotBusy(true);
    setForgotMessage('');
    try {
      // 登録の有無は応答に出ない（常に汎用の完了文になる）。
      const res = await fetch(`/api/events/${eventId}/exhibitor-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('request failed');
      setForgotMessage(redeemText(locale, 'forgotPasswordDone'));
    } catch {
      setForgotMessage(redeemText(locale, 'forgotPasswordFailed'));
    } finally {
      setForgotBusy(false);
    }
  };

  const doRedeem = useCallback(
    async (claimId: string) => {
      const trimmed = claimId.trim();
      if (!trimmed) return;
      setBusy(true);
      setResult(null);
      try {
        await callApi(`/api/events/${eventId}/redeem`, {
          method: 'POST',
          body: JSON.stringify({ claimId: trimmed }),
        });
        setResult({ ok: true, text: redeemText(locale, 'redeemDone'), at: new Date() });
        setManualClaimId('');
        // 消込したので件数表示を最新化する（失敗しても成功表示はそのまま）
        try {
          await loadCoupons();
        } catch {
          // 件数の再取得失敗で消込成功の表示は妨げない
        }
      } catch (e) {
        setResult({
          ok: false,
          text: e instanceof Error ? e.message : redeemText(locale, 'redeemFailed'),
          at: new Date(),
        });
      } finally {
        setBusy(false);
      }
    },
    [callApi, eventId, locale, loadCoupons],
  );

  const stopCamera = useCallback(async () => {
    const scanner = scannerRef.current;
    if (scanner) {
      try {
        if (scanner.isScanning) await scanner.stop();
        scanner.clear();
      } catch {
        // 停止失敗は無視する
      }
      scannerRef.current = null;
    }
    setScanning(false);
  }, []);

  const startCamera = async () => {
    setResult(null);
    try {
      const scanner = new Html5Qrcode('qr-reader');
      scannerRef.current = scanner;
      setScanning(true);
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decodedText) => {
          await stopCamera();
          await doRedeem(decodedText);
        },
        () => {},
      );
    } catch (error) {
      setScanning(false);
      const err = error as { name?: string; message?: string };
      if (err?.name === 'NotAllowedError' || (err?.message ?? '').includes('Permission')) {
        setResult({ ok: false, text: redeemText(locale, 'cameraDenied'), at: new Date() });
      } else if (err?.name === 'NotFoundError') {
        setResult({ ok: false, text: redeemText(locale, 'cameraNotFound'), at: new Date() });
      } else {
        setResult({ ok: false, text: redeemText(locale, 'cameraFailed'), at: new Date() });
      }
    }
  };

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, [stopCamera]);

  if (!authReady) return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;

  // 今のセッションがこのイベントの出店者のものか。Auth のセッションは
  // 1つしかないため、別イベントの出店者セッション保持中は消込画面を
  // 出さず、このイベントのログインフォームを出す（ログインでこの
  // イベント用に切り替わる）。セッションが無い場合も同じフォーム。
  const sessionRef = user ? parseExhibitorSessionUid(user.uid) : null;
  const isOwnExhibitorSession =
    sessionRef !== null && sessionRef.eventId === eventId;
  const foreignExhibitorSession =
    sessionRef !== null && sessionRef.eventId !== eventId;

  if (!user || !isOwnExhibitorSession) {
    return (
      <main style={containerStyle}>
        {brandRow(languagePills)}
        <h1 style={{ fontSize: 20, fontWeight: 800, margin: '18px 0 0' }}>
          {redeemText(
            locale,
            audience === 'advertiser'
              ? 'advertiserLoginTitle'
              : 'redeemLoginTitle',
          )}
        </h1>
        {foreignExhibitorSession && (
          <div
            style={{
              ...cardStyle,
              marginTop: 14,
              padding: '12px 16px',
              fontSize: 14,
              fontWeight: 600,
              lineHeight: 1.6,
              color: '#92400e',
              backgroundColor: '#fffbeb',
              border: '1px solid #fde68a',
            }}
          >
            {redeemText(locale, 'foreignSessionNote')}
          </div>
        )}
        <section style={{ ...cardStyle, padding: 16, marginTop: 14 }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
            {redeemText(locale, 'emailLabel')}
            <input style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}>
            {redeemText(locale, 'passwordLabel')}
            <PasswordInput style={inputStyle} value={password} onChange={setPassword} autoComplete="current-password" />
          </label>
          <button
            onClick={handleLogin}
            disabled={busy}
            style={{ ...primaryButtonStyle, marginTop: 20, opacity: busy ? 0.6 : 1 }}
          >
            {redeemText(locale, 'loginButton')}
          </button>
          <button
            onClick={() => void handleForgotPassword()}
            disabled={forgotBusy}
            style={{
              display: 'block',
              margin: '14px auto 0',
              padding: 0,
              background: 'none',
              border: 'none',
              color: VIOLET,
              fontSize: 13.5,
              fontWeight: 600,
              textDecoration: 'underline',
              cursor: 'pointer',
              opacity: forgotBusy ? 0.6 : 1,
            }}
          >
            {redeemText(locale, 'forgotPasswordLink')}
          </button>
          {forgotMessage && (
            <p style={{ fontSize: 13.5, color: '#334155', marginTop: 10, textAlign: 'center' }}>
              {forgotMessage}
            </p>
          )}
        </section>
        {resultCard}
      </main>
    );
  }

  const cornerStyle = (pos: React.CSSProperties): React.CSSProperties => ({
    position: 'absolute',
    width: 27,
    height: 27,
    borderColor: VIOLET_BRIGHT,
    borderStyle: 'solid',
    borderWidth: 0,
    ...pos,
  });

  return (
    <main style={containerStyle}>
      {brandRow(
        <button onClick={() => void signOut(auth)} style={logoutButtonStyle}>
          {redeemText(locale, 'logoutButton')}
        </button>,
      )}

      {exhibitorError && (
        <>
          {!exhibitor && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              {languagePills}
            </div>
          )}
          <div
            style={{
              ...cardStyle,
              marginTop: 12,
              padding: '14px 16px',
              fontSize: 15,
              fontWeight: 600,
              color: '#b91c1c',
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
            }}
          >
            {exhibitorError}
            {redeemText(locale, 'exhibitorErrorNote')}
          </div>
        </>
      )}

      {exhibitor && (
        <>
          <section
            style={{
              ...cardStyle,
              padding: '12px 14px',
              marginTop: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <p style={{ fontSize: 16.5, fontWeight: 800, margin: 0, flex: 1, minWidth: 110 }}>
              {exhibitor.name}
            </p>
            {languagePills}
          </section>

          <div style={redeemEntryGridStyle}>
            {embedded ? (
              <a
                href={withEmbedMarker(`/e/${eventId}/exhibitor/chat`)}
                style={{ ...redeemEntryTileStyle, color: '#0f766e' }}
              >
                <span style={redeemEntryTileIconStyle}>💬</span>
                <span>{redeemText(locale, 'chatOpenChatLink')}</span>
                {chatUnread > 0 && (
                  <span style={redeemEntryTileBadgeStyle}>{chatUnread}</span>
                )}
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setChatPreviewOpen(true)}
                style={{ ...redeemEntryTileStyle, color: '#0f766e' }}
              >
                <span style={redeemEntryTileIconStyle}>💬</span>
                <span>{redeemText(locale, 'chatOpenChatLink')}</span>
                {chatUnread > 0 && (
                  <span style={redeemEntryTileBadgeStyle}>{chatUnread}</span>
                )}
              </button>
            )}

            {siteEnabled &&
              (embedded ? (
                <a
                  href={withEmbedMarker(specialSiteUrl(eventId))}
                  style={redeemEntryTileStyle}
                >
                  <span style={redeemEntryTileIconStyle}>🌐</span>
                  <span>{uiText(locale, 'siteViewButton')}</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setSiteOpen(true)}
                  style={redeemEntryTileStyle}
                >
                  <span style={redeemEntryTileIconStyle}>🌐</span>
                  <span>{uiText(locale, 'siteViewButton')}</span>
                </button>
              ))}

            {exhibitor.kind === 'shop' &&
              (embedded ? (
                <a
                  href={withEmbedMarker(
                    `/e/${eventId}/exhibitors/${exhibitor.id}`,
                  )}
                  style={redeemEntryTileStyle}
                >
                  <span style={redeemEntryTileIconStyle}>🏠</span>
                  <span>{redeemText(locale, 'profileViewPage')}</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setShopPreviewOpen(true)}
                  style={redeemEntryTileStyle}
                >
                  <span style={redeemEntryTileIconStyle}>🏠</span>
                  <span>{redeemText(locale, 'profileViewPage')}</span>
                </button>
              ))}

            <button
              type="button"
              onClick={() => setEditPanelOpen(true)}
              style={redeemEntryTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>✏️</span>
              <span>
                {redeemText(
                  locale,
                  exhibitor.kind === 'advertiser'
                    ? 'advertiserEditLink'
                    : 'profileEditLink',
                )}
              </span>
            </button>
          </div>

          <section style={{ ...cardStyle, padding: 16, marginTop: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24">
                <path
                  d="M4 4h5v5H4zM15 4h5v5h-5zM4 15h5v5H4zM15 15h2v2h-2zM20 15h-1v1h1zM18 18h2v2h-2zM15 18h1v2h-3v-2h2z"
                  fill="#334155"
                />
                <path d="M6.5 6.5h1v1h-1zM17.5 6.5h1v1h-1zM6.5 17.5h1v1h-1z" fill="#334155" />
              </svg>
              <h2 style={{ fontSize: 14.5, fontWeight: 700, margin: 0, color: '#334155' }}>
                {redeemText(locale, 'scannerTitle')}
              </h2>
            </div>
            {!scanning && (
              <div
                aria-hidden="true"
                style={{
                  position: 'relative',
                  marginTop: 12,
                  height: 208,
                  borderRadius: 14,
                  backgroundColor: '#101828',
                  backgroundImage:
                    'linear-gradient(rgba(255,255,255,0.055) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.055) 1px, transparent 1px)',
                  backgroundSize: '26px 26px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                }}
              >
                <span style={cornerStyle({ top: 12, left: 12, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 7 })} />
                <span style={cornerStyle({ top: 12, right: 12, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 7 })} />
                <span style={cornerStyle({ bottom: 12, left: 12, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 7 })} />
                <span style={cornerStyle({ bottom: 12, right: 12, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 7 })} />
                <div
                  style={{
                    width: 96,
                    height: 96,
                    border: '2px dashed rgba(255, 255, 255, 0.5)',
                    borderRadius: 10,
                  }}
                />
                <p
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 10,
                    fontSize: 12.5,
                    color: 'rgba(255, 255, 255, 0.8)',
                    textAlign: 'center',
                    margin: 0,
                    padding: '0 16px',
                  }}
                >
                  {redeemText(locale, 'scanHint')}
                </p>
              </div>
            )}
            <div
              id="qr-reader"
              style={{ width: '100%', marginTop: scanning ? 12 : 0, borderRadius: 12, overflow: 'hidden' }}
            />
            {!scanning ? (
              <button
                onClick={startCamera}
                disabled={busy}
                style={{ ...scanButtonStyle, marginTop: 14, opacity: busy ? 0.6 : 1 }}
              >
                <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24">
                  <path
                    d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M3 12h18"
                    stroke="#ffffff"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
                {redeemText(locale, 'cameraStart')}
              </button>
            ) : (
              <button onClick={() => void stopCamera()} style={{ ...stopButtonStyle, marginTop: 14 }}>
                {redeemText(locale, 'cameraStop')}
              </button>
            )}
          </section>

          {resultCard}

          <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
            <label style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>
              {redeemText(locale, 'manualLabel')}
              <input
                style={inputStyle}
                type="text"
                value={manualClaimId}
                onChange={(e) => setManualClaimId(e.target.value)}
                placeholder={redeemText(locale, 'claimCodePlaceholder')}
              />
            </label>
            <button
              onClick={() => void doRedeem(manualClaimId)}
              disabled={busy || !manualClaimId.trim()}
              style={{
                ...primaryButtonStyle,
                marginTop: 12,
                opacity: busy || !manualClaimId.trim() ? 0.6 : 1,
              }}
            >
              {redeemText(locale, 'redeemButton')}
            </button>
          </section>

          <h2 style={{ fontSize: 18, fontWeight: 800, marginTop: 28 }}>
            {redeemText(locale, 'ownCouponsTitle')}
          </h2>
          {coupons.length === 0 && (
            <p style={{ fontSize: 14, color: '#64748b' }}>{redeemText(locale, 'noOwnCoupons')}</p>
          )}
          {couponImageMessage && (
            <p style={{ fontSize: 13, color: '#475569', marginTop: 8 }}>{couponImageMessage}</p>
          )}
          {couponFormMessage && (
            <p style={{ fontSize: 13, color: '#475569', marginTop: 8 }}>{couponFormMessage}</p>
          )}
          {couponSettings && !couponSettings.enabled ? (
            <p style={{ fontSize: 13.5, color: '#64748b', marginTop: 12 }}>
              {redeemText(locale, 'couponsDisabledNotice')}
            </p>
          ) : (
            <>
            {couponSettings?.mode === 'paid' && !couponPaid && (
              <p style={{ fontSize: 13.5, color: '#64748b', marginTop: 12 }}>
                {redeemText(locale, 'couponNotPaidNotice')}
              </p>
            )}
            <section style={{ ...cardStyle, padding: 16, marginTop: 12 }}>
              <div style={{ fontSize: 15, fontWeight: 800 }}>
                {redeemText(locale, 'couponCreateTitle')}
              </div>
              <label style={{ display: 'block', fontSize: 13.5, fontWeight: 700, marginTop: 12 }}>
                {redeemText(locale, 'couponTitleLabel')}
                <input
                  style={inputStyle}
                  value={newCoupon.title}
                  onChange={(e) => setNewCoupon({ ...newCoupon, title: e.target.value })}
                />
              </label>
              <label style={{ display: 'block', fontSize: 13.5, fontWeight: 700, marginTop: 10 }}>
                {redeemText(locale, 'couponDescLabel')}
                <input
                  style={inputStyle}
                  value={newCoupon.description}
                  onChange={(e) => setNewCoupon({ ...newCoupon, description: e.target.value })}
                />
              </label>
              <label style={{ display: 'block', fontSize: 13.5, fontWeight: 700, marginTop: 10 }}>
                {redeemText(locale, 'couponKeywordsLabel')}
                <input
                  style={inputStyle}
                  value={newCoupon.keywords}
                  onChange={(e) => setNewCoupon({ ...newCoupon, keywords: e.target.value })}
                />
              </label>
              <div style={{ marginTop: 10 }}>
                <CouponImagePicker
                  imageUrl={newCouponImageUrl}
                  onChange={setNewCouponImageUrl}
                  uploadFile={uploadCouponPhoto}
                  labels={{
                    label: redeemText(locale, 'couponImageLabel'),
                    select: redeemText(locale, 'couponImageSelectButton'),
                    remove: redeemText(locale, 'couponImageRemoveButton'),
                    uploading: redeemText(locale, 'couponImageUploading'),
                    uploadFailed: redeemText(locale, 'couponImageUploadFailed'),
                  }}
                />
              </div>
              <button
                onClick={() => void handleCreateCoupon()}
                disabled={couponBusy || !newCoupon.title.trim()}
                style={{
                  ...primaryButtonStyle,
                  marginTop: 14,
                  opacity: couponBusy || !newCoupon.title.trim() ? 0.6 : 1,
                }}
              >
                {couponBusy
                  ? redeemText(locale, 'couponCreating')
                  : redeemText(locale, 'couponCreateButton')}
              </button>
            </section>
            </>
          )}
          {coupons.map((coupon) => {
            const claimed = coupon.claimedCount ?? 0;
            const redeemed = coupon.redeemedCount ?? 0;
            const left = Math.max(claimed - redeemed, 0);
            const pct = claimed > 0 ? Math.round((redeemed / claimed) * 100) : 0;
            return (
              <article
                key={coupon.id}
                style={{
                  ...cardStyle,
                  borderRadius: 16,
                  padding: '15px 16px',
                  marginTop: 12,
                  display: 'flex',
                  gap: 13,
                  alignItems: 'flex-start',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    width: 50,
                    height: 50,
                    borderRadius: '50%',
                    backgroundColor: '#ede9fe',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <svg width="27" height="27" viewBox="0 0 24 24">
                    <path
                      d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1.5a2.5 2.5 0 0 0 0 5V16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1.5a2.5 2.5 0 0 0 0-5V8Z"
                      fill={VIOLET}
                    />
                    <path
                      d="M13.5 7v2M13.5 11v2M13.5 15v2"
                      stroke="#ede9fe"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeDasharray="0.1 3.1"
                    />
                  </svg>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>{coupon.title}</div>
                  {coupon.description && (
                    <p style={{ fontSize: 13, color: '#64748b', margin: '3px 0 0' }}>
                      {coupon.description}
                    </p>
                  )}
                  {!coupon.active && (
                    <p style={{ fontSize: 13, fontWeight: 700, color: '#b91c1c', margin: '6px 0 0' }}>
                      {redeemText(locale, 'couponInactive')}
                    </p>
                  )}
                  {coupon.pendingApproval && (
                    <p style={{ fontSize: 13, fontWeight: 700, color: '#b45309', margin: '6px 0 0' }}>
                      {redeemText(locale, 'couponPendingBadge')}
                    </p>
                  )}
                  {editingCouponId !== coupon.id && (
                    <div style={{ marginTop: 10 }}>
                      <CouponImagePicker
                        imageUrl={coupon.imageUrl ?? null}
                        onChange={(url) => void handleCouponImageChange(coupon, url)}
                        uploadFile={uploadCouponPhoto}
                        labels={{
                          label: redeemText(locale, 'couponImageLabel'),
                          select: redeemText(locale, 'couponImageSelectButton'),
                          remove: redeemText(locale, 'couponImageRemoveButton'),
                          uploading: redeemText(locale, 'couponImageUploading'),
                          uploadFailed: redeemText(locale, 'couponImageUploadFailed'),
                        }}
                      />
                    </div>
                  )}
                  {editingCouponId === coupon.id ? (
                    <div style={{ marginTop: 12 }}>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>
                        {redeemText(locale, 'couponTitleLabel')}
                        <input
                          style={inputStyle}
                          value={couponEditForm.title}
                          onChange={(e) =>
                            setCouponEditForm({ ...couponEditForm, title: e.target.value })
                          }
                        />
                      </label>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 700, marginTop: 8 }}>
                        {redeemText(locale, 'couponDescLabel')}
                        <input
                          style={inputStyle}
                          value={couponEditForm.description}
                          onChange={(e) =>
                            setCouponEditForm({ ...couponEditForm, description: e.target.value })
                          }
                        />
                      </label>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 700, marginTop: 8 }}>
                        {redeemText(locale, 'couponKeywordsLabel')}
                        <input
                          style={inputStyle}
                          value={couponEditForm.keywords}
                          onChange={(e) =>
                            setCouponEditForm({ ...couponEditForm, keywords: e.target.value })
                          }
                        />
                      </label>
                      <div style={{ marginTop: 10 }}>
                        <CouponImagePicker
                          imageUrl={couponEditForm.imageUrl}
                          onChange={(url) =>
                            setCouponEditForm({ ...couponEditForm, imageUrl: url })
                          }
                          uploadFile={uploadCouponPhoto}
                          labels={{
                            label: redeemText(locale, 'couponImageLabel'),
                            select: redeemText(locale, 'couponImageSelectButton'),
                            remove: redeemText(locale, 'couponImageRemoveButton'),
                            uploading: redeemText(locale, 'couponImageUploading'),
                            uploadFailed: redeemText(locale, 'couponImageUploadFailed'),
                          }}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                        <button
                          onClick={() => void handleSaveCouponEdit(coupon)}
                          disabled={couponBusy || !couponEditForm.title.trim()}
                          style={{
                            padding: '9px 18px',
                            fontSize: 13.5,
                            fontWeight: 700,
                            borderRadius: 10,
                            border: 'none',
                            backgroundColor: VIOLET,
                            color: '#ffffff',
                            cursor: 'pointer',
                            opacity: couponBusy || !couponEditForm.title.trim() ? 0.6 : 1,
                          }}
                        >
                          {redeemText(locale, 'couponSaveButton')}
                        </button>
                        <button
                          onClick={() => setEditingCouponId(null)}
                          disabled={couponBusy}
                          style={{
                            padding: '9px 18px',
                            fontSize: 13.5,
                            fontWeight: 600,
                            borderRadius: 10,
                            border: '1px solid #cbd5e1',
                            backgroundColor: '#ffffff',
                            color: '#475569',
                            cursor: 'pointer',
                          }}
                        >
                          {redeemText(locale, 'couponCancelButton')}
                        </button>
                      </div>
                      {couponEditMessage && (
                        <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 8 }}>
                          {couponEditMessage}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                      <button
                        onClick={() => handleStartEditCoupon(coupon)}
                        disabled={couponBusy}
                        style={{
                          padding: '7px 14px',
                          fontSize: 13,
                          fontWeight: 600,
                          borderRadius: 999,
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#ffffff',
                          color: '#475569',
                          cursor: 'pointer',
                        }}
                      >
                        {redeemText(locale, 'couponEditButton')}
                      </button>
                      <button
                        onClick={() => void handleDeleteCoupon(coupon)}
                        disabled={couponBusy}
                        style={{
                          padding: '7px 14px',
                          fontSize: 13,
                          fontWeight: 600,
                          borderRadius: 999,
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#ffffff',
                          color: '#b91c1c',
                          cursor: 'pointer',
                        }}
                      >
                        {redeemText(locale, 'couponDeleteButton')}
                      </button>
                    </div>
                  )}
                </div>
                <div style={{ flexShrink: 0, textAlign: 'right' }}>
                  <p style={{ fontSize: 13, fontWeight: 700, color: '#334155', margin: 0 }}>
                    {redeemText(locale, 'redeemProgress', {
                      redeemed: String(redeemed),
                      left: String(left),
                    })}
                  </p>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      justifyContent: 'flex-end',
                      marginTop: 7,
                    }}
                  >
                    <div
                      aria-hidden="true"
                      style={{
                        width: 84,
                        height: 8,
                        borderRadius: 999,
                        backgroundColor: '#e2e8f0',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${pct}%`,
                          backgroundColor: VIOLET,
                          borderRadius: 999,
                        }}
                      />
                    </div>
                    <span style={{ fontSize: 12.5, color: '#64748b', fontWeight: 600 }}>
                      {pct}%
                    </span>
                  </div>
                </div>
              </article>
            );
          })}

        </>
      )}

      {siteOpen && (
        <SiteViewer
          eventId={eventId}
          locale={locale}
          onClose={() => setSiteOpen(false)}
        />
      )}

      {shopPreviewOpen && exhibitor && (
        <SiteViewer
          eventId={eventId}
          locale={locale}
          url={`/e/${eventId}/exhibitors/${exhibitor.id}`}
          title={redeemText(locale, 'profileViewPage')}
          onClose={() => setShopPreviewOpen(false)}
        />
      )}

      {chatPreviewOpen && (
        <SiteViewer
          eventId={eventId}
          locale={locale}
          url={`/e/${eventId}/exhibitor/chat`}
          title={redeemText(locale, 'chatOpenChatLink')}
          onClose={() => {
            setChatPreviewOpen(false);
            // 閉じたタイミングで未読を取り直し、バッジを最新化する
            void loadChatUnread();
          }}
        />
      )}

      {editPanelOpen && exhibitor && (
        <ExhibitorProfileSection
          eventId={eventId}
          locale={locale}
          callApi={callApi}
          kind={exhibitor.kind === 'advertiser' ? 'advertiser' : 'shop'}
          onClose={() => setEditPanelOpen(false)}
        />
      )}
    </main>
  );
}
