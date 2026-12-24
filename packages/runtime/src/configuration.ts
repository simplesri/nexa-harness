import { z } from "zod";
import {
  mergeCatalogZones,
  safeEndpointSchema,
} from "@nexa-commons/sdk/config/policy";
import {
  DEFAULT_THEME,
  themeSchema,
  type Theme,
} from "@nexa-commons/sdk/theme";
import {
  resolveMcpServers,
  resolvePrompts,
  resolveSkills,
  type EffectiveMcpServer,
  type EffectivePrompt,
  type EffectiveSkill,
  type McpCatalog,
  type PromptCatalogEntry,
  type SkillCatalogEntry,
} from "./configFolders.js";
import { SETTING_LIMITS } from "./settings.js";
import {
  DEFAULT_PERMISSION_PRESET,
  migratePermissionPreset,
  PERMISSION_PRESETS,
  type PermissionPreset,
} from "./permissions.js";
import {
  harnessPublisherFields,
  harnessUserFields,
  resolveHarnessSettings,
  type EffectiveHarnessSettings,
} from "./harnessSettings.js";

/** Code-owned bounds; configuration may tune attachments only inside them. */
export const ATTACHMENT_LIMITS = {
  maxFiles: { min: 1, max: 50, default: 6 },
  maxTotalMegabytes: { min: 1, max: 50, default: 10 },
} as const;

/** How applied Agent file changes are committed: held for review, or kept immediately. */
export const REVIEW_MODES = ["review", "auto-keep"] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];
/** Editor presentation for pending changes; the Changes tab is always available. */
export const REVIEW_VIEWS = ["inline", "side-by-side"] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];
/** Colours of the in-editor review highlights; `theme` follows the colour theme. */
export const REVIEW_HIGHLIGHTS = ["theme", "amber", "azure", "paper"] as const;
export type ReviewHighlight = (typeof REVIEW_HIGHLIGHTS)[number];

const reviewConfigSchema = z
  .object({
    mode: z.enum(REVIEW_MODES).optional(),
    view: z.enum(REVIEW_VIEWS).optional(),
    highlight: z.enum(REVIEW_HIGHLIGHTS).optional(),
    /** Opens the first change in the editor when the agent stages a file. */
    revealOnChange: z.boolean().optional(),
  })
  .strict();

/** Accepts identifiers stored before the unified vocabulary (`ask-always`, `autonomous`). */
const permissionPresetSchema = z.preprocess(
  (value) => migratePermissionPreset(value) ?? value,
  z.enum(PERMISSION_PRESETS),
);

const agentConfigSchema = z
  .object({
    defaultPermissionPreset: permissionPresetSchema.optional(),
    /** Presets offered in the UI; a user list can only narrow the publisher list. */
    permissionPresets: z.array(permissionPresetSchema).min(1).optional(),
    review: reviewConfigSchema.optional(),
  })
  .strict();

const attachmentsConfigSchema = z
  .object({
    maxFiles: z
      .number()
      .int()
      .min(ATTACHMENT_LIMITS.maxFiles.min)
      .max(ATTACHMENT_LIMITS.maxFiles.max)
      .optional(),
    maxTotalMegabytes: z
      .number()
      .min(ATTACHMENT_LIMITS.maxTotalMegabytes.min)
      .max(ATTACHMENT_LIMITS.maxTotalMegabytes.max)
      .optional(),
  })
  .strict();

const temperatureSchema = z
  .number()
  .min(SETTING_LIMITS.temperature.min)
  .max(SETTING_LIMITS.temperature.max);
const maxOutputTokensSchema = z
  .number()
  .int()
  .min(SETTING_LIMITS.maxOutputTokens.min)
  .max(SETTING_LIMITS.maxOutputTokens.max);

const safeEndpoint = safeEndpointSchema();

const providerIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const modelIdSchema = z.string().min(1).max(256);

const resourceFields = {
  id: providerIdSchema,
  name: z.string().trim().min(1).max(128),
  enabled: z.boolean().default(false),
};
const mcpServerSchema = z
  .object({ ...resourceFields, endpoint: safeEndpoint })
  .strict();
const skillSchema = z.object(resourceFields).strict();
const resourceOverridesSchema = z.record(providerIdSchema, z.boolean());

function resourceList<S extends typeof skillSchema | typeof mcpServerSchema>(
  schema: S,
) {
  return z
    .array(schema)
    .max(64)
    .refine(
      (entries) => new Set(entries.map(({ id }) => id)).size === entries.length,
      "Resource IDs must be unique within a configuration zone.",
    );
}

