import "./settings.css";
import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, LogOut, X } from "lucide-react";
import {
  SETTINGS_GROUPS,
  useSettingsDialogStore,
} from "@/store/useSettingsDialogStore";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { saveBeforeNavigation } from "@/features/projectManager/saveBeforeNavigation";
import { StorageSettingsPanel } from "../StorageSettingsDialog";
import { AccountSettingsPanel } from "@/features/auth/AccountMenu";
import { CommunityPostingSettings } from "@/features/auth/CommunityPostingSettings";
import { DeviceSettingsPanel } from "@/features/auth/DeviceSettingsPanel";
import { TaskRecordsPanel } from "@/features/taskRecords/TaskRecordsPanel";
import { LocalVaultSettingsPanel } from "@/features/settings/LocalVaultSettingsPanel";
import { CreditSettingsPanel } from "@/features/officialGeneration/CreditSettingsPanel";
import { ModelHealthPanel } from "@/features/officialGeneration/ModelHealthPanel";
import { SETTINGS_CATEGORIES } from "./settingsModel";
import {
  CanvasPreferencesPanel,
  AppearancePanel,
} from "./CanvasPreferencesPanel";

const panels = {
  account: AccountSettingsPanel,
  devices: DeviceSettingsPanel,
  models: LocalVaultSettingsPanel,
  credits: CreditSettingsPanel,
  modelHealth: ModelHealthPanel,
  canvas: CanvasPreferencesPanel,
  appearance: AppearancePanel,
  storage: StorageSettingsPanel,
  tasks: TaskRecordsPanel,
  community: CommunityPostingSettings,
};

export function SettingsDialog() {
  const {
    activeCategory,
    setActiveCategory,
    close,
    showDirectory,
    backToDirectory,
  } = useSettingsDialogStore();
  const logout = useAuthStore((state) => state.logout);
  const ref = useDialogFocus<HTMLDivElement>(
    true,
    close,
    '[data-directory="true"] [aria-current="page"], [data-directory="false"] .sc-detail',
  );
  const contentRef = useRef<HTMLElement>(null);
  const Panel = panels[activeCategory];
  const title = SETTINGS_CATEGORIES[activeCategory].label;
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const heading = contentRef.current;
    if (!heading?.getClientRects().length) {
      root.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
    } else if (
      !root.contains(document.activeElement) ||
      !document.activeElement?.getClientRects().length
    ) {
      heading.focus();
    }
  }, [activeCategory, showDirectory, ref]);
  const closeButton = (
    <button type="button" className="sc-icon" aria-label="关闭" onClick={close}>
      <X size={17} />
    </button>
  );

  return (
    <div className="absolute inset-0 z-50 grid place-items-center overflow-hidden bg-black/35 backdrop-blur-sm">
      <div
        className="settings-center"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        ref={ref}
        data-directory={showDirectory}
      >
        <aside className="sc-sidebar">
          <div className="sc-title">
            <h2>设置</h2>
            <div className="md:hidden">{closeButton}</div>
          </div>
          <nav aria-label="设置分类">
            {SETTINGS_GROUPS.map((group) => (
              <section key={group.title}>
                <h3>{group.title}</h3>
                {group.categories.map((id) => {
                  const { Icon, label } = SETTINGS_CATEGORIES[id];
                  const active = id === activeCategory;
                  return (
                    <button
                      type="button"
                      key={id}
                      className="settings-nav-item"
                      data-testid={`settings-category-${id}`}
                      onClick={() => setActiveCategory(id)}
                      aria-label={label}
                      aria-current={active ? "page" : undefined}
                      aria-pressed={active}
                    >
                      <Icon size={15} />
                      {label}
                      <ChevronRight size={15} className="ml-auto md:hidden" />
                    </button>
                  );
                })}
              </section>
            ))}
          </nav>
          <button
            type="button"
            className="settings-nav-item sc-logout"
            data-testid="settings-logout-button"
            onClick={() => {
              void saveBeforeNavigation(async () => {
                close();
                await logout();
              });
            }}
          >
            <LogOut size={15} />
            退出登录
          </button>
        </aside>
        <section
          ref={contentRef}
          tabIndex={-1}
          aria-label={title}
          className="sc-detail"
        >
          <header className="sc-title">
            <button
              type="button"
              className="sc-icon sc-back"
              onClick={backToDirectory}
              aria-label="返回设置目录"
            >
              <ChevronLeft size={18} />
            </button>
            <h2>{title}</h2>
            {closeButton}
          </header>
          <div
            key={activeCategory}
            className={`settings-content-enter ${activeCategory === "models" ? "sc-models" : "sc-body"}`}
          >
            <Panel />
          </div>
        </section>
      </div>
    </div>
  );
}
