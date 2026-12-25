# Nexa Harness

Nexa Harness is a Windows-first VS Code coding-assistant extension with an application-independent TypeScript runtime, a host-owned conversation session, and React webviews for the sidebar and editor area.

## Current implementation

The Phase 0–2 foundation includes publisher/user configuration resolution, a host-owned SQLite chat session, LangChain streaming adapters, provider/model settings, SecretStorage credentials, shared sidebar/editor state, a metadata allowlist seam, and a deterministic lifecycle evaluator. Phase 3 adds a History screen for project-scoped conversations and prompts, earlier-message paging, file-reference navigation, settings search and a read-only effective-configuration view. Phase 4 adds synchronized Ask/Plan prompt profiles, host-owned project-file attachments, and confirmed create-only file generation from assistant responses or fenced sample-code blocks. Phase 5 adds **Agent** mode: model-invoked workspace tools with permission presets, exact-action approvals, native diffs, a reviewable **Changes** tab with per-change keep/undo and verified rollback, Problems diagnostics and approved terminal commands. Phase 6 adds MCP connections with per-endpoint consent, skill guidance, context estimates and compaction; Phase 7 adds per-turn and per-chat budgets and an **Execution** tree in Diagnostics; Phase 8 adds optional local project/user memory. Cloud observability, cloud memory providers, knowledge retrieval, React Flow graphs, the Supervisor screen, the Advisor and voice are not implemented here; the Supervisor is available through Command Palette actions.

Publisher configuration is a hard first-install prerequisite. The `nexa-harness` namespace is authored in `publisher-config-mgmt\apps\nexa-harness\templates` with the same folders as Flex Chat (`app-config`, `models`, `prompts`, `skills`, `mcp`, `voice`; see its `app-config\README.md`). Publish a change by bumping its `version.txt` and running `publish.bat`; it is served from `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness/` and synced to `%USERPROFILE%\.nexa\configs\nexa-harness`. Existing valid cached configuration can be used offline.

### Configuration files and the Config tab

Your own files live in `%USERPROFILE%\.nexa\configs\user`, in the same folders as the publisher tree, plus `settings.json` for preferences. A sync never touches them. The harness merges both zones in memory and uses the result everywhere:

| Group   | Publisher file                       | Your override (same id wins)         |
| ------- | ------------------------------------ | ------------------------------------ |
| Model   | `app-config\app-config.json`         | `settings.json` (provider, model, …) |
| Models  | `models\recommended-models.json`     | `models\recommended-models.json`     |
| Prompts | `prompts\NN-<id>.md`                 | `prompts\NN-<id>.md`                 |
| Skills  | `skills\<id>\SKILL.md`               | `skills\<id>\SKILL.md`               |
| MCP     | `mcp\mcp.json` (`servers[]`)         | `mcp\mcp.json`                       |
| Voice   | `voice\providers.json`               | `voice\providers.json`               |
| Theme   | `app-config.json` `appearance.theme` | `settings.json` `appearance.theme`   |

