# OKF Knowledge Intelligence System
## Deferred capabilities and organic growth roadmap

**Version:** 1.0 • 23 December 2026  
**Status:** Future reference; not authorized as Phase 1 implementation scope  
**Companion:** [OKF Knowledge Intelligence — Core Design](OKF-Knowledge-Intelligence-Core-Design.md)

---

## 1. Purpose and boundary

The core design establishes a local-first, human-readable and agent-friendly knowledge system using OKF Markdown/YAML, scoped user/project repositories, external imports, primary-agent capture, hybrid deterministic/LLM classification and retrieval, evidence, graphical exploration, project evolution history and configuration-centric governance.

This roadmap preserves promising opportunities that should **not** make that first release complex. Implement future capabilities only after real project usage demonstrates clear value. They are deliberately optional, independently configurable and staged; they must not force a new cloud or orchestration architecture.

### Guiding principle

Build a useful living knowledge base before building sophisticated knowledge intelligence infrastructure. Respect user control, keep Markdown authoritative, keep indexes reconstructible, and use established technologies rather than reinvent them.

## 2. Capability map and graduation criteria

| Stage | Theme | Candidates | Readiness signal |
|---|---|---|---|
| Core (already specified) | Working foundation | Two scopes, imports, taxonomy, capture, classifier/router, lexical search, graph, timeline, settings | Pilot proves end-to-end capture, retrieval, correctness and governance |
| Phase 2 | Reliable knowledge evolution | Semantic dedupe, deeper impact analysis, scheduled freshness review, guided promotion, better graph UX | Repeated duplication, stale references, or manual curation burden measured |
| Phase 3 | Advanced retrieval and domain intelligence | Embeddings, hybrid/graph-enhanced RAG, richer ontology, dependency-aware retrieval | Curated queries show recall/relevance plateau with lexical search and links |
| Phase 4 | Assisted knowledge curation and proactive intelligence | Curator agent, research refresh, gap recommendations, evaluation, multi-project lessons | Enough quality evidence, oversight, budgets and replay tests to safely automate |
| Phase 5 | Optional portability and ecosystem | Shared/team bundles, federation, external knowledge marketplace, cross-harness common package | Concrete collaboration or reuse demand justifies security and operational cost |

No stage is a promise that it will be necessary. Individual capabilities can be adopted earlier only if they solve a demonstrated bottleneck and do not compromise core guarantees.

```mermaid
flowchart LR
    A[Core: OKF and working knowledge loop] --> B[Measure real usage]
    B --> C{Where is the bottleneck?}
    C -->|Duplicates / stale facts| D[Phase 2: Curation]
    C -->|Poor lexical recall| E[Phase 3: Hybrid retrieval]
    C -->|Manual work / gaps| F[Phase 4: Assisted intelligence]
    C -->|Collaboration / portability| G[Phase 5: Ecosystem]
    D --> B
    E --> B
    F --> B
    G --> B
```

## 3. Phase 2 — Reliable knowledge evolution

### 3.1 Semantic deduplication and consolidation

**Problem:** As successful capture accumulates, the repository may contain slightly different descriptions of the same rule, decision or reusable pattern. Lexical deduplication is a core starting point but does not resolve semantic variants.

**Proposed design**

- Generate candidate pairs using type/scope, shared evidence, title aliases, lexical similarity and graph proximity; avoid expensive all-pairs comparisons.
- Optionally use a bounded LLM comparison (or semantic index when available) to classify equivalent, subsumed, overlapping, contradictory or distinct concepts.
- Present a merge preview with preserved claim-specific sources, verified facts, dates, revision lineage and backlinks.
- Use canonical concept IDs, supersession and forwarding references; don't silently delete unresolved concepts.
- Distinguish duplicate current facts from valid historical statements, branch variants or configuration-specific rules.
- Preserve user annotations and human-reviewed context; do not replace a reviewed concept with unverified synthesized text automatically.

**Configuration:** enabled, candidate limit, semantic matching threshold, allowed scopes, review policy, maximum model calls/tokens, batch size; cross-scope merge disabled by default. Keep delete/merge review explicit until precision demonstrated.

