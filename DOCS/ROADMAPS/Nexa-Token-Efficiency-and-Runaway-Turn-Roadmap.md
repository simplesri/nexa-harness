# Nexa token efficiency and runaway-turn protection — consolidated roadmap

**Status:** Consolidated audit + implementable plan, December 25, 2026 (EST). Supersedes the earlier
audit-only version of this file (whose evidence is preserved in §1) and folds in a full study of
Flex Chat's agent loop, its delivered dev-log findings, the real loopback trace capture, and a
**live provider run** against DeepSeek V4 Flash (§1.4–1.5).
The sibling **Flex Chat fix roadmap** lives at
[`FlexChat-Token-Efficiency-and-Runaway-Fix-Roadmap.md`](FlexChat-Token-Efficiency-and-Runaway-Fix-Roadmap.md).
Follow-up to [product Phases 5 and 7](Nexa-Coding-Assistant-Roadmap.md) and the
[deferred LangGraph migration](../DIFFERED/Nexa-Design-Deferred-Items.md).

---

## 0. Framing: what is normal, what is waste

The reviewer's question — *"isn't resending the full context every request how an agent loop is
supposed to work?"* — is answered **yes**, with two qualifiers that turn "normal" into "waste":

1. **An LLM is stateless.** Every model request must carry the system prompt plus the whole
   conversation (or a compressed substitute). This is not a defect. Flex Chat's own root-cause
   investigation reached the same conclusion verbatim — "History accumulation is correct … no
   history-duplication bug exists" (phase-6 Entry 1).
2. **The stable prefix is prompt-cached.** Providers serve an unchanged prefix from cache for
   roughly a tenth of a miss. So the *base* conversation is not the problem; the problem is the
   **changing suffix** that is re-serialized every step:
   - tool schemas (`~12,041` serialized chars ≈ 3k tokens on **every** Nexa request — the single
     largest fixed cost, from the wire summary);
   - tool results that accumulate across a turn (the quadratic-growth term);
   - the replayed assistant tool-call messages and their arguments;
   - anything that *changes* the prefix and busts the cache (a per-call variable in the system
     prompt, an attachment re-read, a config edit).

Nexa's adapter already does the one thing that is *not* free: LangChain's outbound converter drops
`reasoning_content`, so provider reasoning is **never re-sent** (confirmed by `reasoningEchoed: false`
on all seven wire samples). Keep that invariant; do not add reasoning continuity as a default.

The whole plan reduces to: **keep the prefix byte-stable, bound the suffix, and stop work that no
longer makes progress.**

---

## 1. Evidence

### 1.1 Loopback trace capture (real adapter, mock server)

`<project>\.nexa\log\trace-capture-wire-summary.json`, 2026-12-25:

| Metric | Value | Meaning |
| --- | --- | --- |
| Requests | 7 | to answer a one-line "where is X" lookup |
| Synthetic input tokens | **87,330** | scales to the reported 250k+ pattern at the 24-step default |
| Tool schemas | 12,041 chars / request | ~3k tokens fixed overhead every step |
| System prompt | 8,400 chars / request | stable, cacheable |
| Per-request input | 5.2k → 10.5k → 15.9k → 11.0k → 16.4k → 11.5k → 16.9k | stale-elision oscillates every second step; never converges |
| `reasoningEchoed` | `false` on all 7 | reasoning is not replayed |
| Repeated identical `read_file` | never detected | no progress signal exists |

The oscillation is the tell: elision kicks in, drops ~2 steps of tool results, then the loop
refills and elides again. The model re-reads the same file, re-elides the same results, forever —
there is no signal that this is *the same read*.

### 1.2 Earlier audit (preserved)

- Budget defaults: 24 Agent rounds, 60 tools, 2M provider-reported tokens/turn, 20M/chat. The
  governor checks *between* actions and charges *after* usage arrives, so it cannot reserve a
  request or interrupt a stalled stream. Missing usage is tracked but never depletes the allowance.
- A final step can execute a tool batch without scheduling a model round to consume its results
  (the `max-steps` path returns after `addToolResults` without one more `step()`).
- Controlled clock: a final request delivered 1,260 tokens at 500 ms against a 1,000-token budget;
  the loop still reported `completed`.
