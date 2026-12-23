import type { ReactNode } from "react";
import type { AdminManagedUserStatus } from "@ai-canvas-cloud/contracts";
import { Alert, Empty, Flex, Skeleton, Tag, Typography } from "antd";
import { TriangleAlert } from "lucide-react";
import { USER_STATUS_LABELS } from "./uiModel";

export function PageHeader({
  title,
  description,
  extra,
}: {
  title: string;
  description?: string;
  extra?: ReactNode;
}) {
  return (
    <Flex
      justify="space-between"
      align="center"
      gap={12}
      wrap
      className="admin-summary"
    >
      <Flex vertical gap={4}>
        <Typography.Text strong>{title}</Typography.Text>
        {description && (
          <Typography.Text type="secondary">{description}</Typography.Text>
        )}
      </Flex>
      {extra}
    </Flex>
  );
}

export function Feedback({
  error,
  success,
}: {
  error?: string | null;
  success?: string | null;
}) {
  if (error)
    return (
      <Alert
        className="page-feedback"
        type="error"
        showIcon
        message={error}
        role="alert"
      />
    );
  if (success)
    return (
      <Alert
        className="page-feedback"
        type="success"
        showIcon
        message={success}
        role="status"
      />
    );
  return null;
}

export function AccessDenied({ message }: { message: string }) {
  return (
    <div className="state-panel">
      <Empty image={<TriangleAlert size={32} />} description={message} />
    </div>
  );
}

export function ViewSkeleton() {
  return (
    <div className="admin-page view-skeleton" aria-label="页面加载中">
      <Skeleton active title paragraph={{ rows: 7 }} />
    </div>
  );
}

export function UserStatusTag({ status }: { status: AdminManagedUserStatus }) {
  const color =
    status === "active"
      ? "success"
      : status === "disabled"
        ? "error"
        : "default";
  return <Tag color={color}>{USER_STATUS_LABELS[status]}</Tag>;
}

export function VerificationTag({ verified }: { verified: boolean }) {
  return (
    <Tag color={verified ? "success" : "warning"}>
      {verified ? "已验证" : "未验证"}
    </Tag>
  );
}
