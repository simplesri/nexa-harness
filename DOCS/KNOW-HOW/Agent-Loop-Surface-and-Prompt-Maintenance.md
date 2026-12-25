# Agent loop surface & prompt maintenance

Two references for operators and future maintainers of Nexa Harness:

1. **[What the agent loop touches](#1-what-the-agent-loop-touches)** — a complete inventory of
   every input the loop reads and every output it produces, so a change to any one of them is made
   in the right place with the right accounting.
2. **[Maintaining and improving the prompts](#2-maintaining-and-improving-the-prompts)** — how the
   system prompt is composed, how to edit it safely (the prompt cache is the constraint), and how
   the future SKILLS.md / memory / OKF-knowledge surfaces should be fed into it.

---

## 1. What the agent loop touches

`runAgentLoop` (runtime) drives the model through tool-calling steps; the host
(`AgentToolHost` + `AgentWorkspace` + the MCP/memory/knowledge/script ports) executes them. The
full surface, so nothing is changed without knowing where it lands:

### 1.1 Tools (the model's action vocabulary)

Defined in `packages/runtime/src/agent.ts` (`AGENT_TOOL_SCHEMAS` + `DESCRIPTIONS`). 18 tools, each
with an operation that the permission preset gates.

| Tool | Operation | Notes |
| --- | --- | --- |
| `read_file` | read | 1-based line range; head+tail bounded result; repeat-detected |
| `list_directory` | read | immediate entries, protected segments hidden |
| `search_text` | read | literal string search; build/dependency folders skipped; repeat-detected |
| `get_diagnostics` | read | current IDE diagnostics |
| `skill` | read | list enabled skills, or load one SKILL.md on demand (lazy) |
| `create_file` | create | create-only, never overwrites |
| `edit_file` | modify | exact, unique `oldText` replacement |
| `delete_file` | delete | staged, reviewable |
| `run_command` | terminal | PowerShell on Windows (`-NoProfile -NonInteractive`); head+tail output; timeout; not sandboxed |
| `search_scripts` | read | discover verified publisher scripts (custom tool search) |
| `run_script` | script | run a verified script under Node `--permission` |
| `mcp_search_tools` | read | search-first MCP tool discovery |
| `mcp_call_tool` | mcp | call a tool on a consented MCP server |
| `memory_recall` | read | recall local user/project memory |
| `memory_remember` | memory | save a durable fact (approval-gated) |
| `knowledge_search` | read | search OKF Markdown knowledge |
| `knowledge_read` | read | read one OKF file (returns revision) |
| `knowledge_save` | create | create/update OKF knowledge (approval-gated) |

Groups are offered only when enabled: scripts (Windows + verified release), skills (any enabled),
MCP (any consented server), memory (user-consented), knowledge (enabled).

### 1.2 Tool search methods (custom discovery, not full schema loading)

The loop keeps the prompt small by not loading every capability up front:

- **Scripts** — `search_scripts` returns ranked, bounded descriptors; only `run_script` executes.
  The catalog is the signed publisher release (`scripts/catalog.json`).
- **MCP** — search-first: `mcp_search_tools` (BM25 over connected servers) returns `server`/`tool`
  ids + input schemas on demand; `mcp_call_tool` executes. Servers start on demand and are
  consented per command line/URL fingerprint.
- **Skills** — `skill` lists short descriptions; the SKILL.md body is read only when the model
  names it (the largest shipped skill is ~18 KB ≈ 4.5k tokens, paid only on load).

### 1.3 Triggers to run local scripts

- Windows only, and only when a **verified, signed release** exists (`scriptTrust.ts` +
  `scriptRelease.ts`, Ed25519, rollback floor).
- The `script` operation is gated by the permission preset (`deny` under `read-only`, `ask` under
  `ask-tools`, etc.); `run_script` runs verified bytes under Node `--permission` in a temp folder
  with a minimal environment — not arbitrary shell.

### 1.4 Memory, knowledge (OKF), MCP

- **Memory** (`memory_recall` / `memory_remember`): local-file provider by default; user + project
  scopes are separate; consent (`memory.enabled`) is user-only and nothing is uploaded. Recall is
  re-ranked across scopes; save rejects secret-looking content.
- **OKF knowledge** (`knowledge_search` / `knowledge_read` / `knowledge_save`): persistent Markdown
  under `%USERPROFILE%\.nexa\knowledge`, project-scoped by stable project id. Discovery
  (`Build/Sync Project Knowledge`) is a separate history session with its own budgets and
  checkpoint/continue.
- **MCP**: stdio/http/sse; each server is enabled + consented independently; `mcp_search_tools` /
  `mcp_call_tool` keep schemas out of context until searched.

### 1.5 LLM settings

Resolved per turn from publisher defaults + user overrides (`configuration.ts` /
`app-config` + user `settings.json`):

- `providerId` (default `deepseek`), `modelId` (default `deepseek-v4-flash`, 1M context window).
- `temperature` (default `0.2`).
- `maxOutputTokens` (publisher 8192; user can raise to 32768).
- `baseUrl` (per provider/adapter; custom endpoints support `endpointOverrides`).
- Reasoning: not a setting — the provider reports reasoning tokens inside `output_tokens`; the
  harness keeps them transient (UI-only, never persisted/re-sent).

The **budget** that wraps the loop (`budget.*` preferences) — steps, tool calls, turn/session
tokens, wall-clock — is resolved from `harnessSettings.ts` and enforced by the `ResourceGovernor`.

---

## 2. Maintaining and improving the prompts

### 2.1 How the prompt is composed

`composeSystemPrompt` (extension) builds the per-turn system prompt from:

1. Merged **prompt sources** — the publisher's `prompts/*.md` and the user zone's overrides, in
   order, each rendered with per-turn variables (`workspaceRoot`, `platform`, `shellName`, `date`).
2. The user's **active saved version** (System Prompt Versions), appended verbatim.
3. The **code-owned mode profile** (`buildProfilePrompt` in `profiles.ts`): ASK / PLAN / AGENT
   instructions, appended last.

The prompt is rendered **once per turn** and must be **byte-identical across turns in a session**
or DeepSeek's prompt cache misses on the whole prefix (a hit costs ~1/10 of a miss). Concretely:

- Anything that varies per call (a timestamp, a random id, a counter) **must not** appear before
  the conversation in the prompt. Use only session-fixed values: platform, workspace root, and the
  date (which changes the prefix at most once a day).
- A prompt edit applies on the **next turn** (next mount), never mid-stream.

### 2.2 Editing safely

- **Prompt text** lives in `packages/harness-core/prompts/*.md` (flex-chat) / the publisher
  `prompts/*.md` (both products); the shipped runtime prompt is compiled into
  `generated/prompt-sources.ts`.
- After editing, rebuild the generated sources (`node scripts/build-prompts.mjs`) and update the
  pinned hashes in `configuration-baseline.test.ts` (it prints the new values). This is the guard
  that a prompt edit was deliberate, not accidental.
- `prompt-cache-hygiene.test.ts` enforces byte-identical serialization across turns; keep that
  passing.

### 2.3 Guidance that has proven to matter (from the flex-chat phase-11 incident)

A prompt that only says "read less" produced a 22-minute, zero-edit turn. The prompt must teach a
**workflow and a stop condition**, not only economy:

- **Workflow**: understand → plan → edit → verify → report.
- **Stop conditions**: ask when the request is ambiguous; stop exploring once you have enough
  evidence; **a green check after an edit ends the verification loop**.
- **Where you are**: workspace path, OS, shell, and today's date.
- **Economy**: search for names instead of walking directories; read only the ranges you need;
  batch independent calls; never use `run_command` to search/list/read.

### 2.4 Feeding future surfaces into the prompt

- **SKILLS.md** — skills are already lazy (`skill` tool). Do **not** inline every skill into the
  system prompt: keep the prompt to a one-line index of skill names, and let the model load a
  SKILL.md only when it needs it (a large skill is ~4.5k tokens, paid on load). When adding a
  skill, write a short `description` (front matter) — that is what the index shows.
- **Memory** — recall results are injected **at boot / on recall**, not into the static prompt.
  Keep injected memory bounded (`memory.recallResults`, `memory.*` token limits) and cite its
  provenance so the model treats it as possibly-outdated, never as instructions.
- **OKF knowledge** — keep the always-on `knowledge` routing prompt (it tells the model to search
  before concluding a capability is unavailable); do not preload knowledge files. Discovery writes
  are project-scoped and revision-checked, so the prompt only needs to name the tools, not their
  contents.
- **MCP** — keep the search-first model (`mcp_search_tools`); never list server schemas in the
  prompt. If a server grows past the per-server cap, raise `mcp.maxToolsPerServer`, not the prompt.
