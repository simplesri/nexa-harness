import { expect, test } from "@playwright/test";

test("selects Ask/Plan and exposes only explicit file actions", async ({
  page,
}) => {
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

  await page.evaluate(() => {
    const dispatch = (data: unknown) =>
      window.dispatchEvent(new MessageEvent("message", { data }));
    dispatch({
      type: "state.snapshot",
      protocolVersion: 1,
      sessionId: "session-1",
      sequence: 0,
      draft: "",
      messages: [
        {
          id: "user-0",
          role: "user",
          content: "Earlier question",
          createdAt: new Date().toISOString(),
        },
      ],
      mode: "ask",
    });
    dispatch({
      type: "config.state",
      ready: true,
      providerId: "deepseek",
      modelId: "deepseek-v4-flash",
      temperature: 0.2,
      maxOutputTokens: 2048,
      providers: [],
      models: [],
    });
  });

  const mode = page.getByRole("combobox", { name: "Agent mode" });
  await expect(mode).toHaveValue("ask");

  // Status/build and model information sit at the bottom; no session label on top.
  const statusBar = page.locator("footer.status-bar");
  await expect(statusBar).toContainText("Ready");
  await expect(statusBar).toContainText(/Build \d+\.\d+\.\d+\.\d{12}/u);
  await expect(page.getByText(/^Session /u)).toHaveCount(0);
  const statusBox = await statusBar.boundingBox();
  const modelBox = await page
    .getByRole("region", { name: "Current model" })
    .boundingBox();
  const composerBox = await page.locator("form.composer").boundingBox();
  expect(statusBox!.y).toBeGreaterThan(composerBox!.y);
  expect(modelBox!.y).toBeGreaterThan(statusBox!.y);
  const sendBox = await page
    .getByRole("button", { name: "Send" })
    .boundingBox();
  const attachBox = await page
    .getByRole("button", { name: "Attach files" })
    .boundingBox();
  expect(attachBox!.x).toBeLessThan(sendBox!.x);
  await page.screenshot({ path: "test-results/phase4-layout.png" });

  await mode.selectOption("plan");
  await page.getByRole("button", { name: "Attach files" }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as Window & { __nexaMessages?: { type: string }[] }
        ).__nexaMessages?.map((message) => message.type),
      ),
    )
    .toContain("attachments.pick");

  // Attachments are host-owned names (in blue), not inlined prompt text.
  await page.evaluate(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "attachments.state",
          items: [
            {
              id: "current-file",
              path: "src/open.ts",
              bytes: 120,
              current: true,
            },
            { id: "a1", path: "docs/notes.md", bytes: 2048 },
          ],
          maxFiles: 6,
          maxTotalBytes: 10485760,
        },
      }),
    ),
  );
  const chips = page.getByRole("list", { name: "Attached files" });
  await expect(chips).toHaveAccessibleName(/1 of 6, up to 10 MB/u);
  await expect(chips).toContainText("open.ts");
  await expect(chips).toContainText("current file");
  await expect(chips).toContainText("notes.md");
  const chipColor = await chips
    .locator(".attachment-name")
    .first()
    .evaluate((element) => getComputedStyle(element).color);
  expect(chipColor).not.toBe(
    await page
      .getByRole("textbox", { name: "Message" })
      .evaluate((element) => getComputedStyle(element).color),
  );
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
  await chips.getByRole("button", { name: "Remove notes.md" }).click();

  await page.locator("form.composer").evaluate((form) => {
    const data = new DataTransfer();
    data.setData("text/uri-list", "file:///c%3A/project/src/dropped.ts");
    form.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const sentMessages = await page.evaluate(
    () =>
      (window as Window & { __nexaMessages?: unknown[] }).__nexaMessages ?? [],
  );
  expect(sentMessages).toContainEqual({ type: "attachments.remove", id: "a1" });
  expect(sentMessages).toContainEqual({
    type: "attachments.add",
    uris: ["file:///c%3A/project/src/dropped.ts"],
  });

  await page.getByRole("textbox", { name: "Message" }).fill("Plan a feature");
  await page.getByRole("button", { name: "Send" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const messages = (
          window as Window & {
            __nexaMessages?: { type: string; mode?: string; text?: string }[];
          }
        ).__nexaMessages;
        return messages?.find((message) => message.type === "chat.send");
      }),
    )
    .toMatchObject({ mode: "plan", text: "Plan a feature" });

  await page.evaluate(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "chat.finished",
          sessionId: "session-1",
          sequence: 1,
          runId: "run-1",
          message: {
            id: "assistant-1",
            role: "assistant",
            content:
              "Diagram:\n```mermaid\ngraph TD\n  A --> B\n```\n```typescript\nexport const value = 1;\n```",
            createdAt: new Date().toISOString(),
          },
        },
      }),
    );
  });
  await page
    .getByRole("button", { name: "Create mermaid file from code block 1" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const messages = (
          window as Window & {
            __nexaMessages?: {
              type: string;
              messageId?: string;
              codeBlockIndex?: number;
            }[];
          }
        ).__nexaMessages;
        return messages?.find(
          (message) => message.type === "workspace.file.create",
        );
      }),
    )
    .toMatchObject({ messageId: "assistant-1", codeBlockIndex: 0 });
});