**Enable when:** human review identifies repeated duplicate concepts or retrieval regularly returns redundant documents. Measure duplicate reduction, false merges, review time and evidence retention. A low false-positive rate is more important than aggressive consolidation.

### 3.2 Freshness and source drift management

Core marks potentially stale concepts after local evidence changes. Extend this to:

- Configured freshness intervals by technology/type/source; stable business concepts and rapidly changing framework docs require different cadences.
- Monitor pinned upstream knowledge bundles for update availability only with opt-in.
- Compare local code and test evidence fingerprints, branch applicability and external source revisions.
- Produce review queue with reason (changed symbol, modified config, new upstream version, deleted dependency, expired freshness).
- Re-verify actual claims through authorized code/test tools; never fabricate a successful check.
- Present old/new source diff, evidence gap and proposed amendments. Escalate contradictions and high-impact controls for manual review.
- Archive historical/deprecated concepts without hiding them from historical questions.

**Configuration:** scheduled/on-demand mode, check frequencies by type, source allowlist, rate limits, network consent, max concurrent jobs, review requirements, retention. Default network refresh off.

**Enable when:** stale claims cause incorrect answers or maintenance becomes burdensome. Measure detection rate, time to review, false staleness and cost.

### 3.3 Richer knowledge impact analysis

Extend the core evidence reverse index into a navigable model of dependencies:

```mermaid
flowchart LR
    A[Domain entity] --> B[Business rule]
    B --> C[Component / API]
    C --> D[Source symbol]
    D --> E[Test case]
    B --> F[Security control]
    F --> E
    G[Enhancement or fix] --> B
    G --> C
```

Given a proposed code change, identify potentially affected concepts, related constraints, tests and historical decisions. Given a revised requirement, identify likely implementation components and tests. Treat results as suggestions unless supported by verified dependency information. A Markdown link does not by itself prove runtime dependency or causation.

Consider leveraging existing AST/symbol indexing, language server references, static analysis or dependency graphs rather than implementing an entire code intelligence engine. Add language-specific adapters only where necessary. Dynamic behavior, reflection, configuration and generated code can limit static analysis; report coverage.

**Configuration:** graph depth/fanout, enabled language adapters, evidence kinds, analysis budget, manual/automatic impact triggers. No unrestricted graph traversal beyond authorized scopes.

**Enable when:** changes frequently invalidate multiple knowledge items or agents miss affected business rules/tests. Evaluate impact recall and false positives against known changes.

### 3.4 Guided promotion and cross-project learning

Core supports explicit review of sanitized generalized lessons. Improve this via:

- Detect candidate patterns that recur across independently authorized project contexts.
- Propose a user-level abstraction with examples scrubbed of confidential details.
- Identify applicability limits (language/framework version, environment).
- Compare against existing user-level knowledge and propose updates rather than duplicates.
- Provide user-visible reason why a recommendation was made without showing inaccessible project details.
- Support explicit user rejection/suppression to avoid repeated unwanted proposals.

**Configuration:** promotion suggestion cadence, minimum evidence, eligible knowledge types, project policy, review mode and exclusion tags. Automatic promotion remains off until privacy tests and user approval establish an appropriate policy.

**Enable when:** developers repeatedly solve similar issues across projects and manual promotion is neglected. Measure successful reuse, confidentiality violations (must be zero), and irrelevant suggestions.

### 3.5 Advanced graph and timeline experience

Build on Phase 1's real explorer:

- Cluster graph by domain, component, project or technology; collapsible hierarchical views, local ego graphs and filtered relation classes.
- Use automatic layout (ELK/Dagre) and graph virtualization/subgraph sampling for large corpora; don't render all nodes simultaneously.
- Knowledge change visualization: added, amended, stale, deprecated, superseded and affected concepts.
- Trace functional capability from requirements → rules → components → code → tests; display gaps clearly.
- Compare project states across revisions and milestones where evidence has actual revision history.
- Generate releasable change summaries from curated timeline events, linked to commits/issues/tests; do not claim a complete changelog if capture was incomplete.
- Provide notification center for broken links, missing evidence, duplicate candidates and review items.

