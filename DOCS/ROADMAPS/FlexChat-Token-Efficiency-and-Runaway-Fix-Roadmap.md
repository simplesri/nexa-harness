# Flex Chat — token efficiency & runaway-turn fix roadmap

**Scope:** the sibling repository `C:\SRI\DEV\ws_my_apps\sri-vs-ext-dsh-local`. This is the
*fix* counterpart to
[`Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md`](Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md),
which records what Nexa should lift from here. Written from the Flex Chat source
(`packages/harness-core`, `packages/chat-core`, `packages/client-core`,
`packages/harness-deepseek`, `apps/vscode-extension`) and its `docs/3_DEV_LOG` evidence,
December 25, 2026 (EST).

**Bottom line first:** Flex Chat is the more mature of the two on context management — it already
has a progress governor, a large-output gate, spill-to-disk, route-scaled compaction, search-first
MCP, source-only search, prompt-cache hygiene, and layered timeouts. What follows is not "it does
nothing"; it is the set of residual loopholes, the two root causes those mechanisms still do not
close, and the concrete fixes.

---

## 1. Residual weaknesses, loopholes and runaways (grounded)

### 1.1 Repeated reads are detected but never stopped (root cause not fully closed)
- `TurnGovernorService` hashes `(tool, args, result)` and injects a note at `seen === 2`, but it
  only *warns*; a 3rd/4th/5th identical read is allowed and still re-fetches from disk.
- The DSH `repeat-tool-reminder` plugin (thresholds 3/5/8) is **off by default** and is also
  advisory-only.
- The deeper cause (phase-11): compaction and the tool-result pruner replace the exact text the
  model is about to edit with a summary or a head/tail slice, so the model re-reads the bytes it
  needs. The pruner was fixed so a file *being edited* arrives whole (`prunerDefaultsFor`), but the
  general re-read-after-compaction path remains.
- **Fix:** (a) a per-turn read cache keyed by `(path, range, content-hash)` so an identical read
  returns a one-line "unchanged since step N" (or the cached content) instead of re-fetching; and
  (b) hard-stop the 3rd identical read (return cached content + a stop note), not just the 2nd.

### 1.2 Verification churn is the real "runaway", and the governor cannot see it
- The runaway-turn investigation (2026-12-03) concluded the 121-step / 78-tool-call turn was
  **135 `edit_file` + 131 `run_shell` + 107 `read_file`** — a large refactor re-running
  `pnpm test`/`typecheck`/builds per edit, not a stuck loop.
- `READ_TOOLS` in the governor is `{read_file, grep, glob, list_dir}`; **`run_shell` is absent**, so
  repeated identical verification passes are not detected or deduplicated.
- The log itself lists the open candidate: *"Treat repeated identical `run_shell` as the
  duplicate-read signal the governor already handles for reads."* That is the highest-leverage fix.
- **Fix:** extend duplicate detection to `run_shell` (hash of command + exit code + output), and add
  a verification-completion signal: after an edit, a green check ends the verification loop.

### 1.3 No token reservation — compaction is the only pressure control
- `pre-send-check.ts` is explicit: *"A diagnostic, never a control."* It warns at 0.92 of the
  window but never blocks or reserves. The only pressure control is DSH compaction at ~0.78.