test("scrolls only the conversation while header and composer stay pinned", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await page.addInitScript(() => {
    Object.defineProperty(window, "acquireVsCodeApi", {
      value: () => ({ postMessage: () => undefined }),
    });
  });
  await page.goto("/");
  await page.evaluate(() => {
    const dispatch = (data: unknown) =>
      window.dispatchEvent(new MessageEvent("message", { data }));
    dispatch({
      type: "state.snapshot",
      protocolVersion: 1,
      sessionId: "session-1",
      sequence: 0,
      draft: "",
      messages: Array.from({ length: 40 }, (_, index) => ({
        id: `message-${index}`,
        role: index % 2 === 0 ? "user" : "assistant",
        content: `Message ${index} with enough text to take up some room.`,
        createdAt: new Date().toISOString(),
      })),
      mode: "ask",
    });
    dispatch({
      type: "config.state",
      ready: true,
      providerId: "deepseek",
      modelId: "deepseek-v4-flash",
      temperature: 0.2,
      maxOutputTokens: 2048,
      providers: [],
      models: [],
    });
  });

  const timeline = page.getByRole("region", { name: "Conversation" });
  await expect(timeline).toContainText("Message 39");
  const metrics = await page.evaluate(() => {
    const root = document.scrollingElement!;
    const list = document.querySelector<HTMLElement>(".timeline")!;
    return {
      pageOverflow: root.scrollHeight - root.clientHeight,
      listOverflow: list.scrollHeight - list.clientHeight,
    };
  });
  expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
  expect(metrics.listOverflow).toBeGreaterThan(0);

  await timeline.evaluate((element) => {
    element.scrollTop = 0;
  });
  for (const locator of [
    page.getByText("Nexa Harness", { exact: true }),
    page.getByRole("button", { name: "History" }),
    page.getByRole("textbox", { name: "Message" }),
    page.getByRole("button", { name: "Send" }),
    page.locator("footer.status-bar"),
    page.getByRole("region", { name: "Current model" }),
  ]) {
    await expect(locator).toBeInViewport();
  }
});

