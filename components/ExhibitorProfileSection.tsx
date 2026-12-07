'use client';

// components/ExhibitorProfileSection.tsx
// 出店者画面（消込ページ）に出す「お店ページ」の編集セクション。
// 出店（kind 'shop'）の出店者だけが対象で、紹介文・写真・紹介
// セクション（画像＋文章、最大2段）を編集する。
// 写真はファイルのアップロード（uploadFile → exhibitors/photo API）と
// URL 貼り付けの両方に対応する（CouponImagePicker）。
// 保存先は出店者ドキュメントの description / imageUrl / introSections
// （PATCH /api/events/[eventId]/exhibitor-me）。
// 参拝者向けのお店ページ（/e/[eventId]/exhibitors/[exhibitorId]）に
// そのまま出る。広告主（kind 'advertiser'）には出さない。
// 消込ページ上部の「お店ページを編集」リンクのアンカー先になるよう、
// セクションには id="exhibitor-profile" を付けている。
// 固定文は lib/ui-text.ts の REDEEM_TEXT（出店者の言語で出す）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import type { ExhibitorIntroSection } from '@/lib/event-coupon';
import { redeemText } from '@/lib/ui-text';
import CouponImagePicker from '@/components/CouponImagePicker';
import ExhibitorIntroSectionsEditor from '@/components/ExhibitorIntroSectionsEditor';
import { SiteViewer } from '@/components/SiteViewer';
import { useEmbeddedView, withEmbedMarker } from '@/lib/site-viewer';
import {
  redeemEntryButtonStyle,
  redeemPrimaryButtonShadow,
} from '@/components/redeem-button-styles';

type CallApi = (path: string, init?: RequestInit) => Promise<unknown>;

const VIOLET = '#B3352B';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
  padding: '18px 20px',
  marginTop: 20,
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

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginTop: 14,
};

