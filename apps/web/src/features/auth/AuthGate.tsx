import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import {
  AUTH_SESSION_EXPIRED_EVENT,
  CloudApiError,
} from "@/api/cloudApiClient";
import {
  requestAuthPasswordReset,
  resetAuthPassword,
  sendRegistrationEmailCode,
} from "./api";
import { HomePage } from "@/features/home/HomePage";
import type { HomeAction } from "@/features/home/homeActions";
import { useHomeSite } from "@/features/home/useHomeSite";
import { getPublicPageHref } from "@/features/public/publicPages";
import {
  SESSION_HEARTBEAT_INTERVAL_MS,
  shouldProbeSession,
} from "./sessionProbe";
import {
  getLoginConflictPresentation,
  parseLoginConflictDetails,
  type LoginConflict,
} from "./loginConflict";
import { AuthDialog, AuthField, type AuthMode } from "./AuthDialog";
import { useAuthStore } from "./useAuthStore";
import {
  isWorkspaceRoute,
  shouldLoadAuthenticatedApp,
  shouldShowAuthenticatedHome,
} from "./authenticatedAppLoading";
import { themeClasses } from "@/styles/themeClasses";

interface AuthGateProps {
  children: ReactNode;
}

const USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{2,29}$/;
const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "api",
  "root",
  "support",
  "system",
]);

function getUsernameValidationMessage(value: string) {
  if (!value) {
    return "请输入用户名";
  }

  if (!USERNAME_PATTERN.test(value)) {
    return "用户名需为 3–30 位，首字符为字母，仅支持字母、数字和下划线";
  }

  if (RESERVED_USERNAMES.has(value.toLocaleLowerCase("en-US"))) {
    return "该用户名不可使用，请更换后重试";
  }

  return null;
}

function getSubmitLabel(mode: AuthMode, pending: boolean) {
  if (pending) {
    if (mode === "login") {
      return "正在登录...";
    }

    if (mode === "register") {
      return "正在创建...";
    }

    if (mode === "forgot") {
      return "正在发送...";
    }

    return "正在重置...";
  }

  if (mode === "login") {
    return "登录";
  }

  if (mode === "register") {
    return "创建账号";
  }

  if (mode === "forgot") {
    return "发送验证码";
  }

  return "重置密码";
}

function getSubmitErrorMessage(mode: AuthMode, error: unknown) {
  if (mode === "login") {
    return "账号或密码错误";
  }

  if (
    mode === "register" &&
    error instanceof CloudApiError &&
    error.code === "USERNAME_UNAVAILABLE"
  ) {
    return "该用户名已被使用，请更换后重试。";
  }

  return error instanceof Error ? error.message : String(error);
}

