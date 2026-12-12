'use client';

// app/e/[eventId]/advertiser/page.tsx
// 広告主のログイン入口。広告主は消し込みをしないので、出店者の
// 消込ログイン画面ではなく、広告主ログインの見出しで出す
// （2026-12-12 指摘）。画面の実体は components/ExhibitorRedeemScreen
// で、ログイン後は広告主の画面（AI連携＋プレビュー）になる。
import ExhibitorRedeemScreen from '@/components/ExhibitorRedeemScreen';

export default function AdvertiserLoginPage() {
  return <ExhibitorRedeemScreen audience="advertiser" />;
}
