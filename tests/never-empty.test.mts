// Never-empty fallback (12/17, after live check r7): a headline field is never left blank. When every version of
// a field was cut, the backstop fills it with one plain sentence built from the résumé's facts, and that sentence
// passes every code floor. No network, no API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const cc = await import(rootUrl("lib/engine/claim-check.ts"));
const rf = await import(rootUrl("lib/engine/report-facts.ts"));
const vc = await import(rootUrl("lib/engine/voice-checks.ts"));
const { FEW_SHOT_EXAMPLES } = await import(rootUrl("lib/engine/system-prompt.ts"));

type Comp = Record<string, any>;
function blank(): Comp {
  const b = FEW_SHOT_EXAMPLES.split("COMP:\n")[1];
  const c = JSON.parse(b.slice(0, b.lastIndexOf("}") + 1));
  c.player_name = "Andre Miller";
  c.ovr = 84;
  let n = 0;
  const line = () => `Quiet w${++n}.`;
  for (const k of ["archetype_title", "ovr_rationale", "card_summary", "screenshot_line", "why_this_player", "secondary_comp", "front_office_fit", "comp_tone"]) c[k] = line();
  c.full_report = [line(), line(), line()].join("\n\n");
  for (const x of c.badges) { x.label = line(); x.earned_by = line(); }
  c.strengths = c.strengths.map(line);
  c.weaknesses = c.weaknesses.map(line);
  c.season_stats = c.season_stats.map((s: Comp) => ({ ...s, line: line() }));
  c.contract.descriptor = line();
  c.draft.note = line();
  return c;
}

const COOK = `Owner and Chef, Casa Ruiz, Tucson AZ, 2019 to present
- Opened a 40-seat restaurant after saving for three years; still in business five years on.
- Run a kitchen staff of 9 and a front-of-house team of 7.

Sous Chef, The Copper Table, Tucson AZ, 2015 to 2019
- Ran the line on dinner service for 120 covers a night.

Line Cook, Harbor Grill, San Diego CA, 2011 to 2015
- Worked the grill and saute stations at a seafood restaurant.

Dishwasher, then Prep Cook, Luigi's Pizzeria, San Diego CA, 2008 to 2011

Education
Culinary certificate, San Diego City College, 2011`;
const NOW = new Date("2026-12-17T12:00:00Z");
const HEAD = ["screenshot_line", "card_summary", "ovr_rationale", "front_office_fit", "why_this_player", "contract.descriptor", "draft.note"];
const val = (c: Comp, p: string) => p.split(".").reduce((o: any, k) => o?.[k], c) as string;
const set = (c: Comp, p: string, v: string) => { const ks = p.split("."); const last = ks.pop()!; ks.reduce((o: any, k) => o[k], c)[last] = v; };

/** Every code floor, run on one field's text, plus the invented-name check. */
function floorHits(c: Comp, path: string, resume: string): string[] {
  const probe = structuredClone(c);
  const hits = cc.floors(probe, resume, {}).filter((r: Comp) => !r.ok && r.path === path).map((r: Comp) => `${r.kind}: ${r.claim}`);
  return [...hits, ...vc.inventedFacts(val(c, path), resume, c)];
}

test("resumeFacts: first and latest roles, employer count, career years", () => {
  const f = cc.resumeFacts(COOK, NOW);
  assert.equal(f.years, 18);
  assert.deepEqual({ title: f.first.title, org: f.first.org }, { title: "Dishwasher", org: "Luigi's Pizzeria" });
  assert.deepEqual({ title: f.latest.title, org: f.latest.org }, { title: "Owner and Chef", org: "Casa Ruiz" });
  assert.equal(f.employers, 4);
});

test("the r7 RATIONALE example sentence", () => {
  assert.equal(cc.neverEmpty("ovr_rationale", blank(), COOK, NOW), "Eighteen seasons on the résumé across four employers, starting as Dishwasher at Luigi's Pizzeria, latest as Owner and Chef at Casa Ruiz.");
});

