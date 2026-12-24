import { describe, expect, it } from "vitest";
import {
  publisherConfigSchema,
  recommendedModelsSchema,
  resolveAgentSettings,
  resolveAttachmentSettings,
  resolveEffectiveSettings,
  resolveRecommendedModels,
  userSettingsSchema,
} from "./configuration.js";

const publisher = {
  schemaVersion: 1,
  defaultProviderId: "deepseek",
  defaultModel: "deepseek-chat",
  defaultTemperature: 0.2,
  maxOutputTokens: 2048,
  providers: [
    {
      id: "deepseek",
      name: "DeepSeek",
      adapter: "deepseek",
      defaultModel: "deepseek-chat",
      requiresApiKey: true,
      supportsCustomBaseUrl: false,
      supportsModelDiscovery: true,
    },
    {
      id: "openai-compatible",
      name: "OpenAI-compatible",
      adapter: "openai-compatible",
      defaultModel: "gpt-4o-mini",
      requiresApiKey: true,
      supportsCustomBaseUrl: true,
      supportsModelDiscovery: true,
    },
  ],
} as const;

describe("resolveEffectiveSettings", () => {
  it("combines publisher and user resource lists by ID, with persisted disabling taking precedence", () => {
    const config = {
      ...publisher,
      mcpServers: [
        {
          id: "shared",
          name: "Publisher shared",
          endpoint: "https://publisher.example/mcp",
          enabled: true,
        },
        {
          id: "publisher-only",
          name: "Publisher only",
          endpoint: "https://tools.example/mcp",
        },
      ],
      skills: [{ id: "shared", name: "Publisher skill", enabled: true }],
    };
    const user = {
      schemaVersion: 1,
      mcpServers: [
        {
          id: "shared",
          name: "User shared",
          endpoint: "https://user.example/mcp",
          enabled: true,
        },
        {
          id: "user-only",
          name: "User only",
          endpoint: "http://localhost:3000/mcp",
          enabled: true,
        },
      ],
      skills: [{ id: "user-skill", name: "User skill" }],
      resourceOverrides: {
        mcpServers: { shared: false, removed: true },
        skills: { "user-skill": true },
      },
    };
    expect(resolveEffectiveSettings(config, user)).toMatchObject({
      mcpServers: [
        {
          id: "shared",
          name: "User shared",
          endpoint: "https://user.example/mcp",
          source: "user",
          enabled: false,
        },
        { id: "publisher-only", source: "publisher", enabled: false },
        { id: "user-only", source: "user", enabled: true },
      ],
      skills: [
        { id: "shared", source: "publisher", enabled: true },
        { id: "user-skill", source: "user", enabled: true },
      ],
    });
  });

  it("rejects ambiguous resource IDs and credentials or commands in server configuration", () => {
    const skill = { id: "shared", name: "Shared" };
    expect(
      publisherConfigSchema.safeParse({ ...publisher, skills: [skill, skill] })
        .success,
    ).toBe(false);
    for (const candidate of [
      { endpoint: "https://user:secret@example.com/mcp" },
      { endpoint: "https://example.com/mcp?token=secret" },
      { endpoint: "https://example.com/mcp", command: "node" },
    ]) {
      expect(
        publisherConfigSchema.safeParse({
          ...publisher,
          mcpServers: [{ ...skill, ...candidate }],
        }).success,
      ).toBe(false);
    }
  });

  it("applies user choices while preserving the provider's registered adapter", () => {
    const settings = resolveEffectiveSettings(publisher, {
      schemaVersion: 1,
      providerId: "openai-compatible",
      modelId: "custom-model",
      temperature: 0.7,
      maxOutputTokens: 4096,
      endpointOverrides: { "openai-compatible": "https://api.example.com/v1" },
    });

    expect(settings).toMatchObject({
      provider: {
        id: "openai-compatible",
        adapter: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
      },
      modelId: "custom-model",
      temperature: 0.7,
      maxOutputTokens: 4096,
    });
  });

  it("rejects non-loopback HTTP endpoints and unknown adapters", () => {
    expect(() =>
      resolveEffectiveSettings(publisher, {
        schemaVersion: 1,
        endpointOverrides: { "openai-compatible": "http://api.example.com/v1" },
      }),
    ).toThrow(/HTTPS/u);

    expect(() =>
      resolveEffectiveSettings(
        {
          ...publisher,
          providers: [{ ...publisher.providers[0], adapter: "arbitrary-code" }],
        },
        { schemaVersion: 1 },
      ),
    ).toThrow();
  });

  it("uses a publisher endpoint for named OpenAI-compatible providers", () => {
    const withXai = {
      ...publisher,
      providers: [
        ...publisher.providers,
        {
          id: "xai",
          name: "xAI",
          adapter: "openai-compatible",
          defaultBaseUrl: "https://api.x.ai/v1",
          defaultModel: "grok-4",
          requiresApiKey: true,
          supportsCustomBaseUrl: false,
          supportsModelDiscovery: true,
        },
      ],
    };
    const settings = resolveEffectiveSettings(withXai, {
      schemaVersion: 1,
      providerId: "xai",
    });
    expect(settings.provider.baseUrl).toBe("https://api.x.ai/v1");
    expect(settings.modelId).toBe("grok-4");

    expect(() =>
      resolveEffectiveSettings(withXai, {
        schemaVersion: 1,
        providerId: "xai",
        endpointOverrides: { xai: "https://elsewhere.example/v1" },
      }),
    ).toThrow(/custom endpoint/u);
  });

  it("rejects unsafe or misassigned publisher provider endpoints", () => {
    const named = {
      id: "acme",
      name: "Acme",
      adapter: "openai-compatible",
      defaultModel: "acme-1",
      requiresApiKey: true,
      supportsCustomBaseUrl: false,
      supportsModelDiscovery: false,
    };
    for (const provider of [
      { ...named, defaultBaseUrl: "http://api.acme.test/v1" },
      { ...named, defaultBaseUrl: "https://key@api.acme.test/v1" },
      { ...named, adapter: "deepseek" },
      { ...publisher.providers[0], defaultBaseUrl: "https://api.acme.test" },
    ]) {
      expect(
        publisherConfigSchema.safeParse({
          ...publisher,
          providers: [publisher.providers[0], provider],
        }).success,
      ).toBe(false);
    }
  });
});

