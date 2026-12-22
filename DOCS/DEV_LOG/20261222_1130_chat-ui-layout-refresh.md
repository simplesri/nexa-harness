# Chat UI layout refresh

Date: December 22, 2026, 11:30 EST (-05:00). Status: implemented and checked in Playwright; F5 visual review pending.

## What landed

- Header: the brand row now shows only **Nexa Harness** and **New chat**; the session ID label is removed. Tabs (Chat, History, Settings, Diagnostics) sit on their own row, left-aligned under the brand.
- The top configuration status line (which showed the publisher configuration version) is removed. A bottom status bar shows readiness, **Retry** when configuration is unavailable, and the webview build number and local build timestamp.
- Build number: `<extension version>.<UTC yyyyMMddHHmm>` (for example `0.2.0.202612221627`), injected at Vite build time via `__NEXA_BUILD_NUMBER__`/`__NEXA_BUILD_TIME__`. The F5 pre-launch build refreshes it, so it identifies the running webview build.
- The current model/provider strip and **Change** moved below the status bar (chat screen only).
- Composer: Ask/Plan select and a paperclip icon button (accessible name "Attach workspace file") are on the left; a green **Send** (or **Stop**) is on the right. The Enter/Shift+Enter hint moved into the placeholder and the Send tooltip.
- Colors: provider reasoning uses neon green (`#39ff14`); user ("You") messages use bright orange (`#ff9f1a`). Both colors apply in every theme, including light and high-contrast. Assistant messages are unchanged.
- Alignment: VS Code's default 20 px webview body padding is removed, horizontal padding is reduced to 10 px and the message list is left-aligned at full width.

## Decisions

- Agent mode is not added here; it remains roadmap Phase 5 because it requires the permission presets, approvals and staged edits defined there.
- Reasoning stays neon green and user messages stay bright orange in every theme, as requested. If they are hard to read on a light background, adjusting them would need a separate product decision.

## Validation

- `pnpm check` passed (formatting, lint, typecheck, build; runtime 33 tests, extension 19 tests).
- `pnpm test:e2e` passed (7 tests). `e2e/phase4.spec.ts` now also asserts the status/build text, absent session label, status bar below the composer, model strip below the status bar and paperclip left of Send; it saves `test-results/phase4-layout.png`.

## Manual test steps

1. Press F5 and open the Nexa sidebar. Confirm tabs appear under the brand row and the content is no longer shifted right.
2. Confirm the bottom status bar shows Ready and a build number/time matching the latest build, with the model strip and **Change** beneath it.
3. Send a message to a reasoning-capable model; confirm reasoning text is neon green and your messages are orange.
4. Check the layout in a light theme and a high-contrast theme.

## Remaining work

- F5 visual verification in sidebar and editor views and across themes.
- Phase 4 and Phase 3 manual checks listed in their logs remain open.

## Follow-up (12:25 EST): pinned header and composer

- The app shell is now a fixed-height (`100vh`) flex column with `overflow: hidden`. The header/tabs, banners, composer, status bar and model strip never shrink; only the active screen's content region (`.timeline`, `.settings-panel`, `.history-panel` or `.diagnostics-panel`) scrolls. The sidebar no longer has a whole-pane scrollbar.
- Settings and History are full-width scroll containers with centered content padding, so their scrollbar sits at the pane edge. The composer textarea can be resized up to `40vh`.
- New Playwright test `scrolls only the conversation while header and composer stay pinned` (360×520 viewport, 40 messages) asserts the document has no overflow, the conversation overflows, and the title, tabs, message box, Send, status bar and model strip are in the viewport. Reverting the shell rule makes it fail (page overflow 4,795 px).
- Validation: `pnpm test:e2e` 8 passed; `pnpm check` passed.
