import { expect, test, type Page } from "@playwright/test";

type Message = { type: string; [key: string]: unknown };

const sent = (page: Page) =>
  page.evaluate(
    () =>
      (window as Window & { __nexaMessages?: Message[] }).__nexaMessages ?? [],
  );

async function lastSent(page: Page, type: string): Promise<Message> {
  let found: Message | undefined;
  await expect
    .poll(async () => {
      found = (await sent(page)).findLast((message) => message.type === type);
      return found !== undefined;
    })
    .toBe(true);
  return found as Message;
}

async function sentCount(page: Page, type: string): Promise<number> {
  return (await sent(page)).filter((message) => message.type === type).length;
}

const dispatch = (page: Page, data: unknown) =>
  page.evaluate(
    (event) =>
      window.dispatchEvent(new MessageEvent("message", { data: event })),
    data,
  );

const at = (minute: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const messages: unknown[] = [];
    Object.defineProperty(window, "__nexaMessages", { value: messages });
    Object.defineProperty(window, "acquireVsCodeApi", {
      value: () => ({
        postMessage: (message: unknown) => messages.push(message),
      }),
    });
  });
  await page.goto("/");
  await lastSent(page, "ready");
  await dispatch(page, {
    type: "state.snapshot",
    protocolVersion: 1,
    sessionId: "session-1",
    sequence: 0,
    draft: "",
    hasEarlier: true,
    historyPersistent: true,
    messages: [
      {
        id: "m2",
        role: "assistant",
        content: "The bug is in `src/app.ts:12` near the loop.",
        createdAt: at(2),
      },
    ],
  });
  await dispatch(page, {
    type: "config.state",
    ready: true,
    providerId: "deepseek",
    modelId: "deepseek-chat",
    temperature: 0.2,
    maxOutputTokens: 2048,
    providers: [
      {
        id: "deepseek",
        name: "DeepSeek",
        defaultModel: "deepseek-chat",
        requiresApiKey: true,
        hasApiKey: true,
        supportsCustomBaseUrl: false,
        supportsModelDiscovery: true,
        recommendedModels: [
          { id: "deepseek-v4-flash", displayName: "DeepSeek V4 Flash" },
          { id: "deepseek-v4-pro", displayName: "DeepSeek V4 Pro" },
        ],
      },
      {
        id: "openai",
        name: "OpenAI",
        defaultModel: "gpt-4.1",
        requiresApiKey: true,
        hasApiKey: false,
        supportsCustomBaseUrl: false,
        supportsModelDiscovery: true,
        recommendedModels: [{ id: "gpt-4.1", displayName: "GPT-4.1" }],
      },
    ],
    models: ["deepseek-chat"],
    resources: {
      mcpServers: [
        {
          id: "example",
          name: "Example server",
          source: "publisher",
          enabled: true,
        },
      ],
      skills: [
        { id: "review", name: "Review guide", source: "user", enabled: false },
      ],
    },
  });
});

test("renders effective resource preferences and sends only a user override", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Config", exact: true }).click();
  const server = page.getByRole("checkbox", { name: "Example server" });
  const skill = page.getByRole("checkbox", { name: "Review guide" });
  await expect(server).toBeChecked();
  await expect(skill).not.toBeChecked();
  await server.click();
  expect(await lastSent(page, "config.resource.set")).toEqual({
    type: "config.resource.set",
    group: "mcpServers",
    id: "example",
    enabled: false,
  });
  await expect(server).toBeChecked();
});

test("opens file references and loads earlier messages", async ({ page }) => {
  await page.getByRole("button", { name: "src/app.ts:12" }).click();
  expect(await lastSent(page, "workspace.open")).toEqual({
    type: "workspace.open",
    path: "src/app.ts",
    line: 12,
  });

  await page.getByRole("button", { name: "Load earlier messages" }).click();
  const request = await lastSent(page, "history.messages.page");
  expect(request).toMatchObject({
    sessionId: "session-1",
    beforeMessageId: "m2",
  });
  await dispatch(page, {
    type: "history.messages.result",
    requestId: request["requestId"],
    sessionId: "session-1",
    available: true,
    hasEarlier: false,
    messages: [
      {
        id: "m1",
        role: "user",
        content: "Where is the bug?",
        createdAt: at(1),
      },
    ],
  });
  await expect(page.getByText("Where is the bug?")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load earlier messages" }),
  ).toHaveCount(0);
});

