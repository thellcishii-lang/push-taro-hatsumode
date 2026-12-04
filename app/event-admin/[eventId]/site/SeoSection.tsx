'use client';

// app/event-admin/[eventId]/site/SeoSection.tsx
// 特設サイト設定の「SEO設定」エリア。
// 検索結果に出るタイトル・ディスクリプション・キーワードは、サイトを
// 作った時点でイベントの情報から自動で入っている（未編集 = null で、
// 表示側が自動生成に倒す）。主催者は直したい項目だけ書き換えて保存
// でき、「自動に戻す」で自動生成に戻せる。保存は法務情報と同じく
// 項目単独の API（/api/events/[eventId]/site-seo）で、GET が自動生成の
// 既定値（defaults）も返すので、未編集の項目には自動の文面を
// そのまま表示する。AI編集（site-settings の seo 項目）でも変更できる。
import { useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import { adminErrorTextStyle, adminFeedbackStyle } from '@/components/AdminBrand';
import {
  siteCardStyle,
  siteInputStyle,
  siteLabelStyle,
  sitePrimaryButtonStyle,
} from './site-admin-common';
import {
  MAX_SEO_DESCRIPTION_LENGTH,
  MAX_SEO_KEYWORDS_LENGTH,
  MAX_SEO_TITLE_LENGTH,
  type SiteSeo,
} from '@/lib/event-site';

type CallApi = (
  path: string,
  init?: RequestInit,
) => Promise<Record<string, unknown>>;

type SeoDefaults = { title: string; description: string; keywords: string };

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 800,
  marginTop: 28,
  marginBottom: 4,
};

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const badgeStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: '#475569',
  border: '1px solid #cbd5e1',
  borderRadius: 999,
  padding: '2px 8px',
  whiteSpace: 'nowrap',
  marginLeft: 8,
};

const textareaStyle: React.CSSProperties = {
  ...siteInputStyle,
  minHeight: 84,
  lineHeight: 1.7,
  resize: 'vertical',
  fontFamily: 'inherit',
};

const countStyle: React.CSSProperties = {
  fontSize: 11.5,
  color: '#64748b',
  textAlign: 'right',
  marginTop: 4,
};

