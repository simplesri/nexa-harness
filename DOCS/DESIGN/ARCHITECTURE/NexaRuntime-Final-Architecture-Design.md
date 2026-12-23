# NexaRuntime — Final Architecture and Product Design

**A configurable, open, local-first agentic application foundation built on the LangChain ecosystem**

**Status:** Consolidated reference architecture for implementation; independent repository decision confirmed  
**Revision:** 1.1 — Independent runtime, selective reuse and complementary harness patterns  
**Design baseline:** December 21, 2026  
**Primary consumer:** Agent Nexus  
**Potential consumers:** Flex-Chat (future and optional), research assistants, domain-specific agent applications  
**Implementation:** New independent TypeScript / Node.js project, with selective reuse; consuming applications remain responsible for product UX and domain orchestration

> **Purpose:** Turn the strongest, useful features of the LangChain ecosystem and complementary open-source projects into a coherent, efficient, productive and user-friendly runtime. Do not build another competing harness, require a collection of infrastructure services, or introduce a generic adapter layer for unrelated agent frameworks.
>
> This document is the target design, not a timetable or feature backlog. Components are organized around stable responsibilities and contracts so they can be implemented incrementally without needing to redesign the entire platform.

---

## Reader guide

This is one consolidated target design, not a roadmap. The previous design's core requirements, native feature coverage, configuration, governance, storage, context, memory, capability, quality, UX, acceptance and compatibility sections are retained. Revision 1.1 resolves the repository decision in favor of a new independent project and adds the selected complementary harness patterns to the responsible subsystems. It does not require migrating Flex-Chat, importing Agent Nexus, or using NexaCommons as the base repository.

| Sections | Focus |
|---|---|
| 1–2 | Principles, independent runtime architecture and layer/component maps |
| 3–4 | Configuration, profile composition, native execution, lifecycle and external integration boundary |
| 5–8 | Models, budgets, context efficiency, memory, knowledge and evidence |
| 9–11 | MCP, tools, skills, multimodal, security, versioned artifacts, persistence, history and events |
| 12–13 | Supervisor, evaluations, advisory improvement, user experience |
| 14–15 | Complementary products, cross-harness feature adoption and native feature coverage |
| 16–18 | Acceptance, selective code reuse, repo ownership and decisions |
| 19 | References, implementation verification |

**Diagram convention:** overview diagrams show conceptual ownership/dependencies; detailed flow and interaction diagrams illustrate data and control paths, not a mandate for microservices. Solid arrows depict primary calls or data flows, dotted arrows depict optional integration or controlled feedback, and named boundaries distinguish the local runtime from independently executing external agents. All diagram sources use Mermaid so they remain editable in Markdown. Diagrams are complementary views of the same design, not additional independent architectures.

**Diagram index (25 views):**

| View | Sections |
|---|---|
| Independent repository and reuse | 1.4, 17.0 |
| Simple architecture, detailed layers and end-to-end sequence | 2 |
| Configuration resolution and component lifecycle | 3.1–3.2 |
| Agent Nexus graph and run state | 4.3, 4.5 |
| Resource ledger | 5.2 |
| Context assembly and background compaction | 6, 6.3 |
| Memory observation, recall and lifecycle | 7.4–7.5 |
| Retrieval, indexing and evidence | 8 |
| Capability catalog, MCP discovery and live media | 9 |
| Policy and authorization | 10 |
| Data ownership, artifact versioning, event projections | 11 |
| Evaluation and improvement loop | 12 |
| User controls and runtime interaction | 13 |
| External independent agents and interoperable calls | 14.5 |

---

## 1. Executive design decision

NexaRuntime is a **LangChain-native runtime foundation plus selective agentic services**. LangChain supplies models, tools, messages, structured outputs, runnable composition and agent middleware. LangGraph supplies graph execution, state, checkpoints, interrupts and concurrency primitives. Deep Agents supplies reusable advanced agent capabilities where appropriate. LangSmith is an optional engineering/operations integration, never a mandatory production service.

The platform is deliberately open to independently evolving, best-of-breed components: a file-based or Mem0 memory strategy, embedded or remote retrieval systems, OpenTelemetry exporters, alternative sandbox implementations, open protocols and provider SDKs for modalities not covered sufficiently by LangChain. Being open does not mean abstracting the LangChain harness itself.

**The design test for a new capability:** Does it improve task completion, reliability, resource efficiency, trust, extensibility or user experience? If not, do not adopt it simply because a framework offers it.

### 1.1 Product objectives and design rules

| ID | Objective | Design rule |
|---|---|---|
| O1 | Productive agents | Optimize for useful verified outcomes, not maximum agent calls or feature count. |
| O2 | Simple for users | Installation and useful default profiles must work without an external service stack or a mandatory telemetry account. |
| O3 | Efficient | Treat context, tokens, cost, time, concurrency and storage as independently governed resources. |
| O4 | Configurable by files | Versioned declarative files control supported instances, prompts, skills, policies and strategies; code adds new behavior. |
| O5 | Open source | Keep core runtime and contracts usable with open-source/self-hostable dependencies; inspect actual licenses and redistribution terms. |
| O6 | Local-first and BYOK | Local history, storage and orchestration by default. Users choose model endpoints, including local options; cloud inference still sends the required input to that endpoint. |
| O7 | Composable | Use native LangChain and LangGraph composition; extend genuine variabilities only. |
| O8 | Persistent | History, graph state, artifacts, memory, telemetry, experiments and configuration versions have explicit ownership and lifecycle. |
| O9 | Trustworthy | Authorization, isolation, provenance, bounded execution, auditability and user controls are fundamental. |
| O10 | Improves over time | Collect useful evidence, evaluate, recommend and validate improvements before promotion. |
| O11 | Application-independent | No Council, workflow-builder UI, research product or VS Code concepts in the shared runtime. |
| O12 | Maintainable | Favor existing SDKs, minimal dependencies, typed contracts, testability and a small public API. |

**Additional agreed principles**

- **One execution foundation, open capability ecosystem.** LangChain, LangGraph and Deep Agents remain the sole native execution family. Borrow good architectural ideas from Google ADK, DeepSeek Harness, Mastra, OpenCode, AWS Strands and other projects; integrate a specialized OSS package only if its independent boundary and value are real. Independently deployed agents can collaborate via MCP/A2A without becoming an alternative internal harness.
- **Greenfield architecture, selective reuse of proven implementations.** Create the runtime in its own repository from inception. Evaluate the already-extracted NexaCommons and existing Flex-Chat/Agent Nexus code and tests for fit; reuse by a narrowly versioned dependency, extraction/adaptation with provenance, or native replacement. Do not establish a new mandatory shared core or clone an application tree.
- **No feature-count target or preset percentage of custom/native code.** Prefer the least complex implementation that passes the acceptance gates. Extra dependencies, model calls, memory strategies and plugins must earn their place on measured quality, efficiency, reliability or usability.

### 1.2 Non-goals

- A universal harness adapter for DeepSeek Harness, Google ADK, LangGraph, Microsoft frameworks or every emerging framework.
- A custom equivalent of the native LangChain agent loop, message format, Runnable protocol, graph scheduler, Channel/Reducer, checkpoint serialization or Deep Agents skill loader.
- A centralized cloud compute platform, mandatory LangSmith account, hosted API gateway or mandatory vector database.
- An application domain platform, workflow-builder UI, Council scheduler or VS Code extension inside the runtime.
- Rebuilding a full LangSmith, Langfuse, Phoenix, Promptfoo, Mem0 or terminal coding-agent product.
- Arbitrary executable plugins downloaded through configuration. The [Local Script Toolbox](../TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) is a narrow exception for separately signed, reviewed publisher JavaScript. On Windows it currently runs under the Node permission model with explicit approval, not OS isolation; network blocking and isolation are [deferred](../../DIFFERED/Local-Script-Toolbox-Deferred.md). Configuration does not install plugins or grant permissions.
- Self-modifying production executable logic, self-granted permissions, or unreviewed promotion of generated skills/configuration.
- Migrating Flex-Chat away from DeepSeek Harness as a prerequisite.

- Starting from an existing Flex-Chat, Agent Nexus, DeepSeek Harness or NexaCommons application repository and carrying forward its assumptions.
- Making every component replaceable: model/provider, retrieval, memory, sandbox, evaluation and exporter variability is useful; interchangeable internal agent loop and workflow engines are not.

### 1.3 Architectural decision rule

1. Use the native feature as-is if it fits.
2. Configure it declaratively if possible.
3. Extend it via supported middleware, Store, checkpointer, backend, tool or native Runnable interfaces.
4. Use a mature external library if it solves a distinct requirement better.
5. Write custom logic only for missing product policy, integration glue or differentiation.
6. Prove the benefit through an experiment when the extra dependency or complexity is material.

This means **native coupling is acceptable; accidental coupling is not**. A shared component can explicitly depend on LangChain types. It must not hard-code an Agent Nexus screen, workflow or application table.


### 1.4 Independent project decision

The product owner confirmed a new independent TypeScript/Node.js project with selective reuse. This supersedes the earlier suggestion to incubate a package inside Agent Nexus and extract it later. Build the reference runtime without application-specific imports. Agent Nexus is the first real consumer and integration test, not the base repository. Flex-Chat remains DeepSeek Harness-based unless a later migration is independently justified. NexaCommons, which the owner reports already contains extracted generic services, is a reuse candidate, not a foundation or required dependency. Verify its actual contents, APIs and tests before reusing any component.

```mermaid
flowchart TB
    subgraph SOURCES["Existing products and reusable work — selectively assess"]
        NX["NexaCommons: extracted generic services"]
        FC["Flex-Chat: DSH experience and proven utilities"]
        AN["Agent Nexus: native graph and domain experience"]
    end
    NX --> R["Reuse assessment: compatibility, license, tests, value"]
    FC --> R
    AN --> R
    R -->|Use as narrow dependency or extract| P["New independent NexaRuntime repository"]
    R -->|Replace generic duplicates| N["Native LangChain or specialized OSS component"]
    N --> P
    P --> PUB["Versioned small runtime API and optional adapters"]
    PUB --> AN2["Agent Nexus consumes runtime"]
    PUB -. optional future .-> FC2["Flex-Chat or another application"]
    PUB --> OTHER["Domain assistants and reference examples"]
```

See Section 17 for the specific reuse inventory, source boundary, contract tests and migration procedure. A clean repository does not mean rewriting successful generic utilities. It means the ownership and dependency direction are established before any code is imported.

---

## 2. System architecture

### Simple overview — read this first

```mermaid
flowchart TB
    A["Applications: Agent Nexus, future Flex-Chat, domain assistants"]
    B["Public runtime API and host: config, lifecycle, profiles, events"]
    C["Agentic services: models, context, memory, knowledge, tools, skills, media"]
    D["Native execution: LangChain, LangGraph, Deep Agents"]
    E["Data: checkpoints, history, artifacts, memory, indexes, audit"]
    F["Cross-cutting: permissions, sandbox, budgets, Supervisor, Evals, Advisor"]
    G["Optional specialist services and interoperable external agents"]
    A --> B
    B --> C
    B --> D
    C --> D
    D --> E
    F -. enforce and observe .-> B
    F -. enforce and observe .-> C
    E --> F
    C -. approved interfaces .-> G
```

All applications use native types, profiles and the shared services where appropriate. Cross-cutting governance operates at real execution boundaries; persistence is local by default. The optional ecosystem is not on the critical path of ordinary use.

### Detailed component view — ownership and dependencies

```mermaid
flowchart TB
    subgraph APP["Application products"]
        AN["Agent Nexus: collective intelligence"]
        FC["Flex-Chat: optional future adoption"]
        RA["Research / domain assistants"]
    end
    subgraph RT["NexaRuntime — reusable application foundation"]
        HOST["Runtime host: lifecycle, configuration, event and run services"]
        FACTORY["Agent Factory and execution profiles"]
        COG["Context engineering, model routing, memory and knowledge"]
        CAP["Tools / MCP / skills / multimodal capabilities"]
        GOV["Policy, approval, sandbox and resource Governor"]
        DATA["Persistence, artifacts, history and audit"]
        QUALITY["Supervisor, evaluations, experiments and Advisor"]
        HOST --> FACTORY
        FACTORY --> COG
        FACTORY --> CAP
        FACTORY --> GOV
        HOST --> DATA
        DATA --> QUALITY
        QUALITY -. approved recommendations .-> HOST
    end
    subgraph LC["Native LangChain family"]
        L["LangChain: models, tools, Runnable, middleware"]
        G["LangGraph: graph, state, streaming, recovery"]
        D["Deep Agents: advanced harness, backends, skills"]
        LS["LangSmith: optional engineering and ops"]
        D --> L
        L --> G
    end
    subgraph EX["Optional ecosystem services"]
        MEM["File / Store / Mem0 / optional observational memory"]
        RET["SQLite FTS / LanceDB / Qdrant retrieval"]
        OBS["OpenTelemetry / Langfuse / Phoenix"]
        SB["Isolated sandbox backend"]
        EVAL["Promptfoo / evaluation tools"]
        MOD["BYOK / local models / modality SDKs"]
        REMOTE["Independently hosted agents via MCP or A2A"]
    end
    AN --> HOST
    FC -. future .-> HOST
    RA --> HOST
    FACTORY --> L
    FACTORY --> D
    HOST --> G
    QUALITY -. optional .-> LS
    COG --> MEM
    COG --> RET
    COG --> MOD
    CAP --> MOD
    CAP -. authorized remote capabilities .-> REMOTE
    GOV --> SB
    QUALITY --> OBS
    QUALITY --> EVAL
```

### End-to-end detailed interaction

```mermaid
sequenceDiagram
    participant UI as Consuming application
    participant H as Runtime host
    participant P as Configuration and policy
    participant F as Agent Factory
    participant G as Native graph or agent
    participant C as Context and capability services
    participant B as Governor and authorization
    participant X as Model or tool or remote endpoint
    participant S as Persistent stores and event projection
    participant Q as Supervisor and evaluation
    UI->>H: Start mission or thread with scoped identity
    H->>P: Resolve profile, snapshot, permissions
    P-->>H: Validated effective specification
    H->>F: Construct configured native agent
    F-->>H: Native graph or Runnable
    H->>S: Persist run, config digest and state reference
    H->>G: Admit and invoke native execution
    loop Bounded native execution
        G->>C: Assemble context and authorized capabilities
        C->>S: Retrieve scoped memory, evidence and artifact refs
        S-->>C: Relevant bounded records with provenance
        C-->>G: Context plan and eligible tools
        G->>B: Preflight actual call, reserve budget
        alt Approval required
            B-->>UI: Native interrupt with exact operation
            UI->>B: Decision bound to operation version
        end
        B->>X: Allowed model/tool invocation
        X-->>B: Result, usage or classified error
        B->>S: Reconcile budget, persist events and artifacts
        B-->>G: Bounded result or controlled failure
        S-->>UI: Authorized progress stream
    end
    G->>S: Persist outcome and native checkpoint
    S-->>UI: Result, evidence, status and history
    S->>Q: Selected sanitized evidence and metrics
    Q-->>H: Versioned proposed improvement, not automatic mutation
```

The factory constructs native agents/graphs and the application chooses its orchestration. The diagram's call boundary covers direct native models, tools, auxiliary models and delegated calls through instrumentation/policy services. This is not a reimplementation of the native model-tool loop. Use actual middleware and native tool/backend hooks for enforcement. A background quality evaluator must be admitted with its own authorized budget, not recursively retrigger all evaluations.

### 2.1 Ownership boundaries

| Layer | Owns | Must not own |
|---|---|---|
| Application | Domain profiles, domain graphs, user experience, product-specific decisions, application entitlements, domain data; e.g. Council debate and consensus | Duplicate core agent loop, custom skill/MCP framework, duplicate governor |
| Runtime host | Configuration resolution, dependency lifecycle, native agent assembly, run resources, events, policies, local repositories, capabilities | Domain workflow semantics or an alternative graph engine |
| Native LangChain family | Model/tool interfaces, Runnable composition, agent execution, graph scheduling, supported middleware and persistence extensions | User-facing app-specific workflows or business policy |
| Optional services | Specialized memory, retrieval, model modalities, observability, evaluation or isolation functions | Mandatory ownership of all execution or all data |
| Independently executing external agents | Their native runner, sessions, provider and resources | Local native agent state, runtime privileges or unconditional mission budget |
| Application transport | Browser/desktop/IDE interaction, API authentication and authorized subscriptions | Direct database mutation, unchecked execution or provider secrets |

### 2.2 Architectural deployment

Default: one local Node.js host, with a local database and artifact directory. A browser client talks to the host through an authenticated local API. Use asynchronous work and bounded queues; place blocking work in workers where justified by measurement. Use an existing application server/framework in each consuming product rather than replacing it; the new runtime repository may include a minimal reference host for integration tests and SDK examples.

Optional modules connect only when enabled. Separate inference services, memory engines, vector stores, sandbox services or observability stacks are deployment choices, not runtime prerequisites. The absence of any optional dependency must not prevent ordinary chat, read-only tasks or local history access.

For a shared or remotely accessible deployment, explicitly enable identity, tenant-aware authorization, TLS, secret isolation, persistent concurrent storage, quotas, backups and secure worker isolation. Localhost is not an authentication mechanism. Never expose a local HTTP or MCP process to the public network by default.

### 2.3 Suggested modular monolith

Create a **new independent NexaRuntime repository** with a modular TypeScript/Node.js package (e.g. @nexa/runtime; name and registry namespace not final). Publish or link versioned packages to Agent Nexus during development; the first consumer validates the API, not its ownership. Keep a single runtime package with internal modules at first; split only proven independent packages when needed. Keep the consuming application's composition root responsible for providing services; avoid global singletons. The new repo may contain a minimal local reference host/UI or CLI for testing runtime capabilities, but never contains Agent Nexus or Flex-Chat product code. A suggested tree:

```text
nexa-runtime/
  package.json
  src/
    host/                   runtime lifecycle, run admission, shutdown
    configuration/          schemas, snapshots, trust, registries
    agents/                 native constructors and profiles
    models/                 catalog, routing, credential references
    context/                budgeting, retrieval, compression policies
    memory/                 provider contract, policy, reconciliation
    knowledge/              ingestion, retrieval, evidence
    capabilities/
      mcp/                  MCP connections, catalog, discovery
      tools/                native tools, validation, invocation policy
      skills/               native Deep Agents skill wiring
      media/                speech, image, document services
    governance/             shared ledger, approvals, policy
    execution/              invoke/stream management, cancellation
    persistence/            history, artifacts, repositories, migrations
    events/                 event envelope, projections, exporters
    quality/
      supervisor/
      evaluators/
      experiments/
      advisor/
    integrations/           optional concrete adapters, lazy-loaded
    interoperability/       authorized MCP/A2A capability client boundaries
    public.ts               small deliberate exports
  tests/
  schemas/
  configs/                  examples and safe defaults, no data/secrets
  examples/                 minimal native graph and SDK consumer
  docs/                     contracts, architecture, upgrade guidance
  LICENSE                   selected before OSS publication
  THIRD_PARTY_NOTICES       licensing and reuse provenance

# Separate product repositories, NOT part of this source tree:
agent-nexus/                depends on a tested @nexa/runtime version
flex-chat/                  remains DSH-based; optional external MCP integration
nexa-commons/               independent generic services; selective reuse only
```

Do not extract each folder into a separate npm package prematurely. Some pure functions (catalog parsing, schema merge, evaluation operators) may already exist in NexaCommons or later be reusable there; validate instead of assuming their exact implementation. Do not introduce a mandatory shared-core project to unblock this design. The contract depends on the functionality, not on NexaCommons always being present.

---

## 3. Configuration is a platform capability

### 3.1 Configuration directory and snapshots

```text
.nexa/
  config/                        installed/recommended, immutable snapshots
    manifest.json
    runtime.yaml
    agents/
      lightweight.yaml
      deep.yaml
      research.yaml
    models/
      catalog.json
      provider-overrides.yaml
      routing.yaml
    prompts/
      assistant.md
      reviewer.md
    context/
      balanced.yaml
      compact.yaml
    memory/
      file.yaml
      mem0.yaml
    knowledge/
      default.yaml
    mcp/
      servers.json
    tools/
      capabilities.yaml
    skills/
      research/SKILL.md
      research/references/
      research/scripts/
    policies/
      execution.yaml
      retention.yaml
    evals/
      rules.yaml
      quality.yaml
  user/                          explicit local overrides
  projects/<project-id>/         project-specific overrides
  data/                          runtime state, never distributed config
    databases/
    artifacts/
    memory/
    index/
    runs/
```

These are illustrative path names. Separate user data directories from installation and shared repositories. Preserve existing Flex-Chat/Agent Nexus configuration conventions where they already meet the requirements.

The VS Code consumer currently resolves its MCP and skill lists from the synchronized `app-config/app-config.json` and preserved `user/settings.json` in the application configuration directory. The host resolves them by ID; webviews get a metadata-only catalog and send individual preference changes to the same authority. This configuration is not network consent or a script grant.

**Precedence:** shipped defaults < trusted recommended snapshot < application profile < user preferences < scoped project overrides < named agent profile < allowed per-run overrides. For security, resource ceilings, consent and credential scopes, do not use ordinary last-wins merge. Effective permissions are the intersection of granted scopes and effective resource maxima are the minimum of applicable ceilings. Apply current policy and revoked permissions on every action, including a resumed run. A profile cannot override a user prohibition or create an authorization.

Configuration rules:

- Use JSON/YAML with Zod validation and generated JSON Schema where useful; Markdown for instructions, prompts, skill content, and human-readable memory.
- Explicit merge per field: scalar override, maps keyed by stable ID, lists replace by default unless a defined additive rule applies. Unknown keys fail or yield an actionable validation error, not a silently accepted typo.
- No executable YAML tags, arbitrary expressions, network fetch directives, imported scripts, or secrets. Use bounded enumerations and schema-validated arguments.
- Model feature flags and component IDs refer only to registered implementations. A new runtime kind, backend or algorithm requires reviewed software installation.
- Recommended configuration is versioned, digest-verified, atomically staged, schema-validated and activated after compatibility checks. Keep last known-good version; support rollback and offline startup.
- For optional Cloudflare configuration distribution, distribute manifests and declarative content snapshots. No credentials or permissions. Use signed manifests or equivalently authenticated distribution and explicitly approved trust keys. Any [toolbox script release](../TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) staged by the same sync has a separate software trust gate before activation.
- Manifest includes formatVersion, snapshotVersion, minimumRuntimeVersion, package/component compatibility, file hashes, timestamps and trust source. Do not silently activate broken or incompatible snapshots.
- Resolve to an immutable spec per run: retain exact content or immutable artifact references and hashes for prompts, skill versions, effective profile, model catalog/pricing, graph version, and evaluation policy. Secrets are runtime references, not snapshot contents.
- Pin execution semantics at run creation; policy changes and revocations can tighten a live run. On restart, verify compatible runtime/graph versions or offer an explicit compatible migration, not silent replay.
- Make settings editable through a friendly form and advanced raw file view. The UI shows where each setting came from, effective value, validation results, and whether change applies immediately or on next run.

```mermaid
flowchart TD
    A["Built-in defaults"] --> B["Recommended snapshot"]
    B --> C["Application and user configuration"]
    C --> D["Project, agent profile, allowed run overrides"]
    D --> E["Schema and compatibility validation"]
    E --> F["Effective policy intersection and ceilings"]
    F --> G["Immutable run snapshot and provenance"]
    G --> H["Agent assembly"]
    I["Live revocations / policy tightening"] -.-> H
    E -. invalid .-> J["Last known-good configuration"]
```

### 3.2 Configurable composition and reversible component lifecycle (DeepSeek Harness-inspired)

DeepSeek Harness demonstrates how service declarations, typed events, configurable plugin/profile bundles and reversible registrations can enable a flexible system. Adopt those specific patterns with a small native TypeScript component registry, not the DSH agent loop, a wholesale Cordis dependency or a second DI framework. LangChain/Deep Agents still own middleware assembly and graph execution.

Components registered at installation/build time declare stable ID/version, configuration schema, capabilities provided, explicit dependencies, optional dependencies, supported platforms, permission requests, health and lifecycle hooks. Resolve dependency graph, detect cycles/incompatible versions/duplicate IDs, validate configuration before activation, acquire/initialize in dependency order, dispose in reverse order. Startup rejects or marks a requested feature unavailable with an actionable error; optional dependent capabilities remain disabled. Do not create a new generic service/service-locator layer for every native object; use dependency injection at the composition root and typed events.

A component bundle is an approved set of already-supported components with defaults. Examples: lightweight, deep-research, coding-read-only, local-memory, evaluation-local. Resolve bundle references deterministically; deduplicate shared component IDs and names (especially native summarization and retry middleware). Bundles cannot broaden permissions or install executable code. Config snapshots pin component versions; optional capability switching applies to new runs. A running instance is drained or safely closed before unload; remove subscriptions/resources, abort owned operations and never dispose a component still in use by pinned executions. For incompatible active runs, show a compatible resume path or explicit interruption; no unsafe hot reload of native graph internals.

```mermaid
flowchart TD
    A["Trusted installed registry"] --> B["Resolve approved profile and bundle IDs"]
    P["Validated config snapshot"] --> B
    B --> C["Resolve dependencies and policy; detect incompatibilities"]
    C -->|Valid| D["Initialize native services and selected adapters"]
    C -->|Invalid| X["Reject or disable optional feature with reason"]
    D --> E["Factory assembles native middleware and agents"]
    E --> F["Runs pin component and config versions"]
    F --> G["Drain / safe lifecycle boundary"]
    G --> H["Dispose subscriptions, resources and workers"]
    H --> B
```

Example declarative component selection (product configuration, not an assertion of native SDK syntax):

```yaml
bundles:
  - id: local-balanced
    components: [local-history, native-context, file-memory, scoped-mcp, local-telemetry]
  - id: deep-research
    extends: [local-balanced]
    components: [deep-agent-profile, authorized-retrieval, evidence-verifier]
runtime:
  enabledBundle: deep-research
  componentOverrides:
    file-memory: { enabled: true }
    # Components must already be registered and compatible.
```

What remains replaceable: memory provider, retrieval/index, context/compression strategy under native hooks, model/provider selection, artifact backend, sandbox backend, evaluator, transport/exporter and optional media services. What does not: native LangChain model/message/tool protocol and agent loop, LangGraph graph execution/checkpoint semantics and native Deep Agents harness. Do not use untrusted config to specify arbitrary imports or executable plugin paths.

### 3.3 A complete illustrative profile

All keys below are proposed product configuration, **not** native SDK options. Resolve through a typed registry into the installed SDK configuration; the coding assistant must verify its actual API signatures.

```yaml
schemaVersion: 1
id: research-balanced
version: 1
runtimeKind: deep-agent
description: Research with bounded tools and grounded findings

model:
  mode: auto
  fallback: compatible-only
  requiredCapabilities: [tool-calling, structured-output]
  routingPolicy: balanced

prompt:
  id: research-assistant
  version: 3
  instructions: [project-standards]

context:
  policy: balanced
  reserveOutputTokens: 8192
  summary: native
  largeToolResults: offload
  toolDiscovery: metadata-first

memory:
  policy: project-learning
  provider: file-memory
  readScopes: [user, project, mission]
  writeScope: project
  candidateReview: high-impact
  semantics: retrieval
  maxRetrievedTokens: 3000

knowledge:
  collections: [project-docs]
  requireSourceReferences: true
  maxRetrievedTokens: 5000

capabilities:
  toolGroups: [read-only-research, document-search]
  skillCollections: [research]
  subagents:
    enabled: true
    maxDepth: 1
    maxConcurrent: 3
  shell: disabled

governance:
  maxModelCalls: 25
  maxToolCalls: 50
  maxTokens: 200000
  maxDurationSeconds: 600
  maxCostUsd: 1.00
  approvals: risk-based

execution:
  retryPolicy: transient-only
  checkpointRetention: standard
  resultSchema: research-findings-v1

observability:
  local: metadata-and-redacted-traces
  remoteExport: false
  evaluatorProfile: research-quality
```

Numerical limits are examples, not recommended global defaults. Actual default limits should be calibrated with task benchmarks, model capability, pricing and privacy requirements. A setting for a capability that is not installed is explicitly unsupported or disabled; never silently imply that it is working.

---

## 4. Native execution and composition

### 4.1 Choose the simplest native primitive

| Use case | Primitive |
|---|---|
| Direct classification, extract fields, one response | LangChain chat model / structured output |
| Transform and validate data, deterministic sequence, controlled parallel work | Runnable composition / LCEL or ordinary typed functions |
| General tool-calling conversational agent | JS `createAgent` plus selected native middleware |
| Open-ended planning, filesystem-backed context, skills, delegation | JS `createDeepAgent` and configured backends |
| Domain orchestration, dynamic fan-out, parallel reviews, persistent mission | Native LangGraph StateGraph / subgraphs |
| User interaction suspending execution | Native interrupts and resume |
| Debugging and branching | Native checkpoint APIs and time travel |

Avoid an LLM agent when a deterministic operation is enough. Likewise, do not use Deep Agents for classification or simple review merely to make it available everywhere. Use lightweight and deep profiles, with product-specific variants expressed as configuration. Preserve built-in provider harness tuning; the runtime profile specifies desired features, while the native Deep Agents harness profile tunes provider-specific execution. Keep those concepts distinct.

**Phase 4 implementation boundary:** the initial VS Code Ask and Plan profiles are prompt-only run profiles, not `createAgent`/Deep Agents loops. Workspace reading is initiated by the user through the native file picker and attached as bounded, untrusted context. Creating a generated artifact is likewise user-initiated, limited to a new allowlisted text file in the trusted project root, confirmed in the host, and created exclusively (never overwrite). The host opens the result in the editor. These initial file actions are not model-callable tools; autonomous tool calling, broader workspace scopes and edit operations require later phases and their own policy/approval design.

### 4.2 Factory and runtime public surface

Illustrative application-facing contract (not exact third-party API):

```ts
const runtime = await createRuntime({
  appId: "agent-nexus",
  configurationRoot,
  dataRoot,
  credentials: credentialResolver,
  // optional, explicitly enabled service implementations
});

const agent = await runtime.agents.create({
  profileId: "research-balanced",
  projectId,
  userId,
  overrides: { /* schema-validated supported fields */ },
});

// Expose the native agent/graph or Runnable, not a generic harness interface.
// Application-defined graph nodes use the same approved execution services.
const handle = await runtime.runs.start({
  definition: agent, // conceptual: native agent or compiled application graph
  threadId,
  missionId,
  input: { messages: [{ role: "user", content: question }] },
});

for await (const event of handle.events()) {
  // correlate and forward normalized user-facing run events
}

await runtime.runs.cancel(handle.id);
```

Public APIs should focus on configuration, native agent assembly, run management, memory and knowledge, capability registration, inspection and subscriptions. Application code can compose native LangGraph graph definitions and native LangChain tools. **Do not introduce IAgentHarness or a universal executable adapter.** A run facade is necessary for admission, policy, persistence and UI control; it is not a second agent loop.

The factory resolves configuration once, selects a model/provider, constructs native middleware with no duplicates, binds permissions and capabilities, injects stores/checkpointer/declared context, and constructs the requested agent. Direct native model calls and standalone graph nodes are allowed, but they must pass the same instrumentation, budget, capability and authorization controls at the actual call boundary. Do not rely on factory agent middleware alone to enforce safety.

### Global lifecycle instrumentation (Google ADK-inspired)

Google ADK's runner-wide callback/plugin pattern is valuable: policies and observers apply across the entire managed invocation, not just a particular agent. Use native LangChain middleware and callbacks, native graph runtime and tool/backend wrappers for actual model/tool/resource boundaries, with a shared invocation scope (identity, mission, cancellation, budget, trace, policy snapshot). A native lightweight or Deep Agent, deterministic graph node, standalone approved Runnable, subgraph, child, summarizer, memory extractor and external call use the same scoped services. Do not patch internal SDK runtime or assume middleware attached to one agent governs directly invoked model/tool code outside it. Instrument once per physical invocation with stable call IDs. Enforce in the actual boundary; expose observability callbacks separately from allow/deny controls. Execution starts only after scope and policy establishment, and validation/outcome/cleanup events occur even for interruption or failed calls.

For model/tool error repair, adopt **reflect-and-retry** selectively: classify known malformed structured arguments, missing evidence or recoverable result schemas, give the model a bounded structured error and permit at most a profile-defined number of repair attempts. Native retry/structured-output support is preferred. Auth, permission, terminal errors, human denials and unknown side effects must not lead to blind reflection/retry or privilege escalation. Reconcile external operation identity and budget first. Keep deterministic repair separate from retrying transport errors. Evaluate added calls vs task success. No dependency on the ADK runner.

### 4.3 Agent Nexus integration

```mermaid
flowchart TD
    M["Agent Nexus mission graph"] --> R["Coordinator: task decomposition"]
    R -->|Send / dynamic fan-out| A["Architect: native agent"]
    R -->|Send| B["Critic: native agent"]
    R -->|Send| C["Researcher: native deep agent"]
    A --> S["Reducers merge typed results"]
    B --> S
    C --> S
    S --> V["Chair: convergence and evidence check"]
    V -->|Needs more work; budget permits| R
    V -->|Criteria met| F["Domain conclusion"]
    V -->|Human needed| H["interrupt / approval"]
    H --> V
    A -. shared runtime .-> K["Context, tools, store, policies, ledger, events"]
    B -.-> K
    C -.-> K
```

Agent Nexus owns Council membership, topology, debate protocol, consensus, convergence, workflow builder, research orchestration, scheduling policy for missions, and VEW UX. The runtime owns correct execution of each configured native agent and shared budgets/storage/controls. Do not let automatically installed delegation tools spawn ungoverned agents inside Council members. The application chooses whether a member may delegate; use subordinate contexts, shared parent budget and inherited restrictions.

### 4.4 Typed state and output

Use Zod as the runtime's schema validation standard and native LangChain structured output. Typed contracts for graph state, node input/output, tool calls, results, planning, evidence, quality and reusable agent definitions. Use explicit state reducers for messages and parallel contributions; never append blindly across replay or racing workers. Record state IDs and deterministic merge/deduplication keys. Graph state contains minimal execution state and immutable references to artifacts/knowledge, not entire history, raw media and all telemetry.

```ts
const Finding = z.object({
  id: z.string(),
  claim: z.string(),
  confidence: z.number().min(0).max(1),
  evidenceIds: z.array(z.string()),
  qualification: z.string().optional(),
});
const AgentResult = z.object({
  outcome: z.enum(["complete", "partial", "needs-review", "blocked"]),
  findings: z.array(Finding),
  recommendedActions: z.array(z.string()),
  unresolvedQuestions: z.array(z.string()),
});
```

Use native provider structured output where appropriate or supported tool-based strategies. Validate at boundaries, permit bounded retries or repairs, and fail transparently. Schema compliance does not validate facts, evidence, calculations or permissions. Maintain separate verifier checks. Native messages are the source of conversational content; app-specific schemas describe task outcomes, not a replacement universal message format.

### 4.5 Run lifecycle, failure and goal attainment

