// lib/event-social-instructions.ts
// SNS 投稿キューの進め方（指示文）を組み立てる純粋関数。
//
// この指示文は管理画面には一切表示しない（2026-12-05 決定:
// プロンプトは表に出さない）。キュー確認 API のレスポンスに含めて
// サーバー側でだけ返し、接続した AI が裏で読み込む。
// 案内文には次を含める:
// - キュー確認 API の URL と、キーの渡し方（ヘッダ X-Queue-Key、
//   または AI編集キーの X-AI-Key）
// - 投稿先の振り分け（すべて Threads、Instagram は画像付きのみ）
// - 確認フィルター（フィルターに触れるものは主催者の確認に回す）
// - 朝・昼・夜に定期的に確認すること
// - 投稿したら完了 API を呼ぶこと
// キー（平文）はここには差し込まない（接続した AI は自分のキーを
// 持っている）。key 引数は互換のため残し、常にプレースホルダで示す。

export interface SocialQueueEndpoints {
  /** キュー確認 API（GET） */
  queueUrl: string;
  /** 完了 API の URL テンプレート（{postId} を含む） */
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
 * key は常にプレースホルダにする（平文はここに差し込まない）。
 * filters は確認フィルター（主催者の確認に回す条件）の一覧。
 */
export function buildSocialQueueInstructions(input: {
  endpoints: SocialQueueEndpoints;
  key: string | null;
  filters: readonly string[];
}): string {
  const keyPart = input.key ?? '＜あなたが持っているキー＞';
  const filterLines =
    input.filters.length > 0
      ? input.filters.map((filter) => `- ${filter}`).join('\n')
      : '（設定されていません。すべてそのまま投稿してください）';
  return [
    '',
    '',
    '私のイベントの「SNS AI連携」を確認して、たまっている投稿を Threads / Instagram に投稿してください。',
    'このキューには、特設サイトの「お題」に参拝者が投稿した内容が自動で入っています。',
    '',
    '■ 確認のしかた',
    `次のURLに、ヘッダ「X-Queue-Key: ${keyPart}」を付けて GET リクエストを送ると、投稿待ちの一覧（JSON）が返ります。AI編集キーで接続している場合は、ヘッダ「X-AI-Key: ${keyPart}」でも同じように確認できます。`,
    input.endpoints.queueUrl,
    '一覧の各要素には、投稿ID（id）、本文（text）、写真のURL（photoUrls）、投稿先（destinations）が入っています。古い順に並んでいます。レスポンスには確認フィルター（filters）も入っています。',
    '',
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
    '1件投稿するごとに、次のURLの {postId} を投稿IDに置き換えて POST してください。本文（JSON）には、投稿のURLが分かれば { "postedUrl": "投稿のURL" } を入れてください（無ければ空で構いません）。',
    input.endpoints.postedUrlTemplate,
    'すでに投稿済みのものに再度呼んでも問題ありません。',
    '',
    '■ 定期確認のお願い',
    'この確認と投稿を、毎日 朝・昼・夜の3回（目安: 9時ごろ・13時ごろ・20時ごろ）、定期実行で回してください。投稿待ちが無いときは何もしないでください。',
    '',
    '■ 注意',
    'キーは他人に教えないでください。キーが漏れた可能性がある場合は、主催者が管理画面からキーを失効して新しいキーを発行するので、そのときは新しいキーを渡してもらってください。',
    'キュー確認でエラー（401）になった場合は、キーが失効している可能性があります。その場合は主催者に知らせてください。',
  ].join('\n');
}
