import { MyCommunityPosts } from "@/features/community/MyCommunityPosts";

export function CommunityPostingSettings() {
  return (
    <>
      <p className="sc-hint mb-6">
        选中画布中的图片节点后，可从工具栏投稿。审核通过后，社区将公开图片、标题、标签、发布时间和昵称。提示词、项目结构和服务商信息保持私密。
      </p>
      <MyCommunityPosts />
    </>
  );
}
