// lib/event-chat.test.ts
// チャットの純粋関数: 本文・表示名の検証、保存値の防御的変換、
// 投稿レート制限の判定、出店者チャットの利用可否、チャット設定の
// 正規化（有料は金額必須）と表示可否の判定。
import { describe, expect, it } from 'vitest';
import {
  CHAT_POST_RATE_LIMIT_PER_MINUTE,
  MAX_CHAT_MESSAGE_LENGTH,
  emptyChatRateState,
  evaluateChatPostQuota,
  normalizeChatMessageText,
  normalizeChatName,
  parseChatMessage,
  parseChatThread,
  parseOpenChatMessage,
  readChatRateState,
  shopChatAvailable,
  shopOpenChatAvailable,
} from './event-chat';
import {
  appChatVisible,
  emptySiteChatSettings,
  normalizeSiteChatSettings,
  parseSiteChatSettings,
  siteChatVisible,
  type SiteChatSettings,
} from './event-site';

function chatWith(partial: Partial<SiteChatSettings>): SiteChatSettings {
  return { ...emptySiteChatSettings(), ...partial };
}

describe('normalizeChatMessageText', () => {
  it('前後の空白を除いて返す', () => {
    expect(normalizeChatMessageText('  こんにちは  ')).toBe('こんにちは');
  });

  it('空・非文字列はエラー', () => {
    expect(() => normalizeChatMessageText('')).toThrow();
    expect(() => normalizeChatMessageText('   ')).toThrow();
    expect(() => normalizeChatMessageText(123)).toThrow();
    expect(() => normalizeChatMessageText(undefined)).toThrow();
  });

  it('上限（1000文字）を超えるとエラー', () => {
    expect(
      normalizeChatMessageText('あ'.repeat(MAX_CHAT_MESSAGE_LENGTH)),
    ).toHaveLength(MAX_CHAT_MESSAGE_LENGTH);
    expect(() =>
      normalizeChatMessageText('あ'.repeat(MAX_CHAT_MESSAGE_LENGTH + 1)),
    ).toThrow();
  });
});

describe('normalizeChatName', () => {
  it('未指定は空文字、文字列は整形して返す', () => {
    expect(normalizeChatName(undefined)).toBe('');
    expect(normalizeChatName(null)).toBe('');
    expect(normalizeChatName(' たろう ')).toBe('たろう');
  });

  it('21文字以上と非文字列はエラー', () => {
    expect(() => normalizeChatName('あ'.repeat(21))).toThrow();
    expect(() => normalizeChatName(5)).toThrow();
  });
});

describe('parseChatThread / parseChatMessage / parseOpenChatMessage', () => {
  it('スレッドを往復変換できる', () => {
    const thread = parseChatThread('t1', {
      pairType: 'member-exhibitor',
      memberId: 'm1',
      memberName: 'たろう',
      exhibitorId: 'shop-1',
      status: 'open',
      lastMessageText: 'ありがとうございます',
      lastSender: 'exhibitor',
      lastMessageAt: '2026-12-31T10:00:00.000Z',
      unreadForMember: 2,
      unreadForOrganizer: 0,
      unreadForExhibitor: 1,
      createdAt: '2026-12-31T09:00:00.000Z',
      updatedAt: '2026-12-31T10:00:00.000Z',
    });
    expect(thread).toMatchObject({
      id: 't1',
      pairType: 'member-exhibitor',
      memberId: 'm1',
      exhibitorId: 'shop-1',
      unreadForMember: 2,
      unreadForExhibitor: 1,
    });
  });

  it('壊れた値は既定に倒し、不正なペア種別は null', () => {
    expect(parseChatThread('t1', { pairType: 'unknown' })).toBeNull();
    expect(parseChatThread('t1', null)).toBeNull();
    const thread = parseChatThread('t1', {
      pairType: 'exhibitor-organizer',
      status: 'weird',
      unreadForOrganizer: -3,
    });
    expect(thread?.status).toBe('open');
    expect(thread?.unreadForOrganizer).toBe(0);
    expect(thread?.memberId).toBeNull();
  });

  it('発言の変換（送信者は ai を含む4種のみ）', () => {
    expect(
      parseChatMessage('m1', {
        sender: 'ai',
        text: '回答です',
        createdAt: '2026-12-31T10:00:00.000Z',
      }),
    ).toMatchObject({ sender: 'ai', text: '回答です' });
    expect(
      parseChatMessage('m1', { sender: 'stranger', text: 'x' }),
    ).toBeNull();
    expect(parseChatMessage('m1', { sender: 'member', text: '' })).toBeNull();
  });

  it('オープンチャットの発言の変換（hidden は明示 true のみ）', () => {
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        name: 'はなこ',
        text: 'あけましておめでとう',
        hidden: true,
        createdAt: '2027-01-01T00:00:00.000Z',
      }),
    ).toMatchObject({ roomId: 'site', hidden: true });
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        text: 'x',
        hidden: 'yes',
      })?.hidden,
    ).toBe(false);
  });

  it('オープンチャットの発言の画像 URL（文字列だけ・最大4枚、無ければ空配列）', () => {
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        text: '写真つき',
        photoUrls: ['https://example.com/1.jpg', 42, '', 'https://example.com/2.jpg'],
      })?.photoUrls,
    ).toEqual(['https://example.com/1.jpg', 'https://example.com/2.jpg']);
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        text: '写真つき',
        photoUrls: ['1', '2', '3', '4', '5'].map(
          (n) => `https://example.com/${n}.jpg`,
        ),
      })?.photoUrls,
    ).toHaveLength(4);
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        text: '文字だけ',
      })?.photoUrls,
    ).toEqual([]);
  });
});

