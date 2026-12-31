import { Check } from "lucide-react";
import { useSettingsStore } from "@/store/useSettingsStore";
import { SettingsGroup, SettingsRow } from "./SettingsLayout";
import { CanvasSettingsSwitch } from "./settingsComponents";
import {
  AUTOSAVE_INTERVAL_OPTIONS,
  CANVAS_PERFORMANCE_OPTIONS,
  EDGE_STYLE_OPTIONS,
  THEME_MODE_OPTIONS,
} from "./settingsModel";

function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="sc-choice" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.id}
          aria-pressed={option.id === value}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function usePreferences() {
  const config = useSettingsStore((state) => state.config.storage);
  const update = useSettingsStore((state) => state.updateStorageSettings);
  const save = (patch: Parameters<typeof update>[0]) =>
    void update(patch).catch(() => undefined);
  return { config, save };
}

export function CanvasPreferencesPanel() {
  const { config, save } = usePreferences();
  return (
    <>
      <SettingsGroup title="性能">
        <SettingsRow
          label="画布性能模式"
          hint="高性能模式会减少小地图、动画与阴影等效果。"
        >
          <Choice
            label="画布性能模式"
            options={CANVAS_PERFORMANCE_OPTIONS}
            value={config.canvasPerformanceMode}
            onChange={(canvasPerformanceMode) =>
              save({ canvasPerformanceMode })
            }
          />
        </SettingsRow>
        <SettingsRow
          label="高清图片预览"
          hint="开启后显示原图，关闭后使用缩略图。"
        >
          <CanvasSettingsSwitch
            label="启用高清图片预览"
            checked={config.lowQualityPreviewEnabled}
            onChange={() =>
              save({
                lowQualityPreviewEnabled: !config.lowQualityPreviewEnabled,
              })
            }
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="交互">
        <SettingsRow
          label="拖拽对齐参考线"
          hint="移动节点时显示与附近节点的对齐参考线。"
        >
          <CanvasSettingsSwitch
            label="启用对齐参考线"
            checked={config.alignmentGuidesEnabled}
            onChange={() =>
              save({ alignmentGuidesEnabled: !config.alignmentGuidesEnabled })
            }
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="保存">
        <SettingsRow
          label="连续编辑时的最长保存间隔"
          hint="停止编辑约 1 秒后自动保存。连续编辑时，按所选间隔保存。"
        >
          <Choice
            label="连续编辑时的最长保存间隔"
            options={AUTOSAVE_INTERVAL_OPTIONS.map(({ value, label }) => ({
              id: value,
              label,
            }))}
            value={config.autosaveIntervalMs}
            onChange={(autosaveIntervalMs) => save({ autosaveIntervalMs })}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}

function MiniCanvas() {
  const {
    canvasGridEnabled,
    canvasEdgesEnabled,
    edgeStyle,
    canvasPerformanceMode,
  } = useSettingsStore((state) => state.config.storage);
  const edge =
    edgeStyle === "step"
      ? "M50 27 H72 V46 H94"
      : edgeStyle === "smoothstep"
        ? "M50 27 H66 Q72 27 72 33 V40 Q72 46 78 46 H94"
        : "M50 27 C77 27 68 46 94 46";
  return (
    <span
      className="sc-mini"
      data-grid={canvasGridEnabled && canvasPerformanceMode !== "performance"}
      aria-hidden="true"
    >
      <svg viewBox="0 0 144 72" fill="none">
        {canvasEdgesEnabled && (
          <path
            d={edge}
            strokeDasharray={edgeStyle === "animated" ? "4 3" : undefined}
            stroke="#a78bfa"
            strokeWidth="1.6"
          />
        )}
        {[
          { x: 11, y: 11 },
          { x: 94, y: 30 },
        ].map(({ x, y }) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <rect
              width="39"
              height="31"
              rx="5"
              fill="var(--preview-node)"
              stroke="var(--preview-edge)"
            />
            <rect x="5" y="5" width="15" height="2.5" rx="1" fill="#a78bfa" />
            <rect
              x="5"
              y="12"
              width="29"
              height="14"
              rx="2"
              fill="var(--preview-edge)"
            />
          </g>
        ))}
        <circle cx="50" cy="27" r="2.5" fill="#a78bfa" />
        <circle cx="94" cy="46" r="2.5" fill="#a78bfa" />
      </svg>
    </span>
  );
}
export function AppearancePanel() {
  const { config, save } = usePreferences();
  return (
    <>
      <SettingsGroup title="外观主题">
        <div className="sc-themes">
          {THEME_MODE_OPTIONS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              data-mode={id}
              aria-pressed={config.themeMode === id}
              onClick={() => save({ themeMode: id })}
            >
              <MiniCanvas />
              <span>
                {label}
                {config.themeMode === id && <Check size={14} />}
              </span>
            </button>
          ))}
        </div>
      </SettingsGroup>
      <SettingsGroup title="画布样式">
        <SettingsRow
          label="画布网格"
          hint="显示背景点阵，高性能模式下自动隐藏。"
        >
          <CanvasSettingsSwitch
            label="显示画布网格"
            checked={config.canvasGridEnabled}
            onChange={() =>
              save({ canvasGridEnabled: !config.canvasGridEnabled })
            }
          />
        </SettingsRow>
        <SettingsRow
          label="节点连接线"
          hint="隐藏连线后仍保留节点之间的连接关系。"
        >
          <CanvasSettingsSwitch
            label="显示节点连接线"
            checked={config.canvasEdgesEnabled}
            onChange={() =>
              save({ canvasEdgesEnabled: !config.canvasEdgesEnabled })
            }
          />
        </SettingsRow>
        <SettingsRow label="节点连线样式">
          <Choice
            label="节点连线样式"
            options={EDGE_STYLE_OPTIONS}
            value={config.edgeStyle}
            onChange={(edgeStyle) => save({ edgeStyle })}
          />
        </SettingsRow>
        <SettingsRow
          label="选中节点连线动效"
          hint="突出与选中节点相连的上下游连线，高性能模式下暂停。"
        >
          <CanvasSettingsSwitch
            label="选中节点时突出显示上游和下游连线"
            checked={config.incomingEdgeAnimationEnabled}
            onChange={() =>
              save({
                incomingEdgeAnimationEnabled:
                  !config.incomingEdgeAnimationEnabled,
              })
            }
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
