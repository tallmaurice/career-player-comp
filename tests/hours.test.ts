import { describe, expect, it } from "vitest";
import { freeHours, hoursNotice, hoursLine, isOutsideFreeHours } from "@/lib/hours";

const cfg = { open: 8, close: 20, nightGateAfter: null as number | null };
// 2026-12-17 is EST (UTC-5)
const at = (utc: string) => new Date(utc);

describe("free-hours line", () => {
  it("reads defaults 8 to 20 from the same helper the route uses", () => {
    expect(freeHours({})).toEqual({ open: 8, close: 20, nightGateAfter: null });
    expect(freeHours({ FREE_OPEN_HOUR: "9", NIGHT_GATE_AFTER: "60" })).toEqual({ open: 9, close: 20, nightGateAfter: 60 });
  });
  it("says the hours plainly", () => {
    expect(hoursLine(8, 20)).toBe("Free reports run 8 am to 8 pm ET.");
  });
  it("shows outside hours, not inside", () => {
    expect(hoursNotice(at("2026-12-18T02:00:00Z"), cfg)).toContain("Free reports run 8 am to 8 pm ET."); // 9 pm ET
    expect(hoursNotice(at("2026-12-17T17:00:00Z"), cfg)).toBeNull(); // noon ET
    expect(hoursNotice(at("2026-12-18T01:00:00Z"), cfg)).toContain("8 pm"); // 8 pm ET sharp: closed
    expect(hoursNotice(at("2026-12-17T13:00:00Z"), cfg)).toBeNull(); // 8 am ET sharp: open
  });
  it("shows nothing when the night-open rule is on", () => {
    expect(hoursNotice(at("2026-12-18T02:00:00Z"), { ...cfg, nightGateAfter: 60 })).toBeNull();
  });
  it("boundary", () => {
    expect(isOutsideFreeHours(7, 8, 20)).toBe(true);
    expect(isOutsideFreeHours(19, 8, 20)).toBe(false);
    expect(isOutsideFreeHours(20, 8, 20)).toBe(true);
  });
});
