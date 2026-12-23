# Agent change review and View diff fix

Date: 2026-12-22 18:28 EST (-05:00)

## What landed

- **Apply-then-review for Agent file changes** (create, edit, delete). Permission presets still decide whether Agent may write. Review decides whether a written change is **kept** or **undone**.
  - `apps/vscode-extension/src/review/reviewModel.ts`: pure hunk model. It covers the net change kind, hunk building (create/delete is one whole-file change), rebasing after a partial undo, and the bounded `ReviewFile` projection.
  - `apps/vscode-extension/src/review/reviewService.ts`:
    - Checkpoints the original under `<project>\.nexa\data\checkpoints` before the first write.
    - Keep and Undo work per change, per file or for everything.
    - Undo refuses on conflict (disk differs from the staged bytes); **Restore original** discards later user edits after confirmation.
    - Undo verifies the bytes on disk match the original exactly, including BOM and CRLF.
    - Owner-lock crash recovery skips reviews still open in another live window; checkpoints older than 30 days are pruned.
  - `apps/vscode-extension/src/review/reviewController.ts`:
    - Inline view: decorations plus **Keep | Undo** CodeLens above each change.
    - Side-by-side view: `vscode.diff` against the `nexa-original` content provider.
    - Navigation, a status bar item and editor-title buttons.
    - A modal confirmation before Undo all, and a recovery prompt for orphaned checkpoints.
  - **Commands** (category "Nexa"): `nexa.review.show`, `keepAll`, `undoAll`, `keepHunk`, `undoHunk`, `next`, `previous`.
  - **Keybindings**: Alt+F5 / Shift+Alt+F5 next/previous change, Ctrl+Alt+Y keep, Ctrl+Alt+N undo.
- **Webview Changes tab** (`apps/webview/src/ChangesPanel.tsx`):
  - A badge with the pending count.
  - Each file shows A/M/D, `+`/`−` stats and unified diff rows with before/after gutters; screen readers hear "Added:"/"Removed:" prefixes.
  - Keep/Undo per change, per file and for all; ↑ Prev/↓ Next; a view selector; conflict notice with Restore original.
  - Tool cards for successful writes show **Review change**.
- **Configuration:** `agent.review` with `mode` (`review` | `auto-keep`, default `review`), `view` (`inline` | `side-by-side`, default `inline`) and `revealOnChange` (default `true`). The user zone overrides the publisher zone. The publisher template `app-config.json` carries the defaults and `version.txt` is now `1.4.0` (**not published yet**).
- **View diff fix:** the approval context was discarded as soon as the approval was answered, so the request had nothing to show; with the `auto-edit` preset there was no approval at all.
  - `#showProposedDiff` now serves the staged before/after through the `nexa-proposed` scheme (`approvalId:side`). It keeps up to 50 recent proposals after the answer and opens in the active editor group.

## Key decisions and assumptions

- **Apply-then-review** rather than a hold-before-write: the agent can keep building and testing against real files, and the checkpoint guarantees exact rollback. `auto-keep` skips checkpoints for users who do not want review.
- Reused the `@nexa-commons/sdk/transactions` hunk helpers (`applySelectedHunks`, `toRevertHunks`) instead of writing a new diff engine.
- Pending reviews survive **New chat**.
- The Changes tab is shown only on an explicit reveal (status bar or **Nexa: Show Agent Changes**), not on every change, so streaming is not interrupted. Instead, `revealOnChange` opens the changed file at its first change.
- Logs record only static codes and counts, never paths or content. A test asserts that review logs do not contain the project root.

## Validation

Run from the repository root unless noted.

| Command                                                            | Result                                                                               |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `pnpm lint`                                                        | passed                                                                               |
| `pnpm typecheck`                                                   | passed                                                                               |
| `pnpm test`                                                        | passed: runtime 45, extension 51 (including 7 new `reviewService` tests), webview 11 |
| `pnpm build`                                                       | passed                                                                               |
| `pnpm exec playwright test e2e/review.spec.ts` (in `apps/webview`) | passed                                                                               |
| `pnpm exec playwright test` (in `apps/webview`, full suite)        | passed: 13                                                                           |

The new service tests cover:

- keep;
- partial undo with rebase;
- byte-exact rollback of create and delete (BOM + CRLF);
- conflict refusal, then restore (and logs free of paths);
- schema conformance of the projection;
- no-op drop;
- orphan recovery (a live owner is skipped).

## Manual F5 test steps

1. Select **Agent** with the **Auto-edit files** preset.
2. Ask Agent to edit two separate places in a file, create a file and delete a scratch file.
3. Verify the **Changes** tab, its badge and the status bar count.
4. Undo one change and keep the other.
5. Use Alt+F5 and the CodeLens actions, and toggle **Side by side**.
6. Click **Undo all** and confirm the prompt. Check that the created file is gone and the deleted file is back.
7. Edit a changed file yourself and confirm Undo reports a conflict and offers Restore original.
8. Close the window with a change pending. Confirm the next window offers **Keep changes** / **Undo changes**.
9. Click **View diff** on an approval card (with the **Ask to run tools** preset) and confirm the diff opens.

## Remaining work and limitations

- F5 manual verification is pending.
- Publish template `1.4.0` with `publish.bat` when ready.
- Undo does not roll back side effects of terminal commands.
- Undoing a create leaves empty parent folders.
- Not yet integrated with LangGraph checkpoints.
