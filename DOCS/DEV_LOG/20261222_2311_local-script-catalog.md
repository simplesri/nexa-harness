# Local Script Toolbox: catalog and discovery

December 22, 2026, 23:11 EST (UTC-05:00)

## What landed

- The [toolbox delivery roadmap](../DESIGN/TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) separates metadata, authenticated publisher releases, Windows isolation and initial execution, and catalog expansion.
- The runtime validates a bounded JavaScript-only catalog (including stable IDs, scalar parameter schemas and declared file inputs). Discovery ranks keywords deterministically, filters using caller-supplied admission, and returns whole descriptors within a 4 KiB UTF-8 envelope.
- This is a pure runtime boundary. There is no host integration to instrument yet, no publisher download of script bytes, no tool registration, and no execution. Ordinary chat and the existing terminal tool are unchanged.

## Decisions and prerequisites

- The target is reviewed publisher JavaScript without a new host release. Evaluation and activation of Windows isolation remain in product Phase 11; the existing terminal runner is not a sandbox.
- The currently pinned NexaCommons folder sync validates download SHA-256 digests against manifest entries. The digest check is not independent publisher authentication, and its locked-directory fallback copies onto the live tree. Neither is sufficient to activate executable bytes. Slice B needs a publisher signing owner and trusted-key/revocation policy, plus a script activation boundary that preserves the last verified snapshot across failed updates.
- The initial execution slice is limited to file size, word count and line count. Directory inventory, content-bearing results and optional runtimes or wrappers require follow-up review.

## Verification

- `pnpm --filter @nexa-harness/runtime test`: 8 files, 48 tests passed, including 3 catalog/discovery tests.
- `pnpm --filter @nexa-harness/runtime build`: TypeScript compilation passed.
- `pnpm typecheck`: runtime, extension and webview passed.
- ESLint and Prettier checks of the two new TypeScript files and runtime barrel passed.

To retest manually, run `pnpm --filter @nexa-harness/runtime test localScripts.test.ts`. No UI or sandbox validation applies to this slice. For a host smoke check, launch the extension in a trusted project and confirm Agent mode retains its existing tool set without `search_scripts` or `run_script`. That host check was not run for this metadata-only slice.
