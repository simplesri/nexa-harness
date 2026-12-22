import { z } from "zod";
import { SETTING_LIMITS } from "./settings.js";

const temperatureSchema = z
  .number()
  .min(SETTING_LIMITS.temperature.min)
  .max(SETTING_LIMITS.temperature.max);
const maxOutputTokensSchema = z
  .number()
  .int()
  .min(SETTING_LIMITS.maxOutputTokens.min)
  .max(SETTING_LIMITS.maxOutputTokens.max);

const safeEndpoint = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.search.length === 0 &&
      url.hash.length === 0 &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  }, "Endpoint must use HTTPS, or HTTP on loopback.");

const providerIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const modelIdSchema = z.string().min(1).max(256);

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
  const merged = new Map<
    string,
    RecommendedModels["models"][number] & { readonly order: number }
  >();
  let order = 0;
  for (const model of [
    ...(publisherModels?.models ?? []),
    ...(userModels?.models ?? []),
  ]) {
    const key = `${model.providerId}\u0000${model.id}`;
    const previous = merged.get(key);
    merged.set(key, { ...model, order: previous?.order ?? order++ });
  }
  const result: Record<string, RecommendedModel[]> = {};
  for (const model of [...merged.values()].sort((a, b) => a.order - b.order)) {
    if (model.hidden === true || !providerIds.has(model.providerId)) continue;
    (result[model.providerId] ??= []).push({
      id: model.id,
      displayName: model.displayName,
      ...(model.contextWindowTokens === undefined
        ? {}
        : { contextWindowTokens: model.contextWindowTokens }),
    });
  }
  return result;
}

/** Endpoint used for a provider when the user has not overridden it. */
export function providerDefaultBaseUrl(provider: ProviderConfig): string {
  return provider.defaultBaseUrl ?? ADAPTER_BASE_URLS[provider.adapter];
}

export interface EffectiveSettings {
  readonly provider: ProviderConfig & { readonly baseUrl: string };
  readonly modelId: string;
  readonly temperature: number;
  readonly maxOutputTokens: number;
}

export function resolveEffectiveSettings(
  rawPublisher: unknown,
  rawUserSettings: unknown,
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
  });
}
