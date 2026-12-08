// app/api/member-chat/threads/route.ts
// お客さん同士のチャット: スレッド一覧（GET）と開始（POST）。
// スレッドはイベントの外（トップレベル）にあり、イベントをまたぐ。
// POST は「つながり」の確認が前提: ポータル基盤の参加先の逆引き
// （portalMembers）で、参加イベントが1つでも重なる相手とだけ開ける。
// 同じペアは1スレッドに寄る（ID がペアから決定的に決まる）。
// 身元は端末認証の memberId を共通ポータルの連携キー（identityKey）
// として解決する（lib/member-chat.ts の設計）。
import { NextResponse } from 'next/server';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getPortalProfile } from '@/lib/portal';
import {
  isChatIdentityKey,
  resolveChatIdentity,
} from '@/lib/member-chat';
import {
  findOrCreateMemberChatThread,
  findSharedEventIds,
  listMemberChatThreadsForMember,
} from '@/lib/member-chat-store';
import { buildMemberChatThreadView } from '@/lib/member-chat-view';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const threads = await listMemberChatThreadsForMember(identity.identityKey);
  const views = (
    await Promise.all(
      threads.map((thread) =>
        buildMemberChatThreadView(thread, identity.identityKey),
      ),
    )
  ).filter((view) => view !== null);
  return NextResponse.json({ identity, threads: views });
}

export async function POST(request: Request) {
  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  const otherMemberId = body.otherMemberId;
  if (!isChatIdentityKey(otherMemberId)) {
    return NextResponse.json(
      { error: 'チャットの相手が不正です' },
      { status: 400 },
    );
  }
  if (otherMemberId === identity.identityKey) {
    return NextResponse.json(
      { error: '自分自身とはチャットできません' },
      { status: 400 },
    );
  }

  // つながりの確認: 参加イベントの重なりが無ければ開けない
  const shared = await findSharedEventIds(
    identity.identityKey,
    otherMemberId,
  );
  if (shared.length === 0) {
    return NextResponse.json(
      { error: '同じイベントに参加した方とだけチャットできます' },
      { status: 403 },
    );
  }

  // 名前の控えはポータルプロフィールから（両者分）
  const [myProfile, otherProfile] = await Promise.all([
    getPortalProfile(identity.identityKey),
    getPortalProfile(otherMemberId),
  ]);
  const names: Record<string, string> = {};
  if (myProfile?.name) names[identity.identityKey] = myProfile.name;
  if (otherProfile?.name) names[otherMemberId] = otherProfile.name;

  const thread = await findOrCreateMemberChatThread({
    myIdentityKey: identity.identityKey,
    otherIdentityKey: otherMemberId,
    sharedEventIds: shared,
    names,
  });
  const view = await buildMemberChatThreadView(thread, identity.identityKey);
  return NextResponse.json({ thread: view });
}
