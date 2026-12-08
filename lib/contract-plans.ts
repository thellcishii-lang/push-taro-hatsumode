// 初詣の契約プラン（料金段階）の定義。
//
// 料金段階は「契約枠（登録者数）」と「シーズン料金（税別）」の組。
// 本家（push-taro.com）の料金表が正だが、管理画面で主催者が自分の
// 契約位置を確認できるよう、表示専用の定義としてここにも持つ。
// プランの変更・一時アップなどの手続き自体は従来どおり本家で行う
// （この定義は表示のためだけに使い、契約データの判定には使わない）。
//
// 契約枠が null は「無制限」の料金段階（lib/organizers.ts の
// Organizer.subscriberCap と同じ表現）。

export interface ContractPlanLevel {
  /** 契約枠（登録者数）。null は無制限 */
  subscriberCap: number | null;
  /** シーズン料金（税別・円） */
  priceJpy: number;
}

/** 料金段階の一覧（安い順）。 */
export const CONTRACT_PLAN_LEVELS: readonly ContractPlanLevel[] = [
  { subscriberCap: 50_000, priceJpy: 39_800 },
  { subscriberCap: 100_000, priceJpy: 59_800 },
  { subscriberCap: 200_000, priceJpy: 78_000 },
  { subscriberCap: 500_000, priceJpy: 138_000 },
  { subscriberCap: null, priceJpy: 168_000 },
];

/**
 * 契約枠の値から一致する料金段階を返す（純粋関数）。
 * 一時的な枠上げなどで、どの段階にも一致しない値のときは null。
 */
export function contractPlanLevelForCap(
  subscriberCap: number | null,
): ContractPlanLevel | null {
  return (
    CONTRACT_PLAN_LEVELS.find((level) => level.subscriberCap === subscriberCap) ??
    null
  );
}
