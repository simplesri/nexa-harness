import { expect, test } from "@playwright/test";

test("renders host-streamed messages and sends a chat prompt", async ({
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
  await expect
    .poll(() =>
      page.evaluate(() => {
        const messages = (
          window as Window & { __nexaMessages?: { type: string }[] }
        ).__nexaMessages;
        return messages?.some((message) => message.type === "ready") ?? false;
      }),
    )
    .toBe(true);

  await page.evaluate(() => {
    const dispatch = (data: unknown) =>
      window.dispatchEvent(new MessageEvent("message", { data }));
    dispatch({
      type: "state.snapshot",
      protocolVersion: 1,
      sessionId: "session-1",
      sequence: 0,
      draft: "",
      messages: [],
    });
    dispatch({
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
    });
    dispatch({
      type: "config.status",
      status: "ready",
      message: "Configuration ready",
    });
  });

  const composer = page.getByRole("textbox", { name: "Message" });
  await expect(composer).toBeEnabled();
  await composer.fill("Summarize this function");
  await page.getByRole("button", { name: "Send" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const messages = (
          window as Window & {
            __nexaMessages?: { type: string; text?: string }[];
          }
        ).__nexaMessages;
        return (
          messages?.some(
            (message) =>
              message.type === "chat.send" &&
              message.text === "Summarize this function",
          ) ?? false
        );
      }),
    )
    .toBe(true);

  await page.evaluate(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "chat.user",
          sessionId: "session-1",
          runId: "run-1",
          sequence: 1,
          message: {
            id: "user-1",
            role: "user",
            content: "Summarize this function",
            createdAt: new Date().toISOString(),
          },
        },
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "chat.delta",
          sessionId: "session-1",
          sequence: 2,
          runId: "run-1",
          text: "It returns a value.",
        },
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "chat.delta",
          sessionId: "session-1",
          sequence: 2,
          runId: "run-1",
          text: " duplicate",
        },
      }),
    );
  });
  await expect(page.getByText("It returns a value.")).toBeVisible();
  await expect(page.getByText("It returns a value. duplicate")).toHaveCount(0);

  const contentLefts = await page
    .locator(".message-content")
    .evaluateAll((blocks) =>
      blocks.map((block) => Math.round(block.getBoundingClientRect().left)),
    );
  expect(contentLefts).toHaveLength(2);
  expect(contentLefts[0]).toBe(contentLefts[1]);
});
