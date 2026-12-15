import { beforeEach, describe, expect, it } from "vitest";
import {
  _resetFunnelForTests,
  trackMadeReport,
  trackSharedCard,
} from "@/lib/funnel";

type W = { va?: unknown; vaq?: unknown[] };
const calls = () =>
  ((window as unknown as W).vaq ?? []).map((a) =>
    Array.from(a as ArrayLike<unknown>),
  );

beforeEach(() => {
  delete (window as unknown as W).va;
  delete (window as unknown as W).vaq;
  _resetFunnelForTests();
});

describe("funnel counts", () => {
  it("counts one /made-report per report object", () => {
    const a = {};
    expect(trackMadeReport(a)).toBe(true);
    expect(trackMadeReport(a)).toBe(false);
    expect(trackMadeReport({})).toBe(true);
    expect(calls()).toEqual([
      ["pageview", { route: "/made-report", path: "/made-report" }],
      ["pageview", { route: "/made-report", path: "/made-report" }],
    ]);
  });
  it("counts one /shared-card per call", () => {
    trackSharedCard();
    trackSharedCard();
    expect(calls()).toEqual([
      ["pageview", { route: "/shared-card", path: "/shared-card" }],
      ["pageview", { route: "/shared-card", path: "/shared-card" }],
    ]);
  });
});
