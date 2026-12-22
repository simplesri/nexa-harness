# Nexa Harness

Nexa Harness is a Windows-first VS Code coding-assistant extension with an application-independent TypeScript runtime, a host-owned conversation session, and React webviews for the sidebar and editor area.

## Current implementation

The Phase 0–2 foundation includes publisher/user configuration resolution, a host-owned SQLite chat session, LangChain streaming adapters, provider/model settings, SecretStorage credentials, shared sidebar/editor state, a metadata allowlist seam, and a deterministic lifecycle evaluator. Phase 3 adds a History screen for project-scoped conversations and prompts, earlier-message paging, file-reference navigation, settings search and a read-only effective-configuration view. Phase 4 adds synchronized Ask/Plan prompt profiles, user-selected bounded workspace-file attachments, and confirmed create-only file generation from assistant responses or fenced sample-code blocks. MCP, skills, model-invoked tools, autonomous editing, cloud observability, memory providers, Supervisor/Advisor surfaces, and voice remain future work.

Publisher configuration is a hard first-install prerequisite. The `nexa-harness` namespace is authored in `publisher-config-mgmt\apps\nexa-harness` (`templates\app-config\app-config.json` and `templates\prompts\assistant.md`). Publish a change by bumping its `version.txt` and running `publish.bat`; it is served from `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness/`. Existing valid cached configuration can be used offline.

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

To exercise the extension manually, open this repository in VS Code and press **F5** to start an Extension Development Host (the workspace launch configuration builds the extension first). Configure and publish the `nexa-harness` publisher namespace first, then use **Nexa: Set Provider API Key**. The key is stored in VS Code SecretStorage; do not add it to publisher or user configuration files.

Phase 4 F5 checks: choose **Ask** and **Plan** in either chat view and verify the mode stays synchronized in the other; use the paperclip (**Attach workspace file**) button to select a small project file and confirm its content is appended to the shared draft; ask for a Mermaid diagram and a fenced code sample; after the response is saved, use the matching **Create … file** action, enter a root-level `.mmd` or source filename, and inspect the modal before approving. Cancel once and verify no file is created; approve a new name and verify it opens in the editor. Try an existing name and an unsafe extension/path and verify creation is refused without changing any existing file. The file picker and generated-file actions require a trusted workspace. Attachments are included in the user message/history and sent to the configured model when submitted.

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
- **Settings** includes a search box, **Open VS Code settings** and a read-only **Effective configuration** panel. API keys are never shown.
- **Ask/Plan** modes are prompt profiles, not autonomous agents. **Agent** mode is planned for roadmap Phase 5 with permissions and approvals. In a trusted workspace, the paperclip (**Attach workspace file**) button reads one user-selected file (maximum 128 KiB) and appends it to the shared draft as untrusted context. Submitting that draft sends the attached content to the selected provider and stores it in conversation history.
- **Create … file** actions appear on saved assistant messages. They create only a new file directly in the project root, with a supported text extension and a 1 MiB size limit. The host asks for a filename and modal confirmation, refuses path separators and existing targets, and opens a successful file in the editor. No existing file is modified; there are no model-invoked workspace tools, subdirectory creation, rename or delete actions yet.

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

- User configuration: `%USERPROFILE%\\.nexa\\configs\\apps\\nexa-harness\\user`.
- Providers and models come from the publisher: DeepSeek, OpenAI, Anthropic, Google, xAI (Grok), Moonshot (Kimi) and a Custom OpenAI-compatible endpoint. Every provider except DeepSeek uses the built-in OpenAI-compatible adapter at its publisher-defined HTTPS endpoint. Each provider needs its own API key (**Set API key** in Settings).
- The Model dropdown lists the publisher's `models/recommended-models.json` suggestions by display name, plus models found with **Refresh models**. To add or hide suggestions, put a `user\\models\\recommended-models.json` with the same shape in the user folder; an entry with `"hidden": true` removes a suggestion. An optional `contextWindowTokens` (integer, 1,024–100,000,000) declares a model's context window. Catalogs that use this field require extension 0.3.0 or later.
- The bottom model strip shows, after **Change**:
  - DeepSeek peak/off-peak billing and the time to the next change. This appears only for the DeepSeek provider; peak is 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, shown in your local time. Chinese public holidays, which DeepSeek also bills off-peak, are not shown.
  - Conversation tokens: provider-reported input + output, summed across all turns, including cancelled and failed turns. It is prefixed with `≥` when some turns reported no usage.
- **New chat** returns to the Chat tab, clears errors, notices and transient reasoning, and starts a fresh session. The previous conversation is already saved and appears in History. The previous chat's diagnostic log file is closed, and the new chat logs to a new date-prefixed file in `.nexa\log`.
- With no workspace folder, chat history stays in VS Code global storage.
- Transient provider reasoning is displayed only in the active view; it is not written to history, snapshots or logs.
- No live provider request is made by automated tests. BYOK verification is an explicit manual step and may incur provider costs.

See [the roadmap](DOCS/ROADMAPS/Nexa-Coding-Assistant-Roadmap.md), [logging design](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md), [design coverage inventory](DOCS/DIFFERED/Nexa-Design-Deferred-Items.md), [key-file index](KEY_FILES.md), and [symbol map](CODEMAP.md).
