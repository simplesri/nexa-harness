import { randomUUID } from "node:crypto";

export type ApprovalDecision = "approve" | "approve-session" | "reject";
export type ApprovalOutcome = ApprovalDecision | "expired";

interface PendingApproval<T> {
  readonly runId: string;
  readonly context: T;
  readonly resolve: (outcome: ApprovalOutcome) => void;
}

/** One-shot approvals bound to a run; silence never approves and run end expires them. */
export class ApprovalBroker<T> {
  readonly #pending = new Map<string, PendingApproval<T>>();

  request(
    runId: string,
    context: T,
  ): { readonly id: string; readonly outcome: Promise<ApprovalOutcome> } {
    const id = randomUUID();
    const outcome = new Promise<ApprovalOutcome>((resolve) => {
      this.#pending.set(id, { runId, context, resolve });
    });
    return { id, outcome };
  }

  context(id: string): T | undefined {
    return this.#pending.get(id)?.context;
  }

  /** Returns false for unknown, already-answered or expired approvals. */
  respond(id: string, decision: ApprovalDecision): boolean {
    const pending = this.#pending.get(id);
    if (pending === undefined) return false;
    this.#pending.delete(id);
    pending.resolve(decision);
    return true;
  }

  expireRun(runId: string): number {
    let expired = 0;
    for (const [id, pending] of this.#pending) {
      if (pending.runId !== runId) continue;
      this.#pending.delete(id);
      pending.resolve("expired");
      expired += 1;
    }
    return expired;
  }

  get size(): number {
    return this.#pending.size;
  }
}
