import { mkdtempSync, rmSync } from "node:fs";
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

function service(): KnowledgeToolService {
  const logger: Logger = {
    log: () => {},
    child: () => logger,
  } as unknown as Logger;
  return new KnowledgeToolService({
    appHome,
    projectRoot: () => projectRoot,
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
