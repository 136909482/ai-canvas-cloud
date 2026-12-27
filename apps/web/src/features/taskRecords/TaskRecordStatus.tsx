import type { GenerationTaskRecordSummary } from "@ai-canvas-cloud/contracts";
import { TASK_STATUS_LABELS } from "./taskRecordFilters";

export function TaskRecordStatus({
  status,
}: {
  status: GenerationTaskRecordSummary["status"];
}) {
  return (
    <span
      className="sc-tag w-fit"
      data-tone={
        status === "failed"
          ? "error"
          : status === "canceled"
            ? "neutral"
            : "success"
      }
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {TASK_STATUS_LABELS[status]}
    </span>
  );
}
