'use client';

// components/NewYearSheepGreeting.tsx
// 元日の羊の挨拶（1月1日の初回起動時のみ・表示判定は
// lib/new-year-greeting.ts）。表示された瞬間に羊が鳴く（実録の
// 鳴き声。lib/sheep-baa.ts。おみくじと同じ音源）。自動再生が
// ブロックされる環境では、タップのときに同じ鳴き声を鳴らす。
// 2027-01-01: 合成の鳴き声（lib/sheep-bleat.ts）は実機で鳴らず、
// 実録音源へ戻した。タップすると
// 鳴いて「あけましておめでとうございます」を出してから通常画面に戻る。
// 表示済みフラグは表示した瞬間に端末へ保存する（サーバーには持たない。
// タップせず閉じても、その年はもう出ない）。
// 置き方は2形: 既定は全画面オーバーレイ、inline は参拝者トップの
// 流れの中（イベント名タブとタイル列の間）に差し込むカード形
// （2026-12-09 タイル完成形で追加）。
import { useEffect, useRef, useState } from 'react';
import { uiText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { markNewYearGreetingShown } from '@/lib/new-year-greeting';
import { playSheepBaa, primeSheepBaa } from '@/lib/sheep-baa';
import { SheepCharacter } from './SheepCharacter';

const ACCENT = '#B3352B';
const INK = '#2A1E17';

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
  const baaTriedRef = useRef(false);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  // 表示された瞬間に表示済みフラグを立てる（タップを待たない。
  // タップせず閉じても、その年はもう出ない）。保存できなくても
  // 挨拶は進める（この起動内では親の状態で二重に出ない）。
  useEffect(() => {
    try {
      markNewYearGreetingShown(new Date(), window.localStorage);
    } catch {
      // localStorage が使えない環境では保存なしで進める
    }
  }, []);

  // 表示された瞬間に羊を鳴かせる（両形共通）。自動再生がブロック
  // されても挨拶は出し、タップで鳴らし直す。
  useEffect(() => {
    if (baaTriedRef.current) return;
    baaTriedRef.current = true;
    primeSheepBaa();
    playSheepBaa();
  }, []);

  const handleTap = () => {
    if (greeted) return;
    // 表示済みフラグは表示した瞬間に立て済み（上の useEffect）。
    // タップでは常に実録の鳴き声を鳴らす。ユーザー操作の同期処理の
    // 中で play() を呼ぶことで、iOS でも鳴らせる（表示時に自動再生が
    // ブロックされていたかどうかには依らない）。
    playSheepBaa();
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
