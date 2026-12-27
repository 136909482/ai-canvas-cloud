import type { CreditLedgerEntry } from "@ai-canvas-cloud/contracts";

const HIDDEN_GENERATION_ENTRY_TYPES = new Set<CreditLedgerEntry["type"]>([
  "generation_reserve",
  "generation_release",
]);

export function getVisibleCreditLedgerEntries<
  T extends Pick<CreditLedgerEntry, "type">,
>(entries: readonly T[]) {
  return entries.filter(
    (entry) => !HIDDEN_GENERATION_ENTRY_TYPES.has(entry.type),
  );
}

const ENTRY_LABELS: Record<CreditLedgerEntry["type"], string> = {
  signup_bonus: "注册赠送",
  redemption: "兑换积分",
  admin_adjustment: "管理员调整",
  generation_reserve: "任务预留",
  generation_capture: "平台生成扣除",
  generation_release: "任务退回",
};

export function ledgerEntryLabel(
  entry: Pick<CreditLedgerEntry, "type" | "referenceType">,
) {
  if (
    entry.type === "generation_capture" &&
    entry.referenceType === "official_chat"
  )
    return "平台对话扣除";
  return ENTRY_LABELS[entry.type];
}

export function mergeCreditEntries<T extends Pick<CreditLedgerEntry, "id">>(
  previous: readonly T[],
  page: readonly T[],
) {
  return [
    ...new Map(
      [...previous, ...page].map((entry) => [entry.id, entry]),
    ).values(),
  ];
}