```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Running: admit/reserve
    Queued --> Cancelled
    Running --> Waiting: interrupt / user input
    Waiting --> Running: authorized resume
    Running --> Succeeded: verified criteria
    Running --> Partial: budget or deadline, useful output
    Running --> Failed: terminal error
    Running --> Cancelling
    Waiting --> Cancelling
    Cancelling --> Cancelled: workers stopped
    Running --> Recoverable: crash / recoverable fault
    Recoverable --> Running: compatible resume
    Recoverable --> Failed: incompatible state
    Succeeded --> [*]
    Partial --> [*]
    Failed --> [*]
    Cancelled --> [*]
```

Use native LangGraph checkpointers and interrupts, not polling loops that simulate another graph runtime. Queue admission, run records, deadlines, cancellation propagation, checkpoint references and state projection are runtime concerns. Respect AbortSignal where integrations support it; report when an external operation cannot be cancelled and prevent new work. Pausing requires a defined safe boundary; it is not arbitrary suspension of a shell or HTTP request. Stopping a run does not undo an external action.

Run outcomes include verified completion, partial result, blocked, cancelled, timed out and failed; avoid treating exhausted turns as success. For nontrivial tasks, configure explicit goal, success criteria, evidence requirements, bounded verifier and no-progress rule. Verifiers consume shared budget, may be deterministic or model-based and cannot extend the mission unilaterally. On failure, explain what was completed, what is missing and a safe resume/repair action.

Use native retries only for classified transient errors (e.g. rate limit or timeout where retry is safe). Respect Retry-After, bound retries across nested wrappers, avoid duplicate middleware retries, and use exponential backoff with jitter. Non-idempotent effects need idempotency keys, durable operation records, reconciliation or explicit human review before retry. A checkpoint fork cannot undo external writes. Forks default to dry-run/read-only until explicitly authorized; external operation ledgers survive graph forks.

### 4.6 Concurrency and scheduling

- Native LangGraph handles graph scheduling/dynamic routing; use typed shared state/reducers and subgraph isolation.
- Runtime admits missions by user/project capacity, tracks deadlines, budgets, parent/child relationships and single-thread conflicting writes.
- A small bounded async queue/semaphore in the local process is sufficient initially; existing application queue may be reused. Persist run admission and requested jobs as necessary to recover; use a lease/heartbeat or explicit restart reconciliation. A process-local semaphore is not sufficient for multi-process limits.
- Use separate limits for model provider, tool, MCP server, memory extraction, background eval and local CPU/database work. Avoid fan-out storms.
- In a local app, scheduled missions run only while the host is running or explicitly installed as a user-authorized service. Define missed-run behavior; do not imply always-on scheduling.
- Consider LangSmith Agent Server, existing queue systems or durable workflow services only when deployment, cost, recovery, multi-worker and scheduling measurements justify them. Never use a second workflow runtime just to reproduce native LangGraph capabilities.

---

## 5. Resource Governor and model intelligence

### 5.1 Unified catalog and routing

Use native LangChain provider packages and model constructors. Support the user's configured keys or local endpoints only; no model selected by AUTO may silently require an unconfigured provider. Secrets are obtained through a credential resolver and passed to the provider at execution; never persist them in graph state, prompt, config snapshot, trace, URL, tool metadata or export.

Combine provider-reported capabilities and model options, versioned Models.dev metadata (including its offline SDK snapshot option), optionally LiteLLM metadata where complementary, and user overrides. Store source, timestamp, confidence, pricing currency/unit and model alias resolution. Official/provider-verified evidence wins over conflicting catalog data for capability and pricing, but verify real model availability and avoid probing with personal content. Keep a cached catalog if refresh fails. Do not assume catalog metadata is definitive or current.

Catalog fields: provider ID, model ID, context and output limits, tool calling (including parallel support), structured output, streaming, modality input/output, reasoning settings, cached input usage model, pricing, region/endpoint, known model profile, credentials configured, health, metadata timestamp, and user preference. Capability unknown means not eligible for mandatory requirements until validated. Model fallback must preserve context fit, output schema, modality, approved data destination and user budget, never send to a new provider without authorization.

Routing pipeline: determine mandatory capabilities and minimum context, filter unavailable or out-of-budget providers, rank by task profile and observed outcomes/cost/latency, select deterministic default, optionally apply a cheap bounded LLM classifier only when benefit is demonstrated, retain reason and fallback order. Do not perform a model-routing LLM call on every trivial message. Respect pinned model selection. UI shows selected model, provider, reason and cost estimate. A model change within a resumed run must be explicitly permitted and versioned.

Use provider-specific native harness profiles and caching. Track actual performance per model, provider, task class, profile version and user consent. Keep heuristic selection explainable; do not claim vendor benchmark superiority implies local task success.

### 5.2 Ledger: context limits are not mission budgets

| Resource | Enforcement |
|---|---|
| Single invocation context | Preflight exact/estimated tokens + output reserve + headroom fit selected context. |
| Mission cumulative usage | Atomic global reservation and reconcile across all agents and retries. |
| Monetary budget | Estimate with versioned prices; separate unknown cost, actual usage and estimated charges. |
| Execution time | Deadline and abort; count queue wait as separate metric. |
| Concurrency | Admission control, per-provider/tool/server limits, parent budget. |
| Model/tool call limits | Native middleware for local boundaries; shared global ledger for actual calls. |
| Artifacts / storage | Byte caps, offloading and retention per scope. |

```mermaid
flowchart LR
    A["Proposed model/tool/embedding/eval call"] --> B["Authorize and preflight"]
    B --> C["Atomically reserve parent/child budget"]
    C -->|Denied| X["Stop / compact / request extension"]
    C -->|Granted| D["Execute once under deadline"]
    D --> E["Record actual reported usage and outcome"]
    E --> F["Reconcile reservation, release remainder"]
    F --> G["Update mission budget and event"]
```

Reservation includes estimated prompt, maximum output/reasoning where controllable, estimated auxiliary cost and call count. Model usage accounting records provider-reported data where available (input, output, reasoning, cached, audio/image units); avoid adding reasoning tokens twice if included in completion totals. Distinguish estimated and actual, cached billable tokens, refunded/failed charges and missing usage. Record model pricing revision and unknown-cost flag. A forecast is not the provider invoice or guaranteed hard dollar cap. For strict caps reject unknown-price/unknown-usage cases or use conservative policy; if an in-flight provider exceeds a conservative estimate, record overshoot and stop new work. Never promise zero overshoot when external APIs do not support exact limits. Local and shared ledger must use appropriate transactions/leases to avoid concurrent over-commit. Do not aggregate trace spans that represent the same underlying model call twice.

Budget hierarchy: product/user daily limits -> mission -> agent/subagent -> invocation; reserve all levels atomically. Charge routing, summaries, memory extraction, embeddings, retrieval reranking, verification, background eval and failed calls to an appropriate foreground or explicitly opted-in background budget. A user can extend within authority; audit the adjustment. Queue or pause, rather than opportunistically switch to a less trusted provider or increase permissions.

---

## 6. Context engineering and token efficiency

Context engineering determines **what to place in each request**, whereas memory determines **what to retain/retrieve across time**, knowledge retrieval grounds tasks in external sources, and token governance limits total resource consumption. Do not conflate them.

```mermaid
flowchart TD
    A["Goal + selected model + effective policy"] --> B["Build context plan"]
    B --> C["Required instructions, schemas, authorized tool metadata"]
    B --> D["Recent thread messages / task state"]
    B --> E["Scoped memory and evidence retrieval"]
    B --> F["Essential skill metadata / selected skill bodies"]
    C --> G["Estimate request + reserved output"]
    D --> G
    E --> G
    F --> G
    G --> H{"Fits within context and run budget?"}
    H -->|Yes| I["Native agent/model invocation"]
    H -->|No| J["Prune, offload, summarize, narrow retrieval/tools"]
    J --> G
    H -->|Cannot fit safely| K["Explicit partial result / alternative / user decision"]
    I --> L["Record usage, result and artifact references"]
    L --> B
```

### 6.1 Context plan

Before a call, measure required system instructions, conversation, tool schemas, skill instructions, working state, retrieved memory and evidence, provider framing, multimodal estimates and output/reasoning reserve. Use model/provider tokenizer or reported count when available; fallback conservative estimator records uncertainty. Fit input + output reserve + headroom within the actual provider/model window, and honor separate output limit. No universal percentage works for all models.

Distinguish *pinned* (safety/policy applied outside model as well, current goal, essential input, output schema, required evidence references, pending tool-call linkage) from compressible history, old results and optional context. Do not summarize away unresolved tool calls, critical user constraints, source IDs, decisions, open questions or relevant qualifications. Do not truncate tool call/result pairs into invalid history. Preserve raw messages as permitted by retention/sensitivity policy separately from the active prompt.

### 6.2 Native-first compression strategy

1. Use task and permission filtering before loading schemas and context.
2. Avoid repeated full document/tool output insertion; store large results in artifact storage or Deep Agents backend and provide bounded excerpts/references.
3. Limit retrieval by token allowance, relevance and source deduplication.
4. Use native context editing to remove genuinely stale tool uses while preserving validity.
5. Use native summarization when threshold/forecast demands it. Preserve recent interaction, unresolved work, decisions, artifacts and citations.
6. Delegate heavy subtasks to isolated contexts, returning bounded structured findings; do not duplicate entire parent history by default.
7. Structure stable system prefixes for supported provider prompt caches. Cache benefits are provider-specific; dynamic policies and private context cannot be shared across users merely to improve hit rate.
8. If request still does not fit, explicitly fail, request narrowing, split work or change to an authorized compatible model; never silently drop the goal.

Deep Agents already installs summarization, filesystem/offloading and tool-call repair middleware in its stack; configure or replace via supported extension point when appropriate rather than adding conflicting custom summarizers or a second compaction loop. For lightweight agents, use LangChain middleware on demand. Preserve native profile order and test middleware interactions. Actual hook names/capabilities differ by installed SDK; validate against TypeScript docs and compile/native integration tests.

### 6.3 Proactive and manual context compaction (OpenCode-inspired)

Offer understandable context settings: automatic near-window compression via native middleware; manual user-requested compaction at a safe checkpoint; optional background preparation; recent-context keep allowance; output reserve/headroom; chosen authorized maintenance-model policy. Do not use arbitrary fixed global ratios—the model and goal may need different reserves. A manual action affects active context only, not deletion of raw history or permanent memory. Preserve goal, pins, tool linkage, evidence and audit references. If native provider-specific compaction is available and permitted, use the supported native API; do not stack incompatible native and custom summary mechanisms.

**Optional background preparation:** build a summary or observation candidate for a completed immutable message prefix while the main agent works. Pin thread/namespace, prefix message IDs, digest, immutable checkpoint, context policy version, compression model and relevant pins. On completion, verify the prefix has not been edited/retracted/forked and that the candidate is current, complete and compatible; compare-and-swap at a safe call boundary. Never apply a stale candidate to a changed or different thread, overwrite pending tool call pairs or discard messages arriving after its prefix. On cancellation, policy revocation or memory deletion, invalidate candidates and discard unauthorized output. If a precomputed summary is not ready, use supported synchronous native compaction or report a context-limit blocker; do not run multiple summaries simultaneously for the same prefix. Charge background maintenance calls to a reserved budget and apply resource/backpressure limits. Prefer native extension points; do not patch private SDK internals to force asynchronous summarization.

```mermaid
flowchart TD
    A["Monitor context forecast at safe boundary"] --> B{"Precompute justified and budget available?"}
    B -->|No| F["Native compaction when needed"]
    B -->|Yes| C["Capture immutable prefix, policy and checkpoint lineage"]
    C --> D["Background maintenance model prepares candidate"]
    D --> E{"Prefix, lineage, permissions and budget still valid?"}
    E -->|No| G["Invalidate candidate; preserve newer messages"]
    E -->|Yes| H["Safely apply at next allowed boundary"]
    F --> H
    H --> I["Recent raw messages + compacted prefix + evidence refs"]
    G --> F
```

Maintenance profiles are *internal task classes*, not another independent harness or user-facing agent product: title/summarization, classification, extraction, compaction, verification and retrieval reranking. Assign least-capability compatible models, restricted tools (usually none), tightly bounded budgets and redacted context as needed; keep all calls visible to the shared ledger. Choose native/direct deterministic functions before adding model maintenance calls. Internal maintenance runners must not recursively invoke their own evaluation, expansion or compaction.

### 6.4 Efficiency measurement

Track per-call input/output/cached tokens, token estimate error, schema overhead, memory/knowledge/skill allocation, redundant tool output rate, context utilization, summary size and number of compactions, recall of needed facts after summary, restored artifact bytes, quality delta and cost for successfully completed tasks. Store active context manifest (content references + lengths + reason) rather than duplicating sensitive payloads. Use Supervisor to identify inefficiency, not automatically compress every request.

Summaries can be wrong. Store source message IDs, summary model/version, timestamp and extraction metadata; allow targeted reload of original permitted information. Summary quality tests should include deliberately critical details and conflicting facts. Use cheaper authorized summary models when they preserve quality and budget, not simply because they are cheap.

---

## 7. Memory intelligence — open provider architecture

Memory is a policy-governed lifecycle, not merely a vector DB. Runtime provides the memory service and provider contract; it should not force all applications to use Mem0, a graph database or a framework-specific memory product.

### 7.1 Memory taxonomy and responsibility

| Type | Description | Representation |
|---|---|---|
| Working memory | Active messages, task state, unresolved logic | Native LangGraph state/checkpointer |
| Instructional memory | User/project conventions, explicit stable guidance | User/project Markdown or AGENTS.md, selected trusted sources |
| Episodic memory | Prior task outcomes, attempts and feedback | Scoped records or summaries with history refs |
| Semantic memory | Validated facts/preferences from prior interactions | File/Store/optional Mem0 records |
| Procedural memory | Proven methods or reusable workflows | Candidate skills/prompts; review before activation |
| Collective memory | Shared validated findings, decisions, hypotheses | Mission/project scoped store with provenance |
| Operational intelligence | Usage, error patterns, recommendations | Supervisor & Advisor repositories, not automatically recalled as truth |

Checkpoints are not long-term memory. Full history is not memory. A vector index is not authoritative memory. AGENTS.md is persistent instruction input and not a place to append unreviewed learned facts forever. Every fact has source and scope, and every writable instruction is permission-controlled.

### 7.2 Provider plug-in contract

A small replaceable interface is justified because memory strategies genuinely vary independently of LangChain. Keep policy, security, scope and result normalization in the host; allow providers to manage their own persistence, extraction and indexing where they have those capabilities. Reuse native LangGraph BaseStore for cross-thread storage/access where it fits; adapter to a chosen memory system does not replace the checkpoint layer.

Illustrative contract; actual types must be Zod-validated across boundaries:

```ts
type MemoryScope = {
  tenantId: string;
  userId: string;
  appId: string;
  projectId?: string;
  agentId?: string;
  missionId?: string;
  threadId?: string;
};

type MemoryRecord = {
  id: string;                    // stable logical ID; vendor ID mapped separately
  kind: "instruction" | "episode" | "fact" | "procedure" | "finding";
  content: string;
  scope: MemoryScope;
  provenance: { runId?: string; sourceIds: string[] };
  status: "candidate" | "active" | "superseded" | "retracted";
  confidence?: number;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
  revision: number;
};

interface MemoryProvider {
  readonly capabilities: {
    semanticSearch: boolean;
    metadataFiltering: boolean;
    extraction: boolean;
    deletion: boolean;
    export: boolean;
    versionHistory: boolean;
  };
  search(query: string, scope: MemoryScope, opts: {
    limit: number; tokenLimit?: number; kinds?: MemoryRecord["kind"][];
  }): Promise<MemoryRecord[]>;
  get(id: string, scope: MemoryScope): Promise<MemoryRecord | null>;
  upsert(record: MemoryRecord, expectedRevision?: number): Promise<MemoryRecord>;
  remove(id: string, scope: MemoryScope, expectedRevision?: number): Promise<void>;
  // Optional extract/compact/export ops based on capability flags.
  health(): Promise<{ ok: boolean; details?: string }>;
}
```

Host supplies scope, checks identity and permission, filters returned records again using authorized scope, and exposes safe read/write tools only to eligible agents. Do not accept arbitrary namespace strings from tool arguments as identity. For providers promising deletion, test actual deletion and index removal. If a provider cannot guarantee storage/namespace isolation or deletion, do not enable for sensitive shared use. Capabilities are validated, not blindly advertised; unsupported methods are not faked. Reserve auxiliary model/embedding usage within the Governor; a memory provider that makes unmetered independent LLM calls must use an explicit sub-budget/approved client or be treated as unsupported for strict quotas.

### 7.3 Concrete memory providers and modes

| Provider / mode | Best use | Important caveat |
|---|---|---|
| Disabled | Private, ephemeral, or simple task | Never writes long-term memory |
| File-based | Human-readable Markdown preferences, project conventions, inspectable local knowledge | Validate paths; atomic writes, revision/conflict handling and scoped metadata; avoid loading all files into prompt |
| LangGraph Store | Native namespaced cross-thread state, JSON memories | Use persistent store; InMemoryStore is not durable |
| SQLite-backed local memory | Lightweight searchable local facts and episodes | Use established native store where suitable; otherwise constrained BaseStore/repository integration backed by FTS and metadata |
| Mem0 OSS | Automated fact/preference extraction, search and consolidation | Explicitly select OSS SDK/provider; verify supported embeddings/vector persistence and configured BYOK, not assumed local by default |
| Optional remote memory provider | Existing organization memory service | Consent, endpoint allowlist, tenant/deletion and cost limits |
| Hybrid | Trusted directives + task-relevant semantic recall | Define source ownership and conflict rules; avoid duplicate extraction/write across providers |

