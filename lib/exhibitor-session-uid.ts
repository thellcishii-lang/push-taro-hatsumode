// lib/exhibitor-session-uid.ts
// 出店者セッション（カスタムトークン）の合成 uid の組み立てと分解。
//
// uid は `exhibitor:{eventId}:{exhibitorId}` で、そのイベント配下だけを指す
// 一時的な ID（Auth のアカウントではない）。サーバー側
// （lib/exhibitor-access.ts が発行し、lib/event-auth.ts が検証する）と
// クライアント側（消込画面・出店者チャット画面が「今のセッションは
// どのイベントの出店者か」を判定する）で同じ形式を共有するための置き場所。
// サーバー専用コード（firebase-admin 等）は含めない。
//
// Firebase Auth のセッションはオリジンに1つだけなので、別イベントの
// 出店者セッションが生きていると、そのままでは今のイベントの出店者として
// 認められない。画面側はこの分解を使って「別イベントのセッション保持中」を
// 検出し、今のイベントのログイン導線を出す（セッションの正本は常に
// サーバーのクレーム検証）。

/** 出店者セッションの合成 uid を組み立てる。 */
export function exhibitorSessionUid(
  eventId: string,
  exhibitorId: string,
): string {
  return `exhibitor:${eventId}:${exhibitorId}`;
}

export interface ExhibitorSessionRef {
  eventId: string;
  exhibitorId: string;
}

/**
 * 合成 uid を所属（イベント・出店者）に分解する。
 * 出店者セッションでない uid（主催者・参拝者など）は null。
 */
export function parseExhibitorSessionUid(
  uid: string | null | undefined,
): ExhibitorSessionRef | null {
  if (!uid) return null;
  const parts = uid.split(':');
  if (parts.length !== 3 || parts[0] !== 'exhibitor') return null;
  if (!parts[1] || !parts[2]) return null;
  return { eventId: parts[1], exhibitorId: parts[2] };
}

/** その uid が、指定イベントの出店者セッションかどうか。 */
export function isExhibitorSessionForEvent(
  uid: string | null | undefined,
  eventId: string,
): boolean {
  const ref = parseExhibitorSessionUid(uid);
  return ref !== null && ref.eventId === eventId;
}