**Configuration:** layouts, graph limits, type colors, edge filters, timeline grouping, milestone granularity, notification thresholds. User preferences persist locally.

## 4. Phase 3 — Advanced retrieval and domain intelligence

### 4.1 Semantic vector retrieval (optional)

Lexical search is excellent for exact terms, symbols and known rules. Embeddings could improve recall for paraphrases or loosely related experiences.

**Design**

- Keep OKF files authoritative; chunk content by concept and meaningful section, retaining claim IDs, provenance and revision.
- Generate embeddings only for opted-in scopes; use local embeddings or an approved BYOK provider, respecting privacy and cost.
- Store vectors in a rebuildable per-scope index. Match embedding model/dimension/version in metadata; reindex only changed concepts, and rebuild on incompatibility.
- Implement authorization before candidate retrieval wherever possible and enforce it again before context assembly. Never allow mixed-index queries to leak unauthorized IDs, snippets, counts or metadata.
- Compare local embedding/search libraries or SQLite vector extensions where supported, rather than adding a full database server immediately.
- Use exact keyword and symbol search in parallel. Embeddings are not necessarily superior for code identifiers or negative constraints.

```mermaid
flowchart TD
    Q[Query and authorized scope] --> L[Lexical search]
    Q --> S[Semantic search]
    L --> M[Rank fusion and deduplication]
    S --> M
    M --> G[Bounded relation expansion]
    G --> R[Optional evidence-aware rerank]
    R --> B[Token-budgeted references and citations]
```

**Configuration:** enabled by scope, provider/model, dimensions implicitly validated, chunk budget, indexing throttle, max candidates, fusion strategy, daily cost/token cap, rebuild trigger and deletion policy. Never silently send local knowledge to an embedding provider.

**Adoption gate:** curated functional, historical and cross-project question set demonstrates meaningful improvement in recall@k and evidence-backed answer quality compared with core lexical retrieval, without unacceptable latency/cost or privacy regression. If not, stay lexical.

### 4.2 Hybrid ranking and GraphRAG

Combine lexical scores, semantic similarity, deterministic type/scope signals, link proximity, freshness and evidence. Use techniques such as reciprocal rank fusion for robust combining of independently ranked lists, then an optional bounded reranker.

Graph-enhanced retrieval should follow typed/evidenced edges from relevant seeds, not infer entire graph semantics from proximity. For example:

- Query pre-upload rules → domain File Upload → business rules → validation service → tests → associated security/audit control.
- Query historical upload memory issue → Issue → Fix → architecture decision → current processing concept → generalized user-level lesson if accessible.

Potentially generate community/domain summaries for very large knowledge graphs only after measuring quality. Keep summaries derived and traceable; invalidate on source changes. Do not substitute summaries for evidence where a specific rule or negative constraint matters.

**Configuration:** seed count, depth, fanout, edge types, ranking weights, max rerank calls, token budget, historical expansion, summary rebuild cadence. Ensure traversal respects scope on every node, not just seeds.

**Adoption gate:** multi-hop questions fail with core search but improve reproducibly with bounded graph expansion; token cost stays within user-approved limits.

### 4.3 Formal domain ontology and advanced relationship modeling

Core already supports practical domain concepts and linked relationships. Do not require RDF/OWL or an ontology server just to ask functional questions.

If the domain warrants richer reasoning:

- Add domain entity schemas, controlled vocabularies, aliases, properties and relationship constraints (e.g. File Upload initiates a Processing Job).
- Define namespaced typed edge registry and validate direction, domain/range and cardinality where useful.
- Support domain-specific business rule schemas and state-transition representations.
- Provide optional export to JSON-LD/RDF or adapters to established ontology tooling if interoperability is requested.
- Evaluate lightweight constraint validation before formal reasoning; do not infer implemented behavior solely from intended ontology.
- Use the ontology for query routing and navigation, not authorization or automatic proof of compliance.

