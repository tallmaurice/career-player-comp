// A role marked "present" is counted to today's year (12/11/2026 fix). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const { todayLine } = await import(rootUrl("lib/engine/index.ts"));

test("todayLine names the month and year in New York time", () => {
  // 3 am UTC on Jan 1 is still Dec 31 in New York.
  assert.match(todayLine(new Date("2027-01-01T03:00:00Z")), /^TODAY: December 2026\. .*through 2026/);
  assert.match(todayLine(new Date("2026-12-11T15:00:00Z")), /^TODAY: December 2026\./);
});
