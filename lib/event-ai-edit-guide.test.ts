// lib/event-ai-edit-guide.test.ts
// AI編集の接続ガイド／接続メッセージの組み立て関数のテスト。
import { describe, expect, it } from 'vitest';
import {
  aiEditEndpoints,
  buildAiConnectUrl,
  buildAiConnectionMessage,
  buildAiEditGuide,
  buildExhibitorAiConnectionMessage,
} from './event-ai-edit-guide';

describe('buildAiConnectionMessage（AIへの接続メッセージ）', () => {
  it('ガイドURL・実ID入りベースURL・ID・キー・setup-status・ガイド付きセットアップが1つの文に入る', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com/',
      eventId: 'evt-1',
      key: 'ai-key-123',
    });
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain('- イベントID: evt-1');
    expect(message).toContain(
      '- APIのベースURL: https://example.com/api/ai/v1/events/evt-1',
    );
    expect(message).toContain(
      'https://example.com/api/ai/v1/events/evt-1/setup-status',
    );
    expect(message).toContain('- AI編集キー: ai-key-123');
    expect(message).toContain('- 認証ヘッダ: X-AI-Key: ai-key-123');
    expect(message).toContain('まずセットアップ状況（GET ');
    expect(message).toContain('ガイド付きセットアップ');
    expect(message).toContain('質問に答えることと画像を渡すことだけ');
  });

  it('出店者・広告主の接続メッセージにもガイドURL・ID・ベースURL・キーが入る', () => {
    const message = buildExhibitorAiConnectionMessage({
      origin: 'https://example.com/',
      kind: 'advertiser',
      key: 'shop-key-456',
      eventId: 'evt-1',
      exhibitorId: 'exh-9',
    });
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain('- イベントID: evt-1');
    expect(message).toContain('- 広告主ID: exh-9');
    expect(message).toContain(
      '- APIのベースURL（最初のアクセス先）: https://example.com/api/ai/v1/me',
    );
    expect(message).toContain('- 自分専用キー: shop-key-456');
    expect(message).toContain('- 認証ヘッダ: X-AI-Key: shop-key-456');
    expect(message).toContain('まず最初のアクセス先（GET ');
    expect(message).toContain('ページ作りの進め方（基本形）');
  });

  it('キーが無い場合はプレースホルダになり、平文は入らない', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: null,
    });
    expect(message).toContain('＜管理画面で発行したAI編集キー＞');
  });

  it('イベントIDはURLエンコードされる', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'a/b',
      key: 'k',
    });
    expect(message).toContain('/api/ai/v1/events/a%2Fb');
  });
});