export function SeoSection({
  eventId,
  seo: initialSeo,
  locale,
  callApi,
  onSaved,
}: {
  eventId: string;
  seo: SiteSeo;
  locale: Locale;
  callApi: CallApi;
  onSaved: (seo: SiteSeo) => void;
}) {
  const [seo, setSeo] = useState<SiteSeo>(initialSeo);
  const [defaults, setDefaults] = useState<SeoDefaults | null>(null);
  const [titleDraft, setTitleDraft] = useState(initialSeo.title ?? '');
  const [descriptionDraft, setDescriptionDraft] = useState(
    initialSeo.description ?? '',
  );
  const [keywordsDraft, setKeywordsDraft] = useState(initialSeo.keywords ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // 開いた時点で最新の保存値と自動生成の既定値を取り直す。
  // 未編集の項目には、既定値の文面をそのまま下書きとして表示する。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await callApi(`/api/events/${eventId}/site-seo`);
        if (cancelled) return;
        const stored = data.seo as SiteSeo;
        const auto = data.defaults as SeoDefaults;
        setSeo(stored);
        setDefaults(auto);
        setTitleDraft(stored.title ?? auto.title);
        setDescriptionDraft(stored.description ?? auto.description);
        setKeywordsDraft(stored.keywords ?? auto.keywords);
      } catch {
        // 取得できないときは、ページ読み込み時点の値で表示する
      }
    })();
    return () => {
      cancelled = true;
    };
    // 初回だけ取得する（callApi は毎レンダーで変わりうるため依存に入れない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  const applySaved = (saved: SiteSeo, auto: SeoDefaults | null) => {
    setSeo(saved);
    onSaved(saved);
    if (auto) {
      setDefaults(auto);
      setTitleDraft(saved.title ?? auto.title);
      setDescriptionDraft(saved.description ?? auto.description);
      setKeywordsDraft(saved.keywords ?? auto.keywords);
    }
  };

  const saveSeo = async (next: SiteSeo, doneText: string) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const data = await callApi(`/api/events/${eventId}/site-seo`, {
        method: 'PUT',
        body: JSON.stringify({ seo: next }),
      });
      applySaved(data.seo as SiteSeo, (data.defaults as SeoDefaults) ?? defaults);
      setMessage(doneText);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : adminText(locale, 'siteSeoSaveFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSave = () => {
    // 未編集のまま自動の文面と一致する項目は null（自動のまま）で送る。
    // 書き換えた項目だけが文字列として保存され、空にした項目は
    // サーバー側で null（自動）に戻る。
    const pick = (
      stored: string | null,
      draft: string,
      auto: string | undefined,
    ): string | null => {
      if (stored === null && auto !== undefined && draft === auto) return null;
      return draft;
    };
    void saveSeo(
      {
        title: pick(seo.title, titleDraft, defaults?.title),
        description: pick(seo.description, descriptionDraft, defaults?.description),
        keywords: pick(seo.keywords, keywordsDraft, defaults?.keywords),
      },
      adminText(locale, 'siteSeoSaved'),
    );
  };

  const handleResetAuto = () => {
    void saveSeo(
      { title: null, description: null, keywords: null },
      adminText(locale, 'siteSeoResetDone'),
    );
  };

  const anyAuto = !seo.title || !seo.description || !seo.keywords;
  const allAuto = !seo.title && !seo.description && !seo.keywords;

  const fieldLabel = (label: string, isAuto: boolean) => (
    <>
      {label}
      {isAuto && (
        <span style={badgeStyle}>{adminText(locale, 'siteSeoAutoBadge')}</span>
      )}
    </>
  );

  return (
    <>
      <h2 style={sectionTitleStyle}>{adminText(locale, 'siteSeoTitle')}</h2>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
        {adminText(locale, 'siteSeoIntro')}
      </p>
      <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
        <label style={siteLabelStyle}>
          {fieldLabel(adminText(locale, 'siteSeoTitleLabel'), !seo.title)}
          <input
            style={siteInputStyle}
            value={titleDraft}
            maxLength={MAX_SEO_TITLE_LENGTH}
            onChange={(e) => setTitleDraft(e.target.value)}
          />
        </label>
        <p style={countStyle}>
          {titleDraft.length} / {MAX_SEO_TITLE_LENGTH}
        </p>
        <label style={{ ...siteLabelStyle, marginTop: 10 }}>
          {fieldLabel(
            adminText(locale, 'siteSeoDescriptionLabel'),
            !seo.description,
          )}
          <textarea
            style={textareaStyle}
            value={descriptionDraft}
            maxLength={MAX_SEO_DESCRIPTION_LENGTH}
            onChange={(e) => setDescriptionDraft(e.target.value)}
          />
        </label>
        <p style={countStyle}>
          {descriptionDraft.length} / {MAX_SEO_DESCRIPTION_LENGTH}
        </p>
        <label style={{ ...siteLabelStyle, marginTop: 10 }}>
          {fieldLabel(adminText(locale, 'siteSeoKeywordsLabel'), !seo.keywords)}
          <input
            style={siteInputStyle}
            value={keywordsDraft}
            maxLength={MAX_SEO_KEYWORDS_LENGTH}
            onChange={(e) => setKeywordsDraft(e.target.value)}
          />
        </label>
        <p style={countStyle}>
          {keywordsDraft.length} / {MAX_SEO_KEYWORDS_LENGTH}
        </p>

        {anyAuto && (
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 10 }}>
            {adminText(locale, 'siteSeoAutoNote')}
          </p>
        )}

        <div
          style={{
            display: 'flex',
            gap: 8,
            marginTop: 14,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <button
            type="button"
            onClick={handleSave}
            disabled={busy}
            style={{ ...sitePrimaryButtonStyle, opacity: busy ? 0.6 : 1 }}
          >
            {adminText(locale, 'siteSeoSave')}
          </button>
          {!allAuto && (
            <button
              type="button"
              onClick={handleResetAuto}
              disabled={busy}
              style={smallButtonStyle}
            >
              {adminText(locale, 'siteSeoResetAuto')}
            </button>
          )}
        </div>
        {message && <p style={adminFeedbackStyle}>{message}</p>}
        {error && <p style={adminErrorTextStyle}>{error}</p>}
      </section>
    </>
  );
}
