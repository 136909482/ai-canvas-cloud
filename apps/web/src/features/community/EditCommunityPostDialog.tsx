import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { SettingsSubdialog } from "@/components/toolbar/SettingsSubdialog";
import type { CommunityPostSummary } from "@ai-canvas-cloud/contracts";
import { CloudApiError } from "@/api/cloudApiClient";
import { updateCommunityPost } from "./api";

interface EditCommunityPostDialogProps {
  post: CommunityPostSummary;
  onClose: () => void;
  onUpdated: (post: CommunityPostSummary) => void;
}

function message(error: unknown) {
  if (error instanceof CloudApiError) {
    if (error.code === "COMMUNITY_POST_STATE_INVALID")
      return "这条投稿当前状态不能编辑。";
    if (error.code === "COMMUNITY_POST_NOT_FOUND")
      return "这条投稿不存在或已不可见。";
  }
  return error instanceof Error ? error.message : "保存失败，请稍后重试。";
}

const EDIT_HINT: Record<CommunityPostSummary["status"], string | null> = {
  pending_review: "修改后保持待审核，审核通过后公开。",
  rejected: "修改后将重新提交审核。",
  published: "修改后会暂时隐藏这条投稿，重新审核通过后公开。",
  withdrawn: null,
  removed: null,
};

export function EditCommunityPostDialog({
  post,
  onClose,
  onUpdated,
}: EditCommunityPostDialogProps) {
  const [title, setTitle] = useState(post.title);
  const [tags, setTags] = useState(post.tags.join(", "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hint = EDIT_HINT[post.status];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await updateCommunityPost(post.id, {
        title,
        tags: tags
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      onUpdated(response.post);
      onClose();
    } catch (caught) {
      setError(message(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSubdialog
      id="community-edit-title"
      title="编辑投稿"
      closeLabel="关闭编辑窗口"
      description={hint}
      initialFocus="#sc-post-title"
      onClose={onClose}
      busy={saving}
      footer={
        <>
          <button
            type="button"
            className="sc-button"
            onClick={onClose}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="submit"
            form="sc-edit-post"
            className="sc-button sc-primary"
            disabled={saving || !title.trim()}
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? "正在保存" : "保存修改"}
          </button>
        </>
      }
    >
      <form
        id="sc-edit-post"
        className="sc-form"
        onSubmit={(event) => void submit(event)}
      >
        <label className="sc-field">
          <span className="flex justify-between">
            标题
            <span aria-hidden className="text-[var(--text-muted)]">
              {title.length} / 120
            </span>
          </span>
          <input
            required
            id="sc-post-title"
            className="sc-input"
            maxLength={120}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="sc-field">
          标签（用逗号分隔）
          <input
            className="sc-input"
            maxLength={200}
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            placeholder="风景，插画"
          />
        </label>
        {error && (
          <p className="sc-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </SettingsSubdialog>
  );
}
