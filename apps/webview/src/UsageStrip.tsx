import { useEffect, useState, type ReactNode } from "react";
import type { SessionUsage } from "@nexa-harness/runtime/protocol";
import { deepSeekBilling } from "./deepseekBilling.js";

export function formatTokens(count: number): string {
  if (count < 1_000) return String(count);
  if (count < 1_000_000) return `${trimDecimal(count / 1_000)}K`;
  return `${trimDecimal(count / 1_000_000)}M`;
}

function trimDecimal(value: number): string {
  return (value >= 100 ? value.toFixed(0) : value.toFixed(1)).replace(
    /\.0$/u,
    "",
  );
}

/** Re-renders at each wall-clock minute so countdowns stay current. */
function useMinuteClock(enabled: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const current = new Date();
      setNow(current);
      timer = setTimeout(schedule, 60_000 - (current.getTime() % 60_000) + 50);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [enabled]);
  return now;
}

function StripItem(props: {
  readonly className: string;
  readonly label: string;
  readonly detail: string;
  readonly children?: ReactNode;
}) {
  return (
    <>
      <span className="strip-separator" aria-hidden="true">
        |
      </span>
      <span className={`strip-item ${props.className}`} title={props.detail}>
        {props.children}
        <span aria-hidden="true">{props.label}</span>
        <span className="sr-only">
          {props.label}. {props.detail}
        </span>
      </span>
    </>
  );
}

export interface UsageStripProps {
  readonly providerId: string | undefined;
  readonly usage: SessionUsage | undefined;
  /** Publisher-declared window for the selected model, when known. */
  readonly contextWindowTokens?: number | undefined;
  /** Usage already reported by the in-flight turn, not yet persisted. */
  readonly live?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
  };
}

export function UsageStrip(props: UsageStripProps) {
  const isDeepSeek = props.providerId === "deepseek";
  const now = useMinuteClock(isDeepSeek);
  const billing = isDeepSeek ? deepSeekBilling(now) : undefined;
  const usage = props.usage;
  const liveInput = props.live?.inputTokens ?? 0;
  const liveOutput = props.live?.outputTokens ?? 0;
  const input = (usage?.inputTokens ?? 0) + liveInput;
  const output = (usage?.outputTokens ?? 0) + liveOutput;
  const cached = usage?.cachedInputTokens ?? 0;
  const fresh = Math.max(0, input - cached);
  const unreported = usage?.unreportedTurns ?? 0;
  const tokensLabel = `${unreported > 0 ? "≥" : ""}${formatTokens(input + output)} tokens`;
  const tokensDetail =
    `Conversation spend reported by the provider: ${input.toLocaleString()} input (${cached.toLocaleString()} served from the prompt cache, ${fresh.toLocaleString()} fresh) + ` +
    `${output.toLocaleString()} output across ${usage?.reportedTurns ?? 0} turn(s)` +
    (liveInput + liveOutput > 0 ? ", including the turn in progress" : "") +
    "." +
    (unreported > 0
      ? ` ${unreported} turn(s) reported no usage and are not counted.`
      : "");

  return (
    <>
      {billing !== undefined && (
        <StripItem
          className={billing.peak ? "billing peak" : "billing off-peak"}
          label={billing.label}
          detail={billing.title}
        />
      )}
      <StripItem className="tokens" label={tokensLabel} detail={tokensDetail} />
      {usage?.estimatedHistoryTokens !== undefined && (
        <StripItem
          className="context-estimate"
          label={contextLabel(
            usage.estimatedHistoryTokens,
            props.contextWindowTokens,
          )}
          detail={
            `Estimated size of the conversation history the next prompt re-sends (about 4 characters per token; not provider-reported)` +
            (props.contextWindowTokens === undefined
              ? ". The model's context window is not declared, so automatic compaction is off."
              : ` out of a ${formatTokens(props.contextWindowTokens)}-token window.`) +
            (usage.compaction === undefined
              ? ""
              : ` Earlier messages were summarized on ${new Date(usage.compaction.createdAt).toLocaleString()}; the full history is still saved.`)
          }
        />
      )}
    </>
  );
}

export function contextLabel(
  estimated: number,
  windowTokens: number | undefined,
): string {
  const base = `~${formatTokens(estimated)} context (est.)`;
  if (windowTokens === undefined || windowTokens <= 0) return base;
  return `${base} · ${Math.min(999, Math.round((estimated / windowTokens) * 100))}%`;
}
