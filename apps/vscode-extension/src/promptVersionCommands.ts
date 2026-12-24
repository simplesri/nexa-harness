import * as vscode from "vscode";
import type { ChatHost } from "./chatHost.js";

type Register = (
  command: string,
  action: (...args: unknown[]) => unknown,
) => void;

const MAX_LABEL_CHARS = 80;

/**
 * "System Prompt Versions" and "Save System Prompt Version", mirroring Flex
 * Chat. A version is free text appended to the composed prompt; the publisher
 * and user prompt files stay reachable through "Prompt files…".
 */
export function registerPromptVersionCommands(
  register: Register,
  host: ChatHost,
  managePromptFiles: () => Promise<void>,
): void {
  const versions = host.promptVersions;
  const openDraft = async (content: string): Promise<void> => {
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument({
        content,
        language: "markdown",
      }),
    );
    void vscode.window.showInformationMessage(
      "Nexa: edit the prompt, then run “Nexa: Save System Prompt Version” to save and use it.",
    );
  };

  register("nexa.editSystemPrompt", async () => {
    const list = await versions.list();
    const activeId = (await versions.active())?.id;
    type Item = vscode.QuickPickItem & {
      readonly action: "new" | "none" | "files" | "version";
      readonly id?: string;
    };
    const items: Item[] = [
      {
        label: "$(add) New version…",
        description: "Start from the active version",
        action: "new",
      },
      {
        label: `${activeId === undefined ? "$(check) " : ""}Use no custom prompt`,
        description: "Only the publisher and user prompt files apply",
        action: "none",
      },
      {
        label: "$(file-text) Prompt files…",
        description: "Edit or turn off the publisher and user prompt files",
        action: "files",
      },
      ...(list.length === 0
        ? []
        : [
            {
              label: "Versions",
              kind: vscode.QuickPickItemKind.Separator,
              action: "version" as const,
            },
          ]),
      ...list.map((version) => ({
        label: `${version.id === activeId ? "$(check) " : ""}${version.label}`,
        description: new Date(version.createdAt).toLocaleString(),
        detail: version.text.replace(/\s+/gu, " ").slice(0, 160),
        action: "version" as const,
        id: version.id,
      })),
    ];
    const picked = await vscode.window.showQuickPick(items, {
      title: "Nexa: System Prompt Versions",
      placeHolder: "The active version is added to every turn's system prompt",
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (picked === undefined) return;
    if (picked.action === "files") {
      await managePromptFiles();
      return;
    }
    if (picked.action === "new") {
      await openDraft(await versions.activeText());
      return;
    }
    if (picked.action === "none") {
      if (activeId !== undefined) await versions.deactivate();
      void vscode.window.showInformationMessage(
        "Nexa: no custom prompt from the next turn.",
      );
      return;
    }
    const version = list.find(({ id }) => id === picked.id);
    if (version === undefined) return;
    const action = await vscode.window.showQuickPick(
      [
        ...(version.id === activeId
          ? []
          : [{ label: "$(check) Use this version", id: "activate" as const }]),
        { label: "$(edit) Edit as a new version", id: "edit" as const },
        { label: "$(eye) View", id: "view" as const },
        { label: "$(trash) Delete", id: "delete" as const },
      ],
      { title: version.label },
    );
    if (action === undefined) return;
    switch (action.id) {
      case "activate":
        await versions.activate(version.id);
        void vscode.window.showInformationMessage(
          `Nexa: “${version.label}” is used from the next turn.`,
        );
        return;
      case "edit":
        await openDraft(version.text);
        return;
      case "view":
        await vscode.window.showTextDocument(
          await vscode.workspace.openTextDocument({
            content: version.text,
            language: "markdown",
          }),
          { preview: true },
        );
        return;
      case "delete": {
        const confirm = await vscode.window.showWarningMessage(
          `Delete the prompt version “${version.label}”?`,
          {
            modal: true,
            detail:
              version.id === activeId
                ? "It is the active version; no custom prompt applies afterwards."
                : "Other versions are kept.",
          },
          "Delete",
        );
        if (confirm === "Delete") await versions.remove(version.id);
      }
    }
  });

  register("nexa.saveSystemPromptVersion", async () => {
    const editor = vscode.window.activeTextEditor;
    const text = editor?.document.getText(
      editor.selection.isEmpty ? undefined : editor.selection,
    );
    if (editor === undefined || text === undefined || text.trim() === "") {
      void vscode.window.showWarningMessage(
        "Nexa: open the prompt text in an editor (or select it), then run this command again.",
      );
      return;
    }
    const firstLine =
      text
        .split(/\r?\n/u)
        .map((line) => line.replace(/^#+\s*/u, "").trim())
        .find((line) => line.length > 0) ?? "";
    const label = await vscode.window.showInputBox({
      title: "Nexa: Save System Prompt Version",
      prompt: "A short name for this version",
      value: firstLine.slice(0, MAX_LABEL_CHARS),
      validateInput: (value) =>
        value.trim().length === 0
          ? "Enter a name."
          : value.length > MAX_LABEL_CHARS
            ? `Use at most ${MAX_LABEL_CHARS} characters.`
            : undefined,
    });
    if (label === undefined) return;
    try {
      await versions.create(label.trim(), text);
    } catch (error) {
      void vscode.window.showErrorMessage(
        `Nexa: the version was not saved — ${
          error instanceof Error && error.message.includes("size limit")
            ? "it is larger than 32 KB."
            : "the prompt versions file could not be written."
        }`,
      );
      return;
    }
    void vscode.window.showInformationMessage(
      `Nexa: saved “${label.trim()}” and use it from the next turn.`,
    );
  });
}
