// @vitest-environment jsdom
// 広告から広告主ページへ行けることのテスト（2026-12-12 指摘:
// 「広告見たけど。ここから広告主のページいかないね」）。
// 広告ページには「広告主ページを見る」ボタン、広告カードでは
// 広告主名が広告主ページへ、画像とタイトルが広告ページへ行く。
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdPageView from './AdPageView';
import { AdCard, type PublicAd } from './AdsPublic';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const ad: PublicAd = {
  exhibitorId: 'adv-1',
  advertiserName: 'amazing.',
  kind: 'advertiser',
  imageUrl: 'https://example.com/ad.jpg',
  title: 'Push-taro 初詣',
  text: '広告本文',
  linkUrl: 'https://push-taro.com',
  coupon: null,
};

async function render(node: React.ReactNode): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  return container;
}

describe('広告から広告主ページへの導線', () => {
  it('広告ページに広告主ページへのボタンがある', async () => {
    const el = await render(
      <AdPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能神社"
        ad={ad}
        loading={false}
      />,
    );
    const links = Array.from(el.querySelectorAll('a'));
    const toAdvertiser = links.filter(
      (a) => a.getAttribute('href') === '/e/event-1/advertisers/adv-1',
    );
    expect(toAdvertiser.length).toBeGreaterThan(0);
    expect(
      toAdvertiser.some((a) => a.textContent?.includes('広告主ページを見る')),
    ).toBe(true);
    // 公式リンク（外部）も残る
    expect(
      links.some((a) => a.getAttribute('href') === 'https://push-taro.com'),
    ).toBe(true);
  });

  it('広告カードの広告主名は広告主ページへ、画像は広告ページへ行く', async () => {
    const el = await render(<AdCard eventId="event-1" ad={ad} locale="ja" />);
    const links = Array.from(el.querySelectorAll('a'));
    expect(
      links.some(
        (a) =>
          a.getAttribute('href') === '/e/event-1/advertisers/adv-1' &&
          a.textContent?.includes('amazing.'),
      ),
    ).toBe(true);
    expect(
      links.some(
        (a) =>
          a.getAttribute('href') === '/e/event-1/ads/adv-1' &&
          a.querySelector('img') !== null,
      ),
    ).toBe(true);
  });
});