describe('evaluateChatPostQuota（1分20件まで）', () => {
  const t0 = 1_700_000_000_000;

  it('初回は許可され、ウィンドウが始まる', () => {
    const result = evaluateChatPostQuota(emptyChatRateState(), t0);
    expect(result).toEqual({
      allowed: true,
      next: { windowStartMs: t0, count: 1 },
    });
  });

  it('上限までは許可、上限到達で拒否し retryAfterSeconds を返す', () => {
    const atLimit = evaluateChatPostQuota(
      { windowStartMs: t0, count: CHAT_POST_RATE_LIMIT_PER_MINUTE - 1 },
      t0 + 10_000,
    );
    expect(atLimit.allowed).toBe(true);
    const over = evaluateChatPostQuota(
      { windowStartMs: t0, count: CHAT_POST_RATE_LIMIT_PER_MINUTE },
      t0 + 10_000,
    );
    expect(over.allowed).toBe(false);
    if (!over.allowed) {
      expect(over.retryAfterSeconds).toBe(50);
    }
  });

  it('1分経過でウィンドウが切り替わり再び許可される', () => {
    const result = evaluateChatPostQuota(
      { windowStartMs: t0, count: CHAT_POST_RATE_LIMIT_PER_MINUTE },
      t0 + 60_000,
    );
    expect(result).toEqual({
      allowed: true,
      next: { windowStartMs: t0 + 60_000, count: 1 },
    });
  });

  it('readChatRateState は壊れた値を空状態に倒す', () => {
    expect(readChatRateState(null)).toEqual(emptyChatRateState());
    expect(readChatRateState({ windowStartMs: 'x', count: -1 })).toEqual(
      emptyChatRateState(),
    );
    expect(readChatRateState({ windowStartMs: t0, count: 3 })).toEqual({
      windowStartMs: t0,
      count: 3,
    });
  });
});

describe('shopChatAvailable / shopOpenChatAvailable', () => {
  it('マスターオフでは常に不可', () => {
    expect(
      shopChatAvailable(chatWith({ enabled: false, shopMode: 'free' }), false),
    ).toBe(false);
  });

  it('free は全店可、off は不可', () => {
    expect(
      shopChatAvailable(chatWith({ enabled: true, shopMode: 'free' }), false),
    ).toBe(true);
    expect(
      shopChatAvailable(chatWith({ enabled: true, shopMode: 'off' }), true),
    ).toBe(false);
  });

  it('paid は出店者の有効化フラグが立った店だけ', () => {
    const chat = chatWith({
      enabled: true,
      shopMode: 'paid',
      shopChatPrice: 3000,
    });
    expect(shopChatAvailable(chat, true)).toBe(true);
    expect(shopChatAvailable(chat, false)).toBe(false);
  });

  it('オープンチャットは shopOpenEnabled と客チャットの可否の両方が必要', () => {
    const chat = chatWith({
      enabled: true,
      shopMode: 'free',
      shopOpenEnabled: true,
    });
    expect(shopOpenChatAvailable(chat, false)).toBe(true);
    expect(
      shopOpenChatAvailable({ ...chat, shopOpenEnabled: false }, false),
    ).toBe(false);
  });
});

describe('normalizeSiteChatSettings / parseSiteChatSettings', () => {
  it('未指定は全オフの既定', () => {
    expect(normalizeSiteChatSettings(undefined)).toEqual(
      emptySiteChatSettings(),
    );
    expect(parseSiteChatSettings(null)).toEqual(emptySiteChatSettings());
  });

  it('有料モードは金額が必須で、範囲外はエラー', () => {
    expect(() =>
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: null }),
    ).toThrow();
    expect(() =>
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: 10 }),
    ).toThrow();
    expect(
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: 3000 }),
    ).toMatchObject({ shopMode: 'paid', shopChatPrice: 3000 });
  });

  it('不正なモードと非 boolean はエラー（保存時）／既定に倒す（読取時）', () => {
    expect(() => normalizeSiteChatSettings({ shopMode: 'weird' })).toThrow();
    expect(() => normalizeSiteChatSettings({ enabled: 'yes' })).toThrow();
    expect(
      parseSiteChatSettings({ shopMode: 'weird', enabled: 'yes' }),
    ).toEqual(emptySiteChatSettings());
  });
});

describe('siteChatVisible / appChatVisible', () => {
  it('マスター＋表示＋機能の3点が揃ったときだけ表示できる', () => {
    const base = chatWith({
      enabled: true,
      displaySite: true,
      displayApp: true,
      inquiryEnabled: true,
    });
    expect(siteChatVisible(base)).toBe(true);
    expect(appChatVisible(base)).toBe(true);
    expect(siteChatVisible({ ...base, enabled: false })).toBe(false);
    expect(siteChatVisible({ ...base, displaySite: false })).toBe(false);
    expect(appChatVisible({ ...base, displayApp: false })).toBe(false);
    // 機能が全部オフなら表示しない
    expect(
      siteChatVisible(chatWith({ enabled: true, displaySite: true })),
    ).toBe(false);
  });
});
