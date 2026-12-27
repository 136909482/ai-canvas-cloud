import { useEffect } from "react";
import { Zap } from "lucide-react";
import { fetchCreditBalance } from "./api";
import { useCreditBalanceRuntime } from "./creditRuntime";
import { useSettingsDialogStore } from "@/store/useSettingsDialogStore";

export function CreditBalanceButton() {
  const available = useCreditBalanceRuntime()?.available;
  const label =
    available == null
      ? "平台模型与积分"
      : `平台模型与积分，可用 ${available} 积分`;
  const displayBalance =
    available != null && available >= 10_000
      ? `${Math.floor(available / 1_000)}K`
      : (available ?? "--");
  const open = useSettingsDialogStore((state) => state.open);
  useEffect(() => {
    void fetchCreditBalance().catch(() => undefined);
  }, []);
  return (
    <button
      type="button"
      onClick={() => open("credits")}
      data-tooltip={label}
      aria-label={label}
      className="inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--control-bg-hover)]"
    >
      <Zap aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
      <span>{displayBalance}</span>
    </button>
  );
}