describe('buildAiEditGuide（接続ガイド本文）', () => {
  it('ガイド自体にはキーを載せない', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('AI編集');
    expect(guide).toContain('X-AI-Key');
    expect(guide).not.toContain('ai-key-123');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.summary).toBe(
      'https://example.com/api/ai/v1/events/evt-1',
    );
  });

  it('ガイド付きセットアップの章があり、画像の受け渡しまで書かれている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.setupStatus).toBe(
      'https://example.com/api/ai/v1/events/evt-1/setup-status',
    );
    expect(guide).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(guide).toContain('/setup-status');
    expect(guide).toContain('質問に答えること');
    expect(guide).toContain('画像を渡すこと');
    expect(guide).toContain('このチャットに送ってください');
    expect(guide).toContain('残りは');
    expect(guide).toContain('コンシェルジュ');
    expect(guide).toContain('この案でどうですか');
    expect(guide).toContain('特設サイトづくりも同じ進め方');
    expect(guide).toContain('申し込み');
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: 'k',
    });
    expect(message).toContain('/setup-status');
    expect(message).toContain('ガイド付きセットアップ');
  });

  it('画像アップロードの案内が主催者・出店者の両方の章に入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.images).toBe(
      'https://example.com/api/ai/v1/events/evt-1/images',
    );
    // 主催者章: エンドポイント表と、multipart・上限・差し替え手順
    expect(guide).toContain(
      'POST https://example.com/api/ai/v1/events/%7BeventId%7D/images',
    );
    expect(guide).toContain('multipart/form-data');
    expect(guide).toContain('1枚5MBまで');
    expect(guide).toContain('これをヒーロー画像にしたい');
    // クーポンの画像はアップロードして返った URL を設定する案内になっている
    expect(guide).toContain('返った URL を `imageUrl` に設定してください');
    expect(guide).not.toContain('AI からは既存の URL を設定するだけにしてください');
    // 出店者章: 自分専用キーのアップロード先
    expect(guide).toContain('POST https://example.com/api/ai/v1/me/images');
    // クーポンの画像も、アップロードして返った URL を設定する案内になっている
    expect(guide).toContain('自分のクーポンの `imageUrl`');
  });

  it('出店者章でクーポンが自分専用キーでも扱える案内になっている', () => {
    const guide = buildAiEditGuide('https://example.com');
    // できることの表に自分のクーポンの取得・作成・変更・削除が入っている
    expect(guide).toContain('自分のクーポンの取得・作成');
    expect(guide).toContain('自分のクーポンの変更・削除');
    expect(guide).toContain(
      'GET / POST https://example.com/api/ai/v1/me/coupons',
    );
    expect(guide).toContain(
      'PUT / DELETE https://example.com/api/ai/v1/me/coupons/{couponId}',
    );
    // 作成前に内容を提示して確認を取るルール
    expect(guide).toContain(
      'クーポンを作る前に、内容（タイトル・説明・画像）を出店者・広告主に提示して、確認を取ってから作成してください',
    );
    // 投稿方式（そのまま公開／認証オン／課金・全体オフ）で公開のされ方が変わる説明
    expect(guide).toContain('公開のされ方はイベントのクーポン設定で決まります');
    expect(guide).toContain('主催者の認証待ちになり、認証されるまで参拝者には表示されません');
    expect(guide).toContain('未入金のお店も作成できますが、入金確認と主催者の認証が済むまで公開されません');
    // 削除は明示的な承認がある場合だけ・取得記録があるものは削除できない決め
    expect(guide).toContain('出店者・広告主が明示的に承認した場合だけ実行してください');
    // 旧来の「クーポンはこのキーでは扱いません」は残っていない
    expect(guide).not.toContain('クーポンはこのキーでは扱いません');
  });

  it('LP風ページのスロット仕様が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    // スロット表と必須・任意の区別
    expect(guide).toContain('LP風ページのスロット（lpPage）');
    expect(guide).toContain('shop.menuItems[]');
    expect(guide).toContain('advertiser.benefits[]');
    expect(guide).toContain('advertiser.plans[]');
    expect(guide).toContain('必須（価格つき1件以上）');
    // 不足は本人に質問して埋める・推測で作らない決め
    expect(guide).toContain('不足は本人に質問して埋める');
    expect(guide).toContain('推測で作らず');
    expect(guide).toContain('lpMissing');
    // クーポンの価格表示の標準（元価格・期間・条件）
    expect(guide).toContain('元価格・有効期間・条件');
    // 空の任意スロットは自動で非表示
    expect(guide).toContain('空の任意スロットは自動で非表示');
    // 主催者章にも lpPage / pageStyle の案内がある
    expect(guide).toContain('LP風ページのスロット `lpPage`');
  });

  it('サイトの色（colors）の案内が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('colors');
    expect(guide).toContain('registerButton');
    expect(guide).toContain('pageBackground');
    expect(guide).toContain('themeBox');
    expect(guide).toContain('chatBox');
    expect(guide).toContain('couponButton');
    // ベースカラーだけを指定し、濃淡は自動計算という決め
    expect(guide).toContain('自動で計算されます');
    // 主催者の指示があるときだけ変える決め
    expect(guide).toContain('主催者から指示があったときだけ変更してください');
  });

  it('参拝者トップの表示名（bandDisplayName）の案内が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('bandDisplayName');
    // 一番上はイベント名、帯は表示名（未設定ならイベント名）という見え方
    expect(guide).toContain('一番上にはイベント名が出て、その下の帯には「表示名」が出ます');
    // 主催者が同意したら変更してよい、という提案のしかた
    expect(guide).toContain('表示名を変更しますか');
  });

  it('色のリクエスト（colorRequest）の案内が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('colorRequest');
    expect(guide).toContain('AIに伝える');
    // 色の変更を頼まれたら、まず colorRequest を確認してその色を使う決め
    expect(guide).toContain('colorRequest` を確認し、入っていればその色を使ってください');
  });

  it('イベントIDはキーからの発見で得る案内になっている', () => {
    const guide = buildAiEditGuide('https://example.com');
    // 発見エンドポイント（eventId 不要）が接続手順の入口になっている
    expect(guide).toContain('GET https://example.com/api/ai/v1/events');
    // 主催者にイベントIDを確認させる案内は残っていない
    expect(guide).not.toContain('主催者に確認してください');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.events).toBe('https://example.com/api/ai/v1/events');
  });

  it('即時送信と削除の案内と、確認カードのルールが入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.pushSend).toBe(
      'https://example.com/api/ai/v1/events/evt-1/push/send',
    );
    // 即時送信のエンドポイントが表とプッシュの説明に入っている
    // （ガイド本文の {eventId} は URL エンコードされて出る）
    expect(guide).toContain(
      'POST https://example.com/api/ai/v1/events/%7BeventId%7D/push/send',
    );
    // 削除が各対象でできることが表に入っている
    expect(guide).toContain('お知らせの変更・削除');
    expect(guide).toContain('行事の変更・削除');
    expect(guide).toContain('説明ページの取得・変更・削除');
    expect(guide).toContain('クーポンの変更・公開/非公開・削除');
    // 確認カード＋明示的な承認のルール（推測の承認で実行しない）
    expect(guide).toContain('確認カードとして主催者に提示し');
    expect(guide).toContain('主催者が明示的に承認');
    expect(guide).toContain('主催者の承認を推測して実行してはいけません');
    // 取得記録があるクーポンは削除できない決め
    expect(guide).toContain('参拝者の取得記録が残っているクーポンは削除できません');
    // クーポン画像（imageUrl）の付け方・外し方が入っている
    expect(guide).toContain('クーポンには画像を1枚付けられます');
    expect(guide).toContain('`imageUrl`');
    // 契約・オプションはAIでは扱わない明記
    expect(guide).toContain('契約とオプション');
    expect(guide).toContain('AIでは扱いません');
    // 旧来の「削除はできません」「即時送信はできません」は残っていない
    expect(guide).not.toContain('削除はできません');
    expect(guide).not.toContain('即時送信はできません');
  });

  it('出店者の登録・変更・削除の案内と、ログイン情報の扱いが入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.exhibitors).toBe(
      'https://example.com/api/ai/v1/events/evt-1/exhibitors',
    );
    expect(endpoints.exhibitor).toBe(
      'https://example.com/api/ai/v1/events/evt-1/exhibitors/{exhibitorId}',
    );
    // できることの表に出店者が入っている
    expect(guide).toContain('出店者の取得・登録');
    expect(guide).toContain('出店者の取得・変更・削除');
    // ログイン情報は発行時しか分からず、そのまま正確に伝える決め
    expect(guide).toContain('accessCode');
    expect(guide).toContain('そのまま正確に伝えてください');
    // 履歴がある出店者は削除できない決め
    expect(guide).toContain(
      'クーポン・店舗課金・広告の履歴がある出店者は削除できません',
    );
    // 登録も確認カード＋明示的な承認が要る決め
    expect(guide).toContain('出店者の登録は、実行前に登録内容');
    expect(guide).toContain('確認カードとして主催者に提示し');
    // 出店者まわりは「現時点では扱えません」から外れている
    expect(guide).not.toContain('出店者のアカウントまわりも現時点では扱えません');
  });

  it('広告の承認・却下・入金確認と、出店者課金（集金）の案内が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.ads).toBe(
      'https://example.com/api/ai/v1/events/evt-1/ads',
    );
    expect(endpoints.adApprove).toBe(
      'https://example.com/api/ai/v1/events/evt-1/ads/{exhibitorId}/approve',
    );
    expect(endpoints.adReject).toBe(
      'https://example.com/api/ai/v1/events/evt-1/ads/{exhibitorId}/reject',
    );
    expect(endpoints.adPayment).toBe(
      'https://example.com/api/ai/v1/events/evt-1/ads/{exhibitorId}/payment',
    );
    expect(endpoints.shopBillings).toBe(
      'https://example.com/api/ai/v1/events/evt-1/shop-billings',
    );
    expect(endpoints.shopBilling).toBe(
      'https://example.com/api/ai/v1/events/evt-1/shop-billings/{exhibitorId}',
    );
    expect(endpoints.shopBillingCancel).toBe(
      'https://example.com/api/ai/v1/events/evt-1/shop-billings/{exhibitorId}/cancel',
    );
    // できることの表に広告と集金が入っている
    expect(guide).toContain('広告の一覧（申請中・掲載中・入金状態）');
    expect(guide).toContain('広告の承認');
    expect(guide).toContain('広告の却下');
    expect(guide).toContain('広告の入金確認（手動記録）');
    expect(guide).toContain('出店者課金（集金）の状態確認');
    expect(guide).toContain('出店者課金の発行');
    expect(guide).toContain('出店者課金の解約');
    // 有料広告は承認＋入金確認の両方がそろって掲載される決め
    expect(guide).toContain('承認に加えて入金確認がそろって初めて掲載されます');
    // 初詣の集金は一括払いのみ、オプション無効なら 404 の決め
    expect(guide).toContain('初詣では一括払いのみ');
    expect(guide).toContain('無効な契約では 404 が返ります');
    // 承認・入金確認・課金の発行と解約も確認カード＋明示的な承認が要る決め
    expect(guide).toContain('広告の承認・却下・入金確認は、実行前に内容');
    expect(guide).toContain('出店者課金の発行と解約は、実行前に内容');
    expect(guide).toContain('確認カードとして主催者に提示し');
    // 発行した支払いページ URL はそのまま正確に伝える決め
    expect(guide).toContain('checkoutUrl');
    expect(guide).toContain('そのまま正確に伝えてください');
    // Stripe の準備は接続が主経路で、接続もキー登録・変更も管理画面のみ（AIでは扱わない）
    expect(guide).toContain('通常は課金管理の「Stripeを接続する」から');
    expect(guide).toContain('接続を使わない契約では、主催者自身の Stripe キー');
    expect(guide).toContain('Stripe の接続（本人確認・入金口座の登録）と、接続を使わない場合の主催者自身の Stripe キーの登録・変更も管理画面でのみ行います');
    // 残る対象外は契約とオプションだけ、という明記
    expect(guide).toContain('契約とオプション');
    expect(guide).toContain('AIでは扱いません');
    expect(guide).toContain('この2つ以外の運営操作は、このガイドの範囲で AI が行えます');
    // 旧来の「課金まわり、広告の承認も現時点では扱えません」は残っていない
    expect(guide).not.toContain('現時点では扱えません');
  });

  it('接続直後の挨拶（ほとんどAI側でできる・必要なことを伝えるだけ）の案内が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    // 接続方法のところで、つないだら主催者に挨拶する案内になっている
    expect(guide).toContain('接続できたら、まず主催者に挨拶してください');
    expect(guide).toContain('ほとんどは、このガイドの範囲でAI側から代わりに行えます');
    expect(guide).toContain('必要なことを答えてくださいね');
  });
});

