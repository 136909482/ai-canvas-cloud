import { create } from "zustand";

export const SETTINGS_GROUPS = [
  { title: "账号", categories: ["account", "devices"] },
  { title: "模型与服务", categories: ["models", "credits", "modelHealth"] },
  { title: "工作区", categories: ["canvas", "appearance", "storage"] },
  { title: "记录与社区", categories: ["tasks", "community"] },
] as const;

export type SettingsCategoryId =
  (typeof SETTINGS_GROUPS)[number]["categories"][number];
export const EXPOSED_SETTINGS_CATEGORY_IDS =
  SETTINGS_GROUPS.flatMap<SettingsCategoryId>((group) => group.categories);

const EXPOSED_SETTINGS_CATEGORIES = new Set(EXPOSED_SETTINGS_CATEGORY_IDS);

function normalizeExposedCategory(category: SettingsCategoryId) {
  return EXPOSED_SETTINGS_CATEGORIES.has(category) ? category : "account";
}

interface SettingsDialogStore {
  isOpen: boolean;
  activeCategory: SettingsCategoryId;
  showDirectory: boolean;
  backToDirectory: () => void;
  open: (category?: SettingsCategoryId) => void;
  close: () => void;
  setActiveCategory: (category: SettingsCategoryId) => void;
}

export const useSettingsDialogStore = create<SettingsDialogStore>((set) => ({
  isOpen: false,
  activeCategory: "account",
  showDirectory: false,
  backToDirectory: () => set({ showDirectory: true }),
  open: (category) =>
    set((state) => ({
      isOpen: true,
      showDirectory: category === undefined,
      activeCategory: normalizeExposedCategory(
        category ?? state.activeCategory,
      ),
    })),
  close: () => set({ isOpen: false }),
  setActiveCategory: (category) =>
    set({
      showDirectory: false,
      activeCategory: normalizeExposedCategory(category),
    }),
}));
