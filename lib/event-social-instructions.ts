// lib/event-social-instructions.ts
// SNS 投稿キューの進め方（指示文）を組み立てる純粋関数。
//
// 2026-12-25 石井さん指定で、SNS AI連携もAI連携と同じURL発行の形にし、
// 案内は管理画面ではなく連携URL（/ai-connect/{token}）の本文へ移した。
// 連携URL自体がAPIベースURLで、続きにパス（/queue 等）を付けて叩く
// （認証ヘッダー不要）。ヘッダー形式（X-Queue-Key）は代替として本文に
// 併記する。AI編集キー（X-AI-Key）でもキュー確認ができることは
// 従来どおり残す（接続の一本化、2026-12-05）。
// Instagram への実際の投稿ができるのは Muse だけ（他のAIでは投稿
// できない）ことを、本文で明記する。
//
// この指示文は管理画面には一切表示しない（2026-12-05 決定:
// プロンプトは表に出さない）。連携URL本文と、キュー確認 API の
// レスポンス（instructions）に含めてサーバー側でだけ返す。
// 案内文には次を含める:
// - 接続できていることと現在の状態（連携URL本文の頭）
// - キュー確認のしかた（連携URLの続きパス／ヘッダー形式の代替）
// - 投稿先の振り分け（すべて Threads、Instagram は画像付きのみ）
// - 確認フィルター（フィルターに触れるものは主催者の確認に回す）
// - 朝・昼・夜に定期的に確認すること
// - 投稿したら完了 API を呼ぶこと

export interface SocialQueueEndpoints {
  /** キュー確認 API（GET、ヘッダー形式） */
  queueUrl: string;
  /** 完了 API の URL テンプレート（{postId} を含む、ヘッダー形式） */
  postedUrlTemplate: string;
}

/** origin とイベントIDから Muse 用 API の URL 群を組み立てる。 */
export function socialQueueEndpoints(
  origin: string,
  eventId: string,
): SocialQueueEndpoints {
  const base = `${origin.replace(/\/+$/, '')}/api/events/${encodeURIComponent(eventId)}`;
  return {
    queueUrl: `${base}/social-queue`,
    postedUrlTemplate: `${base}/social-queue/{postId}/posted`,
  };
}

/**
 * 接続した AI 向けの指示文を組み立てる（純粋関数）。
 *
 * connectUrl がある場合は連携URL本文の形（接続確認＋現在の状態を頭に
 * 置き、連携URL自体をAPIベースURLとして案内する）。key は本文表示
 * 猶予内だけ渡る代替（ヘッダー形式）用で、無ければその案内は出さない。
 *
 * connectUrl が無い場合はキュー確認 API のレスポンス用で、キー平文は
 * 差し込まない（接続した AI は自分のキーを持っているため、常に
 * プレースホルダで示す）。
 *
 * filters は確認フィルター（主催者の確認に回す条件）の一覧。
 * currentState は本文頭の現在の状態（投稿待ち件数など）。
 */