export default function ExhibitorProfileSection({
  eventId,
  locale,
  callApi,
  uploadFile,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
  /** 写真ファイルをアップロードして公開 URL を返す（認証は呼び出し側）。 */
  uploadFile: (file: File) => Promise<string>;
}) {
  const [isShop, setIsShop] = useState(false);
  const [exhibitorId, setExhibitorId] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [introSections, setIntroSections] = useState<ExhibitorIntroSection[]>(
    [],
  );
  const [chatComment, setChatComment] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // お店ページの重ね表示（消込画面の上に開き、閉じれば戻る）
  const [previewOpen, setPreviewOpen] = useState(false);
  // iframe 内に出ている場合は重ね表示にせず通常遷移にする（入れ子禁止）
  const embedded = useEmbeddedView();

  const load = useCallback(async () => {
    try {
      const data = (await callApi(`/api/events/${eventId}/exhibitor-me`)) as {
        exhibitor?: unknown;
      };
      const exhibitor = data.exhibitor as
        | {
            id?: string;
            kind?: string;
            description?: string;
            imageUrl?: string | null;
            introSections?: ExhibitorIntroSection[];
            chatComment?: string;
          }
        | undefined;
      if (exhibitor?.kind === 'shop') {
        setIsShop(true);
        setExhibitorId(exhibitor.id ?? '');
        setDescription(exhibitor.description ?? '');
        setImageUrl(exhibitor.imageUrl ?? '');
        setIntroSections(
          Array.isArray(exhibitor.introSections)
            ? exhibitor.introSections
            : [],
        );
        setChatComment(exhibitor.chatComment ?? '');
      } else {
        setIsShop(false);
      }
    } catch {
      setIsShop(false);
    }
  }, [callApi, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isShop) return null;

  const handleSave = async () => {
    setBusy(true);
    setMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitor-me`, {
        method: 'PATCH',
        body: JSON.stringify({
          description,
          imageUrl: imageUrl.trim() ? imageUrl.trim() : null,
          introSections,
          chatComment,
        }),
      });
      setMessage(redeemText(locale, 'profileSaved'));
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'profileSaveFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="exhibitor-profile" style={{ ...cardStyle, scrollMarginTop: 16 }}>
      <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
        {redeemText(locale, 'profileSectionTitle')}
      </h2>
      <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.7, marginTop: 8 }}>
        {redeemText(locale, 'profileSectionNote')}
      </p>

      <label style={{ ...labelStyle, marginTop: 6 }}>
        {redeemText(locale, 'profileDescriptionLabel')}
        <textarea
          style={{ ...inputStyle, minHeight: 90 }}
          value={description}
          maxLength={300}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label style={labelStyle}>
        {redeemText(locale, 'profileChatCommentLabel')}
        <input
          style={inputStyle}
          value={chatComment}
          maxLength={60}
          onChange={(e) => setChatComment(e.target.value)}
        />
      </label>
      <p style={{ fontSize: 12.5, color: '#64748b', margin: '6px 0 0' }}>
        {redeemText(locale, 'profileChatCommentNote')}
      </p>
      <div style={{ marginTop: 14 }}>
        <CouponImagePicker
          imageUrl={imageUrl.trim() ? imageUrl.trim() : null}
          onChange={(url) => setImageUrl(url ?? '')}
          uploadFile={uploadFile}
          showUrlInput
          labels={{
            label: redeemText(locale, 'profileImageLabel'),
            select: redeemText(locale, 'couponImageSelectButton'),
            remove: redeemText(locale, 'couponImageRemoveButton'),
            uploading: redeemText(locale, 'couponImageUploading'),
            uploadFailed: redeemText(locale, 'couponImageUploadFailed'),
            urlLabel: redeemText(locale, 'profileImageUrlLabel'),
            urlPlaceholder: 'https://…',
          }}
        />
      </div>

      <p style={{ fontSize: 12.5, color: '#64748b', margin: '14px 0 0' }}>
        {redeemText(locale, 'profileIntroNote')}
      </p>
      <ExhibitorIntroSectionsEditor
        sections={introSections}
        onChange={setIntroSections}
        uploadFile={uploadFile}
        pickerLabels={{
          select: redeemText(locale, 'couponImageSelectButton'),
          remove: redeemText(locale, 'couponImageRemoveButton'),
          uploading: redeemText(locale, 'couponImageUploading'),
          uploadFailed: redeemText(locale, 'couponImageUploadFailed'),
        }}
        labels={{
          sectionTitle: (index) =>
            redeemText(locale, 'profileIntroSectionTitle', {
              n: String(index + 1),
            }),
          imageUrlLabel: redeemText(locale, 'profileImageUrlLabel'),
          textLabel: redeemText(locale, 'profileIntroTextLabel'),
          addButton: redeemText(locale, 'profileIntroAddButton'),
          removeButton: redeemText(locale, 'profileIntroRemoveButton'),
        }}
        inputStyle={inputStyle}
        labelStyle={labelStyle}
        disabled={busy}
      />

      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={busy}
        style={{
          display: 'block',
          width: '100%',
          marginTop: 16,
          padding: '13px',
          border: 'none',
          borderRadius: 12,
          backgroundColor: VIOLET,
          color: '#ffffff',
          fontWeight: 700,
          fontSize: 15,
          cursor: 'pointer',
          boxShadow: redeemPrimaryButtonShadow,
          opacity: busy ? 0.6 : 1,
        }}
      >
        {redeemText(locale, 'profileSaveButton')}
      </button>
      {message && (
        <p style={{ fontSize: 13, color: '#475569', marginTop: 10 }}>{message}</p>
      )}
      {exhibitorId && (
        <p style={{ marginTop: 12 }}>
          {embedded ? (
            <a
              href={withEmbedMarker(
                `/e/${eventId}/exhibitors/${exhibitorId}`,
              )}
              style={redeemEntryButtonStyle}
            >
              {redeemText(locale, 'profileViewPage')} →
            </a>
          ) : (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              style={redeemEntryButtonStyle}
            >
              {redeemText(locale, 'profileViewPage')} →
            </button>
          )}
        </p>
      )}
      {previewOpen && exhibitorId && (
        <SiteViewer
          eventId={eventId}
          locale={locale}
          url={`/e/${eventId}/exhibitors/${exhibitorId}`}
          title={redeemText(locale, 'profileViewPage')}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </section>
  );
}
