'use client';

// app/event-admin/[eventId]/site/LegalSection.tsx
// 特設サイト設定の「法務ページ」エリア。
// 利用規約・プライバシーポリシー・FAQ・特定商取引法に基づく表記は、
// サイトを公開する際の約束として必ず入れるもの。各項目は開くと
// 編集でき、項目ごとに個別保存する（保存先は siteSettings.legal、
// API は /api/events/[eventId]/site-legal）。
// 未編集の項目は null のままで、本家側が既定文面（デフォルト）に
// 倒して表示する。特商法だけは主催者名義のフォームで、電話番号が
// 必須（未入力では保存できない）。
import { useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import { adminErrorTextStyle, adminFeedbackStyle } from '@/components/AdminBrand';
import {
  siteCardStyle,
  siteInputStyle,
  siteLabelStyle,
} from './site-admin-common';
import {
  DEFAULT_FAQ_ITEMS,
  DEFAULT_PRIVACY_TEXT,
  DEFAULT_TERMS_TEXT,
  MAX_FAQ_ITEMS,
} from '@/lib/event-site';
import type { SiteFaqItem, SiteLegal, SiteTokusho } from '@/lib/event-site';

type CallApi = (
  path: string,
  init?: RequestInit,
) => Promise<Record<string, unknown>>;

type LegalItemKey = 'terms' | 'privacy' | 'faq' | 'tokusho';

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

const itemSaveButtonStyle: React.CSSProperties = {
  padding: '9px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 10,
  border: 'none',
  backgroundColor: '#B3352B',
  color: '#ffffff',
  cursor: 'pointer',
};

const textareaStyle: React.CSSProperties = {
  ...siteInputStyle,
  minHeight: 240,
  lineHeight: 1.7,
  resize: 'vertical',
  fontFamily: 'inherit',
};

const whyStyle: React.CSSProperties = {
  fontSize: 13,
  color: '#475569',
  lineHeight: 1.8,
  margin: '10px 0 4px',
};

const badgeStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: '#475569',
  border: '1px solid #cbd5e1',
  borderRadius: 999,
  padding: '2px 8px',
  whiteSpace: 'nowrap',
};

interface TokushoDraft {
  businessName: string;
  representativeName: string;
  address: string;
  phone: string;
  email: string;
  additionalNote: string;
}

function tokushoToDraft(tokusho: SiteTokusho): TokushoDraft {
  return {
    businessName: tokusho.businessName,
    representativeName: tokusho.representativeName,
    address: tokusho.address,
    phone: tokusho.phone,
    email: tokusho.email,
    additionalNote: tokusho.additionalNote ?? '',
  };
}

