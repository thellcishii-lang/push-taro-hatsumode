// app/api/authenticator/status/route.ts
/**
 * Authenticator 連携の状態を返す
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx
 * 本人確認は端末認証の ID トークン（uid）で判定する。本家と同じ方式。
 *
 * 製品側の連携（authenticator_links）に加えて、共通ポータルで連携済みか
 * （portalCovered）も返す。ポータルで1回連携すれば全製品が対象になるため、
 * 製品側で未連携でもポータル対象なら画面は「連携済み（ポータル）」になる。
 * ポータル確認に失敗した場合は portalCovered: false に倒し、製品側の
 * 連携だけで従来どおり判定する（fail-soft）。
 * memberId は画面が共通ポータルの入口 URL（unifiedPortalSessionUrl）を
 * 組み立てるために返す。タイル同期（registration-status / event-register）
 * と同じく別名解決済みの本人キーを返すこと。別名解決前の端末キーを
 * link_key にすると、本家の索引（同期で登録したキー）と食い違い、
 * クッキー無しの入口で別の共通会員が作られてしまう。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  findActiveLinkByUid,
  formatRecoveryId,
  getVerifiedIdentity,
} from '@/lib/authenticator';
import {
  fetchPortalCoverage,
  isPortalCovered,
} from '@/lib/portal-authenticator-client';
import { getMemberAlias } from '@/lib/member-alias';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'authenticator-status', 30, 60 * 1000);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }

  try {
    const identity = await getVerifiedIdentity(request);
    if (!identity) {
      return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
    }

    const link = await findActiveLinkByUid(identity.uid);
    // ポータル引き継ぎで別名が付いた端末は、本人の memberId で判定・案内する
    // （タイル同期の identityKey と同じキーに揃える）
    const memberId =
      (await getMemberAlias(identity.memberId).catch(() => null)) ??
      identity.memberId;
    const coverage = await fetchPortalCoverage(memberId);
    const portalCovered = isPortalCovered(coverage);
    return NextResponse.json({
      linked: !!link,
      recoveryId: link ? formatRecoveryId(link.recoveryId) : null,
      portalCovered,
      portalRecoveryId:
        portalCovered && coverage?.recoveryId
          ? formatRecoveryId(coverage.recoveryId)
          : null,
      memberId,
    });
  } catch (error: any) {
    console.error('[authenticator-status] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
