'use client';

// app/e/[eventId]/page.tsx
// Push-taro 初詣 の参拝者登録画面（QRコードの着地先）。
// 流れ: イベント情報の確認 → 通知許可とFCMトークン取得 → 登録API。
// 本人確認は端末認証のみ: 匿名認証で端末の識別子（uid）を得て登録する
// （電話番号は一切集めない。「タップで登録」）。
// 画面の固定文は4言語辞書（lib/ui-text.ts）で切り替える。初期表示は
// イベントのデフォルト言語、本人が切り替えたらその選択が優先される。
// クーポン表示: 取得済みを上部に固定し、全カタログは出店者ごとの
// アコーディオンにする（100件あっても縦に伸びないように）。
// セクション表示（2026-12-08 E2E）: 取得済みクーポン／クーポン
// カタログ／お知らせ／行事予定は、特設サイト・チャット・おみくじ・
// 言語と合わせて全部で8つのタイルに統一する（大きさ・並べ方は
// 入口タイルと同じ）。タイルを押すと中身がタイル列の下に展開する
// （既定は閉じた状態）。4セクションの並びは 取得済みクーポン →
// クーポンカタログ → お知らせ → 行事予定。件数が増えても縦に
// 伸び放題にならない。
// 開閉の作法（同日の追加E2E）: セクションタイルはアコーディオン式で
// 同時に開けるのは1つだけ。開いたタイルは色が濃くなり、押し込まれた
// ように見える（押したことが色と立体感の両方で分かる）。タイル列の
// 全タイルには影と質感で立体感を付けて「押せるボタン」に見せる。
// 開いたら中身の頭までスクロールし、中身の頭にも閉じるボタンを置く
// （タイルをもう一度押しても閉じられる）。
// タイル完成形（2026-12-09）: 条件で出るもの（案内PDF・主催者リンク・
// 広告・ガチャ・入場用QR）も同じタイル列に入れ、全タイルの高さを
// 112px に固定して大きさを完全にそろえる。並びは 特設サイト →
// チャット → 案内PDF → 主催者リンク → 広告 → 取得済みクーポン →
// クーポンカタログ → お知らせ → 行事予定 → おみくじ → ガチャ →
// 入場用QR → 言語。元日の羊の挨拶は全画面ではなく、イベント名タブと
// タイル列の間に差し込む形で出す（表示は初回のみ・タップで消える）。
// イベント名タブのボタン化（同日の追加E2E）: 特設サイトへの入口は
// イベント名タブ（帯）自体をボタンにし、タイル列の特設サイトタイルは
// 廃止した。タブがボタンになるのは特設サイトが有効なイベントだけで、
// 無効なら今までどおりの帯のまま。並びは チャット → 案内PDF →
// 主催者リンク → 広告 → 取得済みクーポン → クーポンカタログ →
// お知らせ → 行事予定 → おみくじ → ガチャ → 入場用QR → 言語。
// 取得状態は画面を開いている間15秒ごと＋タブ復帰時に再取得し、
// 消込が手動リロードなしで「使用済み」に切り替わるようにしている。
// 見た目は承認済みモック（参拝者 v2）準拠: ブランド行＋薄紫のイベント
// カード（言語はピル選択）、取得済みカードはQR常時表示、登録フェーズでは
// 画面下に固定したプッシュ有効化バナーが登録ボタンになる。
// 結果・エラーの文は、操作した場所のすぐ近くに出す（ページ末尾には出さない）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
} from 'firebase/auth';
import { auth, requestFCMToken } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import {
  SUPPORTED_LOCALES,
  resolveLocale,
  type Locale,
} from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { unifiedPortalSessionUrl } from '@/lib/portal-link-shared';
import { buildCouponGroups } from '@/lib/coupon-groups';
import { syncAppBadge } from '@/lib/app-badge';
import { shouldShowNewYearGreeting } from '@/lib/new-year-greeting';
import { NewYearSheepGreeting } from '@/components/NewYearSheepGreeting';
import { OmikujiSection } from '@/components/OmikujiSection';
import { GachaSection } from '@/components/GachaSection';
import { VisitorAuthenticatorLink } from '@/components/VisitorAuthenticatorLink';
import {
  VisitorSchedule,
  type VisitorScheduleEntry,
} from '@/components/VisitorSchedule';
import { QRCodeSVG } from 'qrcode.react';
import { Html5Qrcode } from 'html5-qrcode';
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
} from '@/components/redeem-button-styles';

interface PublicEventLink {
  title: string;
  url: string;
}

interface PublicEvent {
  name: string;
  startDate: string;
  endDate: string;
  status: 'draft' | 'live' | 'ended';
  resetMode: 'full-daily' | 'keep-phones' | 'none';
  defaultLocale: string;
  /** 入場用QRの取り込みが有効か（主催者設定。オフなら画面に何も出さない） */
  admissionQrEnabled: boolean;
  /** おみくじを使うか（主催者設定。未指定の旧応答はオンとして扱う） */
  omikujiEnabled?: boolean;
  /** ガチャを使うか（主催者設定。オフなら画面に何も出さない） */
  gachaEnabled?: boolean;
  /** 主催者リンク（最大3件）。未登録なら空で、画面に何も出さない */
  links?: PublicEventLink[];
  /** 特設サイトが有効か（イベント名タブをボタンにするかの判定） */
  siteEnabled?: boolean;
  /** 特設サイトのお題。特設サイト無効のイベントでは null（何も出さない） */
  siteTheme?: { enabled: boolean; title: string } | null;
  /** チャットの出し方。visible の間だけチャットボタンを出す */
  siteChat?: { visible: boolean } | null;
  /**
   * ホーム画面アイコンの画像 URL（主催者設定）。設定されていれば
   * apple-touch-icon をこの画像に差し替える。未設定・旧応答は null で、
   * 既定のアイコンのまま。
   */
  appIconUrl?: string | null;
  /**
   * 参拝者トップの表示名（主催者設定）。帯に出る名前で、そのまま
   * （翻訳せずに）表示される。未設定・旧応答は null で、その場合は
   * 帯にイベント名が出る。
   */
  bandDisplayName?: string | null;
}

interface AdmissionQrState {
  stored: boolean;
  content: string | null;
}

type Phase =
  | 'loading'
  | 'not-found'
  | 'unavailable'
  | 'register'
  | 'done';

interface PublicCoupon {
  id: string;
  title: string;
  description: string;
  exhibitorName: string;
  exhibitorId: string;
  keywords: string[];
  imageUrl: string | null;
}

interface MemberClaim {
  claimId: string;
  couponId: string;
  title: string;
  exhibitorName: string;
  status: 'claimed' | 'redeemed';
}

interface InfoPdf {
  id: string;
  title: string;
  url: string;
}

interface EventNotice {
  id: string;
  title: string;
  body: string;
  sentAt: string | null;
  attachment: {
    url: string;
    type: 'pdf' | 'image';
    storagePath: string;
  } | null;
}

const ACCENT = '#B3352B';
const ACCENT_BRIGHT = '#C84A38';
// アプリのアイコンの色（public/icon-192x192.png / icon-512x512.png の
// 主色で、アプリ全体のマニフェスト theme_color と同じ #ff6b6b）。
// イベント名タブの地の色はこの色に合わせる（2026-12-08 E2E追加指摘）。
const ICON_COLOR = '#ff6b6b';
const CLAIM_BLUE = '#2563eb';
const INK = '#2A1E17';
const HERO_GRADIENT = 'linear-gradient(135deg, #F7E8CF, #F0D9AE)';
const CARD_GRADIENT = 'linear-gradient(180deg, #FBF3E2, #F5E7CB)';

// モックの言語ピルは短い表記（EN など）。選択の保存・送信は従来どおり locale で行う。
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
  boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
};

// チャットタイルの中身チップ（SNS投稿・お題）。タイルの薄い色地の上でも
// 読めるよう、白地＋緑系の文字・枠線にする。
const topTileChipStyle: React.CSSProperties = {
  backgroundColor: 'rgba(255, 255, 255, 0.7)',
  color: '#0f766e',
  border: '1px solid rgba(15, 118, 110, 0.4)',
  fontSize: 12,
  fontWeight: 700,
  borderRadius: 999,
  padding: '2px 9px',
  whiteSpace: 'nowrap',
};

// セクションタイルの補助行（件数と開閉の向き）。タイルの色地の上でも
// 読めるよう、少し濃いめのグレーにする。
const sectionTileMetaStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: '#7c4a42',
  whiteSpace: 'nowrap',
};

// 上部タイル列の立体感（2026-12-08 E2E追加指摘）: 入口タイルの共用
// スタイルに、上側のハイライト（白の差し込み）と下側の縁の影を
// 重ねて「押せるボタン」に見える質感を付ける。参拝者トップの
// タイル列全体（入口タイル・セクションタイルとも）に統一して適用
// する（消込画面側の共用スタイル自体は変えない）。
const topTileStyle: React.CSSProperties = {
  ...redeemEntryTileStyle,
  // 高さは全タイル 112px に固定する（2026-12-09: 中身の行数で背が
  // バラつくのをやめ、タイル列の大きさを完全にそろえる。最大だった
  // チャットタイルの実測 ≒110px に余裕を持たせた寸法）。
  height: 112,
  background:
    'linear-gradient(180deg, #fdf3f1 0%, #fbeae8 55%, #f5d9d4 100%)',
  boxShadow:
    '0 4px 10px rgba(15, 23, 42, 0.18), 0 1px 2px rgba(15, 23, 42, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.8), inset 0 -3px 0 rgba(179, 53, 43, 0.16)',
};

// 開いているセクションタイル: ブランド色まで濃くし、影を内側に
// 寄せて少し沈ませ、「押し込まれた」状態に見せる。押したことが色と
// 立体感の両方で分かるようにする。濃い地なので文字は白にそろえる
// （閉じているタイルは薄い地＋ブランド色の文字で読める組み合わせ）。
const topTileOpenStyle: React.CSSProperties = {
  ...topTileStyle,
  background: 'linear-gradient(180deg, #c04537 0%, #B3352B 100%)',
  border: '1px solid #922a20',
  color: '#ffffff',
  boxShadow:
    'inset 0 3px 8px rgba(90, 20, 14, 0.45), inset 0 -1px 0 rgba(255, 255, 255, 0.25), 0 1px 2px rgba(15, 23, 42, 0.10)',
  transform: 'translateY(1px)',
};

// 開いているタイルの補助行も白文字にそろえる。
const sectionTileOpenMetaStyle: React.CSSProperties = {
  ...sectionTileMetaStyle,
  color: '#ffffff',
};

