import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { trackFromCard } from "@/lib/fromCard";

type W = { va?: unknown; vaq?: unknown[] };

beforeEach(() => {
  delete (window as unknown as W).va;
  delete (window as unknown as W).vaq;
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("s=card landing", () => {
  it("records one /from-card pageview and strips the param", () => {
    window.history.replaceState(null, "", "/?s=card&x=1#top");
    expect(trackFromCard()).toBe(true);
    const q = (window as unknown as W).vaq!;
    expect(q).toHaveLength(1);
    expect(Array.from(q[0] as ArrayLike<unknown>)).toEqual([
      "pageview",
      { route: "/from-card", path: "/from-card" },
    ]);
    expect(window.location.search).toBe("?x=1");
    expect(window.location.hash).toBe("#top");
    expect(trackFromCard()).toBe(false);
    expect((window as unknown as W).vaq).toHaveLength(1);
  });
  it("ignores other visits", () => {
    window.history.replaceState(null, "", "/?s=other");
    expect(trackFromCard()).toBe(false);
    expect((window as unknown as W).vaq).toBeUndefined();
  });
});
