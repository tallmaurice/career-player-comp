// Facts floor 2 (12/18): no career length without dates, and no duties the résumé doesn't give.
// Inputs and the old outputs are the 8 examples-v2 runs (tests/fixtures/facts-floor-2). Code only, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { rootUrl } from "./setup.mts";

const cc = await import(rootUrl("lib/engine/claim-check.ts"));
const rf = await import(rootUrl("lib/engine/report-facts.ts"));
const ix = await import(rootUrl("lib/engine/index.ts"));
const dir = new URL("./fixtures/facts-floor-2/", import.meta.url);
type Comp = Record<string, any>;
const load = (n: string) => ({
  inp: JSON.parse(fs.readFileSync(new URL(`in-${n}.json`, dir), "utf8")) as { careerText: string; answers: Record<string, string> },
  comp: (() => { const o = JSON.parse(fs.readFileSync(new URL(`out-${n}.json`, dir), "utf8")); return (o.comp ?? o) as Comp; })(),
});
const NOW = new Date("2026-12-18T15:00:00Z");

test("undated careers (keeper, teacher, bookkeeper, Sanders, Rogers) have no span", () => {
  for (const n of ["boston-light-keeper", "elementary-teacher", "bookkeeping-clerk", "harland-sanders", "fred-rogers"]) {
    const { inp } = load(n);
    assert.equal(rf.careerYears(inp.careerText, NOW), null, n);
    assert.equal(ix.careerSpanLine(inp.careerText, NOW), null, n);
    assert.match(ix.noSpanLine(inp.careerText, NOW), /NO CAREER LENGTH/, n);
  }
});

test("dated careers keep their span and get no NO CAREER LENGTH line", () => {
  const want: Record<string, number> = { chef: 27, hvac: 22, nurse: 21 };
  for (const [n, y] of Object.entries(want)) {
    const { inp } = load(n);
    assert.equal(rf.careerYears(inp.careerText, NOW)?.years, y, n);
    assert.equal(ix.noSpanLine(inp.careerText, NOW), null, n);
  }
  assert.equal(rf.careerYears("Writer, Acme, since 2015", NOW)?.years, 11);
});

test("finalizeFacts: seasons is N/A and no year-range rows when the dates give no span; ages are never career length", () => {
  for (const n of ["boston-light-keeper", "elementary-teacher", "bookkeeping-clerk", "harland-sanders", "fred-rogers"]) {
    const { inp, comp } = load(n);
    const out = rf.finalizeFacts(comp as never, inp.careerText, NOW) as Comp;
    assert.equal(out.stat_line.seasons, "N/A", n);
    for (const r of out.season_stats) assert.doesNotMatch(String(r.year), /\b(?:yrs?|years?|seasons?)\b\s*\d|^\s*\d+\s*-\s*\d+\s*$/i, `${n}: ${r.year}`);
  }
  const s = load("harland-sanders");
  const out = rf.finalizeFacts(s.comp as never, s.inp.careerText, NOW) as Comp;
  assert.equal(out.season_stats.some((r: Comp) => /65/.test(r.year)), false);
  assert.equal(out.season_stats.length, 2);
  const k = load("boston-light-keeper");
  assert.equal((rf.finalizeFacts(k.comp as never, k.inp.careerText, NOW) as Comp).season_stats.length, 0);
});

test("finalizeFacts leaves dated careers alone (chef 27, hvac 22, rows kept)", () => {
  for (const [n, y] of [["chef", "27"], ["hvac", "22"], ["nurse", "21"]] as const) {
    const { inp, comp } = load(n);
    const out = rf.finalizeFacts(comp as never, inp.careerText, NOW) as Comp;
    assert.equal(out.stat_line.seasons, y);
    assert.equal(out.season_stats.length, comp.season_stats.length);
  }
});

test("floor: 'Twenty-five years on one post' is flagged when the model's own stat line is the only backing", () => {
  const { inp, comp } = load("boston-light-keeper");
  const hits = cc.floors(comp, inp.careerText, inp.answers).filter((r: Comp) => /Twenty-five years/.test(r.sentence));
  assert.ok(hits.length >= 1);
});