/** Inline lists predate the `mcp/` and `skills/` folders; still honoured. */
const resourceConfigFields = {
  mcpServers: resourceList(mcpServerSchema).optional(),
  skills: resourceList(skillSchema).optional(),
};

const appearanceSchema = z.object({ theme: themeSchema.optional() }).strict();

export const PROVIDER_ADAPTERS = ["deepseek", "openai-compatible"] as const;
export type ProviderAdapter = (typeof PROVIDER_ADAPTERS)[number];

const ADAPTER_BASE_URLS: Readonly<Record<ProviderAdapter, string>> = {
  deepseek: "https://api.deepseek.com",
  "openai-compatible": "https://api.openai.com/v1",
};

const providerSchema = z
  .object({
    id: providerIdSchema,
    name: z.string().min(1).max(128),
    adapter: z.enum(PROVIDER_ADAPTERS),
    defaultBaseUrl: safeEndpoint.optional(),
    defaultModel: modelIdSchema,
    requiresApiKey: z.boolean(),
    supportsCustomBaseUrl: z.boolean(),
    supportsModelDiscovery: z.boolean(),
  })
  .strict()
  .superRefine((provider, context) => {
    if (provider.adapter === "deepseek" && provider.id !== "deepseek") {
      context.addIssue({
        code: "custom",
        path: ["adapter"],
        message: "The DeepSeek adapter is reserved for the deepseek provider.",
      });
    }
    if (
      provider.adapter === "deepseek" &&
      provider.defaultBaseUrl !== undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["defaultBaseUrl"],
        message: "The DeepSeek adapter uses its built-in endpoint.",
      });
    }
    if (
      provider.supportsCustomBaseUrl &&
      provider.adapter !== "openai-compatible"
    ) {
      context.addIssue({
        code: "custom",
        path: ["supportsCustomBaseUrl"],
        message:
          "Only the OpenAI-compatible adapter supports a user-configured endpoint.",
      });
    }
    if (provider.adapter === "deepseek" && !provider.requiresApiKey) {
      context.addIssue({
        code: "custom",
        path: ["requiresApiKey"],
        message: "The DeepSeek adapter requires an API key.",
      });
    }
  });

export const publisherConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    defaultProviderId: z.string().min(1),
    defaultModel: z.string().min(1),
    defaultTemperature: temperatureSchema,
    maxOutputTokens: maxOutputTokensSchema,
    providers: z.array(providerSchema).min(1).max(50),
    agent: agentConfigSchema.optional(),
    attachments: attachmentsConfigSchema.optional(),
    appearance: appearanceSchema.optional(),
    ...resourceConfigFields,
    ...harnessPublisherFields,
  })
  .strict()
  .superRefine((config, context) => {
    const ids = new Set<string>();
    for (const provider of config.providers) {
      if (ids.has(provider.id)) {
        context.addIssue({
          code: "custom",
          path: ["providers"],
          message: `Duplicate provider id: ${provider.id}`,
        });
      }
      ids.add(provider.id);
    }
    if (!ids.has(config.defaultProviderId)) {
      context.addIssue({
        code: "custom",
        path: ["defaultProviderId"],
        message: "Default provider must be present in providers.",
      });
    }
  });