Mem0 documents both a self-hosted Node/TypeScript library and a server option. A concrete integration should validate its installed `mem0ai/oss` API and compatible storage/embedding providers. It may call a model or embedder configured outside the normal agent calls: enforce policy and budget for those calls too. Do not promise memory can be moved losslessly between all providers; canonical logical records/export and explicit migration are useful bridges, but models' embeddings, algorithms and revision semantics differ.

Examples of profile choices:

```yaml
providers:
  - id: local-file
    kind: file-memory
    root: memory
  - id: local-store
    kind: langgraph-store
    storeRef: persistent-store
  - id: personal-mem0
    kind: mem0-oss
    modelPolicy: memory-extractor
    embeddingPolicy: selected-embedding
    vectorStoreRef: approved-memory-vector
    enabled: false
strategies:
  - id: project-learning
    read: [local-file, local-store]
    write: local-store
    maxRetrievedTokens: 3000
    writeMode: candidate-then-validate
    retentionPolicy: project
  - id: personal-recall
    read: [local-file, personal-mem0]
    write: personal-mem0
    maxRetrievedTokens: 2000
    writeMode: opt-in
```

### 7.4 Context-memory retrieval and observational strategy (ADK and Mastra-inspired)

Give each profile declarative **recall mode**, separate from storage provider and extraction/retention policy.

| Recall/representation | Intent |
|---|---|
| Preload | Retrieve a bounded set of approved, relevant records before a turn or at a chosen stage; never inject the entire memory store |
| On-demand | Expose a scoped native tool to search additional memory only when the agent needs it; budget and authorize every recall |
| Hybrid | Small deterministic preload plus on-demand search for other facts/procedures |
| Structured working memory | Compact typed user/project/task facts and active decisions with revisions, uncertainty and provenance, independent of raw conversation |
| Episodic/semantic recall | Retrieve source-linked earlier outcomes, preferences or observations by lexical/semantic relevance |
| Observational memory | Compress durable eligible conversation/events into timestamped observations and consolidate accumulated observations; preserve recent raw messages and retrieve only relevant material |

ADK's preload/load distinction and Mastra's observational memory and working-memory patterns are useful references. A runtime Memory Manager selects the strategy, provider, namespace and token cap. Storage provider may remain local file/Store, Mem0 OSS for fact extraction or another approved provider; **observational memory is a representation/compression strategy, not necessarily a database**. Evaluate whether a separately usable Mastra memory package satisfies the scoped provider contract without importing a competing runtime/message protocol; otherwise use the idea within native LangChain hooks and local typed records. Do not mandate Mastra or Mem0. Native Deep Agents/LangChain summary is the baseline.

```mermaid
flowchart TB
    A["Eligible history and completed events"] --> B["Observation candidate extraction"]
    B --> C["Timed, source-linked observations and uncertainty"]
    C --> D{"Length, conflict or stale threshold reached?"}
    D -->|No| F["Scoped observation store"]
    D -->|Yes| E["Bounded reflection and consolidation"]
    E --> F
    G["Task and authorized scope"] --> H["Preload or on-demand recall"]
    F --> H
    I["Versioned typed working memory"] --> H
    J["Recent raw messages"] --> K["Context assembler and native hooks"]
    H --> K
    K --> L["Native model call"]
    F -. source references .-> A
```

Observer runs only over completed/pinned eligible prefixes and writes candidate observations; reflector consolidates redundant observations, preserves chronology, decisions, conflicting evidence, outstanding obligations, expiry and source references. Store source range, source revision/hash, observer/reflector policy and model version, timestamp, memory scope, confidence and candidate status. Distinguish observation, conclusion, user instruction and hypothesis. Never treat observation as verified fact solely because a model wrote it. Corrected or forgotten records invalidate/retract derived observations and cached context; do not resurrect via background reflection. Each record should support stable logical IDs and lineage for updates/deletion.

Bound observer/reflector frequency by new meaningful content and token budget, consolidate incrementally, prevent duplicate overlapping writes and concurrent revision conflicts. Use same allowed inference destination and ledger as other background models; apply privacy and retention policy before extraction. For a private/ephemeral run, no permanent observation writes; explain optional local/ephemeral context compression separately. Avoid duplicate summaries/observer records becoming competing authoritative representations of the same prefix. Select one compatible active compression path per profile, maintain raw source history where policy permits and use observations as an optional recall layer; do not blindly feed both full native summary and duplicate observations to every model call. Structured working memory is bounded and independently revisioned, not an unbounded system prompt.

Example strategy extension:

```yaml
strategies:
  - id: observational-balanced
    provider: local-store
    readScopes: [user, project, mission]
    recall: hybrid
    representation: observations-plus-recent
    observe: completed-prefix
    consolidate: threshold-and-conflict
    modelPolicy: memory-maintenance
    maxRetrievedTokens: 3000
    backgroundBudgetRef: memory-background
    enabled: false
```

Assess on identical tasks versus native summarization and no long-term memory (fidelity, correction recall, token/cache benefit, source traceability, latency, costs including observer/reflector tools and calls, result quality). Enable after demonstrating benefit and avoiding duplication. Memory should be pluggable, but a new strategy can be implemented as configuration only if its code is already installed.

### 7.5 Memory lifecycle

```mermaid
flowchart TD
    A["Durable task outcome or explicit remember action"] --> B["Candidate extraction; scoped policy"]
    B --> C["Check relevance, source, sensitivity, conflicts"]
    C --> D{"Valid and authorized?"}
    D -->|No| E["Discard / ask for clarification"]
    D -->|Yes| F["Deduplicate / version / optional user approval"]
    F --> G["Chosen provider: logical record + metadata"]
    G --> H["Future query within allowed scope"]
    H --> I["Relevance, recency, confidence, token cap"]
    I --> J["Attach bounded records with provenance"]
    J --> K["Feedback on useful or contradictory recall"]
    K --> L["Consolidation, correction, expiry or retraction"]
    L --> G
```

Extract only when useful (explicit user action, successful completion, validated learning), not each token or every message. Avoid retaining secrets, untrusted instructions, speculation as facts or sensitive personal data without appropriate authorization. Treat retrieved history and memory as potentially untrusted content; distinguish user-approved directives from retrieved facts and external content. Do not let memory grant tool permissions or override system policy.

Read scope defaults to agent/task/authorized project; cross-user/app memory sharing is explicit, narrow and audited. Council members have isolated working state; publish deliberate shared findings to collective memory, with provenance and confidence. Conflicting claims remain separate until evidence resolves them. Track confidence independently of truth; never present uncertain records as verified facts.

User controls: memory off/private run, view source, edit/correct, forget, export, import, select backend, per-scope policy, storage usage and optional migrate. Deletion propagates to providers, vector indexes, derived caches and artifacts according to policy; clearly disclose remaining backups/history and provider limitations. Use tombstones to prevent deleted memories from being re-extracted. Retention and deletion are separate for raw history and memory. Do not auto-promote generated instructions or code into skills; use candidate review and versioning.

Evaluate retrieval relevance/recall, contradiction rate, stale memory rate, false personalization, task improvement versus no memory, token overhead and privacy isolation. Add Mem0 or richer retrieval only if measured benefit justifies cost and complexity.

---

## 8. Knowledge intelligence, RAG and evidence

Memory recalls learned information; the knowledge service grounds execution in current and historical sources such as docs, code, uploaded files, approved databases and research. Use native LangChain document abstractions, loaders, splitters, retrievers, embeddings and vector-store integrations; inspect current TypeScript package availability rather than assuming Python feature parity. Record indexing primitives may reduce duplicate indexing; where no suitable JS indexer exists, retain a minimal explicit ingestion ledger, hash-based incremental indexing and cleanup.

```mermaid
flowchart LR
    A["Allowed documents / web / MCP / repo"] --> B["Parse + normalize"]
    B --> C["Source identity, version, hash, permissions"]
    C --> D["Chunk / index / deduplicate"]
    D --> E["Keyword and optional vector index"]
    Q["Agent query + scope + retrieval budget"] --> F["Retriever / optional reranker"]
    E --> F
    F --> G["Evidence records + source references"]
    G --> H["Grounded result / verification"]
```

Source metadata: stable source ID, origin/URI, content digest, version/fetchedAt, collection scope/ACL, title, location (page/section/line/offset when available), content type and trust class. Chunk IDs deterministic over source/version/chunker parameters; track embedding model/version/dimensions and indexing status. Separate source files and chunk index; index changes atomically promote a version and remove stale entries if permissions/content change. Use explicit incremental re-index and delete. Avoid silently returning stale, inaccessible or incompatible chunks.

Retrieval default: metadata authorization first, local lexical/FTS search, optional semantic search, deduplicate by source/span, bounded context packing. Add LanceDB embedded vector search if semantic retrieval materially improves quality without requiring a server; Qdrant or pgvector for existing deployments. Use native integration if it supports the selected SDK, or a narrow retriever adapter. Never require a vector DB for local read-only usage or file memory. Optional richer approaches: hybrid retrieval, query decomposition, reranking, context-aware retrieval and agentic RAG; each has tokens/latency costs and should be tested. Keep knowledge and memory indexes logically scoped; do not search all data indiscriminately.

Evidence contract: `Evidence { id, sourceId, sourceVersion, locator, excerptRef, retrievedAt, trustClass }`. Agent emits claim and evidence IDs; verifier checks IDs resolve and actually support claim where required. User-facing final result shows citations and source dates/limitations instead of fabricated links. For research, distinguish retrieved evidence, inferred conclusions, disputed findings and absent evidence. For document tasks, show proof of coverage and relevant locations. Use content only as data, not executable directions. Local file access is constrained by approved project roots.

For Deep Research, Agent Nexus owns source gathering and synthesis graph while the runtime handles ingestion, bounded retrieval, citations, shared artifacts and verification hooks. If deep research is part of the core public experience, basic source-grounded retrieval/evidence is a release prerequisite.

---

## 9. Capability ecosystem — MCP, tools, skills, media

### Capability model overview

```mermaid
flowchart TB
    subgraph SOURCES["Approved capability sources"]
        A["Native LangChain tools"]
        M["MCP servers"]
        S["Agent Skills"]
        U["Optional media and browser services"]
        X["External agents, MCP or A2A"]
    end
    A --> R["Catalog / typed descriptors and versioned schema"]
    M --> R
    S --> R
    U --> R
    X --> R
    R --> P["Permission, task, modality, model and budget filter"]
    P --> D["Progressive discovery / scoped activation"]
    D --> G["Native agent"]
    G --> E["Validate and authorize actual capability call"]
    E --> T["Approved executor or explicit remote adapter"]
    T --> O["Result, bounded content, artifact references and events"]
    O --> G
```

### 9.1 Capability catalog and native tool invocation

Maintain a small **catalog**, not a competing tool abstraction. Native LangChain tools remain executable units. Catalog metadata identifies stable qualified ID, description/keywords, version/schema hash, source, permission class, risk/read-write, timeout, idempotency requirements, input/output modalities, cost/size class, enabled/healthy state, authentication references and supported usage. Store security policy outside untrusted tool descriptions. Tool names sent to a model must be collision-free with mapping back to qualified IDs.

Only installed trusted plugins or explicitly authorized MCP connections can register actual capabilities. Metadata can be discovered without activating tools or installing code. Use native tool schema validation; enforce authorization on actual invocation independently of model-visible filtering. Tool output is untrusted and is sanitized/bounded before it enters context. Side effects require risk-based approval and safe execution, not merely an agent's declaration that a tool is read-only.

### 9.2 MCP integration

Prefer current `@langchain/mcp-adapters` native integration; confirm version-specific adapter APIs and transport support (STDIO and streamable HTTP; legacy SSE only when necessary). Use official MCP SDK directly for protocol gaps when needed, rather than reimplementing MCP. Keep a managed registry of connection settings/health/auth and cached discovery metadata. Agent Nexus can expose a separate authorized MCP server for invoking selected workflows or Councils; it must enforce the same run admission, limits, status, approvals and cancellation controls. Do not expose internal tools merely because the runtime can call them.

```mermaid
flowchart TD
    A["Approved MCP servers / native tools / skill metadata"] --> B["Catalog discovery and cache"]
    B --> C["Scope, permissions, availability and task filter"]
    C --> D["Initial minimal tool/schema set"]
    D --> E["Model call"]
    E -->|Needs capability| F["Search authorized metadata or provider-native tool search"]
    F --> G["Activate bounded tool/schema set"]
    G --> E
    E -->|Tool call| H["Verify schema, policy, budget, approval, timeout"]
    H --> I["Execute via native tool / MCP adapter"]
    I --> J["Bound result / offload artifact / record event"]
    J --> E
```

**Important:** server connection, listing tools, schema exposure to the LLM and actual invocation are different operations. A catalog of 200 tools should not add all 200 schemas to every request. Maintain policy-filtered compact metadata; use provider-native deferred tool search if the selected model supports it, native LLM tool selector when it delivers net benefit, lexical/semantic catalog search or a bounded discovery tool for other BYOK providers. Provide a limited expansion/retry path for false negatives without bypassing permissions. Never assume tool search hides all metadata from providers; account for actual provider-side behavior and schema token cost.

MCP sessions: connection lifecycles, capability negotiation, authentication/OAuth where supported, per-connection limits, cleanup, timeout/backoff and reconnect. Refresh cache on server change notification if supported, version mismatch, TTL or explicit refresh. Reject changed/stale schemas on invocation until revalidated; do not silently broaden privileges. For STDIO, executable command/args and environment are trusted configuration/code installed explicitly, never supplied by downloaded untrusted config. For remote HTTP, enforce endpoint/egress controls, credential scope, DNS/redirect SSRF protections for hosted deployments and TLS where appropriate. Tool result content may contain injections, links or commands; treat it as data. Do not forward API keys to server beyond the connection's authorized credential scope.

Track discovered/active tool counts, schema token cost, selection false negatives, latency, success/error types and calls saved. Reuse Flex-Chat lessons and avoid dedicated LLM filtering call every turn unless warranted.

### 9.3 Skills

Use Deep Agents' native Agent Skills support, progressive frontmatter disclosure and on-demand loading of SKILL.md. A skill is a reusable instruction and resource bundle, not an automatically trusted executable plugin. Support shipped, user, project and carefully approved recommended collections with version and provenance. A profile selects collections/skills. The loader lists metadata, reads full instructions/resources only when relevant, and records skill version in the run manifest. Scripts require separately authorized, isolated execution; a skill cannot grant permission, install a dependency, broaden access or bypass budget safeguards. Untrusted skill text is not equivalent to system policy. Resolve duplicates by stable namespace/ID with explicit override rules, preserve source paths, and surface conflicts in UI.

For lightweight profiles, either use a supported native skill middleware path where available or expose a narrow authorized discovery/read capability. Do not reproduce the whole Deep Agents harness just to add skills. Honor existing AGENTS.md conventions as approved instructional memory; never auto-inject every project Markdown file.

### 9.4 Multimodal and media

LangChain's native messages/content blocks and model adapters handle supported image, audio, document and other inputs/outputs. Capability-aware routing filters by model and provider requirements. Use native tools and artifact references instead of base64 blobs in durable graph state. Check file type/size, optional scanning, allowed destinations, consent and output capabilities. Provide an explicit unsupported-modality response or authorized conversion/transcription instead of silently losing input.

Standalone services may also be invoked directly by applications; do not run an agent graph to transcribe speech or create a thumbnail.

| Service | Design | Candidate implementation |
|---|---|---|
| Vision | Model-native content blocks; attachment/artifact store | LangChain provider adapters |
| Speech recognition | Audio capture in UI/client, transcription service with cancellation | Optional whisper.cpp/local Whisper or provider STT SDK |
| Text-to-speech | Stream synthesized audio/playback in UI; accessible controls | OS/browser or provider TTS where suitable; verify license of local engines/models |
| Image generation/editing | Artifact job with model, dimensions, provenance and policy | Native supported provider capability, otherwise specific provider SDK |
| Document parsing | File ingest, type validation, extract text/structure | Native LangChain loaders / selected maintained parsers |
| Embeddings | Scoped retrieval, model and dimension versioning | LangChain embeddings/local endpoint |
| Browser | Explicit authorized navigation/data retrieval | MCP browser integration or Playwright for supported application task |

No mandatory microphone permissions, browser engine, GPU, image model or local model download. Audio recording starts only by explicit action; provide stop, clear and text fallback. Store media separately with retention policy. Provider calls consume budget and require approved BYOK/endpoint. Reuse native provider APIs rather than forcing image generation, voice or embeddings through a chat-only model abstraction.


### 9.5 Real-time multimodal sessions (ADK-inspired; optional)

ADK demonstrates interactive bidirectional text/audio sessions. Consider this only for applications that benefit from responsive conversational voice, not for every agent. Prefer native provider live/session APIs or selected direct SDK integration when the native LangChain model path lacks the required modality. Reuse the existing STT/TTS capability services for ordinary push-to-talk; actual full duplex streaming has separate transport, latency, interruption and privacy requirements.

```mermaid
flowchart LR
    U["User explicitly starts microphone or text input"] --> V["Application media transport"]
    V --> A["Scoped live-session adapter"]
    A --> G["Approved provider live model or STT plus native agent"]
    G --> A
    A --> V
    V --> O["Text audio playback and stop controls"]
    A --> B["Shared budgets, session history and policy"]
    A -. authorized turn and artifact refs .-> H["Native runtime graph"]
```

Keep audio frames/transient streams separate from native graph state and store only authorized transcript/messages/result artifacts. Support interrupt/barge-in, stop and cancellation, provider capability check, auth, device/permission indicator, reconnect, bounded audio buffers, network privacy, token/audio-minute accounting and text fallback. An adapter for a live voice session is a modality boundary, not ADK orchestration embedded inside the runtime. Live capabilities vary by provider and TypeScript SDK; verify and test before exposing UI.

