# Reasoning visibility, section copy icons and reply summary — 2026-12-22 13:05 EST

## What landed

- **Always-visible reasoning.** Provider reasoning streams into a section above the reply instead of a collapsed `<details>`. The body is capped at 10 lines (`max-height: 10lh`, with a `calc(10 * 1.45em)` fallback) and scrolls vertically. It follows the stream while the user is scrolled to the bottom, and leaves the scroll position alone once the user scrolls up. The header reads "Reasoning… (not saved)".
- **Reasoning stays with its reply but is never persisted.** Reasoning is held by run ID in React state (`TransientReasoning`). When `chat.finished` arrives, the run is linked to the saved assistant message. A failed run with partial text is linked to the partial message. Memory is bounded to 50 runs and 400K characters. Reasoning is never written to history, snapshots, logs or `vscode.setState`, and is never sent to the host unless the user clicks copy.
- **Copy icons.** The reasoning section and each assistant reply have a small copy icon (`CopyButton`). It copies the raw Markdown source through the host's `clipboard.copy`, so headings, lists and fences are preserved. For 1.5s afterwards it shows a check mark and the accessible label "… copied". User messages have no copy icon.
- **Per-section copy within a reply.** `splitReplySections` (`replySections.ts`) splits a reply into heading-delimited sections. Fenced code blocks inside a section become nested segments. `ReplyContent` (`TurnParts.tsx`) renders the reply section by section, for both finished and streaming replies:
  - When a reply has more than one section, each one gets a floating copy icon: "Copy introduction" for text before the first heading, otherwise "Copy section: <heading>". It copies the section's exact Markdown without surrounding blank lines.
  - Every fenced code block gets its own icon ("Copy <language> block"), which copies the code between the fences.
  - The segments join back into exactly the original text, so the visible reply is unchanged.
  - `#` lines inside a fence are not treated as headings.
  - An unclosed fence that is still streaming renders as code.
  - Splitting is capped at 50 headings.
- **Grey reply summary.** Each assistant reply ends with a muted line: model · duration · `X in / Y out` tokens · lines · code blocks (with their line count) · files referenced. Parts whose values are unknown are omitted.
- **Durable summary data.** Assistant messages now carry optional `durationMs`, `inputTokens` and `outputTokens` in the protocol. `ChatHost` records the turn duration, which is also used for `run.finished`. History schema 3 adds `messages.duration_ms`. The migration runs in a transaction and adds the column to existing version 2 databases.
- `findFileReferences` moved to a bridge-free `fileReferences.ts`, so the summary logic can be unit-tested without the webview bridge.

## Decisions

- In Ask/Plan mode nothing edits files, so the summary reports **files referenced** (distinct path-like references in the reply) instead of claiming files were touched. Agent-mode edit counts can replace this once Agent mode exists.
- "Each section" means three levels: the reasoning section, the whole reply, and each Markdown section and code block within the reply.
- Reasoning survives hiding the view (`retainContextWhenHidden`), but is intentionally lost on window reload or conversation switch. Cancelled runs drop their reasoning.

## Validation

- `pnpm check` (format, lint, typecheck, Vitest, build): passed. Results: runtime 34, extension 21 (including the duration/token round-trip and the version 2 → 3 upgrade test), webview 10 (including `turnSummary.test.ts` and `replySections.test.ts`).
- `cd apps\webview; pnpm test:e2e`: 10/10 passed. The new test "keeps streamed reasoning visible, copies sections and summarizes the reply" checks:
  - there is no `<details>`;
  - exactly 10 visible lines, with scrolling;
  - reasoning is kept after the run finishes and is never posted to the host;
  - the exact summary text;
  - the copy payloads for the reply, the reasoning, the introduction, "Plan" and the `ts` block;
  - that the rendered reply text equals the source;
  - the copied state;
  - user messages have no copy icon.
- Reviewed the screenshot `apps/webview/test-results/reasoning-reply.png` by eye.

## Manual F5 checks

1. Select a DeepSeek reasoning model and send a prompt that produces long reasoning. Check that the reasoning section stays open, stops growing at about 10 lines, and scrolls. Scroll up during streaming and check that it does not jump back.
2. When the run finishes, check that the reasoning remains above the reply. Ask for a reply with headings and a code block. Click the reply, section, code-block and reasoning copy icons, and paste each into an editor: the Markdown formatting should be intact.
3. Check that the grey line under the reply shows model, duration, tokens and counts.
4. Reload the window: the reasoning should be gone, while the reply and its summary remain. Older messages saved before this change show the summary without a duration.

## Remaining work

- No live provider was run; streaming behavior is verified only with the fake host.
- Phase 3/4 manual F5 checks remain open.
- Nothing is committed.