export const userSettingsSchema = z
  .object({
    schemaVersion: z.literal(1),
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    temperature: temperatureSchema.optional(),
    maxOutputTokens: maxOutputTokensSchema.optional(),
    endpointOverrides: z.record(z.string(), safeEndpoint).default({}),
    agent: agentConfigSchema.optional(),
    attachments: attachmentsConfigSchema.optional(),
    appearance: appearanceSchema.optional(),
    ...resourceConfigFields,
    ...harnessUserFields,
    resourceOverrides: z
      .object({
        mcpServers: resourceOverridesSchema.optional(),
        skills: resourceOverridesSchema.optional(),
        prompts: resourceOverridesSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type PublisherConfig = z.infer<typeof publisherConfigSchema>;
export type UserSettings = z.infer<typeof userSettingsSchema>;
export type ProviderConfig = z.infer<typeof providerSchema>;

export const MAX_RECOMMENDED_MODELS = 500;
/** Upper bound for a declared context window (tokens); rejects typos. */
export const MAX_CONTEXT_WINDOW_TOKENS = 100_000_000;

export const recommendedModelsSchema = z
  .object({
    schemaVersion: z.literal(1),
    models: z
      .array(
        z
          .object({
            providerId: providerIdSchema,
            id: modelIdSchema,
            displayName: z.string().min(1).max(128),
            contextWindowTokens: z
              .number()
              .int()
              .min(1_024)
              .max(MAX_CONTEXT_WINDOW_TOKENS)
              .optional(),
            hidden: z.boolean().optional(),
          })
          .strict(),
      )
      .max(MAX_RECOMMENDED_MODELS),
  })
  .strict()
  .superRefine((catalog, context) => {
    const seen = new Set<string>();
    for (const model of catalog.models) {
      const key = `${model.providerId}\u0000${model.id}`;
      if (seen.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["models"],
          message: `Duplicate recommended model: ${model.providerId}/${model.id}`,
        });
      }
      seen.add(key);
    }
  });

export type RecommendedModels = z.infer<typeof recommendedModelsSchema>;

export interface RecommendedModel {
  readonly id: string;
  readonly displayName: string;
  /** Publisher/user-declared context window; absent when unknown. */
  readonly contextWindowTokens?: number;
  /** Zone whose entry won; `user` also covers a user override of a publisher entry. */
  readonly source: "publisher" | "user";
}

/**
 * Combines publisher and user model suggestions per provider. A user entry
 * replaces the publisher entry with the same provider/model identity and
 * `hidden: true` removes it; entries for unconfigured providers are dropped.
 */
export function resolveRecommendedModels(
  publisher: PublisherConfig,
  publisherModels: RecommendedModels | undefined,
  userModels: RecommendedModels | undefined,
): Readonly<Record<string, readonly RecommendedModel[]>> {
  const providerIds = new Set(publisher.providers.map((item) => item.id));
  const result: Record<string, RecommendedModel[]> = {};
  const userEntries = new Set(userModels?.models);
  for (const model of mergeCatalogZones(
    publisherModels?.models,
    userModels?.models,
    (entry) => `${entry.providerId}\u0000${entry.id}`,
  )) {
    if (!providerIds.has(model.providerId)) continue;
    (result[model.providerId] ??= []).push({
      id: model.id,
      displayName: model.displayName,
      ...(model.contextWindowTokens === undefined
        ? {}
        : { contextWindowTokens: model.contextWindowTokens }),
      source: userEntries.has(model) ? "user" : "publisher",
    });
  }
  return result;
}

/** Endpoint used for a provider when the user has not overridden it. */
export function providerDefaultBaseUrl(provider: ProviderConfig): string {
  return provider.defaultBaseUrl ?? ADAPTER_BASE_URLS[provider.adapter];
}

export interface EffectiveReviewSettings {
  readonly mode: ReviewMode;
  readonly view: ReviewView;
  readonly highlight: ReviewHighlight;
  readonly revealOnChange: boolean;
}

export interface EffectiveAgentSettings {
  readonly defaultPermissionPreset: PermissionPreset;
  readonly permissionPresets: readonly PermissionPreset[];
  readonly review: EffectiveReviewSettings;
}

export interface EffectiveAttachmentSettings {
  readonly maxFiles: number;
  readonly maxTotalBytes: number;
}

export interface EffectiveSettings extends EffectiveHarnessSettings {
  readonly provider: ProviderConfig & { readonly baseUrl: string };
  readonly modelId: string;
  readonly temperature: number;
  readonly maxOutputTokens: number;
  readonly agent: EffectiveAgentSettings;
  readonly attachments: EffectiveAttachmentSettings;
  readonly mcpServers: readonly EffectiveMcpServer[];
  readonly skills: readonly EffectiveSkill[];
  readonly prompts: readonly EffectivePrompt[];
  readonly appearance: { readonly theme: Theme };
}

/** Parsed folder catalogs the host passes to {@link resolveEffectiveSettings}. */
export interface ConfigFolders {
  readonly mcp?: {
    readonly publisher?: McpCatalog | undefined;
    readonly user?: McpCatalog | undefined;
  };
  readonly skills?: {
    readonly publisher?: readonly SkillCatalogEntry[] | undefined;
    readonly user?: readonly SkillCatalogEntry[] | undefined;
  };
  readonly prompts?: readonly PromptCatalogEntry[];
}

/**
 * Resolves Agent permission options. The user zone may narrow the offered
 * presets and choose a default among them, but cannot add presets.
 */
export function resolveAgentSettings(
  publisher: PublisherConfig["agent"],
  user: UserSettings["agent"],
): EffectiveAgentSettings {
  const offered = publisher?.permissionPresets ?? PERMISSION_PRESETS;
  const narrowed =
    user?.permissionPresets === undefined
      ? offered
      : offered.filter((preset) => user.permissionPresets?.includes(preset));
  const permissionPresets = PERMISSION_PRESETS.filter((preset) =>
    (narrowed.length > 0 ? narrowed : offered).includes(preset),
  );
  const candidates = [
    user?.defaultPermissionPreset,
    publisher?.defaultPermissionPreset,
    DEFAULT_PERMISSION_PRESET,
  ];
  const defaultPermissionPreset =
    candidates.find(
      (preset): preset is PermissionPreset =>
        preset !== undefined && permissionPresets.includes(preset),
    ) ??
    permissionPresets[0] ??
    "read-only";
  const review: EffectiveReviewSettings = {
    mode: user?.review?.mode ?? publisher?.review?.mode ?? "review",
    view: user?.review?.view ?? publisher?.review?.view ?? "inline",
    highlight:
      user?.review?.highlight ?? publisher?.review?.highlight ?? "theme",
    revealOnChange:
      user?.review?.revealOnChange ?? publisher?.review?.revealOnChange ?? true,
  };
  return { defaultPermissionPreset, permissionPresets, review };
}

export function resolveAttachmentSettings(
  publisher: PublisherConfig["attachments"],
  user: UserSettings["attachments"],
): EffectiveAttachmentSettings {
  const maxFiles =
    user?.maxFiles ?? publisher?.maxFiles ?? ATTACHMENT_LIMITS.maxFiles.default;
  const megabytes =
    user?.maxTotalMegabytes ??
    publisher?.maxTotalMegabytes ??
    ATTACHMENT_LIMITS.maxTotalMegabytes.default;
  return { maxFiles, maxTotalBytes: Math.floor(megabytes * 1024 * 1024) };
}

export function resolveEffectiveSettings(
  rawPublisher: unknown,
  rawUserSettings: unknown,
  folders: ConfigFolders = {},
): EffectiveSettings {
  const publisher = publisherConfigSchema.parse(rawPublisher);
  const userSettings = userSettingsSchema.parse(rawUserSettings);
  const providerId = userSettings.providerId ?? publisher.defaultProviderId;
  const configuredProvider = publisher.providers.find(
    (provider) => provider.id === providerId,
  );
  if (configuredProvider === undefined) {
    throw new Error(
      `Selected provider "${providerId}" is not configured by the publisher.`,
    );
  }

  const endpointOverride = userSettings.endpointOverrides[providerId];
  if (
    endpointOverride !== undefined &&
    !configuredProvider.supportsCustomBaseUrl
  ) {
    throw new Error(
      `Provider "${providerId}" does not allow a custom endpoint.`,
    );
  }

  const baseUrl =
    endpointOverride ?? providerDefaultBaseUrl(configuredProvider);
  const provider = { ...configuredProvider, baseUrl };
  const modelId =
    userSettings.modelId ??
    (providerId === publisher.defaultProviderId
      ? publisher.defaultModel
      : provider.defaultModel);
  if (modelId.length > 256) {
    throw new Error("Selected model id exceeds the supported length.");
  }

  return Object.freeze({
    provider,
    modelId,
    temperature: userSettings.temperature ?? publisher.defaultTemperature,
    maxOutputTokens: userSettings.maxOutputTokens ?? publisher.maxOutputTokens,
    agent: resolveAgentSettings(publisher.agent, userSettings.agent),
    attachments: resolveAttachmentSettings(
      publisher.attachments,
      userSettings.attachments,
    ),
    mcpServers: resolveMcpServers({
      publisherInline: publisher.mcpServers,
      userInline: userSettings.mcpServers,
      publisherCatalog: folders.mcp?.publisher,
      userCatalog: folders.mcp?.user,
      overrides: userSettings.resourceOverrides?.mcpServers,
    }),
    skills: resolveSkills({
      publisherInline: publisher.skills,
      userInline: userSettings.skills,
      publisherFolder: folders.skills?.publisher,
      userFolder: folders.skills?.user,
      overrides: userSettings.resourceOverrides?.skills,
    }),
    prompts: resolvePrompts(
      folders.prompts,
      userSettings.resourceOverrides?.prompts,
    ),
    appearance: {
      theme:
        userSettings.appearance?.theme ??
        publisher.appearance?.theme ??
        DEFAULT_THEME,
    },
    ...resolveHarnessSettings(publisher, userSettings),
  });
}
