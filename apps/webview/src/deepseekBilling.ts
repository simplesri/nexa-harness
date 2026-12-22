/**
 * DeepSeek time-of-day API billing. Ported from Flex Chat
 * (`sri-vs-ext-dsh-local/apps/webview/src/lib/deepseek-billing.ts`) and
 * extended with a structured `peak` flag, the next transition instant and a
 * holiday caveat.
 *
 * DeepSeek's published rule (effective 16 Aug 2026): peak is 01:00–04:00 and
 * 06:00–10:00 UTC, Monday–Friday; every other hour, weekends and Chinese
 * public holidays are off-peak at half the peak rate. Holidays are not
 * modelled here, so the tooltip says so rather than guessing.
 */

const PEAK_WINDOWS_UTC: readonly (readonly [number, number])[] = [
  [1, 4],
  [6, 10],
];

/** `HH:MM` in the viewer's time zone for a UTC hour on `now`'s UTC date (DST-correct). */
function utcHourToLocal(now: Date, hour: number, timeZone?: string): string {
  const instant = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour),
  );
  return instant.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(timeZone === undefined ? {} : { timeZone }),
  });
}

export function isDeepSeekPeak(date: Date): boolean {
  const day = date.getUTCDay();
  if (day === 0 || day === 6) return false;
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  return PEAK_WINDOWS_UTC.some(([start, end]) => hours >= start && hours < end);
}

/** Transitions only occur on UTC hour boundaries; a week always contains one. */
function nextTransition(now: Date): Date {
  const current = isDeepSeekPeak(now);
  const cursor = new Date(now.getTime());
  cursor.setUTCMinutes(0, 0, 0);
  for (let step = 0; step < 24 * 8; step += 1) {
    cursor.setUTCHours(cursor.getUTCHours() + 1);
    if (isDeepSeekPeak(cursor) !== current) return cursor;
  }
  return cursor;
}

function formatDistance(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

export interface DeepSeekBilling {
  readonly peak: boolean;
  /** Compact strip text, e.g. `Off-peak · peak in 3h 20m`. */
  readonly label: string;
  /** Local peak windows plus the schedule rule and caveats. */
  readonly title: string;
  readonly nextChangeAt: Date;
}

export function deepSeekBilling(now: Date, timeZone?: string): DeepSeekBilling {
  const peak = isDeepSeekPeak(now);
  const nextChangeAt = nextTransition(now);
  const distance = formatDistance(nextChangeAt.getTime() - now.getTime());
  const windows = PEAK_WINDOWS_UTC.map(
    ([start, end]) =>
      `${utcHourToLocal(now, start, timeZone)}–${utcHourToLocal(now, end, timeZone)}`,
  ).join(" & ");
  return {
    peak,
    nextChangeAt,
    label: peak
      ? `Peak · off-peak in ${distance}`
      : `Off-peak · peak in ${distance}`,
    title:
      `DeepSeek peak billing: ${windows} your time, Mon–Fri UTC ` +
      "(01:00–04:00 and 06:00–10:00 UTC). Other hours and weekends are " +
      "off-peak at half price. Chinese public holidays are also off-peak " +
      "but are not shown here.",
  };
}