**Configuration:** ontology profile, type/edge registry, validation policy, scope, schema version, export mapping, inference limits. Preserve standard OKF Markdown and extension fields so other consumers can still read the bundle.

**Adoption gate:** domain complexity or integration requirements justify formal schemas and consistency checking; user needs semantic interoperability beyond ordinary linked notes.

### 4.4 Advanced graph storage

Do not adopt Neo4j or another graph DB until a derived adjacency index actually becomes inadequate. Consider query patterns, scale, packaging footprint, concurrent usage, language/runtime compatibility, cost and rebuild time. Any future graph store remains a **derived projection**, sourced from OKF bundles with scoped IDs and version metadata.

A graph database may help large multi-hop queries, advanced path finding or graph analytics. It does not automatically improve factual correctness. Start with local options; evaluate server-based solutions only for explicit collaboration/scale requirements.

## 5. Phase 4 — Assisted knowledge curation and proactive intelligence

### 5.1 Dedicated Knowledge Curator agent

Core uses the primary agent plus deterministic service and occasional bounded model calls. Later, a specialized background agent may help curate a mature corpus.

Responsibilities:

- Identify duplicate or conflicting candidates and propose merges.
- Spot outdated concepts, missing verification or knowledge gaps.
- Suggest appropriate type/scope and related concepts.
- Maintain concise current summaries and propose links.
- Prepare safe external reference refreshes for review.
- Review evolution events for meaningful lessons.

Non-goals: no unmanaged agent loop, no self-granted filesystem/network access, no unrestricted source scanning, no unapproved execution, no self-approval of human reviews or policy changes. Curator operates through the same KIS tool APIs and review system, with minimal scope, bounded budget, cancellation and observable actions. Use a separate small task, not a permanent autonomous daemon unless justified. Do not let a curation event recursively create more curation candidates.

```mermaid
flowchart TD
    E[Maintenance or user trigger] --> Q[Scoped curator mission]
    Q --> S[Read authorized summaries/evidence]
    S --> P[Propose changes and rationale]
    P --> V[Deterministic policy and revision validation]
    V --> R{Review required?}
    R -->|Yes| U[User review inbox]
    R -->|No, authorized low-impact change| C[Commit]
    U -->|Approved| C
    U -->|Rejected| X[Discard / suppress]
    C --> I[Rebuild affected index entries and report]
```

**Configuration:** enabled, manual/scheduled triggers, eligible scopes/types, approved model, context/time/turn/cost budgets, max proposals per run, auto-commit policies, no external tools by default. Pause/resume/abort from UI. All model usage charged to existing governor.

**Enable when:** manual maintenance effort is material and curation proposals show high acceptance, low conflict and evidence preservation on historical replay. Default review for new functionality; phased automation based on measured reliability.

### 5.2 Proactive knowledge gap detection and recommendation

Build a limited feature that tells users/agents:

- There is a business rule documented but no implementation/test evidence.
- A security control changed in code but its documented concept needs review.
- Two functional descriptions disagree about accepted file types.
- A project lacks an ingestion state-transition description.
- An old issue was solved elsewhere and a relevant sanitized pattern exists.
- A recurring retrieval query had no good result; perhaps document the missing concept.

Generate explainable suggestions with detected signals and links. Treat gaps as "not found in indexed evidence", never guaranteed absence across the entire codebase. Suggestions should be optional, prioritized and suppressible. Avoid noisy warnings on every turn.

**Configuration:** enabled suggestion categories, frequency, severity, maximum notifications, user suppression, confidence threshold, review and privacy rules.

### 5.3 Knowledge quality evaluation and adaptive improvement

Create a benchmark corpus that evolves alongside the product:

