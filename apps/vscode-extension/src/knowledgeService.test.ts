import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentMode, Instrumentation } from "@nexa-harness/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  KnowledgeToolService,
  type KnowledgeSettingsLike,
} from "./knowledgeService.js";
import type { Logger } from "./logging.js";

const NOTE = `---
type: Domain Knowledge
title: File upload validation
description: Rules implemented before and after file submission.
tags: [upload, validation]
---

# Before upload

Accepted file types and validation rules.
`;

const ENABLED: KnowledgeSettingsLike = {
  enabled: true,
  userEnabled: true,
  projectEnabled: true,
  captureEnabled: true,
  retrievalEnabled: true,
  searchLimit: 10,
};

let appHome: string;
let projectRoot: string;
let settings: KnowledgeSettingsLike;
let mode: AgentMode;
let emit: ReturnType<typeof vi.fn>;

beforeEach(() => {
  appHome = mkdtempSync(join(tmpdir(), "nexa-knowledge-"));
  projectRoot = mkdtempSync(join(tmpdir(), "nexa-proj-"));
  settings = { ...ENABLED };
  mode = "agent";
  emit = vi.fn();
});

afterEach(() => {
  rmSync(appHome, { recursive: true, force: true });
  rmSync(projectRoot, { recursive: true, force: true });
});

function service(sourceRoot?: () => string | undefined): KnowledgeToolService {
  const logger: Logger = {
    log: () => {},
    child: () => logger,
  } as unknown as Logger;
  return new KnowledgeToolService({
    appHome,
    projectRoot: () => projectRoot,
    ...(sourceRoot === undefined ? {} : { sourceRoot }),
    mode: () => mode,
    settings: () => settings,
    logger,
    instrumentation: { start: vi.fn(), emit } as unknown as Instrumentation,
  });
}

function emitted(type: string): readonly Record<string, unknown>[] {
  return emit.mock.calls
    .filter(([eventType]) => eventType === type)
    .map(([, payload]) => payload as Record<string, unknown>);
}