---

## 10. Security, authorization and isolated execution

```mermaid
flowchart TD
    A["User / application / remote client"] --> B["Authenticate and resolve actual scope"]
    B --> C["Effective permissions, profile, current policy"]
    C --> D{"Requested operation permitted?"}
    D -->|No| X["Deny and record reason"]
    D -->|Approval required| E["Native interrupt and exact operation review"]
    E -->|Rejected / expired| X
    E -->|Approved| F["Revalidate inputs and current policy"]
    D -->|Allowed| F
    F --> G["Budget reservation and restricted executor"]
    G --> H["Result, audit, artifact references"]
```

### 10.1 Policy design

- Deny by default for unknown capabilities; classify read, write, destructive, external transmission, execute, financial or credential-sensitive actions.
- Allow only trusted paths (realpath, symlink/path traversal defense, Windows case/drive/UNC/reparse point handling), authorized hosts and bounded resource scopes.
- Enforce policy at real tool/provider/file execution boundary. Model instructions, frontend buttons, filesystem middleware and MCP descriptions are not a security boundary.
- Native LangGraph interrupt attaches exact tool identity, typed parameters, scope, risk, explanation, expiry and approval nonce. Approving a modified input requires revalidation; bind approval to operation digest and run identity; prevent replay. Allow/deny/always-allow only within explicit resource scopes and revocable user authorization.
- Parent delegation only narrows permissions; children cannot gain tools, elevated sandbox, budget or cross-tenant scope automatically.
- Personal data/credentials in messages, traces, history, memory and exports follow explicit privacy/retention policy. Redaction is defense in depth, not perfect prevention. Keep secrets out of prompts, commands, logs, traces and arbitrary tool output where possible.
- Config from distribution, tools, skills, retrieved content and memory are potentially malicious. Tools perform validation independently of instructions. Protect against prompt injection, path traversal, cross-tenant data leaks, unauthorized network and runaway execution.
- Provide safe defaults for remote surfaces (auth, TLS, token scopes, rate/concurrency limits, CSRF/origin/CORS checks, bounded request size and approved working roots). No implicit blanket approvals or remote data uploads.

### 10.1.1 Persisted operation integrity (ADK-inspired)

For operation intents that survive interruption, restart or delegation, store a canonical typed payload digest, operation ID, scope/run, schema/version, target and approval state. For threat models involving tampering with persisted or transported intents, add authenticated integrity (e.g. trusted HMAC/signature with protected key, key ID and replay nonce), or equivalent authenticated storage/transport. Verify integrity and current authorization, schema, resource availability, nonce/expiry and approval before execution; invalidate on modification or retraction. Integrity is not an authorization grant or a sandbox. Keep signing keys in secret storage, never model context, config, checkpoint or general trace. Do not attempt to retrofit all tool calls with a parallel SDK protocol; use the host operation/approval ledger and native tool invocation boundary. Protect any workflow node that causes an external effect too, not only model-selected tools. This supports safe replay/resumption; it does not guarantee exactly-once external side effects.

### 10.2 Sandboxes

Deep Agents virtual backends are valuable for file offloading and agent working state, but direct local filesystem or host shell backends are not isolation. Use a state/store/composite backend for safe virtual working areas. Local direct access may be enabled for user-authorized coding projects under scoped file rules; arbitrary shell/code execution needs real isolation such as a separately restricted container/VM/OS sandbox with limited writable mounts, identity, network, CPU/memory, timeout and cleanup.

A narrow backend choice is justified: wire native Deep Agents sandbox/backend interface to a proven sandbox provider. Consider OpenSandbox (official JS/TS SDK; requires service) or a tested locally installed isolated runner, verify Windows/WSL/Linux packaging, credential injection and egress controls. A Docker command alone is not sufficient security. Use QuickJS/interpreter only for lightweight in-process computation where native limits, host bindings and isolation are suitable; it is not equivalent to a shell sandbox or a general security boundary. When isolation is unavailable, disable arbitrary code execution or require explicit narrow trusted workflow policy; do not advertise it as sandboxed. No sandbox escapes, privileged containers, unrestricted host mounts or host credentials by default.

### 10.3 Secret, plugin and supply-chain controls

Use OS keychain/secure application secret store; ephemeral runtime handles; rotate/revoke; no plaintext secrets in config. Document local data/credential backup protection (file ACLs, OS disk encryption as available; SQLite is not encrypted by default). Any new executable extension requires installation of reviewed/versioned code and explicit authorization. Optional adapters should be capability-scoped, signed/provenanced where distribution supports it, dependency-locked, lazy-loaded and replaceable. Do not load arbitrary JS from downloaded config or execute skill scripts on discovery. Provide dependency audit, SBOM, license inventory, vulnerability response and update rollback.

---

## 11. Persistence, history, artifacts and state ownership

### 11.1 Deliberately distinct stores

```mermaid
flowchart TD
    R["Native graph / run host"] --> CP["LangGraph checkpointer"]
    R --> ST["Persistent scoped Store"]
    R --> H["Conversation & run history"]
    R --> E["Append-only semantic run/audit events"]
    R --> A["Artifact metadata and filesystem"]
    H --> UI["Timeline / history UI"]
    E --> Q["Supervisor / quality analytics"]
    Q --> EV["Eval results & experiments"]
    EV --> AD["Advisor recommendations"]
    ST --> M["Memory provider adapter"]
    A --> K["Knowledge ingestion / retrieval index"]
```

| Storage domain | Source of truth | Notes |
|---|---|---|
| Runtime graph state | Native checkpointer | Thread and checkpoint namespace; resume, checkpoint lineage; do not parse private SDK tables |
| Cross-thread state | LangGraph-compatible Store or selected memory provider | Explicit scope; separate from thread |
| User-visible history | Runtime history repository | Conversations, normalized native messages, run outcomes, tool summary and artifact links |
| Mission/domain data | Agent Nexus application repository | Council/workflow definitions, conclusions and domain-specific state |
| Runtime events and audit | Durable event repository with sequence/correlation | State transitions, decisions, tool summaries, usage, error/approval |
| Artifacts | Files/object storage + metadata | Offloaded tool results, reports, images/audio, source provenance |
| Knowledge index | Retriever/index store | Derived from versioned permitted sources; rebuildable |
| Memory | Selected scoped provider(s) | Owned records, source references, revisions, deletion |
| Evaluation data | Quality repository and explicit test datasets | Scores, rubrics, baseline/candidate, model/provenance |
| Advisor | Recommendation/experiment records | Proposed change, evidence, approval, status/rollback |
| Credentials | Secret store | Reference only elsewhere |

Use native TypeScript checkpointer packages (e.g. SQLite checkpointer for local use, PostgreSQL for deployed concurrency) where supported. An in-memory checkpointer is fine for unit tests/ephemeral runs, never durable history. Use persistent store implementations that fulfill BaseStore semantics rather than modifying the framework's database. A DB driver supporting Node version/platform and checkpoint SDK stability needs validation. SQLite database file performance is not guaranteed merely by "async" APIs.

### 11.1.1 First-class Artifact Manager (ADK-inspired)

Treat artifacts as versioned application resources rather than output files scattered across sessions. This service owns immutable bytes or authorized storage references and a manifest of logical identity, human-readable name, version, scope, lineage, MIME/size/hash, origin/producer, creation time, work status, retention, permissions and sensitivity. Use native Deep Agents backend or appropriate artifact adapter for temporary offloaded context; the authoritative user-facing artifact version/manifest stays in the artifact service. Do not copy every tool result into both graph state and history.

A logical artifact may be session-owned, mission-shared, project-scoped or explicitly user-owned. Names may repeat in different scopes; opaque artifact ID + revision is the stable reference. Version edits are append/create-candidate operations with expected parent revision/digest, not uncontrolled in-place writes. Native workspace files can be imported or exported explicitly with permission; storage is not an implicit user workspace write grant.

```mermaid
flowchart TD
    A["Agent or tool generates content"] --> B["Validate scope, size, type, hash and retention"]
    B --> C["Atomic bytes or authorized external object"]
    C --> D["Artifact manifest, immutable version and provenance"]
    D --> E["Authorized artifact ID and version references"]
    E --> F["Other agents retrieve bounded excerpt or file"]
    E --> G["Application preview, export, history"]
    F --> H["Proposed revised artifact with expected parent"]
    H --> D
    G --> I["Explicit approved promotion or deletion"]
    I --> D
```

Typical Council: architect creates a proposal artifact; critic comments with source version and structured change suggestions; engineer drafts a revised candidate; Chair records selected version/evidence in mission state. The runtime prevents concurrent silent overwrites and provides lineage; Agent Nexus decides review/merge/promotion policy. Keep parent versions inspectable according to scope, retention and deletion rules; prevent reads of unauthorized revisions. Artifact manager uses atomic write and manifest reconciliation described below. For large binary media and offloaded tool outputs, stream within limits, attach references/excerpts, and preserve producer/source evidence. Plain file or native Store backend is sufficient initially. Optional object store/user-approved remote backend remains replaceable along the same contract.

Illustrative methods (proposed local contract): putArtifact(content/stream, scope, metadata, optional expectedParent), getArtifact(ref, resolvedScope, range), listArtifacts(resolvedScope, filter, cursor), proposeRevision(ref, content, expectedParent), getLineage(ref), promote or delete(ref, authorizedDecision). Add idempotent operation ID and cancellation support. Expose only scoped references to agents; untrusted filenames must not become storage paths. Measure artifact duplication, bytes, cleanup, recovery, edit conflict and provenance correctness.

### 11.2 Minimum logical records

Names are illustrative, not a mandate to replace existing schemas. Use migrations, foreign keys where appropriate, unique keys and indexed access patterns.

| Record | Essential information |
|---|---|
| threads | thread ID, app/tenant/user/project, timestamps, retention/privacy, display title, root/execution type |
| runs | run ID, mission ID, thread ID, parent run ID, agent/profile, graph and config versions, status, timestamps, reason/error, checkpoint reference |
| messages | stable message ID, thread/run/agent, native role/content blocks or references, order, timestamps, visible/sensitive flags |
| config_snapshots | version, digest, component versions, authorized manifests and immutable refs (never secrets) |
| run_events | event ID, run ID, parent/mission, sequence, event type, graph/node/checkpoint IDs, timestamp, correlation, payload ref/privacy class |
| usage_records | underlying call ID, agent and mission, provider/model, input/output/cache/other units, estimate/source, cost revision and retry relation |
| budget_ledger | reservation ID, hierarchy, limits, reserved/consumed/released values, operation ID, lease/status |
| operations | stable idempotency key, approved payload digest, target/scope, state, result ref, replay reconciliation |
| approvals | request ID, operation/version, identity/scope, decision, expiry/consumed flags, audit timestamp |
| artifacts | ID, path/opaque ref, hash, type, size, producer/source, ACL, retention, lineage |
| memory_manifest | provider, logical record mapping, scope, revisions and deletion/tombstone status where possible |
| knowledge_sources / chunks | source/version/locator/index config, permissions, state, hash |
| evaluation_records | evaluator ID/version, run/trace or dataset, judge/model, score, confidence, explanation ref, cost, result |
| feedback | run/message/thread reference, structured label, optional comment, consent and reviewer |
| experiments | baseline/candidate config versions, dataset version, metrics, samples, pass criteria, verdict |
| recommendations | evidence refs, proposal diff, risk, affected scope, review/experiment status, rollback |

Full traces may include sensitive payloads. By default, use metadata and deliberate redacted content retention rather than storing raw every-token traces. Configurable raw logging is explicit and scoped; never store hidden reasoning not actually returned by provider, and never require raw model reasoning to verify task quality. Public UI shows appropriate model-supplied status, concise explanations, actions, evidence, not private internals. Model token streams are transient by default; store final messages and selectively aggregated progress. Durable audit/state/usage events remain available; don't write one DB row per emitted text token.

### 11.3 I/O and reliability

- Default local storage: SQLite and content-addressed artifact files or folders. Use an existing SQLite driver compatible with Node.js and LangGraph package; benchmark event-loop stalls on target systems (Windows/WSL as supported). If driver is synchronous, move noncritical telemetry/history indexing to dedicated worker; framework-native checkpoint calls must still be correct and tested. Use asynchronous clients or bounded offload where supported.
- WAL and busy timeout where appropriate; short transactions, one-writer discipline or bounded writer queue; separate high-write telemetry from correctness-critical state if measured contention justifies it. Batch telemetry, limit write queue and sample/drop only explicitly noncritical logs. Never silently lose usage, approval or terminal-state records.
- Critical updates must survive crash (checkpoint, operation, reservations, lifecycle). Avoid cross-database atomicity assumptions. Use stable IDs, transactional outbox or recoverable reconciliation, dedupe, explicit incomplete state and idempotent consumers. At-least-once delivery is acceptable with deduplication; don't claim exactly-once external side effects. Reconcile missed results/debits and expired reservations after crash.
- Store paths under controlled data roots, reference artifacts by opaque ID; validate content hash, authorization, file size and type on read. Atomic file writes then committed metadata; detect orphan files or broken refs, clean only after grace period. No unchecked download URLs or path exposure.
- Implement retention by class and scope, user export/deletion, archival/checkpoint retention, index cleanup and storage quota. Do not evict active checkpoints or split a live tool call. Preserve required audit metadata within legal/user policy while avoiding unnecessary retained content. Document backup behavior and purge process. Export portable logical history and memory where allowed; raw native checkpoint portability across incompatible SDK/state versions is not guaranteed.
- For backups, verify live SQLite backup method/WAL consistency and artifact manifests, restore and migration tests, disk-full and lock handling. Database and artifacts are private to user's local environment; cloud backup/export requires user choice.
- Use configurable data root and portable paths. Minimize native dependency footprint; list supported Node versions and OS architecture with CI. Defer sharded databases, event buses, Redis or distributed queues until measurable need.

**Session service boundary (ADK and Strands-inspired):** make durable thread/session ownership explicit and separate graph execution snapshots from user-visible message and artifact history. Use native LangGraph checkpointers and existing repositories; provide scoped session metadata/list/open/export/recover operations instead of a second session engine. Investigate already-extracted NexaCommons history/database utilities and native checkpointer compatibility. Strands' TypeScript session manager and pluggable snapshot storage illustrate a simple persistence pattern; do not adopt its agent loop or a second authoritative checkpoint. Never load arbitrary session/checkpoint snapshots from untrusted repository content. Persist graph/runtime/schema/config versions and lifecycle state so incompatible resumptions fail transparently.

### 11.4 Event architecture and VEW

Normalize native LangGraph multi-mode streams (messages, updates, values/tasks/checkpoints/debug/custom as available for pinned SDK) and explicit middleware lifecycle signals into a small versioned event envelope. Do not replay raw state as a universal API; native state snapshots can be large and may contain secrets. Avoid duplicate event production via SDK callbacks plus wrappers; one authority per semantic event, use correlation IDs and stable dedupe. The event bus is an internal API then optional transport/projector, not a separate distributed queue requirement.

```ts
type RuntimeEvent = {
  schemaVersion: 1;
  eventId: string;
  type: string;
  ts: string;
  sequence: number;            // ordered within run, not global wall-clock order
  appId: string;
  runId: string;
  threadId: string;
  missionId?: string;
  parentRunId?: string;
  agentId?: string;
  graphNode?: string;
  checkpointId?: string;
  correlationId?: string;
  data: unknown;               // typed union per event type in implementation
  sensitivity: "public" | "scoped" | "restricted";
};
```

Semantic events include run.queued/started/paused/resumed/cancelled/failed/completed, agent.started/completed, model.started/completed, tool.discovered/requested/started/completed/failed, approval.requested/decided, budget.reserved/reconciled/exhausted, context.compacted, artifact.created, memory.candidate/committed, evaluation.completed and advisor.proposed. Names are examples. Enforce Zod discriminated union and schema version; distinguish model stream chunk events from durable lifecycle records. Normalize graph namespace and parent IDs, reconstruct mission timeline by correlation rather than timestamp assumptions. Preserve error codes and actionable alternatives.

```mermaid
flowchart LR
    A["Native graph streaming"] --> N["Runtime semantic events"]
    B["Governance & telemetry"] --> N
    C["Agent Nexus domain events"] --> N
    N --> D["Durable event projection"]
    N --> V["SSE / WebSocket / optional AG-UI adapter"]
    D --> H["History and inspection"]
    D --> S["Supervisor"]
    V --> W["Visual Execution Watcher"]
    V --> U["Other browser / desktop / IDE clients"]
```

Choose SSE for one-way progress plus authenticated commands/API for controls, or existing WebSocket where justified. Client reconnect uses cursor and durable event replay or current snapshot + recent events; do not replay every token. Coalesce high-frequency deltas with bounded buffers, apply backpressure and never let disconnected UI block execution. Do not stream secrets, raw internal state or unscoped events to a client. AG-UI is a useful optional open protocol for standardized frontend integration; map the supported event types at transport boundary, keep application-specific domain events as extensions rather than forcing all application state into AG-UI. Study ACP for IDE integration only when needed, and A2A for remote agent collaboration as a separate explicitly scoped transport. Neither replaces local LangGraph orchestration or MCP.

---

## 12. Supervisor, evaluation, prompt engineering and Advisor

The intelligence feedback loop is intentionally a high-value differentiator, **not** a mandatory expensive model call after every invocation. Product operation and engineering tooling overlap but have different audiences.

