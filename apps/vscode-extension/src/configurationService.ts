import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import * as vscode from "vscode";
import {
  fetchPublisherFolderManifest,
  resolvePublisherFolderRoot,
  versionFolderSync,
} from "@nexa-commons/sdk/config";
import { parseSkillMetadata } from "@nexa-commons/sdk/resources";
import {
  applyHarnessPreference,
  providerDefaultBaseUrl,
  recommendedModelsSchema,
  resolveEffectiveSettings,
  resolveRecommendedModels,
  publisherConfigSchema,
  userSettingsSchema,
  type EffectiveSettings,
  type EffectiveSkill,
  type HarnessPreferenceKey,
  type PermissionPreset,
  type PublisherConfig,
  type RecommendedModel,
  type RecommendedModels,
  type ReviewView,
  type ResourceSettingGroup,
  type UserSettings,
} from "@nexa-harness/runtime";
import { type Logger } from "./logging.js";

export const APP_NAMESPACE = "nexa-harness";
export const PUBLISHER_BASE_URL =
  "https://flex-coding-agent-config.sriyell.workers.dev/config";
const USER_ROOT = join(homedir(), ".nexa", "configs", "apps", APP_NAMESPACE);
const USER_SETTINGS_PATH = join(USER_ROOT, "user", "settings.json");
const PROVIDER_SECRET_PREFIX = "nexa-harness.provider.";
const DISMISSED_VERSION_KEY = "nexa-harness.dismissedPublisherVersion";
const DEFAULT_USER_SETTINGS: UserSettings = {
  schemaVersion: 1,
  endpointOverrides: {},
};
const CONFIG_FILENAME = join("app-config", "app-config.json");
const PROMPT_FILENAME = join("prompts", "assistant.md");
const MODELS_FILENAME = join("models", "recommended-models.json");
const MAX_CONFIG_BYTES = 256 * 1024;
const MAX_PROMPT_BYTES = 64 * 1024;
const MAX_MODELS_BYTES = 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const PUBLISHER_DIAGNOSTIC_CODES = new Set([
  "remote_config.version_unavailable",
  "remote_config.version_absent",
  "remote_config.version",
  "remote_config.version.first_sync",
  "remote_config.version.download",
  "remote_config.swap.locked",
]);

export interface ConfigSnapshot {
  readonly publisher: PublisherConfig;
  readonly settings: EffectiveSettings;
  readonly userSettings: UserSettings;
  readonly systemPrompt: string;
  readonly recommendedModels: Readonly<
    Record<string, readonly RecommendedModel[]>
  >;
  readonly version: string;
}

export interface ModelListResult {
  readonly models: readonly string[];
  readonly error?: string;
}

