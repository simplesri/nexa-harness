# OKF knowledge — Phase 0 contracts and Phase 1 core (commons)

Date: 2026-12-24 (local US Eastern, 00:58 EST). Branch: `okf-initial` (all three repos).

Companion logs in `nexa-commons`:
- `docs/3_DEV_LOG/20261224_0050_okf-phase0-contracts.md`
- `docs/3_DEV_LOG/20261224_0056_okf-phase1-knowledge-core.md`

## What landed

- **Roadmap approved** with all ten decisions resolved (`DOCS/ROADMAPS/OKF-Knowledge-Implementation-Roadmap.md`): commons-first placement; roots `%USERPROFILE%\.nexa\knowledge` (harness) and `%USERPROFILE%\.flex-chat\knowledge` (Flex Chat); user scope for every trusted workspace; existing permission cells with Ask/Plan create-vs-update split; events defined in commons and re-exported in the harness registry; publisher templates + Cloudflare publish; shell-out search engine; required Phase 5 graph UI with shared data helpers.
- **Design amended** (`DOCS/DESIGN/KNOWLEDGE/OKF-Knowledge-Simplified-Design.md`): §2 now describes the shared commons module with thin consumer adapters; §3 records the decided storage-root convention.
- **Phase 1 core shipped in `nexa-commons`** as `@nexa-commons/sdk/knowledge` (`src/knowledge/`), commit `25c998d`: OKF codec, path containment, `KnowledgeService` (`search`/`read`/`save` with revision CAS, per-file write lock, atomic rename, symlink refusal), pluggable search-engine interface with a Node-walk implementation, config resolver, telemetry allowlist contract, prompt fragment, and 11 tests.
- Phase 0 contract capture lives in `nexa-commons/docs/1_DESIGN/OKF-v0.3-subset.md` (upstream OKF SPEC not fetched; flagged for re-check).

## Not done yet (Phases 2-4)

Harness tool registration (`agentTools.ts`, `toolCatalog.ts`), system-prompt/publisher-template wiring, `knowledge.*` events in `packages/runtime/src/observability/events.ts`, Supervisor metrics, commons pin bump, shell-out search engines and the Flex Chat adapter. No consumer code was changed in this slice.

## Validation

- `nexa-commons`: `pnpm build` exit 0; `node --test dist/knowledge/knowledge.test.js` **11 pass, 0 fail**; `pnpm check` typecheck + codemap green (one unrelated `storage/shards.test.js` EPERM flake, passed on rerun; recorded in commons `troubleshooting-history.md`).
- `nexa-harness`: docs-only change; no code touched.

## Indexes/docs updated

This repo: design doc amended; this dev log. Commons: `CODEMAP.md`, `KEY_FILES.md`, `CHANGELOG.md`, `PRODUCT-INVENTORY.md` (NC-17), `troubleshooting-history.md`, `docs/1_DESIGN/OKF-v0.3-subset.md`, `docs/3_DEV_LOG/*`.
