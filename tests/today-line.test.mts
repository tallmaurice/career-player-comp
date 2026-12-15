// A role marked "present" is counted to today's year (12/11/2026 fix). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const { todayLine, careerSpanLine } = await import(rootUrl("lib/engine/index.ts"));

test("todayLine names the month and year in New York time", () => {
  // 3 am UTC on Jan 1 is still Dec 31 in New York.
  assert.match(todayLine(new Date("2027-01-01T03:00:00Z")), /^TODAY: December 2026\. .*through 2026/);
  assert.match(todayLine(new Date("2026-12-11T15:00:00Z")), /^TODAY: December 2026\./);
});

test("careerSpanLine counts from the first dated job to present, skipping education", () => {
  const cv = "Operations Manager, Riverside Logistics (2019-present)\nWarehouse Associate, Riverside Logistics (2011-2015)\nEducation: A.A.S. Supply Chain Management, Middlesex County College, 2007.";
  assert.match(careerSpanLine(cv, new Date("2026-12-11T15:00:00Z")), /YEARS OF EXPERIENCE: 15 .*2011 to 2026/);
  assert.equal(careerSpanLine("No dates here", new Date("2026-12-11T15:00:00Z")), null);
});
