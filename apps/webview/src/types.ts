export interface ProviderOption {
  readonly id: string;
  readonly name: string;
  readonly defaultModel: string;
  readonly requiresApiKey: boolean;
  readonly hasApiKey: boolean;
  readonly supportsCustomBaseUrl: boolean;
  readonly supportsModelDiscovery: boolean;
  readonly recommendedModels: readonly ModelOption[];
}

export interface ModelOption {
  readonly id: string;
  readonly displayName: string;
  readonly contextWindowTokens?: number | undefined;
  readonly source?: "publisher" | "user" | undefined;
}

export interface ConfigurationState {
  readonly ready: boolean;
  readonly providerId?: string | undefined;
  readonly modelId?: string | undefined;
  readonly temperature?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly endpointOverride?: string | undefined;
  readonly providers: readonly ProviderOption[];
  readonly models: readonly string[];
  readonly resources?:
    | {
        readonly mcpServers: readonly ResourceSettingView[];
        readonly skills: readonly ResourceSettingView[];
        readonly prompts?: readonly ResourceSettingView[] | undefined;
      }
    | undefined;
  readonly voice?: readonly VoiceProviderView[] | undefined;
  readonly appearance?: { readonly theme: Theme } | undefined;
  readonly configInfo?:
    | {
        readonly version: string;
        readonly issues: readonly ConfigIssue[];
        readonly canSave?: boolean | undefined;
      }
    | undefined;
  readonly preferences?: readonly PreferenceView[] | undefined;
  readonly memoryAvailable?: boolean | undefined;
}

export interface MemoryState {
  readonly enabled: boolean;
  readonly available: boolean;
  readonly records: readonly MemoryRecordView[];
  readonly truncated: boolean;
  readonly message?: string | undefined;
}
import type {
  ConfigIssue,
  MemoryRecordView,
  PreferenceView,
  ResourceSettingView,
  Theme,
  VoiceProviderView,
} from "@nexa-harness/runtime/protocol";