export class ConfigurationService {
  readonly #globalState: vscode.Memento;
  readonly #secrets: vscode.SecretStorage;
  readonly #logger: Logger;
  readonly #extensionVersion: string;
  readonly #configsRoot = USER_ROOT;
  readonly #versionFile = join(USER_ROOT, "version.txt");
  readonly #folderRoot = resolvePublisherFolderRoot(
    PUBLISHER_BASE_URL,
    APP_NAMESPACE,
  );
  #snapshot: ConfigSnapshot | undefined;
  #settingsUpdate: Promise<void> = Promise.resolve();

  constructor(context: vscode.ExtensionContext, logger: Logger) {
    this.#globalState = context.globalState;
    this.#secrets = context.secrets;
    this.#logger = logger;
    const version: unknown = context.extension.packageJSON?.version;
    this.#extensionVersion = typeof version === "string" ? version : "0.0.0";
  }

  get snapshot(): ConfigSnapshot {
    if (this.#snapshot === undefined)
      throw new Error("Publisher configuration is not ready.");
    return this.#snapshot;
  }

  async initialize(): Promise<{
    readonly snapshot: ConfigSnapshot;
    readonly source: "publisher" | "cached";
    readonly canFetchPublisherScripts: boolean;
  }> {
    this.#logger.log("info", "publisher.sync.started");
    let syncError: unknown;
    let remoteAvailable = false;
    let pendingPublisherUpdate = false;
    try {
      remoteAvailable = await versionFolderSync({
        configsRoot: this.#configsRoot,
        versionFile: this.#versionFile,
        folderRoot: this.#folderRoot,
        logger: {
          log: (level, code) =>
            this.#logger.log(
              level,
              PUBLISHER_DIAGNOSTIC_CODES.has(code)
                ? code
                : "publisher.sdk.diagnostic",
            ),
        },
        get: getWithTimeout,
        fetchFolderManifest: () =>
          fetchPublisherFolderManifest({
            manifestUrl: `${this.#folderRoot}/manifest.json`,
            get: getWithTimeout,
            appVersion: this.#extensionVersion,
          }),
        onUpdateAvailable: async ({ currentVersion, newVersion }) => {
          const answer = await vscode.window.showInformationMessage(
            `Nexa Harness configuration ${newVersion} is available (current ${currentVersion}).`,
            "Update",
            "Not now",
          );
          if (answer === "Not now") {
            await this.#globalState.update(DISMISSED_VERSION_KEY, newVersion);
            return false;
          }
          return answer === "Update";
        },
        getDismissedVersion: () => {
          // The SDK reaches this callback only when the remote version is newer.
          pendingPublisherUpdate = true;
          return this.#globalState.get<string>(DISMISSED_VERSION_KEY);
        },
        dismissVersion: async (version) =>
          this.#globalState.update(DISMISSED_VERSION_KEY, version),
        clearDismissedVersion: async () =>
          this.#globalState.update(DISMISSED_VERSION_KEY, undefined),
        saveState: async () => undefined,
        markSynced: () => {
          pendingPublisherUpdate = false;
          this.#logger.log("info", "publisher.sync.applied");
        },
        preservedZone: "user",
      });
    } catch (error) {
      syncError = error;
      this.#logger.log("warn", "publisher.sync.failed");
    }

    try {
      this.#snapshot = await this.#loadSnapshot();
      const source = remoteAvailable ? "publisher" : "cached";
      this.#logger.log("info", `publisher.config.ready.${source}`);
      return {
        snapshot: this.#snapshot,
        source,
        canFetchPublisherScripts: remoteAvailable && !pendingPublisherUpdate,
      };
    } catch (error) {
      if (syncError === undefined) syncError = error;
      this.#snapshot = undefined;
      throw new Error(
        `Publisher configuration is required before Nexa Harness can chat. Retry the download. ${safeErrorMessage(syncError)}`,
        { cause: error },
      );
    }
  }

  async retry(): ReturnType<ConfigurationService["initialize"]> {
    return this.initialize();
  }

  async saveSelection(
    providerId: string,
    modelId: string,
  ): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ userSettings }) => ({
      ...userSettings,
      providerId,
      modelId,
    }));
  }

  /** Sets or clears (with `null`) one user harness preference. */
  savePreference(
    key: HarnessPreferenceKey,
    value: number | boolean | null,
  ): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      if (
        key === "memory.enabled" &&
        value === true &&
        !settings.memory.available
      )
        throw new Error("The publisher has turned memory off for this app.");
      return applyHarnessPreference(userSettings, key, value);
    });
  }

  saveResourcePreference(
    group: ResourceSettingGroup,
    id: string,
    enabled: boolean,
  ): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      if (!settings[group].some((resource) => resource.id === id))
        throw new Error("This resource is no longer in the configuration.");
      const overrides = userSettings.resourceOverrides;
      return {
        ...userSettings,
        resourceOverrides: {
          ...overrides,
          [group]: { ...overrides?.[group], [id]: enabled },
        },
      };
    });
  }

  async readSkill(
    pinned: EffectiveSkill,
    signal: AbortSignal,
  ): Promise<string> {
    const active = () =>
      this.#snapshot?.settings.skills.some(
        (entry) =>
          entry.id === pinned.id &&
          entry.enabled &&
          entry.source === pinned.source,
      ) === true;
    if (!pinned.enabled || !active())
      throw new Error("This skill is no longer enabled.");

    const zone =
      pinned.source === "user"
        ? join(this.#configsRoot, "user")
        : this.#configsRoot;
    const requested = join(zone, "skills", pinned.id, "SKILL.md");
    try {
      const root = await realpath(this.#configsRoot);
      const expected = join(
        root,
        ...(pinned.source === "user" ? ["user"] : []),
        "skills",
        pinned.id,
        "SKILL.md",
      );
      const target = await realpath(requested);
      if (relative(expected, target) !== "")
        throw new Error("Skill path was redirected.");
      const file = await open(target, "r");
      try {
        const info = await file.stat();
        const verified = await realpath(requested);
        const current = await stat(verified);
        if (
          relative(expected, verified) !== "" ||
          info.dev !== current.dev ||
          info.ino !== current.ino
        )
          throw new Error("Skill path changed while opening.");
        const maxBytes = 24_000;
        if (!info.isFile() || info.size === 0 || info.size > maxBytes)
          throw new Error("Invalid skill file.");
        const bytes = Buffer.alloc(maxBytes + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead > maxBytes || bytesRead !== info.size)
          throw new Error("Skill changed while being read.");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(
          bytes.subarray(0, bytesRead),
        );
        const { body } = parseSkillMetadata(text, `${pinned.id}/SKILL.md`);
        if (body.trim().length === 0) throw new Error("Skill has no guidance.");
        signal.throwIfAborted();
        if (!active()) throw new Error("This skill is no longer enabled.");
        return body;
      } finally {
        await file.close();
      }
    } catch (error) {
      if (signal.aborted) signal.throwIfAborted();
      this.#logger.log("warn", "skills.read.failed", { reason: pinned.source });
      throw new Error(
        "Skill guidance is missing, invalid, or no longer enabled.",
        { cause: error },
      );
    }
  }

  /** Remembers the Agent permission preset as the user's default. */
  async savePermissionPreset(
    preset: PermissionPreset,
  ): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      if (settings.agent.defaultPermissionPreset === preset)
        return userSettings;
      return {
        ...userSettings,
        agent: { ...userSettings.agent, defaultPermissionPreset: preset },
      };
    });
  }

  /** Remembers how the user prefers to see pending Agent changes in the editor. */
  async saveReviewView(view: ReviewView): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      if (settings.agent.review.view === view) return userSettings;
      const agent = userSettings.agent;
      return {
        ...userSettings,
        agent: { ...agent, review: { ...agent?.review, view } },
      };
    });
  }

  async saveSettings(input: {
    readonly temperature: number;
    readonly maxOutputTokens: number;
    readonly endpointOverride: string;
  }): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      const endpointOverrides = { ...userSettings.endpointOverrides };
      const { id, supportsCustomBaseUrl } = settings.provider;
      const endpoint = input.endpointOverride.trim();
      if (endpoint.length === 0) {
        delete endpointOverrides[id];
      } else {
        if (!supportsCustomBaseUrl)
          throw new Error(
            "The selected provider does not support a custom endpoint.",
          );
        endpointOverrides[id] = endpoint;
      }
      return {
        ...userSettings,
        temperature: input.temperature,
        maxOutputTokens: input.maxOutputTokens,
        endpointOverrides,
      };
    });
  }

  async setApiKey(providerId: string): Promise<void> {
    const provider = this.#requireSnapshot().publisher.providers.find(
      (item) => item.id === providerId,
    );
    if (provider === undefined || !provider.requiresApiKey) {
      throw new Error(`Provider "${providerId}" does not accept an API key.`);
    }
    const key = await vscode.window.showInputBox({
      title: `Set ${provider.name} API key`,
      prompt:
        "The key is stored in VS Code SecretStorage and is never written to configuration or logs.",
      password: true,
      ignoreFocusOut: true,
      validateInput: (value) => {
        if (value.trim().length === 0) return "Enter a non-empty API key.";
        if (value.trim().length > 8_192)
          return "API keys must be 8,192 characters or fewer.";
        return undefined;
      },
    });
    if (key === undefined) return;
    await this.#secrets.store(
      `${PROVIDER_SECRET_PREFIX}${providerId}`,
      key.trim(),
    );
  }

  async getApiKey(providerId: string): Promise<string | undefined> {
    return this.#secrets.get(`${PROVIDER_SECRET_PREFIX}${providerId}`);
  }

  async hasApiKey(providerId: string): Promise<boolean> {
    return (await this.getApiKey(providerId)) !== undefined;
  }

  async discoverModels(providerId: string): Promise<ModelListResult> {
    const settings = this.#requireSnapshot().settings;
    if (providerId !== settings.provider.id) {
      const selected = this.#requireSnapshot().publisher.providers.find(
        (provider) => provider.id === providerId,
      );
      if (selected === undefined || !selected.supportsModelDiscovery) {
        return {
          models: [],
          error: "Model discovery is unavailable for this provider.",
        };
      }
    }
    const provider = this.#requireSnapshot().publisher.providers.find(
      (item) => item.id === providerId,
    );
    if (provider === undefined || !provider.supportsModelDiscovery) {
      return {
        models: [],
        error: "Model discovery is unavailable for this provider.",
      };
    }
    const baseUrl =
      providerId === settings.provider.id
        ? settings.provider.baseUrl
        : providerDefaultBaseUrl(provider);
    const endpoint = `${baseUrl.replace(/\/+$/u, "")}/models`;
    const apiKey = await this.getApiKey(providerId);
    if (provider.requiresApiKey && apiKey === undefined) {
      return {
        models: [],
        error: `Set an API key for ${provider.name} to discover models.`,
      };
    }
    try {
      const response = await getWithTimeout(
        endpoint,
        apiKey === undefined
          ? {}
          : {
              headers: { Authorization: `Bearer ${apiKey}` },
            },
      );
      if (!response.ok)
        return {
          models: [],
          error: `Provider model discovery failed (HTTP ${response.status}).`,
        };
      const text = await readBoundedResponseText(response, MAX_MODELS_BYTES);
      return { models: parseModelList(JSON.parse(text)) };
    } catch {
      this.#logger.log("warn", "provider.models.failed");
      return {
        models: [],
        error:
          "Could not load models. Check the endpoint and network, then try again.",
      };
    }
  }

  async refreshUserSettings(): Promise<ConfigSnapshot> {
    this.#snapshot = await this.#loadSnapshot();
    return this.#snapshot;
  }

  #requireSnapshot(): ConfigSnapshot {
    if (this.#snapshot === undefined)
      throw new Error("Publisher configuration is not ready.");
    return this.#snapshot;
  }

  async #loadSnapshot(): Promise<ConfigSnapshot> {
    const version = (await readBoundedText(this.#versionFile, 512)).trim();
    if (version.length === 0 || /[\r\n]/u.test(version))
      throw new Error("Publisher version file is invalid.");
    const publisherRaw = await readBoundedJson(
      join(this.#configsRoot, CONFIG_FILENAME),
      MAX_CONFIG_BYTES,
    );
    const publisher = publisherConfigSchema.parse(publisherRaw);
    const userSettings = await readUserSettings();
    const settings = resolveEffectiveSettings(publisher, userSettings);
    const systemPrompt = await readSystemPrompt(this.#configsRoot);
    const recommendedModels = resolveRecommendedModels(
      publisher,
      await this.#readModelCatalog(
        join(this.#configsRoot, MODELS_FILENAME),
        "publisher",
      ),
      await this.#readModelCatalog(
        join(USER_ROOT, "user", MODELS_FILENAME),
        "user",
      ),
    );
    return {
      publisher,
      userSettings,
      settings,
      systemPrompt,
      recommendedModels,
      version,
    };
  }

  // Model suggestions are optional; an invalid catalog is ignored so chat still starts.
  async #readModelCatalog(
    path: string,
    zone: "publisher" | "user",
  ): Promise<RecommendedModels | undefined> {
    try {
      return recommendedModelsSchema.parse(
        await readBoundedJson(path, MAX_CONFIG_BYTES),
      );
    } catch (error) {
      if (!isMissingFile(error))
        this.#logger.log("warn", `models.catalog.invalid.${zone}`);
      return undefined;
    }
  }

  #updateSettings(
    update: (snapshot: ConfigSnapshot) => UserSettings,
  ): Promise<ConfigSnapshot> {
    const operation = this.#settingsUpdate.then(async () => {
      const snapshot = this.#requireSnapshot();
      const updated = update(snapshot);
      if (updated === snapshot.userSettings) return snapshot;
      const userSettings = userSettingsSchema.parse(updated);
      const settings = resolveEffectiveSettings(
        snapshot.publisher,
        userSettings,
      );
      await atomicWrite(
        USER_SETTINGS_PATH,
        `${JSON.stringify(userSettings, null, 2)}\n`,
      );
      this.#snapshot = { ...snapshot, userSettings, settings };
      return this.#snapshot;
    });
    this.#settingsUpdate = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }
}

