import { MenuSurface } from "@/components/MenuSurface";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { SettingsSubdialog } from "@/components/toolbar/SettingsSubdialog";
import type { AuthSessionResponse } from "@ai-canvas-cloud/contracts";
import {
  Check,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  ShieldCheck,
  ShieldAlert,
  Settings,
  UserRound,
} from "lucide-react";
import { changeAuthPassword } from "./api";
import { ProfileHeader } from "./ProfileHeader";
import { useAuthStore } from "./useAuthStore";
import { saveBeforeNavigation } from "@/features/projectManager/saveBeforeNavigation";

import {
  useSettingsDialogStore,
  type SettingsCategoryId,
} from "@/store/useSettingsDialogStore";
import { SETTINGS_CATEGORIES } from "@/components/toolbar/settingsModel";
import { themeClasses } from "@/styles/themeClasses";

import {
  SettingsGroup,
  SettingsRow,
} from "@/components/toolbar/SettingsLayout";

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    try {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error("Clipboard API timed out")),
            750,
          );
        }),
      ]);
      return;
    } catch {
      // Some embedded browsers expose Clipboard API without resolving writes.
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();

  const copied = document.execCommand("copy");
  textarea.remove();

  if (!copied) {
    throw new Error("浏览器未允许复制");
  }
}

function PasswordChangeDialog({
  onClose,
  onPasswordChanged,
}: {
  onClose: () => void;
  onPasswordChanged: () => Promise<void>;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (password !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }

    if (currentPassword === password) {
      setError("新密码不能与当前密码相同");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      await changeAuthPassword({
        currentPassword,
        newPassword: password,
      });
      await onPasswordChanged();
    } catch (changeError) {
      setError(
        changeError instanceof Error
          ? changeError.message
          : "密码修改失败，请稍后重试。",
      );
      setIsSubmitting(false);
    }
  };

  return (
    <SettingsSubdialog
      id="account-password-change-heading"
      title="修改密码"
      closeLabel="关闭修改密码窗口"
      description="修改后，所有设备都需要重新登录。"
      initialFocus="#account-password-current"
      onClose={onClose}
      busy={isSubmitting}
      size="compact"
      footer={
        <>
          <button
            type="button"
            className="sc-button"
            onClick={onClose}
            disabled={isSubmitting}
          >
            取消
          </button>
          <button
            type="submit"
            form="sc-password"
            className="sc-button sc-primary"
            disabled={isSubmitting}
          >
            {isSubmitting && <Loader2 className="animate-spin" size={14} />}
            {isSubmitting ? "正在修改…" : "修改密码"}
          </button>
        </>
      }
    >
      <form
        id="sc-password"
        className="sc-form"
        onSubmit={(event) => void handleSubmit(event)}
      >
        <label className="sc-field">
          当前密码
          <input
            id="account-password-current"
            type="password"
            required
            disabled={isSubmitting}
            autoComplete="current-password"
            className="sc-input"
            value={currentPassword}
            minLength={10}
            onChange={(event) => {
              setCurrentPassword(event.target.value);
              setError(null);
            }}
            placeholder="输入当前密码"
          />
        </label>
        <div className="sc-field">
          <label htmlFor="sc-new-password">新密码</label>
          <div className="relative">
            <input
              id="sc-new-password"
              type={showPassword ? "text" : "password"}
              required
              disabled={isSubmitting}
              autoComplete="new-password"
              className="sc-input"
              style={{ paddingRight: 40 }}
              value={password}
              minLength={10}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
              placeholder="至少 10 个字符"
            />
            <button
              type="button"
              className="sc-icon absolute right-1 top-1/2 -translate-y-1/2"
              aria-label={showPassword ? "隐藏新密码" : "显示新密码"}
              onClick={() => setShowPassword((current) => !current)}
            >
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>
        <label className="sc-field">
          确认新密码
          <input
            type={showPassword ? "text" : "password"}
            required
            disabled={isSubmitting}
            autoComplete="new-password"
            className="sc-input"
            value={confirmPassword}
            minLength={10}
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              setError(null);
            }}
            placeholder="再次输入新密码"
          />
        </label>
        {error && (
          <p role="alert" className="sc-error">
            {error}
          </p>
        )}
      </form>
    </SettingsSubdialog>
  );
}

