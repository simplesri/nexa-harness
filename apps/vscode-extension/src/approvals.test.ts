import { describe, expect, it } from "vitest";
import { ApprovalBroker } from "./approvals.js";

describe("ApprovalBroker", () => {
  it("accepts one answer per approval and expires only the ended run", async () => {
    const broker = new ApprovalBroker<string>();
    const first = broker.request("run-1", "a");
    const other = broker.request("run-2", "b");
    expect(broker.respond(first.id, "approve")).toBe(true);
    expect(broker.respond(first.id, "reject")).toBe(false);
    expect(await first.outcome).toBe("approve");

    const pending = broker.request("run-1", "c");
    expect(broker.expireRun("run-1")).toBe(1);
    expect(await pending.outcome).toBe("expired");
    expect(broker.respond(pending.id, "approve")).toBe(false);
    expect(broker.context(other.id)).toBe("b");
    expect(broker.size).toBe(1);
  });
});
