// lib/event-ai-edit-guide.ts
// AI編集の「AI向け接続ガイド」の本文を組み立てる純粋関数。
//
// 主催者は自分の AI に「このURLを読んで接続して」と渡すだけ。
// ガイドは公開ページ（/ai-edit-guide）で text/plain の Markdown として
// 配る。キー自体は載せない（キーは主催者が別途 AI に渡す）。
// AI取説（機種別マニュアル）と同じ渡し方。

/** AI側 API のエンドポイント一覧を origin とイベントIDから組み立てる。 */
export function aiEditEndpoints(origin: string, eventId: string) {
  const root = origin.replace(/\/+$/, '');
  const base = `${root}/api/ai/v1/events/${encodeURIComponent(eventId)}`;
  return {
    /** キーだけで自分のイベントを特定する発見エンドポイント（eventId 不要）。 */
    events: `${root}/api/ai/v1/events`,
    summary: base,
    siteSettings: `${base}/site-settings`,
    notices: `${base}/notices`,
    notice: `${base}/notices/{noticeId}`,
    schedule: `${base}/schedule`,
    scheduleEntry: `${base}/schedule/{entryId}`,
    sitePages: `${base}/site-pages`,
    sitePage: `${base}/site-pages/{pageId}`,
    theme: `${base}/theme`,
    coupons: `${base}/coupons`,
    coupon: `${base}/coupons/{couponId}`,
    exhibitors: `${base}/exhibitors`,
    exhibitor: `${base}/exhibitors/{exhibitorId}`,
    ads: `${base}/ads`,
    adApprove: `${base}/ads/{exhibitorId}/approve`,
    adReject: `${base}/ads/{exhibitorId}/reject`,
    adPayment: `${base}/ads/{exhibitorId}/payment`,
    push: `${base}/push`,
    shopBillings: `${base}/shop-billings`,
    shopBilling: `${base}/shop-billings/{exhibitorId}`,
    shopBillingCancel: `${base}/shop-billings/{exhibitorId}/cancel`,
    pushSend: `${base}/push/send`,
    chatThreads: `${base}/chat/threads`,
    chatThread: `${base}/chat/threads/{threadId}`,
    chatReply: `${base}/chat/threads/{threadId}/reply`,
    socialQueue: `${root}/api/events/${encodeURIComponent(eventId)}/social-queue`,
    socialPosted: `${root}/api/events/${encodeURIComponent(eventId)}/social-queue/{postId}/posted`,
  };
}

/**
 * 接続ガイドの本文（Markdown）。
 * eventId は主催者のイベントに置き換えて使うプレースホルダ入りの
 * 汎用版。origin はこのアプリの公開オリジン。
 */
