# Publisher sync and project configuration

Nexa Harness shares the Flex Chat profile layout and publisher installer through
NexaCommons. The active project determines the user config zone and its prompt
and tool stores. No-folder windows retain Config Sync but cannot save
preferences. No old preferences are imported. The existing verified script
fetch and cache remain independent of the regular manifest.

`pnpm typecheck`, `pnpm lint`, `pnpm test` (196 tests) and `pnpm build` passed,
including user precedence, same-named project isolation and refusing
no-project writes. The combined check stopped on unrelated formatting warnings.

To verify manually, start an Extension Development Host, Sync from Config,
change a setting in one project, and select another checkout with the same
basename. Confirm the new project sees publisher defaults, then switch back
and confirm the saved override returns. In an empty window confirm Sync remains
available but editing does not save to a global fallback file.
