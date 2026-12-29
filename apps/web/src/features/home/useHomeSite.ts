import { useEffect, useState } from "react";
import type { PublicSiteConfigResponse } from "@ai-canvas-cloud/contracts/site-config";
import { FALLBACK_SITE_CONFIG, fetchPublicSiteConfig } from "@/api/siteConfig";

const themeKey = "ai-canvas-home-theme";
export function useHomeSite(enabled: boolean) {
  const [site, setSite] =
    useState<PublicSiteConfigResponse>(FALLBACK_SITE_CONFIG);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let refreshTimer: number | undefined;
    const refresh = async () => {
      const value = await fetchPublicSiteConfig();
      if (!active) return;
      setSite(value);
      if (value.assets.favicon?.url) {
        const icon =
          document.querySelector<HTMLLinkElement>('link[rel="icon"]') ??
          document.createElement("link");
        icon.rel = "icon";
        icon.href = value.assets.favicon.url;
        icon.type = value.assets.favicon.mimeType;
        if (!icon.parentNode) document.head.appendChild(icon);
      }
      document.title = value.config.siteName;
      document.documentElement.dataset.siteThemePreset =
        value.config.themePreset;
      const expiries = [
        value.assets.logo?.expiresAt,
        value.assets.favicon?.expiresAt,
      ]
        .filter((item): item is string => Boolean(item))
        .map((item) => new Date(item).getTime())
        .filter(Number.isFinite);
      const delay =
        expiries.length > 0
          ? Math.max(60_000, Math.min(...expiries) - Date.now() - 30_000)
          : 5 * 60_000;
      refreshTimer = window.setTimeout(() => void refresh(), delay);
    };
    void refresh();
    return () => {
      active = false;
      if (refreshTimer) window.clearTimeout(refreshTimer);
    };
  }, [enabled]);
  const config = site.config;
  const logoUrl = site.assets.logo?.url ?? "/brand/ai-canvas-mark.png";

  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(themeKey);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      /* In-memory switching remains available. */
    }
    return null;
  });
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    if (!enabled) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [enabled]);
  const preference = theme ?? config.themePreset;
  const dark = preference === "system" ? systemDark : preference === "dark";
  function toggle() {
    const next = dark ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      /* Storage disabled. */
    }
  }
  return { config, logoUrl, dark, toggle };
}
