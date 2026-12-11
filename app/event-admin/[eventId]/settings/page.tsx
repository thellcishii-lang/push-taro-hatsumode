'use client';

// app/event-admin/[eventId]/settings/page.tsx
// Push-taro 初詣 主催者向けの設定画面。
// 参拝者登録用QRコードの表示・ダウンロード、ホーム画面アイコンの
// 設定、案内PDFの管理（アップロード／一覧／削除、最大5件）と、
// 主催者リンクの管理（タイトル＋URL、最大3件）を行う。
// 以前はクーポン管理画面の中にあったが、設定系の項目の受け皿として
// 独立した画面に移した（2026-11-11）。今後設定項目が増えたらここに置く。
// 画面の固定文は4言語辞書（lib/ui-text.ts の ADMIN_TEXT）。
// 見た目は承認済みモック準拠。ログイン後は共通シェル（components/AdminShell）
// を使い、PC は左サイドバー固定の2カラム、スマホはアコーディオンになる。
// フィードバック文はフォームの直下に出す。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { auth, storage } from '@/lib/firebase-client';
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
import { MAX_GACHA_RANK, type GachaPrize } from '@/lib/event';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { useDropzone } from 'react-dropzone';
import { VisitorQr } from '@/components/VisitorQr';
import { optimizeAppIconImage } from '@/lib/image-optimize';

interface InfoPdf {
  id: string;
  title: string;
  url: string;
}

/** 契約オプションの状態（GET /api/events/{eventId} の options）。 */
interface OptionStatus {
  billingOptionEnabled: boolean;
  adsOptionEnabled: boolean;
  billingPaymentLink: string | null;
  adsPaymentLink: string | null;
}

/** ガチャ等位の編集行（入力欄は文字列で持つ。当選上限の空欄は無制限）。 */
interface GachaPrizeRow {
  name: string;
  probability: string;
  stock: string;
}

function emptyPrizeRows(): GachaPrizeRow[] {
  return Array.from({ length: MAX_GACHA_RANK }, () => ({
    name: '',
    probability: '',
    stock: '',
  }));
}

const VIOLET = '#B3352B';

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

const dangerButtonStyle: React.CSSProperties = {
  padding: '7px 16px',
  fontSize: 13,
  fontWeight: 600,
  borderRadius: 12,
  border: '1px solid #fca5a5',
  backgroundColor: '#ffffff',
  color: '#b91c1c',
  cursor: 'pointer',
};

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 800,
  margin: 0,
};

const optionBadgeStyle = (contracted: boolean): React.CSSProperties => ({
  fontSize: 11.5,
  fontWeight: 700,
  padding: '2px 10px',
  borderRadius: 999,
  color: contracted ? '#15803d' : '#b45309',
  backgroundColor: contracted ? '#dcfce7' : '#fef3c7',
});

/** 申込対象のオプション種別（サーバー側 lib/option-apply の OptionApplyKind と同じ値）。 */
type OptionApplyKind = 'billing' | 'ads';

/**
 * 広告のオン/オフ切り替え。小さいチェックボックスだけでは保存後に
 * オンだかオフだか分からないという指摘（2026-12-11）を受け、スイッチの
 * 形と「オン／オフ」の文字・色で現在の状態をそのまま読めるようにする。
 * オプション欄と広告設定欄の両方で同じ部品を使う（状態は1つ）。
 */
function AdsEnabledToggle({
  checked,
  onChange,
  label,
  onText,
  offText,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  onText: string;
  offText: string;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        style={{
          width: 56,
          height: 32,
          borderRadius: 999,
          border: 'none',
          backgroundColor: checked ? '#16a34a' : '#cbd5e1',
          position: 'relative',
          cursor: 'pointer',
          flexShrink: 0,
          padding: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 4,
            left: checked ? 28 : 4,
            width: 24,
            height: 24,
            borderRadius: '50%',
            backgroundColor: '#ffffff',
            transition: 'left 0.15s',
          }}
        />
      </button>
      <span
        style={{
          fontSize: 13,
          fontWeight: 800,
          padding: '3px 12px',
          borderRadius: 999,
          color: checked ? '#15803d' : '#64748b',
          backgroundColor: checked ? '#dcfce7' : '#e2e8f0',
        }}
      >
        {checked ? onText : offText}
      </span>
    </div>
  );
}

