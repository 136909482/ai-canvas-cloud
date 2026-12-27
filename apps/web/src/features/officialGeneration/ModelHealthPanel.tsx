import { useState } from "react";
import { Image as ImageIcon, RefreshCw } from "lucide-react";
import type { OfficialModelHealth } from "@ai-canvas-cloud/contracts";
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/toolbar/SettingsLayout";
import { useSettingsDialogStore } from "@/store/useSettingsDialogStore";
import {
  describeHour,
  refreshModelHealth,
  useModelHealth,
} from "./modelHealth";
import styles from "./ModelHealthPanel.module.css";

const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function HealthCard({
  model,
  end,
}: {
  model: OfficialModelHealth;
  end: number;
}) {
  const [slot, setSlot] = useState<number | null>(null);
  const current = describeHour(model.hours[23]);
  const index = slot ?? 23;
  const rate = model.hours[index];
  const until = end - (23 - index) * 3_600_000;
  const range = `${clock.format(until - 3_600_000)} – ${clock.format(until)}`;
  const value = rate == null ? "暂无数据" : `成功率 ${rate}%`;

  return (
    <article className={styles.card} aria-label={model.name}>
      <div className={styles.line}>
        <ImageIcon
          size={14}
          className="shrink-0 text-[var(--text-muted)]"
          aria-hidden
        />
        <h4 className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
          {model.name}
        </h4>
        <span
          className={styles.badge}
          data-tone={current.tone}
          data-tooltip={`近 1 小时${current.label}`}
        >
          {current.label}
        </span>
      </div>
      <div className={styles.rate}>
        近 24 小时成功率
        <strong>
          {model.successRate === null ? "—" : `${model.successRate}%`}
        </strong>
      </div>
      <div
        className={styles.bar}
        role="slider"
        aria-label={`${model.name} 每小时成功率`}
        aria-valuemin={1}
        aria-valuemax={24}
        aria-valuenow={index + 1}
        aria-valuetext={`${range}，${value}`}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowDown")
            setSlot(Math.max(0, index - 1));
          else if (event.key === "ArrowRight" || event.key === "ArrowUp")
            setSlot(Math.min(23, index + 1));
          else if (event.key === "Home") setSlot(0);
          else if (event.key === "End") setSlot(23);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onBlur={() => setSlot(null)}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setSlot(null);
        }}
      >
        {model.hours.map((hour, i) => (
          <span
            key={i}
            data-tone={describeHour(hour).tone}
            data-active={slot === i || undefined}
            onPointerEnter={() => setSlot(i)}
            onPointerDown={() => setSlot(i)}
          />
        ))}
      </div>
      <div className={styles.caption} aria-hidden>
        <span>{slot === null ? "24 小时前" : range}</span>
        <span>{slot === null ? "现在" : value}</span>
      </div>
    </article>
  );
}

export function ModelHealthPanel() {
  const data = useModelHealth();
  const setActiveCategory = useSettingsDialogStore((s) => s.setActiveCategory);
  return (
    <SettingsGroup
      title="近 24 小时"
      action={
        <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
          {data &&
            data !== "error" &&
            `${clock.format(new Date(data.asOf))} 更新`}
          <button
            type="button"
            aria-label="刷新模型状态"
            data-tooltip="刷新模型状态"
            className="sc-icon"
            onClick={() => void refreshModelHealth()}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      }
    >
      {data === "error" ? (
        <SettingsEmpty>暂时无法读取模型状态，请刷新重试。</SettingsEmpty>
      ) : !data ? (
        <SettingsEmpty>正在加载模型状态…</SettingsEmpty>
      ) : !data.models.length ? (
        <SettingsEmpty>
          暂无可查看的官方模型，请确认已启用平台模型。
          <br />
          <button
            className="sc-button mt-3"
            type="button"
            onClick={() => setActiveCategory("credits")}
          >
            前往平台模型与积分
          </button>
        </SettingsEmpty>
      ) : (
        <>
          <div className={styles.legend}>
            <span>全站请求 · 状态取近 1 小时 · 每格 1 小时</span>
            <span data-tone="ok">全部成功</span>
            <span data-tone="mixed">部分成功</span>
            <span data-tone="failed">全部失败</span>
            <span data-tone="empty">无数据</span>
          </div>
          <div className={styles.grid}>
            {data.models.map((model) => (
              <HealthCard
                key={model.id}
                model={model}
                end={Date.parse(data.asOf)}
              />
            ))}
          </div>
        </>
      )}
    </SettingsGroup>
  );
}