| Metric | What to measure |
|---|---|
| Capture precision | Accepted durable candidates / reviewed candidates, with sampling |
| Capture coverage | Whether significant decisions, rules, fixes and features from sampled tasks were captured |
| Classification | Type/scope/claim-state agreement against human labels |
| Retrieval | Recall@k, precision, relevance, supported evidence, current vs historical selection |
| Answer faithfulness | Answers supported by available evidence, correct uncertainty and no stale claim presented as current |
| Graph contribution | Improvement on multi-hop questions vs lexical baseline |
| Consolidation safety | Wrong merges, evidence loss, supersession errors |
| Privacy and policy | Zero unauthorized access/promotions and prohibited retention |
| Efficiency | Tokens, latency, P95, cost per useful knowledge reuse, main-thread performance |
| User outcomes | Reduced rework, repeated issue rediscovery, approved suggestion usefulness |

Use offline deterministic fixtures, human labeled examples and opt-in live LLM tests with actual user-authorized providers. Keep eval artifacts isolated from production memory. Comparative experiments can assess router/ranker settings; do not automatically change policy/weights based solely on model-scored outcomes. Show tradeoffs and request approval before enabling costly new features.

### 5.4 Historical knowledge mining

Beyond core active-turn capture, optionally analyze older chat sessions, issue trackers, commit messages and architecture decision records to recover missed decisions and lessons.

This is a particularly useful feature for mature projects, but historical material may contain confidential data, outdated proposals and incorrect agent claims. Use time-bounded scoped selection, source IDs, explicit user approval, deterministic redaction and the normal candidate/review pipeline. Do not reconstruct undocumented motives from changes. Preserve "historically reported" versus verified current state.

**Configuration:** source allowlist, time range, batch size, retention, model budget, excluded content, review mode. Never bulk import raw conversations into OKF.

## 6. Phase 5 — Portability and ecosystem options

### 6.1 Knowledge bundle distribution and trusted catalog

Build a managed catalog of downloadable technology/domain reference bundles: Java, Spring Boot, React Flow, LangGraph, MCP or organization-specific standards. Leverage publisher's existing configuration distribution mechanisms and user-defined source registries.

Future catalog entries can provide version, title/description for progressive disclosure, license, provenance, publisher signature/checksum, compatibility and update channel. Distribution is data only; no auto-execution of scripts included in a bundle. Validate imports and review even when catalog source is reputable.

Support pinned snapshots, optional update checks, safe diff/overlay and rollback. Public knowledge and personal/project knowledge must never be mixed into a shared export without explicit scope review. Default no auto-update/download.

**Adoption gate:** recurring demand for reusable curated knowledge beyond manual imports; clear license and source-maintenance policy.

### 6.2 Team collaboration and optional sync

Repository-owned OKF bundles already permit explicit Git collaboration. Future sync may offer review workflow, conflict resolution, access roles and version history across devices or a team.

- Separate personal private knowledge from shared project knowledge.
- Use explicit ACL, audit history, encryption as appropriate, conflict-aware merges, revocation and deletion policy.
- Preserve stable IDs across replicas, avoid overwriting user annotations.
- Index rebuild local; no mandatory cloud agent compute.
- Review data residency, licensing, permissions, privacy and threat model before adding a remote service.
- Consider Git-backed workflow first; introduce managed sync only for specific user needs.

**Configuration:** sync disabled by default, endpoint/account, approved scopes, read/write permissions, schedule, offline behavior, encryption/credentials via existing secure manager, conflict policy, audit and deletion retention.

### 6.3 Cross-harness reuse / NexaCommons option

The user's harness applications can have separate orchestration implementations. A small independent knowledge SDK/service could later become a reusable capability in NexaCommons or its own package if two or more products demonstrably need the same storage/capture/retrieval functionality.

Candidate shared boundaries: OKF codec, bundle registry, file store, taxonomy schemas, policy gates, import, indexing and retrieval contracts. Keep application-specific events, domain instructions, authentication, sandboxing, model orchestration and UI in each product's adapter.

Do not abstract DeepSeek Harness, LangChain or any other harness into one orchestrator. Do not create a new platform or shared agent core in the name of knowledge reuse. Start with clean seams inside each app. If extraction is warranted, define version compatibility, tests and ownership; avoid coupling releases.

