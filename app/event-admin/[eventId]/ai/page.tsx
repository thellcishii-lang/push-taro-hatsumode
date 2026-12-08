'use client';

// app/event-admin/[eventId]/ai/page.tsx
// Push-taro 初詣 主催者向けの「AI連携」画面（サイドバー・ダッシュボード直下、番号なし）。
// AI 連携だけを集めた専用画面: AI編集キーの発行・失効と編集履歴
// （AiEditSection の流用）を置く。接続ガイド（/ai-edit-guide）は
// AI が自分で読みに行くものなので、人の目向けの導線は置かない。
// キーの保存先・検証は従来どおり（lib/event-ai-edit.ts）。
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import { adminPageTitleStyle } from '@/components/AdminBrand';
import { adminText, uiText } from '@/lib/ui-text';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';
import { AiEditSection } from '../settings/AiEditSection';
import {
  SiteLoginForm,
  siteContainerStyle,
  useSiteCallApi,
} from '../site/site-admin-common';

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 800,
  marginTop: 28,
  marginBottom: 4,
};

export default function EventAiSettingsPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');

  const callApi = useSiteCallApi(user, locale);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadEvent = useCallback(async () => {
    if (!user) return;
    const eventData = await callApi(`/api/events/${eventId}`).catch(
      () => null,
    );
    if (typeof eventData?.event?.name === 'string') {
      setEventName(eventData.event.name);
    }
  }, [user, eventId, callApi]);

  useEffect(() => {
    if (user) void loadEvent();
  }, [user, loadEvent]);

  if (!authReady) {
    return <main style={siteContainerStyle}>{uiText(locale, 'loading')}</main>;
  }
  if (!user) {
    return <SiteLoginForm locale={locale} onLocaleChange={setLocale} />;
  }

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={
        <AdminLanguageSelect locale={locale} onChange={setLocale} />
      }
      nav={
        <AdminNav
          eventId={eventId}
          eventName={eventName}
          current="AI連携"
          locale={locale}
        />
      }
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'aiSettingsTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
        {adminText(locale, 'aiSettingsIntro')}
      </p>

      <h2 style={sectionTitleStyle}>{adminText(locale, 'aiEditTitle')}</h2>
      <AiEditSection eventId={eventId} locale={locale} callApi={callApi} />
    </AdminShell>
  );
}
