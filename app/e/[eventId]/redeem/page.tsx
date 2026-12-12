'use client';

// app/e/[eventId]/redeem/page.tsx
// 出店者の消込ログイン入口。画面の実体は components/ExhibitorRedeemScreen。
import ExhibitorRedeemScreen from '@/components/ExhibitorRedeemScreen';

export default function ExhibitorRedeemPage() {
  return <ExhibitorRedeemScreen audience="shop" />;
}
