import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CheckpointStore } from "@nexa-commons/sdk/transactions";
import { reviewFileSchema } from "@nexa-harness/runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentWorkspace, type StagedChange } from "../agentTools.js";
import type { Logger } from "../logging.js";
import { toReviewFile } from "./reviewModel.js";
import { ReviewService } from "./reviewService.js";

let root: string;
let workspace: AgentWorkspace;
let checkpoints: CheckpointStore;
let logs: unknown[][];
let service: ReviewService;

const ORIGINAL =
  "alpha\nbeta\ngamma\ndelta\nepsilon\nzeta\neta\ntheta\niota\nkappa\n";

function makeService(): ReviewService {
  const logger = {
    log: (...args: unknown[]) => logs.push(args),
    child: () => logger,
  } as unknown as Logger;
  return new ReviewService({
    workspace,
    checkpoints,
    ownersDirectory: join(root, ".nexa", "data", "review-owners"),
    projectRoot: root,
    logger,
    onChanged: () => undefined,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "nexa-review-"));
  workspace = new AgentWorkspace(root);
  checkpoints = new CheckpointStore(join(root, ".nexa", "data", "checkpoints"));
  logs = [];
  writeFileSync(join(root, "a.txt"), ORIGINAL);
  service = makeService();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const read = (name: string) => readFileSync(join(root, name), "utf8");

async function track(change: StagedChange): Promise<void> {
  await service.track(change, () => workspace.apply(change));
}

async function editTwoRegions(): Promise<void> {
  await track(await workspace.stageEdit("a.txt", "beta\n", "BETA\n"));
  await track(await workspace.stageEdit("a.txt", "iota\n", "IOTA\n"));
}

describe("ReviewService", () => {
  it("tracks separated edits as separate pending hunks and keeps them", async () => {
    await editTwoRegions();
    const file = service.file("a.txt");
    expect(file?.kind).toBe("modify");
    expect(file?.hunks).toHaveLength(2);
    expect(service.pendingCount).toBe(2);
    expect((await checkpoints.list()).length).toBe(1);

    const outcome = await service.decide("a.txt", undefined, "keep");
    expect(outcome.status).toBe("kept");
    expect(read("a.txt")).toContain("BETA");
    expect(service.files).toHaveLength(0);
    expect(await checkpoints.list()).toHaveLength(0);
  });

  it("undoes one hunk, keeps the other, and rebases the rest", async () => {
    await editTwoRegions();
    const [first, second] = service.file("a.txt")!.hunks;
    await service.decide("a.txt", [first!.hunk.id], "undo");
    expect(read("a.txt")).toBe(ORIGINAL.replace("iota", "IOTA"));
    const remaining = service
      .file("a.txt")!
      .hunks.filter((entry) => entry.decision === "pending");
    expect(remaining.map((entry) => entry.hunk.id)).toEqual([second!.hunk.id]);

    await service.decide("a.txt", undefined, "undo");
    expect(read("a.txt")).toBe(ORIGINAL);
    expect(service.files).toHaveLength(0);
  });

  it("rolls back created and deleted files byte for byte", async () => {
    const bom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from("x\r\ny\r\n"),
    ]);
    writeFileSync(join(root, "b.txt"), bom);
    await track(await workspace.stageCreate("new/c.txt", "hello\n"));
    await track(await workspace.stageDelete("b.txt"));
    expect(service.file("new/c.txt")?.kind).toBe("create");
    expect(service.file("b.txt")?.kind).toBe("delete");

    const outcomes = await service.decideAll("undo");
    expect(outcomes.map((outcome) => outcome.status)).toEqual([
      "undone",
      "undone",
    ]);
    expect(existsSync(join(root, "new", "c.txt"))).toBe(false);
    expect(readFileSync(join(root, "b.txt")).equals(bom)).toBe(true);
    expect(await checkpoints.list()).toHaveLength(0);
  });

  it("refuses to undo over the user's later edit, then restores on request", async () => {
    await editTwoRegions();
    writeFileSync(join(root, "a.txt"), "user rewrote everything\n");

    const outcome = await service.decide("a.txt", undefined, "undo");
    expect(outcome.status).toBe("conflict");
    expect(read("a.txt")).toBe("user rewrote everything\n");
    expect(service.file("a.txt")?.conflict).toBeDefined();
    expect(JSON.stringify(logs)).not.toContain(root);

    const restored = await service.restore("a.txt");
    expect(restored.status).toBe("restored");
    expect(read("a.txt")).toBe(ORIGINAL);
    expect(service.files).toHaveLength(0);
  });

  it("projects staged files that satisfy the webview protocol", async () => {
    await editTwoRegions();
    await track(await workspace.stageCreate("n.txt", "one\ntwo\n"));
    for (const file of service.files) {
      const projected = toReviewFile(file);
      expect(reviewFileSchema.safeParse(projected).success).toBe(true);
    }
    const modified = toReviewFile(service.file("a.txt")!);
    expect(modified.hunks[0]?.lines).toContainEqual({
      kind: "added",
      text: "BETA",
      after: 2,
    });
    expect(modified.hunks[0]?.lines).toContainEqual({
      kind: "removed",
      text: "beta",
      before: 2,
    });
  });

  it("drops a change that returns the file to its original", async () => {
    await track(await workspace.stageEdit("a.txt", "beta\n", "BETA\n"));
    await track(await workspace.stageEdit("a.txt", "BETA\n", "beta\n"));
    expect(service.files).toHaveLength(0);
    expect(await checkpoints.list()).toHaveLength(0);
  });

  it("offers a crashed window's checkpoint for recovery but not a live one", async () => {
    await editTwoRegions();
    const other = makeService();
    // This process is alive, so the review is still owned.
    expect(await other.orphanedCheckpoints()).toHaveLength(0);

    await service.release();
    const orphans = await other.orphanedCheckpoints();
    expect(orphans).toHaveLength(1);
    expect(await other.recover(orphans[0]!.id, "restore")).toBe(1);
    expect(read("a.txt")).toBe(ORIGINAL);
    expect(await checkpoints.list()).toHaveLength(0);
  });
});
