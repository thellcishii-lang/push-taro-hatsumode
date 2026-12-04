// 本家 → 初詣 のお問い合わせ中継API（特設サイトのフォーム送信時に本家が呼ぶ）。
//
// 特設サイトは本家（push-taro.com）側にあり、主催者宛の問い合わせは
// このアプリが中継して主催者へメールする（処理本体は lib/contact-relay）。
// 送信元は info@push-taro.com、Reply-To は訪問者のメールアドレス。
//
// 認証はプロビジョニングと同じ HMAC 署名。生の本文で署名を検証してから
// JSON を読む。
import { NextResponse } from 'next/server';
import { verifyProvisioningRequest } from '@/lib/provisioning-auth';
import { relayContact, validateContactRelayInput } from '@/lib/contact-relay';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const verified = await verifyProvisioningRequest(request, rawBody);
  if (!verified) {
    return NextResponse.json({ error: '署名検証に失敗しました' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }

  const validation = validateContactRelayInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const result = await relayContact(validation.input);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      {
        status: result.status,
        headers:
          result.status === 429 && result.retryAfterSeconds
            ? { 'Retry-After': String(result.retryAfterSeconds) }
            : undefined,
      },
    );
  }
  return NextResponse.json({ ok: true }, { status: 200 });
}
