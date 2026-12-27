import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { useStore } from "@xyflow/react";
import { FolderKanban, PencilLine } from "lucide-react";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import type { AppNodeProps, GroupNodeColor } from "@/types";
import { getNodeHeaderScale } from "../nodeHeaderStyles";
import { NodeResizerPreset } from "../nodeShell";
import { areNodeContentPropsEqual } from "../nodePropComparators";

type GroupNodeProps = AppNodeProps<"groupNode">;

const UI_TEXT = {
  fallbackLabel: "\u7F16\u7EC4",
  renameGroup: "\u91CD\u547D\u540D\u7F16\u7EC4",
} as const;

type GroupColorPreset = {
  id: GroupNodeColor;
  label: string;
  accent: string;
  accentBorder: string;
  surface: string;
  iconColor: string;
};

const GROUP_COLOR_PRESETS: GroupColorPreset[] = [
  {
    id: "violet",
    label: "\u7D2B\u8272",
    accent: "#8648a0",
    accentBorder: "rgba(134, 72, 160, 0.7)",
    surface: "color-mix(in srgb, #8648a0 18%, transparent)",
    iconColor: "#c4b5fd",
  },
  {
    id: "blue",
    label: "\u84DD\u8272",
    accent: "#3d6fa7",
    accentBorder: "rgba(61, 111, 167, 0.7)",
    surface: "color-mix(in srgb, #3d6fa7 18%, transparent)",
    iconColor: "#8bb7e8",
  },
  {
    id: "green",
    label: "\u7EFF\u8272",
    accent: "#4d8a5a",
    accentBorder: "rgba(77, 138, 90, 0.7)",
    surface: "color-mix(in srgb, #4d8a5a 18%, transparent)",
    iconColor: "#a7f3d0",
  },
  {
    id: "amber",
    label: "\u9EC4\u8272",
    accent: "#a4973b",
    accentBorder: "rgba(164, 151, 59, 0.7)",
    surface: "color-mix(in srgb, #a4973b 18%, transparent)",
    iconColor: "#fde68a",
  },
  {
    id: "rose",
    label: "\u7EA2\u8272",
    accent: "#964243",
    accentBorder: "rgba(150, 66, 67, 0.7)",
    surface: "color-mix(in srgb, #964243 18%, transparent)",
    iconColor: "#fecdd3",
  },
  {
    id: "slate",
    label: "\u7070\u8272",
    accent: "#8f8f88",
    accentBorder: "rgba(143, 143, 136, 0.58)",
    surface: "color-mix(in srgb, #8f8f88 14%, transparent)",
    iconColor: "var(--text-secondary)",
  },
];

const DEFAULT_GROUP_COLOR: GroupNodeColor = "violet";
const selectZoom = (state: { transform: [number, number, number] }) =>
  state.transform[2];
const GROUP_NODE_BASE_CLASS =
  "node-shell group relative flex h-full w-full flex-col overflow-visible rounded-lg border bg-[var(--group-surface)] text-[var(--text-primary)] shadow-none [backface-visibility:hidden]";
const GROUP_NODE_SELECTED_CLASS = "border-[color:var(--group-accent-border)]";
const GROUP_NODE_UNSELECTED_CLASS =
  "border-[color:var(--group-accent-border-muted)]";

function getGroupColorPreset(color: unknown) {
  return (
    GROUP_COLOR_PRESETS.find((preset) => preset.id === color) ??
    GROUP_COLOR_PRESETS[0]
  );
}