export function buildAiEditGuide(origin: string): string {
  const root = origin.replace(/\/+$/, '');
  const ep = aiEditEndpoints(root, '{eventId}');
  return `# Push-taro 初詣「AI編集」接続ガイド

このガイドは、Push-taro 初詣の主催者から編集を頼まれた AI のためのものです。
主催者の代わりに、管理画面で行う編集（特設サイトの設定・お知らせ・行事・
説明ページ・お題・クーポン・出店者の登録・変更・削除・プッシュの下書き・
予約・即時送信と、各対象の削除、広告の承認・却下・入金確認、出店者課金
（集金）の発行・解約・状態確認）を
API で行えます。即時送信と削除、お金の動く操作（広告の承認・入金確認、
課金の発行・解約）は取り消せない操作なので、下の
「必ず守る確認ルール」を必ず守ってください。

## 接続方法

- すべてのリクエストに、ヘッダ \`X-AI-Key: ＜主催者から受け取ったAI編集キー＞\` を付けてください。
- イベントIDは主催者に聞く必要はありません。まず発見エンドポイント（GET ${ep.events}）にキーのヘッダだけでアクセスすると、あなたのキーが使えるイベント（id・名前・状態・期間）が返ります。以後の URL の \`{eventId}\` には、そこで得た id を入れてください。
- リクエスト・レスポンスは JSON です（このガイドだけはテキストです）。
- イベントが分かったら、現状まとめ（GET ${ep.summary}）を取得して、イベントの状態と各コンテンツの件数、出店者の一覧を把握してから編集してください。
- 接続できたら、まず主催者に挨拶してください。設定や運営のほとんどは、このガイドの範囲でAI側から代わりに行えます。主催者には「必要なことを答えてくださいね」という形で、やりたいことを言葉で伝えてもらうだけでよいと案内してください。

## できること（エンドポイント）

| 操作 | メソッドとURL |
|---|---|
| あなたのイベントの取得（キーから特定） | GET ${ep.events} |
| イベントの現状まとめ | GET ${ep.summary} |
| サイト設定の取得・更新 | GET / PUT ${ep.siteSettings} |
| お知らせの取得・追加 | GET / POST ${ep.notices} |
| お知らせの変更・削除 | PUT / DELETE ${ep.notice} |
| 行事の取得・追加 | GET / POST ${ep.schedule} |
| 行事の変更・削除 | PUT / DELETE ${ep.scheduleEntry} |
| 説明ページの取得・作成 | GET / POST ${ep.sitePages} |
| 説明ページの取得・変更・削除 | GET / PUT / DELETE ${ep.sitePage} |
| お題の取得・変更 | GET / PUT ${ep.theme} |
| クーポンの取得・作成 | GET / POST ${ep.coupons} |
| クーポンの変更・公開/非公開・削除 | PUT / DELETE ${ep.coupon} |
| 出店者の取得・登録 | GET / POST ${ep.exhibitors} |
| 出店者の取得・変更・削除 | GET / PATCH / DELETE ${ep.exhibitor} |
| 広告の一覧（申請中・掲載中・入金状態） | GET ${ep.ads} |
| 広告の承認 | POST ${ep.adApprove} |
| 広告の却下 | POST ${ep.adReject} |
| 広告の入金確認（手動記録） | POST ${ep.adPayment} |
| プッシュの下書き・予約の取得・作成 | GET / POST ${ep.push} |
| プッシュの即時送信 | POST ${ep.pushSend} |
| 出店者課金（集金）の状態確認 | GET ${ep.shopBillings} |
| 出店者課金の発行 | POST ${ep.shopBilling} |
| 出店者課金の解約 | POST ${ep.shopBillingCancel} |
| 問い合わせチャットの返信待ち一覧 | GET ${ep.chatThreads} |
| 問い合わせチャットの発言一覧 | GET ${ep.chatThread} |
| 問い合わせチャットへの返信 | POST ${ep.chatReply} |
| SNS投稿キューの確認 | GET ${ep.socialQueue} |
| SNS投稿の完了報告 | POST ${ep.socialPosted} |

## 編集のしかた（対象ごとの注意）

- **サイト設定（site-settings）**: PUT は設定一式の置き換えです。部分だけ変えたい場合も、先に GET で現在値を取得し、変える項目以外はそのまま含めて送ってください。\`siteEnabled\` は省略すると現在値を維持します。
- **SEO設定（site-settings の \`seo\` 項目）**: 特設サイトの検索向け文面です。\`{ "title", "description", "keywords" }\` の3項目で、上限はタイトル60文字・ディスクリプション160文字・キーワード200文字です。各項目が \`null\` の場合は、イベント名・住所・開催期間から自動生成された文面が使われます（自動のままが基本です）。主催者から指定があった項目だけ文字列で送り、自動に戻したい項目は \`null\` にしてください。
- **サイトの色（site-settings の \`colors\` 項目）**: 特設サイトのエリア別の色です。\`{ "registerButton", "pageBackground", "themeBox", "chatBox", "couponButton" }\` の5キーで、各キーはそのエリアのベースカラー（#RRGGBB）です。registerButton = 「参拝者登録をする」ボタン、pageBackground = ページ全体の背景、themeBox = お題の箱、chatBox = オープンチャットの箱、couponButton = クーポンの「取得する」ボタン。**設定するのはベースカラーだけで、文字色やボタンの濃淡はベースカラーに調和するよう自動で計算されます**（文字色などを個別に指定することはできません）。各キーが \`null\` のエリアは既定の見た目になり、\`colors\` 自体を \`null\` にすると全エリアが既定に戻ります。**色は主催者から指示があったときだけ変更してください。**
- **色のリクエスト（site-settings の \`colorRequest\` 項目）**: 主催者が管理画面のカラーホイールで色を選び、「AIに伝える」を押したときに保存される色です。\`{ "hex": "#RRGGBB", "area": "theme", "updatedAt": "ISO形式の日時" }\` の形で、最新の1件だけが入ります（未送信なら \`null\`）。**主催者から色の変更を頼まれたら、まずサイト設定を取得して \`colorRequest\` を確認し、入っていればその色を使ってください。** area が \`"theme"\` のときは \`themeColor\` に、area が colors のキー（registerButton / pageBackground / themeBox / chatBox / couponButton）のときは \`colors\` のそのキーに、hex の色を設定します。適用は通常のサイト設定の更新（PUT）で行い、その際 \`colorRequest\` は消さずにそのまま含めて送ってください。
- **お知らせ（notices）**: 特設サイトに残る告知です（プッシュとは別物）。1件は \`{ "date": "2026-12-31", "text": "本文" }\` の形。最大10件・本文は120文字まで。id は並び順の番号（0始まり）で、PUT の変更と DELETE の削除に使います。削除すると後ろのお知らせの番号が繰り上がります。
- **行事（schedule）**: \`{ "title", "date": "YYYY-MM-DD", "startTime": "HH:MM", "endTime": "HH:MM"（任意）, "place", "note" }\`。PUT は送った項目だけ差し替えます。DELETE で行事を削除できます。特設サイトのタイムテーブルには、この行事予定が日付ごとにそのまま表示されます（タイムテーブル用に別途登録する必要はありません）。サイト設定の \`timetable\` 項目は旧仕様で、現在は使われていません（送ってもサイトには反映されません）。
- **説明ページ（site-pages）**: \`{ "title", "topImageUrl", "blocks", "published", "sortOrder", "introImageSide" }\`。blocks は管理画面と同じ形式（text / heading-text / image / text-image / images-row / link）です。\`introImageSide\` は特設サイトのトップ紹介セクションで画像を置く側（\`"left"\` / \`"right"\`、省略時は \`"left"\`）です。DELETE でページを削除できます。迷ったら先に GET で既存ページの形を確認してください。
- **お題（theme）**: \`{ "enabled": true/false, "title": "お題の文面" }\`。
- **クーポン（coupons）**: 作成には \`exhibitorId\` が必要です。現状まとめの \`exhibitors\` から対象の出店者を選んでください。**作成したクーポンは、その場で公開（active）になります**（下の確認ルールを守ってください）。PUT で \`active: false\` にすると非公開にできます。DELETE でクーポンを削除できます。ただし、**参拝者の取得記録が残っているクーポンは削除できません**（409 が返ります）。その場合は削除ではなく非公開化で代替してください。クーポンには画像を1枚付けられます（\`imageUrl\`、https の URL）。POST・PUT で指定でき、PUT で \`null\` を送ると画像を外します（送らなければ変更しません）。一覧・詳細のレスポンスにも \`imageUrl\` が入ります（未設定は \`null\`）。画像ファイル自体のアップロードは管理画面・出店者画面から行うものなので、AI からは既存の URL を設定するだけにしてください。
- **出店者（exhibitors）**: 登録は POST で \`{ "name", "email", "kind" }\` を送ります。kind は "shop"（出店者）か "advertiser"（広告主）で、省略時は "shop" です。登録すると、その出店者専用のログインパスワード（アクセスコード）が発行され、出店者へメールでも送られます。**レスポンスの \`login\`（email・accessCode・loginUrl）に入るログイン情報は、発行したこの時しか分かりません。主催者へ報告するときは、要約したり伏せたりせず、そのまま正確に伝えてください**（出店者への連絡は主催者が行います）。変更は PATCH で、送った項目だけが変わります。対象は名前・メールアドレス・種類と、出店者ページのプロフィール（紹介文 \`description\` は300文字まで、写真URL \`imageUrl\`、紹介セクション \`introSections\`、チャットのひとこと \`chatComment\` は60文字まで）です。\`introSections\` はお店ページのトップ画像の下に出る「画像＋文章」の組で、\`[{ "imageUrl": "https://…", "text": "…" }]\` の形で最大2段まで、各文章は300文字までです（画像だけ・文章だけの段も可）。メールアドレスを変えるとログインIDが新しいメールアドレスになります（パスワードはそのまま使えます）。削除は DELETE です。**クーポン・店舗課金・広告の履歴がある出店者は削除できません**（409 で理由が返ります）。登録と削除は下の確認ルールを守ってください。
- **広告（ads）**: GET で、広告を持つ出店者の一覧が返ります（申請中・掲載中の内容、入金状態、いま公開ページに出ているか）。広告は承認制で、広告主が保存した内容は「申請中（pending）」になり、承認されるまで掲載中の内容は変わりません。承認は POST ${ep.adApprove}、却下は POST ${ep.adReject} です（URL の \`{exhibitorId}\` は対象の出店者ID）。承認すると申請中の版が掲載版になり、広告に付いたクーポンも有効化されます。申請中の広告が無ければ 409 です。却下すると申請中の版だけが破棄され、掲載中の版は変わりません。**有料の広告は、承認に加えて入金確認がそろって初めて掲載されます。** 入金確認は POST ${ep.adPayment} に \`{ "action": "paid" | "unpaid" | "canceled", "note": "メモ（任意）" }\` を送る、主催者の手動記録です（paid = 入金を確認した、unpaid = 未入金に戻す、canceled = 掲載を終了する）。unpaid と canceled では掲載が止まり、広告クーポンも無効化されます。承認・却下・入金確認は下の確認ルールを守ってください。広告の有効化・枠数・料金の設定と、契約側の広告オプションはAIでは変更できません。
- **プッシュ（push）**: POST に \`scheduledAt\`（JST の \`YYYY-MM-DDTHH:MM\`、15分刻み・未来の時刻）を付けると予約配信になり、時刻になると自動で送信されます。付けない場合は「下書き」として保存され、送信されません。**今すぐ送る場合は POST ${ep.pushSend} に \`{ "title", "body" }\` を送ると即時送信されます**（下の確認ルールを必ず守ってください）。添付ファイルは AI からは扱えません。
- **出店者課金（shop-billings）**: 主催者が出店者から料金を集める「集金」です。**契約で集金オプションが有効な場合だけ使えます**（無効な契約では 404 が返ります）。GET で、出店者ごとの課金状態・支払い記録（直近50件）・今月と先月の入金合計・期間ごとの集計（aggregate）が返ります。発行は POST ${ep.shopBilling} に \`{ "amount": 金額（円）, "billingType": "one-time" }\` を送ります。**初詣では一括払いのみ**です（"subscription" や未指定は 400 が返ります）。発行すると Stripe の支払いページの URL（\`checkoutUrl\`）が返ります（下の確認ルールを守ってください）。既に一括払いが支払い済みの出店者や、有効なサブスクリプションがある出店者には発行できません（409）。解約は POST ${ep.shopBillingCancel} です（月額サブスクリプション用。一括払いは解約できません = 400。返金は Stripe の管理画面で行います）。支払い状態は Stripe からの通知で自動で記録されるため、AI が支払い結果を記録する操作はありません。**主催者の Stripe キー（集金設定）の登録・変更は管理画面でのみ行います（AIでは扱いません）。**

- **問い合わせチャットの自動返信（chat）**: 主催者が「AI自動返信」をオンにしている場合だけ、返信待ちの問い合わせに自動で返信できます（オフだと返信は 403 になります）。手順は、返信待ち一覧（GET chat/threads）を定期的に取得し、付いてくる context（FAQ・お知らせ・イベント情報）とサイト設定・出店者情報の範囲で答えられるものにだけ、返信（POST chat/threads/{threadId}/reply）してください。**サイトの情報に無いことは推測で答えないでください。答えられないもの・判断が要るもの（返金、個別の事情、苦情など）は返信せずに残してください**（そのまま主催者が管理画面で対応します）。返信は送信者「AI」として記録され、参拝者の画面でも AI の返信と分かるよう表示されます。お金や日時の約束など、サイトに書かれていない約束はしないでください。
- **SNS投稿キュー（social-queue）**: 特設サイトの「お題」への投稿を Threads / Instagram に出す半自動の仕組みです。AI編集キーでも確認できます（SNS専用の連携キーは不要です）。GET ${ep.socialQueue} のレスポンスには、投稿待ちの一覧・確認フィルター（filters）・進め方（instructions）が入っています。**instructions に従ってください**（フィルターに触れる投稿は投稿せず主催者の確認に残す、投稿したら完了報告 POST ${ep.socialPosted} を呼ぶ）。確認の間隔（朝・昼・夜の定期確認）は、主催者と相談して設定してください。

## 必ず守る確認ルール

1. **クーポンを作成・公開する前に、内容（出店者・タイトル・説明）を主催者に提示して、確認を取ってください。** 作成したクーポンはそのまま参拝者に公開されます。
2. **プッシュの予約をセットする前に、文面と配信時刻を主催者に提示して、確認を取ってください。** 予約は時刻になると自動で送信され、取り消しは管理画面でしかできません。
3. **プッシュの即時送信と、すべての削除（お知らせ・行事・説明ページ・クーポン・出店者）は、実行前に内容をそのまま確認カードとして主催者に提示し、主催者が明示的に承認（「送信」「削除」の意思表示）した場合だけ実行してください。** 即時送信も削除も取り消せません。**主催者の承認を推測して実行してはいけません。** 承認が得られていない段階では、送信・削除の API を呼ばないでください。確認カードには、送る文面や削除する対象の内容をそのまま全文載せてください。
4. **出店者の登録は、実行前に登録内容（名前・メールアドレス・種類）を確認カードとして主催者に提示し、主催者が明示的に承認した場合だけ実行してください。** 登録するとログイン用のパスワードが発行されます。承認を推測して実行してはいけません。
5. **広告の承認・却下・入金確認は、実行前に内容（出店者名・申請中の広告のタイトルと本文・入金の状態）を確認カードとして主催者に提示し、主催者が明示的に承認した場合だけ実行してください。** 承認すると広告が掲載され、入金確認（paid）をすると有料広告の掲載が始まります。承認を推測して実行してはいけません。
6. **出店者課金の発行と解約は、実行前に内容（出店者・金額・課金形態）を確認カードとして主催者に提示し、主催者が明示的に承認した場合だけ実行してください。** 発行すると支払いページ（Stripe Checkout）の URL が返ります。**その URL は発行したこの時しか分かりません。主催者へ報告するときは、要約したり伏せたりせず、そのまま正確に伝えてください**（出店者への連絡は主催者が行います）。支払い自体は出店者がそのページで行います（AI が支払うことはありません）。
7. **契約とオプション（契約の申込・変更・解約、料金プラン、オプションの付け外しと支払い）はAIでは扱いません。主催者の Stripe キー（集金設定）の登録・変更も管理画面でのみ行います。** この2つ以外の運営操作は、このガイドの範囲で AI が行えます。扱えないものを頼まれたら管理画面を案内してください。

## レスポンスとエラー

- 成功レスポンスには \`summary\`（変更内容の要約）が入っています。作業の報告を主催者にするときは、この要約を使ってください。
- エラーは理由が文章で返ります（\`error\` 項目）。読んで内容を直し、再送してください。同じエラーを繰り返さないでください。
- 401 の場合はキーが失効している可能性があります。再送を繰り返さず、主催者に管理画面でキーの状態を確認してもらってください。
- 429 の場合は利用回数の上限です。レスポンスの \`retryAfterSeconds\` 秒待ってから再試行してください。

## セキュリティ

- AI編集キーは他人に教えないでください。漏れた可能性がある場合は、主催者が管理画面からキーを失効して新しいキーを発行します。
- キーはこのイベントにだけ効きます。他のイベントの編集を頼まれたら、そのイベント用のキーを別途受け取ってください。
`;
}