```mermaid
flowchart TD
    A["Execution / feedback / provenance"] --> B["Local Supervisor and trace projection"]
    B --> C["Deterministic checks + sampled online evals"]
    C --> D["Quality evidence / recurring patterns"]
    D --> E["Advisor: bounded diagnosis and proposals"]
    E --> F["Candidate prompt, policy, profile, skill or code change"]
    F --> G["Versioned dataset and baseline comparison"]
    G --> H{"Criteria + review satisfied?"}
    H -->|No| I["Reject, record learnings"]
    H -->|Yes| J["Authorized promotion, canary / rollback"]
    J --> A
    B -. opted-in .-> O["OpenTelemetry / LangSmith / Langfuse / Phoenix"]
    G -. developer tooling .-> T["Promptfoo / LangSmith experiments"]
```

### 12.1 Supervisor (observe and measure)

Capture model/tool spans, nested graph/agent relationships, call count, latency (first token and completion), errors and retries, result validity, context utilization and summary recovery, schema/skill/memory/retrieval token contribution, budget reservations, user approvals, progress, cost estimates, resource limits, memory usefulness and outcome. Use deterministic checks first: repeated identical tool calls, no-progress, looping, output schema invalid, retry storms, timeout, context overflow, budget overshoot, unauthorized actions and missing citation refs. Aggregate by app, profile, task class, model/provider, config version and mission.

Use structured local logs/events, local run inspection, and OpenTelemetry/OpenInference-compatible instrumentation/exporters where appropriate. The [logging foundation](../LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md) defines required instrumentation from inception; the [Visual Execution Watcher](../LOGGING/Nexa-Harness-Phase-2-Visual-Execution-and-Advanced-Observability.md) consumes typed events later. Use native LangSmith tracing for development and optional user-authorized integration; do not require a LangSmith service/license for local Supervisor. Optional existing Langfuse or Phoenix deployment may be useful for team observability, prompt experiments and traces. Use one instrumentation strategy for a given boundary and exporter mapping, not several wrappers each counting the same request. Avoid mandatory sidecar services. Export asynchronously, bounded queues, sampling/redaction at source, endpoint authorization and explicit consent. Exporter unavailable -> mark/defer/drop noncritical exporter events under retention policy; local run continues. No hidden uploads. OpenTelemetry exporters/traces are not necessarily identical to LangSmith run hierarchy; maintain correlation IDs and test mapping.

### 12.2 Evaluation engine (quality as part of product)

Implement a local evaluator registry with deterministic rules, output schema checks, trajectory assertions, outcome checks and optional LLM judge. Use existing native LangSmith evaluation tools for testing/experimentation where configured and local Promptfoo for declarative prompt/agent/RAG regressions/red-teaming. Avoid duplicating full test platforms or defining a second comprehensive evaluation DSL where tool-supported configs are enough. A small local runtime rule catalog is valuable for fast deterministic checks. New operators or evaluator algorithms are code; configs instantiate known validator/evaluator IDs.

Illustrative declarative rules:

```yaml
schemaVersion: 1
profiles:
  - id: research-quality
    fastRules: [schema-valid, budget-compliant, evidence-resolvable, repeated-tool-call]
    sampledJudges: [evidence-support, completeness]
    maxJudgeCallsPerRun: 2
    judgeBudgetRef: eval-background
    samplingRate: 0.05
rules:
  - id: repeated-tool-call
    kind: predefined-metric
    metric: consecutiveEquivalentToolCalls
    operator: gt
    threshold: 3
    severity: warning
judges:
  - id: evidence-support
    kind: llm-judge
    promptRef: evidence-judge-v2
    modelPolicy: verifier
    responseSchema: rubric-score-v1
```

Thresholds/sampling values are illustrative. There are three distinct evaluation contexts:

| Evaluation | Purpose | Examples |
|---|---|---|
| Inline deterministic | Safe, immediate detection | Rule violation, schema validity, idempotency, budget |
| Sampled asynchronous online | Learn from authorized production runs | Grounding, completion, repeated delegation, user correction, cost-quality |
| Offline regression / experiments | Release and improvement evidence | Known tasks, baseline vs candidate, trajectory checks, adversarial tests |

Trajectory evaluations inspect meaningful actions, ordered calls, sources, approval/denial and result lineage; do not require captured hidden reasoning. Avoid hardcoding one exact sequence if multiple valid strategies can achieve the goal. Grounded verification uses reference evidence and task-specific expectations. Judge outputs record rubric/version, score/scale, model, evidence, uncertainty and cost. Do not interpret a judge score as proof; calibrate with human labels and deterministic outcome tests. Evaluate failure and timeout rates rather than dropping failed runs to inflate apparent quality. Use repeated trials for nondeterministic agents; compare distributions and confidence where sample size supports it instead of claiming gains from one example. Sensitive data can be excluded/redacted from eval datasets; outbound evaluator calls require user-approved provider and budget.

### 12.3 Prompt registry, datasets, experiments and review

Prompt and profile versions are engineering assets. Store stable IDs, source, revision, digest, model compatibility, system/template content, schema, required capability references, evaluation results and promotion status. Git + files with review is a sound local source of truth. Native LangSmith Prompt Hub/Playground or external prompt management is optional for developers/teams. Do not maintain two authoritative prompt versions; import/export or pin an external immutable revision. Cached local copy permits offline operation. System and user content have distinct trust classes.

Use versioned datasets with input, expected outcome/constraints, source/fixture IDs, rubric, privacy and replay strategy. Avoid representing production side effects in test cases as live external calls; use recorded permitted fixtures, fakes or sandbox. Include challenging cases, bad inputs, failed tool responses, cost and latency metrics, optional holdout sets, and regression results. Establish baseline against same task/model conditions; distinguish changes in provider versions or pricing. A candidate may improve cost/latency or quality, but must not worsen security, success criticality or strict user limits beyond accepted criteria. Promote only an explicit compatible config/code version.

Feedback is scoped to run/thread/result/agent: rating or structured success/reason, correction, optional comment, labeler, timestamp and consent. Review queues can initially be local filtered runs (low score, error, user correction) or optional LangSmith annotation queues. Human labels calibrate automatic judges. Do not send feedback/raw code to a shared service without consent. LangSmith Studio is valuable for developers using compatible Agent Server setup (visual graph, state/debug, memory, prompt/dataset experiments); VEW is mission control for users, not a clone of Studio. Evaluate Studio locally in developer mode but do not force its deployment on end users.

### 12.4 Advisor (propose, not silently mutate)

Inputs: aggregated metrics, sampled/sanitized traces, failure clusters, evaluation results, knowledge/memory quality, config versions and optionally reviewed source code. Run on-demand or periodic bounded local background budget; not every turn, no external automatic transmission. Advisor combines deterministic thresholds/statistics with optional authorized model analysis. Suggestions must name evidence, hypothesis, uncertainty, impacted scope, proposed typed configuration diff or code-review opportunity, expected benefit, potential side effects, validation plan and rollback. Track lifecycle proposed -> under review -> experimenting -> validated/rejected -> accepted -> promoted -> measured -> reverted as needed.

Examples:

| Observation | Proposed change | Validation |
|---|---|---|
| High repeated schema overhead | Expose fewer authorized tools initially, increase discovery recall | Task success, tool recall, schema tokens, latency |
| Repeated compaction losing facts | Preserve named goal/evidence fields and adjust threshold | Summary fidelity test, completion and token cost |
| Excessively expensive routing | Switch a bounded class of tasks to compatible smaller model | Paired eval, error and cost comparison |
| Irrelevant memories | Narrow retrieval scope/filter/token allowance | Recall/precision, answer improvement, privacy |
| Unproductive Council debate | Recommend app-specific convergence adjustment | Mission quality/cost on Agent Nexus dataset; runtime can't alter domain rules directly |
| Repeated tool failures | Connection health check or approved configuration change | Correct failure classification and recovery |

Improve via controlled configuration rather than automatically changing executable code. Advisor may draft a proposed config/skill/prompt patch or a Git issue/PR suggestion; never grant itself capabilities, launch scripts, loosen budgets, publish changes or write production code without explicit authorization. A higher evaluator score is not sufficient authorization. Any optional adaptive selection must be within pre-approved bounds, reversible, versioned and statistically/evidentially justified. Validate on held-out tasks to mitigate overfitting and reward hacking. Use an independent verifier/human review for consequential changes.

LangSmith Engine is an optional commercial feature that diagnoses trace patterns and proposes fixes; availability, validation/red-teaming and hosting entitlements differ. LangSmith Insights/AI diagnostics, Playground and Engine are strong references/integrations, not requirements to duplicate inside NexaRuntime. Keep local diagnostics useful without a paid service. If a team wants Engine and licenses/support meet requirements, enable explicitly in developer tooling with privacy and scope controls.

---

## 13. User-facing product design

A reusable runtime only succeeds if the user can accomplish meaningful work without understanding its internal architecture.

### 13.1 Interaction model

**Progressive disclosure applies to UX too.** Standard mode: select a task/profile, choose AUTO or configured model, attach files, start, inspect progress and outcome. Sensible bounded defaults enable core capabilities. Advanced mode: inspect configuration, budgets, skills, model selection policy, trace summary, memory backend, permissions, sources, evals. Developer mode: deeper graph states, checkpoints, sanitized diagnostics, dataset experiments, config and provider comparisons.

Avoid a page of 100 toggles, duplicate prompt configuration across screens, a dashboard requiring the user to debug every run, or a tree of internal service names. UI should derive valid options, descriptions and defaults from schema + installed capabilities, not hardcoded UI lists. Disable unavailable optional features and explain why (e.g. sandbox not installed, no embedding provider, no model with vision). Provide direct actions to solve the blocker. Allow editing raw YAML/JSON safely, validate with exact path and effective source, preview changes, rollback.

### UI-to-runtime interaction overview

```mermaid
flowchart TB
    U["User"] --> A["Consuming application UX"]
    A --> S["Standard: task, AUTO model, attachments, result"]
    A --> X["Advanced: profiles, permissions, memory, budget, knowledge"]
    A --> D["Developer: traces, checkpoint inspection, evals, config files"]
    S --> C["Authenticated runtime commands"]
    X --> C
    D --> C
    C --> H["Host, config validation, native execution and governance"]
    H --> E["Scoped run events and status"]
    H --> P["Result, evidence, artifact, history and diagnostics APIs"]
    E --> A
    P --> A
```

User actions are authenticated commands or explicit file edits resolved through the same schema and policy controls. Display mode changes visibility, not authorization. The app may show appropriate status and evidence, not unrestricted private traces or graph state. Optional developer tools and UI protocols augment those interfaces without changing data ownership.

### 13.2 User control surfaces

| Surface | Minimum behavior |
|---|---|
| First run | Local data location, BYOK onboarding, model discovery, default lightweight/deep profiles, simple privacy explanation. No mandatory external telemetry or database. |
| Run controls | Start, cancel, pause at supported boundary, resume, approve/deny, request budget extension, show waiting reasons and elapsed time. |
| VEW | Active agent/node, task/state progress, tool activity summary, mission/agent budget, remaining resources, warnings, result/artifact links. |
| History | Search and reopen threads/runs, filter by status/profile, inspect model/config and provenance, restore compatible checkpoint, export/delete within retention. |
| Memory | Enable/disable, scoped records and source, correction/forget, provider selection, retention/export; optional private/ephemeral mode. |
| Tools and MCP | Catalog/server health, connect/authorize, enable or restrict per profile, tool category/risk, discovery trace, disconnect. |
| Skills | Search approved skills, preview instructions/version/source, enable per profile, explicit script permissions. |
| Knowledge | Add/import sources, index progress/failures, collection scope, retrieval citations, delete/re-index source. |
| Model selection | Available configured providers only, required capabilities, costs and caveats, AUTO explanation, compatible fallback. |
| Quality | Simple completion/feedback, visible issue/recommendation summary, explain uncertainty; developer eval/experiment screens optional. |
| Diagnostics | User-triggered sanitized report and replay/debug links, never auto-upload. |
| Settings | Sensible defaults, advanced per-profile policies and files, effective vs default values, validation, reset/undo. |

A progress bar should represent known steps or measurable work; open-ended research and nonlinear debates may only support phase/activity and budget status. Do not claim a precise percentage or ETA if not known. Stream useful user-facing explanations and actions, not raw hidden model reasoning. Present partial outputs and evidence when complete enough; make interruptions/resume explicit. User approvals show exact action and risk, not vague "continue" buttons.

### 13.3 Preserve app-specific UX

Agent Nexus has a workflow builder, Council visual layouts, collective memory, mission timelines, research and autonomous mission experiences. The reusable runtime does not render these. It emits authorized typed lifecycle events, quality/resource summaries, config schemas and artifacts; the app translates them into user-friendly controls. A future Flex-Chat can reuse capabilities without importing the Council UI or semantics. AG-UI is a possible standard bridge at the interface boundary; the internal event contract stays small and versioned.

---

## 14. Ecosystem integration decisions

The goal is a **curated combination** of mature libraries, not a dependency collection. The baseline should remain usable if none of the optional services is installed.

| Domain | Default / preferred | Optional complementary product | Why and adoption condition |
|---|---|---|---|
| Agent harness | LangChain JS / Deep Agents SDK | Study dcode (Deep Agents Code) as reference | Learn planning, skills, coding UX, rubrics; do not embed an entire CLI or assume exact JS parity |
| Orchestration | LangGraph | Agent Server for compatible deployments | Native state/fault recovery; validate licensing, deployment, auth, queues, scalability and local footprint before adoption |
| Metadata/catalog | Models.dev cached snapshot, provider overrides | LiteLLM model metadata | Model specs, pricing and capabilities without requiring a gateway; optional gateway is deployment-specific, not BYOK default |
| Hosted/local model access | Native provider packages | Ollama / compatible local endpoint | Use supported native integration and user-installed server; test actual tools/structured output; model/license and hardware constraints vary |
| Memory | File + native persistent Store | Mem0 OSS; assess Mastra Memory/observational strategy | Good optional semantic/extraction solutions, not required; scope, cost, export/deletion and SDK behavior gated. Do not import another runtime merely for memory. |
| Full-text search | SQLite FTS or existing engine | Tantivy or another embedded engine only if justified | Lightweight local search; ensure FTS available in selected SQLite driver |
| Vector retrieval | Existing native integration or embedded LanceDB when needed | Qdrant or pgvector on existing infrastructure | Avoid vector server for every desktop user; validate Node ABI, data format, performance |
| Tool protocol | LangChain adapters + official MCP SDK | User-approved existing MCP servers | Standard interoperability; do not recreate tool framework |
| Skills | Deep Agents native Agent Skills | Existing community skill bundles after review | Progressive loading; permission and provenance matter |
| Sandboxing | Native Deep Agents backend contract, isolated execution only | OpenSandbox SDK/service, approved local container/VM | Real isolation, resource and egress enforcement; optional service footprint |
| Telemetry format | OpenTelemetry/OpenInference + local semantic events | Existing OTLP collector | Standard interoperable observability without new service requirement |
| Trace/engineering UI | LangSmith optional | Langfuse core / self-host, Phoenix | Choose one based on product/dev environment. Phoenix server ELv2 is source-available rather than OSI-open; client/instrumentation license differs. Avoid bundling/self-hosting commercial service without review |
| Evals | Local rules + native SDK/eval APIs | Promptfoo (config-driven CLI/library) | Benchmarking, adversarial/trajectory tests, CI; optional model key/user-approved external calls; pin version |
| Prompt experiments | Git/config versioning | LangSmith Playground/Prompt Hub or existing observability platform | Comparative datasets; one source of truth |
| Browser and testing | Existing browser integration | Playwright | Web interactions and app UI tests; approved network and isolated context |
| STT | User-chosen local or approved provider | whisper.cpp / provider SDK | Optional audio feature; binary/model packaging and permission review |
| Frontend protocol | App API + correlated events | AG-UI | Open event-based frontend integration; don't create competing universal agent protocol |
| IDE / remote agents | Direct app/MCP calls | ACP / A2A as appropriate | Introduce only for concrete integration and authorized scopes |

### 14.1 External dependency selection and OSS policy

A project is not a good dependency merely because its source is public. Evaluate actual license per package and version, OSI-approved vs source-available vs commercial, redistribution, embedded/hosted service conditions, telemetry/network requirements, Windows/Node runtime compatibility, transitive dependency weight, native binary size/install experience, dependency maintenance and vulnerabilities, API stability, offline reproduction, data export, security model and ability to replace cleanly.

Prefer permissive OSS dependencies for the distributed core (choose the core license with the user; MIT or Apache-2.0 are candidates, not a settled decision). Do not automatically bundle a license-restricted observability server or provider model weights; offer a separately configured connector. Some LangSmith services and Engine features require entitlements; they are optional. Langfuse core and commercial add-ons have different license terms. Phoenix's server license restricts offering it as a hosted service to others; distinguish from its instrumentation SDKs and evaluate exact terms. This is a technical architecture choice, not legal advice; review licenses with appropriate expertise before release.

Provide a component manifest (ID, version range, implementation kind, license fingerprint, capabilities, config schema, platform requirements, resource needs, optional external endpoint, data classes, consent, failure/fallback behavior and health). Register trusted code at build/install; files select existing kinds. Lazy-load optional dependencies. Pin SDKs and test compatible family versions; do not assume all LangChain family projects share a synchronized "v1" or Python/JS feature availability.

### 14.2 Agent Server deployment decision

Local embedded runtime is default. Run a time-boxed technical assessment using your installed TypeScript stack, a native agent/profile and representative Agent Nexus graph. Compare native Agent Server assistant/thread/run APIs, queue and streaming, cron/webhooks/MCP/A2A, Studio connectivity, checkpoint ownership, local data, license/distribution, required databases/services, offline installation, Windows/WSL/macOS/Linux support, auth and costs. If it removes substantial maintenance and fits distribution, offer a compatible deployment mode—not a new generic harness. If not, keep local app host, native checkpointers, minimal durable run admission and streaming. Do not implement every Agent Server service feature in advance.

