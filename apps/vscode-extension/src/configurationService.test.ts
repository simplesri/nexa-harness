import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import type * as os from "node:os";
import { dirname, join } from "node:path";
import type * as publisherSdk from "@nexa-commons/sdk/config";
import type { ExtensionContext } from "vscode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Logger } from "./logging.js";

const state = vi.hoisted(() => ({ home: "" }));
vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof os>()),
  homedir: () => state.home,
}));
vi.mock("vscode", () => ({}));
vi.mock("@nexa-commons/sdk/config", async (importOriginal) => ({
  ...(await importOriginal<typeof publisherSdk>()),
  versionFolderSync: async () => false,
}));

let root: string;
const context = {
  extension: { packageJSON: { version: "0.3.0" } },
} as ExtensionContext;
const logger = { log: vi.fn() } as Pick<Logger, "log"> as Logger;

async function put(path: string, value: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value);
}

async function service() {
  const { ConfigurationService } = await import("./configurationService.js");
  const config = new ConfigurationService(context, logger);
  await config.initialize();
  return config;
}

beforeEach(async () => {
  vi.resetModules();
  state.home = await mkdtemp(join(tmpdir(), "nexa-config-"));
  root = join(state.home, ".nexa", "configs", "apps", "nexa-harness");
  await put(join(root, "version.txt"), "1.5.0\n");
  await put(join(root, "prompts", "assistant.md"), "Help with coding.");
  await put(
    join(root, "app-config", "app-config.json"),
    JSON.stringify({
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
      ],
      skills: [{ id: "review", name: "Review guide", enabled: true }],
    }),
  );
});

afterEach(async () => {
  await rm(state.home, { recursive: true, force: true });
});

describe("harness preferences", () => {
  it("layers user overrides over publisher values and refuses memory the publisher turned off", async () => {
    const configPath = join(root, "app-config", "app-config.json");
    const publisher = JSON.parse(await readFile(configPath, "utf8")) as Record<
      string,
      unknown
    >;
    await put(
      configPath,
      JSON.stringify({
        ...publisher,
        budget: { maxToolCalls: 12 },
        memory: { available: false },
      }),
    );
    const config = await service();
    expect(config.snapshot.settings.budget.maxToolCalls).toBe(12);

    await config.savePreference("budget.maxToolCalls", 30);
    expect((await service()).snapshot.settings.budget.maxToolCalls).toBe(30);
    await expect(
      config.savePreference("budget.maxToolCalls", 0),
    ).rejects.toThrow("whole number");
    await expect(config.savePreference("memory.enabled", true)).rejects.toThrow(
      "turned memory off",
    );

    const cleared = await config.savePreference("budget.maxToolCalls", null);
    expect(cleared.settings.budget.maxToolCalls).toBe(12);
    expect(cleared.userSettings.budget).toBeUndefined();
  });
});

describe("configured skills", () => {
  it("reads guidance on demand and applies disable immediately without losing concurrent settings", async () => {
    const config = await service();
    const skill = config.snapshot.settings.skills[0]!;
    const signal = new AbortController().signal;
    await put(
      join(root, "skills", "review", "SKILL.md"),
      "---\nname: Review guide\n---\nReview the diff.\n",
    );
    await expect(config.readSkill(skill, signal)).resolves.toBe(
      "Review the diff.\n",
    );

    await Promise.all([
      config.saveSelection("deepseek", "deepseek-reasoner"),
      config.saveResourcePreference("skills", "review", false),
    ]);
    await expect(config.readSkill(skill, signal)).rejects.toThrow(
      "no longer enabled",
    );
    expect(
      JSON.parse(await readFile(join(root, "user", "settings.json"), "utf8")),
    ).toMatchObject({
      modelId: "deepseek-reasoner",
      resourceOverrides: { skills: { review: false } },
    });
    expect((await service()).snapshot.settings.skills[0]?.enabled).toBe(false);
  });

  it("does not read a skill directory redirected outside the config zone", async () => {
    const config = await service();
    const outside = join(state.home, "outside");
    await put(join(outside, "SKILL.md"), "private");
    await mkdir(join(root, "skills"));
    await symlink(outside, join(root, "skills", "review"), "junction");
    await expect(
      config.readSkill(
        config.snapshot.settings.skills[0]!,
        new AbortController().signal,
      ),
    ).rejects.toThrow("missing, invalid, or no longer enabled");
  });
});