The **Config** tab shows the publisher version, whether every file is valid, and a card for each of the six config types: **Recommended models**, **Prompts**, **Skills**, **MCP servers**, **Voice** and **App config** (`settings.json` over the publisher's `app-config`). Every entry shows its source (**Publisher**, **Yours**, or **Yours · replaces publisher**). **Customize** copies just that publisher entry into your folder and opens it; **Edit** opens your copy; **Reset** removes your copy so the publisher entry applies again. Recommended models and App config are whole files, edited with **Edit my models.json** / **Edit settings.json** and reset with **Reset my models…** / **Reset all my settings…** (each reset asks first). Voice entries can be customized now and take effect when voice input ships. An invalid user file is skipped and listed at the top of the tab; the rest of the configuration still applies. Toggles write only `resourceOverrides` in `settings.json`; the persona prompt is always included. Changes apply on the next turn. Version 0.4.0 moves the earlier `%USERPROFILE%\.nexa\configs\apps\nexa-harness` layout here on first start without overwriting anything.

**Appearance** offers the shared NexaCommons themes: **System** (follows VS Code), **Midnight**, **Forest** and **Ember**. High contrast always uses the VS Code colours.

### Skills

In Agent mode the model can list enabled skills and request just the guidance it needs. Disabling a skill stops later reads, including in an active turn. Skill guidance does not run scripts or grant permissions.

### MCP servers

`mcp.json` servers use `transport` `stdio` (`command` + `args`, no shell metacharacters), `http` or `sse` (`url`). An enabled server is not started or contacted until you click **Allow connection** in **Config → MCP servers**. That permission is bound to the exact command line or URL, so a change asks again; **Revoke permission** disconnects immediately. Each server row shows its state (needs permission, connecting, connected with its tool count, failed with a safe reason and **Reconnect**), its command or origin and its source. In Agent mode the model first searches the connected servers' tools (`mcp_search_tools`, a read) and then calls one (`mcp_call_tool`), which follows the MCP column of the permission table below. Arguments are checked against the tool's input schema, calls time out after **MCP call timeout** and results are bounded. Authentication headers and secrets are not supported. The NexaCommons HTTP transport currently follows HTTP redirects, so allow only endpoints you trust. Older `mcpServers` entries in `app-config.json`/`settings.json` (HTTP `endpoint` only) are still accepted.

### Harness settings: context, budgets and memory

**Config** groups these as **Context**, **Budgets**, **MCP servers**, **Skills**, **Memory** and **Supervisor**, searchable with the rest. Each value shows whether it comes from **Default**, **Publisher** or **Your setting**; editing writes only that key to `user\settings.json`, and **Reset** removes your override. Changes apply from the next turn. Values outside the allowed range are rejected in the field and again by the host.

| Section    | Keys (`user\settings.json`)                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| Context    | `context.autoCompact`, `context.compactThresholdPercent`, `context.keepRecentMessages`                                    |
| Budgets    | `budget.maxTurnSeconds`, `budget.maxAgentSteps`, `budget.maxToolCalls`, `budget.maxTurnTokens`, `budget.maxSessionTokens` |
| Memory     | `memory.enabled` (your consent; user file only), `memory.retentionDays`, `memory.recallResults`                           |
| MCP        | `mcp.callTimeoutSeconds`                                                                                                  |
| Supervisor | `supervisor.syncSessions`                                                                                                 |

The publisher can set the same keys (except `memory.enabled`) plus `memory.available: false` to turn memory off for the app. The publisher config schema is strict, so add these sections to the published `app-config.json` only after users have an extension build that includes them.

- **Context and compaction.** The model strip shows `~N context (est.) · P%` when the model's context window is known; it is a character-based estimate, labelled as such. **Compact** (or automatic compaction before a turn once the threshold is reached) asks the selected model to summarize older messages, keeping the newest messages verbatim. The summary replaces those messages in later prompts only; the full history stays in History. Compaction uses tokens, which are counted in the chat total. It never runs during a turn, and a failure leaves the conversation unchanged and is reported. Automatic compaction is skipped when the model has no declared context window.
- **Budgets.** **Agent steps per turn** (`budget.maxAgentSteps`, default 24, range 1–200) limits model rounds in both Agent chat and Project Knowledge Discovery. Each round can make several tool calls; the time, tool-call and token budgets still apply independently. All turns and compactions in a chat share the per-chat token budget; when it is used up, start a new chat or raise the limit. Budgets count provider-reported tokens only; requests that report no usage are counted separately, and cost is shown as unknown rather than zero.
- **Supervisor.** **Conversations scanned per report** (`supervisor.syncSessions`, default 200, range 10–2000) sets how many of the project's newest conversations a Supervisor report or re-score reads. It applies to the next report.
- **Memory.** Off by default. With **Use local memory** on, Agent can recall saved project or user memories (cited with ID, scope and date) and, subject to approval, save new ones. Project memory lives in `<project>\.nexa\data\memory` (trusted workspaces only); user memory lives in the extension's global storage. Nothing is uploaded. Content that looks like a credential is refused. In Settings you can list, edit, pin, delete or clear memories by scope (clearing asks twice). Unpinned memories older than the retention period are deleted. Turning memory off stops recall and saving immediately; existing records stay until you delete them.

## Development

Requirements: Windows, VS Code `^1.147.0`, Node.js `^22.19.0` or `>=24.0.0`, and pnpm `11.22.0`.

```powershell
pnpm install
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

Install Playwright's Chromium browser once before running the browser smoke test:

```powershell
pnpm --filter @nexa-harness/webview exec playwright install chromium
```

To exercise the extension manually, open this repository in VS Code and press **F5** to start an Extension Development Host. Every F5 first runs the `pnpm: build` task (`pnpm build`: runtime, webview into `apps/vscode-extension/media`, then the extension bundle), so the host always loads current code. The build also loads the bundled extension with a stub `vscode` module and fails if it cannot load, so a broken bundle stops F5 instead of failing activation. Reloading only the Development Host window (**Ctrl+R**) does not rebuild; after code changes, stop the session and press F5 again. **Ctrl+Shift+B** runs the same build without launching. Configure and publish the `nexa-harness` publisher namespace first, then use **Nexa: Set Provider API Key**. The key is stored in VS Code SecretStorage; do not add it to publisher or user configuration files.

Phase 4 F5 checks: choose **Ask** and **Plan** in either chat view and verify the mode stays synchronized in the other; use the paperclip (**Attach files**) button to select project files and confirm they appear as blue chips above the prompt (the prompt text is unchanged); ask for a Mermaid diagram and a fenced code sample; after the response is saved, use the matching **Create … file** action, enter a root-level `.mmd` or source filename, and inspect the modal before approving. Cancel once and verify no file is created; approve a new name and verify it opens in the editor. Try an existing name and an unsafe extension/path and verify creation is refused without changing any existing file. The file picker and generated-file actions require a trusted workspace. Attached file content is read and sent to the configured model only when you press **Send**.

## Data and privacy

- Project history: `<project-root>\\.nexa\\data\\history.sqlite`.

## History and daily workflow

- **History** (toolbar button or **Nexa: Open History**) lists this project's conversations and, on the **Prompts** tab, the prompts you sent. Search matches titles and message text; **Load more** pages older entries.
- **Open** reopens a conversation in every Nexa chat view and stops any running turn. **Use prompt** copies a previous prompt into the shared draft.
- Provider reasoning streams in an always-visible block (about 10 lines, scrollable) above the reply. It stays visible while the view is open but is never saved; reloading the window or switching conversations removes it. The small copy icons on the reasoning, the whole reply, each heading section and each code block copy the full text with its Markdown formatting. A grey line under each reply shows the model, duration, tokens, line count, code blocks and files referenced.
- **Markdown**/**JSON** exports a conversation through a save dialog. Exports contain prompts and final responses only; reasoning is never stored, so it cannot be exported.
- **Delete** asks for confirmation, then permanently removes the conversation and its run and usage records from project history. Files you exported are unaffected.
- Long chats show their latest 100 messages; **Load earlier messages** pages back. File references such as `` `src/app.ts:12` `` or `src/app.ts` open in the editor only when they resolve to a file inside the current project.
- If the history database cannot be opened, Nexa reports the error and continues with an unsaved in-memory history. A damaged database is renamed `history.sqlite.corrupt-<time>` and a new one is created.
- **Config** includes a search box, a jump bar, **Open VS Code settings** and, under **App config**, a read-only **Effective configuration** panel. API keys are never shown.
- **Ask/Plan** modes are prompt profiles, not autonomous agents; **Agent** mode is described below. See **Attaching files** below.

## Attaching files

In a trusted workspace you can attach project files to the next prompt in any mode:

- the paperclip (**Attach files**) button opens a multi-select file picker;
- right-click a file in the Explorer, an editor or an editor tab and choose **Attach to Nexa** (multi-selection in the Explorer is supported);
- drag files from the Explorer or editor tabs onto the composer. VS Code requires holding **Shift** while dropping into a webview. Files dragged from Windows Explorer do not expose a path to the webview, so Nexa shows a hint instead of attaching them.

Attachments appear as blue chips above the prompt; **×** removes one. The file in the active editor is attached by default and marked **current file**; remove it to exclude it until you switch to another file. The prompt text never contains file content: each file is read only when you press **Send**, wrapped as clearly marked untrusted context and sent to the model. Explicit attachments clear after sending; the current file is re-sent with each prompt (earlier copies of the same file are dropped from the model history).

Limits come from configuration (`attachments.maxFiles`, default 6 files, and `attachments.maxTotalMegabytes`, default 10 MB, both capped at 50 in code). A selection that would exceed either limit is rejected as a whole with a message; files must be UTF-8 text, and the limit is checked again against their actual size when they are read on **Send**. The current file counts towards the size limit but not the file count. Sent messages show the attached file names; the file content is stored only in the local history database so later turns can include it, and is never shown or logged.

- **Create … file** actions appear on saved assistant messages. They create only a new file directly in the project root, with a supported text extension and a 1 MiB size limit. The host asks for a filename and modal confirmation, refuses path separators and existing targets, and opens a successful file in the editor. No existing file is modified by this action.

## Agent mode

Agent mode lets the model call workspace tools: read, list and search files, read Problems diagnostics, create files, edit existing files by exact text replacement, delete files and run terminal commands. It is available only in a **trusted** workspace with a project folder; otherwise the **Agent** option is disabled. A turn runs at most 24 model steps and stops when you press **Stop**.

Choose what Agent may do without asking from the permissions dropdown next to the mode:

| Preset                         | Read  | Create / Edit | Delete  | Terminal | MCP call | Save memory | Network |
| ------------------------------ | ----- | ------------- | ------- | -------- | -------- | ----------- | ------- |
| **Read-only**                  | allow | blocked       | blocked | blocked  | blocked  | blocked     | blocked |
| **Ask every time**             | ask   | ask           | ask     | ask      | ask      | ask         | blocked |
| **Ask to run tools** (default) | allow | ask           | ask     | ask      | ask      | ask         | blocked |
| **Auto-edit files**            | allow | allow         | ask     | ask      | ask      | allow       | blocked |
| **Unrestricted in session**    | allow | allow         | allow   | allow    | allow    | allow       | blocked |
| **Unrestricted**               | allow | allow         | allow   | allow    | allow    | allow       | blocked |

MCP search and memory recall count as reads. MCP tools are offered only when a server is enabled **and** you allowed its connection in Config; memory tools only when you turned memory on.

- The offered presets and the default come from configuration (`agent.permissionPresets` and `agent.defaultPermissionPreset`, default `ask-tools`). Your user configuration can narrow the list but not add presets. Choosing a preset saves it as your user default, except **Unrestricted in session**, which applies only to the current chat and resets on a new or switched chat. Preset names are shared with Flex Chat through NexaCommons (`@nexa-commons/sdk/permissions`). Identifiers stored by earlier versions migrate automatically: "Ask before changes" (`ask`) → **Ask to run tools**, `ask-always` → **Ask every time**, `autonomous` (formerly "Fully autonomous") → **Unrestricted**. This applies to saved defaults and configuration files.
- Under **Unrestricted in session** and **Unrestricted**, terminal commands run without asking and are **not sandboxed**; the composer shows a warning while either is active.
- The model can still ask for confirmation of a specific risky action; that always shows an approval (without **Allow for chat**) even when the preset would allow it.

- Each action appears as a card in the reply. A card that needs approval offers **View diff** (native VS Code diff of the exact proposed content, opened in the active editor group even from the sidebar), **Approve**, **Allow for chat** and **Reject**. Nothing runs without a click; cancelling or finishing the turn expires pending approvals. After a file action succeeds, its card offers **Review change** while it is awaiting review.
- **Allow for chat** grants last until you start or open another chat or change project. **Revoke chat grants** removes them immediately. Choosing **Allow for chat** for an operation (read, create, edit, delete or terminal) stops further prompts for that operation in the chat unless the model asks for confirmation.
- The host re-checks every action when it runs: paths must stay inside the project (junctions/symlinks included), `.git`, `.nexa` and `.env*` files are off limits, creates never overwrite, and edits fail if the file changed since the model read it.
- Commands run with `cmd.exe` in the project root, a 2-minute timeout and 64 KiB of captured output; the process tree is killed on stop or timeout. **Commands are not sandboxed** — review them before approving.
- Tool cards, like reasoning, are not saved. History keeps the reply plus counts only (files changed, lines added/removed, commands), shown in the grey summary line. The run log records decisions with static codes, never paths, commands or content.

F5 checks: open a trusted folder, choose **Agent** with **Ask to run tools**, and ask it to create a small file and then edit it. Use **View diff**, approve once, reject once, try **Allow for chat** and **Revoke chat grants**, ask it to run `git status`, and press **Stop** while an approval is pending. Verify nothing outside the project or under `.git` can be touched. Switch to **Ask every time** and confirm reads ask too; switch to **Unrestricted in session**, verify actions run without prompts and that **New chat** returns to your saved default.

### Reviewing agent changes

Permission presets decide whether Agent may write; change review decides whether you **keep** what it wrote. With review on (`agent.review.mode: "review"`, the default), every created, edited or deleted file is written to disk so the agent can keep building and testing, and is held for review:

- Before the first write the original is saved to a local checkpoint under `<project>\.nexa\data\checkpoints`. **Keep** commits a change by forgetting the original; **Undo** rolls it back and then verifies the bytes on disk match the original exactly (including BOM and line endings). Undoing a created file deletes it; undoing a deleted file recreates it.
- A **Changes** tab appears next to Diagnostics with a count of pending changes. Each file shows A/M/D, `+`/`−` counts and its changes as a unified diff with line numbers. Decide per change (**Keep**/**Undo**), per file (**Keep file**/**Undo file**) or everything (**Keep all**/**Undo all**, which asks before undoing). **↑ Prev**/**↓ Next** move through every pending change across files.
- **Inline** view opens the real file with added lines highlighted, removed lines marked and **Keep | Undo** actions above each change (CodeLens); **Side by side** opens VS Code's diff editor (original ↔ current). Pick the default under **Open in editor as** (saved as `agent.review.view`); each file also offers the other view. Created files open inline with every line highlighted; deleted files always open side by side.
- In the editor: **Alt+F5** / **Shift+Alt+F5** next/previous change, **Ctrl+Alt+Y** keep and **Ctrl+Alt+N** undo the change at the cursor, plus Keep all / Undo all / navigation buttons in the editor title bar. The status bar shows “N changes in M files”; click it (or run **Nexa: Show Agent Changes**) to open the Changes tab.
- If you edit a file after the agent changed it, Undo is refused rather than overwriting your work; the file shows a conflict and **Restore original** (which discards your edits too, after confirmation). Save or revert unsaved editor changes before undoing.
- Pending changes survive **New chat**. If VS Code closes with changes still pending, the next window for the project offers **Keep changes** or **Undo changes**; another open window's review is left alone. Checkpoints older than 30 days are pruned.
- `agent.review.mode: "auto-keep"` keeps changes as soon as they are written (no checkpoint); `agent.review.revealOnChange` (default `true`) opens each changed file at its first change. Review needs a trusted folder. Logs record only static codes and counts, never paths or content.

F5 checks for review: with **Auto-edit files**, ask Agent to edit two separate places in a file, create a file and delete a scratch file. Verify the Changes tab and badge, undo one change and keep the other, use Alt+F5 and the CodeLens, toggle **Side by side**, then **Undo all** and confirm the created file is gone and the deleted one is back. Edit a changed file yourself and confirm Undo reports a conflict. Close the window with a change pending and confirm the next window offers recovery.

## Command Palette

Press **F1** and type `Nexa:`. Besides the chat, history, diagnostics and review commands described elsewhere, Nexa offers the same palette commands as Flex Chat:

- **Nexa: Select Project Root** — choose the project folder (Flex Chat's "set default folder").
- **Nexa: Sync Config Files** — check the publisher for newer configuration now and reload the effective configuration. **Nexa: Retry Configuration Sync** retries a failed first download.
- **Nexa: Open Model Explorer** — pick one of the recommended models (publisher and your `models.json`) for any configured provider; it applies from the next turn. The last entry opens the Config tab for model discovery.
- **Nexa: System Prompt Versions** — make a saved version active (its text is added to every turn's system prompt from the next turn), start a new version from the active one, view, edit as a new version or delete versions, switch back to no custom prompt, or open **Prompt files…** to edit, turn on/off or reset publisher prompts and skills. **Nexa: Save System Prompt Version** saves the editor selection (or the whole document) as a named version and makes it active; versions live in your user zone (`prompts\versions.json`, 32 KB each at most). **Nexa: Manage Skills And Instructions** edits, toggles or resets prompts and skills directly.
- **Nexa: Open mcp.json** opens your user MCP file; **Nexa: Show MCP Status** lists each server's state, consent, tool count and origin. Edited servers still need **Allow connection** in the Config tab.
- **Nexa: Choose Agent Permissions** — choose the Agent permission preset (session-only presets apply to this chat; the others become your default). **Nexa: Manage Tool Catalog** lists every built-in and connected MCP tool with its effective decision and lets you turn a tool off, always ask, or deny it (`app-config\tool-policies.json`); a rule can only make a tool stricter than the preset. **Nexa: Reset Remembered Tool Approvals** forgets the "Allow for this chat" grants.
- **Nexa: Use A High-Contrast Review Style** — pick the colours of the in-editor review highlights (Flex Chat's review-widget styles); saved to your user `settings.json`, never to `workbench.colorCustomizations`.
- **Nexa: Add Folder to Review** — also review changes the agent makes in another folder; added folders are listed in the Changes tab and can be removed there. Terminal commands the agent runs are reviewed too: the Changes tab lists the files each command changed, with **Keep** or **Undo**. Command changes are detected with Git, so non-Git folders are skipped, and Undo restores the file from Git `HEAD` after confirmation (losing any uncommitted edits to it).
- **Nexa: Inspect Effective Resources** — read-only JSON of the effective configuration, without API keys.
- **Nexa: Export Configuration** / **Nexa: Import Configuration** — copy your user zone (`settings.json`, `app-config`, `models`, `prompts`, `skills`, `mcp`, `voice`) to another machine. Only text files are included; files that look like they contain credentials are left out of the export and refused on import. Import shows a summary, asks first, replaces only the files in the bundle and never touches the publisher folder.
- **Nexa: Clean Up History Database** — after confirmation, deletes this project's empty chats (except the open one) and compacts `history.sqlite`.
- **Nexa: Memory: View / Forget… / Clear Scope… / Export… / Import…** — manage local project and user memory. Export writes a JSON file; import skips secret-looking records and project records when there is no trusted project folder.
- **Nexa: Update Project Memory** — reads this project's files and recent Git history and asks the selected model for durable project facts. Choose how much to read (**Light** is recommended: larger profiles request more output tokens than some providers allow), review the estimated input tokens and confirm before anything is sent. Only facts that cite files actually read are saved, to this project's memory. **Nexa: Reset Project Memory (bootstrap only)** deletes those learned facts and keeps pinned facts and memories you or the agent saved.
- **Nexa: Supervisor: Analyze Conversation / Re-score History / Export Report** and **Nexa: Clear Supervisor Data** — the observe-only Supervisor scores finished turns from this project's content-free history (outcome, duration, tokens, tool decisions) into `.nexa\data\supervisor.db`. Analyze sends only that metadata (about 12,000 input tokens at most) to the selected model after you confirm, and opens its findings; Re-score adds newer eval results to stored turns; Export saves the configuration-comparison report as Markdown; Clear deletes the scores but not the history. Nothing here changes code, settings or permissions.
- In the editor during review: **Keep Agent Changes in File** / **Undo Agent Changes in File** decide the whole file at the cursor.

Flex Chat's hidden review-panel commands (`focusHunk`, `openStagedDiff`) have no palette entry in either product.

## Logging and diagnostics

Logging is a first-class feature. See the [logging design](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md).

- In a trusted project, diagnostic files live under `<selected-project-root>\.nexa\log`.
  - JSONL files are named `<UTC-datetime>-nexa-<writer-id>-<segment>.jsonl`. Each file rotates at 20 MiB, with up to 10 segments kept.
  - Expired or excess Nexa segments are pruned after 14 days by default. The active file and unrelated files are never pruned.
  - The same folder contains `observability.sqlite`, the queryable log and execution-event store. It is written by a worker thread so SQLite never blocks the extension host.
- With no trusted project, diagnostics go to VS Code's extension log directory. Paths that redirect outside the selected root through symlinks or junctions are rejected; the sink degrades and chat continues.
- Output panel: **Nexa Extension** shows host diagnostics and **Nexa Runtime** shows `harness.*` modules. Both follow VS Code's own log level.
- Settings (user/application scope, applied live):
  - `nexa.logging.level`, `nexa.logging.modules` (per-module levels) and `nexa.logging.sinks` (partial per-sink `{ enabled, level, modules }` for `console`, `file`, `database` and `output`).
  - `nexa.logging.retentionDays`, `nexa.events.persist` and `nexa.events.retentionDays`.
  - Execution events, approvals and usage records are never filtered by log level.
- Commands:
  - **Nexa: Show Diagnostics** opens the live inspector, which shows sink health, execution events with metadata detail, and paged log search.
  - **Nexa: Show Extension Logs**, **Nexa: Show Runtime Logs** and **Nexa: Open Logs Folder**.
  - **Nexa: Set Diagnostics Level (Temporary)** and **Nexa: Reset Diagnostics Level** change the file/SQLite level for this session only.
- Logs and events contain static codes and allowlisted metadata only. They never include prompts, responses, reasoning, code, paths, URLs, secrets or raw errors.

## Configuration and privacy

- Publisher configuration: `%USERPROFILE%\\.nexa\\configs\\nexa-harness` (replaced by each sync). Your configuration: `%USERPROFILE%\\.nexa\\configs\\user` (never touched by sync).
- Providers and models come from the publisher: DeepSeek, OpenAI, Anthropic, Google, xAI (Grok), Moonshot (Kimi) and a Custom OpenAI-compatible endpoint. Every provider except DeepSeek uses the built-in OpenAI-compatible adapter at its publisher-defined HTTPS endpoint. Each provider needs its own API key (**Set API key** in Settings).
- The Model dropdown lists the publisher's `models/recommended-models.json` suggestions by display name, plus models found with **Refresh models**. To add or hide suggestions, put a `models\\recommended-models.json` with the same shape in your config folder (**Edit my models.json** in the Config tab's **Recommended models** card, which lists each suggestion with its source); an entry with `"hidden": true` removes a suggestion. An optional `contextWindowTokens` (integer, 1,024–100,000,000) declares a model's context window. Catalogs that use this field require extension 0.3.0 or later.
- The bottom model strip shows, after **Change**:
  - DeepSeek peak/off-peak billing and the time to the next change. This appears only for the DeepSeek provider; peak is 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, shown in your local time. Chinese public holidays, which DeepSeek also bills off-peak, are not shown.
  - Conversation tokens: provider-reported input + output, summed across all turns, including cancelled and failed turns. It is prefixed with `≥` when some turns reported no usage.
- **New chat** returns to the Chat tab, clears errors, notices and transient reasoning, and starts a fresh session. The previous conversation is already saved and appears in History. The previous chat's diagnostic log file is closed, and the new chat logs to a new date-prefixed file in `.nexa\log`.
- With no workspace folder, chat history stays in VS Code global storage.
- Transient provider reasoning is displayed only in the active view; it is not written to history, snapshots or logs.
- No live provider request is made by automated tests. BYOK verification is an explicit manual step and may incur provider costs.

See [the roadmap](DOCS/ROADMAPS/Nexa-Coding-Assistant-Roadmap.md), [logging design](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md), [design coverage inventory](DOCS/DIFFERED/Nexa-Design-Deferred-Items.md), [key-file index](KEY_FILES.md), and [symbol map](CODEMAP.md).