### 6.4 Optional agent interoperability

If an external agent wants knowledge access, expose scoped, authorized read/search and carefully governed capture interfaces (e.g. an MCP server using existing infrastructure), instead of raw filesystem mounts. Maintain service-side authorization, schema validation, limits, source attribution, audit and no unapproved writes. Tool discovery remains progressive, not bulk-loading dozens of schemas.

Remote peers or federated search increase attack surface, privacy exposure and latency. Require explicit justification and threat modeling; never automatically federate private user/project knowledge.

## 7. Storage and model evolution safeguards

Future capabilities must preserve:

1. OKF Markdown/YAML remains authoritative; vectors, graph stores, search/analysis projections are rebuildable.
2. Stable IDs survive moves and index rebuilds. Preserve unknown OKF fields and original upstream metadata.
3. Current knowledge and historical events remain distinguishable. Model output is not proof.
4. Every classifier/ranker/curator action respects existing scope, evidence, privacy, user consent, token/spend/time budgets and permissions.
5. Model/provider upgrades are opt-in/configured and use only allowed providers. Embedding model changes trigger a scoped rebuild, not silent incompatible vectors.
6. Configuration follows the same publisher/user/approved project/session precedence; new features disabled by default until approved and tested. Security invariants cannot be overridden by imported bundles or project config.
7. No external synchronization, automatic promotion, arbitrary script execution or unreviewed high-impact verification as a side effect of adding intelligence.
8. Design each advanced projection so it can be removed without losing authoritative concepts.

## 8. Future configuration extensions (illustrative only)

Do not add unused settings in the core implementation. Introduce schema entries only when the corresponding feature exists. These names serve as a planning example consistent with the core settings system.

```json
{
  "semanticSearch": {
    "enabled": false,
    "model": "user-approved",
    "allowedScopes": [],
    "maxCandidates": 40,
    "indexChangedOnly": true
  },
  "graphRetrieval": {
    "enhancedEnabled": false,
    "maxDepth": 2,
    "maxNodes": 50,
    "allowLlmRerank": false
  },
  "curation": {
    "enabled": false,
    "mode": "manual",
    "requireReview": true,
    "maxProposalsPerRun": 10,
    "maxLlmCallsPerRun": 3,
    "maxRunMs": 60000
  },
  "externalRefresh": {
    "enabled": false,
    "approvedSourceIds": [],
    "reviewRequired": true
  },
  "sync": {
    "enabled": false,
    "approvedScopes": []
  }
}
```

Exact budgets and thresholds must be set using profiling and evaluation. Never assume wider graph depth, more context, more models or more frequent background tasks improve results.

## 9. Decision checklist before implementing any deferred feature

- What observed user problem or benchmark gap does it solve?
- Can core deterministic rules, progressive discovery, Markdown links or lexical indexing solve it more simply?
- Is there an existing mature library or existing harness feature we can reuse?
- What is the incremental footprint, maintenance effort, token cost, startup time and runtime latency?
- Does it introduce a new model provider, external service, persistence/indexing system or attack surface?
- What data may cross scopes or leave the machine, and has the user approved it?
- How does the user understand, control, disable and revert it through config?
- How do we preserve evidence, provenance and historical accuracy?
- What tests and evaluation criteria prove it is an improvement?
- Can it be removed without losing OKF knowledge?

## 10. Recommended order of future investment

After the core pilot, prioritize **correctness and freshness** before advanced retrieval, and **retrieval quality** before autonomous curation. Only add federation or major shared-platform infrastructure to satisfy real collaboration or reuse demand.

First, observe a few genuine project lifecycles. Determine whether knowledge capture helps the agent recall a previous bug, understand a business rule, trace security controls to code, or explain how the application evolved. Those outcomes are more valuable than building an elaborate graph or an autonomous swarm for its own sake.

The core and this roadmap together define a long-term direction: an inspectable, evidence-backed, interconnected personal and project knowledge system that grows with the developer's work, stays under user control, and helps future agent sessions build on prior knowledge rather than continually rediscover it.