const quickLinks = ["models", "tasks"] as const;
const accountLinks = ["storage", "devices"] as const;

const itemClass =
  "flex w-full items-center gap-2.5 rounded-lg text-left text-[13px] text-[var(--text-secondary)] hover:bg-[var(--control-bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-violet-muted)]";
const rowClass = `${itemClass} min-h-10 px-3 sm:min-h-9`;

export function AccountMenu() {
  const session = useAuthStore((state) => state.session);
  const logout = useAuthStore((state) => state.logout);
  const openSettings = useSettingsDialogStore((state) => state.open);
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const startAtEnd = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    const items =
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if (items?.length) items[startAtEnd.current ? items.length - 1 : 0].focus();
    const dismissOutside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menuRef.current?.contains(event.target)
      )
        setIsOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [isOpen]);

  if (!session) return null;

  const closeMenu = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };
  const openCategory = (category?: SettingsCategoryId) => {
    closeMenu();
    openSettings(category);
  };

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    // Keep canvas shortcuts such as Delete inactive while the menu has focus.
    event.stopPropagation();
    if (event.key === "Tab") {
      closeMenu();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]',
      ),
    );
    const current = items.findIndex((item) => item === event.target);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        next = (current + 1) % items.length;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        next = (current + items.length - 1) % items.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  const { username, email } = session.user;
  return (
    <div
      ref={menuRef}
      className="relative"
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setIsOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        title={username}
        aria-label="用户菜单"
        aria-haspopup="menu"
        aria-controls={isOpen ? "canvas-account-menu" : undefined}
        aria-expanded={isOpen}
        onClick={() => {
          startAtEnd.current = false;
          setIsOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.stopPropagation();
          startAtEnd.current = event.key === "ArrowUp";
          setIsOpen(true);
        }}
        className={`${themeClasses.iconButton} h-8 w-8 rounded-md ${isOpen ? themeClasses.iconButtonActive : ""}`}
      >
        <UserRound size={14} />
      </button>

      <MenuSurface
        open={isOpen}
        anchorRef={triggerRef}
        id="canvas-account-menu"
        role="menu"
        aria-label="用户菜单"
        onKeyDown={navigate}
        className={`absolute right-0 top-full z-50 w-[248px] overflow-x-hidden p-1.5 overscroll-contain [scrollbar-width:thin] ${themeClasses.floatingPanel}`}
      >
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-label="个人资料"
          title="个人资料"
          aria-describedby="canvas-account-identity"
          className={`${itemClass} group px-2.5 py-2.5`}
          onClick={() => openCategory("account")}
        >
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[var(--accent-violet-soft)] text-base font-semibold text-[var(--accent-violet-strong)]"
          >
            {username.trim().charAt(0).toUpperCase() || "U"}
          </span>
          <span id="canvas-account-identity" className="min-w-0 flex-1">
            <span
              className="block truncate font-semibold text-[var(--text-primary)]"
              title={username}
            >
              {username}
            </span>
            <span
              className="mt-0.5 block truncate text-[11px] text-[color-mix(in_srgb,var(--text-secondary)_55%,var(--text-muted))]"
              title={email}
            >
              {email}
            </span>
          </span>
          <ChevronRight
            size={15}
            className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
          />
        </button>

        <div
          role="group"
          aria-label="常用功能"
          className="grid grid-cols-2 gap-1.5 px-1 pb-2.5 pt-1"
        >
          {quickLinks.map((id) => {
            const { Icon, label } = SETTINGS_CATEGORIES[id];
            return (
              <button
                key={id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => openCategory(id)}
                className={`${itemClass} min-h-10 justify-center bg-[var(--control-bg)] sm:min-h-9`}
              >
                <Icon
                  size={15}
                  className="shrink-0 text-[var(--accent-violet-strong)]"
                />
                {label}
              </button>
            );
          })}
        </div>

        <div className="border-y border-[var(--border-subtle)] py-1.5">
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={rowClass}
            onClick={() => openCategory()}
          >
            <Settings size={15} />
            设置
          </button>
          {accountLinks.map((id) => {
            const { Icon, label } = SETTINGS_CATEGORIES[id];
            return (
              <button
                key={id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={rowClass}
                onClick={() => openCategory(id)}
              >
                <Icon size={15} />
                {label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={`${rowClass} mt-1.5 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-300`}
          onClick={() => {
            void saveBeforeNavigation(async () => {
              setIsOpen(false);
              await logout();
            });
          }}
        >
          <LogOut size={15} />
          退出登录
        </button>
      </MenuSurface>
    </div>
  );
}

export function AccountSettingsPanel() {
  const session = useAuthStore((state) => state.session);

  if (!session) {
    return null;
  }

  return <AccountSettingsContent session={session} />;
}

export function AccountSettingsContent({
  session,
}: {
  session: AuthSessionResponse;
}) {
  const logout = useAuthStore((state) => state.logout);
  const setActiveCategory = useSettingsDialogStore(
    (state) => state.setActiveCategory,
  );
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">(
    "idle",
  );
  const [isPasswordChangeOpen, setIsPasswordChangeOpen] = useState(false);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyResetTimerRef.current) {
        clearTimeout(copyResetTimerRef.current);
      }
    },
    [],
  );

  const scheduleCopyStateReset = () => {
    if (copyResetTimerRef.current) {
      clearTimeout(copyResetTimerRef.current);
    }

    copyResetTimerRef.current = setTimeout(() => {
      setCopyState("idle");
      copyResetTimerRef.current = null;
    }, 2_000);
  };

  const handleCopyUserNumber = async () => {
    try {
      await copyTextToClipboard(String(session.user.userNumber));
      setCopyState("copied");
    } catch {
      setCopyState("error");
    } finally {
      scheduleCopyStateReset();
    }
  };

  const handlePasswordChange = () => {
    setIsPasswordChangeOpen(true);
  };

  const handlePasswordChanged = async () => {
    await logout();
    window.location.assign("/auth/login");
  };

  return (
    <>
      <ProfileHeader session={session} />
      <SettingsGroup title="账号信息">
        <SettingsRow label="邮箱地址" hint={session.user.email}>
          <span className="sc-tag" data-pending={!session.user.emailVerified}>
            {session.user.emailVerified ? (
              <ShieldCheck size={13} />
            ) : (
              <ShieldAlert size={13} />
            )}
            {session.user.emailVerified ? "邮箱已验证" : "邮箱待验证"}
          </span>
        </SettingsRow>
        <SettingsRow
          label="用户编号"
          hint={
            <>
              <span className="font-mono">UID {session.user.userNumber}</span>
              {copyState === "error" && (
                <span role="alert" className="ml-2 text-red-500">
                  复制失败，请重试。
                </span>
              )}
              {copyState === "copied" && (
                <span role="status" className="sr-only">
                  用户编号已复制
                </span>
              )}
            </>
          }
        >
          <button
            className="sc-button"
            type="button"
            aria-label={
              copyState === "copied" ? "用户编号已复制" : "复制用户编号"
            }
            onClick={() => void handleCopyUserNumber()}
          >
            {copyState === "copied" ? <Check size={13} /> : <Copy size={13} />}
            {copyState === "copied" ? "已复制" : "复制"}
          </button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="账号安全">
        <SettingsRow
          label="登录密码"
          hint="修改密码后，所有设备都需要重新登录。"
        >
          <button
            type="button"
            className="sc-button"
            onClick={handlePasswordChange}
          >
            修改密码
          </button>
        </SettingsRow>
        <SettingsRow label="登录设备" hint="查看当前设备和历史登录记录。">
          <button
            type="button"
            className="sc-button"
            onClick={() => setActiveCategory("devices")}
          >
            管理设备
            <ChevronRight size={13} />
          </button>
        </SettingsRow>
      </SettingsGroup>
      {isPasswordChangeOpen ? (
        <PasswordChangeDialog
          onClose={() => setIsPasswordChangeOpen(false)}
          onPasswordChanged={handlePasswordChanged}
        />
      ) : null}
    </>
  );
}