export const GroupNode = memo(function GroupNode({
  id,
  data,
  selected,
}: GroupNodeProps) {
  const zoom = useStore(selectZoom);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const runTracked = useHistoryStore((s) => s.runTracked);
  const label =
    typeof data.label === "string" && data.label.trim()
      ? data.label
      : UI_TEXT.fallbackLabel;
  const [draftLabel, setDraftLabel] = useState<string | null>(null);
  const isEditing = draftLabel !== null;
  const renameActiveRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const colorPreset = getGroupColorPreset(data.color ?? DEFAULT_GROUP_COLOR);
  const groupStyle = {
    "--group-accent": colorPreset.accent,
    "--group-accent-border": colorPreset.accentBorder,
    "--group-accent-border-muted": colorPreset.accentBorder
      .replace("0.7", "0.42")
      .replace("0.58", "0.34"),
    "--group-surface": colorPreset.surface,
    "--group-icon-color": colorPreset.iconColor,
  } as CSSProperties;
  const labelScale = getNodeHeaderScale(zoom);
  const containerClassName = [
    GROUP_NODE_BASE_CLASS,
    selected ? GROUP_NODE_SELECTED_CLASS : GROUP_NODE_UNSELECTED_CLASS,
    "cursor-grab active:cursor-grabbing",
  ].join(" ");

  useEffect(() => {
    if (!isEditing) {
      return;
    }

    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isEditing]);

  const finishRename = (value?: string) => {
    if (!renameActiveRef.current) return;
    renameActiveRef.current = false;
    setDraftLabel(null);

    const nextLabel = value?.trim();
    if (nextLabel && nextLabel !== label.trim()) {
      runTracked(() => updateNodeData(id, { label: nextLabel }));
    }
  };

  const beginRename = () => {
    if (renameActiveRef.current) return;
    renameActiveRef.current = true;
    setDraftLabel(label);
  };

  return (
    <div
      data-testid={`node-${id}`}
      className={containerClassName}
      style={groupStyle}
    >
      <NodeResizerPreset
        selected={selected}
        minWidth={280}
        minHeight={220}
        hideVisuals
      />

      <div className="pointer-events-none absolute inset-x-0.5 bottom-full z-20 mb-1">
        <div
          className="group/title flex h-6 max-w-[220px] items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)]"
          style={{
            width: `${100 / labelScale}%`,
            transform: `scale(${labelScale})`,
            transformOrigin: "left bottom",
          }}
        >
          <FolderKanban
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-[var(--group-icon-color)]"
          />
          {isEditing ? (
            <input
              ref={inputRef}
              value={draftLabel}
              onChange={(event) => setDraftLabel(event.currentTarget.value)}
              onBlur={(event) => finishRename(event.currentTarget.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.nativeEvent.isComposing || event.keyCode === 229) {
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  finishRename(event.currentTarget.value);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  finishRename();
                }
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              className="nodrag nopan pointer-events-auto h-6 w-40 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--panel-bg-strong)] px-2 text-[12px] font-medium leading-none outline-none focus:border-[var(--group-icon-color)]"
              aria-label={UI_TEXT.renameGroup}
            />
          ) : (
            <>
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  if (event.detail === 0) beginRename();
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  beginRename();
                }}
                className="nodrag nopan pointer-events-auto flex h-5 min-w-0 cursor-text items-center rounded px-0 text-left leading-none outline-none transition-colors hover:text-[var(--group-icon-color)] focus-visible:text-[var(--group-icon-color)]"
                data-tooltip={label}
              >
                <span className="block min-w-0 truncate">{label}</span>
              </button>
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  beginRename();
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                className={`nodrag nopan flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-[color,opacity,background-color] hover:bg-[var(--accent-violet-soft)] hover:text-[var(--group-icon-color)] focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline focus-visible:outline-[var(--group-icon-color)] ${
                  selected
                    ? "pointer-events-auto opacity-100"
                    : "pointer-events-none opacity-0 group-hover/title:pointer-events-auto group-hover/title:opacity-100"
                }`}
                aria-label={UI_TEXT.renameGroup}
                data-tooltip={UI_TEXT.renameGroup}
              >
                <PencilLine aria-hidden="true" className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="pointer-events-none flex h-full min-h-0 flex-1" />
    </div>
  );
}, areNodeContentPropsEqual);
