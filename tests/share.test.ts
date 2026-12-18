import { describe, expect, it } from "vitest";
import { isAbort, pickShareMode } from "@/lib/share";

const file = new File(["x"], "c.png", { type: "image/png" });
describe("pickShareMode", () => {
  it("file ready and supported -> file", () =>
    expect(pickShareMode({ hasShare: true, file, canShareFiles: true, hasClipboard: true })).toBe("file"));
  it("file not ready -> link", () =>
    expect(pickShareMode({ hasShare: true, file: null, canShareFiles: false, hasClipboard: true })).toBe("link"));
  it("files unsupported -> link", () =>
    expect(pickShareMode({ hasShare: true, file, canShareFiles: false, hasClipboard: true })).toBe("link"));
  it("no share, clipboard -> copy", () =>
    expect(pickShareMode({ hasShare: false, file, canShareFiles: false, hasClipboard: true })).toBe("copy"));
  it("nothing -> download", () =>
    expect(pickShareMode({ hasShare: false, file: null, canShareFiles: false, hasClipboard: false })).toBe("download"));
  it("abort detection", () => {
    const e = new Error("x");
    e.name = "AbortError";
    expect(isAbort(e)).toBe(true);
    expect(isAbort(new Error("y"))).toBe(false);
  });
});
