import { ListTodo, LoaderCircle } from "lucide-react";
import { TooltipIconButton } from "@/components/TooltipIconButton";
import { TaskQueuePanel } from "@/components/TaskQueuePanel";
import { useActivityPanel } from "@/hooks/useActivityPanel";
import { useTaskQueueStore } from "@/store/useTaskQueueStore";
import { themeClasses } from "@/styles/themeClasses";

export function TaskQueueButton() {
  const { rootRef, panelRef, open, toggle, close } = useActivityPanel();
  const count = useTaskQueueStore(
    (state) =>
      state.tasks.filter(
        (task) => task.status === "queued" || task.status === "running",
      ).length,
  );

  return (
    <div ref={rootRef} className="relative">
      <TooltipIconButton
        label={count ? `任务中心，${count} 项进行中` : "任务中心"}
        onClick={toggle}
        testId="task-queue-button"
        className={`${themeClasses.iconButton} relative h-8 w-8 rounded-md ${open ? themeClasses.iconButtonActive : ""}`}
        expanded={open}
        showTooltip={!open}
        controls={open ? "task-queue-panel" : undefined}
        hasPopup="dialog"
        icon={
          count > 0 ? (
            <>
              <LoaderCircle className="h-3.5 w-3.5 motion-safe:animate-spin" />
              <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--accent-violet)] px-1 text-[9px] font-semibold text-white ring-2 ring-[var(--floating-panel-bg)]">
                {count > 99 ? "99+" : count}
              </span>
            </>
          ) : (
            <ListTodo className="h-3.5 w-3.5" />
          )
        }
      />
      {open && <TaskQueuePanel panelRef={panelRef} onClose={close} />}
    </div>
  );
}
