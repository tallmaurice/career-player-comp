import { beforeEach, describe, expect, it } from "vitest";
import {
  _resetFunnelForTests,
  trackMadeReport,
  trackSharedCard,
  trackStep,
  turnedAwayRoute,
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

describe("step routes", () => {
  it("each step posts exactly one pageview with its route", () => {
    for (const r of ["/started", "/added-career/typed", "/added-career/file", "/asked", "/card-ready", "/share-tap"]) {
      delete (window as unknown as W).vaq;
      expect(trackStep(r)).toBe(true);
      expect(calls()).toEqual([["pageview", { route: r, path: r }]]);
    }
  });
  it("turned-away reason is one of a fixed set", () => {
    expect(turnedAwayRoute("after_hours")).toBe("/turned-away/after_hours");
    expect(turnedAwayRoute("daily_cap")).toBe("/turned-away/daily_cap");
    expect(turnedAwayRoute("rate_limit")).toBe("/turned-away/rate_limit");
    expect(turnedAwayRoute("someone@x.com")).toBe("/turned-away/error");
    expect(turnedAwayRoute(undefined)).toBe("/turned-away/error");
  });
});