- `llm.request` currently spans an entire turn, hiding request count, retries and per-request size.

### 1.3 Flex Chat's delivered evidence (from its `docs/3_DEV_LOG`)

- **The blow-up is one tool call, not accumulation.** `grep "registerAdapter"` returned
  3,365,124 tokens as-shipped vs 99 tokens source-only — a **34,000× amplification** caused by four
  committed `.js.map` files holding single 4.4M-character lines. A single sourcemap match exceeded
  the whole 1M window. Fix: source-only tool surface (gitignore + deny-set + minified-line detection)
  cut the same queries **1,651×–12,510×**.
- **"Runaway" is usually legitimate verification churn, not a loop.** A 121-step / 78-tool-call /
  15-min turn was 135 `edit_file` + 131 `run_shell` + 107 `read_file` — a big refactor re-running
  `pnpm test`/`typecheck`/builds per edit. The lever is *verification cost*, not step count.
- **Repeated reads happen even in Flex Chat**, because compaction/pruning replaces the exact text
  the model needs with a summary, so it re-reads (phase-11: "every compaction dropped the files it
  had read, so it re-read them; that refilled the window and compacted again").
- **The prompt taught "read less" and produced a 22-minute no-edit turn** (90 calls, 114 tools,
  0 edits, 7 compactions, 3.2M tokens). A working prompt needs a workflow, a stop condition, and
  permission to ask — not just "read less". Nexa's `profiles.ts` already carries an economy note;
  Flex Chat's lesson is that economy alone is insufficient without a *stop* rule.

---

### 1.4 Live provider evidence (DeepSeek V4 Flash, 2026-12-25, real adapter)

Ran the installed adapter (`@langchain/deepseek` 1.1.31, `NEXUS_DEEPSEEK_API_KEY`) directly against
`https://api.deepseek.com`, replicating the harness message loop and its `usageOf` extraction. Raw
`usage_metadata` was captured each step.

| Probe | Input tokens | Output (reasoning) | Cached (`cache_read`) | Notes |
| --- | ---: | ---: | ---: | --- |
| Simple prompt "2+2" (#1) | 56 | 31 (**23** reasoning) | 0 | reasoning is billed inside `output_tokens` |
| Simple prompt "2+2" (#2, identical) | 56 | 31 (23) | **0** | below DeepSeek's cacheable-prefix minimum → no cache |
| 1 read tool, step 1 | 421 | 107 (37) | 0 | model emitted **two identical `read_file({path:"src/a.ts"})` calls in one step** |
| 1 read tool, step 2 | 7,748 | 52 (35) | 512 | ~7.2k uncached = the two file results (22,140 chars); cache covers the stable prefix |
| 8 workspace tools, step 1 | 1,476 | 57 | 0 | 8-tool schema cost ≈ 1,055 tokens over the 1-tool baseline |
| 8 workspace tools, step 2 | 1,556 | 27 | **1,408 (90%)** | tool schemas are cache-read after the first step |
| `skill` tool, step 1 | 310 | 38 | 0 | skill schema is ~negligible |
| `skill` tool, step 2 | 399 | 43 | 256 (64%) | loading a small skill adds ~90 uncached tokens |

**Conclusions that revise the earlier audit:**

1. **Prompt caching is real and already measured correctly.** DeepSeek returns
   `input_token_details.cache_read`, and the harness's `usageOf` reads exactly that. The prior
   `cachedInputTokens: 0` was the loopback mock, not a real-provider gap.
2. **Tool schemas are not a per-step billing cost.** They are serialized every request, but after
   the first step they are ~90% cache-read. The concern is the *first* request (cold cache) and
   cache-miss episodes (any edit that moves the prefix), not a recurring full price. Reframe
   "re-sending 18 schemas" from *cost* to *cache-hygiene* (keep them byte-stable; don't let a
   per-call variable sit before them).
3. **The real per-step cost is uncached tool results.** Two ordinary reads pushed one step's input
   from 421 → 7,748 tokens, only 512 cached. Bounding/deduplicating tool results dominates any
   schema or prompt savings.
4. **Repeated reads are confirmed live and undetected.** The model emitted two identical
   `read_file` calls in a single step; the harness returned the full file both times. The read
   cache + repeat short-circuit is the highest-value fix.
5. **Reasoning tokens are billed inside `output_tokens`** (`output_token_details.reasoning`:
   23 of 31 on "2+2"). The harness keeps them transient (never persisted/re-sent) — correct — but
   it should surface reasoning as a budget line, not silently inside output.
6. **Skills are lazy and cheap.** The `skill` tool costs a few tens of tokens until a SKILL.md is
   loaded; loading a small skill adds ~90 tokens. Cost scales with SKILL.md size (largest shipped
   skill is 18 KB ≈ 4.5k tokens) but only when the model actually loads it — the right design.
7. **MCP is not a live cost today.** The three publisher servers (playwright, duckduckgo, context7)
   are `enabledByDefault: false` and unconsented, so no MCP schemas enter the default request.

### 1.5 Command execution — measured (PowerShell vs bash vs cmd)

Median wall-clock for a trivial command (5 runs each, same box):

| Shell | Median | Min | Max |
| --- | ---: | ---: | ---: |
| `cmd.exe /d /s /c echo` | 1,050 ms | 1,035 | 1,175 |
| `powershell -NoProfile -NonInteractive -Command` | 1,032 ms | 1,022 | 1,050 |
| `pwsh -NoProfile -NonInteractive -Command` | 1,065 ms | 1,049 | 1,084 |
| git-bash `bash -c` | 1,040 ms | 1,015 | 1,082 |
| WSL `bash -c` (cold VM) | **15,393 ms** | 1,027 | 15,393 |

**Conclusion:** PowerShell, pwsh, cmd and git-bash are within ~35 ms of each other — shell choice
is **not** the source of "exceptionally slow" commands. The slow paths are WSL cold start (~15 s),
`npx`/MCP cold starts, and — most importantly — *re-runs*: head-only truncation drops the
tail where test/build summaries live, so the model re-runs the same command. Fix the shell for
*syntax consistency* (the harness's own guidance says PowerShell but the tool runs `cmd.exe`),
and fix the *re-run* problem by keeping head+tail.

---

## 2. Root cause of repeated reads — and the permanent fix

This is the question to answer once, because it is the dominant cost in both products.

**Why the loop re-reads the same file:**

1. **Statelessness** (fundamental): the model has no memory of the file bytes between requests;
   it re-reads whenever the text is no longer in the current request.
2. **Context pressure destroys the text it needs.** Compaction/summarization and stale-result
   elision replace exact tool output with a summary or a marker. The model *knows* it read the
   file, no longer has the bytes, and re-reads to edit. This is Flex Chat's phase-11 finding and
   applies verbatim to Nexa's `elideStaleToolResults` (keep-last-2-steps, elide-after-24k).
3. **Head-only truncation hides the tail.** Nexa clips every tool result to its first 20,000
   chars (`MAX_TOOL_RESULT_CHARS`) and discards the rest. Build/test summaries live at the *end*,
   so the model re-runs the command (or re-reads with a range) to get the part it lost.
4. **The prompt is advisory, not enforced.** "Read each file once" cannot stop a stateless model
   that has already lost the content. There is no read cache, no repeat detector, no short-circuit.

**Permanent fix (a combination, not a single flag):**

- **Never destroy the working set.** Give compaction a *retention window* that keeps the newest
  N steps verbatim (Flex Chat uses `retainRatio: 0.25`); only summarize genuinely old material.
- **Keep head *and* tail** on truncated results (test/build summaries are at the tail).
- **A per-turn read cache** keyed by `(path, range, content-hash)`: an identical read returns a
  one-line "unchanged since step N" note (or the cached content) instead of re-reading from disk.
  This converts the re-read from an unbounded cost into ~1 token, and is the actual fix for
  "same file read 24 times".
- **Repeat detection that acts, not just nudges:** after the 2nd identical read, inject the note
  *and* make a 3rd identical read return the cached content with a stop signal.
- **Line numbers on reads** so the model can ask for a *range* instead of the whole file.

---

## 3. What to lift from Flex Chat (prioritized inventory)

Flex Chat wraps the DSH runtime; Nexa wraps LangChain. The mechanisms are portable even though the
run-times differ. Order is implementation priority.

| # | Flex Chat source | What it does | Nexa action | Priority |
| --- | --- | --- | --- | --- |
| 1 | `turn-governor.ts` | Progress-based governor: nudge after N no-edit steps, hash-based repeat-read detection, ask-to-continue at step limit, tool-less wrap-up | Port as a governor around `runAgentLoop` (read-only, injects a user-note / stops). Keep Nexa's own defaults; do **not** adopt its 60-step threshold or its no-edit rule for lookup turns. | P0 |
| 2 | `pre-send-check.ts` | Serialized-char estimate vs window, warns at 0.92 (observational) | Nexa has a provider boundary already; make it *enforce* (reserve input+output headroom), not just observe. | P0 |
| 3 | `tools/shell.ts` | `powershell -NoProfile -NonInteractive -Command`; head+tail (64k+64k); `extractFailingTests`; process-tree kill + 3s kill-grace; 120s/600s | Align Nexa's shell (see §4) and add head+tail + failing-test extraction. | P0 |
| 4 | `workspace-scope.ts` | `.gitignore` + deny-set (`.map`, `dist/`, lockfiles…) + `maxFileBytes` 2 MB + minified-line + NUL binary detection | Nexa's `search_text` already skips build/deps; add minified-line/NUL detection and a tunable `maxFileBytes` so one sourcemap line can never enter context. | P0 |
| 5 | `tool-output-gate.ts` | User consents to any single result > 10 MB (proceed/discard/allow-all) | Port to the Nexa tool path (MCP + commands); the user stays in control of a huge fetch. | P1 |
| 6 | spill-policy (`inlineCeilingFor`) | `min(100k, max(16k, window/10))` ceiling; full result stored to disk, preview to model | Replace Nexa's fixed 20k head-only clip with a window-scaled ceiling + head/tail preview + spill-to-disk. | P1 |
| 7 | `compaction-policy.ts` | Route-scaled headroom (15%), `retainRatio 0.25`, checkpoint cap, breaker on repeated failed compactions | Adopt into Nexa's `compaction.ts` (already has `planCompaction`); add the breaker and retention window. | P1 |
| 8 | `tool-profile.ts` (lazy `enable_tools`) | Only the active profile's tools are sent each step | Nexa binds all 18 schemas (~3k tokens) every step. Adopt a minimal tool set + `enable_tools` to widen. | P1 |
| 9 | `mcp-manager.ts` (`namespace` exposure) | Single `mcp_tool_search`; a tool's schema registers only when searched | Nexa already ships search-first `mcp_search_tools`/`mcp_call_tool`; add per-server tool cap + on-demand server start (don't load every server's schemas). | P1 |
| 10 | `first-token-timeout.ts` | 120s first-token, 180s stream-stall deadlines, abort forwarding | Port to the Nexa adapter so a silent provider can't wedge a turn for 15 min. | P2 |
| 11 | `repeat-tool-reminder` / `tool-timeout` | Advisory repeat reminder; per-tool `timeoutMs` deadline | Port both to the Nexa loop. | P2 |
| 12 | `turn-tidyup.ts` | Age-based prune of old tool results at turn boundary | Optional; measured before enabling (busts the prefix cache once). | P3 |
| 13 | `code-mode` (`run_code`) | Local reduction: only the program's return value re-enters context | High value for "how many files / totals" questions; reuse NexaCommons rather than a new sandbox. | P3 |
| 14 | `prompt-cache-hygiene.test.ts` | Asserts system prompt + tool list serialize byte-identically across turns | Add the equivalent canary to Nexa so a per-call variable can never silently bust the prompt cache. | P0 |

---

## 4. Command execution — the "exceptionally slow" question

**Finding: Nexa does not sandbox shell commands.** `run_command` → `commandRunner.runShellCommand` →
NexaCommons `runShellCommand` → `runProcess(command, [], { shell: true })`. `shell: true` on Windows
runs **`cmd.exe /d /s /c`**, not PowerShell. The Node `--permission` sandbox exists only for the
`run_script` toolbox, never for shell commands. So the slowness is **not** a sandbox.

What actually differs from Flex Chat, and the likely contributors to the felt slowness:

| Aspect | Nexa (today) | Flex Chat |
| --- | --- | --- |
| Shell | `cmd.exe` via `shell: true` | `powershell -NoProfile -NonInteractive -Command` |
| Prompt claims | system prompt says `Shell: cmd.exe`; AGENTS.md/assistant guidance says "PowerShell" | consistent |
| Output shape | head-only 64k chars, merged | head 64k + tail 64k, stdout/stderr separated |
| Failure summary | none | `extractFailingTests` lifts failing test names to the head |
| Timeout / kill | 120s, `taskkill /T /F` | 120s (max 600s), `taskkill /T /F` + 3s kill-grace on orphaned pipes |
| Streaming to model | waits for completion (bounded) | same |

Consequences: the assistant is told "PowerShell" but the tool is `cmd.exe`, so PowerShell syntax
fails or is wrapped (`powershell -NoProfile -Command "…"`) — a second process per command. Head-only
truncation drops the tail where test/build summaries live, so the model re-runs commands. Both read
as "slow" even though no sandbox is involved.

**Recommended actions (P0):** (1) make the shell explicit and consistent — run
`powershell.exe -NoProfile -NonInteractive -Command` like Flex Chat, and fix the AGENTS.md/prompt
to match whatever the tool actually runs; (2) keep head+tail and add failing-test extraction;
(3) instrument `durationMs` (already returned) into the per-command log so slowness is attributed,
not guessed.

---

## 5. Runaway guard — tool calls *and* local commands

Nexa has the skeleton but not the layers. Target state (all configurable):

| Layer | Nexa today | Add |
| --- | --- | --- |
| Turn shape | 24-step cap, 60-tool cap, token budget | progress governor (no-edit nudge, repeat-read stop, ask-to-continue, wrap-up) |
| Request lifecycle | none | first-token (120s) + stream-stall (180s) deadlines; reserve input+output headroom pre-send |
| Tool calls | none per-tool | per-tool `timeoutMs`; advisory repeat reminder |
| Local commands | 120s + `taskkill /T /F` | kill-grace on orphaned pipes; head+tail; failing-test extraction |
| Host liveness | none | (optional) main-thread / heartbeat watchdog for the extension host |

Reserve-before-dispatch is the one that changes outcomes: today a single oversized request or a
hung stream is only discovered after the fact. Reserve an estimate against the turn/session budget,
cap output to the remaining reserve, and on a miss, record the overshoot and stop dispatching.

---

## 6. Modern agent-loop practices (short list)

- **Prompt caching is the lever**, not the enemy: byte-stable prefix + bounded suffix.
- **Search-first tool discovery** for MCP (already Nexa's model; extend to lazy schema registration).
- **Lazy tool surfaces** (`enable_tools`) so a 3k-token schema block isn't paid every step.
- **Context compaction with retention** (summarize old, keep the working set verbatim).
- **Local reduction** (`run_code` / subagents) so derived facts cost an integer, not every path.
- **Structured output / typed tool results** to cut escape-noise and enable cheaper re-use.
- **LangGraph** (already planned): interrupts, checkpointed resumption, and timeout propagation
  replace the hand-rolled loop without re-adding a second agent loop — carry the controls from here
  into the migration rather than after it.

---

## 7. Extract everything to config (the user's standing ask)

Nexa already has `HARNESS_PREFERENCE_DESCRIPTORS` (`context`/`budget`/`memory`/`mcp`/`knowledge`/
`supervisor`) with code-owned bounds and publisher/user zone resolution — the right seam. Move these
currently-compiled constants into it as publisher-tunable, user-overridable preferences (bounds stay
in code; values become data):

- `MAX_TOOL_RESULT_CHARS` (20k) → `context.toolResultChars` + a head/tail split.
- `DEFAULT_TOOL_RESULT_POLICY` (keep-2-steps / 24k / 600) → `context.elision.*`.
- `DEFAULT_AGENT_STEPS`, tool/token/time budgets → already in `budget`, verify all are surfaced.
- `MAX_AGENT_READ_BYTES` (256k) and search/`glob` limits → `context.readMaxBytes` etc.
- Compaction threshold / retention / headroom → `context.compaction.*`.
- Attachment limits (`MAX_ATTACHMENT_ITEMS`, byte budget) → `context.attachments.*`.
- Shell timeout (120s), output chars (64k) → `context.commands.*`.
- New governor thresholds (nudge/ask/extend/repeat-read) → `context.governor.*`.
- MCP per-server tool cap and exposure mode → `mcp.*`.

Each new knob ships with a descriptor (label/bounds/default), a source badge in the Config tab, and
a regression test that the bound is enforced in code (a config value can never widen a safety floor).

---

## 8. Phased implementation (ordered, implementable)

### P0 — Measure, fix the shell, and stop the re-reads (highest value, lowest risk)
- Per-request child operations and a pre-send size breakdown (system/history/tools/args/results/
  reserve) with retry/purpose tagging; keep the `agent.step.finished` TRACE, add the breakdown.
- Align the shell to PowerShell `-NoProfile -NonInteractive`; head+tail retention + failing-test
  extraction; log command `durationMs`.
- Per-turn read cache + repeat-read short-circuit; add the prompt-cache-hygiene canary.
- Source-only search hardening (minified-line + NUL detection + tunable `maxFileBytes`).
- **Exit:** the loopback fixture stops by the 3rd identical unchanged read and before a 5th model
  request; a fresh no-attachment lookup finishes within 4 requests and 25k cumulative estimated
  input (proposed benchmark, not a provider guarantee).

### P1 — Enforce budget and progress
- Reserve input estimate + output headroom before dispatch against request/window and turn/session
  budgets; account retries/aux calls; cap output to remaining reserve; overshoot stops dispatch.
- Port the progress governor (nudge → ask-to-continue → wrap-up) with Nexa defaults; reset progress
  on meaningful new evidence; never dedupe writes or approval-gated actions.
- Distinguish stop reasons (cancel/deadline/token/round/no-progress) in the UI and logs.
- **Exit:** deterministic regressions for oversized first/final requests, absent usage, hung stream,
  retries, exhausted parent, repeated tools, completed lookup, legitimate multi-edit.

### P2 — Reduce context without losing evidence
- Window-scaled tool-result ceiling + head/tail + spill-to-disk; per-tool large-output gate (10 MB).
- Compaction retention window + breaker on repeated failed compactions.
- Lazy tool surface (minimal set + `enable_tools`); MCP per-server cap + on-demand start.
- Verify outbound reasoning per adapter in a mock wire test; keep reasoning UI-only.
- **Exit:** scripted lookup/edit fixtures preserve file/line citations and edit/test outcomes; the
  system prompt + tool list stay byte-stable across a turn.

### P3 — Runaway guards and local reduction
- First-token/stall deadlines; per-tool `timeoutMs`; advisory repeat reminder; kill-grace.
- `run_code`-style local reduction (reuse NexaCommons); optional age-based turn tidy-up.
- Optional host heartbeat/main-thread watchdog.
- **Exit:** a hung stream is classified and retried within its deadline; a stalled tool returns a
  `TOOL_TIMEOUT` instead of wedging the turn.

### P4 — Carry into LangGraph
- Move the controls to the provider/tool boundaries during `createAgent`; replace, don't nest, the
  loop; test interrupts, resumption, timeout propagation, tool-result pairing and accounting.
- **Exit:** the same deterministic traces and limits pass before and after, with no duplicate calls
  or replayed side effects.

### Deferred (separate roadmap) — Supervisor / Advisor
Nexa already has the observe-only `Supervisor` and a deterministic `evaluation.ts` seam. Flex Chat's
richer Supervisor (14 evals, feedback aggregate, per-project Advisor) and its Skills-evals→advice
loop are a distinct roadmap using LangChain/LangSmith — out of scope here, per the request.

---

## 9. Notes and limits
- The 250k+ figure is Nexa's synthetic/loopback accounting, not a provider bill; the offline
  baseline and wire summary are the reproducible evidence until a cost-bounded live run is approved.
- "Runaway" is often legitimate verification work; do not treat high step counts alone as the bug.
  Target verification cost (batch checks, "a green check ends the loop") before step caps.
- Anything shared (context policy, governor, command bounds) belongs in NexaCommons first, proposed
  there, not re-implemented here — see the ecosystem section of `AGENTS.md`.