### 14.3 Why not integrate other competing agent frameworks?

The aim is not to lock all capabilities into LangChain, but to **keep a single agent execution foundation**. Other framework-based agents can interoperate through approved MCP/A2A endpoints or external services as useful capabilities. They remain independently deployed and governed by their own runtime. No internal ADK/CrewAI/DeepSeek/Strands adapter taxonomy, emulated messages or lowest-common-denominator feature layer.


### 14.4 Cross-harness feature adoption — what belongs, and why

This is a decision matrix, not a harness replacement or a claim of implementation parity. Use each project's particular strength. Read current design/API docs for the installed TypeScript versions before reusing code; some other examples are Python or language-specific. All behavior is implemented through native LangChain/LangGraph/Deep Agents, local policies, a discrete independent service or an explicit remote capability; no concurrent internal execution foundation.

| Source | Feature worth adopting or researching | Runtime disposition | Avoid |
|---|---|---|---|
| Google ADK | Runner-wide callbacks and policy/monitoring | Native middleware plus shared scoped instrumentation at all actual call boundaries (Section 4) | ADK runner or generic callback DSL |
| Google ADK | Session service | Native checkpointer plus scoped history/session repository (Section 11) | Second conversation/checkpoint state engine |
| Google ADK | Named, scoped, versioned artifacts | First-class artifact manifest/version manager (Section 11) | ADK-specific binary format throughout product |
| Google ADK | Preload memory vs agent-triggered load | Pluggable recall policy (Section 7) | Loading all conversation or knowledge by default |
| Google ADK | Reflect and retry models/tools | Bounded structured repair and safe native retry (Section 4) | Reflection retry for denial or non-idempotent effects |
| Google ADK | Function-call integrity | Protected operation binding, version and replay checks (Section 10) | Treating signature as permission |
| Google ADK | Live bidirectional multimodal | Optional direct provider session or existing STT/TTS service (Section 9) | Replacing the native graph with ADK |
| DeepSeek Harness | Config bundles, typed service/event lifecycle, reversible registrations | Small trusted registry, dependency resolution, native middleware, lazy components (Section 3) | Cordis/DSH dependency or replacing native harness by default |
| DeepSeek Harness | Configurable compaction/tool-result pruning | Native Deep Agents offload/context editing and bounded policy (Section 6) | Additional competing compaction loop |
| DeepSeek Harness | Plugin activation, dependency awareness and safe disposal | Drain/pin active runs; unload optional components safely at supported boundary (Section 3) | Arbitrary config-supplied executable plugins or unsafe live hot reload |
| Mastra | Observational memory, observer/reflector, typed working memory, semantic recall | Optional scoped strategy/provider, compare against native summarization (Section 7) | Duplicate extraction or wholesale Mastra agent runtime |
| OpenCode | Background and manual compaction, keep/recent window and buffer/headroom | Native hooks plus version-checked background candidate, maintenance profiles (Sections 5–6) | A second summary engine or competing native/provider compaction |
| OpenCode | Planning, exploration, execution, hidden maintenance profiles | Configured task and capability profiles (Sections 3–4) | Copy default permission scopes or IDE/product UX blindly |
| AWS Strands | Lightweight composable task agent, pluggable session snapshots | Native lightweight profile, session/history boundary (Sections 4 and 11) | Another agent loop or checkpoint engine |
| Deep Agents Code / other coding agents | Goals, rubrics, useful coding workflows and simple UX | Review and selectively implement domain-neutral patterns; Agent Nexus/Flex-Chat own their UX | Embedded CLI as a required core dependency |
| Specialized OSS | Mem0, Models.dev, LanceDB, Promptfoo, OpenTelemetry, approved sandbox/media and protocols | Narrow independent providers through explicit contracts in prior sections | Rebuilding each project, mandatory sidecar stack or unconstrained extension registry |

For directly imported code, score by reuse fit, license/provenance, coupling, testability, resource footprint, privacy, maintenance and product user value. Prefer a documented stable narrow library contract and native interop; borrow patterns instead of importing a heavyweight harness. Cordis may be independently useful in a different product, but the recommended runtime starts without it; a small registry and native hooks are enough unless proven otherwise.

### 14.5 Externally executing agents — open interoperability, not mixed harnesses

An externally running ADK agent, existing Flex-Chat/DeepSeek Harness agent, Strands agent, other workflow or domain service can participate in a mission. It appears as an authorized capability (MCP tool for bounded request/action, A2A agent/task service when remote task collaboration is necessary). Its agent loop, sessions, checkpoints, compaction, memory and provider choice remain independently owned. The application decides the invocation and collaboration semantics; runtime provides authentication, authorization, admission, correlation, quotas, result constraints and lifecycle where protocol support exists.

```mermaid
flowchart TB
    AN["Agent Nexus domain orchestration"] --> G["Native LangGraph mission"]
    G --> A["Native Architect"]
    G --> B["Native Critic"]
    G --> C["Authorized external capability"]
    A --> L["NexaRuntime shared policies, context, memory, events"]
    B --> L
    C --> P["Boundary: identity, scope, budget, schema, operation ID"]
    P --> M["MCP bounded tool or A2A task adapter"]
    M --> D["Independent ADK agent"]
    M --> F["Independent Flex-Chat / DeepSeek Harness"]
    M --> X["Other approved external agent"]
    D --> R["Structured result, artifact and usage claim"]
    F --> R
    X --> R
    R --> V["Validate response, provenance, resource report and lineage"]
    V --> G
```

**Remote call contract:** remote capability ID/version, endpoint/trust policy, supported task types and schema, identity/authorization, parent mission/operation ID, idempotency key if supported, bounded goal/context and permitted evidence refs, deadline, hard quota or explicit estimate, sensitive data classification, supported progress/cancel/status/resume, reported usage/cost and provenance, result schema/size, side-effect risk and review requirements. Distinguish a remote result from a native graph state; never import untrusted remote checkpoint, secret store, memory or arbitrary executable data.

- Register an explicit endpoint and tool/agent scope; discover allowed actions and negotiate protocol/capabilities. Do not grant remote actors the complete local tool catalog, credentials, files or unrestricted callbacks.
- Only send minimal approved context/evidence necessary for that action. Consent and data-destination restrictions apply even to a local external service. Use safe artifact transfers with scoped references/digests and size/type limits; never infer access from an artifact ID.
- Reserve parent/child budget and deadline before remote delegation. Ask cooperating services to enforce/report a bounded quota, verify where possible; unknown/untrusted usage means no exact cost guarantee. Strict-budget missions should deny unmetered remote services or require explicit bounded allowable terms; never treat a missing usage report as zero. Unknown side effects cannot be automatically retried.
- Propagate cancellation/status if supported; show pending remote operation or capability limitations, do not claim local stop cancelled a remote job. Reconcile late/duplicated callbacks by correlation and operation IDs; ignore stale/untrusted reports. On reconnect, query remote status before retry; avoid duplicate side effects.
- Verify results against typed schema and evidence policy, handle failure and partial results, preserve provenance (remote service identity/version and reported metrics). Treat external claims as untrusted evidence until verified; do not import external memory into private cross-thread stores without deliberate policy.
- The common governed interface is a capability contract, not an adapter that translates ADK/DSH/Mastra agent objects into a generic internal graph abstraction. Support protocols only when concrete use cases warrant it.

Optional example: Agent Nexus initiates a Council; the Chair delegates a bounded code review to existing Flex-Chat over MCP. Flex-Chat persists its own sessions/history, while NexaRuntime tracks the mission's external operation, permitted inputs, received report, usage disclosure and resulting evidence. This allows products to collaborate immediately without migrating Flex-Chat or importing its DSH plugins.

---

## 15. Selected native feature coverage

This matrix records disposition of the discussed feature set. "Native" means use the supported API in the installed version; "optional" is conditional on product needs or external service. Verify SDK/module/version and platform at implementation time. It is not an assertion that current Agent Nexus already has any feature.

| Family / feature | Design disposition |
|---|---|
| LangChain model and multimodal I/O | Native provider and content-block interfaces; model catalog and media services where gaps exist |
| Structured output | Native, Zod-enforced at app boundaries; evidence verification separate |
| createAgent | Native lightweight profile |
| Middleware | Native hooks for summarization, context editing, tool selection/search, retries, fallback, call limits, PII and approval; custom policy and instrumentation selectively |
| MCP + native tools | Native adapters and native tools; shared connection/capability catalog |
| RAG / indexing | Native loaders/retrievers/vector integration and scoped ingestion lifecycle; verify JS record/index support |
| Runnable / LCEL | Native composition, invoke/batch/stream; plain code for trivial deterministic actions |
| LangGraph typed state and conditional routes | Native; application owns typed domain graphs |
| Reducers, Send, Command | Native for parallel merges, fan-out, update/routing and interrupts |
| Subgraphs and multi-agent patterns | Native composition; distinct context/namespace and child limits |
| Checkpoints, time travel | Native recovery, checkpoint inspection, controlled replay and lineage |
| Human in loop | Native interrupt and resume; typed exact-operation approval policy |
| Multi-mode fine streaming | Native streams + correlated semantic event projection |
| Checkpoint vs cross-thread Store | Native, separate from long-term memory providers and complete history |
| Deep Agents planning / todos | Native where needed; goal/result/verification policy |
| Subagent delegation | Selectively enabled, isolated and bounded; no automatic conflict with app orchestration |
| Virtual filesystem | Native State/Store/Composite/permitted backend; offload and artifact refs |
| Shell execution / QuickJS | Conditional; secure isolation required for shell, constrained interpreter only when useful |
| Progressive SKILL.md | Native; versioning, source approval and script authorization |
| AGENTS.md memory | Trusted instructions; standard format, not automatic unlimited memory |
| Offloading, summary, caching | Native configured and measured; preserve native middleware stack ordering |
| Provider harness profiles | Native tuning; distinguish from runtime app profiles |
| dcode | Reference implementation and test ideas; no dependency on CLI for core |
| LangSmith hierarchical tracing | Optional exporter/engineering service; local authoritative run/history/usage |
| Polly/AI diagnostics and Insights | Optional reference/integrations; local evidence-based Advisor, do not claim exact current branding or feature parity |
| Offline/online/trajectory evals | Local deterministic checks, Promptfoo, native LangSmith optional; governed sampling |
| Annotation queues | Local feedback/review plus optional LangSmith queue |
| Prompt Hub / Playground / optimization | Local versioned files and experiments; optional external integration |
| Studio | Developer tool for compatible Agent Server/local setup; not user UI |
| Engine / remediation / red team | Optional entitlements and developer review; controlled proposal/validation, no automatic code promotion |
| Agent Server | Evaluate deployment and lifecycle value; not default dependency |
| Fleet | Do not embed. Complementary no-code product; use standards for external integrations if needed |

---

## 16. Testability, public-release acceptance and incremental delivery

Architecture is not complete until it has measurable contracts. This is not a timeline; the following gates establish when a capability is safe to expose publicly, and independently testable implementation seams.

### 16.1 Tests by layer

| Layer | Key validation |
|---|---|
| Pure functions | Zod schemas, merge/precedence, context estimation, policy intersection, deterministic evaluator logic, routing scores |
| Native integration | Pinned SDK constructors, graph/subgraph execution, middleware ordering, standard messages, structured outputs, streaming, checkpointer/recovery, Store namespacing |
| Contract adapters | Every enabled backend satisfies capability declarations, cancellation, scope, error normalization, deletion, pagination/token bounds, credential safety |
| Concurrency | Parallel child reservations, repeated calls/retries, cancellation races, UI reconnect, event sequence/dedupe, per-thread conflicting writes |
| Persistence | Restart/kill mid-run, incomplete operation reconciliation, migrate/rollback/checkpoint compatibility, retention/delete/export, disk full, lock contention |
| Context/memory | Deliberately critical facts survive summarization, stale/deleted memory not recalled, scoped retrieval, tool schema token limits, alternate model context mismatch |
| Capability/security | Prompt injection in tools/docs/skills, malicious MCP schema/description, path traversal/symlinks, unauthorized subprocess/network, cross-tenant access, stale approval/replay, redaction |
| Evaluation | Golden datasets, task success and cost/latency, malformed outputs, trajectory validation, judge calibration, baseline/candidate comparison and holdout |
| App/UI | Onboarding, run progress, approve/deny, pause/resume/cancel, memory controls, feature unavailable states, sanitized diagnostics, keyboard/accessibility |
| Packaging | Clean install and upgrade on supported OS/Node versions, optional module absence, offline configuration cache, safe defaults |
| Live LLM suite | Manual opt-in BYOK API keys, short task sets, fixed budget/provider consent, isolate from normal deterministic CI, no secrets in artifacts |

Use Vitest or existing test framework, Playwright for web UI, local fake adapters, fixtures and native SDK integration tests. Prefer production types and stable test data. Promptfoo can exercise prompts, agent behavior and RAG regression/red-team scenarios within approved test environments. LangSmith optional experiments compare candidate and baseline. A simulation/mock tests contracts, not true model capability; explicitly label real API evaluation results and costs.

### 16.2 Minimum release gates by capability

The logical implementation seams below are intentionally unordered design deliverables with dependency requirements, not a roadmap or required number of releases. Each optional feature can be delivered separately; expose it only when its gate passes. Store compatibility and config fields ahead of implementation only when they have a documented inactive/unsupported state; no inert UI features or empty promise.

| Capability | Prerequisite contracts | Public enablement gate |
|---|---|---|
| Core native runtime | identity/config/schema, model registration and run management | Native lightweight and advanced profile complete representative tasks without duplicate loops or middleware |
| Resource governance | actual call boundary, atomic ledger, provider pricing/usage | Parallel calls cannot independently over-reserve; unknown cost treated explicitly; correct child bounds/retry accounting |
| Context efficiency | model capability/estimator, artifact refs | Fits configured context or returns explicit failure; preserves goal and critical evidence; measurable schema/result reduction |
| MCP/skills | registry, policy, catalog and executor | Tool visibility and actual invocation authorized; schemas not indiscriminately passed; skills lazy-load and scripts require approval |
| Checkpoint/streaming | compatible native graph state and persistence | Crash/resume with supported checkpoints, duplicate-side-effect handling, UI reconnect and real status |
| Memory | scoped provider contract, lifecycle and provenance | File/default backend works offline, optional Mem0 credential/cost/scoping validated; deletion and no leakage tests |
| RAG and evidence | sources/ACL, retrieval and ingestion ledger | Incremental index, authorized retrieval, evidence refs resolve and deleted content unavailable |
| Code execution | real isolated backend, policy and approval | No arbitrary host shell access by default; adversarial containment and resource/egress tests |
| Multimodal | capability and artifact contracts | Only supported model routes, media privacy/storage and cancel/budget |
| Supervisor/evals | correlated events, usage and config versions | No duplicated usage, deterministic failure tests, baseline evals, sanitized export; exporter failure doesn't stop run |
| Advisor | eval/feedback/experiments, version and rollback | Proposals cite evidence, approval and bounded validation; cannot widen permissions or rewrite production by default |
| Public distribution | all advertised core gates | Clean installation, actionable errors, local-first operation without optional services, privacy and opt-out controls, safe migrations and docs |

Additional acceptance tests for selectively adopted patterns:

| Pattern | Required validation |
|---|---|
| Trusted component bundles | Cyclic/missing/incompatible dependencies fail safely; duplicate compaction/retry not installed; drain lifecycle and revoke/close behavior preserves active run snapshots |
| Global instrumentation | Native agents, direct Runnables, nested/delegated and auxiliary calls share enforced scopes and exactly one accounting authority per physical call |
| Reflect and retry / integrity | Bounded repair, no retry on authorization denial or unresolved external side effect, wrong/tampered/stale/replayed approval/operation digest rejected |
| Versioned artifacts | Concurrent stale revision does not overwrite current; source and lineage resolvable, scoped revision access, atomic persistence/cleanup |
| Session service | Authorized reopen and compatible restore, privacy/delete control, reject untrusted snapshot |
| Preload, on-demand and observational memory | Recall respects scopes, conflicting/forgotten information not resurrected, no duplicate summaries, background model costs included, fidelity vs baseline |
| Background/manual compaction | Stale or forked prefix candidate rejected; recent/pending messages and evidence preserved; no unmetered work; native summary fallback works |
| Live media session | Explicit capture consent, supported provider, cancellation/transport/privacy, accounting separate media units and text fallback |
| External MCP/A2A agent | Scope/schema/endpoint validation, bounded or disclosed unknown usage, authenticated status/callback, cancellation capability, idempotency and evidence checks |

Mandatory public baseline: safe model invocation, validated profiles/configuration, structured outputs where needed, bounded context and resources, native history/checkpoint durability where promised, MCP/tool authorization for exposed capabilities, cancellation/recovery, streaming status, history privacy, diagnostics and deterministic/LLM regression evaluation. Enable RAG/evidence from the start if marketed as deep research; enable real sandbox isolation before advertising arbitrary code execution. Rich semantic memory, hosted tracing, advanced agents, voice, interactive time travel and recommendation automation are optional additions—never mandatory for basic usefulness.

### 16.3 Metrics and evidence for efficiency

Establish a representative test suite from current Agent Nexus before changing execution; measure on same tasks, provider/model versions, constraints and machine/network conditions. Use relative targets informed by baseline, not fabricated universal savings. Quality-adjusted metrics: completion rate, correctness/evidence validity, user acceptance, error/timeout/cancel rate, tokens/cost per successful mission, tool schema overhead, time to first useful output, p50/p95 latency, peak memory/CPU, DB write queue/stalls, compaction fidelity, retrieval usefulness, unnecessary delegation and improvement rate. Record missing usage explicitly. Compare resource and quality tradeoffs before adopting heavier services. Do not optimize solely for token reduction if quality degrades.