export function buildSocialQueueInstructions(input: {
  endpoints: SocialQueueEndpoints;
  connectUrl?: string | null;
  key?: string | null;
  filters?: readonly string[];
  currentState?: string[];
}): string {
  const filters = input.filters ?? [];
  const filterLines =
    filters.length > 0
      ? filters.map((filter) => `- ${filter}`).join('\n')
      : '（設定されていません。すべてそのまま投稿してください）';
  const connectUrl = input.connectUrl?.replace(/\/+$/, '') || null;

  const lines: string[] = [];
  if (connectUrl) {
    lines.push(
      '接続できています。Push-taro 初詣 SNS AI連携につながりました。',
    );
    if (input.currentState && input.currentState.length > 0) {
      lines.push(
        '',
        '現在の状態:',
        ...input.currentState.map((line) => `- ${line}`),
      );
    }
    lines.push('');
  } else {
    lines.push('', '');
  }

  lines.push(
    '私のイベントの「SNS AI連携」を確認して、たまっている投稿を Threads / Instagram に投稿してください。',
    'このキューには、特設サイトの「お題」に参拝者が投稿した内容が自動で入っています。',
    'Instagramへの実際の投稿ができるのは Muse だけです。他のAIでは投稿できないため、この連携は Muse で行ってください。',
    '',
  );

  if (connectUrl) {
    lines.push(
      '■ 接続情報',
      `- APIベースURL: ${connectUrl}`,
      '- 認証: URL自体が鍵です。認証ヘッダーは不要です。',
      `- まず GET ${connectUrl}/queue を叩いて、投稿待ちの一覧（JSON）を確認してください。`,
      '一覧の各要素には、投稿ID（id）、本文（text）、写真のURL（photoUrls）、投稿先（destinations）が入っています。古い順に並んでいます。レスポンスには確認フィルター（filters）も入っています。',
      'イベントIDやURLを推測したり組み立て直したりせず、このベースURLをそのまま使ってください。',
      '',
    );
  } else {
    const keyPart = input.key ?? '＜あなたが持っているキー＞';
    lines.push(
      '■ 確認のしかた',
      `次のURLに、ヘッダ「X-Queue-Key: ${keyPart}」を付けて GET リクエストを送ると、投稿待ちの一覧（JSON）が返ります。AI編集キーで接続している場合は、ヘッダ「X-AI-Key: ${keyPart}」でも同じように確認できます。`,
      input.endpoints.queueUrl,
      '一覧の各要素には、投稿ID（id）、本文（text）、写真のURL（photoUrls）、投稿先（destinations）が入っています。古い順に並んでいます。レスポンスには確認フィルター（filters）も入っています。',
      '',
    );
  }

  lines.push(
    '■ 投稿先の振り分け',
    '投稿先は各要素の destinations のとおりにしてください。ルールは「すべて Threads に出す。Instagram に出すのは画像付きのものだけ」で、destinations はそのルールで計算済みです。',
    '',
    '■ 確認に回すもの（投稿しないもの）',
    '次の条件（確認フィルター）に触れる投稿は、投稿せずに私の確認に回してください（何もせず、次回の確認でも残しておいてください）。',
    filterLines,
    '',
    '■ 投稿のしかた',
    '確認フィルターに触れない投稿待ちは、古いものから順に投稿してください。本文は text をそのまま使い、写真は photoUrls の画像を使ってください。',
    '',
    '■ 投稿できたら（完了の報告）',
  );

  if (connectUrl) {
    lines.push(
      `1件投稿するごとに POST ${connectUrl}/queue/{postId}/posted を叩いてください（{postId} は投稿IDに置き換え）。本文（JSON）には、投稿のURLが分かれば { "postedUrl": "投稿のURL" } を入れてください（無ければ空で構いません）。`,
    );
  } else {
    lines.push(
      '1件投稿するごとに、次のURLの {postId} を投稿IDに置き換えて POST してください。本文（JSON）には、投稿のURLが分かれば { "postedUrl": "投稿のURL" } を入れてください（無ければ空で構いません）。',
      input.endpoints.postedUrlTemplate,
    );
  }

  lines.push(
    'すでに投稿済みのものに再度呼んでも問題ありません。',
    '',
    '■ 定期確認のお願い',
    'この確認と投稿を、毎日 朝・昼・夜の3回（目安: 9時ごろ・13時ごろ・20時ごろ）、定期実行で回してください。投稿待ちが無いときは何もしないでください。',
  );

  if (connectUrl && input.key) {
    lines.push(
      '',
      '■ 代わりの接続方法（ヘッダー形式）',
      `次のURLに、ヘッダ「X-Queue-Key: ${input.key}」を付けて GET しても同じ一覧が返ります。AI編集キーで接続している場合は、ヘッダ「X-AI-Key: ＜AI編集キー＞」でも同じように確認できます。`,
      input.endpoints.queueUrl,
      '完了報告は次のURLの {postId} を投稿IDに置き換えて、同じヘッダーで POST してください。',
      input.endpoints.postedUrlTemplate,
    );
  }

  if (connectUrl) {
    lines.push(
      '',
      '■ 注意',
      'この連携URLは鍵そのものです。他の人に渡さないでください。本文は最初に開いてから30分以内なら何度でも開けます。30分を過ぎると本文は表示されなくなりますが、ベースURLでの接続はキーが失効するまで使えます。ベースURLはこの会話の中で保持してください。',
      '連携URLが使えなくなった場合（404）は、キーが失効している可能性があります。その場合は私に知らせてください。管理画面（SNS AI連携）で新しい連携URLを発行して渡し直します。',
      '',
    );
  } else {
    lines.push(
      '',
      '■ 注意',
      'キーは他人に教えないでください。キーが漏れた可能性がある場合は、主催者が管理画面からキーを失効して新しい連携URLを発行するので、そのときは新しい連携URLを渡してもらってください。',
      'キュー確認でエラー（401）になった場合は、キーが失効している可能性があります。その場合は主催者に知らせてください。',
    );
  }

  return lines.join('\n');
}