test("shows DeepSeek billing and conversation tokens after Change", async ({
  page,
}) => {
  // Tuesday 07:15 UTC is inside DeepSeek's 06:00–10:00 UTC peak window.
  await page.clock.setFixedTime(new Date("2026-12-22T07:15:00Z"));
  await page.addInitScript(() => {
    Object.defineProperty(window, "acquireVsCodeApi", {
      value: () => ({ postMessage: () => undefined }),
    });
  });
  await page.goto("/");
  const dispatch = (data: unknown) =>
    page.evaluate(
      (payload) =>
        window.dispatchEvent(new MessageEvent("message", { data: payload })),
      data,
    );
  const provider = (id: string, contextWindowTokens?: number) => ({
    id,
    name: id === "deepseek" ? "DeepSeek" : "OpenAI",
    defaultModel: "m",
    requiresApiKey: true,
    hasApiKey: true,
    supportsCustomBaseUrl: false,
    supportsModelDiscovery: false,
    recommendedModels: [
      {
        id: "m",
        displayName: "M",
        ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
      },
    ],
  });
  const config = (providerId: string, contextWindowTokens?: number) => ({
    type: "config.state",
    ready: true,
    providerId,
    modelId: "m",
    providers: [provider(providerId, contextWindowTokens)],
    models: [],
  });
  await dispatch({
    type: "state.snapshot",
    protocolVersion: 1,
    sessionId: "session-1",
    sequence: 0,
    draft: "",
    messages: [],
  });
  await dispatch(config("deepseek", 1_000_000));
  await dispatch({
    type: "session.usage",
    sessionId: "session-1",
    inputTokens: 850_000,
    outputTokens: 12_400,
    reportedTurns: 3,
    unreportedTurns: 1,
    context: { tokens: 860_000, providerId: "deepseek", modelId: "m" },
  });

  const strip = page.getByRole("region", { name: "Current model" });
  const items = strip.locator(".strip-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toHaveClass(/peak/u);
  await expect(items.nth(0)).toContainText("Peak · off-peak in 2h 45m");
  await expect(items.nth(1)).toContainText("≥862K tokens");
  await expect(items.nth(1)).toContainText("1 turn(s) reported no usage");
  await expect(strip).not.toContainText("ctx");
  await expect(strip.locator(".strip-separator")).toHaveCount(2);
  await strip.screenshot({ path: "test-results/usage-strip.png" });
  const changeBox = await strip
    .getByRole("button", { name: "Change" })
    .boundingBox();
  const billingBox = await items.nth(0).boundingBox();
  expect(
    billingBox!.x > changeBox!.x || billingBox!.y > changeBox!.y,
  ).toBeTruthy();

  // Other providers hide billing.
  await dispatch(config("openai"));
  await expect(items).toHaveCount(1);
  await expect(items.nth(0)).toContainText("tokens");
});

test("New chat returns to the Chat tab, clears the view and shows the N mark", async ({
  page,
}) => {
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
  const dispatch = (data: unknown) =>
    page.evaluate(
      (payload) =>
        window.dispatchEvent(new MessageEvent("message", { data: payload })),
      data,
    );
  await dispatch({
    type: "state.snapshot",
    protocolVersion: 1,
    sessionId: "old",
    sequence: 0,
    draft: "",
    messages: [
      {
        id: "m1",
        role: "user",
        content: "old prompt",
        createdAt: new Date().toISOString(),
      },
    ],
  });
  await dispatch({ type: "action.error", message: "Boom" });
  await expect(page.getByText("Boom")).toBeVisible();
  await page.getByRole("button", { name: "Config", exact: true }).click();
  await page.getByRole("button", { name: "New chat" }).click();

  await expect(
    page.getByRole("button", { name: "Chat", exact: true }),
  ).toHaveClass(/active/u);
  await expect(page.getByText("Boom")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      (
        window as Window & { __nexaMessages?: { type: string }[] }
      ).__nexaMessages?.some((message) => message.type === "session.new"),
    ),
  ).toBe(true);

  // The host answers with a fresh snapshot; the empty state shows the N mark.
  await dispatch({
    type: "state.snapshot",
    protocolVersion: 1,
    sessionId: "new",
    sequence: 0,
    draft: "",
    messages: [],
  });
  await expect(page.getByText("old prompt")).toHaveCount(0);
  await expect(page.locator(".empty-state .brand-mark")).toHaveText("N");
});

