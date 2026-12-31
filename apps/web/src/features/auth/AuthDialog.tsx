import { useEffect, type ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import type { useHomeSite } from "@/features/home/useHomeSite";
import dayArt from "@/features/home/art/summit.webp";
import nightArt from "@/features/home/art/work4.webp";
import dayBanner from "@/features/home/art/mobile-day.webp";
import nightBanner from "@/features/home/art/mobile-night.webp";
import { HomeHeadline } from "@/features/home/HomeHero";
import "./AuthDialog.css";

const steps = {
  login: {
    title: "欢迎回来",
    description: "登录后，继续你的创作。",
    focus: "#auth-identifier",
  },
  register: {
    title: "创建账号",
    description: "注册后，即可在不同设备上访问你的项目。",
    focus: "#auth-username",
  },
  forgot: {
    title: "找回密码",
    description: "填写注册邮箱，获取 6 位验证码。",
    focus: "#auth-email",
  },
  reset: {
    title: "重置密码",
    description: "输入邮箱验证码，设置新的登录密码。",
    focus: "#auth-email:placeholder-shown, #password-reset-email-code",
  },
};

export type AuthMode = keyof typeof steps;

export function AuthDialog({
  site,
  mode,
  isSubmitting,
  onClose,
  children,
}: {
  site: ReturnType<typeof useHomeSite>;
  mode: AuthMode;
  isSubmitting: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const step = steps[mode];
  const dialog = useDialogFocus<HTMLElement>(
    true,
    () => {
      if (!isSubmitting) onClose();
    },
    step.focus,
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <div className="auth-modal-backdrop" role="presentation">
      <section
        ref={dialog}
        className="auth-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        aria-describedby="auth-modal-description"
        aria-busy={isSubmitting}
        data-mode={site.dark ? "dark" : "light"}
        data-step={mode}
      >
        <button
          type="button"
          className="auth-modal__close"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div className="auth-modal__cover" aria-hidden="true">
          <picture>
            <source
              media="(max-width: 720px)"
              srcSet={site.dark ? nightBanner : dayBanner}
            />
            <img src={site.dark ? nightArt : dayArt} alt="" />
          </picture>
          <div className="auth-modal__brand">
            <img src={site.logoUrl} alt="" width="30" height="30" />
            <span>{site.config.shortName}</span>
          </div>
          <div className="auth-modal__writing">
            <HomeHeadline headline={site.config.home.headline} />
          </div>
        </div>
        <div className="auth-modal__body" key={mode}>
          <h2 id="auth-modal-title">{step.title}</h2>
          <p id="auth-modal-description">{step.description}</p>
          {children}
        </div>
      </section>
    </div>
  );
}

export function AuthField({
  id,
  label,
  icon: Icon,
  action,
  hint,
  children,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  action?: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="auth-field">
      <label className="auth-field__heading" htmlFor={id}>
        {label}
      </label>
      <div className="auth-field__control">
        <Icon aria-hidden="true" size={17} />
        {children}
      </div>
      {action ? <div className="auth-field__action">{action}</div> : null}
      {hint}
    </div>
  );
}
