// Fixes after the r6 live check (12/17): a right badge rewrite refused over "Joined", near-duplicate badge names,
// a card left opening on "That's..." after its first sentence was cut, and a false fact about the comp player.
// Every case uses the r6 line verbatim where one exists (marked REAL). No network, no API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const cc = await import(rootUrl("lib/engine/claim-check.ts"));
const vc = await import(rootUrl("lib/engine/voice-checks.ts"));
const pf = await import(rootUrl("lib/engine/player-facts.ts"));
const { FEW_SHOT_EXAMPLES } = await import(rootUrl("lib/engine/system-prompt.ts"));

type Comp = Record<string, any>;
function blank(player = "Isiah Thomas"): Comp {
  const b = FEW_SHOT_EXAMPLES.split("COMP:\n")[1];
  const c = JSON.parse(b.slice(0, b.lastIndexOf("}") + 1));
  c.player_name = player;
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
const rec = (path: string, sentence: string, extra: Comp = {}) => ({ s: 1, path, sentence, claim: "x", kind: "superlative", ok: false, votes: 3, ...extra });

// ---- 1. "Joined Complex as..." ------------------------------------------------------------------------------

const MAURICE = [
  "Editor-in-Chief | Complex | Oct 2020 to Mar 2022",
  "Senior Managing Editor | SportsNet New York (SNY) | 2018 to 2020",
  "Senior Managing Editor | Bleacher Report | 2016 to 2018",
  "Deputy Editor / Associate Editor | Complex | May 2014 to 2016",
].join("\n");
// REAL, r6 Maurice B badge 3's rewrite, refused live as "invented: Joined".
const JOINED = "Joined Complex as a Deputy/Associate Editor in May 2014 and came back as Editor-in-Chief in October 2020, after stops at Bleacher Report, SNY, and the SNY title run, one rung higher each time.";

test("facts: a verb opening a sentence before a résumé name is not a name (REAL r6 'Joined Complex')", () => {
  const c = blank();
  assert.deepEqual(vc.inventedFacts(JOINED, MAURICE, c), []);
  assert.deepEqual(vc.inventedFacts("Deputy to Editor-in-Chief | Joined Complex in 2014.", MAURICE, c), []); // "|" starts a sentence
  // Names still count at a sentence start: not verb-shaped, or the next name is unknown.
  assert.deepEqual(vc.inventedFacts("Marcus Hale handled it.", MAURICE, c), ["Marcus", "Hale"]);
  assert.deepEqual(vc.inventedFacts("Fox Sports hired you.", `${MAURICE}\nSports desk`, c), ["Fox"]);
  assert.deepEqual(vc.inventedFacts("Joined Gannett in 2014.", MAURICE, c), ["Joined", "Gannett"]);
});

test("rewrite: the r6 badge rewrite is applied, not refused (REAL)", () => {
  const c = blank();
  const units = [{ id: "1", path: "badges.2", text: "x", label: "x", earned_by: "x", problems: ["p"] }];
  const r = cc.applyRewrites(c, units, JSON.stringify({ "1": { label: "Deputy to Editor-in-Chief", earned_by: JOINED } }), MAURICE);
  assert.deepEqual(r.rejected, {});
  assert.equal(r.comp.badges[2].earned_by, JOINED);
});

// ---- 2. Near-duplicate badge names --------------------------------------------------------------------------

test("sameBadge: the r6 nurse pair is one name; different names are not (REAL)", () => {
  assert.ok(cc.sameBadge("Cut The ED Wait 4.1 To 2.9", "Cut ED Wait From 4.1 To 2.9 Hours"));
  assert.ok(cc.sameBadge("Prep List Poet", "prep list poet")); // r5c run 3 cook
  assert.ok(!cc.sameBadge("Keeps A Steady Face On Every Rung", "Cut ED Wait From 4.1 To 2.9 Hours"));
  assert.ok(!cc.sameBadge("Blank Page Builder", "Hall of Fame Thank-You"));
  assert.ok(!cc.sameBadge("Cut The Wait By A Full Hour", "Cut ED Wait From 4.1 To 2.9 Hours"));
});

const NURSE_FINAL = [
  { label: "Keeps A Steady Face On Every Rung", earned_by: "Manage 6 department managers and about 140 staff across admissions, transport and bed management." },
  { label: "Cut The ED Wait 4.1 To 2.9", earned_by: "Describes the job as coaching people up while the 24% to 15% turnover drop and the nine-unit scheduling rollout read as running them" },
  { label: "Cut ED Wait From 4.1 To 2.9 Hours", earned_by: "Took the ED average wait from 4.1 hours to 2.9 hours across two years as Director of Patient Operations" },
];
const NURSE_DRAFT_LABELS = ["Keeps Everyone Calm, Including Themselves", "Runs It, Says It Coaches It", "Cut The Wait By A Full Hour"];

test("backstop: of two near-duplicate badge names, the one that fits its own body less takes the draft's name (REAL r6 nurse)", () => {
  const c = blank();
  c.badges = NURSE_FINAL.map((b) => ({ ...b, category: "skill", tier: "Gold" }));
  const draft = blank();
  draft.badges = NURSE_DRAFT_LABELS.map((label) => ({ label, earned_by: "x", category: "skill", tier: "Gold" }));
  const b = cc.backstopClaims(c, [], "", [draft]);
  assert.equal(b.comp.badges[1].label, "Runs It, Says It Coaches It");
  assert.equal(b.comp.badges[2].label, "Cut ED Wait From 4.1 To 2.9 Hours");
  assert.ok(b.kept.some((k: Comp) => k.path === "badges.1.label"));
});

test("backstop: when the draft's name is flagged, the badge is named from its own earned_by", () => {
  const c = blank();
  c.badges = NURSE_FINAL.map((b) => ({ ...b, category: "skill", tier: "Gold" }));
  const draft = blank();
  draft.badges = NURSE_DRAFT_LABELS.map((label) => ({ label, earned_by: "x", category: "skill", tier: "Gold" }));
  const b = cc.backstopClaims(c, [rec("badges.1.label", "Runs It, Says It Coaches It", { floor: true })], "", [draft]);
  assert.equal(b.comp.badges[1].label, "Describes the job as");
});

test("rewrite: a rewritten badge name that nearly matches another badge's is replaced (REAL r6 nurse names)", () => {
  const c = blank();
  c.badges = NURSE_FINAL.map((b) => ({ ...b, category: "skill", tier: "Gold" }));
  const units = [{ id: "1", path: "badges.1", text: "x", label: "x", earned_by: "x", problems: ["p"] }];
  const r = cc.applyRewrites(c, units, JSON.stringify({ "1": { label: "Cut The ED Wait 4.1 To 2.9", earned_by: "Took the ED average wait from 4.1 hours to 2.9 hours" } }), "ED average wait from 4.1 hours to 2.9 hours");
  assert.deepEqual(r.rejected, {});
  assert.notEqual(r.comp.badges[1].label, "Cut The ED Wait 4.1 To 2.9");
});

// ---- 3. A field never opens by pointing back at a cut sentence ----------------------------------------------

// REAL, r6 Maurice A: the card after the repair, and the draft's card.
const CUT_ME = "Fifteen years across Barstool, Complex, Bleacher Report, SNY, BET and ESPN, and the one that got built from nothing was a Yankees vertical at a network that didn't own the Yankees.";
const THATS = "That's the crossover you keep going back to, and it still beats the defender you were supposed to fear.";
const DRAFT_CARD = "Fifteen years, six outlets, and a habit of leaving the house just as the second-floor renovation pays off. The crossover that made the career is still the first thing you reach for, and it still gets you past the defender you were supposed to fear.";

test("dangling: cutting a field's first sentence takes a 'That's...' after it too, so the field goes to the rewrite (REAL r6 Maurice A)", () => {
  const c = blank();
  c.card_summary = `${CUT_ME} ${THATS}`;
  const sv = cc.survivors(c, [rec("card_summary", CUT_ME, { span: "the one that got built from nothing was a Yankees vertical" })]);
  assert.deepEqual(sv.map((x: Comp) => x.text), [CUT_ME, THATS]);
});

test("dangling: the backstop never leaves the card opening on 'That's' (REAL r6 Maurice A)", () => {
  const c = blank();
  c.card_summary = `${CUT_ME} ${THATS}`;
  const draft = blank();
  draft.card_summary = DRAFT_CARD;
  const b = cc.backstopClaims(c, [rec("card_summary", CUT_ME, { span: "the one that got built from nothing was a Yankees vertical" })], "", [c, draft]);
  assert.ok(!/^That/.test(b.comp.card_summary), b.comp.card_summary);
  assert.equal(b.comp.card_summary, DRAFT_CARD);
});

test("dangling: a paragraph keeps a back-pointing sentence that has a kept sentence before it, or that opened it to begin with", () => {
  const c = blank();
  // REAL r5c Maurice B draft paragraph: both sentences before "That is" flagged, so it would open the paragraph.
  const P1 = "The self-image gap is that you think people underestimate you, but the tape says you are the one who keeps leaving.";
  const P2 = "A lot of your exits are right when the building becomes maintenance.";
  const P3 = "That is a credible way to build a career and a terrible way to be remembered by the staff who stayed.";
  c.full_report = `Quiet one. Quiet two.\n\n${P1} ${P2} ${P3}\n\nThat is the gap, and it is wide. Quiet three.`;
  const two = cc.survivors(c, [rec("full_report", P1), rec("full_report", P2)]);
  assert.ok(two.some((x: Comp) => x.text === P3));
  const one = cc.survivors(c, [rec("full_report", P2)]);
  assert.ok(!one.some((x: Comp) => x.text === P3)); // P1 stays in front of it
  const none = cc.survivors(c, [rec("full_report", "Quiet three.")]);
  assert.ok(!none.some((x: Comp) => /^That is the gap/.test(x.text))); // REAL r6 nurse: it opened the paragraph in the draft
});

// ---- 4. Facts about the comp player --------------------------------------------------------------------------

// REAL, r6 Maurice B full report.
const PETTIT = "Pettit ran his own versions of this, too, a player who would rather have been a deep-bench specialist than a franchise player, because the specialist never has to watch the room after the trade.";
const flags = (player: string, text: string, path = "full_report") => {
  const c = blank(player);
  c.full_report = text;
  return pf.playerClaims(c, cc.claimSentences(c).filter((x: Comp) => x.path === path));
};

test("player facts: Bob Pettit as 'a deep-bench specialist' contradicts the pool (REAL r6)", () => {
  const r = flags("Bob Pettit", PETTIT);
  assert.equal(r.length, 1);
  assert.equal(r[0].span, "deep-bench");
  assert.match(r[0].why, /first-ever league MVP/);
});

test("player facts: faithful player lines pass (REAL lines from earlier rounds)", () => {
  assert.deepEqual(flags("Bob Pettit", "Pettit went the other way, from an unseen cut to a record-setting MVP in one league, then retired at the top before the decline could write the last chapter."), []);
  assert.deepEqual(flags("Bob Pettit", "Bob Pettit was cut from his high school team and became a league MVP by out-working everyone who had doubted him."), []);
  assert.deepEqual(flags("Lou Williams", "Lou Williams built a whole Hall of Fame-caliber case by being the best sixth man alive, which means being the guy who answers every problem."), []);
  assert.deepEqual(flags("Bill Walton", "Walton's second act was a Sixth Man of the Year and a broadcast booth, which is what happens when the body quits and the mouth keeps going."), []);
  assert.deepEqual(flags("Tamika Catchings", "Tamika Catchings spent her entire career in one franchise, then moved into running it, and you did the same thing inside one hospital system."), []);
});

test("player facts: titles, MVP, All-Star, role and era claims the pool rules out are flagged; the person's half is not", () => {
  assert.equal(flags("Hakeem Olajuwon", "Olajuwon never won a ring, and it showed.").length, 1);
  assert.equal(flags("Chris Paul", "Chris Paul won two titles running other people's offense.").length, 1);
  assert.equal(flags("Bob Pettit", "Pettit never won an MVP.").length, 1);
  assert.equal(flags("Larry Bird", "Bird was never an All-Star, just a worker.").length, 1);
  assert.equal(flags("Shane Battier", "Battier was the face of the franchise.").length, 0); // pool text says "All-Star": not ruled out
  assert.equal(flags("Robert Horry", "Horry was the franchise player in Houston.").length, 1);
  assert.equal(flags("Bob Pettit", "Pettit, a 1990s big, did it on the glass.").length, 1);
  assert.equal(flags("Bob Pettit", "Pettit did it in the 1950s and he was nobody's backup.").length, 0);
  assert.equal(flags("Bob Pettit", "Pettit was the first MVP, and you came off the bench at SNY.").length, 0);
  assert.equal(flags("Bob Pettit", "Like Pettit, you were never a star in your 30s.").length, 0);
  assert.equal(flags("Bob Pettit", "Pettit was a star. He was never a backup.").length, 0); // negated
  assert.equal(flags("Bob Pettit", "Pettit was a star. He was a backup his whole career.").length, 1); // he/she after the name
  assert.equal(flags("Nobody In Pool", "Nobody was a backup.").length, 0);
});

test("player facts: a flagged player line goes to the repair as a floor record", async () => {
  const c = blank("Bob Pettit");
  c.full_report = `Quiet a.\n\n${PETTIT}\n\nQuiet b.`;
  let items: Comp[] = [];
  await cc.runClaimStage(c, MAURICE, {}, async () => JSON.stringify({ claims: [] }), async (comp: Comp, it: Comp[]) => { items = it; return comp; });
  const it = items.find((x) => x.text === PETTIT);
  assert.ok(it, JSON.stringify(items));
  assert.match(it!.notes!.join(" "), /deep-bench/);
});
