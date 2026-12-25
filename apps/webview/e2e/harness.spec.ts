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

const dispatch = (page: Page, data: unknown) =>
  page.evaluate(
    (event) =>
      window.dispatchEvent(new MessageEvent("message", { data: event })),
    data,
  );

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
    messages: [],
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
        recommendedModels: [],
      },
    ],
    models: ["deepseek-chat"],
    memoryAvailable: true,
    preferences: [
      { key: "context.autoCompact", value: true, source: "default" },
      {
        key: "context.compactThresholdPercent",
        value: 70,
        source: "user",
      },
      { key: "budget.maxToolCalls", value: 25, source: "publisher" },
      { key: "budget.maxAgentSteps", value: 36, source: "publisher" },
      { key: "supervisor.syncSessions", value: 400, source: "publisher" },
      { key: "memory.enabled", value: true, source: "user" },
    ],
    resources: {
      mcpServers: [
        {
          id: "docs",
          name: "Docs server",
          source: "publisher",
          enabled: true,
        },
      ],
      skills: [],
    },
  });
  await dispatch(page, {
    type: "mcp.status",
    servers: [
      {
        id: "docs",
        name: "Docs server",
        origin: "https://mcp.example.com",
        state: "needs-consent",
        consented: false,
        toolCount: 0,
      },
    ],
  });
  await dispatch(page, {
    type: "memory.state",
    enabled: true,
    available: true,
    truncated: false,
    records: [
      {
        id: "mem-1",
        scope: "project",
        category: "preference",
        content: "Use pnpm for all scripts.",
        pinned: false,
        source: "agent",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  });
  await page.getByRole("button", { name: "Config", exact: true }).click();
});

test("harness preferences show their source and send user overrides", async ({
  page,
}) => {
  const threshold = page.getByRole("spinbutton", {
    name: "Compaction threshold (%)",
  });
  await expect(threshold).toHaveValue("70");
  await page
    .getByRole("button", { name: "Reset Compaction threshold (%)" })
    .click();
  expect(await lastSent(page, "config.preference.set")).toEqual({
    type: "config.preference.set",
    key: "context.compactThresholdPercent",
    value: null,
  });

  // Publisher values have no Reset control; out-of-range input is rejected locally.
  await expect(
    page.getByRole("button", { name: "Reset Tool calls per turn" }),
  ).toHaveCount(0);
  const toolCalls = page.getByRole("spinbutton", {
    name: "Tool calls per turn",
  });
  const before = (await sent(page)).length;
  await toolCalls.fill("0");
  await toolCalls.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Enter a whole number");
  expect((await sent(page)).length).toBe(before);
  await toolCalls.fill("40");
  await toolCalls.press("Enter");
  expect(await lastSent(page, "config.preference.set")).toEqual({
    type: "config.preference.set",
    key: "budget.maxToolCalls",
    value: 40,
  });
});

test("Agent step limit can be overridden in Config", async ({ page }) => {
  const steps = page.getByRole("spinbutton", { name: "Agent steps per turn" });
  await expect(steps).toHaveValue("36");
  await steps.fill("55");
  await steps.press("Enter");
  expect(await lastSent(page, "config.preference.set")).toEqual({
    type: "config.preference.set",
    key: "budget.maxAgentSteps",
    value: 55,
  });
});

test("Supervisor scan depth can be overridden in Config", async ({ page }) => {
  const depth = page.getByRole("spinbutton", {
    name: "Conversations scanned per report",
  });
  await expect(depth).toHaveValue("400");
  await depth.fill("60");
  await depth.press("Enter");
  expect(await lastSent(page, "config.preference.set")).toEqual({
    type: "config.preference.set",
    key: "supervisor.syncSessions",
    value: 60,
  });
});

test("MCP servers require explicit connection consent", async ({ page }) => {
  await expect(
    page.getByRole("status", { name: /Docs server:/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Allow connection" }).click();
  expect(await lastSent(page, "mcp.consent")).toEqual({
    type: "mcp.consent",
    serverId: "docs",
    granted: true,
  });
});

test("memory records can be deleted and cleared with confirmation", async ({
  page,
}) => {
  const project = page.getByRole("region", { name: "Project memory" });
  await expect(project).toContainText("Use pnpm for all scripts.");
  await project.getByRole("button", { name: /Delete memory:/u }).click();
  expect(await lastSent(page, "memory.delete")).toEqual({
    type: "memory.delete",
    id: "mem-1",
  });

  const clearsBefore = (await sent(page)).filter(
    (message) => message.type === "memory.clear",
  ).length;
  await project.getByRole("button", { name: /^Clear/u }).click();
  expect(
    (await sent(page)).filter((message) => message.type === "memory.clear")
      .length,
  ).toBe(clearsBefore);
  await project.getByRole("button", { name: "Delete all 1" }).click();
  expect(await lastSent(page, "memory.clear")).toEqual({
    type: "memory.clear",
    scope: "project",
  });
});
