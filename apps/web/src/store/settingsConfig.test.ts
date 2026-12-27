import assert from "node:assert/strict";
import test from "node:test";
import {
  fromWorkspaceConfigFile,
  normalizeConfig,
  toWorkspaceConfigFile,
} from "./settingsConfig.ts";

test("v2 settings config keeps provider keys and model identity local", () => {
  const config = normalizeConfig({
    defaultModelEntryId: "model-entry",
    providerProfiles: [
      {
        id: "provider-entry",
        name: "Provider",
        protocol: "openai-compatible",
        authMode: "bearer",
        baseUrl: "https://example.com/v1",
        enabled: true,
        imageRequestMode: "sync",
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    providerApiKeys: { "provider-entry": " secret " },
    modelEntries: [
      {
        id: "model-entry",
        providerProfileId: "provider-entry",
        modelId: "model-a",
        displayName: "Model A",
        category: "image",
        source: "manual",
        status: "available",
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });

  assert.equal(config.providerApiKeys["provider-entry"], "secret");
  assert.equal(config.defaultModelEntryId, "model-entry");
  assert.equal(toWorkspaceConfigFile(config).version, 1);
  assert.deepEqual(Object.keys(toWorkspaceConfigFile(config)), [
    "version",
    "storage",
  ]);
});

test("default providers are present and existing official profiles are not duplicated", () => {
  const emptyConfig = normalizeConfig();
  assert.equal(
    emptyConfig.providerProfiles.some(
      (profile) => profile.id === "builtin-provider-deepseek",
    ),
    true,
  );

  const existingConfig = normalizeConfig({
    providerProfiles: [
      {
        id: "existing-deepseek",
        name: "My DeepSeek",
        protocol: "openai-compatible",
        authMode: "bearer",
        baseUrl: "https://api.deepseek.com/v1/",
        enabled: true,
        imageRequestMode: "sync",
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  assert.equal(
    existingConfig.providerProfiles.filter((profile) =>
      profile.baseUrl.startsWith("https://api.deepseek.com/v1"),
    ).length,
    1,
  );
});

test("standard providers normalize to bearer and preserve OpenAI polling mode", () => {
  const config = normalizeConfig({
    providerProfiles: [
      {
        id: "openai-provider",
        name: "OpenAI legacy",
        protocol: "openai-compatible",
        authMode: "x-api-key",
        baseUrl: "https://example.com/v1",
        enabled: true,
        imageRequestMode: "async",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "dashscope-provider",
        name: "DashScope legacy",
        protocol: "dashscope",
        authMode: "none",
        baseUrl: "https://dashscope.aliyuncs.com/api/v1",
        enabled: true,
        imageRequestMode: "async",
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: "custom-provider",
        name: "Custom",
        protocol: "custom-http-image-v1",
        authMode: "x-api-key",
        baseUrl: "https://custom.example.com",
        enabled: true,
        imageRequestMode: "async",
        createdAt: 3,
        updatedAt: 3,
      },
    ],
    providerApiKeys: {
      "openai-provider": "openai-key",
      "dashscope-provider": "dashscope-key",
      "custom-provider": "custom-key",
    },
  });

  const openai = config.providerProfiles.find(
    (profile) => profile.id === "openai-provider",
  );
  const dashscope = config.providerProfiles.find(
    (profile) => profile.id === "dashscope-provider",
  );
  const custom = config.providerProfiles.find(
    (profile) => profile.id === "custom-provider",
  );

  assert.equal(openai?.authMode, "bearer");
  assert.equal(openai?.imageRequestMode, "async");
  assert.equal(dashscope?.authMode, "bearer");
  assert.equal(dashscope?.imageRequestMode, "sync");
  assert.equal(custom?.authMode, "x-api-key");
  assert.equal(custom?.imageRequestMode, "sync");
  assert.deepEqual(config.providerApiKeys, {
    "openai-provider": "openai-key",
    "dashscope-provider": "dashscope-key",
    "custom-provider": "custom-key",
  });
});

test("deleted model bindings remain available for node-level recovery UI", () => {
  const config = normalizeConfig({
    localModelBindings: {
      "local:11111111-1111-4111-8111-111111111111": "deleted-entry",
    },
  });

  assert.deepEqual(config.localModelBindings, {
    "local:11111111-1111-4111-8111-111111111111": "deleted-entry",
  });
});

test("last used model ids are normalized by category", () => {
  const config = normalizeConfig({
    defaultModelEntryId: "image-entry",
    lastUsedModelEntryIds: {
      chat: "chat-entry",
      image: "image-entry",
      video: "chat-entry",
    },
    providerProfiles: [
      {
        id: "provider-entry",
        name: "Provider",
        protocol: "openai-compatible",
        authMode: "bearer",
        baseUrl: "https://example.com/v1",
        enabled: true,
        imageRequestMode: "sync",
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    modelEntries: [
      {
        id: "chat-entry",
        providerProfileId: "provider-entry",
        modelId: "chat-model",
        displayName: "Chat Model",
        category: "chat",
        source: "manual",
        status: "available",
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "image-entry",
        providerProfileId: "provider-entry",
        modelId: "image-model",
        displayName: "Image Model",
        category: "image",
        source: "manual",
        status: "available",
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });

  assert.deepEqual(config.lastUsedModelEntryIds, {
    chat: "chat-entry",
    image: "image-entry",
  });
});

test("incoming edge animation defaults on and persists with workspace settings", () => {
  const defaultConfig = normalizeConfig();
  assert.equal(defaultConfig.storage.incomingEdgeAnimationEnabled, true);

  const disabledConfig = normalizeConfig({
    storage: { incomingEdgeAnimationEnabled: false },
  });
  assert.equal(disabledConfig.storage.incomingEdgeAnimationEnabled, false);
  assert.equal(
    toWorkspaceConfigFile(disabledConfig).storage.incomingEdgeAnimationEnabled,
    false,
  );
});

test("canvas edges default on for older preferences and persist when hidden", () => {
  assert.equal(normalizeConfig().storage.canvasEdgesEnabled, true);
  const legacyConfig = {
    ...toWorkspaceConfigFile(normalizeConfig()),
  };
  Reflect.deleteProperty(legacyConfig.storage, "canvasEdgesEnabled");
  assert.equal(
    fromWorkspaceConfigFile(legacyConfig)?.storage.canvasEdgesEnabled,
    true,
  );

  const disabledConfig = normalizeConfig({
    storage: { canvasEdgesEnabled: false },
  });
  const serializedConfig = toWorkspaceConfigFile(disabledConfig);
  assert.equal(disabledConfig.storage.canvasEdgesEnabled, false);
  assert.equal(serializedConfig.storage.canvasEdgesEnabled, false);
  assert.equal(
    fromWorkspaceConfigFile(serializedConfig)?.storage.canvasEdgesEnabled,
    false,
  );
});
