# Secure Local Script Execution Framework for a VS Code Coding Assistant

This document contains a coding-agent implementation prompt and accompanying architectural recommendations for a TypeScript/React-based, Copilot-like VS Code extension.

> **Security distinction:** Running a command locally is not the same as running it inside a security sandbox. Node.js `child_process.spawn()` launches processes but does not provide an isolation boundary. VS Code Workspace Trust provides another protection layer, not a substitute for runtime isolation.

## Coding Agent Prompt

Copy the content of this section into your coding agent.

```text
ROLE
You are a Principal TypeScript Engineer, Security Architect,
and VS Code Extension Developer.

PROJECT CONTEXT
We are developing a Copilot-like AI coding assistant as a
VS Code extension using TypeScript, React, and an LLM-based
agent architecture.

The application needs to allow AI agents to execute scripts,
commands, tests, and build tools on the user's local machine.

Our immediate scope is LOCAL EXECUTION only.
Do not implement cloud-based execution services.

OBJECTIVE
Design and implement a production-grade Local Execution
Framework that allows agents to run commands safely with:

1. Strong security guardrails
2. Extensible execution policies
3. Lifecycle hooks
4. Human approval workflows
5. Execution monitoring
6. Resource controls
7. Cancellation and timeouts
8. Comprehensive audit logging
9. Cross-platform compatibility
10. Integration with our agent tool architecture

The design must prevent agents from obtaining unrestricted
access to the host operating system.

IMPORTANT SECURITY MODEL

Never claim that spawning a process creates a sandbox.

Distinguish between:

A. Policy-Controlled Local Execution
   Commands run under the current user's permissions,
   with application-level restrictions.

B. Isolated Local Execution
   Commands run within a separately constrained
   operating-system environment.

Implement these as distinct execution modes.

The default mode must be the safest available supported
mode, with no silent fallback to a weaker mode.

If isolation is unavailable, fail closed for commands
that require isolation.

==================================================
1. ARCHITECTURE
==================================================

Implement the following components.

LocalExecutionService
    Main public interface for command execution.

ExecutionPolicyEngine
    Evaluates whether an execution request is permitted.

ExecutionRiskAnalyzer
    Classifies commands by risk.

ExecutionApprovalService
    Obtains explicit user authorization.

ExecutionSandboxManager
    Provisions and manages isolated execution environments.

LocalProcessExecutor
    Executes permitted commands.

ExecutionLifecycleManager
    Manages execution states and events.

ExecutionHookRegistry
    Allows modules to register execution hooks.

ExecutionAuditLogger
    Records all execution decisions and outcomes.

ExecutionResourceMonitor
    Enforces supported execution limits.

ExecutionCancellationManager
    Handles cancellation and process termination.

AgentExecutionTool
    Exposes execution capabilities to the LLM agent.

Keep components modular and independently testable.

Use dependency injection and strongly typed interfaces.

==================================================
2. EXECUTION REQUEST CONTRACT
==================================================

Define a typed ExecuteRequest interface containing:

- executionId
- agentId
- sessionId
- conversationId
- workspaceId
- executable
- arguments
- workingDirectory
- executionMode
- environmentVariables
- timeoutMs
- maxOutputBytes
- requiresApproval
- requestedPermissions
- cancellationToken
- correlationId

Do not accept an arbitrary shell command string as the
default execution interface.

Separate the executable from its argument array.

Define an ExecuteResult with:

- executionId
- status
- exitCode
- stdout
- stderr
- startTime
- endTime
- elapsedMs
- wasCancelled
- wasTimedOut
- executionMode
- policyDecision
- approvalDecision
- resourceUsage
- errorDetails

Use discriminated unions where beneficial.

==================================================
3. EXECUTION SECURITY POLICIES
==================================================

Implement a deny-by-default policy system.

The policy engine must evaluate:

- Workspace trust
- Agent identity
- Executable identity
- Command arguments
- Working directory
- Filesystem permissions
- Network permissions
- Environment variable permissions
- Execution mode
- User-defined rules
- Organization-defined rules, if applicable

Do not trust an agent-provided risk classification.

Recompute policy decisions within the trusted
extension-host execution service.

Enforce an executable allowlist.

Never assume an executable is safe merely because
its name appears in the allowlist.

Inspect arguments and known command behaviors.

Treat package scripts, build tools, interpreters,
and arbitrary executable code as potentially capable
of executing additional commands.

Deny commands requesting:

- Privilege escalation
- Access to protected credentials
- Unauthorized filesystem modification
- Unauthorized external network access
- Changes outside approved workspace boundaries
- Destructive system operations

Do not rely solely on regex-based command filtering.

For unrestricted interpreters or scripts, require an
enforceable isolation boundary or an explicit trusted
execution workflow.

Policy must be enforced at the execution boundary,
not merely described in an LLM system prompt.

==================================================
4. WORKSPACE SECURITY
==================================================

Integrate with VS Code Workspace Trust.

Use:

vscode.workspace.isTrusted

Subscribe to Workspace Trust changes.

Disable local script execution in untrusted workspaces.

Support multi-root workspaces.

Require explicit selection of the workspace associated
with the execution operation.

Do not automatically use the first workspace folder.

Respect local, remote, and virtual workspace environments.

Do not assume the extension host runs on the user's
physical machine.

Clearly identify the actual execution host.

Prevent workspace path traversal attacks.

Resolve and validate canonical paths.

Handle symbolic links, junctions, and reparse points.

Do not consider path-prefix checking sufficient
for filesystem authorization.

Recognize that pre-execution path validation cannot
eliminate time-of-check/time-of-use race conditions.

Enforce filesystem boundaries using OS isolation
where security guarantees are required.

==================================================
5. LOCAL EXECUTION BACKENDS
==================================================

Support two explicit backend types.

BACKEND A: Restricted Process Execution

Use Node.js child_process.spawn().

Requirements:

- shell: false by default
- Explicit executable and argument separation
- Controlled working directory
- Minimal environment variable allowlist
- Timeout
- Cancellation
- Output limits
- Streaming stdout/stderr
- Process lifecycle tracking

Never pass untrusted input to shell: true.

Do not use child_process.exec() as the default
execution mechanism.

Do not expose unrestricted shell evaluation.

Document clearly that this backend is NOT a
security sandbox.

Only allow this backend for explicitly authorized,
trusted operations.

BACKEND B: Isolated Local Execution

Define an abstraction around OS-backed isolation.

Potential implementations:

- Rootless containers
- OS-specific sandboxing
- Dedicated local virtual machines

Do not assume all platforms provide equivalent
isolation guarantees.

The backend must enforce, where supported:

- Filesystem isolation
- Process isolation
- Resource limits
- Network restrictions
- Non-privileged execution
- Execution time limits
- Cleanup after completion

Default to no network access.

Mount workspace files read-only where possible.

Use a dedicated temporary writable directory.

Avoid mounting host credentials, SSH keys,
cloud credentials, or the Docker socket.

Never silently substitute the process backend
when an isolated backend is unavailable.

Use capability detection to report exactly which
security guarantees a backend can enforce.

==================================================
6. RISK CLASSIFICATION
==================================================

Implement risk levels:

LOW
MODERATE
HIGH
CRITICAL

Examples:

LOW:
- Running an approved compiler version check
- Reading approved diagnostic information

MODERATE:
- Executing vetted test commands
- Running approved build workflows

HIGH:
- Executing arbitrary scripts
- Running package lifecycle scripts
- Modifying files
- Network-enabled execution

CRITICAL:
- Requests involving privilege escalation
- Unauthorized credential access
- Destructive operations
- Attempts to bypass the execution policy

The classifications are examples only.

Actual classification must consider command semantics,
arguments, environment, workspace state, and
execution backend capabilities.

CRITICAL requests must be rejected by default.

Approval alone must not override hard security denials.

==================================================
7. HUMAN APPROVAL WORKFLOW
==================================================

Implement configurable approval modes:

ALWAYS_ASK
ASK_FOR_RISKY
TRUSTED_OPERATIONS_ONLY
DENY_ALL

Approvals must display:

- Agent requesting execution
- Exact executable
- Complete argument list
- Working directory
- Execution environment
- Requested permissions
- Network access
- Filesystem access
- Risk classification
- Potential side effects

Provide:

Approve Once
Deny
Cancel

Optional:

Approve Matching Operation for Session

Session approvals must be scoped to:

- Agent identity
- Workspace identity
- Executable identity
- Canonical argument specification
- Permissions
- Execution mode
- Expiration time

Bind approval to a hash of the immutable,
validated execution specification.

Never allow an agent to alter command arguments
after approval.

Avoid unconditional "always approve everything"
permissions.

==================================================
8. EXECUTION LIFECYCLE HOOKS
==================================================

Implement a typed lifecycle hook system.

Required hooks:

beforeExecutionRequested
beforePolicyEvaluation
afterPolicyEvaluation
beforeApprovalRequested
afterApprovalDecision
beforeSandboxCreation
afterSandboxCreation
beforeExecution
onExecutionStarted
onStdout
onStderr
onResourceWarning
onExecutionTimeout
onExecutionCancelled
onExecutionFailed
onExecutionCompleted
beforeSandboxCleanup
afterSandboxCleanup
afterExecution

Hooks must support:

- Registration
- Unregistration
- Deterministic ordering
- Async operations
- Error handling
- Correlation IDs
- Structured metadata

Security-critical hooks must fail closed.

Observability hooks must not weaken security policy.

A hook must never be able to silently replace
an approved executable or argument list.

Any modification to the execution specification
must trigger policy re-evaluation and reapproval.

Execution hooks must not expose secrets.

Implement scoped hook registration.

Ensure hooks cannot accidentally trigger recursive
execution loops.

==================================================
9. EXECUTION STATE MACHINE
==================================================

Implement these states:

CREATED
VALIDATING
POLICY_CHECKING
AWAITING_APPROVAL
PREPARING_SANDBOX
READY
RUNNING
CANCELLING
COMPLETED
FAILED
TIMED_OUT
CANCELLED
DENIED

Enforce valid state transitions.

Record transitions as structured events.

Guarantee that terminal states cannot transition
back to running states.

Make cleanup idempotent.

Handle crashes, extension deactivation,
and partially completed sandbox provisioning.

==================================================
10. RESOURCE GUARDRAILS
==================================================

Implement configurable limits:

Default execution timeout: 30 seconds
Maximum execution timeout: 5 minutes
Maximum captured output: 1 MB
Maximum simultaneous executions: 2

For isolated backends, additionally support:

- CPU limits
- Memory limits
- Process-count limits
- Disk usage limits
- Network restrictions

Do not claim that Node.js alone can enforce
all these resource limits.

Use OS-level facilities where guarantees are needed.

Stop or reject execution when enforceable limits
are exceeded.

Support cancellation of process trees.

Account for platform-specific differences between
Windows, macOS, and Linux.

Do not assume terminating a parent process reliably
terminates all descendants.

Report when complete process-tree cleanup
cannot be guaranteed.

==================================================
11. ENVIRONMENT VARIABLE SECURITY
==================================================

Never pass process.env wholesale to agent commands.

Construct an explicit environment allowlist.

Exclude sensitive variables by default.

Examples:

API keys
Access tokens
Cloud credentials
Authentication secrets
Private configuration values

Support explicitly approved environment variables.

Do not expose VS Code SecretStorage contents directly
to executing scripts.

Ensure commands cannot inherit unnecessary
credential-bearing handles or file descriptors.

Redact sensitive values from:

- Execution logs
- Hook payloads
- Agent tool results
- Error messages
- UI output

Explain that redaction is defense in depth,
not a guarantee against arbitrary data disclosure.

==================================================
12. AGENT TOOL INTEGRATION
==================================================

Expose the execution framework as an agent tool.

Tool name:

execute_local_script

Tool input:

{
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs?: number,
  executionMode?: string
}

The tool must not execute commands directly.

It must call LocalExecutionService.

The service must independently perform:

Validation
Policy evaluation
Approval
Sandbox provisioning
Execution
Monitoring
Cleanup
Audit logging

The agent must not be allowed to bypass these stages.

Return structured tool responses.

Include:

- Success/failure
- Exit code
- Captured output
- Execution duration
- Approval/status information
- Truncation indicators

Do not return secrets to the LLM.

Support integration with LangChain/LangGraph,
but keep the execution service framework-agnostic.

Use an adapter layer rather than coupling the
execution engine directly to agent orchestration.

==================================================
13. REACT / WEBVIEW INTEGRATION
==================================================

Implement a React execution approval component.

Features:

- Command preview
- Risk badge
- Permission summary
- Approve/Deny buttons
- Running state
- Cancel button
- Live stdout/stderr
- Exit status
- Execution history

Use secure VS Code webview messaging.

Validate message schemas at the extension-host boundary.

Never grant execution authority directly to the webview.

Only the trusted extension host can authorize execution.

Prevent replay of approval messages.

Associate UI responses with pending execution IDs,
nonces, and the immutable execution specification.

Treat the webview as an untrusted presentation layer.

==================================================
14. AUDIT LOGGING
==================================================

Implement structured execution records.

Record:

- Execution ID
- Agent ID
- Session ID
- Workspace ID
- Requested command
- Effective permissions
- Policy decisions
- Approval decisions
- Execution mode
- Start/end timestamps
- Exit status
- Resource usage
- Cancellation reason
- Errors
- Sandbox cleanup outcome

Do not record secrets or unrestricted environment dumps.

Support configurable log retention.

Use append-safe storage where appropriate.

Prevent agents from modifying audit events.

Audit logging failures must follow a defined
policy that considers security and availability.

==================================================
15. CROSS-PLATFORM REQUIREMENTS
==================================================

Support:

Windows
macOS
Linux

Test:

- Executable resolution
- Argument handling
- Unicode paths
- Paths containing spaces
- Cancellation
- Timeouts
- Process cleanup
- Environment behavior
- Filesystem path enforcement

Do not rely on Unix-only process signals
for Windows behavior.

Do not implicitly invoke cmd.exe,
PowerShell, bash, or sh.

Shell execution must be a separate, explicitly
approved capability.

If strong sandbox isolation is unavailable on
a platform, report unsupported capability.

Never falsely advertise equivalent isolation.

==================================================
16. TESTING REQUIREMENTS
==================================================

Write comprehensive tests.

Unit tests:

- Policy evaluation
- Risk classification
- Approval decisions
- State transitions
- Hook ordering
- Argument validation
- Secret redaction

Integration tests:

- Successful command execution
- Nonzero exit codes
- Execution timeout
- User cancellation
- Output truncation
- Multiple concurrent executions
- Extension shutdown
- Sandbox provisioning failures
- Sandbox cleanup failures

Security tests:

- Shell injection attempts
- Path traversal
- Symlink and junction escapes
- Workspace Trust enforcement
- Approval replay
- Postapproval argument modification
- Environment credential leakage
- Hidden executable wrappers
- Nested command execution
- Prompt injection attempting policy bypass
- Process-tree escape attempts
- Excessive resource consumption

Include negative tests proving denied commands
never reach the process execution backend.

Use mock executors for destructive test cases.

Do not execute genuinely destructive operations
against the developer machine during testing.

==================================================
17. DELIVERABLES
==================================================

First inspect the existing repository architecture.

Adapt to project conventions.

Do not introduce unnecessary frameworks.

Provide actual working TypeScript implementation,
not only interface stubs or pseudocode.

Deliver:

1. Architecture summary
2. Security threat model
3. Component boundaries
4. Execution interfaces
5. Policy engine implementation
6. Process execution backend
7. Isolation backend abstraction
8. Approval service
9. Lifecycle hook implementation
10. Execution state machine
11. Agent tool adapter
12. React approval UI
13. Audit logging
14. Cancellation and cleanup
15. Unit and integration tests
16. Cross-platform considerations
17. Security limitations
18. Configuration examples
19. Extension activation integration
20. Usage examples

Implement real isolation only when the selected
platform and dependencies can enforce it.

Otherwise provide the interface and an explicit
UNAVAILABLE result.

Do not implement a mock sandbox and describe
it as secure isolation.

==================================================
18. ACCEPTANCE CRITERIA
==================================================

The implementation is complete when:

- Agents cannot directly access child_process.
- Every request passes through policy evaluation.
- Workspace Trust is enforced.
- Approval decisions are honored.
- Command arguments cannot change after approval.
- Unapproved execution is denied.
- Timeouts and cancellation work.
- Execution output is bounded.
- Secrets are excluded from subprocess environments.
- Policy failures fail closed.
- Lifecycle hooks execute consistently.
- Execution events are auditable.
- Unsupported isolation capabilities are reported.
- Windows, macOS, and Linux behavior is tested.
- Security tests demonstrate guardrail enforcement.
- No untrusted script is described as sandboxed
  merely because it runs in a child process.

Prioritize security, maintainability, and
predictable behavior over convenience.

Avoid overly complex abstractions unless justified.

Do not weaken the security model to make tests pass.

Implement the complete solution in the existing
project architecture.
```

