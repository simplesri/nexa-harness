# Knowledge Discovery budgets, salvage checkpoint, continuation and live reasoning

Date: 2026-12-25 (local US Eastern, 01:10 EST). Branch: current working tree.

## What landed

- **Dedicated discovery budgets (temporary per run).** `packages/runtime/src/harnessSettings.ts` adds `knowledge.discoveryMaxAgentSteps` (150), `knowledge.discoveryMaxToolCalls` (400), `knowledge.discoveryMaxTurnTokens` (12,000,000) and `knowledge.discoveryMaxTurnSeconds` (14,400), editable in Config › Knowledge. Regular Agent budgets (`budget.*`) are unchanged. The Build/Sync dialog lets the user choose **Knowledge build limits** (default) or **Regular Agent turn limits** for that run only and displays the resulting steps/tool calls/tokens/time.
- **Bounded salvage pass on limit or cancel.** When a segment stops at a budget/max-steps limit or the user cancels, the runner appends a flush instruction to the live tool conversation (`ToolCallingConversation.addUserMessage` in `packages/runtime/src/chat.ts`; interrupted tool calls are closed first) and runs a small fresh governor (3 steps/6 tool calls/≤600k tokens/120s for a limit; 2/4/≤600k/60s for cancel) restricted to `knowledge_search`/`knowledge_read`/`knowledge_save` (no new workspace reads). It saves OKF notes for already-scanned material and returns a concise continuation summary. A second cancel can stop the salvage pass.
- **Checkpoint and continuation.** After a partial/cancelled segment the runner stores a bounded checkpoint at `<project>\.nexa\data\knowledge-discovery\checkpoint.json` (contained via `prepareContainedDirectory`, symlink-checked, atomic rename, mode 0600): mode/target, model summary, examined file list (≤200), counts, segments and measured tokens. Continuation reuses the checkpoint session when present and prepends the summary + examined files to the prompt so the model does not rescan. The Knowledge tab offers **Continue +N steps** (N default 50, 1–1000) and **Continue until complete** (auto-continues segments up to `MAX_AUTO_CONTINUE_SEGMENTS = 8`, only while progress improved). After extension reload, `status()` restores a continuable terminal state from the checkpoint. Completion clears the checkpoint.
- **Live token/step usage and transparent budgets.** `knowledgeDiscoveryProgressSchema` (protocol view) gains optional `inputTokens`, `outputTokens`, `steps`, `toolCalls`, `segment`, `budgetMode`, `maxSteps`, `maxToolCalls`, `maxTokens`, `maxSeconds` and `continuable`. The runner reports measured provider tokens (no estimates), steps, tool calls and segment; the panel shows tokens used against the segment limit and the budget source.
- **Live reasoning window.** New host event `knowledge.discovery.reasoning` streams throttled provider reasoning to the Knowledge tab; it is bounded in memory and never persisted/logged. The panel reuses `ReasoningBlock` (about 10 lines, scrollable, marked “not saved”).
- **Prompt addition.** The fallback discovery skill now tells a run to save a topic as soon as it is understood because a run may stop at a budget limit.
- **Observability.** Event/log allowlists add `steps`, `toolCalls` and `segment`; progress events include measured input/output tokens where available. No prompts, file bodies or reasoning are logged or exported.
- **UI.** `KnowledgePanel.tsx` has the budget selector and effective numbers, token/step/segment line, “Stop & save findings” / “Stop saving” controls, live reasoning block, continuation controls and checkpoint-restored state; `styles.css` adds the continuation layout.
- **Tests.** New pure `knowledgeDiscoveryBudget.test.ts` (5 cases) covers dedicated vs standard budgets, continuation caps, flush budgets, checkpoint validation and bounded prompts. `knowledgeSettings.test.ts` and `harness.test.ts` cover the new defaults and allowlisted event keys.

## Key decisions