export default function EventSettingsAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [eventName, setEventName] = useState('');
  const [appIconUrl, setAppIconUrl] = useState<string | null>(null);
  const [appIconMessage, setAppIconMessage] = useState('');
  const [appIconBusy, setAppIconBusy] = useState(false);
  const appIconFileRef = useRef<HTMLInputElement>(null);
  const [bandDisplayName, setBandDisplayName] = useState('');
  const [bandDisplayNameFeedback, setBandDisplayNameFeedback] = useState('');
  const [bandDisplayNameBusy, setBandDisplayNameBusy] = useState(false);
  const [pdfs, setPdfs] = useState<InfoPdf[]>([]);
  const [linkSlots, setLinkSlots] = useState<Array<{ title: string; url: string }>>([
    { title: '', url: '' },
    { title: '', url: '' },
    { title: '', url: '' },
  ]);
  const [linksMessage, setLinksMessage] = useState('');
  const [linksSaving, setLinksSaving] = useState(false);
  const [omikujiEnabled, setOmikujiEnabled] = useState(true);
  const [newYearPushEnabled, setNewYearPushEnabled] = useState(true);
  const [gachaEnabled, setGachaEnabled] = useState(false);
  const [prizeRows, setPrizeRows] = useState<GachaPrizeRow[]>(emptyPrizeRows);
  const [funMessage, setFunMessage] = useState('');
  const [funSaving, setFunSaving] = useState(false);
  const [adsEnabled, setAdsEnabled] = useState(false);
  const [adsSlots, setAdsSlots] = useState('5');
  const [adsPrice, setAdsPrice] = useState('');
  const [adsMessage, setAdsMessage] = useState('');
  const [adsSaving, setAdsSaving] = useState(false);
  const [optionStatus, setOptionStatus] = useState<OptionStatus | null>(null);
  const [optionApplying, setOptionApplying] = useState<OptionApplyKind | null>(null);
  /** 申込確認画面で確認中のオプション。null なら確認画面は閉じている。 */
  const [optionConfirmKind, setOptionConfirmKind] =
    useState<OptionApplyKind | null>(null);
  const [optionMessages, setOptionMessages] = useState<Record<OptionApplyKind, string>>({
    billing: '',
    ads: '',
  });
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfUploading, setPdfUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [pdfMessage, setPdfMessage] = useState('');
  const [busy, setBusy] = useState(false);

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

  const loadPdfs = useCallback(async () => {
    if (!user) return;
    try {
      const pdfData = await callApi(`/api/events/${eventId}/info-pdfs`);
      setPdfs(pdfData.pdfs ?? []);
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(e instanceof Error ? e.message : adminText(locale, 'loadFailed'));
    }
  }, [user, eventId, callApi, locale]);

  useEffect(() => {
    if (user) void loadPdfs();
  }, [user, loadPdfs]);

  const loadLinks = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}`);
      if (typeof data.event?.name === 'string') setEventName(data.event.name);
      setAppIconUrl(
        typeof data.event?.appIconUrl === 'string' ? data.event.appIconUrl : null,
      );
      // 表示名の入力欄の初期値は、設定済みの表示名（未設定ならイベント名）
      setBandDisplayName(
        typeof data.event?.bandDisplayName === 'string'
          ? data.event.bandDisplayName
          : typeof data.event?.name === 'string'
            ? data.event.name
            : '',
      );
      const links: Array<{ title: string; url: string }> = data.event?.links ?? [];
      setLinkSlots(
        [0, 1, 2].map((i) => ({
          title: links[i]?.title ?? '',
          url: links[i]?.url ?? '',
        })),
      );
    } catch {
      // リンクが読み込めなくてもPDF管理は止めない
    }
  }, [user, eventId, callApi]);

  useEffect(() => {
    if (user) void loadLinks();
  }, [user, loadLinks]);

  const updateLinkSlot = (index: number, field: 'title' | 'url', value: string) => {
    setLinkSlots((slots) =>
      slots.map((slot, i) => (i === index ? { ...slot, [field]: value } : slot)),
    );
  };

  const handleSaveLinks = async () => {
    const normalized: Array<{ title: string; url: string }> = [];
    for (const slot of linkSlots) {
      const title = slot.title.trim();
      const url = slot.url.trim();
      if (!title && !url) continue;
      if (!title || !url) {
        setLinksMessage(adminText(locale, 'linkPairError'));
        return;
      }
      if (!url.startsWith('https://')) {
        setLinksMessage(adminText(locale, 'linkUrlError'));
        return;
      }
      normalized.push({ title, url });
    }
    setLinksSaving(true);
    setLinksMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ links: normalized }),
      });
      setLinksMessage(adminText(locale, 'linksSaved'));
      setLinkSlots(
        [0, 1, 2].map((i) => ({
          title: normalized[i]?.title ?? '',
          url: normalized[i]?.url ?? '',
        })),
      );
    } catch (e) {
      setLinksMessage(e instanceof Error ? e.message : adminText(locale, 'linksSaveFailed'));
    } finally {
      setLinksSaving(false);
    }
  };

  // ホーム画面アイコン画像のアップロード（主催者向け API）。FormData で
  // 送るため callApi（JSON 固定）ではなく、クーポン画像と同じ生 fetch。
  const uploadAppIconPhoto = useCallback(
    async (file: File): Promise<string> => {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/events/${eventId}/app-icon`, {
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

  const saveAppIconUrl = useCallback(
    async (next: string | null) => {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ appIconUrl: next }),
      });
      setAppIconUrl(next);
    },
    [callApi, eventId],
  );

  // 参拝者トップの表示名の保存。空欄は未設定（イベント名表示）に戻す。
  const handleSaveBandDisplayName = async () => {
    if (bandDisplayNameBusy) return;
    setBandDisplayNameBusy(true);
    setBandDisplayNameFeedback('');
    try {
      const trimmed = bandDisplayName.trim();
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          bandDisplayName: trimmed === '' ? null : trimmed,
        }),
      });
      setBandDisplayNameFeedback(adminText(locale, 'bandDisplayNameSaved'));
    } catch (e) {
      setBandDisplayNameFeedback(
        e instanceof Error
          ? e.message
          : adminText(locale, 'bandDisplayNameSaveFailed'),
      );
    } finally {
      setBandDisplayNameBusy(false);
    }
  };

  const handleAppIconFile = async (file: File | null | undefined) => {
    if (!file || appIconBusy) return;
    setAppIconBusy(true);
    setAppIconMessage('');
    try {
      // 大きな画像は端末の中でアイコン用に小さくしてから送る
      const optimized = await optimizeAppIconImage(file);
      const url = await uploadAppIconPhoto(optimized);
      await saveAppIconUrl(url);
      setAppIconMessage(adminText(locale, 'appIconSaved'));
    } catch (e) {
      setAppIconMessage(
        e instanceof Error ? e.message : adminText(locale, 'appIconSaveFailed'),
      );
    } finally {
      setAppIconBusy(false);
    }
  };

  const handleAppIconRemove = async () => {
    if (appIconBusy) return;
    setAppIconBusy(true);
    setAppIconMessage('');
    try {
      await saveAppIconUrl(null);
      setAppIconMessage(adminText(locale, 'appIconSaved'));
    } catch (e) {
      setAppIconMessage(
        e instanceof Error ? e.message : adminText(locale, 'appIconSaveFailed'),
      );
    } finally {
      setAppIconBusy(false);
    }
  };

  const loadFunSettings = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}`);
      setOmikujiEnabled(data.event?.omikujiEnabled !== false);
      setNewYearPushEnabled(data.event?.newYearPushEnabled !== false);
      setGachaEnabled(data.event?.gachaEnabled === true);
      const prizes: GachaPrize[] = Array.isArray(data.event?.gachaPrizes)
        ? data.event.gachaPrizes
        : [];
      const rows = emptyPrizeRows();
      for (const prize of prizes) {
        if (prize.rank >= 1 && prize.rank <= MAX_GACHA_RANK) {
          rows[prize.rank - 1] = {
            name: prize.name ?? '',
            probability: String(prize.probability ?? ''),
            stock: prize.stock === null || prize.stock === undefined ? '' : String(prize.stock),
          };
        }
      }
      setPrizeRows(rows);
      setAdsEnabled(data.event?.adsEnabled === true);
      setAdsSlots(String(data.event?.adsSlots ?? 5));
      setAdsPrice(
        typeof data.event?.adsPrice === 'number' ? String(data.event.adsPrice) : '',
      );
      const opts = data.options;
      setOptionStatus(
        opts
          ? {
              billingOptionEnabled: opts.billingOptionEnabled === true,
              adsOptionEnabled: opts.adsOptionEnabled === true,
              billingPaymentLink:
                typeof opts.billingPaymentLink === 'string'
                  ? opts.billingPaymentLink
                  : null,
              adsPaymentLink:
                typeof opts.adsPaymentLink === 'string' ? opts.adsPaymentLink : null,
            }
          : null,
      );
    } catch {
      // おみくじ・ガチャ設定が読み込めなくても他の管理は止めない
    }
  }, [user, eventId, callApi]);

  useEffect(() => {
    if (user) void loadFunSettings();
  }, [user, loadFunSettings]);

  /**
   * 申込確認画面で「申し込む」を押したときだけ、実際の申込へ進む。
   * 確認画面を開いただけ・キャンセルした場合は申込APIを呼ばないので、
   * 申込インテントも受付メールも作られない。
   */
  const handleOptionApplyConfirm = () => {
    if (!optionConfirmKind || optionApplying !== null) return;
    const kind = optionConfirmKind;
    setOptionConfirmKind(null);
    // 空タブを開く処理がクリックと同期するよう、ここから直接呼ぶ
    void handleOptionApply(kind);
  };

  /**
   * オプション申込: サーバー側で申込インテントの作成と申込受付メールの
   * 送信を行い、返ってきた決済URLを開く。
   * モバイルブラウザのポップアップブロック対策として、非同期処理の前に
   * クリックと同期して空タブを開いておき、決済URLが返ってきたらその
   * タブを遷移させる（失敗したらタブを閉じてエラーを出す）。
   */
  const handleOptionApply = async (kind: OptionApplyKind) => {
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    setOptionApplying(kind);
    setOptionMessages((messages) => ({ ...messages, [kind]: '' }));
    try {
      const data = await callApi(`/api/events/${eventId}/options/apply`, {
        method: 'POST',
        body: JSON.stringify({ kind }),
      });
      const paymentUrl = typeof data.paymentUrl === 'string' ? data.paymentUrl : '';
      if (!paymentUrl) throw new Error(adminText(locale, 'optionApplyFailed'));
      if (win) {
        win.location.href = paymentUrl;
      } else {
        // 空タブが開けなかった（ブロックされた）場合は自タブで開く
        window.location.href = paymentUrl;
      }
    } catch (e) {
      if (win) win.close();
      setOptionMessages((messages) => ({
        ...messages,
        [kind]: e instanceof Error ? e.message : adminText(locale, 'optionApplyFailed'),
      }));
    } finally {
      setOptionApplying(null);
    }
  };

  const updatePrizeRow = (index: number, field: keyof GachaPrizeRow, value: string) => {
    setPrizeRows((rows) =>
      rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  };

  const probabilityTotal = prizeRows.reduce((sum, row) => {
    const value = Number(row.probability.trim());
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);

  const handleSaveFunSettings = async () => {
    const prizes: GachaPrize[] = [];
    for (let i = 0; i < prizeRows.length; i++) {
      const row = prizeRows[i];
      const name = row.name.trim();
      const probabilityText = row.probability.trim();
      const stockText = row.stock.trim();
      if (!name && !probabilityText && !stockText) continue;
      if (
        (probabilityText !== '' && !/^\d+$/.test(probabilityText)) ||
        (stockText !== '' && !/^\d+$/.test(stockText))
      ) {
        setFunMessage(adminText(locale, 'gachaNumberError'));
        return;
      }
      const probability = probabilityText === '' ? 0 : Number(probabilityText);
      if (probability > 100) {
        setFunMessage(adminText(locale, 'gachaNumberError'));
        return;
      }
      if (probability > 0 && !name) {
        setFunMessage(adminText(locale, 'gachaPrizeNameRequired', { n: String(i + 1) }));
        return;
      }
      prizes.push({
        rank: i + 1,
        name,
        probability,
        stock: stockText === '' ? null : Number(stockText),
      });
    }
    if (probabilityTotal > 100) {
      setFunMessage(adminText(locale, 'gachaProbabilityOver'));
      return;
    }
    setFunSaving(true);
    setFunMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ omikujiEnabled, newYearPushEnabled, gachaEnabled, gachaPrizes: prizes }),
      });
      setFunMessage(adminText(locale, 'funSettingsSaved'));
    } catch (e) {
      setFunMessage(e instanceof Error ? e.message : adminText(locale, 'funSettingsSaveFailed'));
    } finally {
      setFunSaving(false);
    }
  };

  const handleSaveAdsSettings = async () => {
    const slots = Number(adsSlots);
    const price = adsPrice.trim() === '' ? null : Number(adsPrice);
    setAdsSaving(true);
    setAdsMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ adsEnabled, adsSlots: slots, adsPrice: price }),
      });
      setAdsMessage(
        adminText(locale, adsEnabled ? 'adsSettingsSavedOn' : 'adsSettingsSavedOff'),
      );
    } catch (e) {
      setAdsMessage(
        e instanceof Error ? e.message : adminText(locale, 'funSettingsSaveFailed'),
      );
    } finally {
      setAdsSaving(false);
    }
  };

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

  const handlePdfDrop = useCallback(
    async (acceptedFiles: File[]) => {
      const file = acceptedFiles[0];
      if (!file || !user) return;
      setPdfUploading(true);
      setPdfMessage('');
      try {
        const storagePath = `organizers/${user.uid}/events/${eventId}/info-pdfs/${crypto.randomUUID()}.pdf`;
        const ref = storageRef(storage, storagePath);
        await uploadBytes(ref, file, { contentType: 'application/pdf' });
        const url = await getDownloadURL(ref);
        await callApi(`/api/events/${eventId}/info-pdfs`, {
          method: 'POST',
          body: JSON.stringify({
            title: pdfTitle.trim() || file.name.replace(/\.pdf$/i, ''),
            url,
            storagePath,
          }),
        });
        setPdfTitle('');
        setPdfMessage(adminText(locale, 'pdfAdded'));
        await loadPdfs();
      } catch (e) {
        setPdfMessage(e instanceof Error ? e.message : adminText(locale, 'pdfAddFailed'));
      } finally {
        setPdfUploading(false);
      }
    },
    [user, eventId, pdfTitle, callApi, loadPdfs, locale],
  );

  const pdfDropzone = useDropzone({
    onDrop: handlePdfDrop,
    accept: { 'application/pdf': ['.pdf'] },
    maxFiles: 1,
    disabled: pdfUploading || pdfs.length >= 5,
  });

  const handleDeletePdf = async (pdfId: string) => {
    if (!window.confirm(adminText(locale, 'confirmDeletePdf'))) return;
    setBusy(true);
    setPdfMessage('');
    try {
      await callApi(`/api/events/${eventId}/info-pdfs/${pdfId}`, { method: 'DELETE' });
      setPdfMessage(adminText(locale, 'pdfDeleted'));
      await loadPdfs();
    } catch (e) {
      setPdfMessage(e instanceof Error ? e.message : adminText(locale, 'pdfDeleteFailed'));
    } finally {
      setBusy(false);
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

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav eventId={eventId} eventName={eventName} current="⑤" locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'settingsPageTitle')}</h1>
      <CapWarningBanner locale={locale} />
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}

      <section style={{ marginTop: 22 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'bandDisplayNameTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'bandDisplayNameNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <input
            style={{ ...inputStyle, marginTop: 0 }}
            type="text"
            value={bandDisplayName}
            maxLength={60}
            onChange={(e) => setBandDisplayName(e.target.value)}
          />
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              onClick={() => void handleSaveBandDisplayName()}
              disabled={bandDisplayNameBusy}
              style={primaryButtonStyle}
            >
              <span style={adminButtonContentStyle}>
                {bandDisplayNameBusy && <ButtonSpinner />}
                {adminText(locale, 'bandDisplayNameChangeButton')}
              </span>
            </button>
          </div>
          {bandDisplayNameFeedback && (
            <p style={adminFeedbackStyle}>{bandDisplayNameFeedback}</p>
          )}
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'visitorQrTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'visitorQrNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <VisitorQr
            eventId={eventId}
            locale={locale}
            showUrl
            buttonStyle={primaryButtonStyle}
          />
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'appIconTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'appIconNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={appIconUrl ?? '/icon-512x512.png'}
              alt=""
              style={{
                width: 72,
                height: 72,
                borderRadius: 16,
                objectFit: 'cover',
                border: '1px solid #e2e8f0',
                backgroundColor: '#f8fafc',
              }}
            />
            <button
              type="button"
              onClick={() => appIconFileRef.current?.click()}
              disabled={appIconBusy}
              style={primaryButtonStyle}
            >
              <span style={adminButtonContentStyle}>
                {appIconBusy && <ButtonSpinner />}
                {adminText(locale, 'appIconSelectButton')}
              </span>
            </button>
            {appIconUrl && (
              <button
                type="button"
                onClick={() => void handleAppIconRemove()}
                disabled={appIconBusy}
                style={dangerButtonStyle}
              >
                {adminText(locale, 'appIconRemoveButton')}
              </button>
            )}
          </div>
          <input
            ref={appIconFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleAppIconFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {appIconMessage && <p style={adminFeedbackStyle}>{appIconMessage}</p>}
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'pdfsTitle', { count: String(pdfs.length) })}
        </h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'pdfsNote')}
        </p>
        {pdfs.map((pdf) => (
          <div
            key={pdf.id}
            style={{ ...cardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', marginTop: 12 }}
          >
            <a href={pdf.url} target="_blank" rel="noreferrer" style={{ fontSize: 14, fontWeight: 600, color: VIOLET }}>
              {pdf.title}
            </a>
            <button onClick={() => void handleDeletePdf(pdf.id)} disabled={busy} style={dangerButtonStyle}>
              {adminText(locale, 'deleteButton')}
            </button>
          </div>
        ))}
        {pdfMessage && <p style={adminFeedbackStyle}>{pdfMessage}</p>}
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <label style={{ ...labelStyle, marginBottom: 0 }}>
            {adminText(locale, 'pdfTitleLabel')}
            <input style={inputStyle} value={pdfTitle} onChange={(e) => setPdfTitle(e.target.value)} placeholder={adminText(locale, 'pdfTitlePlaceholder')} />
          </label>
          <div
            {...pdfDropzone.getRootProps()}
            style={{
              border: `2px dashed ${pdfDropzone.isDragActive ? '#B3352B' : '#c4b5fd'}`,
              backgroundColor: pdfDropzone.isDragActive ? '#f5f3ff' : '#ffffff',
              borderRadius: 16,
              padding: 24,
              marginTop: 12,
              textAlign: 'center',
              fontSize: 14,
              color: '#475569',
              cursor: pdfs.length >= 5 ? 'not-allowed' : 'pointer',
              opacity: pdfs.length >= 5 ? 0.5 : 1,
            }}
          >
            <input {...pdfDropzone.getInputProps()} />
            {pdfUploading
              ? adminText(locale, 'pdfUploading')
              : pdfs.length >= 5
                ? adminText(locale, 'pdfCapReached')
                : adminText(locale, 'pdfDropHint')}
          </div>
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'organizerLinksTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'organizerLinksNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          {linkSlots.map((slot, i) => (
            <div key={i} style={{ marginBottom: i < linkSlots.length - 1 ? 20 : 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>
                {adminText(locale, 'linkSlotLabel', { n: String(i + 1) })}
              </div>
              <label style={labelStyle}>
                {adminText(locale, 'linkTitleLabel')}
                <input
                  style={inputStyle}
                  value={slot.title}
                  onChange={(e) => updateLinkSlot(i, 'title', e.target.value)}
                />
              </label>
              <label style={{ ...labelStyle, marginBottom: 0 }}>
                {adminText(locale, 'linkUrlLabel')}
                <input
                  style={inputStyle}
                  value={slot.url}
                  onChange={(e) => updateLinkSlot(i, 'url', e.target.value)}
                  placeholder="https://"
                  inputMode="url"
                />
              </label>
            </div>
          ))}
          <button
            onClick={() => void handleSaveLinks()}
            disabled={linksSaving}
            style={{ ...primaryButtonStyle, marginTop: 20 }}
          >
            <span style={adminButtonContentStyle}>
              {linksSaving && <ButtonSpinner />}
              {adminText(locale, 'linksSaveButton')}
            </span>
          </button>
          {linksMessage && <p style={adminFeedbackStyle}>{linksMessage}</p>}
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'omikujiSettingsTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'omikujiSettingsNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={omikujiEnabled}
                onChange={(e) => setOmikujiEnabled(e.target.checked)}
              />{' '}
              {adminText(locale, 'omikujiEnabledLabel')}
            </label>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              {adminText(locale, 'omikujiEnabledNote')}
            </span>
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={newYearPushEnabled}
                onChange={(e) => setNewYearPushEnabled(e.target.checked)}
              />{' '}
              {adminText(locale, 'newYearPushEnabledLabel')}
            </label>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              {adminText(locale, 'newYearPushEnabledNote')}
            </span>
          </div>
          <button
            onClick={() => void handleSaveFunSettings()}
            disabled={funSaving}
            style={{ ...primaryButtonStyle, marginTop: 8 }}
          >
            <span style={adminButtonContentStyle}>
              {funSaving && <ButtonSpinner />}
              {adminText(locale, 'funSettingsSaveButton')}
            </span>
          </button>
          {funMessage && <p style={adminFeedbackStyle}>{funMessage}</p>}
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'gachaSettingsTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'gachaSettingsNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={gachaEnabled}
                onChange={(e) => setGachaEnabled(e.target.checked)}
              />{' '}
              {adminText(locale, 'gachaEnabledLabel')}
            </label>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              {adminText(locale, 'gachaEnabledNote')}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              fontSize: 12,
              fontWeight: 600,
              color: '#64748b',
              marginBottom: 4,
            }}
          >
            <span style={{ width: 40, flexShrink: 0 }} />
            <span style={{ flex: 1 }}>{adminText(locale, 'gachaPrizeNameLabel')}</span>
            <span style={{ width: 84, flexShrink: 0 }}>{adminText(locale, 'gachaProbabilityLabel')}</span>
            <span style={{ width: 104, flexShrink: 0 }}>{adminText(locale, 'gachaStockLabel')}</span>
          </div>
          {prizeRows.map((row, i) => (
            <div
              key={i}
              style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}
            >
              <span style={{ width: 40, flexShrink: 0, fontSize: 13, fontWeight: 700 }}>
                {adminText(locale, 'gachaRankLabel', { n: String(i + 1) })}
              </span>
              <input
                style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                value={row.name}
                onChange={(e) => updatePrizeRow(i, 'name', e.target.value)}
              />
              <input
                style={{ ...inputStyle, marginTop: 0, width: 84, flexShrink: 0 }}
                value={row.probability}
                onChange={(e) => updatePrizeRow(i, 'probability', e.target.value)}
                inputMode="numeric"
                placeholder="0"
              />
              <input
                style={{ ...inputStyle, marginTop: 0, width: 104, flexShrink: 0 }}
                value={row.stock}
                onChange={(e) => updatePrizeRow(i, 'stock', e.target.value)}
                inputMode="numeric"
                placeholder={adminText(locale, 'gachaStockPlaceholder')}
              />
            </div>
          ))}
          <p
            style={{
              fontSize: 13,
              marginTop: 14,
              color: probabilityTotal > 100 ? '#b91c1c' : '#334155',
              fontWeight: probabilityTotal > 100 ? 700 : 400,
            }}
          >
            {adminText(locale, 'gachaProbabilityTotal', { total: String(probabilityTotal) })}
            {probabilityTotal > 100 && `（${adminText(locale, 'gachaProbabilityOver')}）`}
          </p>
          <button
            onClick={() => void handleSaveFunSettings()}
            disabled={funSaving}
            style={{ ...primaryButtonStyle, marginTop: 8 }}
          >
            <span style={adminButtonContentStyle}>
              {funSaving && <ButtonSpinner />}
              {adminText(locale, 'funSettingsSaveButton')}
            </span>
          </button>
          {funMessage && <p style={adminFeedbackStyle}>{funMessage}</p>}
        </div>
      </section>

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'optionsSettingsTitle')}</h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'optionsSettingsNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15, fontWeight: 800 }}>
                {adminText(locale, 'optionBillingTitle')}
              </span>
              {optionStatus && (
                <span style={optionBadgeStyle(optionStatus.billingOptionEnabled)}>
                  {adminText(
                    locale,
                    optionStatus.billingOptionEnabled
                      ? 'optionContractedBadge'
                      : 'optionNotContractedBadge',
                  )}
                </span>
              )}
            </div>
            <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 6 }}>
              {adminText(locale, 'optionBillingPriceNote')}
            </p>
            {optionStatus && !optionStatus.billingOptionEnabled && (
              <div style={{ marginTop: 12 }}>
                {optionStatus.billingPaymentLink ? (
                  <button
                    onClick={() => setOptionConfirmKind('billing')}
                    disabled={optionApplying !== null}
                    style={primaryButtonStyle}
                  >
                    <span style={adminButtonContentStyle}>
                      {optionApplying === 'billing' && <ButtonSpinner />}
                      {adminText(locale, 'optionApplyButton')}
                    </span>
                  </button>
                ) : (
                  <button
                    disabled
                    style={{ ...primaryButtonStyle, opacity: 0.55, cursor: 'not-allowed' }}
                  >
                    {adminText(locale, 'optionNotAcceptingLabel')}
                  </button>
                )}
                {optionMessages.billing && (
                  <p style={adminErrorTextStyle}>{optionMessages.billing}</p>
                )}
              </div>
            )}
            {optionStatus?.billingOptionEnabled && (
              <p style={{ fontSize: 13.5, marginTop: 10 }}>
                {adminText(locale, 'optionBillingActiveNote')}{' '}
                <a
                  href={`/event-admin/${eventId}/billing`}
                  style={{ color: VIOLET, fontWeight: 600 }}
                >
                  {adminText(locale, 'optionBillingOpenPage')}
                </a>
              </p>
            )}
          </div>

          <div style={{ borderTop: '1px solid #e2e8f0', marginTop: 24, paddingTop: 24 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15, fontWeight: 800 }}>
                {adminText(locale, 'optionAdsTitle')}
              </span>
              {optionStatus && (
                <span style={optionBadgeStyle(optionStatus.adsOptionEnabled)}>
                  {adminText(
                    locale,
                    optionStatus.adsOptionEnabled
                      ? 'optionContractedBadge'
                      : 'optionNotContractedBadge',
                  )}
                </span>
              )}
            </div>
            <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 6 }}>
              {adminText(locale, 'optionAdsPriceNote')}
            </p>
            {optionStatus && !optionStatus.adsOptionEnabled && (
              <div style={{ marginTop: 12 }}>
                {optionStatus.adsPaymentLink ? (
                  <button
                    onClick={() => setOptionConfirmKind('ads')}
                    disabled={optionApplying !== null}
                    style={primaryButtonStyle}
                  >
                    <span style={adminButtonContentStyle}>
                      {optionApplying === 'ads' && <ButtonSpinner />}
                      {adminText(locale, 'optionApplyButton')}
                    </span>
                  </button>
                ) : (
                  <button
                    disabled
                    style={{ ...primaryButtonStyle, opacity: 0.55, cursor: 'not-allowed' }}
                  >
                    {adminText(locale, 'optionNotAcceptingLabel')}
                  </button>
                )}
                {optionMessages.ads && (
                  <p style={adminErrorTextStyle}>{optionMessages.ads}</p>
                )}
              </div>
            )}
            {optionStatus?.adsOptionEnabled && (
              <div style={{ marginTop: 12 }}>
                <AdsEnabledToggle
                  checked={adsEnabled}
                  onChange={setAdsEnabled}
                  label={adminText(locale, 'adsEnabledLabel')}
                  onText={adminText(locale, 'adsStatusOn')}
                  offText={adminText(locale, 'adsStatusOff')}
                />
                <button
                  onClick={() => void handleSaveAdsSettings()}
                  disabled={adsSaving}
                  style={{ ...primaryButtonStyle, marginTop: 12 }}
                >
                  <span style={adminButtonContentStyle}>
                    {adsSaving && <ButtonSpinner />}
                    {adminText(locale, 'optionAdsSaveButton')}
                  </span>
                </button>
                {adsMessage && <p style={adminFeedbackStyle}>{adsMessage}</p>}
              </div>
            )}
          </div>
        </div>
      </section>

      {optionConfirmKind && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={adminText(locale, 'optionApplyConfirmTitle')}
          onClick={() => setOptionConfirmKind(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            backgroundColor: 'rgba(15, 23, 42, 0.45)',
            boxSizing: 'border-box',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ ...cardStyle, width: '100%', maxWidth: 440, padding: 24 }}
          >
            <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
              {adminText(locale, 'optionApplyConfirmTitle')}
            </h2>
            <p style={{ fontSize: 15, fontWeight: 700, margin: '16px 0 0' }}>
              {adminText(
                locale,
                optionConfirmKind === 'billing'
                  ? 'optionBillingTitle'
                  : 'optionAdsTitle',
              )}
            </p>
            <p style={{ fontSize: 14, margin: '6px 0 0' }}>
              {adminText(locale, 'optionApplyConfirmPrice')}
            </p>
            <p style={{ fontSize: 14, margin: '6px 0 0' }}>
              {adminText(locale, 'optionApplyConfirmPeriod')}
            </p>
            {optionConfirmKind === 'ads' && (
              <p style={{ fontSize: 14, margin: '6px 0 0' }}>
                {adminText(locale, 'optionApplyConfirmAdsContinuation')}
              </p>
            )}
            <p style={{ fontSize: 14, margin: '6px 0 0' }}>
              {adminText(locale, 'optionApplyConfirmRefund')}
            </p>
            <p
              style={{
                fontSize: 13,
                color: '#64748b',
                lineHeight: 1.7,
                margin: '12px 0 0',
              }}
            >
              {adminText(locale, 'optionApplyConfirmNote')}
            </p>
            <p
              style={{
                fontSize: 13,
                color: '#64748b',
                lineHeight: 1.7,
                margin: '6px 0 0',
              }}
            >
              {adminText(locale, 'optionApplyConfirmAgreeNote')}
            </p>
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 20,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                autoFocus
                onClick={() => setOptionConfirmKind(null)}
                style={{
                  padding: '12px 22px',
                  fontWeight: 700,
                  fontSize: 15,
                  backgroundColor: '#ffffff',
                  color: '#334155',
                  border: '1px solid #cbd5e1',
                  borderRadius: 12,
                  cursor: 'pointer',
                }}
              >
                {adminText(locale, 'optionApplyConfirmCancel')}
              </button>
              <button
                type="button"
                onClick={handleOptionApplyConfirm}
                disabled={optionApplying !== null}
                style={primaryButtonStyle}
              >
                {adminText(locale, 'optionApplyButton')}
              </button>
            </div>
          </div>
        </div>
      )}

      <section style={{ marginTop: 32 }}>
        <h2 style={sectionTitleStyle}>{adminText(locale, 'adsSettingsTitle')}</h2>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          {optionStatus && !optionStatus.adsOptionEnabled && (
            <p style={{ fontSize: 13, color: '#b45309', margin: '0 0 16px', lineHeight: 1.7 }}>
              {adminText(locale, 'adsSettingsOptionOffNote')}
            </p>
          )}
          <div style={{ marginBottom: 16 }}>
            <AdsEnabledToggle
              checked={adsEnabled}
              onChange={setAdsEnabled}
              label={adminText(locale, 'adsEnabledLabel')}
              onText={adminText(locale, 'adsStatusOn')}
              offText={adminText(locale, 'adsStatusOff')}
            />
          </div>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 16 }}>
            {adminText(locale, 'adsSlotsLabel')}
            <input
              style={inputStyle}
              type="number"
              min={1}
              max={50}
              value={adsSlots}
              onChange={(e) => setAdsSlots(e.target.value)}
              inputMode="numeric"
            />
          </label>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
            {adminText(locale, 'adsPriceLabel')}
            <input
              style={inputStyle}
              type="number"
              min={0}
              value={adsPrice}
              onChange={(e) => setAdsPrice(e.target.value)}
              inputMode="numeric"
            />
          </label>
          <p style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>
            {adminText(locale, 'adsPriceNote')}
          </p>
          <button
            onClick={() => void handleSaveAdsSettings()}
            disabled={adsSaving}
            style={{ ...primaryButtonStyle, marginTop: 12 }}
          >
            <span style={adminButtonContentStyle}>
              {adsSaving && <ButtonSpinner />}
              {adminText(locale, 'funSettingsSaveButton')}
            </span>
          </button>
          {adsMessage && <p style={adminFeedbackStyle}>{adsMessage}</p>}
        </div>
      </section>
    </AdminShell>
  );
}
