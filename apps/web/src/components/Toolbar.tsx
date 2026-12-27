import type { ReactNode } from "react";
import { SettingsDialog } from "./toolbar/SettingsDialog";
import { useSettingsDialogStore } from "@/store/useSettingsDialogStore";
import { TaskQueueButton } from "./TaskQueueButton";
import { NotificationCenterButton } from "./NotificationCenterButton";
import { themeClasses } from "@/styles/themeClasses";
import { CreditBalanceButton } from "@/features/officialGeneration/CreditBalanceButton";

interface ToolbarProps {
  leftSlot?: ReactNode;
  rightSlot?: ReactNode;
}

export function Toolbar({ leftSlot, rightSlot }: ToolbarProps) {
  const showSettings = useSettingsDialogStore((state) => state.isOpen);
  return (
    <>
      <div
        role="toolbar"
        aria-label="应用工具"
        className="pointer-events-none absolute inset-x-2 top-2 z-30 flex items-start justify-between gap-2 sm:inset-x-3 sm:top-3"
      >
        <div className="pointer-events-auto min-w-0">{leftSlot}</div>
        <div
          className={`pointer-events-auto flex h-9 shrink-0 items-center gap-0.5 px-0.5 ${themeClasses.canvasTopPanel}`}
        >
          <CreditBalanceButton />
          <span
            aria-hidden="true"
            className={`mx-1 h-4 w-px shrink-0 ${themeClasses.divider}`}
          />
          <TaskQueueButton />
          <div className="flex h-8 w-8 items-center justify-center">
            <NotificationCenterButton />
          </div>
          {rightSlot}
        </div>
      </div>

      {showSettings && <SettingsDialog />}
    </>
  );
}
