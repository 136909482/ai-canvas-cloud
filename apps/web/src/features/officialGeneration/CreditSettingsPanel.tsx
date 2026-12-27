import { SettingsConfirm } from "@/components/toolbar/SettingsSubdialog";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Zap } from "lucide-react";
import type {
  CreditLedgerEntry,
  OfficialGenerationPreferences,
} from "@ai-canvas-cloud/contracts";
import { CloudApiError } from "@/api/cloudApiClient";
import { CanvasSettingsSwitch } from "@/components/toolbar/settingsComponents";
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsRow,
} from "@/components/toolbar/SettingsLayout";
import {
  fetchCreditBalance,
  fetchCreditLedger,
  fetchOfficialModels,
  fetchOfficialGenerationPreferences,
  redeemCreditCode,
  updateOfficialGenerationPreferences,
} from "./api";
import { useCreditBalanceRuntime } from "./creditRuntime";
import { invalidateModelHealth } from "./modelHealth";
import {
  getVisibleCreditLedgerEntries,
  ledgerEntryLabel,
  mergeCreditEntries,
} from "./creditLedger";
import {
  setOfficialGenerationPreferences,
  setOfficialGenerationRuntime,
} from "./runtime";

function errorText(error: unknown) {
  return error instanceof CloudApiError
    ? error.message
    : "请求未完成，请稍后重试";
}