describe('buildAiConnectUrl（一つのURL接続形の接続URL）', () => {
  it('origin とトークンから接続URLを組み立て、トークンはエンコードされる', () => {
    expect(buildAiConnectUrl('https://example.com/', 'abc-123')).toBe(
      'https://example.com/ai-connect/abc-123',
    );
    expect(buildAiConnectUrl('https://example.com', 'a/b')).toBe(
      'https://example.com/ai-connect/a%2Fb',
    );
  });
});

describe('連携URL形式の本文（DX-taro と同じ入口）', () => {
  it('主催者: 接続できています＋現在の状態が頭に来て、ベースURL＝連携URL・ヘッダー代替・30分注意が入る', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: 'ai-key-123',
      connectUrl: 'https://example.com/ai-connect/token-abc',
      currentState: ['イベント「森里神社」', '次に進める項目: トップ画像'],
    });
    expect(message.startsWith('接続できています。Push-taro 初詣')).toBe(true);
    expect(message.indexOf('現在の状態:')).toBeLessThan(
      message.indexOf('特設サイトづくりと編集をお願いします'),
    );
    expect(message).toContain('イベント「森里神社」');
    expect(message).toContain(
      '- APIベースURL: https://example.com/ai-connect/token-abc',
    );
    expect(message).toContain('認証ヘッダーは不要です');
    expect(message).toContain(
      'GET https://example.com/ai-connect/token-abc/setup-status',
    );
    expect(message).toContain('https://example.com/ai-connect/token-abc/summary');
    expect(message).toContain(
      'APIベースURL https://example.com/api/ai/v1/events/evt-1 に認証ヘッダー X-AI-Key: ai-key-123',
    );
    expect(message).toContain('最初に開いてから30分以内なら何度でも開けます');
    expect(message).toContain('https://example.com/ai-edit-guide');
  });

  it('出店者・広告主: /me が最初の一手で、ヘッダー代替と30分注意が入る', () => {
    const message = buildExhibitorAiConnectionMessage({
      origin: 'https://example.com',
      kind: 'advertiser',
      key: 'shop-key-456',
      eventId: 'evt-1',
      exhibitorId: 'exh-9',
      connectUrl: 'https://example.com/ai-connect/token-xyz',
      currentState: ['広告主として接続しています（イベントID: evt-1）'],
    });
    expect(message.startsWith('接続できています。Push-taro 初詣')).toBe(true);
    expect(message).toContain('- 広告主ID: exh-9');
    expect(message).toContain(
      '- APIベースURL: https://example.com/ai-connect/token-xyz',
    );
    expect(message).toContain(
      'GET https://example.com/ai-connect/token-xyz/me',
    );
    expect(message).toContain(
      'https://example.com/api/ai/v1/me に認証ヘッダー X-AI-Key: shop-key-456',
    );
    expect(message).toContain('最初に開いてから30分以内なら何度でも開けます');
  });

  it('ガイドの接続方法が2形式（連携URL形式が基本）になっている', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('連携URL形式（基本）');
    expect(guide).toContain('認証ヘッダーは不要です（URL自体が鍵です）');
    expect(guide).toContain('最初に開いてから30分以内なら何度でも開けます');
    expect(guide).toContain('AI連携URLを発行する');
  });
});
