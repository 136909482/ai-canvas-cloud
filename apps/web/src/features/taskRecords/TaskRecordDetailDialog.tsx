import { useEffect, useState } from "react";
import { Loader2, Lock } from "lucide-react";
import type { GenerationTaskRecordSummary } from "@ai-canvas-cloud/contracts";
import { useAuthStore } from "@/features/auth/useAuthStore";
import {
  loadLocalTaskDetail,
  type LocalTaskDetail,
} from "@/features/taskRecords/localTaskDetails";
import { loadRememberedLocalVaultKey } from "@/features/settings/localVault";
import { SettingsSubdialog } from "@/components/toolbar/SettingsSubdialog";
import { TaskRecordStatus } from "./TaskRecordStatus";
import {
  formatTaskDuration,
  FAILURE_LABELS,
  TASK_TYPE_LABELS,
} from "./taskRecordFilters";

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 py-1.5 text-xs leading-5">
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className="whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

export function TaskRecordDetailDialog({
  record,
  onClose,
}: {
  record: GenerationTaskRecordSummary;
  onClose: () => void;
}) {
  const userId = useAuthStore((state) => state.session?.user.id);
  const [detail, setDetail] = useState<LocalTaskDetail | null>(null);
  const [detailState, setDetailState] = useState<
    "loading" | "available" | "missing" | "unsupported"
  >("loading");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!userId) {
        if (!cancelled) setDetailState("missing");
        return;
      }
      try {
        const key = await loadRememberedLocalVaultKey(userId);
        if (!key) {
          if (!cancelled) setDetailState("missing");
          return;
        }
        const local = await loadLocalTaskDetail(
          userId,
          record.clientTaskId,
          key,
        );
        if (!cancelled) {
          setDetail(local);
          setDetailState(local ? "available" : "missing");
        }
      } catch {
        if (!cancelled) setDetailState("unsupported");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId, record.clientTaskId]);

  return (
    <SettingsSubdialog
      id="task-record-detail-title"
      title="任务详情"
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="sc-label">{record.title}</h3>
        <TaskRecordStatus status={record.status} />
      </div>
      <p className="sc-hint">
        {TASK_TYPE_LABELS[record.category]} ·{" "}
        {new Date(record.completedAt).toLocaleString("zh-CN", {
          hour12: false,
        })}{" "}
        完成
      </p>
      <dl className="mt-4">
        <DetailRow label="耗时">
          {formatTaskDuration(record.durationMs)}
        </DetailRow>
        {record.status === "succeeded" && (
          <DetailRow label="生成结果">{record.resultCount} 个</DetailRow>
        )}
        {record.status === "failed" && (
          <DetailRow label="失败原因">
            <span className="sc-error">
              {FAILURE_LABELS[record.failureCategory ?? "unknown"]}
            </span>
          </DetailRow>
        )}
      </dl>
      <section className="mt-4 border-t border-[var(--border-subtle)] pt-5">
        <h3 className="flex items-center gap-2 font-medium">
          <Lock size={14} className="text-[var(--sc-highlight)]" />
          本机详情
        </h3>
        {detailState === "loading" ? (
          <p className="sc-hint" role="status">
            <Loader2 size={14} className="inline animate-spin" />{" "}
            正在读取加密详情…
          </p>
        ) : detail && detailState === "available" ? (
          <>
            <p className="sc-hint">以下内容仅加密保存在本机。</p>
            <dl className="mt-3">
              <DetailRow label="提示词">{detail.prompt || "—"}</DetailRow>
              {detail.negativePrompt && (
                <DetailRow label="负向提示词">
                  {detail.negativePrompt}
                </DetailRow>
              )}
              <DetailRow label="模型">{detail.model || "—"}</DetailRow>
              {detail.apiProfileName && (
                <DetailRow label="服务商">{detail.apiProfileName}</DetailRow>
              )}
              <DetailRow label="比例 / 分辨率">
                {detail.ratio} / {detail.resolution}
              </DetailRow>
              <DetailRow label="操作类型">{detail.operationType}</DetailRow>
              {detail.referenceImageCount > 0 && (
                <DetailRow label="参考图">
                  {detail.referenceImageCount} 张
                </DetailRow>
              )}
              {detail.videoMode && (
                <DetailRow label="视频模式">{detail.videoMode}</DetailRow>
              )}
              {!!detail.videoDuration && (
                <DetailRow label="视频时长">{detail.videoDuration}</DetailRow>
              )}
              {detail.errorMsg && (
                <DetailRow label="错误信息">{detail.errorMsg}</DetailRow>
              )}
              {detail.resultAssetIds.length > 0 && (
                <DetailRow label="结果资产">
                  {detail.resultAssetIds.map((id) => (
                    <div key={id} className="font-mono">
                      {id}
                    </div>
                  ))}
                </DetailRow>
              )}
            </dl>
          </>
        ) : (
          <p className="sc-hint" role="status">
            {detailState === "unsupported"
              ? "当前设备无法读取本地加密详情。"
              : "本机没有这条任务的加密详情。提示词和模型信息仅保存在生成任务的设备上。"}
          </p>
        )}
      </section>
    </SettingsSubdialog>
  );
}
