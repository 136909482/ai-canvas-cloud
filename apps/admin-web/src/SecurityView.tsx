import { useEffect, useMemo, useState } from "react";
import type { AdminSessionResponse } from "@ai-canvas-cloud/contracts";
import {
  Button,
  Descriptions,
  Flex,
  Form,
  Grid,
  Input,
  Modal,
  Switch,
  Tag,
  Typography,
} from "antd";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { adminApi, AdminApiError } from "./api";
import { Feedback } from "./components";
import { formatDateTime, ROLE_LABELS } from "./uiModel";

type UsernameFields = { username: string };
type PasswordFields = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};

function errorMessage(error: unknown) {
  return error instanceof AdminApiError
    ? error.message
    : "请求未完成，请稍后重试";
}

export function SecurityView({
  session,
  onSessionUpdated,
}: {
  session: AdminSessionResponse;
  onSessionUpdated: (session: AdminSessionResponse) => void;
}) {
  const { md } = Grid.useBreakpoint();
  const [editing, setEditing] = useState<"username" | "password" | null>(null);
  const [passwordForm] = Form.useForm<PasswordFields>();
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"username" | "password" | "captcha" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (session.admin.role !== "super_admin") return;
    let active = true;
    void adminApi
      .loginSecuritySettings()
      .then((value) => {
        if (active) setCaptchaEnabled(value.captchaEnabled);
      })
      .catch((cause) => {
        if (active) setCaptchaError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [session.admin.role]);

  const identityItems = useMemo(
    () => [
      { key: "realm", label: "身份域", children: "管理后台" },
      { key: "account", label: "管理员账号", children: session.admin.username },
      {
        key: "role",
        label: "当前角色",
        children: ROLE_LABELS[session.admin.role],
      },
      {
        key: "expires",
        label: "会话到期",
        children: formatDateTime(session.expiresAt),
      },
      {
        key: "id",
        label: "管理员 ID",
        children: <code>{session.admin.id}</code>,
      },
    ],
    [session],
  );

  async function toggleCaptcha(nextValue: boolean) {
    setBusy("captcha");
    setError(null);
    setNotice(null);
    try {
      const updated = await adminApi.updateLoginSecuritySettings(nextValue);
      setCaptchaEnabled(updated.captchaEnabled);
      setNotice(
        updated.captchaEnabled
          ? "登录验证码已开启，下次登录时生效"
          : "登录验证码已关闭",
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  async function saveUsername(values: UsernameFields) {
    setBusy("username");
    setError(null);
    setNotice(null);
    try {
      const updated = await adminApi.updateUsername(values);
      onSessionUpdated(updated);
      setEditing(null);
      setNotice("管理员账号已更新");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  async function savePassword(values: PasswordFields) {
    setBusy("password");
    setError(null);
    setNotice(null);
    try {
      const updated = await adminApi.changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      onSessionUpdated(updated);
      passwordForm.resetFields();
      setEditing(null);
      setNotice("密码已更新，其他管理会话已撤销");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  function changeEditor(next: "username" | "password" | null) {
    if (busy) return;
    setError(null);
    setNotice(null);
    setEditing(next);
  }
  return (
    <PageContainer
      title="账号安全"
      breadcrumb={{ items: adminBreadcrumb("security") }}
    >
      {!editing && <Feedback error={error} success={notice} />}
      <Flex vertical gap={16}>
        <ProCard
          title="当前登录信息"
          extra={<Tag color="blue">{ROLE_LABELS[session.admin.role]}</Tag>}
        >
          <Descriptions
            className="admin-record"
            size="small"
            column={md ? 2 : 1}
            items={identityItems}
          />
        </ProCard>
        <ProCard title="安全设置">
          <div className="control-stack">
            <div className="control-row">
              <div>
                <strong>登录账号</strong>
                <span>
                  使用独立管理员账号登录，支持字母、数字、下划线和点。
                </span>
              </div>
              <Button
                disabled={!!busy}
                onClick={() => changeEditor("username")}
              >
                修改账号
              </Button>
            </div>
            <div className="control-row">
              <div>
                <strong>登录密码</strong>
                <span>修改后保留当前会话，撤销其他管理会话。</span>
              </div>
              <Button
                disabled={!!busy}
                onClick={() => changeEditor("password")}
              >
                修改密码
              </Button>
            </div>
            <div className="control-row">
              <div>
                <strong>登录验证码</strong>
                <span>
                  {session.admin.role === "super_admin"
                    ? "开启后，所有管理员登录时都需要输入 5 位图片验证码。"
                    : "由超级管理员统一配置。"}
                </span>
              </div>
              {session.admin.role === "super_admin" &&
                (captchaError ? (
                  <Typography.Text type="danger">
                    {captchaError}
                  </Typography.Text>
                ) : (
                  <Switch
                    aria-label="要求图片验证码"
                    checked={captchaEnabled ?? false}
                    loading={busy === "captcha" || captchaEnabled === null}
                    disabled={busy !== null || captchaEnabled === null}
                    onChange={(checked) => void toggleCaptcha(checked)}
                    checkedChildren="开启"
                    unCheckedChildren="关闭"
                  />
                ))}
            </div>
          </div>
        </ProCard>
      </Flex>
      <Modal
        title={editing === "username" ? "修改管理员账号" : "修改登录密码"}
        open={!!editing}
        footer={null}
        destroyOnHidden
        maskClosable={false}
        onCancel={() => changeEditor(null)}
      >
        <Feedback error={error} />
        {editing === "username" && (
          <Form<UsernameFields>
            disabled={!!busy}
            preserve={false}
            layout="vertical"
            requiredMark={false}
            initialValues={{ username: session.admin.username }}
            onFinish={(values) => void saveUsername(values)}
          >
            <Form.Item
              label="登录账号"
              name="username"
              rules={[
                { required: true, message: "请输入登录账号" },
                { min: 3, max: 30, message: "账号长度应为 3-30 位" },
                {
                  pattern: /^[A-Za-z0-9_.]+$/,
                  message: "仅支持字母、数字、下划线和点",
                },
              ]}
            >
              <Input autoComplete="username" />
            </Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              loading={busy === "username"}
              disabled={busy !== null}
            >
              保存账号
            </Button>
          </Form>
        )}
        {editing === "password" && (
          <>
            {" "}
            <Typography.Paragraph type="secondary">
              更新后将撤销其他管理会话。
            </Typography.Paragraph>
            <Form
              form={passwordForm}
              disabled={!!busy}
              preserve={false}
              layout="vertical"
              requiredMark={false}
              onFinish={(values) => void savePassword(values)}
            >
              <Form.Item
                label="当前密码"
                name="currentPassword"
                rules={[{ required: true, message: "请输入当前密码" }]}
              >
                <Input.Password autoComplete="current-password" />
              </Form.Item>
              <Form.Item
                label="新密码"
                name="newPassword"
                rules={[
                  { required: true, message: "请输入新密码" },
                  { min: 12, message: "新密码至少需要 12 位" },
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                label="确认新密码"
                name="confirmPassword"
                dependencies={["newPassword"]}
                rules={[
                  { required: true, message: "请再次输入新密码" },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      return !value || getFieldValue("newPassword") === value
                        ? Promise.resolve()
                        : Promise.reject(new Error("两次输入的新密码不一致"));
                    },
                  }),
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Button
                type="primary"
                htmlType="submit"
                loading={busy === "password"}
                disabled={busy !== null}
              >
                更新密码
              </Button>
            </Form>
          </>
        )}
      </Modal>
    </PageContainer>
  );
}
