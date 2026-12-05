// lib/external-return.test.ts
// 特設サイトからチャット画面に入った来訪者の「戻り先」記録の回帰テスト。
// 守ること: 入口が外部オリジンのときだけ戻り先を記録し、戻るリンクは
// 入口画面でのみ外部を指す（アプリ内を遷移した先では従来の戻り先）。
import { describe, it, expect } from 'vitest';
import {
  parseExternalReturn,
  parseStoredExternalReturn,
  resolveBackHref,
  type ExternalReturn,
} from './external-return';

const OWN = 'https://push-taro-hatsumode--push-taro-hatsumode.asia-east1.hosted.app';

describe('parseExternalReturn', () => {
  it('外部オリジン（特設サイト）の URL はそのまま返す', () => {
    expect(
      parseExternalReturn('https://push-taro.com/hatsumode/site/ev1', OWN),
    ).toBe('https://push-taro.com/hatsumode/site/ev1');
  });

  it('同一オリジンの referrer は外部扱いしない（アプリ内遷移）', () => {
    expect(parseExternalReturn(`${OWN}/e/ev1`, OWN)).toBeNull();
  });

  it('空・null・不正な値は null', () => {
    expect(parseExternalReturn('', OWN)).toBeNull();
    expect(parseExternalReturn(null, OWN)).toBeNull();
    expect(parseExternalReturn(undefined, OWN)).toBeNull();
    expect(parseExternalReturn('not a url', OWN)).toBeNull();
  });

  it('http(s) 以外のスキームは受け付けない', () => {
    expect(parseExternalReturn('javascript:alert(1)', OWN)).toBeNull();
    expect(parseExternalReturn('data:text/html;base64,x', OWN)).toBeNull();
  });
});

describe('parseStoredExternalReturn', () => {
  it('正しい形の保存値を取り出す', () => {
    const raw = JSON.stringify({
      url: 'https://push-taro.com/hatsumode/site/ev1',
      entryPath: '/e/ev1/chat',
    });
    expect(parseStoredExternalReturn(raw)).toEqual({
      url: 'https://push-taro.com/hatsumode/site/ev1',
      entryPath: '/e/ev1/chat',
    });
  });

  it('壊れた保存値は null', () => {
    expect(parseStoredExternalReturn(null)).toBeNull();
    expect(parseStoredExternalReturn('{broken')).toBeNull();
    expect(parseStoredExternalReturn('{"url":1}')).toBeNull();
  });
});

describe('resolveBackHref', () => {
  const stored: ExternalReturn = {
    url: 'https://push-taro.com/hatsumode/site/ev1',
    entryPath: '/e/ev1/chat',
  };

  it('入口画面では外部の戻り先を返す', () => {
    expect(resolveBackHref(stored, '/e/ev1/chat', '/e/ev1')).toBe(
      'https://push-taro.com/hatsumode/site/ev1',
    );
  });

  it('アプリ内で遷移した先の画面では従来の戻り先を返す', () => {
    expect(
      resolveBackHref(stored, '/e/ev1/chat/open/site', '/e/ev1/chat'),
    ).toBe('/e/ev1/chat');
  });

  it('記録が無ければ常に従来の戻り先', () => {
    expect(resolveBackHref(null, '/e/ev1/chat', '/e/ev1')).toBe('/e/ev1');
  });

  it('別のイベントの画面では外部の戻り先を使わない', () => {
    expect(resolveBackHref(stored, '/e/ev2/chat', '/e/ev2')).toBe('/e/ev2');
  });
});