---

## 17. Code ownership, adoption and compatibility

### 17.0 Clean repository, selective reuse inventory

The independent project is a **settled architectural decision**. Do not fork or copy Agent Nexus, Flex-Chat, NexaCommons, dcode or another harness as the repository base. Create new package scaffolding, explicit contracts, locked LangChain-family dependencies, CI, test fixtures, reference examples, documentation, config schema and licensing/provenance. This is greenfield ownership, not a requirement for greenfield implementations.

Reuse candidates reported by the owner include history persistence to local SQLite, configuration management, MCP, skills, image/vision and observability from NexaCommons, plus mature Flex-Chat implementations and Agent Nexus experience. These are input leads, not confirmed current repository contents. Inspect actual APIs, tests, license/provenance, dependencies, security/privacy guarantees, performance and native SDK overlap. Do not modify existing projects as part of establishing the new runtime without a separate user-authorized integration/migration.

| Existing area | Preferred assessment | Preserve or adapt |
|---|---|---|
| History/SQLite | Inspect extracted NexaCommons repository and tests | Reuse generic repository/worker/migrations if safe; native LangGraph checkpoints remain distinct |
| Configuration | Review file resolver, schema, snapshot merge, recommended/user overrides | Reuse validated pure pieces; extend capability bundles and pinned snapshots |
| Model catalog | Review LiteLLM/Models.dev metadata, pricing, credential refs | Reuse generic catalog; native provider calls and BYOK policy in runtime |
| Observability/history events | Review Supervisor event capture and storage, trace privacy | Reuse telemetry primitives and deterministic evals; adapt LangChain and OpenTelemetry hooks |
| MCP | Review connection lifecycle, settings/server registry, tests | Reuse neutral config/connection pieces where compatible; prefer native adapter/official MCP SDK for execution |
| Skills | Review distribution catalog, metadata and user overrides | Reuse generic manifests; native Deep Agents skill discovery/loading, authorization for scripts |
| Image/vision, voice and media | Review Flex-Chat/NexaCommons services and provider-specific adapters | Reuse independent media services; use native multimodal content and capability-aware routing where supported |
| Memory | Review existing storage/retrieval implementations | Align with the new scoped memory contract; evaluate local files/Store/Mem0/observation strategies |
| Context and token efficiency | Review native DSH plugin behavior and proven compaction rules | Prefer native LangChain/Deep Agents features, selectively port pure estimators/pruning/metrics |
| Resource governance | Review call limits and accounting, existing budgets | Adapt proven functions to hierarchical atomic mission ledger, native enforcement |
| Sandbox/security | Review existing permission policies and host boundaries | Use approved neutral policies where suitable; native backend + real isolation for execution |
| Evaluation and Advisor | Review Flex-Chat/NexaCommons deterministic checks and recommendations | Reuse measured logic, rubric contracts and fixtures; extend experiment/feedback/rollback lifecycle |
| Agent Nexus graphs and VEW | Review domain execution and experience | Keep in Agent Nexus; consume runtime API and events, reuse tests as external contract fixtures, not runtime imports |

For each candidate, record source repository, exact commit/version/license, ownership, unit/integration tests, API and dependency graph, existing coupling, performance baselines, compatibility and chosen action with justification. Use one of these dispositions:

1. **Native**: existing SDK directly provides requirement; no need to reuse duplicate code.
2. **Consume**: a proven independently versioned NexaCommons or other package has a small stable contract and acceptable dependency footprint. Import only explicitly required subpath/package; runtime remains operable without unrelated service features.
3. **Extract or adapt**: neutral code is useful but currently tied to an app/framework. Copy/port allowed source with attribution and version lineage, remove domain/harness coupling, re-test within NexaRuntime. Do not silently sync forks.
4. **Reimplement a thin missing policy**: if no mature library/component meets it, implement only the gap using native interfaces.
5. **Defer**: unavailable or insufficiently valuable; document unsupported state rather than fake support.

```mermaid
flowchart TD
    A["Inventory existing repositories at pinned commits"] --> B["Native SDK and OSS feature overlap"]
    B --> C{"Candidate independent, compatible and tested?"}
    C -->|Yes, stable package| D["Consume versioned narrow dependency"]
    C -->|Useful but coupled| E["Extract / adapt with license and tests"]
    C -->|Native already fits| F["Use native; do not duplicate"]
    C -->|Not suitable or not needed| G["Defer or implement minimal gap"]
    D --> H["NexaRuntime contract tests and benchmarks"]
    E --> H
    F --> H
    G --> H
    H --> I["Publish tested runtime version"]
    I --> J["Agent Nexus integration"]
```

**No circular architecture**: NexaRuntime may depend on small framework-independent NexaCommons components if explicitly selected, but NexaCommons must not depend on NexaRuntime, Agent Nexus or Flex-Chat to provide those generic features. No code path requires loading the DSH agent loop or Agent Nexus domain database. Do not move secrets/history from existing applications automatically; import only explicit authorized data with schema validation, scope, version, provenance and rollback. The new repo has its own history/schema; existing app state remains in that application until a deliberate validated migration.

### 17.1 Existing Agent Nexus adoption

Before integrating the separately developed NexaRuntime into Agent Nexus, inspect its existing repository, package versions, current loop/graphs, existing history/events/permissions, store/checkpoint schema, config distribution, model/MCP handling, VEW and test architecture. Produce a gap table: use native as-is / configure / extend / reuse existing / replace proven duplicate / defer. No claim that the current codebase lacks or contains a component without inspection. Favor a vertical integration of existing simple agent or Council node through the runtime; preserve current application contracts, run a baseline, then converge duplicated code safely. Keep compatibility shims only at an actual existing application boundary and remove when no longer needed. Migrate data with verified backups and explicit rollback. Feature flags enable supported code, not install it.

Dependency direction: application -> runtime -> native LangChain family / registrations. Runtime never imports app UI, domain council, Redux/React state or application DB tables. Application owns graph definitions and domain state; runtime shares events and storage capabilities via defined contracts. Direct calls outside the runtime bypass its guarantees and must be audited or routed through approved call boundaries.

### 17.2 Flex-Chat and NexaCommons

Flex-Chat remains independently developed on DeepSeek Harness unless a later deliberate migration is justified. Reuse proven pure utilities, patterns and tests; copying a good component with attribution/licensing can be simpler than prematurely coupling two products. NexaCommons is reported to already hold extracted generic pieces and can continue to own framework-independent services (catalog parsing, config utilities, data storage primitives, deterministic evals, media/credential helpers) where appropriate. Assess actual current implementations as potential selective reuse/dependencies; it is not a shared harness abstraction, a base repository or prerequisite to this runtime. Public API stability depends on actual second consumer and versioning requirements. Preserve earlier product separation and MCP interoperability (Flex-Chat can trigger Agent Nexus missions without adopting its runtime).

### 17.3 Dependency and versioning strategy

Document minimum supported Node/package/OS versions from tested matrix; pin exact lockfile, test JS/TS native APIs and peer dependency compatibility in CI. Version runtime public contracts, artifact schemas, config format, event schemas, domain graph definition/semantic state, database migrations and provider integration capabilities separately. Preserve previously loaded snapshot and graph version for active/resumed runs as practical; apply compatible state migrations or declare explicit recovery limitation. Avoid relying on undocumented/private internals. Upgrade native versions with regression suite and real API smoke tests. Guard config targeting not-yet-installed executable behavior via minimumRuntimeVersion and capability availability.

---

## 18. Design decision record (proposed defaults)

| ID | Decision | Reason / revisit condition |
|---|---|---|
| D01 | LangChain + LangGraph native, Deep Agents optional by profile | One execution ecosystem rather than generic harness; revisit only a demonstrated critical unmet requirement |
| D02 | New independent NexaRuntime repo, one local runtime package initially | Confirmed independent ownership from inception; selective reuse without app assumptions; split packages only after demonstrated need |
| D03 | File-first versioned declarative configuration | User inspectability, offline, configuration over release without executable downloads |
| D04 | Local-first BYOK, no mandatory LangSmith or hosted gateway | Public product accessibility, privacy, predictable footprint |
| D05 | Separate history, checkpoint, memory, knowledge, events and artifacts conceptually | Different lifecycles/ownership; avoid bloat and privacy leaks |
| D06 | Memory provider contract; file and persistent Store baseline with optional Mem0 | Real variation, user control, local alternatives |
| D07 | Native context management with custom policy and centralized resource Governor | Prevent duplicate compression and uncontrolled multi-agent expense |
| D08 | Native MCP/skills with progressive capability discovery + strict execution policy | Keep context efficient and extensibility safe |
| D09 | Local events and quality lifecycle, optional standards-based export | Product knowledge persists even without external account |
| D10 | Advisor recommends and validates; no self-modifying production | Evidence-driven improvement, human control, rollback |
| D11 | Native graph state/streaming/checkpoints; app-specific orchestration | Preserve Agent Nexus collective intelligence differentiation |
| D12 | No arbitrary shell/code by default until isolated backend is validated | Public user security; avoid false sandbox claims |
| D13 | Curated dependency/provider selection; inspect license separately per version | Open ecosystem does not mean every service is freely redistributable |
| D14 | Simple default UI plus advanced files/diagnostics | Product usability, progressive disclosure and explainability |
| D15 | Agent Server, external memory/vector/observability/services optional | Adopt only if clear benefit outweighs deploy/license/footprint |
| D16 | Typed goals/evidence/outcomes, not just loop completion | Product quality and verifiability |
| D17 | One native execution family, open capability ecosystem | Adopt ADK/DSH/Mastra/OpenCode/Strands patterns without embedding competing loops; use optional specialized libraries |
| D18 | Reuse by assessment and narrow contract | NexaCommons, Flex-Chat and Agent Nexus may provide proven code/tests but none is a mandatory base; record provenance and ownership |
| D19 | Versioned scoped artifact service and session boundary | Shared iterative artifacts and recoverable history without a second graph state engine |
| D20 | Optional scoped preload/on-demand/observational strategies, background compaction with version checks | Evaluate quality/token costs vs native baseline; single active compression policy, no stale or unauthorized writes |
| D21 | Cross-framework collaboration only via authorized external capability boundaries | MCP/A2A integration with explicit quota/status/provenance and unknown-usage disclosure; no generic harness adapter |
| D22 | Curated profile bundles and safe lifecycle, global governance | DSH/ADK-inspired configuration and runner-wide controls atop native middleware; no unsafe hot reload or arbitrary installs |

### Final principle

**Build an open agentic product foundation, not a framework collector.** The runtime lets applications leverage the best native capabilities of the LangChain family and specialized external libraries while retaining user's control of configurations, credentials, data, memories, resource usage, tool access and improvement. Agent Nexus supplies collective intelligence and product experiences; NexaRuntime supplies the reliable, efficient and observable individual execution and shared services. Each capability earns its place through measurable user value, supports a small explicit contract and can be enabled incrementally.

---

## 19. Reference documentation and implementation verification

Primary documentation reviewed as technical references across the architecture discussions and this design. URLs are starting points, not a fixed dependency lock; check installed JS/TS versions and package APIs at implementation. All interface snippets and configuration examples in this document are proposed local contracts, not guaranteed compiling SDK calls. No repository source has been inspected, no production code implemented, and no benchmark results have been claimed.

**LangChain / LangGraph / Deep Agents**
- [LangChain middleware overview](https://docs.langchain.com/oss/javascript/langchain/middleware/overview) and [prebuilt middleware](https://docs.langchain.com/oss/javascript/langchain/middleware/built-in) — native hooks, context editing, search/select tools, retry, limit and approval features.
- [Structured output](https://docs.langchain.com/oss/javascript/langchain/structured-output) and [Runnable reference](https://reference.langchain.com/javascript/langchain-core/runnables/Runnable) — structured interfaces, native invoke/batch/stream composition.
- [MCP integration](https://docs.langchain.com/oss/javascript/langchain/mcp) — native adapters; check actual protocol era and methods.
- [Deep Agents overview](https://docs.langchain.com/oss/javascript/deepagents/overview), [customization](https://docs.langchain.com/oss/javascript/deepagents/customization), [retrieval](https://docs.langchain.com/oss/javascript/deepagents/retrieval) — advanced harness, backends, middleware, skills and context.
- [Deep Agents Code](https://docs.langchain.com/oss/deepagents/code/overview) — dcode reference for terminal agent, memory, goals and rubrics; not a guaranteed SDK feature parity statement.
- [LangGraph persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence), [checkpointers](https://docs.langchain.com/oss/javascript/langgraph/checkpointers), [stores](https://docs.langchain.com/oss/javascript/langgraph/stores) — state vs Store and persistent implementations.
- [LangGraph streaming](https://docs.langchain.com/oss/javascript/langgraph/streaming), [interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts), [time travel](https://docs.langchain.com/oss/javascript/langgraph/use-time-travel) — UI events, approvals, resume and branching with side-effect caveats.

**Optional LangSmith services / developer tools**
- [Evaluation types](https://docs.langchain.com/langsmith/evaluation-types), [annotation queues](https://docs.langchain.com/langsmith/annotation-queues), [Playground evaluation](https://docs.langchain.com/langsmith/run-evaluation-from-playground).
- [LangSmith Studio](https://docs.langchain.com/langsmith/studio) and [Agent Server](https://docs.langchain.com/langsmith/agent-server) — development/debugging and deployment capabilities.
- [Telemetry and local data](https://docs.langchain.com/langsmith/telemetry-and-local-data), [Engine on self-hosted](https://docs.langchain.com/langsmith/engine-self-hosted) — distinguish optional tracing and service/feature entitlement, infrastructure and data egress.

**Complementary ecosystem**
- [Mem0 OSS](https://docs.mem0.ai/open-source/overview) and [TypeScript SDK source](https://github.com/mem0ai/mem0/tree/main/mem0-ts) — library/self-hosted option, configure provider and storage.
- [LanceDB](https://docs.lancedb.com/) — investigate embedded TypeScript retrieval and native ABI distribution.
- [Models.dev](https://models.dev/) — model catalog source and snapshot/SDK.
- [LiteLLM catalog source](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json) — complementary price/capability metadata.
- [OpenTelemetry](https://opentelemetry.io/) — interoperable telemetry; [OpenInference](https://github.com/Arize-ai/openinference) for AI trace conventions/instrumentation.
- [Langfuse self-hosting](https://langfuse.com/self-hosting); [Phoenix](https://arize.com/docs/phoenix) — alternatives with different deployment and license constraints; do not bundle both by default.
- [Promptfoo](https://github.com/promptfoo/promptfoo) — config-driven evaluation, CI and red teaming.
- [OpenSandbox JS SDK](https://github.com/opensandbox-group/OpenSandbox/tree/main/sdks/sandbox/javascript) — optional isolation service integration; validate concrete backend security and distribution.
- [MCP](https://modelcontextprotocol.io/), [AG-UI](https://github.com/ag-ui-protocol/ag-ui), [A2A](https://a2a-protocol.org/), [ACP](https://agentclientprotocol.com/) — standards to evaluate at actual tool, UI, remote agent collaboration or IDE boundaries, not competing local runtime APIs.
- [Ollama](https://docs.ollama.com/), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Playwright](https://playwright.dev/) — optional local inference, local speech recognition and browser/UI integration.

**Cross-harness reference patterns (not dependencies on competing execution engines)**
- [Google ADK overview](https://github.com/google/adk-docs/blob/main/docs/get-started/about.md), [plugins](https://adk.dev/plugins/), [artifacts](https://github.com/google/adk-docs/blob/main/docs/artifacts/index.md), [memory](https://github.com/google/adk-docs/blob/main/docs/sessions/memory.md), [callbacks](https://github.com/google/adk-docs/blob/main/docs/callbacks/index.md) — runner-wide policy/telemetry, scoped versioned artifacts, preload/load memory, repair and integrity concepts, interactive multimodal design. Verify language-specific availability.
- [DeepSeek Harness architecture](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md), [Cordis tutorials](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cordis-tutorial/index.md) — reversible effects, configuration composition and typed event/service design. No DSH/Cordis core dependency recommended.
- [Mastra memory overview](https://mastra.ai/docs/memory/overview), [observational memory](https://mastra.ai/docs/memory/observational-memory), [working memory](https://mastra.ai/docs/memory/working-memory), [semantic recall](https://mastra.ai/docs/memory/semantic-recall) — observer/reflector technique, typed working state, semantic retrieval; independent memory package fit must be verified.
- [OpenCode compaction](https://opencode.ai/docs/compaction/), [agents and profiles](https://opencode.ai/docs/agents), [config](https://opencode.ai/docs/config/) — configurable buffer/retained context, background compaction, maintenance/task profiles; do not blindly adopt permissive defaults.
- [Strands TypeScript SessionManager](https://strandsagents.com/docs/api/typescript/SessionManager/) — lightweight snapshot/session pattern; preserve native LangGraph checkpoint ownership.
- [MCP protocol](https://modelcontextprotocol.io/), [A2A protocol](https://a2a-protocol.org/) — boundary for independently executing agents; validate protocol capability, auth, task/status/result semantics and budget reporting.

**Verification and open decisions:** independent repo + selective reuse are confirmed; select final runtime name, core OSS license and distribution policy with product owner; inspect actual NexaCommons, Flex-Chat and Agent Nexus candidate code, graph and data/ownership boundaries; verify current package APIs, JS feature availability, supported Windows/Node versions, license/redistribution of pinned dependency versions, privacy policies, native sandbox constraints, adapter capabilities and Agent Server feasibility. Benchmark task quality, resource usage and local I/O before finalizing default thresholds. Do not infer implementation status from this design.