- **Special budgets are additive and per run.** Knowledge discovery never mutates or consumes the regular Agent turn/chat budget configuration; the dialog's choice applies only to the current run segment.
- **Spend is disclosed; tail model calls are bounded.** A stop/cancel can add one short bounded model call so paid scanned context is turned into notes and a checkpoint; the UI states this on the dialog, progress hint and cancel label.
- **Continuation is summary/file-list based, not a second hidden memory store.** The checkpoint lives in the project's existing `.nexa\data` zone with containment checks and is removed on completion. It holds a model-written summary and path list, not raw source or reasoning.
- **Reasoning stays transient.** Discovery reasoning follows the same rule as chat: webview memory only, bounded, cleared on run change, never in history, logs, events or telemetry.
- **No commons change.** The extension-side helper and runtime protocol extensions were sufficient; `@nexa-commons/sdk` pins are untouched.

## Validation

- `pnpm typecheck` exit 0 (runtime, webview, extension).
- `pnpm lint` exit 0.
- `pnpm --filter @nexa-harness/runtime test`: 13 files, 81 tests passed.
- `pnpm --filter @nexa-harness/vscode-extension test`: 25 files, 122 tests passed (includes 5 new budget/checkpoint tests).
- `pnpm --filter @nexa-harness/webview test`: 4 files, 13 tests passed.
- `pnpm build` exit 0 (runtime tsc, webview Vite build, extension bundle load check passed).
- `pnpm exec prettier --check` passed on the changed TypeScript, CSS and test files after formatting them. The two edited Markdown docs report formatting differences (same pre-existing CRLF/format baseline as the checkout); code checks are unaffected.
- Not tested: a live-model discovery run on a real large project (requires user consent and cost); continuation/salvage behavior against a real provider is therefore unverified end to end.

## Manual test

1. Rebuild/reload the extension and open a trusted project → Knowledge tab → Build Project Knowledge.
2. In the dialog choose **Knowledge build limits**; verify the shown steps/tool calls/tokens/time match Config › Knowledge. Optionally choose **Regular Agent turn limits** for one run.
3. Start discovery; while running, verify progress shows tokens in/out against the segment limit, steps/tool calls, segment number, and a scrollable ~10-line reasoning window when the model emits reasoning.
4. Click **Stop & save findings**; verify the state becomes Cancelling, a short salvage pass runs (no new file reads), notes from scanned material appear, and the final state is Cancelled with **Continue +50 steps** and **Continue until complete**.
5. Continue with a small step count, then with **Continue until complete**; verify the continuation prompt summary is used (model does not restart from scratch), the same history session receives the continuation turn, and completion clears the checkpoint.
6. Set a very low discovery step/token limit in Config › Knowledge to reach a limit naturally; verify partial state, checkpoint notice, token totals, and continue controls.
7. Reload the VS Code window after a partial run; reopen Knowledge and verify the checkpoint-restored progress offers continuation.
8. Confirm no reasoning or fetched file content appears in `.nexa\log`, observability events or history messages beyond the saved summary/notes.

## Left out / follow-up

- Checkpoints are written at segment boundaries (limit/cancel); a hard crash mid-segment preserves already-saved OKF notes but not an unsaved scan.
- Live-model validation of continuation/salvage tuning (flush token share, auto-continue cap) on a real large repository.
- `KEY_FILES.md` and `CODEMAP.md` were updated in this change; roadmap and deferred inventory note the same scope.

## Index updates

- `KEY_FILES.md`: updated `knowledgeDiscovery.ts`, added `knowledgeDiscoveryBudget.ts`, updated Knowledge panel entry.
- `CODEMAP.md`: extended protocol discovery bullet, added `knowledgeDiscovery.ts` and `knowledgeDiscoveryBudget.ts` symbols, noted `KnowledgePanel` and `ReasoningBlock` reuse.
- `DOCS/ROADMAPS/OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md` and `DOCS/DIFFERED/Nexa-Design-Deferred-Items.md`: recorded this implemented support and the remaining manual/live validation.
