import { describe, expect, it } from "vitest";
import { deepSeekBilling } from "./deepseekBilling.js";

describe("deepSeekBilling", () => {
  it("reports peak and the time until off-peak inside a weekday window", () => {
    const billing = deepSeekBilling(new Date("2026-12-22T07:15:00Z"), "UTC");
    expect(billing.peak).toBe(true);
    expect(billing.label).toBe("Peak · off-peak in 2h 45m");
    expect(billing.nextChangeAt.toISOString()).toBe("2026-12-22T10:00:00.000Z");
    expect(billing.title).toContain("01:00–04:00 & 06:00–10:00");
  });

  it("treats the gap between windows as off-peak", () => {
    const billing = deepSeekBilling(new Date("2026-12-22T04:30:00Z"), "UTC");
    expect(billing.peak).toBe(false);
    expect(billing.label).toBe("Off-peak · peak in 1h 30m");
  });

  it("skips the weekend to Monday's first window", () => {
    // Saturday 12:00 UTC → Monday 01:00 UTC.
    const billing = deepSeekBilling(new Date("2026-12-26T12:00:00Z"), "UTC");
    expect(billing.peak).toBe(false);
    expect(billing.nextChangeAt.toISOString()).toBe("2026-12-28T01:00:00.000Z");
    expect(billing.label).toBe("Off-peak · peak in 37h");
  });

  it("shows peak windows in the viewer's time zone, honouring DST", () => {
    const winter = deepSeekBilling(
      new Date("2026-12-22T12:00:00Z"),
      "America/New_York",
    );
    expect(winter.title).toContain("20:00–23:00 & 01:00–05:00");
    const summer = deepSeekBilling(
      new Date("2026-07-14T12:00:00Z"),
      "America/New_York",
    );
    expect(summer.title).toContain("21:00–00:00 & 02:00–06:00");
  });
});
