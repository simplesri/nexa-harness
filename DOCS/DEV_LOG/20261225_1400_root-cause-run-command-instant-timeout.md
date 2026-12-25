# Root cause: every `run_command` was killed instantly (missing preference descriptors)

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`
**Trigger:** 34-step Nexa run that concluded it "could not reach" the nexa-harness repo.

## Evidence (session `d977b81b…`, log `2026-12-25T17-40-42.263Z…`)

- 55 tool calls: 29 `search_text`, 13 `read_file`, 7 `list_directory`, **6 `run_command`**.
- **Every** `run_command` failed with `shellExitCode: 1`, `shellTimedOut: 1`, `resultChars: 35`
  and the **identical `resultHash: 174bbf77037e3884`** — impossible for six different commands
  unless they all produced the same stub message: `Command timed out and was stopped.\n` (34 + 1).
- The workspace root was `sri-vs-ext-dsh-local` (Flex Chat), while the prompt asked about
  `C:\SRI\DEV\PROJECTS\nexa-harness`. File tools are contained to the workspace root, so the
  model tried `run_command` to reach the sibling folder — and every attempt died instantly.

## Root cause

`context.commandHeadChars`, `context.commandTailChars` and `context.commandTimeoutSeconds` were
added to `HARNESS_PREFERENCE_KEYS`, the `EffectiveHarnessSettings` type and the resolver, **but no
descriptors were added to `HARNESS_PREFERENCE_DESCRIPTORS`** (an earlier same-file batch edit was
silently dropped).

`resolveHarnessSettings` builds its value map from the descriptors, so those three keys resolved to
`undefined`. In `chatHost`:

```ts
timeoutMs: settings.context.commandTimeoutSeconds * 1_000, // undefined * 1000 = NaN
```

`setTimeout(fn, NaN)` fires in ~0 ms → `runProcess` killed the process tree immediately → exit code
1, `timedOut: true`, empty output. Every command "timed out" in less than a second, which is why the
observed step durations were 9–15 s (model latency only) and the identical 35-char result repeated.

## Fix

- Added the three descriptors to `HARNESS_PREFERENCE_DESCRIPTORS`:
  `commandHeadChars` (100–500,000, default 48,000), `commandTailChars` (0–500,000, default 16,000),
  `commandTimeoutSeconds` (5–600, default 120). They now also appear in Config → Context and in the
  publisher/user config schemas.
- Added a regression test asserting **every** key in `HARNESS_PREFERENCE_KEYS` has a descriptor
  and resolves to a defined value, and that every numeric setting is finite — so a missing
  descriptor fails CI instead of producing `NaN` at runtime.
- Narrowed the code-owned Agent profile line from "never use run_command to search, list or read
  files" to "…inside the project", so it no longer reads as a ban on reaching outside the workspace
  (the publisher template `05-context-policy.md` still has the old line; update there separately).

## Verification

- `resolveHarnessSettings({}, {}).context` now resolves `commandTimeoutSeconds: 120`,
  `commandHeadChars: 48000`, `commandTailChars: 16000`.
- End-to-end probe with the resolved values and `cwd = sri-vs-ext-dsh-local`:
  `echo hello` → exit 0 in 559 ms; a `Get-ChildItem` against
  `C:\SRI\DEV\PROJECTS\nexa-harness\apps\webview\src` → exit 0 in 660 ms (previous behaviour: all
  timed out instantly).
- runtime: 90 tests pass (incl. the new guard); extension: 124 tests pass; typecheck, lint and build
  clean.

## Note on the 34-step run

Together with the missing shell, the run was long because (a) the prompt targeted a repo that was
not the workspace root, (b) the file tools are contained to the workspace, and (c) the shell — the
documented escape hatch — was broken. The user can also now set the project folder with
**Nexa: Select Project Folder** (`nexa.selectProjectRoot`), which makes the file tools operate on
that repo directly. `budget.maxAgentSteps` in this project's user settings is 200, so the loop did
not cap at 24; the new progress governor (previous commit) now caps such loops.
