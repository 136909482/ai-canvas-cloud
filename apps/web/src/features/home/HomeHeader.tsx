import { useEffect, useRef, useState } from "react";
import { Moon, Sun, LogOut } from "lucide-react";
import type { AuthSessionResponse } from "@ai-canvas-cloud/contracts";
import type { SiteConfigDocument } from "@ai-canvas-cloud/contracts/site-config";
import { useAuthStore } from "@/features/auth/useAuthStore";
import type { HomeAction } from "./homeActions";
import s from "./HomePage.module.css";

export function HomeHeader({
  config,
  logoUrl,
  dark,
  toggle,
  session,
  active,
  home,
  act,
  login,
}: {
  config: SiteConfigDocument;
  logoUrl: string;
  dark: boolean;
  toggle: () => void;
  session: AuthSessionResponse | null;
  active: "home" | "projects" | "community";
  home: () => void;
  act: (action: HomeAction) => void;
  login: () => void;
}) {
  const [open, setOpen] = useState(false);
  const user = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!user.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <header>
      <button
        className={s.brand}
        aria-label={config.shortName + " 首页"}
        onClick={home}
      >
        <img src={logoUrl} alt="" width="33" height="33" />
        <span>{config.shortName}</span>
      </button>
      <nav aria-label="主导航">
        <button
          data-view="home"
          aria-current={active === "home" ? "page" : undefined}
          onClick={home}
        >
          首页
        </button>
        <button
          aria-current={active === "projects" ? "page" : undefined}
          onClick={() => act({ kind: "projects" })}
        >
          <span>
            <span className={s.long}>我的</span>项目
          </span>
        </button>
        <button
          aria-current={active === "community" ? "page" : undefined}
          onClick={() => act({ kind: "community" })}
        >
          <span>
            <span className={s.long}>灵感</span>社区
          </span>
        </button>
      </nav>
      <div className={s.user} ref={user}>
        <button
          className={s.scheme}
          aria-label={dark ? "切换到明亮模式" : "切换到暗黑模式"}
          onClick={toggle}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
        {session ? (
          <>
            <button
              ref={button}
              className={s.avatar}
              aria-label="账号菜单"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {session.user.username.slice(0, 1).toUpperCase()}
            </button>
            {open && (
              <div className={s.pop}>
                <strong>{session.user.username}</strong>
                <p>{session.user.email}</p>
                <button
                  className={s.logout}
                  onClick={() => void useAuthStore.getState().logout()}
                >
                  <LogOut />
                  退出登录
                </button>
              </div>
            )}
          </>
        ) : (
          <button className={s.account} onClick={login}>
            登录
            {config.features.registrationEnabled && (
              <span className={s.long}> / 注册</span>
            )}
          </button>
        )}
      </div>
    </header>
  );
}