export function AuthGate({ children }: AuthGateProps) {
  const status = useAuthStore((state) => state.status);
  const session = useAuthStore((state) => state.session);
  const checkSession = useAuthStore((state) => state.checkSession);
  const login = useAuthStore((state) => state.login);
  const register = useAuthStore((state) => state.register);
  const [mode, setMode] = useState<AuthMode>(() =>
    window.location.pathname === "/auth/reset-password" ? "reset" : "login",
  );
  const [isAuthOpen, setIsAuthOpen] = useState(
    () =>
      window.location.pathname === "/auth/reset-password" ||
      window.location.pathname === "/auth/login" ||
      isWorkspaceRoute(window.location.pathname),
  );
  const [homeAction, setHomeAction] = useState<HomeAction | null>(null);
  const consumeAction = useCallback(() => setHomeAction(null), []);
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState(() => {
    const resetEmail = window.sessionStorage.getItem(
      "ai-canvas-password-reset-email",
    );
    window.sessionStorage.removeItem("ai-canvas-password-reset-email");
    return resetEmail ?? "";
  });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [emailVerificationCode, setEmailVerificationCode] = useState("");
  const [acceptedTermsAndPrivacy, setAcceptedTermsAndPrivacy] = useState(false);
  const authenticated = shouldLoadAuthenticatedApp(
    status,
    Boolean(session),
    mode === "reset",
  );
  // The private community route shares the home navigation and theme.
  const showHomeShell =
    !authenticated ||
    Boolean(homeAction) ||
    window.location.pathname === "/community" ||
    shouldShowAuthenticatedHome(
      status,
      Boolean(session),
      mode === "reset",
      window.location.pathname,
    );
  const site = useHomeSite(status !== "checking" && showHomeShell);
  const registrationSiteConfig = site.config;
  const { registrationEmailVerificationRequired } =
    registrationSiteConfig.features;
  const [registrationCodeCooldown, setRegistrationCodeCooldown] = useState(0);
  const [isSendingRegistrationCode, setIsSendingRegistrationCode] =
    useState(false);
  const [passwordResetCode, setPasswordResetCode] = useState("");
  const [passwordResetCodeCooldown, setPasswordResetCodeCooldown] = useState(0);
  const [isSendingPasswordResetCode, setIsSendingPasswordResetCode] =
    useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [loginConflict, setLoginConflict] = useState<LoginConflict | null>(
    null,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const sessionProbeInFlightRef = useRef(false);
  const lastSessionProbeAtRef = useRef(0);

  const openAuth = (nextMode: Exclude<AuthMode, "reset">) => {
    setSubmitError(null);
    setSubmitMessage(null);
    setLoginConflict(null);

    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setMode(nextMode);
    setIsAuthOpen(true);
  };

  const closeAuth = useCallback(() => {
    if (isWorkspaceRoute(window.location.pathname)) {
      window.location.replace("/");
      return;
    }
    if (window.location.pathname.startsWith("/auth/")) {
      window.history.replaceState(null, "", "/");
    }

    setHomeAction(null);
    setIsAuthOpen(false);
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setMode("login");
    setEmailVerificationCode("");
    setAcceptedTermsAndPrivacy(false);
    setRegistrationCodeCooldown(0);
    setPasswordResetCode("");
    setPasswordResetCodeCooldown(0);
    window.sessionStorage.removeItem("ai-canvas-password-reset-email");
    setSubmitError(null);
    setSubmitMessage(null);
    setLoginConflict(null);
  }, []);

  useEffect(() => {
    void checkSession();
    return useAuthStore.subscribe((next, previous) => {
      if (!previous.session || !isWorkspaceRoute(window.location.pathname))
        return;
      if (!next.session) {
        // Never reuse the previous account's deep link on a subsequent login.
        window.history.replaceState(null, "", "/");
      } else if (
        window.location.pathname === "/canvas" &&
        (next.session.user.id !== previous.session.user.id ||
          next.session.workspace.id !== previous.session.workspace.id)
      ) {
        window.location.replace("/");
      }
    });
  }, [checkSession]);

  useEffect(() => {
    if (
      mode === "register" &&
      !registrationSiteConfig.features.registrationEnabled
    ) {
      setPassword("");
      setShowPassword(false);
      setMode("login");
    }
  }, [mode, registrationSiteConfig.features.registrationEnabled]);

  useEffect(() => {
    if (registrationCodeCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setRegistrationCodeCooldown((current) => Math.max(0, current - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [registrationCodeCooldown]);

  useEffect(() => {
    if (passwordResetCodeCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setPasswordResetCodeCooldown((current) => Math.max(0, current - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [passwordResetCodeCooldown]);

  useEffect(() => {
    const handleSessionExpired = () => {
      void checkSession();
    };

    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, handleSessionExpired);

    return () => {
      window.removeEventListener(
        AUTH_SESSION_EXPIRED_EVENT,
        handleSessionExpired,
      );
    };
  }, [checkSession]);

  useEffect(() => {
    if (status !== "authenticated" || mode === "reset") return;
    if (window.location.pathname === "/auth/login")
      window.history.replaceState(null, "", "/");
    setIsAuthOpen(false);
    setPassword("");
    setConfirmPassword("");
    setEmailVerificationCode("");
    setLoginConflict(null);
  }, [status, mode]);

  useEffect(() => {
    if (status !== "authenticated" || !session || mode === "reset") {
      return;
    }

    lastSessionProbeAtRef.current = Date.now();

    const probeSession = () => {
      const now = Date.now();

      if (
        !shouldProbeSession({
          now,
          lastProbeAt: lastSessionProbeAtRef.current,
          inFlight: sessionProbeInFlightRef.current,
        })
      ) {
        return;
      }

      sessionProbeInFlightRef.current = true;
      lastSessionProbeAtRef.current = now;

      void checkSession({ silent: true }).finally(() => {
        sessionProbeInFlightRef.current = false;
      });
    };

    const probeVisibleSession = () => {
      if (document.visibilityState === "visible") {
        probeSession();
      }
    };

    const heartbeatId = window.setInterval(
      probeVisibleSession,
      SESSION_HEARTBEAT_INTERVAL_MS,
    );
    window.addEventListener("focus", probeVisibleSession);
    document.addEventListener("visibilitychange", probeVisibleSession);

    return () => {
      window.clearInterval(heartbeatId);
      window.removeEventListener("focus", probeVisibleSession);
      document.removeEventListener("visibilitychange", probeVisibleSession);
    };
  }, [checkSession, mode, session, status]);

  const usernameValidationMessage =
    mode === "register" && username.length > 0
      ? getUsernameValidationMessage(username)
      : null;
  const loginConflictPresentation = loginConflict
    ? getLoginConflictPresentation(loginConflict)
    : null;

  const handleSendRegistrationCode = async () => {
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setSubmitError("请先输入有效的邮箱地址");
      return;
    }

    setSubmitError(null);
    setSubmitMessage(null);
    setIsSendingRegistrationCode(true);
    try {
      const result = await sendRegistrationEmailCode({
        email: normalizedEmail,
      });
      setRegistrationCodeCooldown(result.resendAfterSeconds);
      setSubmitMessage(
        result.resendAfterSeconds > 0
          ? "如果该邮箱可用于注册，验证码已发送，请查收邮箱。"
          : "请在提交注册前发送并填写邮箱验证码。",
      );
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSendingRegistrationCode(false);
    }
  };

  const handleSendPasswordResetCode = async () => {
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setSubmitError("请先输入有效的邮箱地址");
      return;
    }

    setSubmitError(null);
    setSubmitMessage(null);
    setIsSendingPasswordResetCode(true);
    try {
      await requestAuthPasswordReset({ email: normalizedEmail });
      setPasswordResetCodeCooldown(60);
      setSubmitMessage("如果这个邮箱存在，验证码已发送，请检查收件箱。");
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSendingPasswordResetCode(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);
    setSubmitMessage(null);
    setLoginConflict(null);

    if (mode === "register") {
      const validationMessage = getUsernameValidationMessage(username);
      if (validationMessage) {
        setSubmitError(validationMessage);
        return;
      }
      if (!acceptedTermsAndPrivacy) {
        setSubmitError("请先阅读并同意用户协议和隐私政策");
        return;
      }
      if (
        registrationEmailVerificationRequired &&
        !/^\d{6}$/.test(emailVerificationCode.trim())
      ) {
        setSubmitError("请输入 6 位邮箱验证码");
        return;
      }
    }

    setIsSubmitting(true);

    try {
      if (mode === "login") {
        await login({ identifier, password });
      } else if (mode === "register") {
        await register({
          username,
          email,
          password,
          acceptedTermsAndPrivacy,
          emailVerificationCode: registrationEmailVerificationRequired
            ? emailVerificationCode.trim()
            : undefined,
        });
      } else if (mode === "forgot") {
        await requestAuthPasswordReset({ email });
        setPasswordResetCodeCooldown(60);
        setPasswordResetCode("");
        setPassword("");
        setConfirmPassword("");
        setMode("reset");
        setSubmitMessage("如果这个邮箱存在，验证码已发送，请检查收件箱。");
      } else {
        if (!/^\d{6}$/.test(passwordResetCode.trim())) {
          throw new Error("请输入 6 位邮箱验证码");
        }

        if (password !== confirmPassword) {
          throw new Error("两次输入的新密码不一致");
        }

        await resetAuthPassword({
          email,
          code: passwordResetCode.trim(),
          password,
        });
        window.history.replaceState(null, "", "/");
        setPassword("");
        setConfirmPassword("");
        setPasswordResetCode("");
        setPasswordResetCodeCooldown(0);
        setShowPassword(false);
        setMode("login");
        await checkSession();
        setSubmitMessage("密码已重置，请用新密码登录。");
      }
    } catch (error) {
      if (
        mode === "login" &&
        error instanceof CloudApiError &&
        error.code === "ACTIVE_SESSION_EXISTS"
      ) {
        setLoginConflict(parseLoginConflictDetails(error.details));
      } else {
        setSubmitError(getSubmitErrorMessage(mode, error));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmLoginTakeover = async () => {
    setSubmitError(null);
    setIsSubmitting(true);

    try {
      await login({ identifier, password, force: true });
    } catch (error) {
      setLoginConflict(null);
      setSubmitError(getSubmitErrorMessage("login", error));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (status === "checking") {
    return (
      <div
        className={`flex min-h-screen items-center justify-center ${themeClasses.canvas}`}
      >
        <div
          className={`inline-flex items-center gap-2 text-sm ${themeClasses.textMuted}`}
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          正在恢复会话...
        </div>
      </div>
    );
  }

  if (!showHomeShell) return children;

  const codeId =
    mode === "reset"
      ? "password-reset-email-code"
      : "register-email-verification-code";
  const cooldown =
    mode === "reset" ? passwordResetCodeCooldown : registrationCodeCooldown;
  const sendingCode =
    mode === "reset" ? isSendingPasswordResetCode : isSendingRegistrationCode;

  return (
    <>
      <HomePage
        site={site}
        authOpen={isAuthOpen && !authenticated}
        key={
          authenticated
            ? session?.user.id + ":" + session?.workspace.id
            : "guest"
        }
        session={authenticated ? session : null}
        login={(action) => {
          if (action && isWorkspaceRoute(window.location.pathname)) {
            window.history.replaceState(null, "", "/");
          }
          setHomeAction(action ?? null);
          openAuth("login");
        }}
        resume={homeAction}
        consumed={consumeAction}
      />

      {isAuthOpen && !authenticated ? (
        <AuthDialog
          site={site}
          mode={mode}
          isSubmitting={isSubmitting}
          onClose={closeAuth}
        >
          <form onSubmit={handleSubmit} className="auth-modal__form">
            {mode === "login" ? (
              <AuthField
                id="auth-identifier"
                label="用户名或邮箱"
                icon={UserRound}
              >
                <input
                  id="auth-identifier"
                  value={identifier}
                  onChange={(event) => {
                    setIdentifier(event.target.value);
                    setSubmitError(null);
                    setLoginConflict(null);
                  }}
                  autoComplete="username"
                  required
                  placeholder="请输入用户名或邮箱"
                />
              </AuthField>
            ) : null}

            {mode === "register" ? (
              <AuthField
                id="auth-username"
                label="用户名"
                icon={UserRound}
                hint={
                  <p id="register-username-hint" className="auth-field__hint">
                    {usernameValidationMessage ??
                      "3–30 位，以字母开头，可包含数字和下划线"}
                  </p>
                }
              >
                <input
                  id="auth-username"
                  value={username}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    setSubmitError(null);
                  }}
                  autoComplete="username"
                  required
                  minLength={3}
                  maxLength={30}
                  pattern="[A-Za-z][A-Za-z0-9_]{2,29}"
                  aria-invalid={Boolean(usernameValidationMessage)}
                  aria-describedby="register-username-hint"
                  placeholder="hello_01"
                />
              </AuthField>
            ) : null}

            {mode !== "login" ? (
              <AuthField id="auth-email" label="邮箱" icon={Mail}>
                <input
                  id="auth-email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setSubmitError(null);
                    setSubmitMessage(null);
                  }}
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                />
              </AuthField>
            ) : null}

            {mode === "reset" ||
            (mode === "register" && registrationEmailVerificationRequired) ? (
              <AuthField id={codeId} label="邮箱验证码" icon={ShieldCheck}>
                <input
                  id={codeId}
                  value={
                    mode === "reset" ? passwordResetCode : emailVerificationCode
                  }
                  onChange={(event) => {
                    const code = event.target.value
                      .replace(/\D/g, "")
                      .slice(0, 6);
                    if (mode === "reset") setPasswordResetCode(code);
                    else setEmailVerificationCode(code);
                    setSubmitError(null);
                  }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  maxLength={6}
                  placeholder="000000"
                />
                <button
                  className="auth-field__code"
                  type="button"
                  onClick={
                    mode === "reset"
                      ? handleSendPasswordResetCode
                      : handleSendRegistrationCode
                  }
                  disabled={isSubmitting || sendingCode || cooldown > 0}
                >
                  {sendingCode
                    ? "发送中..."
                    : cooldown > 0
                      ? cooldown + " 秒后重发"
                      : mode === "reset"
                        ? "重新发送验证码"
                        : "发送验证码"}
                </button>
              </AuthField>
            ) : null}

            {mode !== "forgot" ? (
              <AuthField
                id="auth-password"
                label={mode === "reset" ? "新密码" : "密码"}
                icon={LockKeyhole}
                action={
                  mode === "login" ? (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setHomeAction(null);
                        openAuth("forgot");
                      }}
                    >
                      忘记密码？
                    </button>
                  ) : null
                }
              >
                <input
                  id="auth-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setSubmitError(null);
                    setLoginConflict(null);
                  }}
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  required
                  minLength={10}
                  placeholder={
                    mode === "login" ? "请输入密码" : "至少 10 个字符"
                  }
                />
                <button
                  className="auth-field__visibility"
                  type="button"
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </AuthField>
            ) : null}

            {mode === "reset" ? (
              <AuthField
                id="auth-confirm-password"
                label="确认新密码"
                icon={LockKeyhole}
              >
                <input
                  id="auth-confirm-password"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setSubmitError(null);
                  }}
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  placeholder="再次输入新密码"
                />
              </AuthField>
            ) : null}

            {mode === "register" ? (
              <div className="auth-registration-consent">
                <input
                  id="register-policy-consent"
                  type="checkbox"
                  checked={acceptedTermsAndPrivacy}
                  onChange={(event) => {
                    setAcceptedTermsAndPrivacy(event.target.checked);
                    setSubmitError(null);
                  }}
                  required
                />
                <label htmlFor="register-policy-consent">
                  我已阅读并同意
                  <a
                    href={getPublicPageHref(registrationSiteConfig, "terms")}
                    target="_blank"
                    rel="noreferrer"
                  >
                    《用户协议》
                  </a>
                  和
                  <a
                    href={getPublicPageHref(registrationSiteConfig, "privacy")}
                    target="_blank"
                    rel="noreferrer"
                  >
                    《隐私政策》
                  </a>
                </label>
              </div>
            ) : null}

            {submitError ? (
              <p className="auth-feedback" role="alert">
                {submitError}
              </p>
            ) : null}
            {submitMessage ? (
              <p className="auth-feedback" role="status">
                {submitMessage}
              </p>
            ) : null}

            {mode === "login" && loginConflictPresentation ? (
              <div role="alert" className="auth-conflict">
                <strong>
                  <ShieldAlert size={17} aria-hidden="true" />
                  {loginConflictPresentation.title}
                </strong>
                <p>{loginConflictPresentation.activity}</p>
                <p>
                  继续登录后，原设备会立即退出。你仍可在设备管理中查看该设备。
                </p>
                <div className="auth-conflict__actions">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setLoginConflict(null)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleConfirmLoginTakeover()}
                    className="auth-modal__submit"
                  >
                    {isSubmitting ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : null}
                    继续登录
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  (mode === "register" && !acceptedTermsAndPrivacy)
                }
                className="auth-modal__submit"
              >
                {getSubmitLabel(mode, isSubmitting)}
                {isSubmitting ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <ArrowRight size={17} aria-hidden="true" />
                )}
              </button>
            )}
          </form>

          {mode === "forgot" || mode === "reset" ? (
            <div className="auth-mode-switch">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  window.history.replaceState(null, "", "/");
                  openAuth("login");
                  setPasswordResetCode("");
                  setPasswordResetCodeCooldown(0);
                }}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                返回登录
              </button>
            </div>
          ) : registrationSiteConfig.features.registrationEnabled ? (
            <div className="auth-mode-switch">
              {mode === "login" ? "还没有账号？" : "已有账号？"}
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() =>
                  openAuth(mode === "login" ? "register" : "login")
                }
              >
                {mode === "login" ? "注册" : "登录"}
              </button>
            </div>
          ) : null}
        </AuthDialog>
      ) : null}
    </>
  );
}