test("searches, pages, opens and reuses history", async ({ page }) => {
  await page.getByRole("button", { name: "History", exact: true }).click();
  let query = await lastSent(page, "history.sessions.query");
  await dispatch(page, {
    type: "history.sessions.result",
    requestId: query["requestId"],
    available: true,
    persistent: true,
    currentSessionId: "session-1",
    sessions: [
      {
        id: "session-2",
        title: "Bug fix",
        createdAt: at(3),
        updatedAt: at(4),
        messageCount: 2,
      },
    ],
    next: { updatedAt: at(4), id: "session-2" },
  });
  await expect(page.getByText("Bug fix")).toBeVisible();

  await page.getByRole("button", { name: "Load more" }).click();
  query = await lastSent(page, "history.sessions.query");
  expect(query["before"]).toEqual({ updatedAt: at(4), id: "session-2" });
  await dispatch(page, {
    type: "history.sessions.result",
    requestId: query["requestId"],
    available: true,
    persistent: true,
    currentSessionId: "session-1",
    sessions: [
      {
        id: "session-1",
        title: "Older chat",
        createdAt: at(0),
        updatedAt: at(2),
        messageCount: 2,
      },
    ],
  });
  await expect(page.getByText("Bug fix")).toBeVisible();
  await expect(page.getByText("Older chat")).toBeVisible();

  const before = await sentCount(page, "history.sessions.query");
  await page.getByRole("searchbox", { name: "Search history" }).fill("bug");
  await expect
    .poll(async () => (await lastSent(page, "history.sessions.query"))["query"])
    .toBe("bug");
  expect(await sentCount(page, "history.sessions.query")).toBe(before + 1);

  await page.getByRole("button", { name: "Open conversation Bug fix" }).click();
  expect(await lastSent(page, "session.open")).toEqual({
    type: "session.open",
    sessionId: "session-2",
  });
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();

  await page.getByRole("button", { name: "History", exact: true }).click();
  await page.getByRole("tab", { name: "Prompts" }).click();
  await expect
    .poll(async () =>
      (await sent(page)).some((m) => m.type === "history.prompts.query"),
    )
    .toBe(true);
  const prompts = await lastSent(page, "history.prompts.query");
  await dispatch(page, {
    type: "history.prompts.result",
    requestId: prompts["requestId"],
    available: true,
    persistent: false,
    prompts: [
      {
        messageId: "m1",
        sessionId: "session-1",
        sessionTitle: "Older chat",
        preview: "Where is the bug?",
        truncated: false,
        createdAt: at(1),
      },
    ],
  });
  await expect(page.getByText(/will not be saved/u)).toBeVisible();
  await page.getByRole("button", { name: "Use prompt" }).click();
  expect(await lastSent(page, "prompt.reuse")).toEqual({
    type: "prompt.reuse",
    messageId: "m1",
  });
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("filters settings and shows the read-only effective configuration", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Config", exact: true }).click();
  await expect(page.getByLabel("Temperature")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search configuration" });
  await search.fill("tokens");
  await expect(page.getByLabel("Temperature")).toHaveCount(0);
  await expect(page.getByLabel("Maximum output tokens")).toBeVisible();
  await expect(page.getByLabel("Provider")).toHaveCount(0);

  await search.fill("effective configuration");
  await expect(page.getByLabel("Maximum output tokens")).toHaveCount(0);
  await page.getByText("Effective configuration (read-only)").click();
  const request = await lastSent(page, "config.inspect");
  await dispatch(page, {
    type: "config.inspect.result",
    requestId: request["requestId"],
    available: true,
    text: '{\n  "publisherVersion": "1.0.1"\n}',
  });
  await expect(page.getByLabel("Effective configuration")).toContainText(
    "1.0.1",
  );

  await page.getByRole("button", { name: "Open VS Code settings" }).click();
  await lastSent(page, "settings.native.open");
});

test("lists publisher-recommended models with discovered models", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Config", exact: true }).click();
  const model = page.getByRole("combobox", { name: "Model", exact: true });
  await expect(model.locator("option")).toHaveText([
    "DeepSeek V4 Flash (deepseek-v4-flash)",
    "DeepSeek V4 Pro (deepseek-v4-pro)",
    "deepseek-chat",
  ]);
  await model.selectOption("deepseek-v4-pro");
  expect(await lastSent(page, "config.select")).toEqual({
    type: "config.select",
    providerId: "deepseek",
    modelId: "deepseek-v4-pro",
  });
  await expect(
    page
      .getByRole("combobox", { name: "Provider", exact: true })
      .locator("option"),
  ).toHaveText(["DeepSeek", "OpenAI"]);
});

test("shows config sources, applies a theme and edits files in the user zone", async ({
  page,
}) => {
  await dispatch(page, {
    type: "config.state",
    ready: true,
    providerId: "deepseek",
    modelId: "deepseek-chat",
    providers: [
      {
        id: "deepseek",
        name: "DeepSeek",
        defaultModel: "deepseek-chat",
        requiresApiKey: true,
        hasApiKey: true,
        supportsCustomBaseUrl: false,
        supportsModelDiscovery: true,
        recommendedModels: [
          {
            id: "deepseek-v4-pro",
            displayName: "DeepSeek V4 Pro",
            contextWindowTokens: 1_000_000,
            source: "user",
          },
        ],
      },
    ],
    models: ["deepseek-chat"],
    resources: {
      mcpServers: [
        {
          id: "playwright",
          name: "Playwright",
          source: "publisher",
          enabled: false,
          detail: "stdio · npx -y @playwright/mcp@latest",
        },
      ],
      skills: [],
      prompts: [
        {
          id: "persona",
          name: "Persona",
          source: "publisher",
          enabled: true,
          locked: true,
        },
        {
          id: "working-policy",
          name: "Working policy",
          source: "user",
          overridden: true,
          enabled: true,
          detail: "Agent mode",
        },
      ],
    },
    voice: [
      {
        id: "whisper-cli",
        label: "Whisper",
        mode: "offline",
        capabilities: ["stt"],
        enabled: true,
        source: "publisher",
        overridden: false,
      },
    ],
    appearance: { theme: "system" },
    configInfo: {
      version: "1.6.0",
      issues: [
        { zone: "user", file: "mcp/mcp.json", message: "Invalid JSON." },
      ],
    },
  });
  await page.getByRole("button", { name: "Config", exact: true }).click();
  await expect(page.getByText("Publisher configuration 1.6.0")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("mcp/mcp.json");

  await expect(page.getByRole("checkbox", { name: "Persona" })).toBeDisabled();
  await expect(page.getByText("Yours · replaces publisher")).toBeVisible();
  await page.getByRole("button", { name: "Reset Working policy" }).click();
  expect(await lastSent(page, "config.file.reset")).toEqual({
    type: "config.file.reset",
    group: "prompts",
    id: "working-policy",
  });
  await page.getByRole("button", { name: "Customize Playwright" }).click();
  expect(await lastSent(page, "config.file.edit")).toEqual({
    type: "config.file.edit",
    group: "mcpServers",
    id: "playwright",
  });
  await expect(page.getByText("npx -y @playwright/mcp@latest")).toBeVisible();

  const models = page.getByRole("list", { name: "Recommended models" });
  await expect(models).toContainText("DeepSeek V4 Pro");
  await expect(models).toContainText("1,000,000 tokens");
  await expect(models.getByText("Yours", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset my models…" }).click();
  expect(await lastSent(page, "config.file.reset")).toEqual({
    type: "config.file.reset",
    group: "models",
  });
  await page.getByRole("button", { name: "Customize Whisper" }).click();
  expect(await lastSent(page, "config.file.edit")).toEqual({
    type: "config.file.edit",
    group: "voice",
    id: "whisper-cli",
  });
  await page.getByRole("button", { name: "Edit settings.json" }).click();
  expect(await lastSent(page, "config.file.edit")).toEqual({
    type: "config.file.edit",
    group: "settings",
  });
  await expect(
    page.getByRole("navigation", { name: "Config sections" }),
  ).toContainText("App config");

  await page.getByRole("button", { name: "Sync now" }).click();
  await lastSent(page, "config.sync");

  const shell = page.locator(".app-shell");
  await page.getByRole("button", { name: /Midnight/u }).click();
  expect(await lastSent(page, "config.theme.set")).toEqual({
    type: "config.theme.set",
    theme: "midnight",
  });
  await dispatch(page, {
    type: "config.state",
    ready: true,
    providers: [],
    models: [],
    appearance: { theme: "midnight" },
  });
  await expect(page.getByRole("button", { name: /Midnight/u })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect
    .poll(() =>
      shell.evaluate((element) =>
        element.style.getPropertyValue("--nexa-theme-accent"),
      ),
    )
    .toBe("#7dd3fc");
});