for (const path of HEAD) {
  test(`never-empty: ${path} filled from the facts and passes every floor`, () => {
    const c = blank();
    set(c, path, "");
    const b = cc.backstopClaims(c, [], COOK, [], NOW);
    const text = val(b.comp, path);
    assert.ok(text.trim().length > 10, `${path} is empty`);
    assert.match(text, /^[A-Z].*\.$/);
    assert.ok(!/[—–]/.test(text), "no dashes");
    assert.deepEqual(floorHits(b.comp, path, COOK), []);
    assert.ok(b.kept.some((k: Comp) => k.path === path));
    // The other headline fields stay as they were.
    for (const o of HEAD.filter((x) => x !== path)) assert.equal(val(b.comp, o), val(c, o));
    console.log(`  ${path}: ${text}`);
  });
}

test("never-empty: a résumé with no dates still gives a non-empty sentence in every field", () => {
  const NODATES = "Line cook at a seafood restaurant.\nRan the line on dinner service for 120 covers a night.";
  for (const path of HEAD) {
    const c = blank();
    set(c, path, "");
    const text = val(cc.backstopClaims(c, [], NODATES, [], NOW).comp, path);
    assert.ok(text.trim().length > 10, path);
    if (path === "contract.descriptor") assert.deepEqual(rf.descriptorTierClash(text, c.ovr), []);
  }
  // No dates and no OVR either: still never empty.
  const c = blank();
  delete c.ovr;
  c.ovr_rationale = "";
  assert.ok(cc.backstopClaims(c, [], NODATES, [], NOW).comp.ovr_rationale.length > 10);
  assert.equal(cc.backstopClaims(c, [], "", [], NOW).comp.ovr_rationale, "This report rates the career on the résumé as written.");
  // With an OVR and no dates, the OVR band wording.
  const d = blank();
  d.ovr_rationale = "";
  assert.equal(cc.backstopClaims(d, [], NODATES, [], NOW).comp.ovr_rationale, "An overall of 84 puts this career in the Max Contract band.");
});

test("never-empty: one dated role, one employer", () => {
  const one = "Head Baker, Corner Loaf, Austin TX, 2020 to present";
  assert.equal(cc.neverEmpty("ovr_rationale", blank(), one, NOW), "Six seasons on the résumé, as Head Baker at Corner Loaf.");
});

test("runClaimStage, the r7 cook case: flagged RATIONALE, rewrite cut again, ends non-empty and clean", async () => {
  const c = blank();
  // REAL r7 draft sentence, flagged by the duration floor (dishwasher 2008 to owner 2019 is 11 years).
  c.ovr_rationale = "Eighteen years of climbing one ladder from dishwasher to owner, with a forty-seat room still open five years on.";
  const REWRITE = "Seventeen years on one ladder from dishwasher to owner, with the forty-seat room still open five years on.";
  const sents = cc.claimSentences({ ...c, ovr_rationale: REWRITE });
  const sR = sents.find((x: Comp) => x.text === REWRITE).s;
  const call = async (sys: string, user: string) => {
    if (sys.startsWith("You are the answers desk")) return '{"facts":[]}';
    // Every model read of the rewrite flags it against the fixed 18, as in r7.
    if (user.includes(REWRITE)) return JSON.stringify({ facts: [{ s: sR, span: "Seventeen years", ok: false, kind: "duration" }] });
    return '{"facts":[]}';
  };
  const repair = async (comp: Comp) => comp;
  let asked = 0;
  const rewrite = async (_s: string, user: string) => {
    asked++;
    const u = JSON.parse(user).units.find((x: Comp) => x.field === "ovr_rationale");
    return JSON.stringify({ [u.id]: REWRITE });
  };
  const st = await cc.runClaimStage(c, COOK, {}, call, repair, { rewrite });
  assert.equal(asked, 1);
  const text = st.comp.ovr_rationale as string;
  assert.ok(text.trim().length > 10, "RATIONALE is empty");
  assert.match(text, /starting as Dishwasher at Luigi's Pizzeria, latest as Owner and Chef at Casa Ruiz/);
  assert.deepEqual(floorHits(st.comp, "ovr_rationale", COOK), []);
  assert.ok(st.kept.some((k: Comp) => k.path === "ovr_rationale" && /plain sentence/.test(k.why)));
  for (const p of HEAD) assert.ok(val(st.comp, p).trim(), `${p} empty`);
});