export function publisherFolderRoot(): string {
  return resolvePublisherFolderRoot(PUBLISHER_BASE_URL, APP_NAMESPACE);
}

/**
 * Install location for verified publisher scripts. The script toolbox restores
 * this folder from its separate cache if the configuration sync removes it.
 */
export function publisherScriptsDir(): string {
  return join(USER_ROOT, "scripts");
}

/**
 * Reads one file of the hosted signed script release at
 * `<publisher>/config/nexa-harness/scripts/<path>`. The release lives beside the
 * folder manifest, not in it, and is authenticated by its Ed25519 signature.
 */
export async function readPublisherScriptFile(
  path: string,
  limit: number,
): Promise<Uint8Array | undefined> {
  const url = `${publisherFolderRoot()}/scripts/${path
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  const response = await getWithTimeout(url);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (Number(response.headers.get("content-length") ?? 0) > limit)
    throw new Error("Script release file exceeds its limit.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > limit)
    throw new Error("Script release file exceeds its limit.");
  return bytes;
}

function getWithTimeout(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal =
    init.signal === undefined || init.signal === null
      ? timeout
      : AbortSignal.any([init.signal, timeout]);
  return fetch(url, {
    ...init,
    redirect: "error",
    signal,
  });
}

async function readBoundedJson(
  path: string,
  maxBytes: number,
): Promise<unknown> {
  return JSON.parse(await readBoundedText(path, maxBytes));
}

async function readBoundedText(
  path: string,
  maxBytes: number,
): Promise<string> {
  const fileInfo = await stat(path);
  if (fileInfo.size > maxBytes)
    throw new Error("Configuration file exceeds the size limit.");
  const text = await readFile(path, "utf8");
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new Error("Configuration file exceeds the size limit.");
  }
  return text;
}

async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    const error = new Error("Provider model response exceeded the size limit.");
    try {
      await response.body?.cancel(error);
    } catch (cancelError) {
      throw new AggregateError([error, cancelError], error.message, {
        cause: cancelError,
      });
    }
    throw error;
  }
  const reader = response.body?.getReader();
  if (reader === undefined)
    throw new Error("Provider model response has no body.");
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        const error = new Error(
          "Provider model response exceeded the size limit.",
        );
        try {
          await reader.cancel(error);
        } catch (cancelError) {
          throw new AggregateError([error, cancelError], error.message, {
            cause: cancelError,
          });
        }
        throw error;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function readUserSettings(): Promise<UserSettings> {
  try {
    return userSettingsSchema.parse(
      await readBoundedJson(USER_SETTINGS_PATH, MAX_CONFIG_BYTES),
    );
  } catch (error) {
    if (isMissingFile(error)) return DEFAULT_USER_SETTINGS;
    throw new Error(`User settings are invalid: ${safeErrorMessage(error)}`, {
      cause: error,
    });
  }
}

async function readSystemPrompt(configsRoot: string): Promise<string> {
  const userPromptPath = join(USER_ROOT, "user", PROMPT_FILENAME);
  const publisherPromptPath = join(configsRoot, PROMPT_FILENAME);
  for (const path of [userPromptPath, publisherPromptPath]) {
    try {
      const prompt = await readBoundedText(path, MAX_PROMPT_BYTES);
      if (prompt.trim().length > 0) return prompt;
      throw new Error("Assistant prompt is empty.");
    } catch (error) {
      if (isMissingFile(error)) continue;
      throw error;
    }
  }
  throw new Error("Publisher assistant prompt is missing.");
}

async function atomicWrite(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, path);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

function parseModelList(value: unknown): readonly string[] {
  if (
    typeof value !== "object" ||
    value === null ||
    !("data" in value) ||
    !Array.isArray(value.data)
  ) {
    throw new Error("Provider returned an invalid model catalog.");
  }
  const ids = value.data.flatMap((entry) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("id" in entry) ||
      typeof entry.id !== "string"
    )
      return [];
    return [entry.id];
  });
  return [...new Set(ids)]
    .filter((id) => id.length > 0 && id.length <= 256)
    .slice(0, 500);
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown error.";
  return message.slice(0, 1_500);
}
