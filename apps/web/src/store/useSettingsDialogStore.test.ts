import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPOSED_SETTINGS_CATEGORY_IDS,
  useSettingsDialogStore,
} from "./useSettingsDialogStore.ts";

test("Vault and cloud task-record settings are exposed", () => {
  assert.deepEqual(EXPOSED_SETTINGS_CATEGORY_IDS, [
    "account",
    "devices",
    "models",
    "credits",
    "modelHealth",
    "canvas",
    "appearance",
    "storage",
    "tasks",
    "community",
  ]);

  const store = useSettingsDialogStore.getState();
  assert.equal(store.activeCategory, "account");
  store.open("models");
  assert.equal(useSettingsDialogStore.getState().activeCategory, "models");
  store.setActiveCategory("tasks");
  assert.equal(useSettingsDialogStore.getState().activeCategory, "tasks");
  store.close();
  store.open();
  assert.equal(useSettingsDialogStore.getState().showDirectory, true);
  assert.equal(useSettingsDialogStore.getState().activeCategory, "tasks");
  store.setActiveCategory("tasks");
  assert.equal(useSettingsDialogStore.getState().showDirectory, false);
  store.backToDirectory();
  assert.equal(useSettingsDialogStore.getState().showDirectory, true);
  store.open("credits");
  assert.equal(useSettingsDialogStore.getState().showDirectory, false);
  assert.equal(useSettingsDialogStore.getState().activeCategory, "credits");
  store.close();
});