describe("resolveRecommendedModels", () => {
  const config = publisherConfigSchema.parse(publisher);

  it("combines publisher and user suggestions by provider and identity", () => {
    const models = resolveRecommendedModels(
      config,
      {
        schemaVersion: 1,
        models: [
          { providerId: "deepseek", id: "a", displayName: "A" },
          { providerId: "deepseek", id: "b", displayName: "B" },
          { providerId: "unknown", id: "x", displayName: "X" },
        ],
      },
      {
        schemaVersion: 1,
        models: [
          { providerId: "deepseek", id: "a", displayName: "A (mine)" },
          { providerId: "deepseek", id: "b", displayName: "B", hidden: true },
          { providerId: "openai-compatible", id: "c", displayName: "C" },
        ],
      },
    );
    expect(models).toEqual({
      deepseek: [{ id: "a", displayName: "A (mine)", source: "user" }],
      "openai-compatible": [{ id: "c", displayName: "C", source: "user" }],
    });
    expect(
      resolveRecommendedModels(
        config,
        {
          schemaVersion: 1,
          models: [{ providerId: "deepseek", id: "a", displayName: "A" }],
        },
        undefined,
      ).deepseek?.[0]?.source,
    ).toBe("publisher");
  });

  it("passes through a declared context window and rejects implausible ones", () => {
    const catalog = {
      schemaVersion: 1,
      models: [
        {
          providerId: "deepseek",
          id: "a",
          displayName: "A",
          contextWindowTokens: 1_000_000,
        },
      ],
    } as const;
    expect(resolveRecommendedModels(config, catalog, undefined)).toEqual({
      deepseek: [
        {
          id: "a",
          displayName: "A",
          contextWindowTokens: 1_000_000,
          source: "publisher",
        },
      ],
    });
    for (const contextWindowTokens of [0, 12.5, 1e9]) {
      expect(
        recommendedModelsSchema.safeParse({
          ...catalog,
          models: [{ ...catalog.models[0], contextWindowTokens }],
        }).success,
      ).toBe(false);
    }
  });
});

describe("agent and attachment settings", () => {
  it("defaults to ask-tools and lets the user narrow but not widen presets", () => {
    expect(
      resolveAgentSettings(undefined, undefined).defaultPermissionPreset,
    ).toBe("ask-tools");
    const narrowed = resolveAgentSettings(
      { permissionPresets: ["read-only", "ask-tools"] },
      {
        permissionPresets: ["ask-tools", "unrestricted"],
        defaultPermissionPreset: "unrestricted",
      },
    );
    expect(narrowed).toMatchObject({
      defaultPermissionPreset: "ask-tools",
      permissionPresets: ["ask-tools"],
    });
  });

  it("reads presets saved before the unified vocabulary", () => {
    const parsed = userSettingsSchema.parse({
      schemaVersion: 1,
      agent: {
        defaultPermissionPreset: "autonomous",
        permissionPresets: ["ask-always", "autonomous"],
      },
    });
    expect(parsed.agent).toMatchObject({
      defaultPermissionPreset: "unrestricted",
      permissionPresets: ["ask-everything", "unrestricted"],
    });
    expect(
      userSettingsSchema.safeParse({
        schemaVersion: 1,
        agent: { defaultPermissionPreset: "workspace-safe" },
      }).success,
    ).toBe(false);
  });

  it("holds changes for inline review by default; the user zone overrides the publisher", () => {
    expect(resolveAgentSettings(undefined, undefined).review).toEqual({
      mode: "review",
      view: "inline",
      highlight: "theme",
      revealOnChange: true,
    });
    expect(
      resolveAgentSettings(
        { review: { mode: "auto-keep", view: "side-by-side" } },
        {
          review: { mode: "review", revealOnChange: false, highlight: "paper" },
        },
      ).review,
    ).toEqual({
      mode: "review",
      view: "side-by-side",
      highlight: "paper",
      revealOnChange: false,
    });
  });

  it("defaults to 6 files and 10 MB with user overrides", () => {
    expect(resolveAttachmentSettings(undefined, undefined)).toEqual({
      maxFiles: 6,
      maxTotalBytes: 10 * 1024 * 1024,
    });
    expect(
      resolveAttachmentSettings({ maxFiles: 4 }, { maxTotalMegabytes: 2 }),
    ).toEqual({ maxFiles: 4, maxTotalBytes: 2 * 1024 * 1024 });
  });
});