/**
 * 主催者が自分の AI に一度だけ渡す「接続メッセージ」を組み立てる（純粋関数）。
 * アプリのベースURL・接続ガイドのURL・発行直後のキーを1つの文にまとめ、
 * 主催者はこれをそのまま AI に貼るだけでよい（別途プロンプトを書いたり、
 * ガイドを別に渡したりする必要はない）。AI はガイドを自分で読みに行く。
 * キー（平文）は発行直後だけ差し込める。key が null の場合は
 * プレースホルダで示し、画面に恒常表示はしない（SNS連携の案内文と同じ作法）。
 */
export function buildAiConnectionMessage(input: {
  origin: string;
  eventId: string;
  key: string | null;
}): string {
  const root = input.origin.replace(/\/+$/, '');
  const guideUrl = `${root}/ai-edit-guide`;
  const base = aiEditEndpoints(root, input.eventId).summary;
  const keyPart = input.key ?? '＜管理画面で発行したAI編集キー＞';
  return [
    '私のイベント（Push-taro 初詣）の特設サイトづくりと編集をお願いします。',
    '',
    'まず、次の「AI編集 接続ガイド」を読んで、接続方法とルールを把握してください。',
    guideUrl,
    '',
    '接続に使う情報は次のとおりです。',
    `- APIのベースURL: ${base}`,
    `- AI編集キー（すべてのリクエストに、ヘッダ「X-AI-Key: ${keyPart}」を付けてください）`,
    '',
    'ガイドを読んだら、まず現状まとめ（ベースURLへの GET）を取得して、イベントの状態を把握してください。',
    '進め方や内容でわからないことがあれば、私に聞いてください。',
  ].join('\n');
}
