import { expect, test } from "@playwright/test";

test("Changes tab reviews agent edits and sends host-validated decisions", async ({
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
    page.evaluate(
      () =>
        (window as Window & { __nexaMessages?: Record<string, unknown>[] })
          .__nexaMessages ?? [],
    );

  await dispatch({
    type: "state.snapshot",
    protocolVersion: 1,
    sessionId: "s",
    sequence: 0,
    draft: "",
    messages: [],
    mode: "agent",
  });
  const tab = page.getByRole("button", { name: /^Changes/u });
  await expect(tab).toHaveCount(0);

  const state = {
    type: "review.state",
    view: "inline",
    mode: "review",
    available: true,
    files: [
      {
        path: "src/app.ts",
        kind: "modify",
        additions: 1,
        deletions: 1,
        hunks: [
          {
            id: "h1",
            decision: "pending",
            line: 2,
            additions: 1,
            deletions: 1,
            truncated: false,
            lines: [
              { kind: "context", text: "alpha", before: 1, after: 1 },
              { kind: "removed", text: "beta", before: 2 },
              { kind: "added", text: "BETA", after: 2 },
            ],
          },
        ],
      },
      {
        path: "notes/new.md",
        kind: "create",
        additions: 1,
        deletions: 0,
        hunks: [
          {
            id: "h1",
            decision: "pending",
            line: 1,
            additions: 1,
            deletions: 0,
            truncated: false,
            lines: [{ kind: "added", text: "# New", after: 1 }],
          },
        ],
      },
    ],
  };
  await dispatch({ ...state, reveal: true });
  await expect(tab).toContainText("2");
  await expect(page.locator(".changes-summary")).toContainText(
    "2 changes in 2 files",
  );
  await expect(page.getByText("Added: BETA")).toBeVisible();
  await expect(page.getByText("Removed: beta")).toBeVisible();
  await expect(page.getByLabel("Created")).toBeVisible();

  const file = page
    .getByRole("listitem")
    .filter({ hasText: "src/app.ts" })
    .first();
  await file.getByRole("button", { name: "Undo", exact: true }).click();
  await file.getByRole("button", { name: "Line 2" }).click();
  await page.getByRole("button", { name: "Keep all" }).click();
  await page.getByRole("radio", { name: "Side by side" }).click();
  await page.getByRole("button", { name: /Next/u }).click();

  expect(await posted()).toEqual(
    expect.arrayContaining([
      {
        type: "review.decide",
        path: "src/app.ts",
        hunkId: "h1",
        decision: "undo",
      },
      { type: "review.open", path: "src/app.ts", hunkId: "h1" },
      { type: "review.decideAll", decision: "keep" },
      { type: "review.view.select", view: "side-by-side" },
      { type: "review.navigate", direction: "next" },
    ]),
  );

  await dispatch({
    ...state,
    files: [state.files[0]],
    outcome: {
      status: "conflict",
      files: 1,
      message: "The file changed after the agent wrote it.",
    },
  });
  await expect(page.getByRole("alert").first()).toContainText(
    "changed after the agent wrote it",
  );

  // Once everything is decided the tab stays while open, then the queue is empty.
  await dispatch({ ...state, files: [] });
  await expect(page.locator(".changes-summary")).toContainText(
    "No agent changes are awaiting review.",
  );
});

test("Changes tab lists command changes and reviewed folders without exposing paths", async ({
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
    sessionId: "s",
    sequence: 0,
    draft: "",
    messages: [],
    mode: "agent",
  });
  await dispatch({
    type: "review.state",
    view: "inline",
    mode: "review",
    available: true,
    files: [],
    roots: [
      { name: "app", kind: "workspace" },
      { name: "shared-lib", kind: "external" },
    ],
    commandChanges: [
      {
        root: "app",
        path: "dist/out.js",
        kind: "create",
        additions: 3,
        deletions: 0,
      },
      {
        root: "shared-lib",
        path: "src/index.ts",
        kind: "modify",
        additions: 1,
        deletions: 2,
      },
    ],
  });
  // Command changes alone surface the tab with their count.
  const tab = page.getByRole("button", { name: /^Changes/u });
  await expect(tab).toContainText("2");
  await tab.click();

  const commands = page.getByRole("region", {
    name: "Changes made by commands",
  });
  await expect(commands).toContainText("shared-lib: src/index.ts");
  const lib = commands
    .getByRole("listitem")
    .filter({ hasText: "src/index.ts" });
  await lib.getByRole("button", { name: "Keep" }).click();
  await lib.getByRole("button", { name: "Undo…" }).click();
  await lib.getByRole("button", { name: /src\/index\.ts/u }).click();

  const folders = page.getByRole("region", { name: "Folders under review" });
  await expect(folders.getByText("workspace")).toBeVisible();
  await expect(
    folders.getByRole("button", { name: "Stop reviewing app" }),
  ).toHaveCount(0);
  await folders
    .getByRole("button", { name: "Stop reviewing shared-lib" })
    .click();
  await folders.getByRole("button", { name: "+ Folder to review" }).click();

  const posted = await page.evaluate(
    () =>
      (window as Window & { __nexaMessages?: Record<string, unknown>[] })
        .__nexaMessages ?? [],
  );
  expect(posted).toEqual(
    expect.arrayContaining([
      {
        type: "review.command.decide",
        root: "shared-lib",
        path: "src/index.ts",
        decision: "keep",
      },
      {
        type: "review.command.decide",
        root: "shared-lib",
        path: "src/index.ts",
        decision: "undo",
      },
      { type: "review.command.open", root: "shared-lib", path: "src/index.ts" },
      { type: "review.root.remove", root: "shared-lib" },
      { type: "review.root.add" },
    ]),
  );
});
