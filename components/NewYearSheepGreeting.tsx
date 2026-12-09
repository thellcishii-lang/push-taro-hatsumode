'use client';

// components/NewYearSheepGreeting.tsx
// 元日の羊の挨拶（1月1日の初回起動時のみ・表示判定は
// lib/new-year-greeting.ts）。表示された瞬間に羊が鳴く（WebAudio
// 合成の鳴き声。lib/sheep-bleat.ts）。自動再生がブロックされる
// 環境では、最初のタップで鳴らす。タップすると
// 「メェー」と鳴いて（実録音源。lib/sheep-baa.ts）
// 「あけましておめでとうございます」を出してから通常画面に戻る。
// タップの瞬間に表示済みフラグを端末へ保存する（サーバーには持たない）。
// 置き方は2形: 既定は全画面オーバーレイ、inline は参拝者トップの
// 流れの中（イベント名タブとタイル列の間）に差し込むカード形
// （2026-12-09 タイル完成形で追加）。
// 一時的テスト表示: 2026-12-09 15:30 以降だけ出る（当日限り・要撤去。
// テスト時間帯はフラグを保存しないので開くたびに出る。判定とキーの
// 詳細は lib/new-year-greeting.ts）。
import { useEffect, useRef, useState } from 'react';
import { uiText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { greetingStorageKeyFor, isSheepGreetingTestTime } from '@/lib/new-year-greeting';
import { playSheepBaa } from '@/lib/sheep-baa';
import { playSheepBleat } from '@/lib/sheep-bleat';
import { SheepCharacter } from './SheepCharacter';

const ACCENT = '#B3352B';
const INK = '#2A1E17';

/** 羊の鳴き声を再生する（実録音源。lib/sheep-baa.ts）。 */
function playBaa() {
  playSheepBaa();
}

export function NewYearSheepGreeting({
  locale,
  onClose,
  inline = false,
}: {
  locale: Locale;
  onClose: () => void;
  /** true なら全画面にせず、流れの中のカード形で出す */
  inline?: boolean;
}) {
  const [greeted, setGreeted] = useState(false);
  const timerRef = useRef<number | null>(null);
  // 表示時の鳴き声が自動再生ポリシーで止められたら、最初のタップで鳴らす
  const bleatPendingRef = useRef(false);
  const bleatTriedRef = useRef(false);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  // 表示された瞬間に羊を鳴かせる（両形共通）。鳴らせなくても挨拶は出す。
  useEffect(() => {
    if (bleatTriedRef.current) return;
    bleatTriedRef.current = true;
    let cancelled = false;
    void (async () => {
      const result = await playSheepBleat();
      if (!cancelled && result === 'blocked') bleatPendingRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTap = () => {
    if (greeted) return;
    const now = new Date();
    // 一時的テスト表示の時間帯はフラグを保存しない（開くたびに出すため）
    if (!isSheepGreetingTestTime(now)) {
      try {
        window.localStorage.setItem(greetingStorageKeyFor(now), 'shown');
      } catch {
        // 保存できなくても挨拶は進める（この起動内では二重に出ない）
      }
    }
    if (bleatPendingRef.current) {
      // 表示時に鳴らせなかった分を、ユーザー操作の中である今ここで鳴らす
      bleatPendingRef.current = false;
      void playSheepBleat();
    } else {
      playBaa();
    }
    try {
      navigator.vibrate?.(120);
    } catch {
      // 振動が使えない環境では何もしない
    }
    setGreeted(true);
    timerRef.current = window.setTimeout(onClose, 2100);
  };

  return (
    <div
      role="dialog"
      aria-label={uiText(locale, 'newYearGreeting')}
      onClick={handleTap}
      style={{
        ...(inline
          ? {
              marginTop: 14,
              borderRadius: 20,
              border: '1px solid rgba(190, 120, 40, 0.35)',
              boxShadow: '0 6px 18px rgba(179, 53, 43, 0.18)',
            }
          : { position: 'fixed', inset: 0, zIndex: 60 }),
        background: 'linear-gradient(160deg, #F7E8CF, #F3D9A4 55%, #EDBE78)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        cursor: 'pointer',
        textAlign: 'center',
      }}
    >
      <div style={{ animation: 'sheep-pop 0.5s ease-out' }}>
        <SheepCharacter mood={greeted ? 'rejoice' : 'greeting'} size={inline ? 150 : 230} />
      </div>
      {greeted ? (
        <>
          <p
            style={{
              fontSize: 30,
              fontWeight: 900,
              color: ACCENT,
              margin: '18px 0 0',
            }}
          >
            {uiText(locale, 'sheepBaa')}
          </p>
          <p
            style={{
              fontSize: 21,
              fontWeight: 800,
              color: INK,
              margin: '10px 0 0',
              lineHeight: 1.5,
            }}
          >
            {uiText(locale, 'newYearGreeting')}
          </p>
        </>
      ) : (
        <p
          style={{
            fontSize: 15,
            fontWeight: 700,
            color: '#5c4a3a',
            margin: '18px 0 0',
          }}
        >
          {uiText(locale, 'sheepTapHint')}
        </p>
      )}
    </div>
  );
}