export function LegalSection({
  eventId,
  legal: initialLegal,
  eventName,
  mapAddress,
  userEmail,
  locale,
  callApi,
  onSaved,
}: {
  eventId: string;
  legal: SiteLegal;
  eventName: string;
  mapAddress: string;
  userEmail: string | null;
  locale: Locale;
  callApi: CallApi;
  onSaved: (legal: SiteLegal) => void;
}) {
  const [legal, setLegal] = useState<SiteLegal>(initialLegal);
  const [openItem, setOpenItem] = useState<LegalItemKey | null>(null);
  const [termsDraft, setTermsDraft] = useState(
    initialLegal.termsText ?? DEFAULT_TERMS_TEXT,
  );
  const [privacyDraft, setPrivacyDraft] = useState(
    initialLegal.privacyText ?? DEFAULT_PRIVACY_TEXT,
  );
  const [faqDraft, setFaqDraft] = useState<SiteFaqItem[]>(
    initialLegal.faqItems ?? DEFAULT_FAQ_ITEMS.map((item) => ({ ...item })),
  );
  const [tokushoDraft, setTokushoDraft] = useState<TokushoDraft>(() =>
    initialLegal.tokusho
      ? tokushoToDraft(initialLegal.tokusho)
      : {
          // 未設定の間は、既にある情報（イベント名・住所・自分の
          // メールアドレス）を下書きの初期値として差し込む。
          businessName: eventName,
          representativeName: '',
          address: mapAddress,
          phone: '',
          email: userEmail ?? '',
          additionalNote: '',
        },
  );
  const [busyItem, setBusyItem] = useState<LegalItemKey | null>(null);
  const [messages, setMessages] = useState<
    Partial<Record<LegalItemKey, string>>
  >({});
  const [errors, setErrors] = useState<Partial<Record<LegalItemKey, string>>>(
    {},
  );

  const saveLegal = async (item: LegalItemKey, next: SiteLegal) => {
    setBusyItem(item);
    setMessages((prev) => ({ ...prev, [item]: '' }));
    setErrors((prev) => ({ ...prev, [item]: '' }));
    try {
      const data = await callApi(`/api/events/${eventId}/site-legal`, {
        method: 'PUT',
        body: JSON.stringify({ legal: next }),
      });
      const saved = data.legal as SiteLegal;
      setLegal(saved);
      onSaved(saved);
      setMessages((prev) => ({
        ...prev,
        [item]: adminText(locale, 'siteLegalSaved'),
      }));
    } catch (e) {
      setErrors((prev) => ({
        ...prev,
        [item]:
          e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      }));
    } finally {
      setBusyItem(null);
    }
  };

  const handleSaveTokusho = () => {
    if (!tokushoDraft.phone.trim()) {
      setErrors((prev) => ({
        ...prev,
        tokusho: adminText(locale, 'siteLegalTokushoPhoneError'),
      }));
      return;
    }
    const tokusho: SiteTokusho = {
      businessName: tokushoDraft.businessName,
      representativeName: tokushoDraft.representativeName,
      address: tokushoDraft.address,
      phone: tokushoDraft.phone,
      email: tokushoDraft.email,
      additionalNote: tokushoDraft.additionalNote.trim()
        ? tokushoDraft.additionalNote
        : null,
    };
    void saveLegal('tokusho', { ...legal, tokusho });
  };

  const itemHeader = (
    item: LegalItemKey,
    label: string,
    badge: string,
  ) => (
    <button
      type="button"
      onClick={() => setOpenItem(openItem === item ? null : item)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        padding: '14px 4px',
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        textAlign: 'left',
      }}
    >
      <span style={{ fontSize: 15, fontWeight: 800, flex: 1 }}>{label}</span>
      <span style={badgeStyle}>{badge}</span>
      <span style={{ fontSize: 12.5, fontWeight: 700, color: '#B3352B' }}>
        {adminText(
          locale,
          openItem === item ? 'siteLegalClose' : 'siteLegalOpen',
        )}
      </span>
    </button>
  );

  const itemFeedback = (item: LegalItemKey) => (
    <>
      {messages[item] && <p style={adminFeedbackStyle}>{messages[item]}</p>}
      {errors[item] && <p style={adminErrorTextStyle}>{errors[item]}</p>}
    </>
  );

  const dividerStyle: React.CSSProperties = {
    borderTop: '1px solid #e2e8f0',
  };

  return (
    <>
      <h2 style={sectionTitleStyle}>{adminText(locale, 'siteLegalTitle')}</h2>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
        {adminText(locale, 'siteLegalIntro')}
      </p>
      <section
        style={{ ...siteCardStyle, padding: '4px 20px 16px', marginTop: 8 }}
      >
        {/* 利用規約 */}
        <div>
          {itemHeader(
            'terms',
            adminText(locale, 'siteLegalTermsLabel'),
            adminText(
              locale,
              legal.termsText ? 'siteLegalConfigured' : 'siteLegalIsDefault',
            ),
          )}
          {openItem === 'terms' && (
            <div>
              <p style={whyStyle}>{adminText(locale, 'siteLegalTermsWhy')}</p>
              {!legal.termsText && (
                <p style={whyStyle}>
                  {adminText(locale, 'siteLegalDefaultNote')}
                </p>
              )}
              <textarea
                style={textareaStyle}
                value={termsDraft}
                onChange={(e) => setTermsDraft(e.target.value)}
              />
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  marginTop: 12,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  style={{
                    ...itemSaveButtonStyle,
                    opacity: busyItem === 'terms' ? 0.6 : 1,
                  }}
                  disabled={busyItem === 'terms'}
                  onClick={() =>
                    void saveLegal('terms', {
                      ...legal,
                      termsText: termsDraft,
                    })
                  }
                >
                  {adminText(locale, 'siteLegalSave')}
                </button>
                {legal.termsText && (
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={busyItem === 'terms'}
                    onClick={() => {
                      setTermsDraft(DEFAULT_TERMS_TEXT);
                      void saveLegal('terms', { ...legal, termsText: null });
                    }}
                  >
                    {adminText(locale, 'siteLegalResetDefault')}
                  </button>
                )}
              </div>
              {itemFeedback('terms')}
            </div>
          )}
        </div>

        {/* プライバシーポリシー */}
        <div style={dividerStyle}>
          {itemHeader(
            'privacy',
            adminText(locale, 'siteLegalPrivacyLabel'),
            adminText(
              locale,
              legal.privacyText ? 'siteLegalConfigured' : 'siteLegalIsDefault',
            ),
          )}
          {openItem === 'privacy' && (
            <div>
              <p style={whyStyle}>
                {adminText(locale, 'siteLegalPrivacyWhy')}
              </p>
              {!legal.privacyText && (
                <p style={whyStyle}>
                  {adminText(locale, 'siteLegalDefaultNote')}
                </p>
              )}
              <textarea
                style={textareaStyle}
                value={privacyDraft}
                onChange={(e) => setPrivacyDraft(e.target.value)}
              />
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  marginTop: 12,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  style={{
                    ...itemSaveButtonStyle,
                    opacity: busyItem === 'privacy' ? 0.6 : 1,
                  }}
                  disabled={busyItem === 'privacy'}
                  onClick={() =>
                    void saveLegal('privacy', {
                      ...legal,
                      privacyText: privacyDraft,
                    })
                  }
                >
                  {adminText(locale, 'siteLegalSave')}
                </button>
                {legal.privacyText && (
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={busyItem === 'privacy'}
                    onClick={() => {
                      setPrivacyDraft(DEFAULT_PRIVACY_TEXT);
                      void saveLegal('privacy', {
                        ...legal,
                        privacyText: null,
                      });
                    }}
                  >
                    {adminText(locale, 'siteLegalResetDefault')}
                  </button>
                )}
              </div>
              {itemFeedback('privacy')}
            </div>
          )}
        </div>

        {/* FAQ */}
        <div style={dividerStyle}>
          {itemHeader(
            'faq',
            adminText(locale, 'siteLegalFaqLabel'),
            adminText(
              locale,
              legal.faqItems ? 'siteLegalConfigured' : 'siteLegalIsDefault',
            ),
          )}
          {openItem === 'faq' && (
            <div>
              <p style={whyStyle}>{adminText(locale, 'siteLegalFaqWhy')}</p>
              {!legal.faqItems && (
                <p style={whyStyle}>
                  {adminText(locale, 'siteLegalDefaultNote')}
                </p>
              )}
              {faqDraft.map((item, i) => (
                <div
                  key={i}
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: 12,
                    padding: '12px 14px',
                    marginTop: 10,
                  }}
                >
                  <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
                    {adminText(locale, 'siteLegalFaqQuestionLabel')}
                    <input
                      style={siteInputStyle}
                      value={item.q}
                      onChange={(e) => {
                        const next = [...faqDraft];
                        next[i] = { ...item, q: e.target.value };
                        setFaqDraft(next);
                      }}
                    />
                  </label>
                  <label
                    style={{ ...siteLabelStyle, marginTop: 10, marginBottom: 0 }}
                  >
                    {adminText(locale, 'siteLegalFaqAnswerLabel')}
                    <textarea
                      style={{ ...textareaStyle, minHeight: 90 }}
                      value={item.a}
                      onChange={(e) => {
                        const next = [...faqDraft];
                        next[i] = { ...item, a: e.target.value };
                        setFaqDraft(next);
                      }}
                    />
                  </label>
                  <div
                    style={{
                      display: 'flex',
                      gap: 8,
                      marginTop: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      style={smallButtonStyle}
                      disabled={i === 0}
                      onClick={() => {
                        const next = [...faqDraft];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        setFaqDraft(next);
                      }}
                    >
                      {adminText(locale, 'siteLegalMoveUp')}
                    </button>
                    <button
                      type="button"
                      style={smallButtonStyle}
                      disabled={i === faqDraft.length - 1}
                      onClick={() => {
                        const next = [...faqDraft];
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        setFaqDraft(next);
                      }}
                    >
                      {adminText(locale, 'siteLegalMoveDown')}
                    </button>
                    <button
                      type="button"
                      style={smallButtonStyle}
                      onClick={() =>
                        setFaqDraft(faqDraft.filter((_, j) => j !== i))
                      }
                    >
                      {adminText(locale, 'siteRemove')}
                    </button>
                  </div>
                </div>
              ))}
              {faqDraft.length < MAX_FAQ_ITEMS && (
                <button
                  type="button"
                  style={{ ...smallButtonStyle, marginTop: 12 }}
                  onClick={() => setFaqDraft([...faqDraft, { q: '', a: '' }])}
                >
                  {adminText(locale, 'siteLegalFaqAdd')}
                </button>
              )}
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  marginTop: 12,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  style={{
                    ...itemSaveButtonStyle,
                    opacity: busyItem === 'faq' ? 0.6 : 1,
                  }}
                  disabled={busyItem === 'faq'}
                  onClick={() =>
                    void saveLegal('faq', { ...legal, faqItems: faqDraft })
                  }
                >
                  {adminText(locale, 'siteLegalSave')}
                </button>
                {legal.faqItems && (
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={busyItem === 'faq'}
                    onClick={() => {
                      setFaqDraft(
                        DEFAULT_FAQ_ITEMS.map((item) => ({ ...item })),
                      );
                      void saveLegal('faq', { ...legal, faqItems: null });
                    }}
                  >
                    {adminText(locale, 'siteLegalResetDefault')}
                  </button>
                )}
              </div>
              {itemFeedback('faq')}
            </div>
          )}
        </div>

        {/* 特定商取引法に基づく表記 */}
        <div style={dividerStyle}>
          {itemHeader(
            'tokusho',
            adminText(locale, 'siteLegalTokushoLabel'),
            adminText(
              locale,
              legal.tokusho
                ? 'siteLegalConfigured'
                : 'siteLegalTokushoUnset',
            ),
          )}
          {openItem === 'tokusho' && (
            <div>
              <p style={whyStyle}>
                {adminText(locale, 'siteLegalTokushoWhy')}
              </p>
              <label style={{ ...siteLabelStyle, marginTop: 10 }}>
                {adminText(locale, 'siteLegalTokushoBusinessName')}
                <input
                  style={siteInputStyle}
                  value={tokushoDraft.businessName}
                  onChange={(e) =>
                    setTokushoDraft({
                      ...tokushoDraft,
                      businessName: e.target.value,
                    })
                  }
                />
              </label>
              <label style={siteLabelStyle}>
                {adminText(locale, 'siteLegalTokushoRepresentative')}
                <input
                  style={siteInputStyle}
                  value={tokushoDraft.representativeName}
                  onChange={(e) =>
                    setTokushoDraft({
                      ...tokushoDraft,
                      representativeName: e.target.value,
                    })
                  }
                />
              </label>
              <label style={siteLabelStyle}>
                {adminText(locale, 'siteLegalTokushoAddress')}
                <input
                  style={siteInputStyle}
                  value={tokushoDraft.address}
                  onChange={(e) =>
                    setTokushoDraft({
                      ...tokushoDraft,
                      address: e.target.value,
                    })
                  }
                />
              </label>
              <label style={siteLabelStyle}>
                {adminText(locale, 'siteLegalTokushoPhone')}
                <span
                  style={{
                    color: '#b91c1c',
                    fontWeight: 700,
                    marginLeft: 8,
                  }}
                >
                  {adminText(locale, 'siteLegalTokushoPhoneRequired')}
                </span>
                <input
                  style={siteInputStyle}
                  type="tel"
                  value={tokushoDraft.phone}
                  onChange={(e) =>
                    setTokushoDraft({ ...tokushoDraft, phone: e.target.value })
                  }
                />
              </label>
              <label style={siteLabelStyle}>
                {adminText(locale, 'siteLegalTokushoEmail')}
                <input
                  style={siteInputStyle}
                  type="email"
                  value={tokushoDraft.email}
                  onChange={(e) =>
                    setTokushoDraft({ ...tokushoDraft, email: e.target.value })
                  }
                />
              </label>
              <label style={siteLabelStyle}>
                {adminText(locale, 'siteLegalTokushoNote')}
                <textarea
                  style={{ ...textareaStyle, minHeight: 90 }}
                  value={tokushoDraft.additionalNote}
                  onChange={(e) =>
                    setTokushoDraft({
                      ...tokushoDraft,
                      additionalNote: e.target.value,
                    })
                  }
                />
              </label>
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  marginTop: 4,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  style={{
                    ...itemSaveButtonStyle,
                    opacity: busyItem === 'tokusho' ? 0.6 : 1,
                  }}
                  disabled={busyItem === 'tokusho'}
                  onClick={handleSaveTokusho}
                >
                  {adminText(locale, 'siteLegalSave')}
                </button>
                {legal.tokusho && (
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={busyItem === 'tokusho'}
                    onClick={() =>
                      void saveLegal('tokusho', { ...legal, tokusho: null })
                    }
                  >
                    {adminText(locale, 'siteLegalTokushoClear')}
                  </button>
                )}
              </div>
              {itemFeedback('tokusho')}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