// イベント名タブ（帯）の見た目: 地の色はアプリのアイコンの色
// （ICON_COLOR）に合わせ、文字は白にする（2026-12-08 E2E追加指摘:
// 黄色い地だと締まらない）。タイル列と同じく、影とハイライトで
// 浮かせて立体感を出す。特設サイトが有効なイベントでは帯自体が
// ボタンになる（2026-12-09 追加E2E）が、見た目はこの共用スタイルで
// そろえる。
const eventBandStyle: React.CSSProperties = {
  background: `linear-gradient(180deg, #ff7d7d 0%, ${ICON_COLOR} 55%, #f95f5f 100%)`,
  border: '1px solid rgba(190, 40, 40, 0.45)',
  borderRadius: 20,
  padding: '18px 16px',
  marginTop: 14,
  boxShadow:
    '0 8px 20px rgba(255, 107, 107, 0.38), 0 2px 4px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.45), inset 0 -3px 0 rgba(160, 30, 30, 0.25)',
};

// 帯がボタンのときだけ出す「特設サイトを見る ›」のヒント行。
const eventBandHintStyle: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 700,
  color: 'rgba(255, 255, 255, 0.92)',
  margin: '10px 0 0',
};

// 開いた中身の頭に置く「閉じる」ボタン（登録情報の開閉ボタンと
// 同じ作法の白地ピル）。
const sectionCloseButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 13,
  fontWeight: 700,
  color: ACCENT,
  backgroundColor: '#ffffff',
  border: `1px solid ${ACCENT}`,
  borderRadius: 999,
  cursor: 'pointer',
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '10px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 12,
  fontSize: 16,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const buttonStyle: React.CSSProperties = {
  padding: '12px 20px',
  fontWeight: 700,
  fontSize: 15,
  width: '100%',
  marginTop: 16,
  backgroundColor: ACCENT,
  color: '#ffffff',
  border: 'none',
  borderRadius: 14,
  cursor: 'pointer',
  boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
};

const feedbackStyle: React.CSSProperties = {
  marginTop: 12,
  fontSize: 14,
  color: '#b91c1c',
  whiteSpace: 'pre-wrap',
};

// 画面上部のイベントアイコン。主催者が設定したアイコン（appIconUrl）が
// あればそれを出し、未設定のときだけ既定のピンにする（ホーム画面の
// アイコンと同じ規則）。
function EventHeaderIcon({ appIconUrl }: { appIconUrl?: string | null }) {
  if (!appIconUrl) return <PinLogo />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={appIconUrl}
      alt=""
      aria-hidden="true"
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        objectFit: 'cover',
        flexShrink: 0,
        boxShadow: '0 3px 8px rgba(179, 53, 43, 0.35)',
      }}
    />
  );
}

function PinLogo() {
  return (
    <div
      aria-hidden="true"
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        background: `linear-gradient(135deg, ${ACCENT_BRIGHT}, ${ACCENT})`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        boxShadow: '0 3px 8px rgba(179, 53, 43, 0.35)',
      }}
    >
      <svg width="25" height="25" viewBox="0 0 24 24">
        <path
          d="M12 21.5s-7.2-5.6-7.2-11.1a7.2 7.2 0 1 1 14.4 0c0 5.5-7.2 11.1-7.2 11.1Z"
          fill="#ffffff"
        />
        <circle cx="12" cy="9.7" r="2.7" fill={ACCENT} />
      </svg>
    </div>
  );
}

