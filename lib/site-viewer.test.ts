import { describe, expect, it } from 'vitest';
import { specialSiteUrl } from './site-viewer';

describe('specialSiteUrl', () => {
  it('本家の特設サイト URL を返す', () => {
    expect(specialSiteUrl('S4G1nGh3lnmlgJEPC3W2')).toBe(
      'https://push-taro.com/hatsumode/site/S4G1nGh3lnmlgJEPC3W2',
    );
  });
});
