# OKF knowledge curation/retrieval — Phase 1: prompt and skill alignment (Nexa Harness)

Date: 2026-12-25 (local US Eastern, 00:35 EST). Branch: `okf-initial`.

Roadmap: [OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md](../ROADMAPS/OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md) Phase 1.  
Companion log: `publisher-config-mgmt/docs/20261225_0035_nexa-harness-knowledge-prompt-and-skills.md`.  
Addendum: `nexa-commons/docs/1_DESIGN/knowledge/OKF-Intelligent-Knowledge-Curation-and-Retrieval-Addendum.md`.

## What landed

- Replaced the long duplicated retention/retrieval policy in `publisher-config-mgmt/apps/nexa-harness/templates/prompts/30-knowledge.md` with the compact **Knowledge Intelligence** routing prompt. It names `knowledge-curation`, `knowledge-retrieval` and `project-knowledge-discovery` and tells the agent to load them with the `skill` tool; detailed policy now lives only in the skills. The frontmatter condition is `enabled: knowledge` (implemented in Phase 2).
- Added the addendum §9.2 **Curation policy for discovery** block to `templates/skills/project-knowledge-discovery/SKILL.md`, merged with the existing discovery steps (question-oriented topics, role separation, enrich/revise before create, skip with no durable value, preserve user text/approvals/frontmatter, report receipts/skips/gaps). This run cannot load `knowledge-curation` (its tool set excludes `skill`), so the policy is embedded there.
- Audited the untracked `knowledge-curation` and `knowledge-retrieval` skills against the actual tool contracts (`knowledge_search`, `knowledge_read`, `knowledge_save`, scopes, `expectedRevision`, `reason`, Ask/Plan create-only, disabled capture/retrieval, untrusted Markdown). No rewrites were required; both already had valid frontmatter descriptions.
- Bumped Nexa Harness publisher config `1.6.6` → `1.6.7`, ran `node apps/nexa-harness/publish.mjs --check`, then published. Worker version `56e538e9-a98f-4744-9c8f-d7d2c113a962`; the live namespace serves the new prompt and discovery skill at `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness/`.
- Updated the local live publisher folder `%USERPROFILE%\.nexa\publisher\config` from `1.6.5` to `1.6.7` (copied the staged 1.6.7 files; `version.txt` = `1.6.7`; verified every file hash matches; removed the staged `manifest.json` that does not belong in the synced tree). All three knowledge skills are now present in the live folder.

## Key decisions

- The routing prompt replaces the old policy text instead of appending to it, so there are no competing retention rules.
- The prompt tells the agent to use the `skill` tool **when available** and otherwise apply the same selectivity directly; this keeps it valid if all skills are disabled.
- Only Nexa Harness templates were changed (decided scope). Flex Chat receives the same template files only when its scope is explicitly included later.

## Validation

- `node apps/nexa-harness/publish.mjs --check` in `publisher-config-mgmt`: `manifest covers 20 files, version 1.6.7`; scripts snapshot verified; `check OK`. The prompt and discovery skill were written without a BOM so frontmatter parses.
- `node apps/nexa-harness/publish.mjs`: staged and deployed, `published 1.6.7`; only 3 changed assets uploaded.
- Live folder diff against the staged tree: no differences; `skills/` contains `knowledge-curation`, `knowledge-retrieval`, `project-knowledge-discovery` and the existing skills.

## Manual test steps

1. Reload the rebuilt extension. Check Config › Prompts shows the knowledge prompt with the new `Agent mode with knowledge tools` condition, and Config › Skills lists `Knowledge curation`/`Knowledge retrieval`/`Project Knowledge Discovery` with descriptions (publisher source).
2. In an agent chat, ask a trivial programming question and a project-specific question; observe the agent calling `skill` to list skills (now with descriptions) and loading the matching skill only when useful. Confirm no knowledge save for generic work.
3. Run Build/Sync Project Knowledge and confirm the discovery system prompt contains the discovery skill with the curation policy and does not contain the routing prompt.

## Remaining

- Phase 2 harness gating and skill descriptions: see `20261225_0035_knowledge-prompt-gating-and-skill-descriptions.md`.
- Phase 3 live-model acceptance is deferred to user end-to-end testing (live provider budget consent).

## Documents and indexes

- Updated this dev log set and the Phase 2/3 logs; updated the roadmap status and the deferred inventory.
- No `KEY_FILES.md` or `CODEMAP.md` change for the publisher templates (they live in the other repository).