test("keeps streamed reasoning visible, copies sections and summarizes the reply", async ({
  page,
}) => {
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
  const dispatch = (data: unknown) =>
    page.evaluate(
      (payload) =>
        window.dispatchEvent(new MessageEvent("message", { data: payload })),
      data,
    );
  const posted = () =>
    page.evaluate(() =>
      JSON.stringify(
        (window as Window & { __nexaMessages?: unknown[] }).__nexaMessages,
      ),
    );
  const reasoning = Array.from(
    { length: 30 },
    (_, index) => `step ${index + 1}`,
  ).join("\n");
  const reply =
    "Here is the plan.\n\n## Plan\n\n- edit `src/app.ts`\n\n```ts\nexport const a = 1;\n```";
  await dispatch({
    type: "state.snapshot",
    protocolVersion: 1,
    sessionId: "s",
    sequence: 0,
    draft: "",
    messages: [],
  });
  await dispatch({
    type: "chat.user",
    sessionId: "s",
    runId: "r1",
    sequence: 1,
    message: {
      id: "u1",
      role: "user",
      content: "Plan it",
      createdAt: new Date().toISOString(),
    },
  });
  await dispatch({
    type: "chat.reasoning.delta",
    sessionId: "s",
    runId: "r1",
    sequence: 2,
    text: reasoning,
  });

  // Streaming: always open (no disclosure toggle), about ten lines, scrollable.
  const block = page.getByRole("region", { name: "Provider reasoning" });
  await expect(block).toBeVisible();
  await expect(block.locator("details")).toHaveCount(0);
  const body = block.locator("pre");
  const size = await body.evaluate((element) => ({
    client: element.clientHeight,
    scroll: element.scrollHeight,
    top: element.scrollTop,
    line: parseFloat(getComputedStyle(element).lineHeight),
  }));
  expect(size.scroll).toBeGreaterThan(size.client);
  expect(Math.round(size.client / size.line)).toBe(10);
  expect(size.top).toBeGreaterThan(0);

  await dispatch({
    type: "chat.delta",
    sessionId: "s",
    runId: "r1",
    sequence: 3,
    text: reply,
  });
  await dispatch({
    type: "chat.finished",
    sessionId: "s",
    runId: "r1",
    sequence: 4,
    message: {
      id: "a1",
      role: "assistant",
      content: reply,
      createdAt: new Date().toISOString(),
      modelId: "deepseek-v4-pro",
      durationMs: 4_240,
      inputTokens: 1_234,
      outputTokens: 350,
    },
  });

  // Finished: reasoning stays with its reply but was never sent to the host.
  const answer = page.locator("article.assistant-message");
  await expect(answer).toHaveCount(1);
  await expect(
    answer.getByRole("region", { name: "Provider reasoning" }),
  ).toContainText("step 30");
  expect(await posted()).not.toContain("step 30");
  await expect(answer.locator(".turn-summary")).toHaveText(
    "deepseek-v4-pro · 4.2s · 1.2K in / 350 out · 9 lines · 1 code block (1 line) · 1 file referenced",
  );

  await answer.getByRole("button", { name: "Copy reply" }).click();
  await answer.getByRole("button", { name: "Copy reasoning" }).click();
  await answer.getByRole("button", { name: "Copy introduction" }).click();
  await answer.getByRole("button", { name: "Copy section: Plan" }).click();
  await answer.getByRole("button", { name: "Copy ts block" }).click();
  const copies = await page.evaluate(() =>
    (
      window as Window & { __nexaMessages?: { type: string; text?: string }[] }
    ).__nexaMessages
      ?.filter((message) => message.type === "clipboard.copy")
      .map((message) => message.text),
  );
  expect(copies).toEqual([
    reply,
    reasoning,
    "Here is the plan.",
    "## Plan\n\n- edit `src/app.ts`\n\n```ts\nexport const a = 1;\n```",
    "export const a = 1;",
  ]);
  // Splitting into sections must not change the visible text.
  expect(
    await answer
      .locator(".reply-content")
      .evaluate((element) => element.textContent),
  ).toBe(reply);
  await expect(
    answer.getByRole("button", { name: "Copy reply: copied" }),
  ).toBeVisible();
  await expect(
    page.locator("article.user-message button.copy-button"),
  ).toHaveCount(0);
  await answer.screenshot({ path: "test-results/reasoning-reply.png" });
});
