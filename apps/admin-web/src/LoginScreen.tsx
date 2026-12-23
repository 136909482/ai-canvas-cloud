import { useCallback, useEffect, useState } from "react";
import type { AdminLoginResponse } from "@ai-canvas-cloud/contracts";
import { Alert, Button, Form, Input, Tooltip } from "antd";
import { LockOutlined, UserOutlined, ReloadOutlined } from "@ant-design/icons";
import { LoginForm } from "@ant-design/pro-components";
import { adminApi, AdminApiError } from "./api";

type LoginFields = {
  username: string;
  password: string;
  captchaCode?: string;
};

function errorMessage(error: unknown) {
  return error instanceof AdminApiError
    ? error.message
    : "请求未完成，请稍后重试";
}

export function LoginScreen({
  onComplete,
}: {
  onComplete: (response: AdminLoginResponse) => void;
}) {
  const [form] = Form.useForm<LoginFields>();
  const [captcha, setCaptcha] = useState<Awaited<
    ReturnType<typeof adminApi.captcha>
  > | null>(null);
  const [captchaLoading, setCaptchaLoading] = useState(true);
  const [captchaReady, setCaptchaReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    setCaptchaReady(false);
    form.setFieldValue("captchaCode", "");
    try {
      setCaptcha(await adminApi.captcha());
      setCaptchaReady(true);
    } catch (cause) {
      setCaptcha(null);
      setError(errorMessage(cause));
    } finally {
      setCaptchaLoading(false);
    }
  }, [form]);

  useEffect(() => {
    void refreshCaptcha();
  }, [refreshCaptcha]);

  async function submit(values: LoginFields) {
    if (busy || captchaLoading || !captchaReady) return;
    setBusy(true);
    setError(null);
    try {
      onComplete(
        await adminApi.login(
          values.username,
          values.password,
          captcha?.enabled && captcha.challenge && values.captchaCode
            ? {
                challengeId: captcha.challenge.id,
                code: values.captchaCode,
              }
            : undefined,
        ),
      );
    } catch (cause) {
      setError(errorMessage(cause));
      await refreshCaptcha();
    } finally {
      form.setFieldValue("password", "");
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="admin-login-title">
        <LoginForm<LoginFields>
          logo={<img src="/brand/ai-canvas-mark.png" alt="" />}
          title="AI Canvas"
          subTitle={<h1 id="admin-login-title">管理员登录</h1>}
          containerStyle={{ padding: 0, height: "auto", overflow: "visible" }}
          contentStyle={{ width: "100%", minWidth: 0 }}
          form={form}
          layout="vertical"
          size="large"
          requiredMark={false}
          onFinish={submit}
          submitter={{
            searchConfig: { submitText: "登录" },
            submitButtonProps: {
              loading: busy,
              disabled: captchaLoading || !captchaReady,
            },
          }}
          message={
            error && (
              <Alert
                type="error"
                className="page-feedback"
                showIcon
                message={error}
                role="alert"
                action={
                  !captchaReady && !captchaLoading ? (
                    <Button
                      onClick={() => {
                        setError(null);
                        void refreshCaptcha();
                      }}
                    >
                      重试
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        >
          <Form.Item
            label="管理员账号"
            name="username"
            rules={[
              { required: true, message: "请输入管理员账号" },
              { min: 3, max: 30, message: "账号长度应为 3-30 位" },
            ]}
          >
            <Input
              prefix={<UserOutlined />}
              placeholder="请输入管理员账号"
              autoComplete="username"
              autoFocus
            />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[{ required: true, message: "请输入密码" }]}
          >
            <Input.Password
              prefix={<LockOutlined />}
              placeholder="请输入密码"
              autoComplete="current-password"
            />
          </Form.Item>
          {captcha?.enabled && captcha.challenge ? (
            <Form.Item
              label="验证码"
              name="captchaCode"
              rules={[
                { required: true, message: "请输入验证码" },
                { len: 5, message: "请输入 5 位验证码" },
              ]}
              normalize={(value: string) =>
                value.replace(/\D/g, "").slice(0, 5)
              }
            >
              <Input
                inputMode="numeric"
                autoComplete="off"
                maxLength={5}
                addonAfter={
                  <div className="captcha-addon">
                    <img
                      src={captcha.challenge.imageDataUrl}
                      alt="登录验证码"
                    />
                    <Tooltip title="刷新验证码">
                      <Button
                        type="text"
                        icon={<ReloadOutlined />}
                        loading={captchaLoading}
                        onClick={() => void refreshCaptcha()}
                        aria-label="刷新验证码"
                      />
                    </Tooltip>
                  </div>
                }
              />
            </Form.Item>
          ) : null}
        </LoginForm>
      </section>
    </main>
  );
}
