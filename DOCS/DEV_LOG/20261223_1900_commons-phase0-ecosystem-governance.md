# NexaCommons extraction Phase 0: ecosystem governance

**Date:** 2026-12-23 19:00 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `20bfa6d` on `development` (pushed).

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 0. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_1858_phase0-ecosystem-governance.md`.

This is the first of four per-phase entries for extraction phases 0–3. See also [Phase 1](20261223_1900_commons-phase1-reuse-existing-apis.md), [Phase 2](20261223_1900_commons-phase2-execution-events.md) and [Phase 3](20261223_1900_commons-phase3-workspace-approvals.md).

## What landed

- **AGENTS.md:** a new "Ecosystem: sibling repositories" section. It lists NexaCommons, Nexa Harness, Flex Chat and Agent Nexus, with their paths, roles and code maps. It also covers:
  - where harness-neutral code belongs;
  - keeping the two `@nexa-commons/sdk` pins on the same SHA;
  - checking commons `CONSUMERS.md` and the other consumers' code maps before changing a wrapped commons API;
  - keeping `packages/runtime` free of VS Code so Agent Nexus can adopt it.
- **Roadmap:** a new "Shared services in NexaCommons" section in [Nexa-Coding-Assistant-Roadmap.md](../ROADMAPS/Nexa-Coding-Assistant-Roadmap.md). It links the extraction roadmap and records that Agent Nexus will replace its current harness with this runtime.
- **Deferred inventory:** [Nexa-Design-Deferred-Items.md](../DIFFERED/Nexa-Design-Deferred-Items.md) points harness-neutral infrastructure to the commons roadmap and deferred list.
- The same ecosystem section was added to Flex Chat's and Agent Nexus's `AGENTS.md`. It is uncommitted in those repositories.
- **In NexaCommons (pushed in `20bfa6d`):**
  - generated `CODEMAP.md` and `CONSUMERS.md` (which consumer imports which subpath and file);
  - `CHANGELOG.md`;
  - the cross-repo change guide;
  - the ecosystem diagram `docs/DIAGRAMS/ecosystem.md`.

## Key decisions

- Commons changes must be additive: new exports or options, with defaults unchanged. Flex Chat and Agent Nexus stay on `37a3ccd` until they choose to bump.
- Each major milestone, slice or phase gets its own dev log in each repository it changes. Indexes (`KEY_FILES.md`, `CODEMAP.md`), affected docs and diagrams are updated in the same change.
- Phase 0 changed no harness code, so `KEY_FILES.md` and `CODEMAP.md` needed no changes in this phase. No harness diagram was affected; the ecosystem diagram lives in commons.

## Validation

- Links: the relative links in `AGENTS.md`, the roadmap and the deferred inventory resolve to existing files in the sibling checkout.
- `prettier --check --end-of-line auto AGENTS.md DOCS/ROADMAPS/Nexa-Coding-Assistant-Roadmap.md DOCS/DIFFERED/Nexa-Design-Deferred-Items.md`: pass.
- Commons `pnpm check` (includes `codemap:check`): pass.

## Manual test

1. Open `AGENTS.md` and follow each sibling repository and code-map link.
2. In NexaCommons run `pnpm consumers`. `CONSUMERS.md` should list the harness imports of `config`, `resources`, `mcp`, `memory`, `transactions`, `execution-events`, `workspace` and `approvals`.

## Remaining

The Flex Chat and Agent Nexus `AGENTS.md` sections are uncommitted pending review.
