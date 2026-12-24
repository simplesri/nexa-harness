import { expect, test } from "@playwright/test";

const APPROVAL_ID = "3f1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607";

test("Agent mode shows permissions, approval actions and change counts", async ({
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
    mode: "ask",
  });
  const mode = page.getByRole("combobox", { name: "Agent mode" });

  // Untrusted or folderless workspaces keep Agent unavailable.
  await dispatch({
    type: "agent.permission.state",
    preset: "ask-tools",
    presets: [
      "read-only",
      "ask-everything",
      "ask-tools",
      "auto-edit",
      "session-unrestricted",
      "unrestricted",
    ],
    grants: [],
    available: false,
  });
  await expect(mode.locator('option[value="agent"]')).toBeDisabled();

  await dispatch({
    type: "agent.permission.state",
    preset: "ask-tools",
    presets: [
      "read-only",
      "ask-everything",
      "ask-tools",
      "auto-edit",
      "session-unrestricted",
      "unrestricted",
    ],
    grants: ["modify"],
    available: true,
  });
  await mode.selectOption("agent");
  await dispatch({ type: "agent.mode.state", mode: "agent" });
  const preset = page.getByRole("combobox", { name: "Agent permissions" });
  await expect(preset).toHaveValue("ask-tools");
  await expect(preset.locator("option")).toHaveCount(6);
  await dispatch({
    type: "agent.permission.state",
    preset: "unrestricted",
    presets: ["ask-tools", "auto-edit", "unrestricted"],
    grants: ["modify"],
    available: true,
  });
  await expect(preset).toHaveValue("unrestricted");
  await expect(page.getByRole("note")).toContainText("not sandboxed");
  await preset.selectOption("auto-edit");
  await page.getByRole("button", { name: "Revoke chat grants" }).click();

  await dispatch({
    type: "chat.tool",
    sessionId: "s",
    runId: "r1",
    activity: {
      callId: "c1",
      tool: "edit_file",
      operation: "modify",
      target: "src/app.ts",
      status: "awaiting-approval",
      detail: "+2 −1",
      approval: { id: APPROVAL_ID, canGrantSession: true, hasDiff: true },
    },
  });
  const actions = page.getByRole("list", { name: "Agent actions" });
  await expect(actions).toContainText("Edit");
  await expect(actions).toContainText("src/app.ts");
  await expect(actions).toContainText("Needs approval");
  await actions.getByRole("button", { name: "View diff" }).click();
  await actions.getByRole("button", { name: "Approve", exact: true }).click();

  const sent = await posted();
  expect(sent).toContainEqual({
    type: "agent.permission.select",
    preset: "auto-edit",
  });
  expect(sent).toContainEqual({ type: "agent.grants.revoke" });
  expect(sent).toContainEqual({
    type: "approval.diff",
    approvalId: APPROVAL_ID,
  });
  expect(sent).toContainEqual({
    type: "approval.respond",
    approvalId: APPROVAL_ID,
    decision: "approve",
  });

  // The host updates the same call; approval buttons disappear.
  await dispatch({
    type: "chat.tool",
    sessionId: "s",
    runId: "r1",
    activity: {
      callId: "c1",
      tool: "edit_file",
      operation: "modify",
      target: "src/app.ts",
      status: "succeeded",
      detail: "+2 −1",
    },
  });
  await expect(actions.locator("li")).toHaveCount(1);
  await expect(actions).toContainText("Done");
  await expect(actions.getByRole("button")).toHaveCount(0);

  await dispatch({
    type: "chat.finished",
    sessionId: "s",
    runId: "r1",
    sequence: 3,
    message: {
      id: "a1",
      role: "assistant",
      content: "Updated the file.",
      createdAt: new Date().toISOString(),
      changes: { files: 1, linesAdded: 2, linesRemoved: 1, commands: 0 },
    },
  });
  const answer = page.locator("article.assistant-message");
  await expect(answer).toHaveCount(1);
  await expect(
    answer.getByRole("list", { name: "Agent actions" }),
  ).toContainText("src/app.ts");
  await expect(answer.locator(".turn-summary")).toHaveText(
    "1 line · 1 file changed (+2 −1)",
  );
  await answer.screenshot({ path: "test-results/agent-turn.png" });
});
