// app/api/billing/connect-webhook/route.ts
// Stripe Connect の通常 Webhook 受信口（プラットフォーム共通の1本）。
// 接続アカウントで起きた決済イベントを受け取り、イベントの account
// （接続アカウントID）から契約を特定して、従来経路と同じ
// applyStripeWebhookEffect でローカル記録へ反映する
// （checkout.session.completed で決済完了 → 課金レコード支払い済み、
// クーポン課金フラグの自動連動も同じ経路）。
// 広告主応募の支払い完了（アカウント有効化・完了メール）も同じく扱う。
// 署名は STRIPE_CONNECT_WEBHOOK_SECRET で検証する。未設定なら 400。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import {
  applyStripeWebhookEffect,
  type StripeWebhookEventLike,
} from '@/lib/event-billing';
import { handleAdsApplicationStripePayment } from '@/lib/ads-applications';
import { handleAdvertiserPaymentLinkStripePayment } from '@/lib/advertiser-payment-link';
import {
  asConnectClient,
  createConnectClient,
  findContractIdByConnectAccount,
  isConnectAvailable,
} from '@/lib/stripe-connect';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  if (!isConnectAvailable() || !webhookSecret) {
    return NextResponse.json(
      { error: 'Stripe接続のWebhookが未設定です' },
      { status: 400 },
    );
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: '署名がありません' }, { status: 400 });
  }
  const rawBody = await request.text();

  let event;
  try {
    event = asConnectClient(createConnectClient()).webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    );
  } catch {
    return NextResponse.json({ error: '署名検証に失敗しました' }, { status: 400 });
  }

  // 接続アカウントのイベントには account（acct_...）が付く。
  // 無い場合は metadata の contractId で特定する。
  const accountId =
    typeof event.account === 'string' && event.account ? event.account : null;
  const object = (event.data?.object ?? {}) as unknown as Record<
    string,
    unknown
  >;
  const metadata =
    typeof object.metadata === 'object' && object.metadata !== null
      ? (object.metadata as Record<string, unknown>)
      : null;
  const metadataContractId =
    metadata && typeof metadata.contractId === 'string'
      ? metadata.contractId
      : null;

  const contractId =
    (accountId
      ? await findContractIdByConnectAccount(db, accountId)
      : null) ?? metadataContractId;
  if (!contractId) {
    // 対象の契約が特定できないイベントは、受け取りだけして終える
    // （再送され続けても解決しないため 200 で返す）。
    return NextResponse.json({ received: true, applied: false });
  }

  const result = await applyStripeWebhookEffect(
    db,
    contractId,
    event as unknown as StripeWebhookEventLike,
  );
  try {
    await handleAdsApplicationStripePayment(
      event as unknown as StripeWebhookEventLike,
    );
  } catch (error) {
    console.error('[ads-applications] connect payment handling failed:', error);
  }
  // 広告管理から発行した支払いリンクの支払い完了なら、広告の入金確認も
  // 行う（同じくベストエフォート）。
  try {
    await handleAdvertiserPaymentLinkStripePayment(
      event as unknown as StripeWebhookEventLike,
    );
  } catch (error) {
    console.error(
      '[advertiser-payment-link] connect payment handling failed:',
      error,
    );
  }
  return NextResponse.json({
    received: true,
    applied: result.applied,
    duplicate: result.duplicate,
  });
}