export function CreditSettingsPanel() {
  const [preferences, setPreferences] =
    useState<OfficialGenerationPreferences | null>(null);
  const balance = useCreditBalanceRuntime();
  const [entries, setEntries] = useState<CreditLedgerEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<
    "refresh" | "redeem" | "toggle" | "more" | null
  >("refresh");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const busy = pending !== null;
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [direction, setDirection] = useState("all");
  const visible = getVisibleCreditLedgerEntries(entries).filter((entry) => {
    const delta = entry.availableDelta || entry.reservedDelta;
    return direction === "all" || (direction === "in" ? delta > 0 : delta < 0);
  });

  const loadLedger = useCallback(async (cursor?: string) => {
    const page = await fetchCreditLedger(cursor);
    setEntries((current) =>
      cursor ? mergeCreditEntries(current, page.items) : page.items,
    );
    setNextCursor(page.nextCursor);
  }, []);

  const refresh = useCallback(async () => {
    setPending("refresh");
    setError("");
    setNotice("");
    try {
      const results = await Promise.allSettled([
        fetchOfficialGenerationPreferences().then((next) => {
          setPreferences(next);
          setOfficialGenerationPreferences(next);
        }),
        fetchCreditBalance(),
        loadLedger(),
      ]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure) setError(errorText(failure.reason));
    } finally {
      setPending(null);
    }
  }, [loadLedger]);

  useEffect(() => void refresh(), [refresh]);

  async function toggle() {
    if (!preferences?.platformEnabled || busy) return;
    setPending("toggle");
    setError("");
    setNotice("");
    try {
      const next = await updateOfficialGenerationPreferences(
        !preferences.userEnabled,
      );
      setPreferences(next);
      setOfficialGenerationPreferences(next);
      invalidateModelHealth();
      if (next.effectiveEnabled)
        setOfficialGenerationRuntime(await fetchOfficialModels());
      setNotice(next.userEnabled ? "平台模型已开启" : "平台模型已关闭");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setPending(null);
    }
  }

  async function redeem() {
    if (!code.trim() || busy) return;
    setPending("redeem");
    setError("");
    setNotice("");
    try {
      const result = await redeemCreditCode(code);
      setCode("");
      setDirection("all");
      setNotice(`兑换成功，已增加 ${result.credited} 积分`);
      await loadLedger();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setPending(null);
    }
  }

  async function more() {
    if (!nextCursor || busy) return;
    setPending("more");
    setError("");
    try {
      await loadLedger(nextCursor);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <SettingsRow
        label="启用平台模型"
        hint={
          preferences?.platformEnabled === false
            ? "平台暂未开放此服务。"
            : "由平台提供中转服务，按使用情况消耗积分，无需填写个人 API Key。"
        }
      >
        <CanvasSettingsSwitch
          label="启用平台模型"
          checked={preferences?.effectiveEnabled ?? false}
          disabled={!preferences?.platformEnabled || busy}
          onChange={() =>
            preferences?.userEnabled ? void toggle() : setConfirmEnable(true)
          }
        />
      </SettingsRow>
      {confirmEnable && (
        <SettingsConfirm
          title="开启平台模型"
          action="确认开启"
          onClose={() => setConfirmEnable(false)}
          onConfirm={() => {
            setConfirmEnable(false);
            void toggle();
          }}
        >
          平台会按所用模型和生成参数扣除积分，使用前请确认积分余额。
        </SettingsConfirm>
      )}
      <div className="my-5 grid grid-cols-2 divide-x divide-[var(--border-subtle)] rounded-xl bg-[var(--control-bg)] py-5">
        <div className="px-5">
          <p className="sc-section-title">可用积分</p>
          <strong className="mt-1 flex items-center gap-2 text-2xl font-semibold tabular-nums">
            <Zap
              size={17}
              className="fill-current text-[var(--sc-highlight)]"
            />
            {balance?.available ?? "—"}
          </strong>
        </div>
        <div className="px-5">
          <p className="sc-section-title">任务预留</p>
          <strong className="mt-1 block text-2xl font-semibold tabular-nums">
            {balance?.reserved ?? "—"}
          </strong>
        </div>
      </div>
      <SettingsGroup title="积分兑换">
        <form
          className="flex gap-2 pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void redeem();
          }}
        >
          <input
            className="sc-input h-9 min-w-0 flex-1"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setNotice("");
              setError("");
            }}
            placeholder="输入兑换码"
            aria-label="兑换码"
            maxLength={128}
            disabled={pending === "redeem"}
          />
          <button
            className="sc-button sc-primary"
            type="submit"
            disabled={busy || !code.trim()}
          >
            {pending === "redeem" ? "兑换中…" : "兑换积分"}
          </button>
        </form>
        {notice && (
          <p role="status" className="mt-2 text-xs text-[var(--sc-ok)]">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-xs text-red-500">
            {error}
          </p>
        )}
      </SettingsGroup>
      <SettingsGroup
        title="积分明细"
        action={
          <div className="flex items-center gap-2">
            <select
              className="sc-select"
              aria-label="积分收支筛选"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
            >
              <option value="all">全部收支</option>
              <option value="in">收入</option>
              <option value="out">支出</option>
            </select>
            <button
              className="sc-icon"
              type="button"
              aria-label="刷新积分明细"
              onClick={() => void refresh()}
              disabled={busy}
            >
              <RefreshCw
                size={15}
                className={pending === "refresh" ? "animate-spin" : ""}
              />
            </button>
          </div>
        }
      >
        {visible.length === 0 && !error && (
          <SettingsEmpty>
            {pending === "refresh"
              ? "正在读取积分明细…"
              : nextCursor
                ? "已加载的记录中没有匹配的收支"
                : direction === "all"
                  ? "暂无积分明细"
                  : "暂无匹配的收支"}
          </SettingsEmpty>
        )}
        {visible.map((entry) => {
          const delta = entry.availableDelta || entry.reservedDelta;
          return (
            <SettingsRow
              key={entry.id}
              label={ledgerEntryLabel(entry)}
              hint={
                <time dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString("zh-CN", {
                    hour12: false,
                  })}
                </time>
              }
            >
              <span
                className={`font-mono text-sm ${delta > 0 ? "text-[var(--sc-ok)]" : ""}`}
              >
                {delta > 0 ? "+" : ""}
                {delta}
              </span>
            </SettingsRow>
          );
        })}
        {nextCursor && (
          <div className="flex justify-center pt-3">
            <button
              className="sc-button"
              type="button"
              onClick={() => void more()}
              disabled={busy}
            >
              {pending === "more" ? "加载中…" : "加载更多"}
            </button>
          </div>
        )}
      </SettingsGroup>
    </>
  );
}
