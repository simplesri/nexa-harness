# Token efficiency: command output head+tail, PowerShell shell and command prefs

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`
**Follow-up to:** [Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md](../ROADMAPS/Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md)

## What landed

- **PowerShell shell.** The `run_command` tool now runs `powershell.exe -NoProfile
  -NonInteractive -Command` (sh elsewhere) instead of `cmd.exe` via `shell: true`. This removes the
  guidance/tool mismatch (the system prompt already told the model "PowerShell") and matches Flex
  Chat. The change is in NexaCommons `runShellCommand` (see its
  `20261225_1030_command-head-tail-and-powershell.md`); the harness pins it.
- **Command output head+tail.** `run_command` output keeps its head and tail instead of head-only
  truncation, so build/test summaries (at the end) survive.
- **Three new `context` preferences**, wired into the command path: `commandHeadChars`
  (100–500,000, default 48,000), `commandTailChars` (0–500,000, default 16,000),
  `commandTimeoutSeconds` (5–600, default 120).
- **System prompt** now says `Shell: PowerShell` (was `cmd.exe` with a "for PowerShell run
  powershell…" note), consistent with the tool.

## Decisions

- Shell choice is code (not config): the live measurement showed no speed difference between
  cmd/PowerShell/pwsh/git-bash, so consistency with the guidance and Flex Chat — and PowerShell's
  far greater capability — decided it, matching Flex Chat's own hardcoded `platformShell()`.
- The head/tail *split* and the timeout are config (publisher default → user override, user wins),
  via the existing `HARNESS_PREFERENCE_DESCRIPTORS` seam.

## Files changed

- `apps/vscode-extension/src/systemPrompt.ts` + `systemPrompt.test.ts` — PowerShell wording.
- `apps/vscode-extension/src/chatHost.ts` — pass head/tail/timeout into `runShellCommand`.
- `apps/vscode-extension/src/commandRunner.test.ts` — PowerShell env-var expansion in the canary.
- `packages/runtime/src/harnessSettings.ts` — three command preferences + resolution.
- `packages/runtime/package.json`, `apps/vscode-extension/package.json`, `pnpm-lock.yaml` — pin
  `@nexa-commons/sdk` to `df334d57f24971afd28c171295c0cd3db9712088`.
- `CODEMAP.md`, `KEY_FILES.md` — updated.

## Validation

- `pnpm --filter @nexa-harness/runtime typecheck` / `test` — clean; 85 passed.
- `pnpm --filter @nexa-harness/vscode-extension typecheck` / `test` — clean; 122 passed (the
  `knowledgeService` search test flaked once under a parallel full run — a pre-existing shell-engine
  timing flake — and passed on re-run and in isolation; unrelated to this change, which does not
  touch the knowledge search's own `spawn`).
- `pnpm --filter @nexa-harness/runtime build` and `--filter @nexa-harness/vscode-extension build`
  (bundle load check) — clean.
- `pnpm lint` — clean.

## Remaining

- Flex Chat hard-stop (not just nudge) on the 3rd identical read/command; "green check ends the
  verification loop" prompt signal (byte-stable prompt, needs sign-off).
