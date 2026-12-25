import { cp, lstat, readFile, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import * as vscode from "vscode";
import {
  ensureConfigGroups,
  fetchPublisherFolderManifest,
  projectConfigRoot,
  publisherConfigRoot,
  resolvePublisherFolderRoot,
  versionFolderSync,
} from "@nexa-commons/sdk/config";
import {
  parseSkillMetadata,
  readContainedFile,
} from "@nexa-commons/sdk/resources";
import {
  applyHarnessPreference,
  providerDefaultBaseUrl,
  recommendedModelsSchema,
  resolveEffectiveSettings,
  resolveRecommendedModels,
  publisherConfigSchema,
  userSettingsSchema,
  type ConfigFileGroup,
  type ConfigFolders,
  type ConfigIssue,
  type EffectiveSettings,
  type EffectiveSkill,
  type HarnessPreferenceKey,
  type PermissionPreset,
  type PublisherConfig,
  type RecommendedModel,
  type RecommendedModels,
  type ReviewHighlight,
  type ReviewView,
  type ResourceSettingGroup,
  type Theme,
  type UserSettings,
  type VoiceProviderView,
} from "@nexa-harness/runtime";
import {
  ConfigIssues,
  MAX_SKILL_BYTES,
  mergeVoiceProviders,
  mergeZonePrompts,
  readZoneMcp,
  readZonePrompts,
  readZoneSkills,
  readZoneVoice,
  type LoadedPrompts,
} from "./configFolderLoader.js";
import { atomicWrite } from "./atomicFile.js";
import { type Logger } from "./logging.js";

export const APP_NAMESPACE = "nexa-harness";
export const PUBLISHER_BASE_URL =
  "https://flex-coding-agent-config.sriyell.workers.dev/config";
const APP_HOME = join(homedir(), ".nexa");
/** The synced publisher tree; replaced wholesale by each sync. */
export const PUBLISHER_ROOT = publisherConfigRoot(APP_HOME);
const USER_SETTINGS_FILE = "settings.json";
const PROVIDER_SECRET_PREFIX = "nexa-harness.provider.";
const DISMISSED_VERSION_KEY = "nexa-harness.dismissedPublisherVersion";
const DEFAULT_USER_SETTINGS: UserSettings = {
  schemaVersion: 1,
  endpointOverrides: {},
};
const CONFIG_FILENAME = join("app-config", "app-config.json");
const MODELS_FILENAME = join("models", "recommended-models.json");
const MCP_FILENAME = join("mcp", "mcp.json");
const VOICE_FILENAME = join("voice", "providers.json");
const MAX_CONFIG_BYTES = 256 * 1024;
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
  /** Merged prompt sources with bodies; compose per turn with `composeSystemPrompt`. */
  readonly prompts: LoadedPrompts;
  readonly folders: ConfigFolders;
  readonly voice: readonly VoiceProviderView[];
  /** User (or optional publisher) files skipped because they are invalid. */
  readonly issues: readonly ConfigIssue[];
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
  readonly #configsRoot = PUBLISHER_ROOT;
  readonly #versionFile = join(PUBLISHER_ROOT, "version.txt");
  readonly #folderRoot = resolvePublisherFolderRoot(
    PUBLISHER_BASE_URL,
    APP_NAMESPACE,
  );
  #snapshot: ConfigSnapshot | undefined;
  #settingsUpdate: Promise<void> = Promise.resolve();
  #userRoot: string | undefined;

  constructor(
    context: vscode.ExtensionContext,
    logger: Logger,
    projectRoot?: string,
  ) {
    this.#globalState = context.globalState;
    this.#secrets = context.secrets;
    this.#logger = logger;
    this.#userRoot = projectConfigRoot(APP_HOME, projectRoot);
    const version: unknown = context.extension.packageJSON?.version;
    this.#extensionVersion = typeof version === "string" ? version : "0.0.0";
  }

  get snapshot(): ConfigSnapshot {
    if (this.#snapshot === undefined)
      throw new Error("Publisher configuration is not ready.");
    return this.#snapshot;
  }

  async initialize(options: { readonly force?: boolean } = {}): Promise<{
    readonly snapshot: ConfigSnapshot;
    readonly source: "publisher" | "cached";
    readonly canFetchPublisherScripts: boolean;
  }> {
    await ensureConfigGroups(this.#configsRoot);
    if (this.#userRoot !== undefined) await ensureConfigGroups(this.#userRoot);
    this.#logger.log("info", "publisher.sync.started");
    let syncError: unknown;
    let remoteAvailable = false;
    let pendingPublisherUpdate = false;
    try {
      remoteAvailable = await versionFolderSync({
        configsRoot: this.#configsRoot,
        versionFile: this.#versionFile,
        folderRoot: this.#folderRoot,
        ...(options.force === true ? { force: true } : {}),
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
        publisherOnly: true,
        backupsRoot: join(APP_HOME, "configs-backups"),
      });
    } catch (error) {
      syncError = error;
      this.#logger.log("warn", "publisher.sync.failed");
    }

    try {
      this.#snapshot = await this.#loadSnapshot(this.#userRoot);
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
    value: number | boolean | string | null,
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
      const entry = settings[group].find((resource) => resource.id === id);
      if (entry === undefined)
        throw new Error("This resource is no longer in the configuration.");
      if ("kind" in entry && entry.kind === "persona")
        throw new Error("The persona prompt cannot be turned off.");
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

    try {
      const text = await readContainedFile(
        pinned.source === "user" ? this.requireUserRoot() : this.#configsRoot,
        ["skills", pinned.id, "SKILL.md"],
        { maxBytes: MAX_SKILL_BYTES },
      );
      const { body } = parseSkillMetadata(text, `${pinned.id}/SKILL.md`);
      if (body.trim().length === 0) throw new Error("Skill has no guidance.");
      signal.throwIfAborted();
      if (!active()) throw new Error("This skill is no longer enabled.");
      return body;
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

  /** Remembers the review highlight colours chosen from the Command Palette. */
  async saveReviewHighlight(
    highlight: ReviewHighlight,
  ): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      if (settings.agent.review.highlight === highlight) return userSettings;
      const agent = userSettings.agent;
      return {
        ...userSettings,
        agent: { ...agent, review: { ...agent?.review, highlight } },
      };
    });
  }

  /** Remembers the colour theme in the user zone. */
  async saveTheme(theme: Theme): Promise<ConfigSnapshot> {
    return this.#updateSettings(({ settings, userSettings }) => {
      if (settings.appearance.theme === theme) return userSettings;
      return {
        ...userSettings,
        appearance: { ...userSettings.appearance, theme },
      };
    });
  }

  /** Absolute paths of the two configuration zones. */
  get roots(): { readonly publisher: string; readonly user?: string } {
    return {
      publisher: this.#configsRoot,
      ...(this.#userRoot === undefined ? {} : { user: this.#userRoot }),
    };
  }

  requireUserRoot(): string {
    if (this.#userRoot === undefined)
      throw new Error(
        "Open or select a project folder to change configuration.",
      );
    return this.#userRoot;
  }

  async changeProjectRoot(projectRoot: string | undefined): Promise<void> {
    const root = projectConfigRoot(APP_HOME, projectRoot);
    if (root === this.#userRoot) return;
    const change = this.#settingsUpdate.then(async () => {
      if (root !== undefined) await ensureConfigGroups(root);
      if (this.#snapshot !== undefined)
        this.#snapshot = await this.#loadSnapshot(root);
      this.#userRoot = root;
    });
    this.#settingsUpdate = change.then(
      () => undefined,
      () => undefined,
    );
    await change;
  }

  /**
   * Makes sure the user zone has an editable copy of one configuration entry
   * and returns its path. A publisher file is copied once; a JSON catalog
   * gains only the selected entry, so later publisher changes to the other
   * entries still arrive.
   */
  async ensureUserFile(group: ConfigFileGroup, id?: string): Promise<string> {
    const userRoot = this.requireUserRoot();
    const settingsPath = join(userRoot, USER_SETTINGS_FILE);
    const snapshot = this.#requireSnapshot();
    switch (group) {
      case "settings": {
        if (!(await exists(settingsPath)))
          await atomicWrite(
            settingsPath,
            `${JSON.stringify(snapshot.userSettings, null, 2)}\n`,
          );
        return settingsPath;
      }
      case "models": {
        const path = join(userRoot, MODELS_FILENAME);
        if (!(await exists(path)))
          await atomicWrite(
            path,
            `${JSON.stringify({ schemaVersion: 1, models: [] }, null, 2)}\n`,
          );
        return path;
      }
      case "prompts": {
        const promptId = requireId(id);
        const userFile = snapshot.prompts.files.user[promptId];
        if (userFile !== undefined) return join(userRoot, "prompts", userFile);
        const publisherFile = snapshot.prompts.files.publisher[promptId];
        if (publisherFile === undefined)
          throw new Error("This prompt is no longer in the configuration.");
        const target = join(userRoot, "prompts", publisherFile);
        if (!(await exists(target))) {
          const text = await readContainedFile(
            this.#configsRoot,
            ["prompts", publisherFile],
            { maxBytes: MAX_CONFIG_BYTES },
          );
          await atomicWrite(target, text);
        }
        return target;
      }
      case "skills": {
        const skillId = requireId(id);
        const target = join(userRoot, "skills", skillId, "SKILL.md");
        if (await exists(target)) return target;
        const skill = snapshot.settings.skills.find(
          (entry) => entry.id === skillId,
        );
        if (skill === undefined)
          throw new Error("This skill is no longer in the configuration.");
        const publisherDir = join(this.#configsRoot, "skills", skillId);
        if (await exists(join(publisherDir, "SKILL.md"))) {
          await cp(publisherDir, dirname(target), {
            recursive: true,
            force: false,
            errorOnExist: false,
            // Never copy a link out of the publisher tree into the user zone.
            filter: async (source) => !(await isLink(source)),
          });
        } else {
          await atomicWrite(
            target,
            `---\nname: ${skill.name}\ndescription: \n---\n\n`,
          );
        }
        return target;
      }
      case "mcpServers": {
        const path = join(userRoot, MCP_FILENAME);
        if (id === undefined) return this.#ensureJson(path, { servers: [] });
        const user = snapshot.folders.mcp?.user;
        if (user?.servers.some((server) => server.id === id) === true)
          return path;
        const publisherServer = snapshot.folders.mcp?.publisher?.servers.find(
          (server) => server.id === id,
        );
        const legacy = snapshot.settings.mcpServers.find(
          (server) => server.id === id,
        );
        const entry =
          publisherServer ??
          (legacy?.endpoint === undefined
            ? undefined
            : {
                id: legacy.id,
                name: legacy.name,
                transport: "http" as const,
                url: legacy.endpoint,
                enabledByDefault: legacy.enabled,
              });
        if (entry === undefined)
          throw new Error("This MCP server is no longer in the configuration.");
        if (user === undefined && (await exists(path)))
          throw new Error(
            "Your mcp/mcp.json is invalid. Fix or reset it before adding a server.",
          );
        await atomicWrite(
          path,
          `${JSON.stringify(
            { schemaVersion: 1, servers: [...(user?.servers ?? []), entry] },
            null,
            2,
          )}\n`,
        );
        return path;
      }
      case "voice": {
        const path = join(userRoot, VOICE_FILENAME);
        const issues = new ConfigIssues();
        const user = await readZoneVoice(userRoot, "user", issues);
        const empty = {
          schemaVersion: 1,
          catalogVersion: "user",
          providers: [],
        };
        if (id === undefined) return this.#ensureJson(path, empty);
        if (user?.providers.some((provider) => provider.id === id) === true)
          return path;
        if (user === undefined && (await exists(path)))
          throw new Error(
            "Your voice/providers.json is invalid. Fix or reset it before adding a provider.",
          );
        const publisher = await readZoneVoice(
          this.#configsRoot,
          "publisher",
          issues,
        );
        const entry = publisher?.providers.find(
          (provider) => provider.id === id,
        );
        if (entry === undefined)
          throw new Error(
            "This voice provider is no longer in the configuration.",
          );
        await atomicWrite(
          path,
          `${JSON.stringify(
            {
              ...(user ?? empty),
              providers: [...(user?.providers ?? []), entry],
            },
            null,
            2,
          )}\n`,
        );
        return path;
      }
    }
  }

  /**
   * Removes the user's copy of one entry (and its on/off override) so the
   * publisher version applies again. Returns the refreshed snapshot.
   */
  async resetUserFile(
    group: ConfigFileGroup,
    id?: string,
  ): Promise<ConfigSnapshot> {
    const userRoot = this.requireUserRoot();
    const settingsPath = join(userRoot, USER_SETTINGS_FILE);
    const snapshot = this.#requireSnapshot();
    switch (group) {
      case "settings":
        await rm(settingsPath, { force: true });
        break;
      case "models":
        await rm(join(userRoot, MODELS_FILENAME), { force: true });
        break;
      case "prompts": {
        const file = snapshot.prompts.files.user[requireId(id)];
        if (file !== undefined)
          await rm(join(userRoot, "prompts", file), { force: true });
        break;
      }
      case "skills":
        await rm(join(userRoot, "skills", requireId(id)), {
          recursive: true,
          force: true,
        });
        break;
      case "mcpServers": {
        const path = join(userRoot, MCP_FILENAME);
        if (id === undefined) {
          await rm(path, { force: true });
          break;
        }
        const user = snapshot.folders.mcp?.user;
        if (user === undefined) break;
        const servers = user.servers.filter((server) => server.id !== id);
        await (servers.length === 0
          ? rm(path, { force: true })
          : atomicWrite(
              path,
              `${JSON.stringify({ ...user, servers }, null, 2)}\n`,
            ));
        break;
      }
      case "voice": {
        const path = join(userRoot, VOICE_FILENAME);
        if (id === undefined) {
          await rm(path, { force: true });
          break;
        }
        const user = await readZoneVoice(userRoot, "user", new ConfigIssues());
        if (user === undefined) break;
        const providers = user.providers.filter(
          (provider) => provider.id !== id,
        );
        await (providers.length === 0
          ? rm(path, { force: true })
          : atomicWrite(
              path,
              `${JSON.stringify({ ...user, providers }, null, 2)}\n`,
            ));
        break;
      }
    }
    if (
      id !== undefined &&
      (group === "prompts" || group === "skills" || group === "mcpServers")
    ) {
      const current = snapshot.userSettings;
      const overrides = current.resourceOverrides?.[group];
      const hasOverride =
        overrides !== undefined && Object.hasOwn(overrides, id);
      const hasInline =
        group === "mcpServers"
          ? current.mcpServers?.some((server) => server.id === id) === true
          : group === "skills" &&
            current.skills?.some((skill) => skill.id === id) === true;
      if (hasOverride || hasInline) {
        const updated: UserSettings = {
          ...current,
          ...(hasOverride
            ? {
                resourceOverrides: {
                  ...current.resourceOverrides,
                  [group]: Object.fromEntries(
                    Object.entries(overrides).filter(([key]) => key !== id),
                  ),
                },
              }
            : {}),
          ...(group === "mcpServers" && current.mcpServers !== undefined
            ? {
                mcpServers: current.mcpServers.filter(
                  (server) => server.id !== id,
                ),
              }
            : {}),
          ...(group === "skills" && current.skills !== undefined
            ? { skills: current.skills.filter((skill) => skill.id !== id) }
            : {}),
        };
        await atomicWrite(
          settingsPath,
          `${JSON.stringify(userSettingsSchema.parse(updated), null, 2)}\n`,
        );
      }
    }
    return this.refreshUserSettings();
  }

  async #ensureJson(path: string, empty: unknown): Promise<string> {
    if (!(await exists(path)))
      await atomicWrite(path, `${JSON.stringify(empty, null, 2)}\n`);
    return path;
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
    const operation = this.#settingsUpdate.then(async () => {
      this.#snapshot = await this.#loadSnapshot(this.#userRoot);
      return this.#snapshot;
    });
    this.#settingsUpdate = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  #requireSnapshot(): ConfigSnapshot {
    if (this.#snapshot === undefined)
      throw new Error("Publisher configuration is not ready.");
    return this.#snapshot;
  }

  async #loadSnapshot(userRoot: string | undefined): Promise<ConfigSnapshot> {
    const version = (await readBoundedText(this.#versionFile, 512)).trim();
    if (version.length === 0 || /[\r\n]/u.test(version))
      throw new Error("Publisher version file is invalid.");
    const publisherRaw = await readBoundedJson(
      join(this.#configsRoot, CONFIG_FILENAME),
      MAX_CONFIG_BYTES,
    );
    const publisher = publisherConfigSchema.parse(publisherRaw);
    const userSettings =
      userRoot === undefined
        ? DEFAULT_USER_SETTINGS
        : await readUserSettings(join(userRoot, USER_SETTINGS_FILE));
    const issues = new ConfigIssues();
    const prompts = mergeZonePrompts(
      await readZonePrompts(this.#configsRoot, "publisher", issues, true),
      userRoot === undefined
        ? { sources: [], files: {} }
        : await readZonePrompts(userRoot, "user", issues, false),
      issues,
    );
    const folders: ConfigFolders = {
      mcp: {
        publisher: await readZoneMcp(this.#configsRoot, "publisher", issues),
        user:
          userRoot === undefined
            ? undefined
            : await readZoneMcp(userRoot, "user", issues),
      },
      skills: {
        publisher: await readZoneSkills(this.#configsRoot, "publisher", issues),
        user:
          userRoot === undefined
            ? []
            : await readZoneSkills(userRoot, "user", issues),
      },
      prompts: prompts.sources.map(
        ({ id, order, kind, enabled, source, overridden }) => ({
          id,
          order,
          kind,
          condition: enabled,
          source,
          overridden,
        }),
      ),
    };
    const settings = resolveEffectiveSettings(publisher, userSettings, folders);
    const voice = mergeVoiceProviders(
      await readZoneVoice(this.#configsRoot, "publisher", issues),
      userRoot === undefined
        ? undefined
        : await readZoneVoice(userRoot, "user", issues),
    );
    const recommendedModels = resolveRecommendedModels(
      publisher,
      await this.#readModelCatalog(
        join(this.#configsRoot, MODELS_FILENAME),
        "publisher",
        issues,
      ),
      userRoot === undefined
        ? undefined
        : await this.#readModelCatalog(
            join(userRoot, MODELS_FILENAME),
            "user",
            issues,
          ),
    );
    const found = issues.list();
    if (found.length > 0)
      this.#logger.log("warn", "config.files.skipped", { count: found.length });
    return {
      publisher,
      userSettings,
      settings,
      prompts,
      folders,
      voice,
      issues: found,
      recommendedModels,
      version,
    };
  }

  // Model suggestions are optional; an invalid catalog is ignored so chat still starts.
  async #readModelCatalog(
    path: string,
    zone: "publisher" | "user",
    issues: ConfigIssues,
  ): Promise<RecommendedModels | undefined> {
    try {
      return recommendedModelsSchema.parse(
        await readBoundedJson(path, MAX_CONFIG_BYTES),
      );
    } catch (error) {
      if (!isMissingFile(error)) {
        this.#logger.log("warn", `models.catalog.invalid.${zone}`);
        issues.add(zone, MODELS_FILENAME.replaceAll("\\", "/"), error);
      }
      return undefined;
    }
  }

  #updateSettings(
    update: (snapshot: ConfigSnapshot) => UserSettings,
  ): Promise<ConfigSnapshot> {
    const root = this.#userRoot;
    const operation = this.#settingsUpdate.then(async () => {
      const currentRoot = this.requireUserRoot();
      if (root !== currentRoot)
        throw new Error("The project changed. Retry in the active project.");
      const settingsPath = join(currentRoot, USER_SETTINGS_FILE);
      const snapshot = this.#requireSnapshot();
      const updated = update(snapshot);
      if (updated === snapshot.userSettings) return snapshot;
      const userSettings = userSettingsSchema.parse(updated);
      const settings = resolveEffectiveSettings(
        snapshot.publisher,
        userSettings,
        snapshot.folders,
      );
      await atomicWrite(
        settingsPath,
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
  return join(PUBLISHER_ROOT, "scripts");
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

async function readUserSettings(path: string): Promise<UserSettings> {
  try {
    return userSettingsSchema.parse(
      await readBoundedJson(path, MAX_CONFIG_BYTES),
    );
  } catch (error) {
    if (isMissingFile(error)) return DEFAULT_USER_SETTINGS;
    throw new Error(`User settings are invalid: ${safeErrorMessage(error)}`, {
      cause: error,
    });
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch {
    return true;
  }
}

function requireId(id: string | undefined): string {
  if (id === undefined) throw new Error("Choose an entry to edit.");
  return id;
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