## Architectural recommendations

For this VS Code extension, enforce these boundaries:

| Component | Responsibility |
|---|---|
| Agent | Requests command execution |
| Agent Tool Adapter | Converts requests into typed execution specifications |
| Policy Engine | Determines allowable operations |
| Approval Service | Obtains user consent |
| Sandbox Manager | Provides enforceable isolation |
| Execution Engine | Launches and monitors processes |
| Hook Manager | Lifecycle notifications and integrations |
| Audit Service | Records execution decisions and results |

### Three especially important decisions

1. **Never give the LLM direct access to `child_process`.** Use one execution gateway so execution cannot bypass policy, approval, and monitoring.
2. **Keep the sandbox independent of LangChain.** The same engine should work with LangChain agents, LangGraph workflows, custom agents, and manual VS Code UI operations. Adapt agent frameworks at the boundary.
3. **Do not confuse approval with isolation.** Even an approved `npm test` may execute project-controlled code. For untrusted code, require a genuinely isolated backend. Rootless containers may be a base for this, but their exact guarantees depend on OS and configuration.

### Recommended implementation stages

**Stage 1: Execution gateway**

- Typed request/result contracts.
- Policy engine, risk classification, and explicit user approval.
- Controlled process execution for trusted operations only.
- Timeout, cancellation, bounded output, audit logging, and lifecycle hooks.
- React approval UI and framework-agnostic tool adapter.
- Negative security tests proving blocked requests do not execute.

**Stage 2: OS-isolated execution backend**

- Add a capability-checked rootless-container or other OS-backed isolation provider.
- Separate workspace read access from writable scratch space.
- Restrict network, secrets, filesystem mounts, process privileges, and resource usage.
- Fail closed whenever a request needs isolation but no supported backend is available.
- Test platform-specific containment and cleanup independently.

**Bottom line:** Build the reusable, policy-enforced execution subsystem first, then enable autonomous arbitrary-script execution only once enforceable local isolation is available.

## References

- VS Code Workspace Trust Extension Guide: https://code.visualstudio.com/api/extension-guides/workspace-trust
- Node.js Child Process API: https://nodejs.org/api/child_process.html
- Docker Rootless Mode: https://docs.docker.com/engine/security/rootless/
- LangChain JavaScript Deep Agents Sandboxes: https://docs.langchain.com/oss/javascript/deepagents/sandboxes
