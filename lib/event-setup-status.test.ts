// lib/event-setup-status.test.ts
// ガイド付きセットアップの状況導出:
// - 実データから完了／未完了が導かれる
// - next は必須の未完了を優先する
// - 画像項目は via: 'image' で、チャットで受け取る案内が入る
import { describe, expect, it } from 'vitest';
import type { EventConfig } from './event';
import { emptySiteSettings } from './event-site';
import { deriveSetupStatus, type SetupCounts } from './event-setup-status';

const ZERO_COUNTS: SetupCounts = {
  exhibitors: 0,
  coupons: 0,
  activeCoupons: 0,
  scheduleEntries: 0,
  publishedSitePages: 0,
  pushDrafts: 0,
  pushScheduled: 0,
};

function fakeEvent(overrides: Partial<EventConfig> = {}): EventConfig {
  return {
    id: 'evt-1',
    name: '飯能神社',
    startDate: '2026-12-31',
    endDate: '2027-01-10',
    endDateUndecided: false,
    bandDisplayName: null,
    omikujiEnabled: true,
    gachaEnabled: false,
    gachaPrizes: [],
    adsEnabled: false,
    adsSlots: 3,
    adsPrice: null,
    adsApplicationEnabled: false,
    couponSettings: { enabled: true, mode: 'immediate' },
    siteEnabled: false,
    siteSettings: emptySiteSettings(),
    status: 'live',
    ...overrides,
  } as EventConfig;
}

function itemByKey(
  status: ReturnType<typeof deriveSetupStatus>,
  key: string,
) {
  const item = status.items.find((entry) => entry.key === key);
  if (!item) throw new Error(`item not found: ${key}`);
  return item;
}

describe('deriveSetupStatus', () => {
  it('空のイベントでは必須項目が未完了になり、next は最初の必須未完了', () => {
    const status = deriveSetupStatus(fakeEvent(), ZERO_COUNTS, 'https://example.com');
    expect(itemByKey(status, 'name').status).toBe('done');
    expect(itemByKey(status, 'venue').status).toBe('missing');
    expect(itemByKey(status, 'topImage').status).toBe('missing');
    expect(status.next?.key).toBe('venue');
    expect(status.progress.requiredDone).toBe(2); // name + period
    expect(status.links.visitor).toBe('https://example.com/e/evt-1');
    expect(status.links.console).toBe('https://example.com/event-admin?edit=evt-1');
  });

  it('実データがそろうと完了になる（住所・説明・画像・クーポン）', () => {
    const settings = emptySiteSettings();
    settings.mapAddress = '埼玉県飯能市';
    settings.topBlocks = [
      { type: 'heading-text', level: 2, heading: '初詣のご案内', text: '本文' },
    ];
    settings.topVisual = { mode: 'single', images: ['https://example.com/hero.jpg'] };
    settings.notices = [{ date: '2026-12-31', text: 'お知らせ' }];
    const status = deriveSetupStatus(
      fakeEvent({ siteSettings: settings, siteEnabled: true }),
      { ...ZERO_COUNTS, exhibitors: 2, coupons: 1, activeCoupons: 1, scheduleEntries: 3 },
      'https://example.com/',
    );
    expect(itemByKey(status, 'venue').status).toBe('done');
    expect(itemByKey(status, 'description').status).toBe('done');
    expect(itemByKey(status, 'topImage').status).toBe('done');
    expect(itemByKey(status, 'coupons').status).toBe('done');
    expect(itemByKey(status, 'site').status).toBe('done');
    expect(status.next?.key).toBe('ads'); // 必須は完了、任意の未完了へ進む
  });

  it('画像項目は via=image で、チャットで画像を受け取る案内が入る', () => {
    const status = deriveSetupStatus(fakeEvent(), ZERO_COUNTS, 'https://example.com');
    const topImage = itemByKey(status, 'topImage');
    expect(topImage.via).toBe('image');
    expect(topImage.hint).toContain('チャットに送ってください');
    expect(topImage.hint).toContain('アップロード');
  });

  it('ガチャは有効な等位が無いと未完了扱い（おみくじもオフの場合）', () => {
    const status = deriveSetupStatus(
      fakeEvent({
        omikujiEnabled: false,
        gachaEnabled: true,
        gachaPrizes: [{ rank: 1, name: '', probability: 10, stock: null }],
      }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(status, 'omikujiGacha').status).toBe('missing');
    const done = deriveSetupStatus(
      fakeEvent({
        omikujiEnabled: false,
        gachaEnabled: true,
        gachaPrizes: [{ rank: 1, name: '景品', probability: 10, stock: null }],
      }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(done, 'omikujiGacha').status).toBe('done');
  });

  it('広告は有効化と料金設定の両方がそろって完了', () => {
    const noPrice = deriveSetupStatus(
      fakeEvent({ adsEnabled: true, adsPrice: null }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(noPrice, 'ads').status).toBe('missing');
    const priced = deriveSetupStatus(
      fakeEvent({ adsEnabled: true, adsPrice: 10000 }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(priced, 'ads').status).toBe('done');
  });

  it('特設サイト作成の項目（サイト名・説明ページ・受け入れ・独自ドメイン）が導かれる', () => {
    const status = deriveSetupStatus(fakeEvent(), ZERO_COUNTS, 'https://example.com');
    expect(itemByKey(status, 'siteName').status).toBe('missing');
    expect(itemByKey(status, 'sitePages').status).toBe('missing');
    expect(itemByKey(status, 'acceptance').via).toBe('console');
    const domain = itemByKey(status, 'customDomain');
    expect(domain.status).toBe('missing');
    expect(domain.hint).toContain('申し込み');
    const settings = emptySiteSettings();
    settings.customDomain = { hostname: 'hatsumode.example.jp', status: 'active' };
    const done = deriveSetupStatus(
      fakeEvent({
        siteSettings: settings,
        bandDisplayName: '飯能神社 初詣',
        adsApplicationEnabled: true,
      }),
      { ...ZERO_COUNTS, publishedSitePages: 2 },
      'https://example.com',
    );
    expect(itemByKey(done, 'siteName').status).toBe('done');
    expect(itemByKey(done, 'sitePages').status).toBe('done');
    expect(itemByKey(done, 'acceptance').status).toBe('done');
    expect(itemByKey(done, 'customDomain').status).toBe('done');
  });

  it('全項目完了なら next は null', () => {
    const settings = emptySiteSettings();
    settings.mapAddress = '住所';
    settings.topBlocks = [{ type: 'text', text: '説明' }];
    settings.topVisual = { mode: 'single', images: ['https://example.com/a.jpg'] };
    settings.notices = [{ date: '2027-01-01', text: 'お知らせ' }];
    settings.customDomain = { hostname: 'hatsumode.example.jp', status: 'active' };
    const status = deriveSetupStatus(
      fakeEvent({
        siteSettings: settings,
        siteEnabled: true,
        adsEnabled: true,
        adsPrice: 0,
        adsApplicationEnabled: true,
        bandDisplayName: '飯能神社 初詣',
      }),
      {
        exhibitors: 1,
        coupons: 1,
        activeCoupons: 1,
        scheduleEntries: 1,
        publishedSitePages: 1,
        pushDrafts: 1,
        pushScheduled: 0,
      },
      'https://example.com',
    );
    expect(status.next).toBeNull();
    expect(status.progress.done).toBe(status.progress.total);
  });
});