describe("KnowledgeToolService", () => {
  it("stores knowledge under the app home, never in the project folder", () => {
    expect(service().root).toBe(join(appHome, "knowledge"));
    expect(service().root.startsWith(projectRoot)).toBe(false);
  });

  it("saves, reads and searches project and user knowledge", async () => {
    const port = service();
    const saved = await port.save({
      scope: "project",
      path: "file-upload.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: "test",
    });
    expect(saved.ok).toBe(true);
    expect(saved.content).toContain("Created project knowledge");

    const read = await port.read({
      scope: "project",
      path: "file-upload.md",
      maxBytes: undefined,
    });
    expect(read.ok).toBe(true);
    expect(read.content).toContain("revision: sha256:");
    const revision =
      /revision: (sha256:[0-9a-f]+)/u.exec(read.content)?.[1] ?? "";

    const updated = await port.save({
      scope: "project",
      path: "file-upload.md",
      content: NOTE.replace("before", "during"),
      expectedRevision: revision,
      reason: undefined,
    });
    expect(updated.ok).toBe(true);
    expect(updated.content).toContain("Updated project knowledge");

    const found = await port.search({
      query: "validation",
      scope: "both",
      type: undefined,
      limit: undefined,
    });
    expect(found.ok).toBe(true);
    expect(found.content).toContain("[project] file-upload.md");
  });

  it("emits allowlisted telemetry without file content or query text", async () => {
    const port = service();
    await port.save({
      scope: "user",
      path: "notes.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: "confidential customer detail",
    });
    await port.search({
      query: "secret-query-term",
      scope: "user",
      type: undefined,
      limit: undefined,
    });
    await port.read({ scope: "user", path: "notes.md", maxBytes: undefined });

    const save = emitted("knowledge.save")[0];
    expect(save).toMatchObject({
      operation: "save",
      scope: "user",
      fileId: "notes.md",
      outcome: "created",
    });
    expect(JSON.stringify(save)).not.toContain("Accepted file types");
    expect(JSON.stringify(save)).not.toContain("confidential");

    const search = emitted("knowledge.search")[0];
    expect(search).toMatchObject({
      operation: "search",
      scope: "user",
      matches: 0,
    });
    expect(JSON.stringify(search)).not.toContain("secret-query-term");

    const read = emitted("knowledge.read")[0];
    expect(read).toMatchObject({
      operation: "read",
      scope: "user",
      fileId: "notes.md",
    });
    expect(typeof read["bytes"]).toBe("number");
    expect(typeof read["estimatedTokens"]).toBe("number");
    expect(JSON.stringify(read)).not.toContain("Accepted file types");
  });

  it("honours disabled, capture and retrieval settings", async () => {
    settings = { ...ENABLED, enabled: false };
    const disabled = await service().search({
      query: "x",
      scope: "both",
      type: undefined,
      limit: undefined,
    });
    expect(disabled.ok).toBe(false);

    settings = { ...ENABLED, captureEnabled: false };
    const noCapture = await service().save({
      scope: "user",
      path: "a.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    expect(noCapture.ok).toBe(false);
    expect(noCapture.content).toContain("capture-disabled");

    settings = { ...ENABLED, retrievalEnabled: false };
    const noRetrieval = await service().search({
      query: "x",
      scope: "both",
      type: undefined,
      limit: undefined,
    });
    expect(noRetrieval.ok).toBe(false);
    expect(noRetrieval.content).toContain("retrieval-disabled");
  });

  it("allows creating but blocks updating an existing file outside Agent mode", async () => {
    const port = service();
    const first = await port.save({
      scope: "user",
      path: "n.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    expect(first.ok).toBe(true);
    mode = "ask";
    const update = await port.save({
      scope: "user",
      path: "n.md",
      content: NOTE.replace("before", "after"),
      expectedRevision: undefined,
      reason: undefined,
    });
    expect(update.ok).toBe(false);
    expect(update.content).toContain("update-not-allowed");
    const createNew = await port.save({
      scope: "user",
      path: "new.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    expect(createNew.ok).toBe(true);
  });

  it("binds project scope to the active project id and isolates other projects", async () => {
    const saved = await service().save({
      scope: "project",
      path: "private.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    expect(saved.ok).toBe(true);
    projectRoot = mkdtempSync(join(tmpdir(), "nexa-proj-other-"));
    const other = service();
    const read = await other.read({
      scope: "project",
      path: "private.md",
      maxBytes: undefined,
    });
    expect(read.ok).toBe(false);
    expect(read.content).toContain("not-found");
    rmSync(projectRoot, { recursive: true, force: true });
  });
});

describe("KnowledgeToolService UI operations", () => {
  it("lists scope metadata without bodies and emits a refresh event", async () => {
    const port = service();
    await port.save({
      scope: "project",
      path: "overview.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    const listed = await port.list("project");
    expect(listed.ok).toBe(true);
    expect(listed.entries.map((entry) => entry.path)).toEqual(["overview.md"]);
    expect(listed.entries[0]?.type).toBe("Domain Knowledge");
    expect(listed.entries[0]?.title).toBe("File upload validation");
    expect(JSON.stringify(listed)).not.toContain("Accepted file types");
    expect(emitted("knowledge.ui.refresh")[0]).toMatchObject({
      scope: "project",
      count: 1,
      source: "ui",
      status: "ok",
    });
  });

  it("serves UI search and read with UI source telemetry", async () => {
    const port = service();
    await port.save({
      scope: "user",
      path: "notes.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    const found = await port.searchForUi({
      query: "validation",
      scope: "user",
      type: undefined,
    });
    expect(found.ok).toBe(true);
    expect(found.hits[0]?.path).toBe("notes.md");
    expect(emitted("knowledge.search").at(-1)).toMatchObject({
      scope: "user",
      source: "ui",
    });
    const read = await port.readForUi({ scope: "user", path: "notes.md" });
    expect(read.ok).toBe(true);
    expect(read.revision).toMatch(/^sha256:/u);
    expect(emitted("knowledge.ui.open").at(-1)).toMatchObject({
      scope: "user",
      fileId: "notes.md",
      source: "ui",
    });
  });

  it("lets a user edit and update an existing file in Ask mode", async () => {
    const port = service();
    await port.save({
      scope: "project",
      path: "rules.md",
      content: NOTE,
      expectedRevision: undefined,
      reason: undefined,
    });
    mode = "ask";
    const read = await port.readForUi({ scope: "project", path: "rules.md" });
    expect(read.ok).toBe(true);
    const saved = await port.saveForUi({
      scope: "project",
      path: "rules.md",
      content: NOTE.replace("before", "during"),
      expectedRevision: read.revision,
      reason: "ui edit",
    });
    expect(saved.ok).toBe(true);
    expect(saved.outcome).toBe("updated");
    expect(emitted("knowledge.ui.document.save").at(-1)).toMatchObject({
      scope: "project",
      fileId: "rules.md",
      source: "ui",
      outcome: "updated",
      status: "ok",
    });
    expect(emitted("knowledge.ui.document.edit").at(-1)).toMatchObject({
      fileId: "rules.md",
      status: "ok",
    });
    const conflict = await port.saveForUi({
      scope: "project",
      path: "rules.md",
      content: NOTE,
      expectedRevision: read.revision,
      reason: "ui edit",
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.reason).toBe("revision-conflict");
  });

  it("resolves absolute file paths only inside the authorized scope", () => {
    const port = service();
    const path = port.absolutePathFor("project", "rules.md");
    expect(path).toBeDefined();
    expect(path?.startsWith(join(appHome, "knowledge", "projects"))).toBe(true);
    expect(port.absolutePathFor("project", "../escape.md")).toBeUndefined();
    expect(port.absolutePathFor("user", "notes.md")).toBe(join(appHome, "knowledge", "user", "notes.md"));
  });

  it("reads and saves the Knowledge tab's project scope from the chosen source folder", async () => {
    const other = mkdtempSync(join(tmpdir(), "nexa-source-"));
    try {
      const port = service(() => other);
      // The agent's tools always use the active project.
      expect(port.projectId()).not.toBe(port.uiProjectId());
      expect(port.uiDestinationDirectory()).toBe(
        join(appHome, "knowledge", "projects", port.uiProjectId()),
      );
      // A UI save lands under the chosen source folder's project id.
      const saved = await port.saveForUi({
        scope: "project",
        path: "from-source.md",
        content: NOTE,
        expectedRevision: undefined,
        reason: undefined,
      });
      expect(saved.ok).toBe(true);
      const absolute = port.absolutePathFor("project", "from-source.md");
      expect(absolute).toBeDefined();
      expect(absolute).toBe(
        join(
          appHome,
          "knowledge",
          "projects",
          port.uiProjectId() ?? "",
          "from-source.md",
        ),
      );
      expect(existsSync(absolute ?? "")).toBe(true);
      // The UI lists it; the agent's active-project scope does not see it.
      const listed = await port.list("project");
      expect(listed.entries.map((entry) => entry.path)).toEqual([
        "from-source.md",
      ]);
      const agentSearch = await port.search({
        query: "validation",
        scope: "project",
        type: undefined,
        limit: undefined,
      });
      expect(agentSearch.content).not.toContain("from-source.md");
      // Without a selected source folder the UI uses the active project again.
      const fallback = service(() => undefined);
      expect(fallback.uiProjectId()).toBe(fallback.projectId());
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("derives the scope link graph from the notes on disk with broken links flagged", async () => {
    const port = service();
    await port.saveForUi({
      scope: "project",
      path: "overview.md",
      content: `${NOTE}\nSee [Rules](rules.md), [Deep](nested/deep.md) and [Gone](gone.md).`,
      expectedRevision: undefined,
      reason: undefined,
    });
    await port.saveForUi({
      scope: "project",
      path: "rules.md",
      content: NOTE.replace("File upload validation", "Rules") + "\nSee [Deep](nested/deep.md).",
      expectedRevision: undefined,
      reason: undefined,
    });
    await port.saveForUi({
      scope: "project",
      path: "nested/deep.md",
      content: NOTE.replace("File upload validation", "Deep"),
      expectedRevision: undefined,
      reason: undefined,
    });
    const graph = await port.graph("project");
    expect(graph.ok).toBe(true);
    expect(graph.total).toBe(3);
    const byPath = new Map(graph.nodes.map((node) => [node.path, node]));
    expect(byPath.get("overview.md")?.title).toBe("File upload validation");
    expect(byPath.get("overview.md")?.linksOut).toBe(2);
    expect(byPath.get("nested/deep.md")?.linksIn).toBe(2);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        { scope: "project", source: "overview.md", target: "rules.md", broken: false },
        { scope: "project", source: "overview.md", target: "nested/deep.md", broken: false },
        { scope: "project", source: "overview.md", target: "gone.md", broken: true },
      ]),
    );
    expect(emitted("knowledge.ui.refresh").at(-1)).toMatchObject({
      operation: "graph",
      scope: "project",
      count: 3,
      status: "ok",
      source: "ui",
    });
  });
});
