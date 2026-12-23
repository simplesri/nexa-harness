import { expect, test, type Page } from "@playwright/test";

const STREAM = "6f1c2d4e-8a9b-4c3d-9e1f-2a3b4c5d6e7f";
const HOST = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PRODUCER = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const RUN = "2c3d4e5f-6a7b-4c8d-8e9f-1a2b3c4d5e6f";
const OPERATION = "3d4e5f6a-7b8c-4d9e-9f0a-2b3c4d5e6f7a";
const LOG = "4e5f6a7b-8c9d-4e0f-8a1b-3c4d5e6f7a8b";

type Message = { type: string; [key: string]: unknown };

const sent = (page: Page) =>
  page.evaluate(
    () =>
      (window as Window & { __nexaMessages?: Message[] }).__nexaMessages ?? [],
  );

test("diagnostics inspector shows streamed events and queries logs", async ({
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
  await page.getByRole("button", { name: "Diagnostics" }).click();
  await expect
    .poll(async () =>
      (await sent(page)).some(
        (message) => message.type === "observer.subscribe",
      ),
    )
    .toBe(true);

  const timestamp = new Date().toISOString();
  await page.evaluate(
    ({ STREAM, HOST, PRODUCER, RUN, OPERATION, timestamp }) => {
      const sink = (id: string) => ({
        id,
        state: "ok",
        accepted: 1,
        dropped: 0,
        queueDepth: 0,
      });
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "observer.snapshot",
            version: 1,
            streamId: STREAM,
            watermark: 1,
            incomplete: false,
            events: [
              {
                schemaVersion: 1,
                eventId: "5f6a7b8c-9d0e-4f1a-9b2c-4d5e6f7a8b9c",
                type: "llm.request.completed",
                category: "lifecycle",
                timestamp,
                producerId: PRODUCER,
                producerSequence: 1,
                source: "harness.llm",
                hostSessionId: HOST,
                runId: RUN,
                operationId: OPERATION,
                operationKind: "llm",
                operationName: "model.stream",
                payload: { status: "completed", chunkCount: 12 },
                streamId: STREAM,
                sequence: 1,
                receivedAt: timestamp,
              },
            ],
            health: {
              capturing: true,
              logLocation: "project",
              collector: {
                streamId: STREAM,
                accepted: 1,
                duplicates: 0,
                conflicts: 0,
                rejected: 0,
                gaps: 0,
                earliestSequence: 1,
                latestSequence: 1,
                subscribers: 1,
              },
              sinks: [sink("file"), sink("database"), sink("output")],
            },
          },
        }),
      );
    },
    { STREAM, HOST, PRODUCER, RUN, OPERATION, timestamp },
  );

  await expect(
    page.getByRole("status").filter({ hasText: "Capture on" }),
  ).toContainText("1 events");
  const tree = page.getByRole("tree", { name: "Operations" });
  await expect(tree.getByRole("treeitem")).toContainText("model.stream");
  await expect(tree.getByRole("treeitem")).toContainText("Completed");

  await page.getByRole("tab", { name: "Events" }).click();
  const events = page.getByRole("list", { name: "Execution events" });
  await events
    .getByRole("button", { name: /llm\.request\.completed/u })
    .click();
  const detail = page.getByLabel("Event detail");
  await expect(detail).toContainText("model.stream");
  await expect(detail).toContainText("chunkCount");
  await expect(detail).toContainText("12");

  await page.getByRole("tab", { name: "Logs" }).click();
  await expect
    .poll(async () =>
      (await sent(page)).find(
        (message) => message.type === "diagnostics.logs.query",
      ),
    )
    .toMatchObject({ minLevel: "info" });
  const query = (await sent(page)).findLast(
    (message) => message.type === "diagnostics.logs.query",
  );
  await page.evaluate(
    ({ requestId, LOG, timestamp }) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "diagnostics.logs.result",
            requestId,
            available: true,
            records: [
              {
                logId: LOG,
                time: timestamp,
                level: 40,
                module: "extension.webview",
                code: "webview.post.failed",
                attrs: { count: 2 },
              },
            ],
          },
        }),
      ),
    { requestId: query?.["requestId"], LOG, timestamp },
  );
  await expect(page.getByRole("tabpanel", { name: "Logs" })).toContainText(
    "webview.post.failed",
  );
});