- A turn that stays *under* the compaction threshold can still spend arbitrarily through many small
  steps (mitigated only by the governor's ask-at-60).
- The large-output gate decides **after** the bytes crossed the wire; a >64 MB MCP response is still
  hard-refused (memory guard). No streaming-with-progress path exists to lift that ceiling.
- **Fix (optional, config-gated):** a pre-send reserve of input estimate + output headroom against a
  per-turn token budget, off by default so it does not become a second compaction trigger. A
  streaming MCP path is a larger, separately-scoped piece of work.

### 1.4 Reasoning continuity has an unmeasured token cost
- `reasoning-policy.ts` deliberately re-sends `reasoning_content` within the current turn
  (`currentTurnBoundaryIndex`) for DeepSeek reasoning continuity, while dropping per-step effort to
  `"low"` on tool-only continuation steps.
- That is a legitimate route-specific behaviour, **not** a generic optimization (and not something
  Nexa should copy blindly). But it re-serializes reasoning bytes into later requests on those
  routes, and its cost has not been measured against the quality gain.
- **Fix:** measure cached/uncached input with continuity on vs off on the affected DeepSeek routes;
  make it a per-route config flag defaulting to the measured winner, and never persist or export
  the re-sent reasoning.

### 1.5 The byte-stable prompt is one config edit away from a cache miss
- `prompt-cache-hygiene.test.ts` pins byte-identical serialization, and the design documents that a
  prompt change applies on the next turn (next mount). Good. But the invariant is only as strong as
  the test's coverage of *new* sections and renderers.
- **Fix:** a CI canary that fails when any new prompt section/renderer introduces a per-call
  variable (anything other than session-fixed state: platform, workspace root, date).

### 1.6 Age-based tidy-up is the right idea, shipped off by default
- `turn-tidyup.ts` prunes the oldest tool results at a turn boundary above 80k tokens, but is off by
  default because it busts the prefix cache once per prune. On 1M routes, "pressure" is the wrong
  trigger and age is right — so this is the mechanism that would keep per-call context in the
  tens-of-thousands instead of hundreds of thousands.
- **Fix:** measure it on the target routes, then enable (or make the publisher default enable it
  above a route size), with the threshold and keep-recent already configurable.

---

## 2. Fix list, prioritized

| # | Fix | Files | Config knob | Exit check |
| --- | --- | --- | --- | --- |
| F1 | Per-turn read cache; hard-stop 3rd identical read | `turn-governor.ts` (+ a read cache on the client tool layer) | `turn-governor.maxRepeatReads` (default 2) | identical-read fixture stops on the 3rd read |
| F2 | Duplicate `run_shell` detection + "green check ends verification" | `turn-governor.ts`, prompt `03-working-policy.md` | `turn-governor.dedupeCommands` (default on) | repeated identical `pnpm test` nudges then stops |
| F3 | Pre-send token reserve (off by default) | `pre-send-check.ts` → new reserve hook | `compaction.reserveRatio` (default 0/off) | oversized request is refused before dispatch |
| F4 | Reasoning-continuity measurement + per-route flag | `reasoning-policy.ts`, `harness-deepseek` | `reasoningContinuity` (per route) | cached-input delta recorded |
| F5 | Prompt-cache canary for per-call variables | `prompt-cache-hygiene.test.ts` | n/a | CI fails on a per-call variable |
| F6 | Enable/measure age tidy-up on large routes | `turn-tidyup.ts`, publisher defaults | `turn-tidyup.thresholdTokens/keepRecent` (already configurable) | per-call context stays bounded on a long 1M-route turn |
| F7 | Make `LARGE_OUTPUT_BYTES` (10 MB) configurable; add a streaming MCP path | `tool-output-gate.ts`, `packages/mcp` | `tool-output-gate.largeOutputBytes` | gate threshold honors config |

Every fix carries a regression test and, where it changes prompt bytes, goes through the
prompt-change sign-off path (byte-stable invariant).

---

## 3. Root-cause summary (the two things that matter)

1. **Compaction/pruning/truncation destroys the working set, and nothing re-supplies it cheaply.**
   The loop re-reads because the exact text it needs is gone, and re-reading is the only way to get
   it back. Fix = retention window + head/tail + a read cache that makes the re-read cost ~1 token.
2. **Progress is measured, but verification cost is not.** The governor watches edits and reads, not
   the most expensive action in a refactor — re-running the test suite. Fix = duplicate `run_shell`
   detection + an explicit "a green check ends the loop" rule.

Everything else (gates, timeouts, spill, cache hygiene) is already well-built; the residual work is
closing these two gaps and measuring the two unmeasured costs (reasoning continuity, age tidy-up).

---

## 4. What Flex Chat already does that Nexa should copy (cross-reference)

Kept here so the two roadmaps stay in sync — the full lift inventory with Nexa priorities is in
[`Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md` §3](Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md):
turn-governor, pre-send check (to be upgraded to enforce), PowerShell `-NoProfile -NonInteractive`
shell + head/tail + failing-test extraction, source-only search with minified-line detection,
large-output gate, window-scaled spill ceiling, route-scaled compaction with retention and a
failure breaker, lazy `enable_tools` tool profiles, MCP namespace exposure + per-server cap +
on-demand start, first-token/stall timeouts, per-tool timeouts, `run_code` local reduction, and the
prompt-cache-hygiene canary.

---

## 5. Config-first notes

Flex Chat's "configuration over release" model is already strong: governor thresholds, attachment
limits, MCP per-server cap, MCP exposure mode, spill/compaction/turn-tidyup are all two-zone
(publisher default → user override, user wins) with a `maxSteps` safety clamp that can only tighten.
Remaining compiled constants to promote to config so the knobs can be tuned without a release:
`LARGE_OUTPUT_BYTES` (10 MB), the governor's `READ_TOOLS` set / `maxRepeatReads`, the reasoning
continuity flag, and the verification-dedupe thresholds. Follow the existing
`readFolderGovernor`-style reader + Config-tab schema form pattern so every new knob appears in the
UI before the first turn, exactly as `turn-limits-ui` established.
