// components/redeem-button-styles.ts
// 出店者の消込画面（消込ページ＋そのセクション部品）で共用する
// ボタンの見た目。2026-12-06 の E2E 指摘: 上部の入口が文字だけの
// リンク風で「UI に見えない・ショボい」。消込画面全体のボタンを、
// 影と立体感のある「浮いた感じ」のボタンに統一する。
// 色は画面の既存トーン（白地＋ブランド色 #B3352B）に合わせる。
// 2026-12-07 の追加指摘: 白地のピルは白い画面の上ではボタンに
// 見えない（「ダサいまま」）。入口ボタンはブランド色の薄い色地＋
// 濃いめの枠線にして、白背景でもボタンとして読めるようにする。
// 同日のさらなる指摘: 消込画面上部の入口はピルの縦並びでも古く
// 見える。2列×2段の角丸タイル（グリッド）に並べ替える。色地・
// 枠線・影の言語は入口ボタンのまま、形だけタイルにする
// （redeemEntryGridStyle / redeemEntryTileStyle）。

/** 入口ボタン（ブランド色の色地の浮いたピル）。文字色は呼び出し側が上書きする。 */
export const redeemEntryButtonStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 7,
  padding: '10px 18px',
  fontSize: 14,
  fontWeight: 800,
  borderRadius: 999,
  border: '1px solid #dfa49c',
  backgroundColor: '#fbeae8',
  color: '#B3352B',
  boxShadow:
    '0 3px 8px rgba(15, 23, 42, 0.16), 0 1px 2px rgba(15, 23, 42, 0.10)',
  cursor: 'pointer',
  textDecoration: 'none',
};

/** ブランド色の主ボタン（ログイン・消し込み・保存など）に付ける影。 */
export const redeemPrimaryButtonShadow =
  '0 3px 10px rgba(179, 53, 43, 0.32)';

/** 白地の副ボタン（ログアウト・停止など）に付ける影。 */
export const redeemNeutralButtonShadow =
  '0 2px 6px rgba(15, 23, 42, 0.12)';

/** 未読バッジ（チャットハブのバッジと同じ見た目）。 */
export const redeemUnreadBadgeStyle: React.CSSProperties = {
  backgroundColor: '#dc2626',
  color: '#ffffff',
  fontSize: 12.5,
  fontWeight: 800,
  borderRadius: 999,
  padding: '2px 9px',
  lineHeight: 1.5,
};

/** 上部入口の並び（2列グリッド）。消込画面の入口タイル用。 */
export const redeemEntryGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 10,
  marginTop: 12,
};

/**
 * 入口タイル（角丸の四角）。色地・枠線・影は入口ボタンと共通で、
 * 形だけをセルいっぱいのタイルにしたもの。文字色は呼び出し側が
 * 上書きする（チャットは緑系）。
 */
export const redeemEntryTileStyle: React.CSSProperties = {
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  width: '100%',
  minHeight: 80,
  padding: '14px 8px',
  fontSize: 14,
  fontWeight: 800,
  borderRadius: 16,
  border: '1px solid #dfa49c',
  backgroundColor: '#fbeae8',
  color: '#B3352B',
  boxShadow:
    '0 3px 8px rgba(15, 23, 42, 0.16), 0 1px 2px rgba(15, 23, 42, 0.10)',
  cursor: 'pointer',
  textDecoration: 'none',
  textAlign: 'center',
  boxSizing: 'border-box',
};

/** タイル内のアイコン（絵文字をラベルの上に大きく出す）。 */
export const redeemEntryTileIconStyle: React.CSSProperties = {
  fontSize: 22,
  lineHeight: 1.2,
};

/** タイル右上角の未読バッジ。 */
export const redeemEntryTileBadgeStyle: React.CSSProperties = {
  ...redeemUnreadBadgeStyle,
  position: 'absolute',
  top: -8,
  right: -4,
};