test("floor: duties the résumé never gives are flagged, true ones are not", () => {
  const flaggedSpans = (n: string) => cc.floors(load(n).comp, load(n).inp.careerText, load(n).inp.answers).filter((r: Comp) => r.kind === "duty").map((r: Comp) => r.span);
  assert.ok(flaggedSpans("nurse").some((s: string) => /taught/.test(s)));
  assert.ok(flaggedSpans("hvac").some((s: string) => /Customer/i.test(s)));
  assert.ok(flaggedSpans("chef").some((s: string) => /Trains the cooks/.test(s)));
  // a résumé that does say it
  const { comp } = load("nurse");
  const c = structuredClone(comp);
  c.badges[1].earned_by = "Reads like someone who taught the floor to new aides.";
  const duty = cc.floors(c, "Charge nurse, St. Mary's, 2016 to present. Taught new aides and trained RNs.", {}).filter((r: Comp) => r.kind === "duty");
  assert.equal(duty.length, 0);
});

test("claim desk: prompt asks for duties and undated lengths; message carries the no-length line only when undated", () => {
  assert.match(cc.CLAIM_SYSTEM, /a duty, scene or relationship attributed to the person/);
  assert.match(cc.CLAIM_SYSTEM, /"kind":"count\|duration\|title\|employer\|superlative\|life_event\|duty\|contradicted"/);
  const k = load("boston-light-keeper");
  const m = cc.claimMessage(k.comp, k.inp.careerText, k.inp.answers, cc.claimSentences(k.comp));
  assert.match(m, /NO CAREER LENGTH/);
  const h = load("hvac");
  assert.doesNotMatch(cc.claimMessage(h.comp, h.inp.careerText, h.inp.answers, cc.claimSentences(h.comp)), /NO CAREER LENGTH/);
});

test("neverEmpty states no career length for an undated résumé", () => {
  const { inp, comp } = load("elementary-teacher");
  for (const p of cc.HEADLINE_PATHS) {
    if (p === "contract.descriptor" || p === "draft.note") continue;
    assert.doesNotMatch(cc.neverEmpty(p, comp, inp.careerText, NOW), /\b(?:seasons?|years?)\b/i, p);
  }
});

test("runClaimStage: a flagged undated career length is repaired out, not shipped", async () => {
  const { inp, comp } = load("boston-light-keeper");
  const c = structuredClone(comp);
  let items: Comp[] = [];
  const st = await cc.runClaimStage(c, inp.careerText, inp.answers, async () => JSON.stringify({ facts: [] }), async (x: Comp, it: Comp[]) => {
    items = it;
    const y = structuredClone(x);
    y.full_report = y.full_report.replace(/Twenty-five years on one post is a long time/, "One post is a long time");
    return y;
  });
  assert.ok(items.some((i) => /Twenty-five years/.test(i.text)));
  assert.doesNotMatch(st.comp.full_report, /Twenty-five years/);
});

test("finalizeFacts: a season row never runs to 'present' when the résumé never says so (Rogers 1968-present)", () => {
  const { inp, comp } = load("fred-rogers");
  const c = structuredClone(comp);
  c.season_stats = [{ year: "1968", team: "National Broadcast Debut", line: "x" }, { year: "1968-present", team: "Neighborhood", line: "895 episodes" }];
  const out = rf.finalizeFacts(c as never, inp.careerText, NOW) as Comp;
  assert.deepEqual(out.season_stats.map((r: Comp) => r.year), ["1968", "1968"]);
  // a résumé that does say present keeps it
  const h = load("hvac");
  const k = structuredClone(h.comp);
  k.season_stats = [{ year: "2020-present", team: "Keystone Air", line: "x" }];
  assert.equal((rf.finalizeFacts(k as never, h.inp.careerText, NOW) as Comp).season_stats[0].year, "2020-present");
});
