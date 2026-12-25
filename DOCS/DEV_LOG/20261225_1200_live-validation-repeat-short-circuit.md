# Live validation: repeated-read short-circuit and hard-stop (real DeepSeek calls)

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`

## What was validated

Two live runs against DeepSeek V4 Flash (`NEXUS_DEEPSEEK_API_KEY`) drove the **real** agent loop
in each product and confirmed the token-efficiency changes are live and effective.

### Nexa Harness (`runAgentLoop` + `ChatDeepSeek` + a real file-reading executor)

Prompt asked the model to `read_file` the same file twice. Result:

- `steps: 2`, `toolCalls: 2`, `stopReason: "completed"`.
- **`repeatedReads: 1`** — the second identical read was collapsed to an "unchanged" note.
- The model's answer quoted the note back verbatim: *"the second returned a duplicate-result
  notice (same content already in context)"* — it saw the note, did not re-fetch, and answered.
- Real cache accounting: step 2 reported `cachedInputTokens: 1792`, `peakStepInputTokens: 3947`,
  turn totals `inputTokens: 5447 / outputTokens: 478`.

### Flex Chat (`InProcessRuntime` + real `DeepSeekApiAdapter`, `maxRepeatReads: 2`)

Prompt asked the model to `read_file` the same file twice. Result:

- Two `read_file` calls with **identical `argsHash`** and **different `resultHash`** — the second
  result was replaced rather than re-sent.
- The session contains exactly one **"not re-added to context"** hard-stop note
  (`hardStopNotesInSession: 1`).

## Conclusion

The dominant live cost identified in the audit — repeated identical reads re-sent every step — is
now stopped at the source in both products: Nexa collapses the repeat to a one-line note, Flex Chat
hard-stops it past `maxRepeatReads`. Cache-read and reasoning tokens now flow into the Supervisor's
turn audits (see `20261225_1145_supervisor-metrics-cache-reasoning-steps.md`).

## Cost

~10 small DeepSeek calls total across both probes; each run answered in 2 model rounds. No provider
reasoning, file content, or key left the machine beyond the intended provider requests.