export default function EventVisitorPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<User | null>(null);
  // 本人の実際の購読（サーバー側トークン）の有無。通知の有効表示は
  // 現在の開き方ではなくこちらで出す。
  const [pushEnabled, setPushEnabled] = useState(false);
  // 通知オフの確認表示と実行中・失敗の状態
  const [pushOffConfirmOpen, setPushOffConfirmOpen] = useState(false);
  const [pushOffBusy, setPushOffBusy] = useState(false);
  const [pushOffFailed, setPushOffFailed] = useState(false);
  // 共通ポータルのタイルから開かれたか（「マイポータルに戻る」導線と
  // 通知案内の出し分けに使う。セッション中は保持する）
  const [fromPortal, setFromPortal] = useState(false);
  // 本人キー（別名解決済み）。「マイポータルに戻る」もキー付き入口を通し、
  // クッキーが見えない開き方でも別の共通会員を作らないために保持する
  const [portalMemberId, setPortalMemberId] = useState<string | null>(null);
  // ポータル引き継ぎトークン（検証が終わるまで登録状態の確認を待つ）
  const [handoffToken, setHandoffToken] = useState<string | null>(null);
  const [handoffReady, setHandoffReady] = useState(true);
  // iPhone のブラウザタブか／ホーム画面アプリか（通知案内の出し分け）
  const [iosContext, setIosContext] = useState<{
    isIos: boolean;
    isStandalone: boolean;
  }>({ isIos: false, isStandalone: false });
  const [locale, setLocale] = useState<Locale>('ja');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [couponQuery, setCouponQuery] = useState('');
  const [coupons, setCoupons] = useState<PublicCoupon[]>([]);
  // 掲載中の広告があるかどうか（広告一覧への入口の表示判定）
  const [hasAds, setHasAds] = useState(false);
  const [myClaims, setMyClaims] = useState<MemberClaim[]>([]);
  const [notices, setNotices] = useState<EventNotice[]>([]);
  const [scheduleEntries, setScheduleEntries] = useState<VisitorScheduleEntry[]>([]);
  const [showNewYearGreeting, setShowNewYearGreeting] = useState(false);
  const [couponMessage, setCouponMessage] = useState('');
  const [infoPdfs, setInfoPdfs] = useState<InfoPdf[]>([]);
  // QRを開いている取得済みクーポン。undefined = 未操作（先頭の未使用分を開く）
  const [openClaimId, setOpenClaimId] = useState<string | null | undefined>(undefined);
  const [chatUnread, setChatUnread] = useState(0);
  // SNS投稿が有効か（チャットボタンの中身チップ表示用。ハブと同じ応答から取る）
  const [chatSnsEnabled, setChatSnsEnabled] = useState(false);
  // 特設サイトビューアの開閉（入口はイベント名タブのボタン。
  // 特設サイトが有効なイベントだけでボタンになる）
  const [siteOpen, setSiteOpen] = useState(false);
  // iframe の中で開かれた場合は、イベント名タブのボタンを通常遷移に
  // して iframe の入れ子を作らない（lib/site-viewer.ts 参照）
  const embedded = useEmbeddedView();
  // 入場用QR（外部発行）の保存状態。null = 未取得
  const [admissionQr, setAdmissionQr] = useState<AdmissionQrState | null>(null);
  const [qrExpanded, setQrExpanded] = useState(false);
  const [qrEditing, setQrEditing] = useState(false);
  const [qrScanning, setQrScanning] = useState(false);
  const [qrManual, setQrManual] = useState('');
  const [qrBusy, setQrBusy] = useState(false);
  const [qrFeedback, setQrFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const qrScannerRef = useRef<Html5Qrcode | null>(null);
  // 登録状態の確認は開いたときに1回だけ（二重実行の防止）
  const statusCheckedRef = useRef(false);
  // カタログで展開中の出店者グループ（検索中は全グループ展開扱い）
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  // タイルで開閉するセクション（取得済みクーポン／クーポンカタログ／
  // お知らせ／行事予定／おみくじ／言語）。アコーディオン式で、同時に
  // 開けるのは1つだけ（別のタイルを押すと今開いているものが閉じる）。
  // 既定はすべて閉じた状態。
  const [openSection, setOpenSection] = useState<string | null>(null);
  // 開いた中身の先頭（閉じるボタンの位置）へのスクロール先。
  const openContentRef = useRef<HTMLDivElement | null>(null);
  // セクションを開いたら、開いた中身の頭が見える位置までスクロール
  // する（タイル列の下に展開しても、押した人は中身の頭から見られる）。
  useEffect(() => {
    if (!openSection) return;
    const el = openContentRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [openSection]);
  // 登録完了後の「登録情報の扱い」説明は、ボタンで開くまで出さない
  const [doneInfoOpen, setDoneInfoOpen] = useState(false);

  // iPhone で「ホーム画面に追加」したときに Web アプリとして開かれるよう、
  // このイベント専用の manifest（start_url = このページ）を差し込む。
  // manifest が無いと新しい iOS では Safari のブックマーク扱いになり、
  // スタンドアローン判定が false のまま通知登録が止まってしまう。
  // 主催者がホーム画面アイコンを設定したイベントでは、apple-touch-icon
  // もその画像に差し替わる（共通処理: components/EventHomeIcon.tsx。
  // 出店者・主催者の入り口も同じアイコンで揃う）。
  useEventHomeIcon(eventId, {
    appIconUrl: event?.appIconUrl ?? null,
    manifestHref: `/api/manifest/event/${eventId}`,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        if (!res.ok) {
          if (!cancelled) setPhase('not-found');
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        const ev = data.event as PublicEvent;
        setEvent(ev);
        // 本人の保存済み選択 > イベントのデフォルト > 日本語
        let stored: string | null = null;
        try {
          stored = window.localStorage.getItem(`event-locale:${eventId}`);
        } catch {
          // 保存が読めなくてもデフォルト言語で続行する
        }
        setLocale(resolveLocale(stored, ev.defaultLocale));
        setPhase(ev.status === 'live' ? 'register' : 'unavailable');
        // 案内PDFは登録前でも見られる（会場案内など）
        try {
          const pdfRes = await fetch(`/api/events/${eventId}/info-pdfs/public`);
          const pdfData = await pdfRes.json().catch(() => ({}));
          if (!cancelled && pdfRes.ok) setInfoPdfs(pdfData.pdfs ?? []);
        } catch {
          // PDFが読めなくても登録フローは止めない
        }
      } catch {
        if (!cancelled) setPhase('not-found');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
      }),
    [],
  );

  // 共通ポータルのタイルから開かれた場合の入口処理:
  // - from=portal / 引き継ぎトークンがあれば「ポータルから来た」ことを
  //   セッションに保持し、「マイポータルに戻る」導線を出す
  // - トークンは URL から消して保持し、本人の結び付けが終わるまで
  //   登録状態の確認を待つ（ブラウザで開かれても登録済みに見せるため）
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('portal_handoff');
    const cameFromPortal = params.get('from') === 'portal' || Boolean(token);
    let stored = false;
    try {
      if (cameFromPortal) window.sessionStorage.setItem('portal-entry', '1');
      stored = window.sessionStorage.getItem('portal-entry') === '1';
    } catch {
      // 保存できなくても今回の表示には使う
    }
    if (cameFromPortal || stored) setFromPortal(true);
    if (token) {
      setHandoffToken(token);
      setHandoffReady(false);
      params.delete('portal_handoff');
      params.delete('from');
      const query = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
      );
    }
    setIosContext({
      isIos: /iphone|ipad|ipod/i.test(window.navigator.userAgent),
      isStandalone:
        (window.navigator as unknown as { standalone?: boolean }).standalone ===
          true ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(display-mode: standalone)').matches),
    });
  }, []);

  // 引き継ぎトークンの検証と本人への結び付け（端末認証が用意できてから）
  useEffect(() => {
    if (!user || !handoffToken) return;
    let cancelled = false;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        await fetch('/api/portal/handoff', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ token: handoffToken, eventId }),
        });
      } catch {
        // 結び付けに失敗しても画面は従来どおり進める
      } finally {
        if (!cancelled) {
          setHandoffToken(null);
          setHandoffReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, handoffToken, eventId]);

  // 端末認証: 匿名認証でサインインし、端末の識別子（uid）を得る。
  // uid は端末側に保持されるため、同じ端末では同じ参拝者として扱われる。
  // 実際のサインインは共通ヘルパー経由にする（保存済みセッションの復元を
  // 待ち、出店者・主催者のセッションがあれば絶対に上書きしない）。
  useEffect(() => {
    if (!event || user) return;
    void ensureVisitorUser(auth);
  }, [event, user]);

  // 登録済みの端末には登録バナーを出さない: 開いたときに登録状態を確認し、
  // 登録済みならそのまま利用画面（done）へ進める。あわせて、通知許可が
  // 済んでいる端末では FCM トークンを裏で付け直し、トークンの差し替えや
  // 言語トピックのずれを再登録なしで自己修復する。日次リセットで購読が
  // 消えたあとも、許可済みならタップなしで付け直して「閉じたら解除」
  // にならないようにする。許可ダイアログはここでは絶対に出さない
  // （requestPermission は呼ばない）。iPhone のブラウザタブでは通知を
  // 受け取れないため付け直しはしない（ホーム画面アプリ側の購読を
  // そのまま使う）。確認失敗のときは従来どおり登録フェーズのままにする。
  useEffect(() => {
    // ポータル引き継ぎの結び付けが終わるまでは確認しない
    // （結び付け前の端末キーで「未登録」と判定しないため）
    if (!user || !event || phase !== 'register' || !handoffReady) return;
    if (statusCheckedRef.current) return;
    statusCheckedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/events/${eventId}/registration-status`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled || !res.ok) return;
        if (typeof data.memberId === 'string' && data.memberId) {
          setPortalMemberId(data.memberId);
        }
        const registered = data.registered === true;
        if (!cancelled) {
          setPushEnabled(
            typeof data.pushEnabled === 'boolean'
              ? data.pushEnabled
              : registered,
          );
        }
        if (registered) setPhase('done');
        // トークンの付け直し（失敗しても画面はそのまま出す）。
        // 未登録でも許可済みなら付け直して登録済みに戻す（日次リセット
        // 後やトークン消失後の自己修復。許可ダイアログは出ない）。
        try {
          const isIosDevice = /iphone|ipad|ipod/i.test(
            window.navigator.userAgent,
          );
          const isStandaloneNow =
            (window.navigator as unknown as { standalone?: boolean })
              .standalone === true ||
            window.matchMedia('(display-mode: standalone)').matches;
          if (isIosDevice && !isStandaloneNow) return;
          if (
            typeof Notification === 'undefined' ||
            Notification.permission !== 'granted'
          ) {
            return;
          }
          const fcmToken = await requestFCMToken({ shopName: event.name });
          if (!fcmToken || cancelled) return;
          const healToken = await user.getIdToken();
          const healRes = await fetch(`/api/events/${eventId}/register`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${healToken}`,
            },
            // 自動付け直しであることを伝える（本人が通知をオフにしている
            // 場合はサーバー側で登録し直さない）
            body: JSON.stringify({ fcmToken, lang: locale, source: 'heal' }),
          });
          if (!cancelled && healRes.ok) {
            const healData = await healRes.json().catch(() => ({}));
            // 本人がオフにしている場合は pushEnabled: false が返る。
            // そのときは登録バナー（再度オンにする入口）を出したままにする。
            if (healData.pushEnabled === false) {
              setPushEnabled(false);
            } else {
              setPushEnabled(true);
              setPhase('done');
            }
          }
        } catch {
          // 付け直しに失敗しても画面は止めない（次に開いたとき再試行される）
        }
      } catch {
        // 状態が読めなくても従来どおり登録フェーズのままにする
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, event, phase, eventId, locale, handoffReady]);

  // 「マイポータルに戻る」: 本人キーがまだ取れていない場合は取り直して
  // からキー付き入口へ遷移する（素の /portal では別会員を作り得る）
  const handlePortalReturnClick = async (
    clickEvent: React.MouseEvent<HTMLAnchorElement>,
  ) => {
    if (portalMemberId) return;
    clickEvent.preventDefault();
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/registration-status`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = res.ok ? await res.json().catch(() => ({})) : {};
      if (typeof data.memberId === 'string' && data.memberId) {
        setPortalMemberId(data.memberId);
        window.location.href = unifiedPortalSessionUrl(data.memberId);
      }
    } catch {
      // キー付き入口が取れないときは遷移しない（別会員を作らない）
    }
  };

  const handleLocaleChange = async (next: Locale) => {
    setLocale(next);
    try {
      window.localStorage.setItem(`event-locale:${eventId}`, next);
    } catch {
      // 保存できなくても画面の切替は有効にする
    }
    // 登録済みなら、購読者の言語（＝プッシュの言語）も付け替える
    if (user) {
      try {
        const idToken = await user.getIdToken();
        await fetch(`/api/events/${eventId}/language`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ lang: next }),
        });
      } catch {
        // 付け替えに失敗しても画面の切替は止めない（次回登録時に反映される）
      }
    }
  };

  const handleRegister = async () => {
    if (!event) return;
    setBusy(true);
    setMessage('');
    try {
      // iPhone はホーム画面に追加した状態でないと Web Push を受け取れない（本家と同じ案内）
      const isStandalone =
        (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
        window.matchMedia('(display-mode: standalone)').matches;
      const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
      if (isIos && !isStandalone) {
        setMessage(
          uiText(
            locale,
            fromPortal ? 'portalIosEnableGuide' : 'iosStandalone',
          ),
        );
        return;
      }

      if (typeof Notification === 'undefined') {
        setMessage(uiText(locale, 'tokenFailed'));
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        // 拒否されたときだけ設定の案内を出す（iPhone のホーム画面
        // アプリではブラウザではなく iPhone の設定が正しい案内先）。
        // 許可ダイアログを閉じただけ（default）のときは再試行を案内する。
        setMessage(
          uiText(
            locale,
            permission === 'denied'
              ? isIos
                ? 'permissionDeniedIos'
                : 'permissionDenied'
              : 'permissionRetry',
          ),
        );
        return;
      }
      const fcmToken = await requestFCMToken({ shopName: event.name });
      if (!fcmToken) {
        setMessage(uiText(locale, 'tokenFailed'));
        return;
      }

      let currentUser = user;
      if (!currentUser) {
        // 復元待ち込みの共通ヘルパーで用意する（既存セッションは壊さない）
        currentUser = await ensureVisitorUser(auth);
        if (currentUser) setUser(currentUser);
      }
      if (!currentUser) {
        setMessage(uiText(locale, 'registerFailed'));
        return;
      }
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/events/${eventId}/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        // 明示的な有効化（通知オフ状態があれば解除される）
        body: JSON.stringify({ fcmToken, lang: locale, source: 'explicit' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? uiText(locale, 'registerFailed'));
        return;
      }
      setPushEnabled(true);
      setPhase('done');
    } catch {
      setMessage(uiText(locale, 'registerRetry'));
    } finally {
      setBusy(false);
    }
  };

  // 通知をオフにする。全トークンの解除とオフ状態の記録はサーバー側で行い、
  // 成功したら登録バナー（再度オンにする入口）に戻す。
  const handlePushOff = async () => {
    if (!user || pushOffBusy) return;
    setPushOffBusy(true);
    setPushOffFailed(false);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/notifications/off`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        setPushOffFailed(true);
        return;
      }
      setPushEnabled(false);
      setPushOffConfirmOpen(false);
      setPhase('register');
    } catch {
      setPushOffFailed(true);
    } finally {
      setPushOffBusy(false);
    }
  };

  // カタログは全件を取得し、絞り込みは画面側（lib/coupon-groups.ts）で行う。
  // 件数は契約枠で最大でも100件程度なので、全件読みでも問題ない。
  // 行事予定（簡易タイムテーブル）: 公開APIから表示言語で取得する
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/events/${eventId}/schedule/public?lang=${locale}`,
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && Array.isArray(data.entries)) {
          setScheduleEntries(data.entries as VisitorScheduleEntry[]);
        }
      } catch {
        // 行事予定が取得できなくても画面は出す
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId, locale]);

  // 元日の羊の挨拶: 1月1日（端末の現地時間）の初回表示時のみ出す。
  // 表示済みフラグは端末側にだけあるため、日次リセットの影響を受けない。
  // 大晦日の夜に開いたまま年を越した端末でも出るよう、開いた瞬間
  // だけでなく定期的に再判定する（表示済みフラグは表示した瞬間に
  // 立つので、閉じた後に再判定で出直すことはない）。
  useEffect(() => {
    const check = () => {
      try {
        if (shouldShowNewYearGreeting(new Date(), window.localStorage)) {
          setShowNewYearGreeting(true);
        }
      } catch {
        // localStorage が使えない環境では挨拶なしで通常画面へ
      }
    };
    check();
    const timer = window.setInterval(check, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const loadCoupons = async (loc: Locale) => {
    try {
      const res = await fetch(`/api/events/${eventId}/coupons/public?lang=${loc}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) setCoupons(data.coupons ?? []);
    } catch {
      // 一覧取得の失敗は登録フロー自体を止めない
    }
  };

  const loadMyClaims = async (currentUser: User, loc: Locale) => {
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/events/${eventId}/my-claims?lang=${loc}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setMyClaims(data.claims ?? []);
    } catch {
      // 同上
    }
  };

  // お知らせは登録済みの参拝者だけが API から取得できる（未登録は 403 で空のまま）
  const loadNotices = async (currentUser: User, loc: Locale) => {
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/events/${eventId}/notices?lang=${loc}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setNotices(data.notices ?? []);
    } catch {
      // 同上
    }
  };

  useEffect(() => {
    if (!user) return;
    void loadCoupons(locale);
    void loadMyClaims(user, locale);
    void loadNotices(user, locale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, eventId, locale]);

  // 掲載中の広告があるイベントでは、広告一覧への入口を出す。
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/ads/public`);
        const data = await res.json().catch(() => ({}));
        setHasAds(res.ok && Array.isArray(data.ads) && data.ads.length > 0);
      } catch {
        // 広告が読めなくても参拝者画面は止めない
      }
    })();
  }, [eventId]);

  // チャットの未読数（チャットボタンに出すバッジ用）。あわせて
  // SNS投稿が有効かどうかも受け取り、チャットボタンの中身表示に使う。
  useEffect(() => {
    if (!user || phase !== 'done' || !event?.siteChat?.visible) return;
    let cancelled = false;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/events/${eventId}/chat`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) {
          const unread =
            typeof data.totalUnread === 'number' ? data.totalUnread : 0;
          setChatUnread(unread);
          // ホーム画面アイコンのバッジも同じ未読数に合わせる
          syncAppBadge(unread);
          setChatSnsEnabled(data.social?.enabled === true);
        }
      } catch {
        // 失敗しても画面は止めない
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, phase, event?.siteChat?.visible, eventId]);

  // 入場用QRの保存状態は、機能がオンのイベントでだけ取得する
  const loadAdmissionQr = async (currentUser: User) => {
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/events/${eventId}/admission-qr`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setAdmissionQr({
          stored: data.stored === true,
          content: typeof data.content === 'string' ? data.content : null,
        });
      }
    } catch {
      // 状態が読めなくても他の機能は止めない
    }
  };

  useEffect(() => {
    if (!user || !event?.admissionQrEnabled) return;
    void loadAdmissionQr(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, eventId, event?.admissionQrEnabled]);

  const saveAdmissionQrContent = async (content: string) => {
    if (!user) return;
    setQrBusy(true);
    setQrFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/admission-qr`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ content }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setQrFeedback({
          text: data.error ?? uiText(locale, 'admissionQrSaveFailed'),
          error: true,
        });
        return;
      }
      // サーバー側で前後の空白を取り除いて保存するので表示も合わせる
      setAdmissionQr({ stored: true, content: content.trim() });
      setQrEditing(false);
      setQrExpanded(true);
      setQrManual('');
      setQrFeedback({ text: uiText(locale, 'admissionQrSaved'), error: false });
    } catch {
      setQrFeedback({ text: uiText(locale, 'admissionQrSaveFailed'), error: true });
    } finally {
      setQrBusy(false);
    }
  };

  const handleDeleteAdmissionQr = async () => {
    if (!user) return;
    setQrBusy(true);
    setQrFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/admission-qr`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setQrFeedback({
          text: data.error ?? uiText(locale, 'admissionQrDeleteFailed'),
          error: true,
        });
        return;
      }
      setAdmissionQr({ stored: false, content: null });
      setQrExpanded(false);
      setQrFeedback({ text: uiText(locale, 'admissionQrDeleted'), error: false });
    } catch {
      setQrFeedback({ text: uiText(locale, 'admissionQrDeleteFailed'), error: true });
    } finally {
      setQrBusy(false);
    }
  };

  const stopQrCamera = useCallback(async () => {
    const scanner = qrScannerRef.current;
    if (scanner) {
      try {
        if (scanner.isScanning) await scanner.stop();
        scanner.clear();
      } catch {
        // 停止失敗は無視する
      }
      qrScannerRef.current = null;
    }
    setQrScanning(false);
  }, []);

  const startQrCamera = async () => {
    setQrFeedback(null);
    try {
      const scanner = new Html5Qrcode('admission-qr-reader');
      qrScannerRef.current = scanner;
      setQrScanning(true);
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decodedText) => {
          await stopQrCamera();
          await saveAdmissionQrContent(decodedText);
        },
        () => {},
      );
    } catch (error) {
      setQrScanning(false);
      const err = error as { name?: string; message?: string };
      if (err?.name === 'NotAllowedError' || (err?.message ?? '').includes('Permission')) {
        setQrFeedback({ text: uiText(locale, 'admissionQrCameraDenied'), error: true });
      } else if (err?.name === 'NotFoundError') {
        setQrFeedback({ text: uiText(locale, 'admissionQrCameraNotFound'), error: true });
      } else {
        setQrFeedback({ text: uiText(locale, 'admissionQrCameraFailed'), error: true });
      }
    }
  };

  useEffect(() => {
    return () => {
      void stopQrCamera();
    };
  }, [stopQrCamera]);

  // 登録後は取得状態を自動で追いかける: ブースで消込されたら、
  // 手動リロードなしでカードが「使用済み」に切り替わりQRが閉じる。
  useEffect(() => {
    if (!user || (phase !== 'register' && phase !== 'done')) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        void loadMyClaims(user, locale);
        void loadNotices(user, locale);
      }
    };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, phase, eventId, locale]);

  const handleClaim = async (couponId: string) => {
    if (!user) return;
    setBusy(true);
    setCouponMessage('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/coupons/${couponId}/claim`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCouponMessage(data.error ?? uiText(locale, 'claimFailed'));
        return;
      }
      setCouponMessage(uiText(locale, 'claimedMessage'));
      await loadMyClaims(user, locale);
    } catch {
      setCouponMessage(uiText(locale, 'claimFailed'));
    } finally {
      setBusy(false);
    }
  };

  const toggleGroup = (exhibitorName: string) => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(exhibitorName)) {
        next.delete(exhibitorName);
      } else {
        next.add(exhibitorName);
      }
      return next;
    });
  };

  // アコーディオン式の開閉: 開いているタイルをもう一度押すと閉じ、
  // 別のタイルを押すと今のものが閉じて新しいものが開く。
  const toggleSection = (key: string) => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  const closeSection = () => setOpenSection(null);

  // 開いた中身の頭に置く閉じる行（タイルをもう一度押しても閉じられる）。
  const sectionCloseRow = (
    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <button
        type="button"
        onClick={closeSection}
        style={sectionCloseButtonStyle}
      >
        ✕ {uiText(locale, 'sectionCloseButton')}
      </button>
    </div>
  );

  if (phase === 'loading') return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;
  if (phase === 'not-found') {
    return (
      <main style={containerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <PinLogo />
          <p style={{ fontSize: 19, fontWeight: 900, color: INK, margin: 0 }}>Push-taro 初詣</p>
        </div>
        <h1 style={{ fontSize: 20, fontWeight: 800, marginTop: 24 }}>{uiText(locale, 'notFoundTitle')}</h1>
        <p style={{ fontSize: 14 }}>{uiText(locale, 'notFoundBody')}</p>
      </main>
    );
  }
  if (!event) return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;

  const searching = couponQuery.trim().length > 0;
  const couponGroups = buildCouponGroups(coupons, couponQuery);
  // 上部タイル列に出すタイルの有無。チャットに、登録完了後は
  // 4セクション（取得済みクーポン／クーポンカタログ／お知らせ／
  // 行事予定）とおみくじのタイルが加わり、言語タイルは常時出す。
  // 条件で出るもの（案内PDF・主催者リンク・広告・ガチャ・入場用QR）も
  // 同じタイル列に入れる（2026-12-09 タイル完成形）。特設サイトへの
  // 入口はタイルではなくイベント名タブのボタンに移した（同日追加E2E）。
  const showChatTile = phase === 'done' && Boolean(event.siteChat?.visible);
  const showPdfTile = infoPdfs.length > 0;
  const showLinksTile = Boolean(event.links && event.links.length > 0);
  const showAdsTile = hasAds;
  const showMyCouponsTile = phase === 'done' && myClaims.length > 0;
  const showCatalogTile = phase === 'done' && coupons.length > 0;
  const showNoticesTile = phase === 'done' && notices.length > 0;
  const showScheduleTile = phase === 'done' && scheduleEntries.length > 0;
  const showOmikujiTile = phase === 'done' && event.omikujiEnabled !== false;
  const showGachaTile = phase === 'done' && Boolean(event.gachaEnabled);
  const showQrTile = Boolean(
    user && (phase === 'register' || phase === 'done') && event.admissionQrEnabled,
  );
  const topTileCount =
    (showChatTile ? 1 : 0) +
    (showPdfTile ? 1 : 0) +
    (showLinksTile ? 1 : 0) +
    (showAdsTile ? 1 : 0) +
    (showMyCouponsTile ? 1 : 0) +
    (showCatalogTile ? 1 : 0) +
    (showNoticesTile ? 1 : 0) +
    (showScheduleTile ? 1 : 0) +
    (showOmikujiTile ? 1 : 0) +
    (showGachaTile ? 1 : 0) +
    (showQrTile ? 1 : 0) +
    2; // 言語タイル＋引き継ぎ・連携タイル
  const firstUnusedClaim = myClaims.find((c) => c.status === 'claimed');
  const effectiveOpenClaimId =
    openClaimId === undefined ? (firstUnusedClaim?.claimId ?? null) : openClaimId;
  // 取得済みカードの対象文はカタログ側の説明文から引く（取得APIは説明を持たない）
  const couponById = new Map(coupons.map((c) => [c.id, c]));
  const totalCompanies = new Set(coupons.map((c) => c.exhibitorName)).size;
  const endDateLabel = event.endDate.replaceAll('-', '.');
  const daysLeft = Math.ceil(
    (new Date(`${event.endDate}T23:59:59`).getTime() - Date.now()) / 86_400_000,
  );

  // 元日の羊の挨拶: 1月1日当日の初回起動時のみ、イベント名タブと
  // タイル列の間に差し込んで出す（表示判定は showNewYearGreeting、
  // 表示済みフラグは端末側に保持する）。

  // 帯の中身。主行は参拝者トップの表示名（主催者設定。未設定なら
  // イベント名）、副行は開催期間。帯が特設サイトへのボタンのときは
  // 「特設サイトを見る ›」のヒント行を足す
  // （2026-12-09 追加E2E／同日仕様変更: 帯の主行はイベント名から
  // 主催者が設定できる表示名に変わった）。
  const bandDisplayName =
    (typeof event.bandDisplayName === 'string'
      ? event.bandDisplayName.trim()
      : '') || event.name;
  const eventBandInner = (
    <>
      <h1 style={{ fontSize: 23, fontWeight: 800, margin: 0, color: '#ffffff' }}>
        {bandDisplayName}
      </h1>
      <p
        style={{
          fontSize: 13,
          color: 'rgba(255, 255, 255, 0.88)',
          margin: '6px 0 0',
        }}
      >
        {uiText(locale, 'period', { start: event.startDate, end: event.endDate })}
      </p>
      {event.siteEnabled && (
        <p style={eventBandHintStyle}>{uiText(locale, 'siteViewButton')} ›</p>
      )}
    </>
  );
  return (
    <main
      style={{
        ...containerStyle,
        // 登録フェーズでは下部固定バナーに隠れないよう余白を確保する
        paddingBottom: phase === 'register' ? 148 : 32,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <EventHeaderIcon appIconUrl={event.appIconUrl} />
          <div>
            {/* 最上部には製品名ではなくイベント名を出す（2026-12-09 仕様変更）。
                下の帯には表示名（未設定ならイベント名）が出る。 */}
            <p
              style={{
                fontSize: 20,
                fontWeight: 900,
                color: INK,
                margin: 0,
                letterSpacing: -0.3,
                lineHeight: 1.15,
              }}
            >
              {event.name}
            </p>
            <p style={{ fontSize: 12.5, color: '#475569', margin: '2px 0 0' }}>
              {uiText(locale, 'visitorPageLabel')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            flexShrink: 0,
            marginTop: 4,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '6px 12px',
            fontSize: 13,
            fontWeight: 700,
            borderRadius: 999,
            border: '1px solid rgba(146, 42, 32, 0.28)',
            backgroundColor: '#ffffff',
            color: INK,
            cursor: 'pointer',
            boxShadow: '0 2px 6px rgba(23, 18, 43, 0.10)',
          }}
        >
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24">
            <path
              d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z"
              fill="currentColor"
            />
          </svg>
          {uiText(locale, 'refresh')}
        </button>
      </div>

      {/* 共通ポータルのタイルから開かれたときだけ戻り導線を出す */}
      {fromPortal && (
        <div style={{ marginTop: 10 }}>
          <a
            href={
              portalMemberId ? unifiedPortalSessionUrl(portalMemberId) : '#'
            }
            onClick={handlePortalReturnClick}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '7px 14px',
              fontSize: 13,
              fontWeight: 800,
              color: ACCENT,
              backgroundColor: '#ffffff',
              border: `1px solid ${ACCENT}`,
              borderRadius: 999,
              textDecoration: 'none',
              boxShadow: '0 2px 6px rgba(23, 18, 43, 0.08)',
            }}
          >
            ‹ {uiText(locale, 'portalReturn')}
          </a>
        </div>
      )}

      {/* 帯: 見た目は eventBandStyle（アイコンの色の地に
          白文字、浮いた立体感）。主行は表示名（未設定なら
          イベント名）、副行は開催期間。
          2026-12-09 追加E2E: 特設サイトが有効なイベントでは帯自体を
          特設サイトへのボタンにし、タイル列の特設サイトタイルは
          廃止した。iframe 内ではビューアを開かず通常遷移にする
          （タイル時代の作法をそのまま帯に移した）。見出し（h1）を
          内包するため、通常時は div の role="button" で実装する。
          無効なイベントでは今までどおりの帯（header）のまま。
          言語の切り替えは上部タイル列の「言語」タイルに移した
          （2026-12-08 E2E: 他のタイルと見た目・置き方をそろえる）。 */}
      {event.siteEnabled ? (
        embedded ? (
          <a
            href={withEmbedMarker(specialSiteUrl(eventId))}
            aria-label={uiText(locale, 'siteViewButton')}
            style={{
              ...eventBandStyle,
              display: 'block',
              textDecoration: 'none',
              cursor: 'pointer',
            }}
          >
            {eventBandInner}
          </a>
        ) : (
          <div
            role="button"
            tabIndex={0}
            aria-label={uiText(locale, 'siteViewButton')}
            onClick={() => setSiteOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSiteOpen(true);
              }
            }}
            style={{ ...eventBandStyle, cursor: 'pointer' }}
          >
            {eventBandInner}
          </div>
        )
      ) : (
        <header style={eventBandStyle}>{eventBandInner}</header>
      )}

      {/* 元日の羊の挨拶は、イベント名タブとタイル列の間に差し込む
          （2026-12-09: 全画面オーバーレイをやめ、流れの中のカード形に
          した。表示はその年初回のみで、タップで消える）。 */}
      {showNewYearGreeting && (
        <NewYearSheepGreeting
          inline
          locale={locale}
          onClose={() => setShowNewYearGreeting(false)}
        />
      )}

      {/* 案内PDF・主催者リンク・広告はタイル列の中に出す
          （2026-12-09 タイル完成形。旧・見出し付きセクションは廃止）。 */}

      {/* 上部の入口・セクションはすべて2列タイルで並べる（2026-12-07 の
          E2E 指摘: 縦積みの大きなボタンは古く見える。消込画面の入口
          タイルと同じ見た目に統一する）。2026-12-08 の E2E で、
          取得済みクーポン／クーポンカタログ／お知らせ／行事予定の
          4セクション・おみくじ・言語切り替えも同じタイルに統一
          した。セクションタイルを押すと中身がタイル列の下に
          展開する（既定は閉じた状態）。タイルが1つだけのときは
          1列にしてタイルが幅いっぱいになるようにする。
          同日の追加E2E: タイル列全体に立体感（topTileStyle）を付け、
          セクションタイルはアコーディオン式（同時に開けるのは1つ）に
          した。開いたタイルは濃く＋押し込まれた見た目（topTileOpenStyle）
          になる。入口タイル（チャット・広告）は遷移用なので
          開閉の対象外だが、立体感は同じものを適用する。
          2026-12-09 タイル完成形: 案内PDF・主催者リンク・広告・
          ガチャ・入場用QRも条件つきでタイル列に入れ（最大13タイル）、
          全タイルの高さを 112px に固定して大きさをそろえた。
          同日の追加E2Eで特設サイトタイルは廃止し（入口はイベント名
          タブのボタンへ移行）、最大12タイルになった。
          2026-12-21 E2Eで引き継ぎ・連携を言語タイルから分けて
          独立タイルにし、最大13タイルになった。 */}
      {topTileCount > 0 && (
        <section
          style={{
            ...redeemEntryGridStyle,
            marginTop: 20,
            ...(topTileCount === 1 ? { gridTemplateColumns: '1fr' } : {}),
          }}
        >
          {showChatTile && (
            <a
              href={`/e/${eventId}/chat`}
              style={{ ...topTileStyle, color: '#0f766e' }}
            >
              <span style={redeemEntryTileIconStyle}>💬</span>
              <span>{uiText(locale, 'chatButtonLabel')}</span>
              {(chatSnsEnabled || event.siteTheme?.enabled) && (
                <span
                  style={{
                    display: 'flex',
                    gap: 6,
                    // チップは必ず横一列に並べる（2026-12-09 追加E2E:
                    // 折り返すと2段目がタイルの下端からはみ出す）。
                    // SNSチップは短い専用表記（chatTileSnsChip）にして
                    // 2つ並んでもタイル幅に収まるようにする。
                    flexWrap: 'nowrap',
                    justifyContent: 'center',
                    maxWidth: '100%',
                  }}
                >
                  {chatSnsEnabled && (
                    <span style={topTileChipStyle}>
                      📣 {uiText(locale, 'chatTileSnsChip')}
                    </span>
                  )}
                  {event.siteTheme?.enabled && (
                    <span style={topTileChipStyle}>
                      📝 {uiText(locale, 'themeSectionTitle')}
                    </span>
                  )}
                </span>
              )}
              {chatUnread > 0 && (
                <span style={redeemEntryTileBadgeStyle}>{chatUnread}</span>
              )}
            </a>
          )}

          {showPdfTile && (
            <button
              type="button"
              onClick={() => toggleSection('pdf')}
              aria-expanded={openSection === 'pdf'}
              style={openSection === 'pdf' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>📄</span>
              <span>{uiText(locale, 'infoTitle')}</span>
              <span
                style={
                  openSection === 'pdf'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {uiText(locale, 'itemsCount', { count: String(infoPdfs.length) })}{' '}
                {openSection === 'pdf' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showLinksTile && (
            <button
              type="button"
              onClick={() => toggleSection('links')}
              aria-expanded={openSection === 'links'}
              style={openSection === 'links' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>🔗</span>
              <span>{uiText(locale, 'linksTitle')}</span>
              <span
                style={
                  openSection === 'links'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {uiText(locale, 'itemsCount', {
                  count: String(event.links?.length ?? 0),
                })}{' '}
                {openSection === 'links' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showAdsTile && (
            <a href={`/e/${eventId}/ads`} style={topTileStyle}>
              <span style={redeemEntryTileIconStyle}>📣</span>
              <span>{uiText(locale, 'adsTitle')}</span>
            </a>
          )}

          {showMyCouponsTile && (
            <button
              type="button"
              onClick={() => toggleSection('my-coupons')}
              aria-expanded={openSection === 'my-coupons'}
              style={openSection === 'my-coupons' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>🎫</span>
              <span>{uiText(locale, 'myCouponsTitle')}</span>
              <span
                style={
                  openSection === 'my-coupons'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {uiText(locale, 'itemsCount', { count: String(myClaims.length) })}{' '}
                {openSection === 'my-coupons' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showCatalogTile && (
            <button
              type="button"
              onClick={() => toggleSection('catalog')}
              aria-expanded={openSection === 'catalog'}
              style={openSection === 'catalog' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>🏷️</span>
              <span>{uiText(locale, 'catalogTitle')}</span>
              <span
                style={
                  openSection === 'catalog'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {uiText(locale, 'itemsCount', { count: String(coupons.length) })}{' '}
                {openSection === 'catalog' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showNoticesTile && (
            <button
              type="button"
              onClick={() => toggleSection('notices')}
              aria-expanded={openSection === 'notices'}
              style={openSection === 'notices' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>🔔</span>
              <span>{uiText(locale, 'noticesTitle')}</span>
              <span
                style={
                  openSection === 'notices'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {uiText(locale, 'itemsCount', { count: String(notices.length) })}{' '}
                {openSection === 'notices' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showScheduleTile && (
            <button
              type="button"
              onClick={() => toggleSection('schedule')}
              aria-expanded={openSection === 'schedule'}
              style={openSection === 'schedule' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>🗓️</span>
              <span>{uiText(locale, 'scheduleTitle')}</span>
              <span
                style={
                  openSection === 'schedule'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {uiText(locale, 'itemsCount', { count: String(scheduleEntries.length) })}{' '}
                {openSection === 'schedule' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showOmikujiTile && (
            <button
              type="button"
              onClick={() => toggleSection('omikuji')}
              aria-expanded={openSection === 'omikuji'}
              style={openSection === 'omikuji' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>📜</span>
              <span>{uiText(locale, 'omikujiTitle')}</span>
              <span
                style={
                  openSection === 'omikuji'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {openSection === 'omikuji' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showGachaTile && (
            <button
              type="button"
              onClick={() => toggleSection('gacha')}
              aria-expanded={openSection === 'gacha'}
              style={openSection === 'gacha' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>🎁</span>
              <span>{uiText(locale, 'gachaTitle')}</span>
              <span
                style={
                  openSection === 'gacha'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {openSection === 'gacha' ? '▾' : '▸'}
              </span>
            </button>
          )}

          {showQrTile && (
            <button
              type="button"
              onClick={() => toggleSection('qr')}
              aria-expanded={openSection === 'qr'}
              style={openSection === 'qr' ? topTileOpenStyle : topTileStyle}
            >
              <span style={redeemEntryTileIconStyle}>
                <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24">
                  <path
                    d="M4 4h5v5H4zM15 4h5v5h-5zM4 15h5v5H4zM15 15h2v2h-2zM20 15h-1v1h1zM18 18h2v2h-2zM15 18h1v2h-3v-2h2z"
                    fill="currentColor"
                  />
                  <path d="M6.5 6.5h1v1h-1zM17.5 6.5h1v1h-1zM6.5 17.5h1v1h-1z" fill="currentColor" />
                </svg>
              </span>
              <span>{uiText(locale, 'admissionQrTitle')}</span>
              <span
                style={
                  openSection === 'qr'
                    ? sectionTileOpenMetaStyle
                    : sectionTileMetaStyle
                }
              >
                {admissionQr?.stored
                  ? uiText(locale, 'admissionQrStored')
                  : uiText(locale, 'admissionQrNotStored')}{' '}
                {openSection === 'qr' ? '▾' : '▸'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => toggleSection('language')}
            aria-expanded={openSection === 'language'}
            style={openSection === 'language' ? topTileOpenStyle : topTileStyle}
          >
            <span style={redeemEntryTileIconStyle}>🗣️</span>
            <span>{uiText(locale, 'language')}</span>
            <span
              style={
                openSection === 'language'
                  ? sectionTileOpenMetaStyle
                  : sectionTileMetaStyle
              }
            >
              {PILL_LABELS[locale]} {openSection === 'language' ? '▾' : '▸'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => toggleSection('link')}
            aria-expanded={openSection === 'link'}
            style={openSection === 'link' ? topTileOpenStyle : topTileStyle}
          >
            <span style={redeemEntryTileIconStyle}>🔐</span>
            <span>{uiText(locale, 'linkTileTitle')}</span>
            <span
              style={
                openSection === 'link'
                  ? sectionTileOpenMetaStyle
                  : sectionTileMetaStyle
              }
            >
              {openSection === 'link' ? '▾' : '▸'}
            </span>
          </button>
        </section>
      )}

      {/* 言語タイルの展開先: 切り替えの仕組み（ピル選択＋
          handleLocaleChange）は今までどおり。頭に閉じるボタンを置き、
          開いたときはここがスクロール先になる。 */}
      {openSection === 'language' && (
        <div ref={openContentRef} style={{ scrollMarginTop: 12, marginTop: 12 }}>
          {sectionCloseRow}
        <div
          role="group"
          aria-label={uiText(locale, 'language')}
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            justifyContent: 'center',
            marginTop: 10,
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
                  padding: '7px 16px',
                  fontSize: 14,
                  borderRadius: 999,
                  border: selected ? 'none' : '1px solid rgba(146, 42, 32, 0.28)',
                  backgroundColor: selected ? ACCENT : '#ffffff',
                  color: selected ? '#ffffff' : '#2e2a3f',
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: selected
                    ? '0 4px 12px rgba(179, 53, 43, 0.35)'
                    : '0 2px 6px rgba(23, 18, 43, 0.10)',
                }}
              >
                {PILL_LABELS[l]}
              </button>
            );
          })}
        </div>
        </div>
      )}

      {/* 引き継ぎ・連携タイルの展開先: Authenticator 連携の入口と
          共通ポータルへの入口。タイルは登録前でも常時出るため、
          新しい端末（未登録）でも引き継ぎの入口に届く。連携は任意で、
          登録フローには干渉しない。 */}
      {openSection === 'link' && (
        <div ref={openContentRef} style={{ scrollMarginTop: 12, marginTop: 12 }}>
          {sectionCloseRow}
          <VisitorAuthenticatorLink
            locale={locale}
            mode={phase === 'done' ? 'registered' : 'unregistered'}
            eventId={eventId}
          />
          {/* 共通ポータルへの入口は VisitorAuthenticatorLink 側に一本化した
              （以前はここにも同じボタンがあり、入口が2つ並んでいた） */}
        </div>
      )}

      {/* 案内PDFタイルの展開先: 旧セクションのカード列をそのまま移した
          （見出しはタイル側のラベルに一本化）。 */}
      {openSection === 'pdf' && infoPdfs.length > 0 && (
        <div ref={openContentRef} style={{ scrollMarginTop: 12, marginTop: 12 }}>
          {sectionCloseRow}
          {infoPdfs.map((pdf) => (
            <a
              key={pdf.id}
              href={pdf.url}
              target="_blank"
              rel="noreferrer"
              style={{
                ...cardStyle,
                display: 'block',
                padding: 14,
                marginTop: 8,
                fontWeight: 700,
                fontSize: 15,
                color: ACCENT,
                textDecoration: 'none',
              }}
            >
              📄 {pdf.title}
            </a>
          ))}
        </div>
      )}

      {/* 主催者リンクタイルの展開先: 同じく旧セクションのカード列。 */}
      {openSection === 'links' && event.links && event.links.length > 0 && (
        <div ref={openContentRef} style={{ scrollMarginTop: 12, marginTop: 12 }}>
          {sectionCloseRow}
          {event.links.map((link, index) => (
            <a
              key={`${link.url}-${index}`}
              href={link.url}
              target="_blank"
              rel="noreferrer"
              style={{
                ...cardStyle,
                display: 'block',
                padding: 14,
                marginTop: 8,
                fontWeight: 700,
                fontSize: 15,
                color: ACCENT,
                textDecoration: 'none',
              }}
            >
              🔗 {link.title}
            </a>
          ))}
        </div>
      )}

      {phase === 'unavailable' && (
        <p style={{ fontSize: 15, marginTop: 24 }}>
          {event.status === 'ended'
            ? uiText(locale, 'endedMessage')
            : uiText(locale, 'notAccepting')}
        </p>
      )}



      {phase === 'register' && (
        <section style={{ ...cardStyle, marginTop: 20, padding: 16 }}>
          <p style={{ fontSize: 14, margin: 0 }}>{uiText(locale, 'registerIntro')}</p>
          {/* iPhone のブラウザタブでは通知を受け取れないため、登録ボタン
              を押す前にホーム画面のアイコンで有効化する案内を出す */}
          {iosContext.isIos && !iosContext.isStandalone && (
            <p
              style={{
                fontSize: 13,
                color: '#475569',
                margin: '10px 0 0',
                whiteSpace: 'pre-line',
              }}
            >
              {uiText(
                locale,
                fromPortal ? 'portalIosEnableGuide' : 'iosStandalone',
              )}
            </p>
          )}
          {/* アイコンを入れ直した端末は別の端末として始まるため、
              以前の登録の引き継ぎ先を案内する */}
          <p style={{ fontSize: 12.5, color: '#475569', margin: '10px 0 0' }}>
            {uiText(locale, 'reinstallNote')}
          </p>
        </section>
      )}

      {phase === 'done' && (
        <section style={{ ...cardStyle, marginTop: 20, padding: 16 }}>
          <p style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>{uiText(locale, 'doneTitle')}</p>
          {/* 通知の有効表示は本人の実際の購読で出す。ポータルから
              ブラウザで開かれた場合は、通知がホーム画面のアイコン側に
              届くことを伝える */}
          {pushEnabled &&
            (iosContext.isIos && !iosContext.isStandalone ? (
              <p style={{ fontSize: 13, color: '#475569', margin: '8px 0 0' }}>
                {uiText(locale, 'portalIosNote')}
              </p>
            ) : (
              <p style={{ fontSize: 13, color: '#475569', margin: '8px 0 0' }}>
                {uiText(locale, 'pushEnabledNote')}
              </p>
            ))}
          {/* 通知のオフ。オンにしたあと止める場所が無い、という指摘への
              対応。確認を挟んでから全トークンを解除する。 */}
          {pushEnabled && !pushOffConfirmOpen && (
            <button
              type="button"
              onClick={() => {
                setPushOffFailed(false);
                setPushOffConfirmOpen(true);
              }}
              style={{
                marginTop: 10,
                padding: '8px 14px',
                fontSize: 13,
                fontWeight: 700,
                color: '#475569',
                backgroundColor: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: 999,
                cursor: 'pointer',
              }}
            >
              {uiText(locale, 'pushOffButton')}
            </button>
          )}
          {pushEnabled && pushOffConfirmOpen && (
            <div style={{ marginTop: 10 }}>
              <p style={{ fontSize: 13, color: '#334155', lineHeight: 1.7, margin: 0 }}>
                {uiText(locale, 'pushOffConfirm')}
              </p>
              {pushOffFailed && (
                <p style={{ fontSize: 13, color: ACCENT, margin: '8px 0 0' }}>
                  {uiText(locale, 'pushOffFailed')}
                </p>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button
                  type="button"
                  onClick={() => void handlePushOff()}
                  disabled={pushOffBusy}
                  style={{
                    padding: '8px 16px',
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: '#ffffff',
                    backgroundColor: ACCENT,
                    border: 'none',
                    borderRadius: 999,
                    cursor: pushOffBusy ? 'default' : 'pointer',
                    opacity: pushOffBusy ? 0.6 : 1,
                  }}
                >
                  {uiText(locale, 'pushOffConfirmYes')}
                </button>
                <button
                  type="button"
                  onClick={() => setPushOffConfirmOpen(false)}
                  disabled={pushOffBusy}
                  style={{
                    padding: '8px 16px',
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: '#475569',
                    backgroundColor: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: 999,
                    cursor: pushOffBusy ? 'default' : 'pointer',
                  }}
                >
                  {uiText(locale, 'pushOffCancel')}
                </button>
              </div>
            </div>
          )}
          {/* リセット・消去の説明はここ1か所だけに統一する（設定連動の文言）。
              常時表示はせず、ボタンで開いたときだけ出す。 */}
          <button
            type="button"
            onClick={() => setDoneInfoOpen((open) => !open)}
            aria-expanded={doneInfoOpen}
            style={{
              marginTop: 12,
              padding: '8px 14px',
              fontSize: 13.5,
              fontWeight: 700,
              color: ACCENT,
              backgroundColor: '#ffffff',
              border: `1px solid ${ACCENT}`,
              borderRadius: 999,
              cursor: 'pointer',
            }}
          >
            {uiText(locale, 'doneInfoToggle')} {doneInfoOpen ? '▲' : '▼'}
          </button>
          {doneInfoOpen && (
            <p style={{ fontSize: 14, marginTop: 12 }}>
              {event.resetMode === 'keep-phones'
                ? uiText(locale, 'keepPhonesNote')
                : event.resetMode === 'none'
                  ? uiText(locale, 'noResetNote')
                  : uiText(locale, 'fullDailyNote')}
            </p>
          )}
        </section>
      )}

      {user && (phase === 'register' || phase === 'done') && (
        <section style={{ marginTop: 28 }}>
          {/* 入場用QRはタイルの展開先に出す（2026-12-09 タイル完成形）。
              カードの中身（保存状態・登録/表示/再スキャン/削除・カメラ
              UI）は従来どおり無変更で、包み方だけを変えた。 */}
          {openSection === 'qr' && event.admissionQrEnabled && (
            <div ref={openContentRef} style={{ scrollMarginTop: 12 }}>
              {sectionCloseRow}
              <div style={{ ...cardStyle, padding: 14, marginTop: 10, marginBottom: 22 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24">
                  <path
                    d="M4 4h5v5H4zM15 4h5v5h-5zM4 15h5v5H4zM15 15h2v2h-2zM20 15h-1v1h1zM18 18h2v2h-2zM15 18h1v2h-3v-2h2z"
                    fill={ACCENT}
                  />
                  <path d="M6.5 6.5h1v1h-1zM17.5 6.5h1v1h-1zM6.5 17.5h1v1h-1z" fill={ACCENT} />
                </svg>
                <span style={{ fontWeight: 800, fontSize: 15.5, flex: 1 }}>
                  {uiText(locale, 'admissionQrTitle')}
                </span>
                <span
                  style={{
                    backgroundColor: admissionQr?.stored ? ACCENT : '#e5e7eb',
                    color: admissionQr?.stored ? '#ffffff' : '#4b5563',
                    borderRadius: 999,
                    padding: '3px 11px',
                    fontSize: 12,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {admissionQr?.stored
                    ? uiText(locale, 'admissionQrStored')
                    : uiText(locale, 'admissionQrNotStored')}
                </span>
                {!admissionQr?.stored && !qrEditing && (
                  <button
                    onClick={() => {
                      setQrFeedback(null);
                      setQrEditing(true);
                    }}
                    style={{
                      padding: '8px 14px',
                      fontWeight: 700,
                      fontSize: 13.5,
                      backgroundColor: ACCENT,
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 12,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      boxShadow: '0 4px 12px rgba(179, 53, 43, 0.30)',
                    }}
                  >
                    {uiText(locale, 'admissionQrRegisterButton')}
                  </button>
                )}
                {admissionQr?.stored && !qrEditing && (
                  <button
                    onClick={() => setQrExpanded((v) => !v)}
                    aria-expanded={qrExpanded}
                    style={{
                      padding: '8px 14px',
                      fontWeight: 700,
                      fontSize: 13.5,
                      backgroundColor: ACCENT,
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 12,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      boxShadow: '0 4px 12px rgba(179, 53, 43, 0.30)',
                    }}
                  >
                    {qrExpanded
                      ? uiText(locale, 'admissionQrHideButton')
                      : uiText(locale, 'admissionQrShowButton')}
                  </button>
                )}
              </div>

              {admissionQr?.stored && qrExpanded && !qrEditing && (
                <>
                  <div
                    style={{
                      marginTop: 14,
                      backgroundColor: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderRadius: 14,
                      padding: 14,
                      display: 'flex',
                      justifyContent: 'center',
                    }}
                  >
                    <QRCodeSVG value={admissionQr.content ?? ''} size={208} />
                  </div>
                  <p
                    style={{
                      fontSize: 14.5,
                      fontWeight: 800,
                      color: ACCENT,
                      textAlign: 'center',
                      margin: '12px 0 0',
                    }}
                  >
                    {uiText(locale, 'admissionQrShowNote')}
                  </p>
                  <p
                    style={{
                      fontSize: 12,
                      color: '#64748b',
                      textAlign: 'center',
                      margin: '6px 0 0',
                      wordBreak: 'break-all',
                    }}
                  >
                    {admissionQr.content}
                  </p>
                  <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                    <button
                      onClick={() => {
                        setQrFeedback(null);
                        setQrEditing(true);
                      }}
                      disabled={qrBusy}
                      style={{
                        flex: 1,
                        padding: '10px 12px',
                        fontWeight: 700,
                        fontSize: 13.5,
                        backgroundColor: '#ffffff',
                        color: ACCENT,
                        border: `1px solid ${ACCENT}`,
                        borderRadius: 12,
                        cursor: 'pointer',
                        boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
                      }}
                    >
                      {uiText(locale, 'admissionQrRescanButton')}
                    </button>
                    <button
                      onClick={() => void handleDeleteAdmissionQr()}
                      disabled={qrBusy}
                      style={{
                        padding: '10px 16px',
                        fontWeight: 700,
                        fontSize: 13.5,
                        backgroundColor: '#ffffff',
                        color: '#b91c1c',
                        border: '1px solid #fecaca',
                        borderRadius: 12,
                        cursor: 'pointer',
                        boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
                      }}
                    >
                      {uiText(locale, 'admissionQrDeleteButton')}
                    </button>
                  </div>
                </>
              )}

              {qrEditing && (
                <>
                  <p style={{ fontSize: 13, color: '#475569', margin: '10px 0 0' }}>
                    {uiText(locale, 'admissionQrIntro')}
                  </p>
                  {!qrScanning && (
                    <div
                      aria-hidden="true"
                      style={{
                        position: 'relative',
                        marginTop: 12,
                        height: 180,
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
                      <div
                        style={{
                          width: 84,
                          height: 84,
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
                          fontSize: 12,
                          color: 'rgba(255, 255, 255, 0.8)',
                          textAlign: 'center',
                          margin: 0,
                          padding: '0 16px',
                        }}
                      >
                        {uiText(locale, 'admissionQrScanHint')}
                      </p>
                    </div>
                  )}
                  <div
                    id="admission-qr-reader"
                    style={{
                      width: '100%',
                      marginTop: qrScanning ? 12 : 0,
                      borderRadius: 12,
                      overflow: 'hidden',
                    }}
                  />
                  {!qrScanning ? (
                    <button
                      onClick={() => void startQrCamera()}
                      disabled={qrBusy}
                      style={{ ...buttonStyle, marginTop: 12, opacity: qrBusy ? 0.6 : 1 }}
                    >
                      {uiText(locale, 'admissionQrCameraStart')}
                    </button>
                  ) : (
                    <button
                      onClick={() => void stopQrCamera()}
                      style={{
                        ...buttonStyle,
                        marginTop: 12,
                        backgroundColor: '#ffffff',
                        color: ACCENT,
                        border: `1px solid ${ACCENT}`,
                        boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
                      }}
                    >
                      {uiText(locale, 'admissionQrCameraStop')}
                    </button>
                  )}
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 16 }}>
                    {uiText(locale, 'admissionQrManualLabel')}
                    <input
                      style={inputStyle}
                      type="text"
                      value={qrManual}
                      onChange={(e) => setQrManual(e.target.value)}
                      placeholder={uiText(locale, 'admissionQrManualPlaceholder')}
                    />
                  </label>
                  <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
                    <button
                      onClick={() => void saveAdmissionQrContent(qrManual)}
                      disabled={qrBusy || !qrManual.trim()}
                      style={{
                        flex: 1,
                        padding: '11px 12px',
                        fontWeight: 700,
                        fontSize: 14,
                        backgroundColor: ACCENT,
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: 12,
                        cursor: 'pointer',
                        opacity: qrBusy || !qrManual.trim() ? 0.6 : 1,
                        boxShadow: '0 4px 12px rgba(179, 53, 43, 0.30)',
                      }}
                    >
                      {uiText(locale, 'admissionQrSaveButton')}
                    </button>
                    <button
                      onClick={() => {
                        void stopQrCamera();
                        setQrEditing(false);
                        setQrManual('');
                        setQrFeedback(null);
                      }}
                      style={{
                        padding: '11px 14px',
                        fontWeight: 700,
                        fontSize: 14,
                        background: 'none',
                        color: '#475569',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {uiText(locale, 'admissionQrCancelButton')}
                    </button>
                  </div>
                </>
              )}

              {qrFeedback && (
                <p
                  role="status"
                  style={
                    qrFeedback.error
                      ? feedbackStyle
                      : {
                          marginTop: 12,
                          fontSize: 14,
                          backgroundColor: '#f5f3ff',
                          border: '1px solid #ddd6fe',
                          borderRadius: 10,
                          padding: '9px 12px',
                        }
                  }
                >
                  {qrFeedback.text}
                </p>
              )}
              </div>
            </div>
          )}

          {openSection === 'omikuji' && event.omikujiEnabled !== false && (
            <div
              ref={openContentRef}
              style={{ scrollMarginTop: 12, marginTop: 16 }}
            >
              {sectionCloseRow}
              <OmikujiSection eventId={eventId} locale={locale} user={user} />
            </div>
          )}

          {openSection === 'gacha' && event.gachaEnabled && (
            <div
              ref={openContentRef}
              style={{ scrollMarginTop: 12, marginTop: 16 }}
            >
              {sectionCloseRow}
              <GachaSection eventId={eventId} locale={locale} user={user} />
            </div>
          )}

          {openSection === 'my-coupons' && myClaims.length > 0 && (
            <div
              ref={openContentRef}
              style={{ scrollMarginTop: 12, marginTop: 12 }}
            >
              {sectionCloseRow}
              {myClaims.map((claim) => {
                const catalogCoupon = couponById.get(claim.couponId);
                const detailParts = [
                  catalogCoupon?.description,
                  uiText(locale, 'validUntil', { date: endDateLabel }),
                ].filter((part): part is string => Boolean(part));
                return claim.status === 'redeemed' ? (
                  <article
                    key={claim.claimId}
                    style={{
                      backgroundColor: '#e9edf2',
                      borderRadius: 16,
                      padding: 16,
                      marginTop: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          backgroundColor: '#6b7280',
                          color: '#ffffff',
                          borderRadius: 6,
                          padding: '3px 10px',
                          fontWeight: 700,
                          fontSize: 12,
                        }}
                      >
                        {uiText(locale, 'usedStamp')}
                      </span>
                      <span style={{ fontSize: 13, color: '#6b7280' }}>
                        🏢 {claim.exhibitorName}
                      </span>
                    </div>
                    <div style={{ fontWeight: 800, fontSize: 16, color: '#4b5563', marginTop: 8 }}>
                      {claim.title}
                    </div>
                    <p style={{ fontSize: 13, margin: '6px 0 0', color: '#6b7280' }}>
                      {uiText(locale, 'redeemedNote')}
                    </p>
                  </article>
                ) : (
                  <article
                    key={claim.claimId}
                    style={{
                      background: CARD_GRADIENT,
                      border: '1px solid #ddd6fe',
                      borderRadius: 16,
                      padding: 16,
                      marginTop: 12,
                      boxShadow: '0 2px 8px rgba(179, 53, 43, 0.12)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          backgroundColor: CLAIM_BLUE,
                          color: '#ffffff',
                          borderRadius: 6,
                          padding: '3px 10px',
                          fontWeight: 700,
                          fontSize: 12,
                        }}
                      >
                        {uiText(locale, 'claimedBadge')}
                      </span>
                      <span style={{ fontSize: 13, color: '#475569' }}>
                        🏢 {claim.exhibitorName}
                      </span>
                    </div>
                    <div style={{ fontWeight: 800, fontSize: 17, marginTop: 8 }}>{claim.title}</div>
                    {detailParts.length > 0 && (
                      <p style={{ fontSize: 12.5, color: '#475569', margin: '4px 0 0' }}>
                        {detailParts.join(' / ')}
                      </p>
                    )}
                    {effectiveOpenClaimId === claim.claimId ? (
                      <>
                        <div
                          style={{
                            marginTop: 14,
                            backgroundColor: '#ffffff',
                            borderRadius: 14,
                            padding: 14,
                            display: 'flex',
                            justifyContent: 'center',
                          }}
                        >
                          <QRCodeSVG value={claim.claimId} size={176} />
                        </div>
                        <p
                          style={{
                            fontSize: 14.5,
                            fontWeight: 800,
                            color: ACCENT,
                            textAlign: 'center',
                            margin: '12px 0 0',
                          }}
                        >
                          {uiText(locale, 'showQrNote')}
                        </p>
                        {daysLeft >= 0 && (
                          <p
                            style={{
                              fontSize: 12.5,
                              color: '#475569',
                              textAlign: 'center',
                              margin: '4px 0 0',
                            }}
                          >
                            {uiText(locale, 'daysLeft', { days: String(daysLeft) })}
                          </p>
                        )}
                        <div style={{ textAlign: 'center' }}>
                          <button
                            onClick={() => setOpenClaimId(null)}
                            aria-expanded={true}
                            style={{
                              marginTop: 10,
                              padding: '6px 14px',
                              fontWeight: 700,
                              fontSize: 13,
                              background: 'none',
                              color: ACCENT,
                              border: 'none',
                              cursor: 'pointer',
                              textDecoration: 'underline',
                            }}
                          >
                            {uiText(locale, 'hideQr')}
                          </button>
                        </div>
                      </>
                    ) : (
                      <button
                        onClick={() => setOpenClaimId(claim.claimId)}
                        aria-expanded={false}
                        style={{
                          marginTop: 12,
                          padding: '10px 18px',
                          fontWeight: 700,
                          fontSize: 14,
                          backgroundColor: ACCENT,
                          color: '#ffffff',
                          border: 'none',
                          borderRadius: 12,
                          cursor: 'pointer',
                          boxShadow: '0 4px 12px rgba(179, 53, 43, 0.30)',
                        }}
                      >
                        {uiText(locale, 'showQr')}
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {openSection === 'catalog' && (
            <div
              ref={openContentRef}
              style={{ scrollMarginTop: 12, marginTop: 16 }}
            >
              {sectionCloseRow}
            <div style={{ position: 'relative', marginTop: 10 }}>
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 14,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  fontSize: 15,
                  color: '#64748b',
                  pointerEvents: 'none',
                }}
              >
                🔍
              </span>
              <input
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '12px 14px 12px 40px',
                  border: 'none',
                  borderRadius: 999,
                  fontSize: 15,
                  backgroundColor: '#edf0f4',
                  boxSizing: 'border-box',
                  color: '#0f172a',
                }}
                type="search"
                value={couponQuery}
                onChange={(e) => setCouponQuery(e.target.value)}
                placeholder={uiText(locale, 'searchPlaceholder')}
                aria-label={uiText(locale, 'searchPlaceholder')}
              />
            </div>

            {coupons.length > 0 && (
              <p
                style={{
                  fontSize: 12,
                  color: '#64748b',
                  fontWeight: 600,
                  marginTop: 12,
                  textAlign: 'right',
                }}
              >
                {uiText(locale, 'catalogSummary', {
                  companies: String(totalCompanies),
                  count: String(coupons.length),
                })}
              </p>
            )}
            {couponMessage && (
              <p
                role="status"
                style={{
                  marginTop: 10,
                  fontSize: 14,
                  backgroundColor: '#f5f3ff',
                  border: '1px solid #ddd6fe',
                  borderRadius: 10,
                  padding: '9px 12px',
                }}
              >
                {couponMessage}
              </p>
            )}
            {couponGroups.length === 0 && (
              <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
                {uiText(locale, 'noCoupons')}
              </p>
            )}
            {couponGroups.map((group) => {
              const open = searching || openGroups.has(group.exhibitorName);
              return (
                <div key={group.exhibitorName} style={{ ...cardStyle, marginTop: 12, overflow: 'hidden' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '15px 14px',
                      boxSizing: 'border-box',
                    }}
                  >
                    {group.exhibitorId ? (
                      <a
                        href={`/e/${eventId}/exhibitors/${group.exhibitorId}`}
                        style={{
                          fontWeight: 800,
                          fontSize: 16,
                          flex: 1,
                          color: ACCENT,
                          textDecoration: 'none',
                        }}
                      >
                        {group.exhibitorName}
                      </a>
                    ) : (
                      <span style={{ fontWeight: 800, fontSize: 16, flex: 1 }}>
                        {group.exhibitorName}
                      </span>
                    )}
                    <button
                      onClick={() => toggleGroup(group.exhibitorName)}
                      aria-expanded={open}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    >
                      <span
                        style={{
                          backgroundColor: open ? ACCENT : '#e5e7eb',
                          color: open ? '#ffffff' : '#4b5563',
                          borderRadius: 999,
                          padding: '3px 11px',
                          fontSize: 12,
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {uiText(locale, 'couponCount', { count: String(group.coupons.length) })}
                      </span>
                      <span
                        aria-hidden="true"
                        style={{
                          color: open ? ACCENT : '#9ca3af',
                          fontWeight: 800,
                          fontSize: open ? 15 : 20,
                          lineHeight: 1,
                        }}
                      >
                        {open ? '▾' : '›'}
                      </span>
                    </button>
                  </div>
                  {open &&
                    group.coupons.map((coupon) => {
                      const claim = myClaims.find((c) => c.couponId === coupon.id);
                      return (
                        <div
                          key={coupon.id}
                          style={{ padding: '13px 14px 15px', borderTop: '1px solid #f1f5f9' }}
                        >
                          {coupon.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={coupon.imageUrl}
                              alt=""
                              style={{
                                width: '100%',
                                borderRadius: 10,
                                display: 'block',
                                marginBottom: 10,
                              }}
                            />
                          )}
                          {coupon.keywords[0] && (
                            <span
                              style={{
                                display: 'inline-block',
                                backgroundColor: ACCENT_BRIGHT,
                                color: '#ffffff',
                                borderRadius: 6,
                                padding: '3px 10px',
                                fontWeight: 700,
                                fontSize: 12,
                              }}
                            >
                              {coupon.keywords[0]}
                            </span>
                          )}
                          <div style={{ fontWeight: 800, fontSize: 16, marginTop: coupon.keywords[0] ? 7 : 0 }}>
                            {coupon.title}
                          </div>
                          {coupon.description && (
                            <p style={{ fontSize: 13, color: '#475569', marginTop: 4 }}>
                              {coupon.description}
                            </p>
                          )}
                          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                            <button
                              onClick={() => void handleClaim(coupon.id)}
                              disabled={busy || claim !== undefined}
                              style={{
                                padding: '10px 22px',
                                fontWeight: 700,
                                fontSize: 15,
                                borderRadius: 12,
                                border: 'none',
                                backgroundColor: claim ? '#e2e8f0' : CLAIM_BLUE,
                                color: claim ? '#64748b' : '#ffffff',
                                cursor: claim ? 'default' : 'pointer',
                                boxShadow: claim
                                  ? 'none'
                                  : '0 4px 12px rgba(37, 99, 235, 0.35)',
                              }}
                            >
                              {claim
                                ? claim.status === 'redeemed'
                                  ? uiText(locale, 'redeemedButton')
                                  : uiText(locale, 'claimedButton')
                                : uiText(locale, 'claimButton')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              );
            })}
            </div>
          )}

          {openSection === 'notices' && notices.length > 0 && (
            <div
              ref={openContentRef}
              style={{ scrollMarginTop: 12, marginTop: 16 }}
            >
              {sectionCloseRow}
            <section style={{ marginTop: 10 }}>
              {notices.map((notice) => {
                const sentDate = notice.sentAt ? new Date(notice.sentAt) : null;
                const sentLabel =
                  sentDate && !Number.isNaN(sentDate.getTime())
                    ? sentDate.toLocaleString(locale, {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '';
                return (
                  <article
                    key={notice.id}
                    style={{ ...cardStyle, padding: 14, marginTop: 10 }}
                  >
                    <div style={{ fontWeight: 800, fontSize: 15.5 }}>{notice.title}</div>
                    {sentLabel && (
                      <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                        {sentLabel}
                      </div>
                    )}
                    <p style={{ fontSize: 13.5, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                      {notice.body}
                    </p>
                    {notice.attachment?.type === 'image' && (
                      <a
                        href={notice.attachment.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ display: 'block', marginTop: 10 }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={notice.attachment.url}
                          alt={notice.title}
                          style={{
                            display: 'block',
                            width: '100%',
                            borderRadius: 12,
                            border: '1px solid #e2e8f0',
                          }}
                        />
                      </a>
                    )}
                    {notice.attachment?.type === 'pdf' && (
                      <a
                        href={notice.attachment.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          display: 'block',
                          marginTop: 10,
                          padding: '11px 12px',
                          borderRadius: 12,
                          border: '1px solid #ddd6fe',
                          backgroundColor: '#f5f3ff',
                          fontWeight: 700,
                          fontSize: 14,
                          color: ACCENT,
                          textDecoration: 'none',
                        }}
                      >
                        📄 {uiText(locale, 'noticePdfLabel')}
                      </a>
                    )}
                  </article>
                );
              })}
            </section>
            </div>
          )}

          {openSection === 'schedule' && (
            <div
              ref={openContentRef}
              style={{ scrollMarginTop: 12, marginTop: 16 }}
            >
              {sectionCloseRow}
              <VisitorSchedule entries={scheduleEntries} locale={locale} hideHeading />
            </div>
          )}
        </section>
      )}

      {phase === 'register' && (
        <div
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 20,
          }}
        >
          <div style={{ maxWidth: 480, margin: '0 auto', padding: '0 16px 14px' }}>
            {message && (
              <p
                style={{
                  ...feedbackStyle,
                  marginTop: 0,
                  marginBottom: 10,
                  backgroundColor: '#ffffff',
                  border: '1px solid #fecaca',
                  borderRadius: 10,
                  padding: '9px 12px',
                }}
              >
                {message}
              </p>
            )}
            <div
              style={{
                background: HERO_GRADIENT,
                borderRadius: 18,
                padding: '14px 16px',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                boxShadow: '0 8px 22px rgba(179, 53, 43, 0.28)',
              }}
            >
              <div
                aria-hidden="true"
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: '50%',
                  border: `2px solid ${ACCENT}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  backgroundColor: 'rgba(255, 255, 255, 0.55)',
                }}
              >
                <svg width="23" height="23" viewBox="0 0 24 24">
                  <path
                    d="M18 9.2a6 6 0 1 0-12 0c0 5.4-2.3 6.8-2.3 6.8h16.6S18 14.6 18 9.2Z"
                    fill={ACCENT}
                  />
                  <path d="M10.1 19.4a2 2 0 0 0 3.8 0" fill={ACCENT} />
                </svg>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: 15.5, fontWeight: 800, color: INK, margin: 0 }}>
                  {uiText(locale, 'pushBannerTitle')}
                </p>
                <p style={{ fontSize: 12, color: '#5c4a3a', margin: '3px 0 0' }}>
                  {uiText(locale, 'pushBannerBody')}
                </p>
              </div>
              <button
                onClick={handleRegister}
                disabled={busy}
                style={{
                  padding: '12px 16px',
                  fontWeight: 800,
                  fontSize: 15,
                  backgroundColor: ACCENT,
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: 14,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  opacity: busy ? 0.6 : 1,
                  boxShadow: '0 4px 14px rgba(179, 53, 43, 0.40)',
                }}
              >
                {uiText(locale, 'pushBannerButton')}
              </button>
            </div>
          </div>
        </div>
      )}

      {siteOpen && (
        <SiteViewer
          eventId={eventId}
          locale={locale}
          onClose={() => setSiteOpen(false)}
        />
      )}
    </main>
  );
}
