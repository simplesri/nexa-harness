# Knowledge tab: choose the project source folder and show source/destination

**Date:** 2026-12-25 (EST)
**Branch:** `knowledge-hardening`

## Why

The Knowledge tab always analysed and stored project knowledge for the active
VS Code project folder, and it never told the user where that was. A user could not point
project knowledge at another code folder (for example a sibling repository) or see where
the OKF notes were read from and written to.

## What landed (Nexa Harness)

### Source folder selection
- **New store** `apps/vscode-extension/src/knowledgeSource.ts`: `KnowledgeSourceStore` keeps
  the chosen source folder per project in the user zone
  (`%USERPROFILE%\.nexa\user\<project-id>\config\knowledge\source.json`), backed by
  `JsonStateFile`/`atomicWrite`. Only absolute paths are accepted; an invalid value is rejected
  without changing the saved value. Absent means "use the active project folder".
- **Service scoping** (`knowledgeService.ts`): the Knowledge tab's project scope
  (`list`, `searchForUi`, `readForUi`, `saveForUi`, `absolutePathFor`) now resolves against
  the *chosen source folder's* project id (`uiProjectId()`), and `uiDestinationDirectory()`
  returns `<root>\projects\<id>`. The agent's own knowledge tools (`knowledge_search/read/save`)
  still use the active project's id.
- **Discovery** (`knowledgeDiscovery.ts`): a run scans and saves against
  `#resolveSourceRoot(active project)` — the chosen source folder when set (validated as a real
  folder; a stale selection is reported, not silently replaced), else the active project.
  The agent workspace, the system prompt `workspaceRoot`, the discovery knowledge service, and the
  knowledge project id all use that root; the continuation checkpoint and session history stay
  under the active project folder so "continue" resumes the same run.
- **Chat host** (`chatHost.ts`): new message handlers `knowledge.sourceRoot.status`,
  `knowledge.sourceRoot.select` (folder picker via `showOpenDialog`, canonicalised through
  `realpath`, rejected while a discovery run is active or the workspace is untrusted) and
  `knowledge.sourceRoot.clear`. The source root is reloaded on configuration init and on
  project change. `knowledge.sourceRoot.state` carries `sourceRoot`, `defaultRoot`,
  `destinationRoot`, `projectId`, `isDefault`, `available` — to the local webview only; paths
  are never logged.

### Protocol (`packages/runtime/src/protocol.ts`)
- `MAX_KNOWLEDGE_SOURCE_PATH_CHARS`, `knowledgeSourceRootStateSchema` /
  `KnowledgeSourceRootState`, webview messages `knowledge.sourceRoot.status|select|clear`, host
  event `knowledge.sourceRoot.state`.

### Knowledge tab UI (`apps/webview/src/KnowledgePanel.tsx`, `styles.css`)
- Project scope now shows a **Source (code base)** line and a **Destination (project knowledge)**
  line (both paths), a **Choose source folder…** button, and — when a non-default folder is
  chosen — **Use active project folder**. Controls are disabled while a discovery run is active.
  A sentence explains that lists, searches and builds use the chosen source folder.

## Validation

- `pnpm --filter @nexa-harness/runtime typecheck` / `test` — clean (90 passed).
- `pnpm --filter @nexa-harness/vscode-extension typecheck` / `test` — clean (127 passed; the
  commandRunner timeout test is a pre-existing timing flake and passed in isolation, 3/3).
  New tests: `knowledgeSource.test.ts` (valid paths, persistence, clear, invalid rejection) and a
  `knowledgeService.test.ts` case proving UI scope follows the chosen source folder while the
  agent's tools stay on the active project.
- `pnpm --filter @nexa-harness/webview typecheck` / `build` — clean; extension bundle load check
  passed; `pnpm lint` clean.

## Remaining

- Flex Chat parity (chosen source folder + destination display, then the project knowledge
  discovery runner and Build/Sync button) is the next step on this branch.
- Optional follow-up: loading/reading the destination folder help text in the full view header
  and surfacing the source folder in the discovery dialog summary.
