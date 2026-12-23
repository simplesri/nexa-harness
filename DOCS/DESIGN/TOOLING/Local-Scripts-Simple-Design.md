# Local Script Toolbox

**Harness-independent implementation specification — v2**

A small, configuration-driven, local-first script toolbox for any agentic application. This revision adds a reuse-first download/acquisition checklist and a concrete keyword-search and execution design; the scope and two-tool interface remain unchanged. The toolbox is independent of the agent framework, model provider and application UI. Integrate it with the host’s existing tool registration, configuration synchronization, permissions and sandbox.

**Nexa delivery decision (December 22, 2026):** The release target is reviewed publisher JavaScript that can be added without an extension release. Ordinary configuration remains declarative; this is a narrow software distribution exception, not an executable plugin or skill loader. Windows isolation stays in product Phase 11. Until the release verification and isolation gates pass, do not expose tool bindings or execute downloaded scripts. See [Delivery roadmap](#10-nexa-delivery-roadmap).

## 1. Goal

Let an agent discover a predefined utility script, supply the required parameters, execute it inside a controlled sandbox, and receive a small structured result. The publisher can add scripts using the existing configuration synchronization mechanism without releasing a new version of the host application, provided the runtime and script contract are unchanged.

Use deterministic scripts for facts and computation; use the LLM for interpretation and decisions. For example, count words in a file locally instead of sending its content to the LLM.

Do not build a new orchestration platform, workflow engine, generated-code execution tool, vector search, semantic memory, artifact database, provider-specific PTC integration, or separate MCP server in v1.

## 2. Configuration structure

Add a top-level `scripts` directory to the existing publisher configuration repository alongside prompts, skills and MCP configurations.

```text
configs/
  prompts/
  skills/
  mcp/
  scripts/
    catalog.json
    javascript/
      file-size.js
      word-count.js
      json-validate.js
      json-project.js
    python/
      csv-summary.py
      csv-group-count.py
      log-frequency.py
    powershell/
      file-inventory.ps1
      windows-toolchain.ps1
    dos/
      tool-version.cmd
    third-party/     # optional reviewed/bundled helpers and license notices
```

Retain the existing configuration directory layout for all other features. These file names are examples; use the prioritized acquisition list in Section 7 to choose the initial files. The optional third-party directory contains dependencies and supporting modules, not automatically executable tools. JavaScript is the default for portability and minimal dependencies. Python, PowerShell and CMD are optional when the host has the runtime and an approved sandbox profile. Never install a missing runtime automatically.

After the normal startup configuration sync, fetch the signed scripts from beside the publisher manifest and install only a complete verified release under the app's `scripts` directory. Keep a separate verified last-known-good copy for offline startup and recovery when config sync replaces the directory. Treat executable configuration as software: require independently authenticated release metadata binding the catalog, entrypoints and bundled dependencies to the version and trusted publisher. Download checksums from the same untrusted manifest are not sufficient. Do not load workspace scripts automatically or execute anything during synchronization.

## 3. Small script catalog

Use one JSON file, not a registry service. Every runnable entry has an exact stable ID and a separate script file. Read the catalog into memory at startup or after a verified configuration refresh. Changes to descriptions, enablement and new entries are handled entirely through the existing publisher synchronization.

```json
[
  {
    "id": "text.word_count",
    "description": "Count whitespace-separated words in a UTF-8 text file.",
    "category": "text",
    "tags": ["text", "words", "count", "file"],
    "aliases": ["count words", "word count", "number of words"],
    "file": "javascript/word-count.js",
    "default": false,
    "enabled": true,
    "parameters": {
      "type": "object",
      "properties": {
        "path": { "type": "string", "description": "Workspace-relative file path" }
      },
      "required": ["path"],
      "additionalProperties": false
    },
    "readPathParams": ["path"],
    "timeoutMs": 10000
  }
]
```

| Field | Purpose |
|---|---|
| id, description | Stable invocation ID and accurate capability description |
| category, tags, aliases | Cheap lexical discovery and optional filtering |
| file | Fixed entrypoint relative to the verified scripts directory |
| enabled | Publisher/host can disable a script; default true if absent |
| default | Opt-in direct tool exposure; false by default |
| parameters | JSON Schema for validation and model discovery |
| readPathParams | Explicit top-level string parameters that reference approved read-only workspace files; support arrays only after reviewed schema extension |
| timeoutMs | Per-script limit, clamped by the host |

Scripts backed by a library or executable may also declare an optional small list of required approved runtime capabilities, e.g. `requires: ["miller"]`. These are capability IDs resolved by the host, not executable paths or installation instructions. Unknown capabilities mean unavailable. The runtime is inferred from allowlisted directory/file extensions, not from the model. Reject duplicate IDs, invalid schemas, unsafe relative script paths, undeclared path parameters, unexpected extensions or missing files. The host retains authority over all permissions and limits.

## 4. Tool exposure, search and execution

### 4.1 Hybrid exposure policy

| Exposure | Behavior |
|---|---|
| Always available | Existing core coding tools plus search_scripts and run_script |
| Optional defaults | A few frequently used scripts with default=true, exposed directly with their own schema; off initially |
| On demand | All other enabled, permitted, runtime-compatible scripts, discovered through search_scripts |

Start with the two gateway tools only. Limit optional direct defaults to five and add them when real usage justifies the extra prompt tokens. Use a stable deterministic order and names; avoid adding/removing schemas part way through a model turn. Direct wrappers call the exact same runner and cannot bypass permissions. Do not load every script body, description or schema into context.

A model can invoke a known script ID directly with its known parameters, without first calling search. Discovery is not a prerequisite for authorization. Keep successful discovery descriptors in the current conversation/session as needed (or rely on existing tool-message history); no persistent cache is required. Invalidate local discovery metadata when catalog version, permissions or runtime availability change. Each invocation is resolved against the current permitted snapshot, or a verified snapshot pinned to the turn. Never silently execute a different implementation than the one discovered.

### 4.2 Two framework-independent tools

Use host-native function tools; there is no additional MCP server requirement. The optional direct wrappers are just alternate presentations of run_script.

**search_scripts input**

```json
{"query":"csv grouping and aggregation","category":"data","limit":5}
```

**search_scripts output (illustrative discoverable entry; no script body or executable path)**

```json
{
  "snapshotVersion": "publisher-config-42",
  "matches": [
    {
      "id": "csv.aggregate",
      "description": "Group CSV rows by a column and calculate totals.",
      "category": "data",
      "parameters": {
        "type": "object",
        "properties": {
          "path": {"type":"string"},
          "groupBy": {"type":"string"},
          "valueColumn": {"type":"string"}
        },
        "required":["path","groupBy","valueColumn"],
        "additionalProperties":false
      }
    }
  ]
}
```

**run_script input**

```json
{
  "scriptId": "csv.aggregate",
  "arguments": {"path":"sales.csv","groupBy":"region","valueColumn":"amount"}
}
```

The generic run tool uses a fixed outer schema: scriptId string and arguments JSON object. Validate the nested arguments against the catalog entry on execution. The host associates the invocation with its trusted current turn/snapshot; the model cannot select a filesystem path to an executable, shell command, or older revoked version. If a previously discovered tool becomes stale, return a typed unavailable/stale status and ask the model to search again.

**run_script output (illustrative)**

```json
{
  "ok": true,
  "scriptId": "csv.aggregate",
  "data": {"rowsScanned":20000,"groups":[{"region":"East","total":12500},{"region":"West","total":9700}],"complete":true}
}
```

For errors return e.g. `{"ok":false,"scriptId":"csv.aggregate","error":{"code":"denied","message":"Input file is outside the authorized workspace."}}`. Do not leak stack traces or raw stderr; a failed execution is not a successful empty result.

### 4.3 Search implementation (reference TypeScript)

Use exact ID, alias and token matching over catalog metadata. Lowercase and split punctuation (including underscores and dots) into words. Descriptions/tags/aliases must be curated for common phrasing. No embeddings, extra model or database. Candidate ranking is deterministic; drop zero-match items. Cap query length, result count and response size. Return parameter schemas with matched descriptors so the model can run immediately. Permission and runtime availability are filters, not ranking bonuses.

```ts
// CatalogEntry is the validated catalog shape in section 3.
// ctx.canDiscover applies current session/workspace capability policy.
// ctx.runtimeAvailable checks installed approved runtimes and sandbox support.
function normalize(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function searchScripts(input: SearchInput, ctx: HostContext) {
  const phrase = normalize(input.query.slice(0, 256));
  const words = [...new Set(phrase.split(" ").filter(Boolean))];
  if (!words.length) return { snapshotVersion: ctx.snapshot.version, matches: [] };
  const limit = Math.max(1, Math.min(5, input.limit ?? 5));

  const matches = ctx.snapshot.catalog
    .filter(t => t.enabled !== false
      && (!input.category || t.category === input.category)
      && ctx.canDiscover(t) && ctx.runtimeAvailable(t))
    .map(t => {
      const id = normalize(t.id);
      const aliases = (t.aliases ?? []).map(normalize);
      const named = new Set([id, ...aliases, ...(t.tags ?? []).map(normalize)]
        .join(" ").split(" "));
      const described = new Set(normalize(t.description).split(" "));
      const score = (id === phrase ? 100 : 0)
        + (aliases.includes(phrase) ? 80 : 0)
        + words.reduce((sum, word) => sum
          + (named.has(word) ? 5 : described.has(word) ? 2 : 0), 0);
      return { t, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score
      || (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0))
    .slice(0, limit)
    .map(({t}) => ({
      id: t.id, description: t.description,
      category: t.category, parameters: t.parameters
    }));

  // Host enforces the response byte/token cap, retaining whole descriptors.
  // If a schema cannot fit, report it explicitly; never silently omit required fields.
  return ctx.limitSearchResult({ snapshotVersion: ctx.snapshot.version, matches });
}
```

Validate search input (nonempty string of up to 256 characters, limit integer 1–5, optional known category). In Nexa, literal IDs beat punctuation-normalized ties, each response has a 4 KiB UTF-8 JSON budget, and a descriptor that cannot fit on its own fails catalog validation. Start with a linear scan; a few hundred catalog entries do not require a separate search index. If labeled queries reveal poor recall, improve aliases or evaluate BM25 before considering embeddings. Test exact identifier/alias matching, description matching, no-result behavior, tie ordering, caps and unavailable/disabled tool filtering.

### 4.4 Runner implementation (reference TypeScript)

A single shared invocation path resolves the script, validates its parameters, authorizes source access, calls the existing sandbox and validates/bounds the result. The host supplies the trusted execution context and already-approved runtime profile. Do not implement a new sandbox or invoke an unrestricted subprocess as fallback.

```ts
async function runScript(input: RunInput, ctx: HostContext) {
  // Resolve the active verified configuration snapshot associated with this turn.
  // Reject a known revoked or stale generation; do not swap mid-execution.
  const entry = ctx.snapshot.byId.get(input.scriptId);
  if (!entry || entry.enabled === false) return failure(input.scriptId, "not_found");
  if (!ctx.snapshotUsable()) return failure(entry.id, "stale_snapshot");
  if (!ctx.runtimeAvailable(entry)) return failure(entry.id, "unavailable");

  try {
    // No prototype-based objects or unexpected fields; use host JSON Schema validator.
    const args = ctx.validate(entry.parameters, input.arguments);
    const approved = await ctx.authorizeReadInputs(entry, args);
    // Resolve only the declared readPathParams and rewrite to sandbox-local paths.
    // Host also checks script bytes/entrypoint belong to the verified snapshot.
    const prepared = await ctx.prepareInvocation(entry, approved);
    try {
      const result = await ctx.sandbox.run({
        entrypoint: prepared.entrypoint, // host-resolved, fixed script
        runtimeProfile: prepared.runtimeProfile,
        stdin: JSON.stringify(prepared.arguments),
        mounts: prepared.readOnlyMounts,
        timeoutMs: Math.min(entry.timeoutMs ?? 10000, ctx.maxTimeoutMs),
        maxStdoutBytes: ctx.maxResultBytes,
        maxStderrBytes: ctx.maxDiagnosticBytes,
        signal: ctx.signal
      });
      // Sandbox runner handles process-tree termination, byte limits and cancellation.
      // Check successful exit, one complete JSON value and valid output before returning.
      const data = ctx.parseBoundedJsonResult(result);
      return { ok: true, scriptId: entry.id, data };
    } finally {
      await prepared.cleanup();
    }
  } catch (error) {
    return ctx.safeFailure(entry.id, error);
  }
}
```

The example is a design sketch, not a standalone sandbox implementation. Host boundary methods represent existing services or thin adapters. For CMD use the runner's separately reviewed private input/output-file protocol (§5); do not pass JSON through shell interpolation. Enforce input, result, time, memory and process limits. Log call ID, script ID, snapshot, duration and status without recording raw sensitive inputs/output. Support cancellation and return explicit errors: not_found, stale_snapshot, unavailable, invalid_arguments, denied, timeout, cancelled, output_limit, invalid_output, execution_failed.

Use a simple host-side wrapper for each optional default: its model-safe tool name maps to an exact catalog ID and invokes runScript with the same input schema and host context. Ensure unique names after normalization. Keep the core gateway names stable. The model sees the tool metadata, not the underlying code.

```mermaid
flowchart LR
    A[Agent] --> B[search_scripts]
    B --> C[In-memory catalog]
    C --> A
    A --> D[run_script or direct default]
    D --> E[Resolve and validate]
    E --> F[Existing permission and sandbox]
    F --> G[Publisher script or approved wrapper]
    G --> H[Bounded JSON result]
    H --> A
```

For a request with no matching script, report no match and let the agent continue with its ordinary tools. Do not generate a script or fall back to arbitrary shell under this toolbox. Keep the host-specific code limited to tool registration, authorization, runtime dispatch, config sync, and logging.

## 5. Common execution convention

Each script receives JSON parameters and returns one compact JSON result. JavaScript, Python, and PowerShell use stdin and stdout. Reserve stderr for bounded diagnostics. Provide fixed private invocation input/output files when a legacy batch script cannot consume JSON reliably. Never insert arbitrary LLM arguments into a shell command, especially CMD. Batch wrappers should support fixed operations only, using a known entrypoint and fixed private file names; disable them if this cannot be safely achieved.

Example:

```json
{"path":"README.md"}
```

Example result (illustrative):

```json
{"file":"README.md","wordCount":1247,"method":"whitespace-separated","complete":true}
```

The runner resolves and authorizes paths before execution. Pass a sandbox-local path to a read-only authorized input, not an arbitrary unvalidated host path. The script reads the actual selected file, so its contents do not enter model context. If an unsaved editor buffer is relevant, use a provided snapshot or report that the disk file was counted.

Example publisher utility (Node.js, JavaScript; illustrative):

```js
const fs = require('node:fs');

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const { path } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const text = fs.readFileSync(path, 'utf8');
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/u).length;
  process.stdout.write(JSON.stringify({
    wordCount: words, method: 'whitespace-separated', complete: true
  }));
}

main().catch(() => {
  process.stderr.write('Unable to count words');
  process.exitCode = 1;
});
```

The example assumes the host has already checked file size, authorization, encoding and passed a sandbox-local path. For larger files use streaming algorithms or return a clear limit error; reject binary/invalid encoding rather than silently miscount. Counts use a documented method, not an LLM estimate.

## 6. Controlled execution — minimum safety

Reuse the existing sandbox and permission mechanisms instead of creating a separate sandbox platform. If the existing sandbox does not support a runtime, keep its scripts unavailable until a suitable isolated backend is approved.

- Only execute publisher-approved, verified scripts from the active synced configuration snapshot.
- Read-only workspace input by default; grant only the files/data needed. Use read-only mounts or a copied input where appropriate. Do not give the script all of the user's machine, secret-bearing environment, network or unrestricted database access.
- Validate supplied parameters and file scopes. Prevent traversal, symlink/junction escapes, arbitrary executable paths, and arbitrary shell strings.
- Use an isolated invocation directory, fixed interpreter and entrypoint, restricted environment, no network by default, time/memory/input/output limits, cancellation and process-tree termination.
- Use structured process arguments with no shell interpolation for JS, Python and PowerShell; special-case reviewed CMD wrappers only.
- A subprocess or Node VM is NOT a security sandbox on its own. Enforce actual isolation with the existing platform-approved sandbox; do not fall back to unrestricted execution.
- Return compact JSON or a clear status such as unavailable, denied, timeout, invalid input, invalid output or execution failure. Report incomplete coverage; never silently truncate an exact count.

Starting limits: 10 s timeout, 4 KiB model-facing result, 16 KiB inline arguments and 16 MiB per file for non-streaming scripts. Adjust from actual usage. Use existing logs for script ID, configuration version, duration, status and size, without logging sensitive contents.

## 7. Reuse-first acquisition checklist and useful scripts

Do not download dozens of scripts indiscriminately. Start with the proposed initial ten catalog entries below, then add reviewed utility modules and executable wrappers based on use. Names in the Destination column are proposed publisher files/IDs, **not upstream filenames**. Upstream projects are sources of functionality; the standard JSON contract and sandbox remain ours.

### 7.1 Initial ten catalog entries

| Priority | Catalog ID | Suggested destination under scripts/ | Implementation source |
|---|---|---|---|
| 1 | file.size | javascript/file-size.js | Native Node fs.stat |
| 2 | text.word_count | javascript/word-count.js | Native JS; explicitly defined counting method |
| 3 | text.line_count | javascript/line-count.js | Native JS; define empty/final newline behavior |
| 4 | file.inventory | javascript/file-inventory.js | Existing host read-only traversal or native Node |
| 5 | file.checksum | javascript/file-checksum.js | Native Node crypto, streaming |
| 6 | json.validate | javascript/json-validate.js | Native JSON parse; reuse Atmatic validation where justified |
| 7 | json.project | javascript/json-project.js | Existing JSON Pointer implementation or jq/Atmatic wrapper |
| 8 | csv.aggregate | javascript/csv-aggregate.js | Miller fixed-argument wrapper |
| 9 | csv.profile | javascript/csv-profile.js | Miller or Atmatic CSV statistics |
| 10 | logs.error_frequency | python/log-frequency.py | Small stdlib streaming parser; group explicit keys |

Do not duplicate core file-search tools the application already has. Additional useful entries: text.literal_count, text.compare, csv.select, csv.dedupe, json.array_count, markdown.inspect, pdf.inspect, pdf.extract_pages, image.metadata, archive.list, excel.profile, xml.validate, math.statistics, data.query_template and system.toolchain_report. For large results return selected records/counts/coverage, not the entire source.

### 7.2 AtmaticAI Agent Tools — selected source modules to obtain

- Repository: [AtmaticAI/agent-tools](https://github.com/AtmaticAI/agent-tools).
- Original user-provided [source directory](https://github.com/garage-tech/AtmaticAI-agent-tools/tree/main/packages/agent-tools/src).
- Verified fallback: [public source tree mirror at snapshot 0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src).
- License: Apache 2.0. Retain license and applicable notices and verify the selected upstream commit and dependencies.

The following are real relative filenames observed in the mirrored source tree, relative to `packages/agent-tools/src/`. Download/review the matching module files from the chosen pinned repository revision; also obtain their referenced type/helper files and tests where needed. The mirror revision may differ from the current main branch. These are TypeScript library modules, not already runnable stdin/stdout scripts; adapt selected exports or build a small JS wrapper/bundle during publisher preparation. Do not load the entire CLI/server/transports into the toolbox.

| Priority | Module | Exact source file(s) to acquire/review | Suggested catalog ID(s) |
|---|---|---|---|
| High | JSON | [json/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/json): validate.ts, schema-validate.ts, query.ts, diff.ts, stats.ts | json.validate, json.query, json.compare, json.profile |
| High | Text | [text/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/text): stats.ts, similarity.ts, case.ts | text.stats, text.similarity, text.change_case |
| High | CSV | [csv/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/csv): parse.ts, stats.ts, filter.ts, transform.ts, export.ts | csv.profile, csv.filter, csv.convert (alternative to Miller where useful) |
| High | Markdown | [markdown/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/markdown): extract.ts, stats.ts, toc.ts | markdown.inspect, markdown.toc |
| High | Diff | [diff/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/diff): compare.ts, unified.ts | text.compare, text.diff_summary |
| Medium | Math | [math/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/math): statistics.ts, percentage.ts, convert.ts | math.statistics, math.percentage, math.convert |
| Medium | Regex | [regex/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/regex): validate.ts, extract.ts, test.ts, utils.ts | regex.validate, regex.extract |
| Medium | XML | [xml/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/xml): validate.ts, parse.ts, query.ts, stats.ts | xml.validate, xml.project, xml.profile |
| Medium | PDF | [pdf/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/pdf): metadata.ts, extract.ts | pdf.inspect, pdf.extract_pages |
| Medium | Excel | [excel/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/excel): parse.ts, stats.ts, convert.ts | excel.profile, excel.select, excel.convert |
| Medium | Image | [image/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/image): metadata.ts | image.metadata |
| Medium | Archive | [archive/](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src/archive): list.ts | archive.list |

All module directories also have index.ts and types.ts in the viewed snapshot. Do not download just one .ts file and assume it can execute independently. Inspect imports, limits, licenses and behavior, including whether a metadata function can modify a source. Expose only read-only operations in this release. Require explicit parser size limits and secure XML handling; bound regex execution, archive expansion and image/PDF parsing. For low-value duplicate functions, prefer the existing native implementation rather than maintaining two.

### 7.3 Drawcode Agnostic Skills — selected Python scripts and conventions

- [Repository](https://github.com/drawcode/agnostic-skills) (MIT).
- [Author's project guide](https://www.drawcode.com/posts/agnostic-skills-portable-ai-agent-skills-repository).
- Source area: `skills/deterministic-scripts/` and its scripts/references. File names below are documented by the project; verify paths in the pinned checkout as the direct GitHub directory was not retrievable.

| Source filename | Use |
|---|---|
| scan_sensitive.py | Candidate read-only sensitive-content check; restrict to explicitly selected sources and return redacted findings |
| repeat_scan.py | Evaluate for repeated-work or pattern detection; only expose if read-only contract fits |
| new_script.py | Publisher/developer scaffolding, not an agent-callable tool |
| check_scripts.py | Publisher-side pre-release checks, not required at runtime |

Keep `SKILL.md`, the script contract documentation and license for reference. Do not sync or enable `install_hooks.py`, `scrub_sensitive.py` (write modes), or `homecfg.py` (reads machine configuration/secrets) as general tools. They need separate authorization if ever adopted. Adopt their simple exit-code and JSON conventions through a wrapper; do not introduce a second config location or skill framework.

### 7.4 Existing executables and libraries — wrap, do not reimplement

| Source to acquire (from official release/install instructions) | Proposed scripts / capabilities | Dependency guidance |
|---|---|---|
| [Miller](https://miller.readthedocs.io/) / [GitHub releases](https://github.com/johnkerl/miller/releases) (BSD 2-Clause) | csv.aggregate, csv.profile, csv.select, csv.dedupe, table.convert | First external dependency to evaluate. Install or bundle a pinned OS-specific mlr binary in an approved runtime location. Its agent skill can be reviewed separately; do not enable broad arbitrary DSL/CLI execution. |
| [DuckDB](https://duckdb.org/docs/stable/installation/) (MIT) | data.query_template, data.join, data.profile | Optional later. Use a verified CLI or local binding with predefined SQL templates, no raw model-authored SQL, restricted file access/network/extensions. In-memory execution suffices for a one-shot query. |
| [MauricioPerera/agent-skills-pack](https://github.com/MauricioPerera/agent-skills-pack) (MIT) | Review skills/json-query/SKILL.md, skills/ripgrep-search/SKILL.md, skills/base64-encode/SKILL.md | Reuse ideas and vetted command fragments; wrap installed jq/rg in the existing runner only if host tools do not already cover them. Do not import its broader skill-bank runtime, broad filesystem allowances or network/issue-creation tools. |
| [weisberg/agent_tools](https://github.com/weisberg/agent_tools) (MIT) | Review tools/mdli/README.md and tools/xli/README.md; optional Markdown/Excel inspection wrappers | Adopt only selected read-only CLI commands following a platform build/packaging check. No full suite, external APIs, clipboard history or mutation tools in v1. |

Other established utilities (jq and ripgrep) can be used through existing host capabilities; don't introduce a new dependency for redundant functionality.

Example Miller invocation inside a reviewed wrapper (fixed argv produced from validated field names and a sandbox-local file path, not a shell string):

```bash
mlr --icsv --ojson stats1 -a sum -f amount -g region sales.csv
```

The wrapper reads its JSON args, checks that group/value columns are supported and present, dispatches the fixed operation, parses bounded output and returns structured counts/coverage. Do not accept arbitrary Miller flags, expressions, command pipelines or caller-controlled binary paths. Prevent access to the general shell and non-selected data. For DuckDB, use only approved templates with bound values/strictly validated identifiers and already-authorized input sources. Its security docs explicitly recommend OS-level sandboxing for untrusted queries. Do not implement DuckDB or Miller integration before a genuine need; either can be unavailable without affecting native scripts.

### 7.5 Publisher download and deployment procedure

1. During publisher development, obtain selected source modules or release binaries from the links above. Pin a release/commit and verify the upstream license, integrity and required dependencies.
2. Review code, retain applicable copyright/LICENSE/NOTICE files and include necessary support modules. Run unit and sandbox tests. For TypeScript sources build/compile into runnable JavaScript during publisher build, not on the user's machine during startup.
3. Adapt each approved utility to the JSON runner contract. Add its publisher-owned wrapper, catalog entry, human-readable source/version note and tests. Do not force tools with dependencies to be standalone if a reviewed bundle or approved optional executable is cleaner.
4. Publish the curated files as part of the existing authenticated configuration snapshot. Keep large platform-specific binaries/dependencies in the host's approved runtime installation location rather than redownloading them with every config sync; the catalog only advertises them when available. Never auto-install dependencies as a consequence of model execution.
5. Sync and activate the complete validated publisher snapshot at startup or safe refresh. The model never requests a direct download from an upstream repo. No execution during sync, no runtime remote fetching. New wrappers using an existing supported runtime/capability require no new host release; a new interpreter, sandbox profile or executable capability may require one.

## 8. Typical usage

User asks: “How many words are in README.md?”

1. LLM invokes `search_scripts("word count")`.
2. Catalog returns `text.word_count` with its path parameter.
3. LLM invokes `run_script({scriptId:"text.word_count", arguments:{path:"README.md"}})`.
4. Harness validates the source and executes the script inside its sandbox.
5. Script returns the exact count, method and coverage. LLM responds to the user without consuming the file content.

For a request to group failures in a large log, return counts and a few selected evidence lines, not the full log. A direct no-LLM UI/command path can reuse the same runner later; it need not be implemented now.

## 9. Small implementation checklist

- [ ] Add scripts tree and catalog to startup sync, with authenticated complete snapshot activation.
- [ ] Load and validate a small in-memory catalog (no database), including aliases, default flags and runtime availability.
- [ ] Implement bounded deterministic keyword search and fixed-ID invocation; optional default wrappers share the same runner. Test schema retrieval, type validation, disabled/unavailable filters, exact name/alias matches, stable ordering and stale configuration.
- [ ] Integrate existing sandbox and permissions; only enable supported runtimes.
- [ ] Register the two callable tools using the host’s existing tool interface.
- [ ] Acquire selected reusable upstream files from Section 7, write native utilities and thin wrappers, verify dependencies/license notices, and test parameters, outputs, permissions, timeout and cancellation. Verify search never executes scripts and run always re-authorizes inputs.
- [ ] Verify that a new script and catalog entry become discoverable after config sync without a new host application release, and that missing runtimes, bad metadata and failed updates fail safely.

**Done:** The publisher adds a script and catalog entry, sync downloads it, the model discovers it when useful, the sandbox executes it using validated input, and the result returns to the agent.

## 10. Nexa delivery roadmap

| Slice | Deliverable | Exit gate |
|---|---|---|
| A — Catalog and discovery | **Implemented in runtime only.** Strict metadata validation and deterministic, bounded lexical discovery over caller-provided metadata. Initial entrypoints are flat `javascript/*.js`; parameters use a closed object schema with scalar string, boolean, integer or number fields and optional descriptions. The caller supplies the discovery policy and runtime-availability filter. | Reject invalid or oversized descriptors; resolve ties deterministically; return only whole, permitted descriptors, without entrypoints. No host sync, tool registration, filesystem access or execution in this slice. |
| B — Authenticated publisher releases | **Implemented (Windows), without freshness.** `release.json` is signed with Ed25519 (exact bytes, release-relative paths) and verified in `packages/runtime/src/scriptRelease.ts`. The extension (`scriptToolbox.ts`) verifies the publisher folder `%USERPROFILE%\.nexa\configs\apps\nexa-harness\scripts` and otherwise falls back to a re-verified cache in global storage. It keeps the verified bytes in memory and stores the highest accepted version and backup-signed revocations in `globalState`. The publisher holds the release and backup keys; compiled-in public keys live in `scriptTrust.ts`. See [Publisher script signing and key management](../../KNOW-HOW/Publisher-Script-Signing-and-Key-Management.md). Freshness/recovery statements and publisher-sync delivery are [deferred](../../DIFFERED/Local-Script-Toolbox-Deferred.md). | Tampered, partial, incompatible, rolled-back or revoked-signer releases cannot replace the last known-good snapshot; with no verified snapshot, chat still works and the toolbox is unavailable. Covered by runtime and extension tests. |
| C — JavaScript execution and two tools | **Implemented for Windows with the Node permission model, not OS isolation.** `search_scripts` and `run_script` are offered only in Agent mode on Windows when a verified snapshot exists and the preset does not deny the `script` operation (read-only denies; ask presets ask; workspace-autonomous allows). The snapshot is pinned per turn; a change mid-turn returns `stale_snapshot`. `scriptRunner.ts` writes the pinned verified bytes to a temporary folder and runs them with the extension host's Node (`--permission`, reads limited to the script and the contained input files; no writes, child processes or workers), a minimal environment, a timeout and output caps, and validates the result before it reaches the model. Initial scripts: `file.size`, `text.word_count`, `text.line_count`. | **Limitation:** the Node permission model does not block the network and is not a boundary against malicious code; it constrains reviewed scripts. OS isolation, network blocking and Job Objects are [deferred](../../DIFFERED/Local-Script-Toolbox-Deferred.md). |
| D — Catalog expansion | Expand the initial ten-script list only after demand and safety review. Directory inputs, content-bearing results, native helpers/dependencies, other interpreters and direct bindings are not part of the first release. | Verify each new input class, result disclosure, runtime capability, license and resource limit before activation. In particular, directory inventory needs a separately approved directory-input contract. |

With the toolbox unavailable, do not register discovery-only dead ends or fall back to the terminal runner. Regular Agent tools are unaffected. For discovery across turns, the host must retain or derive the implementation identity used in the previous result; when it no longer matches, return `stale_snapshot` rather than silently substituting new code. Current policy revocation overrides pinned discovery or execution state.

See the [catalog/discovery development log](../../DEV_LOG/20261222_2311_local-script-catalog.md) for the initial verification and publisher SDK assessment, and the [Windows script toolbox log](../../DEV_LOG/20261223_1003_windows-script-toolbox.md) for slices B and C. Hosted delivery and the production keys are recorded in the [publisher script delivery log](../../DEV_LOG/20261223_1121_publisher-script-delivery.md).

## References

- [AtmaticAI Agent Tools](https://github.com/AtmaticAI/agent-tools/) and [mirrored source tree](https://glama.ai/mcp/servers/AtmaticAI/agent-tools/tree/0e1a3542a6391bc9e19bb6d2ef8e0f6587956df7/packages/agent-tools/src) — repository and concrete module filenames. Direct GitHub directory inaccessible when reviewed; verify exact revision, imports, runtime API and license before copying.
- [Drawcode Agnostic Skills](https://github.com/drawcode/agnostic-skills) and [project guide](https://www.drawcode.com/posts/agnostic-skills-portable-ai-agent-skills-repository) — portable script names and authoring conventions.
- [MauricioPerera Agent Skills Pack](https://github.com/MauricioPerera/agent-skills-pack) and [Weisberg Agent Tools](https://github.com/weisberg/agent_tools) — CLI/skill examples.
- [Miller documentation](https://miller.readthedocs.io/) and [releases](https://github.com/johnkerl/miller/releases) — data transformations; [license](https://github.com/johnkerl/miller/blob/main/LICENSE.txt).
- [DuckDB installation](https://duckdb.org/docs/stable/installation/) and [security guide](https://duckdb.org/docs/current/operations_manual/securing_duckdb/overview) — optional local analytics and restrictions.
- [Node.js child processes](https://nodejs.org/api/child_process.html) — process invocation and Windows batch considerations.
- [Node.js VM](https://nodejs.org/api/vm.html) — explicitly not a security mechanism.
