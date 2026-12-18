// The claim check: fixed report text, fixed model replies. No network, no API.
// Covers the sentence list, reply parsing, the repair passages, the repair merge,
// the backstop, the "<number> times" floor, and the route wiring with a fake client.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { rootUrl } from "./setup.mts";

const FAKE_SDK = new URL("./fake-anthropic.mts", import.meta.url).href;
registerHooks({
  resolve: (spec, ctx, next) => (spec === "@anthropic-ai/sdk" ? { url: FAKE_SDK, shortCircuit: true } : next(spec, ctx)),
});
process.env.ANTHROPIC_API_KEY = "test-key";
for (const k of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) delete process.env[k];

const cc = await import(rootUrl("lib/engine/claim-check.ts"));
const vc = await import(rootUrl("lib/engine/voice-checks.ts"));
const fl = await import(rootUrl("lib/engine/claim-floors.ts"));
const { POST } = await import(rootUrl("app/api/generate-comp/route.ts"));
const { FEW_SHOT_EXAMPLES } = await import(rootUrl("lib/engine/system-prompt.ts"));

type Comp = Record<string, any>;
function blank(): Comp {
  const b = FEW_SHOT_EXAMPLES.split("COMP:\n")[1];
  const c = JSON.parse(b.slice(0, b.lastIndexOf("}") + 1));
  c.player_name = "Isiah Thomas";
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

const RESUME = "Senior Deputy Editor, ESPN, 2016 to 2019. Head of Editorial, PressBox, 2026 to present. Built a 12-person desk at Complex.";
const SIX = "You have built a new team from nothing six times and handed it off every time you got bored.";
const TOP = "You held one of the top editorial seats at ESPN.";

test("claimSentences numbers every sentence of the person's fields and skips comp_tone and secondary_comp", () => {
  const c = blank();
  c.card_summary = `${TOP} You also like deadlines.`;
  const s = cc.claimSentences(c);
  assert.deepEqual(s.map((x: Comp) => x.s), s.map((_: Comp, i: number) => i + 1));
  assert.ok(s.some((x: Comp) => x.path === "card_summary" && x.text === TOP));
  assert.ok(!s.some((x: Comp) => x.path === "comp_tone" || x.path === "secondary_comp"));
});

test("parseClaims keeps supported and unsupported claims, drops entries for sentences that don't exist, and drops a span that isn't in the sentence", () => {
  const c = blank();
  c.card_summary = `${SIX} ${TOP}`;
  const s = cc.claimSentences(c);
  const a = s.find((x: Comp) => x.text === SIX).s;
  const b = s.find((x: Comp) => x.text === TOP).s;
  const reply = JSON.stringify({ claims: [
    { s: a, claim: "built six teams", kind: "count", ok: false, span: "six times", why: "no count in the résumé" },
    { s: a, claim: "handed it off when bored", kind: "behavior", ok: false, span: "not in the sentence", why: "invented" },
    { s: b, claim: "ESPN seat", kind: "employer", ok: true },
    { s: 999, claim: "ghost", kind: "count", ok: false, span: "x" },
  ] });
  const r = cc.parseClaims(`here you go ${reply}`, s);
  assert.equal(r.length, 3);
  assert.equal(r[0].span, "six times");
  assert.equal(r[1].span, undefined); // fell back to the whole sentence
  assert.equal(r[2].ok, true);
  assert.equal(cc.parseClaims("not json", s), null);
  // a reply cut off by the token cap keeps the claims that closed
  const cutOff = '{"claims":[{"s":' + a + ',"claim":"built six teams","kind":"count","ok":false,"span":"six times"},{"s":' + b + ',"claim":"ESPN","kind":"empl';
  assert.equal(cc.parseClaims(cutOff, s)!.length, 1);
});

test("claimRepairItems makes one passage per sentence with every unsupported claim in its notes; supported claims make none", () => {
  const recs = [
    { s: 1, path: "card_summary", sentence: SIX, claim: "built six teams", kind: "count", ok: false, span: "six times", why: "no count" },
    { s: 1, path: "card_summary", sentence: SIX, claim: "handed off when bored", kind: "behavior", ok: false },
    { s: 2, path: "card_summary", sentence: TOP, claim: "ESPN", kind: "employer", ok: true },
  ];
  const items = cc.claimRepairItems(recs);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].problems, ["claim"]);
  assert.equal(items[0].notes.length, 2);
  assert.match(items[0].notes[0], /six times/);
});

test("mergeItems folds a claim passage into the voice check's passage on the same sentence", () => {
  const found = [{ id: "1", path: "card_summary", problems: ["pronoun"], text: SIX }];
  const extra = [{ id: "1", path: "card_summary", problems: ["claim"], text: SIX, notes: ["n"] }, { id: "2", path: "full_report", problems: ["claim"], text: TOP, notes: ["m"] }];
  const m = vc.mergeItems(found, extra);
  assert.equal(m.length, 2);
  assert.deepEqual(m[0].problems, ["pronoun", "claim"]);
  assert.deepEqual(m.map((x: Comp) => x.id), ["1", "2"]);
});

test("runVoiceRepair sends the claim passage to the one repair call, with the résumé, and splices the rewrite in", async () => {
  const c = blank();
  c.card_summary = `${SIX} Quiet.`;
  const extra = [{ id: "1", path: "card_summary", problems: ["claim"], text: SIX, notes: ['the résumé and answers do not support: built six teams, in the words "six times"'] }];
  let sent = "";
  let calls = 0;
  const r = await vc.runVoiceRepair(c, RESUME, async (system: string, user: string) => {
    calls++;
    sent = user;
    assert.match(system, /- claim:/);
    return JSON.stringify({ "1": "You have started a few desks from scratch." });
  }, extra);
  assert.equal(calls, 1);
  assert.equal(JSON.parse(sent).resume, RESUME);
  assert.equal(r.comp.card_summary, "You have started a few desks from scratch. Quiet.");
});

test("backstop: a sentence whose unsupported words survived the repair is cut; a clean one stays", () => {
  const c = blank();
  c.card_summary = `Quiet start. ${SIX} Quiet end.`;
  const recs = [{ s: 1, path: "card_summary", sentence: SIX, claim: "six teams", kind: "count", ok: false, span: "six times" }];
  const { comp, cut } = cc.backstopClaims(c, recs);
  assert.equal(comp.card_summary, "Quiet start. Quiet end.");
  assert.equal(cut.length, 1);
  const fixed = blank();
  fixed.card_summary = "Quiet start. You started a few desks. Quiet end.";
  const same = cc.backstopClaims(fixed, recs);
  assert.equal(same.cut.length, 0);
  assert.equal(same.comp.card_summary, fixed.card_summary);
});

test("backstop: a lone unsupported sentence in a season line gets the résumé's own closest line, never a stock line; a strengths or weaknesses entry is dropped", () => {
  const c = blank();
  c.season_stats[0].line = SIX;
  c.card_summary = "Quiet first. Quiet second.";
  c.weaknesses[0] = SIX;
  const before = c.weaknesses.length;
  const recs = [
    { s: 1, path: "season_stats.0.line", sentence: SIX, claim: "six", kind: "count", ok: false, span: "six times" },
    { s: 2, path: "weaknesses.0", sentence: SIX, claim: "six", kind: "count", ok: false, span: "six times" },
  ];
  const { comp } = cc.backstopClaims(c, recs, RESUME);
  assert.equal(comp.season_stats[0].line, "Built a 12-person desk at Complex.");
  assert.deepEqual(fl.fillerHits(comp), []);
  assert.equal(comp.weaknesses.length, before - 1);
  assert.ok(!JSON.stringify(comp).includes("six times"));
});

test("timesClaims: '<number> times' about the person with no such wording in the résumé is flagged; the résumé's own, or a line about the player, is not", () => {
  const c = blank();
  c.card_summary = `${SIX}`;
  c.full_report = "Isiah Thomas won two titles three times over.\n\nQuiet.";
  assert.deepEqual(cc.timesClaims(c, RESUME).map((r: Comp) => r.span), ["six times"]);
  assert.deepEqual(cc.timesClaims(c, "I rebuilt the desk six times in a row."), []);
});

// ---- Route wiring ----
const answers = { q1: "a", q2: "b", q3: "c", q4: "d", q5: "e", q6: "f", q7: "g", q8: "h" };
const post = (careerText: string) =>
  POST(new Request("http://localhost/api/generate-comp", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify({ careerText, answers }),
  }));
const fake = () => (globalThis as any).__fake;
beforeEach(() => ((globalThis as any).__fake = { calls: [], comp: JSON.stringify(blank()), repair: "{}", claims: '{"claims":[]}' }));

test("route: an unsupported hard fact rides the one repair call, the rewrite is re-checked, and the report comes back repaired", async () => {
  const c = blank();
  c.card_summary = `${SIX} Quiet.`;
  fake().comp = JSON.stringify(c);
  const sents = cc.claimSentences(c);
  const s = sents.find((x: Comp) => x.text === SIX).s;
  // Only the call whose chunk holds the sentence flags it; the re-check of the rewrite finds nothing.
  fake().claims = (user: string) => (user.includes(SIX) ? JSON.stringify({ facts: [{ s, span: "six times", resume: "nothing", ok: false, kind: "count" }] }) : '{"facts":[]}');
  fake().repair = JSON.stringify({ "1": "You have started a few desks from scratch." });
  const res = await post(RESUME);
  const body = await res.json();
  assert.equal(res.status, 200);
  const kinds = fake().calls.map((x: Comp) => `${x.kind}${x.claim ? ":claim" : ""}`);
  // Fact desk (3 runs x 3 reads) then the repair, then 3 reads of the one rewritten sentence.
  assert.deepEqual(kinds, ["stream", ...Array(9).fill("create:claim"), "create", ...Array(3).fill("create:claim")]);
  assert.match(JSON.parse(fake().calls[10].params.messages[0].content).passages[0].notes[0], /six times/);
  assert.match(fake().calls[11].params.messages[0].content, /You have started a few desks from scratch\./);
  assert.ok(!fake().calls[11].params.messages[0].content.includes("Quiet w"), "the re-check sees only the rewritten sentence");
  // A short field goes to the repair whole, so it comes back whole.
  assert.equal(JSON.parse(fake().calls[10].params.messages[0].content).passages[0].text, `${SIX} Quiet.`);
  assert.equal(body.comp.card_summary, "You have started a few desks from scratch.");
});

test("route: nothing flagged and no voice problem means no repair call and no re-check", async () => {
  await post(RESUME);
  const kinds = fake().calls.map((x: Comp) => `${x.kind}${x.claim ? ":claim" : ""}`);
  assert.deepEqual(kinds, ["stream", ...Array(9).fill("create:claim")]);
});

test("route: the repair keeps the claim in a headline field, so the backstop goes back to the draft's clean sentence, never a bullet or filler", async () => {
  const c = blank();
  c.card_summary = `Quiet start. ${SIX}`;
  fake().comp = JSON.stringify(c);
  const sents = cc.claimSentences(c);
  // The fact desk flags the draft's sentence only (a fixed reply would point its number at another sentence in the re-check).
  const flagged = JSON.stringify({ claims: [{ s: sents.find((x: Comp) => x.text === SIX).s, claim: "six teams", kind: "count", ok: false, span: "six times" }] });
  fake().claims = (user: string) => (user.includes(SIX) ? flagged : '{"claims":[]}');
  fake().repair = JSON.stringify({ "1": "You built it six times, again." });
  const body = await (await post(RESUME)).json();
  // Round 5: the card summary is a headline field, so no résumé bullet: the repair's version still says "six
  // times" (a code floor), so the backstop goes back to the draft and keeps its clean sentence.
  assert.equal(body.comp.card_summary, "Quiet start.");
  assert.deepEqual(fl.fillerHits(body.comp), []);
});

test("route: if the claim check fails, the report still ships, and the code floor still catches '<number> times'", async () => {
  const c = blank();
  c.card_summary = `Quiet start. ${SIX}`;
  fake().comp = JSON.stringify(c);
  fake().claims = new Error("overloaded");
  fake().repair = JSON.stringify({ "1": "You started desks, a few of them." });
  const res = await post(RESUME);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(!body.comp.card_summary.includes("six times"));
});

test("route: the claim calls run on Haiku 5.5 with thinking off, and carry the résumé, its dated lines and the quiz answers", async () => {
  await post(RESUME);
  const call = fake().calls.find((x: Comp) => x.claim);
  assert.equal(call.params.model, "claude-haiku-5-5");
  assert.deepEqual(call.params.thinking, { type: "disabled" });
  assert.match(call.params.messages[0].content, /RESUME:\nSenior Deputy Editor/);
  assert.match(call.params.messages[0].content, /DATED LINES/);
  assert.match(call.params.messages[0].content, /QUIZ ANSWERS:/);
});

// ---- The fast check's parts ------------------------------------------------------

test("parseClaims reads the {facts} reply: ok:false entries are unsupported, the span is the claim, the résumé note is the why", () => {
  const sents = [{ s: 1, path: "card_summary", text: TOP }, { s: 2, path: "card_summary", text: "Quiet." }];
  const r = cc.parseClaims('Here: {"facts":[{"s":1,"span":"one of the top editorial seats","resume":"Senior Deputy Editor","ok":false,"kind":"title"},{"s":2,"span":"Quiet","resume":"x","ok":true,"kind":"count"},{"s":9,"span":"x","ok":false}]}', sents);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].ok, r[0].claim, r[0].span, r[0].kind], [false, "one of the top editorial seats", "one of the top editorial seats", "title"]);
  assert.match(r[0].why, /Senior Deputy Editor/);
  assert.equal(r[1].ok, true);
  assert.deepEqual(cc.parseClaims('{"facts":[]}', sents), []);
  assert.equal(cc.parseClaims("no json here", sents), null);
});

test("chunkSentences splits in order and keeps the global sentence numbers", () => {
  const sents = Array.from({ length: 7 }, (_, i) => ({ s: i + 1, path: "full_report", text: `S${i + 1}.` }));
  const ch = cc.chunkSentences(sents, 3);
  assert.deepEqual(ch.map((c: Comp[]) => c.map((x) => x.s)), [[1, 2, 3], [4, 5, 6], [7]]);
  assert.equal(cc.chunkSentences(sents.slice(0, 2), 3).length, 2);
});

test("unionClaims keeps one entry per fact across calls (a span inside another counts once) and drops supported ones", () => {
  const base = { s: 1, path: "card_summary", sentence: SIX, kind: "count" };
  const u = cc.unionClaims([
    [{ ...base, claim: "six times", span: "six times", ok: false }],
    [{ ...base, claim: "from nothing six times", span: "from nothing six times", ok: false }, { ...base, claim: "bored", span: "got bored", ok: false }],
    [{ ...base, claim: "a team", ok: true }],
  ]);
  assert.deepEqual(u.map((x: Comp) => x.span), ["six times", "got bored"]);
});

test("runClaimCheck: 3 runs x 3 reads; minVotes keeps only what enough reads flagged; a failed read is skipped; all failed is null", async () => {
  const c = blank();
  c.card_summary = SIX;
  const sents = cc.claimSentences(c);
  const s = sents.find((x: Comp) => x.text === SIX).s;
  let n = 0;
  const flagOnce = async (_sys: string, user: string) => {
    n++;
    if (n === 2) throw new Error("overloaded");
    return user.includes(SIX) && n === 1 ? JSON.stringify({ facts: [{ s, span: "six times", ok: false }] }) : '{"facts":[]}';
  };
  const one = await cc.runClaimCheck(c, RESUME, {}, flagOnce, { chunks: 3, samples: 3 });
  assert.equal(one.calls, 9);
  assert.equal(one.failed, 1);
  assert.equal(one.claims.length, 1);
  assert.equal(one.claims[0].votes, 1);
  n = 0;
  const two = await cc.runClaimCheck(c, RESUME, {}, flagOnce, { chunks: 3, samples: 3, minVotes: 2 });
  assert.deepEqual(two.claims, []);
  const none = await cc.runClaimCheck(c, RESUME, {}, async () => { throw new Error("down"); });
  assert.equal(none.claims, null);
});

test("datedLines: spans counted in code, months when given, present = this month, oldest first, education skipped", () => {
  const cv = [
    "Head of Editorial | PressBox | Remote | August 2026 - Present",
    "Editor-in-Chief | Complex | New York, NY | October 2020 - March 2022",
    "Line Cook, Harbor Grill, San Diego CA, 2011 to 2015",
    "Culinary certificate, San Diego City College, 2011 to 2012",
    "- Grew the site to 400,000 uniques by late 2012",
  ].join("\n");
  const d = cc.datedLines(cv, new Date("2026-12-16T12:00:00Z"));
  assert.equal(d.length, 3);
  assert.match(d[0], /^1\. Line Cook, Harbor Grill.*: 4 years by the years given$/);
  assert.match(d[1], /^2\. Editor-in-Chief \| Complex.*: 1 year 5 months$/);
  assert.match(d[2], /^3\. Head of Editorial \| PressBox.*: 0 years 4 months$/);
});

const CV = [
  "Senior Deputy Editor | ESPN | Bristol, CT | March 2022 - April 2024",
  "Editor-in-Chief | Complex | New York, NY | October 2020 - March 2022",
  "Editor-in-Chief | SportsNet New York (SNY) | New York, NY | June 2018 - September 2020",
  "Deputy Editor | Bleacher Report | New York, NY | January 2017 - February 2018",
  "Deputy Editor | Complex | New York, NY | May 2014 - January 2017",
  "Launch Editor | Barstool Sports | Philadelphia, PA | February 2011 - May 2014",
].join("\n");

test("orderClaims: employers named in a 'then' sequence the dates rule out are flagged; a right order, a plain list, and Complex twice are not", () => {
  const c = blank();
  c.full_report = [
    "You started at Barstool in 2011, then Bleacher Report, Complex twice, SNY and ESPN.",
    "You went from Barstool to Complex, then SNY, then Complex again, then ESPN.",
    "You have worked at ESPN, Barstool and SNY.",
  ].join("\n\n");
  const f = cc.orderClaims(c, CV);
  assert.equal(f.length, 1);
  assert.match(f[0].sentence, /then Bleacher Report, Complex twice/);
  assert.equal(f[0].ok, false);
});

test("overlap traces a rewrite back to the sentence it replaced", () => {
  assert.ok(cc.overlap("You spent nine years at three outlets as editor-in-chief.", "You spent nine years as editor-in-chief at two outlets.") > 0.35);
  assert.ok(cc.overlap("You spent nine years at three outlets as editor-in-chief.", "The tape likes the film.") < 0.1);
});

test("backstop keeps the paragraph breaks around a cut sentence", () => {
  const c = blank();
  c.full_report = `First para. ${SIX}\n\nSecond para.`;
  const recs = [{ s: 1, path: "full_report", sentence: SIX, claim: "six times", span: "six times", kind: "count", ok: false }];
  assert.equal(cc.backstopClaims(c, recs).comp.full_report, "First para.\n\nSecond para.");
});

test("runClaimStage: a rewrite that restates the flagged fact is cut on one re-check vote; a voice-only rewrite needs two", async () => {
  const c = blank();
  c.card_summary = `${TOP} Quiet start.`;
  c.ovr_rationale = "Quiet rationale.";
  const sents = cc.claimSentences(c);
  const sTop = sents.find((x: Comp) => x.text === TOP).s;
  const REWRITE = "You held one of the senior editorial seats at ESPN.";
  const VOICE = "A plain rationale line.";
  let recheck = 0;
  const call = async (sys: string, user: string) => {
    if (sys.startsWith("You are the answers desk")) return '{"facts":[]}';
    if (user.includes(TOP)) return JSON.stringify({ facts: [{ s: sTop, span: "one of the top editorial seats", ok: false, kind: "title" }] });
    if (user.includes(REWRITE) || user.includes(VOICE)) {
      recheck++;
      const now = cc.claimSentences({ ...c, card_summary: `${REWRITE} Quiet start.`, ovr_rationale: VOICE });
      // One of the three re-check reads flags each rewrite.
      return recheck % 3 === 1
        ? JSON.stringify({ facts: [
          { s: now.find((x: Comp) => x.text === REWRITE).s, span: "one of the senior editorial seats", ok: false, kind: "title" },
          { s: now.find((x: Comp) => x.text === VOICE).s, span: "A plain rationale line", ok: false, kind: "title" },
        ] })
        : '{"facts":[]}';
    }
    return '{"facts":[]}';
  };
  const repair = async (comp: Comp, items: Comp[]) => {
    assert.equal(items.length, 1);
    return { ...comp, card_summary: `${REWRITE} Quiet start.`, ovr_rationale: VOICE };
  };
  const st = await cc.runClaimStage(c, RESUME, {}, call, repair);
  assert.equal(st.comp.card_summary, "Quiet start.");
  assert.equal(st.comp.ovr_rationale, VOICE);
  assert.equal(st.checkOk, true);
});

test("runClaimStage fails open: every claim call throws, the repair still runs on the voice items, nothing is cut", async () => {
  const c = blank();
  let repaired = false;
  const st = await cc.runClaimStage(c, RESUME, {}, async () => { throw new Error("down"); }, async (comp: Comp) => { repaired = true; return comp; });
  assert.equal(st.checkOk, false);
  assert.ok(repaired);
  assert.deepEqual(st.cut, []);
  assert.deepEqual(st.comp, c);
});

// ---- Round 3: spans from the dates, quiz answers turned around, no filler ----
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
const MAURICE = `### Head of Editorial | PressBox | Remote | August 2026 - Present
### Editor-in-Chief | Complex | New York, NY | October 2020 - March 2022
- Directed editorial strategy across six channels.
### Lead Blogger / Launch Editor, Barstool Philadelphia | Barstool Sports | Philadelphia, PA | February 2011 - May 2014
- Launched Barstool's Philadelphia site in February 2011 and ran it solo.`;
const DEC = new Date("2026-12-16T12:00:00Z");
const spansOf = (c: Comp, resume: string) => cc.claimSentences(c).length && (fl.durationClaims(c, resume, cc.claimSentences(c), DEC) as Comp[]);

test("durationClaims: 'dishwasher to owner in eighteen years' is checked against the two roles' start dates (2008 to 2019 is 11)", () => {
  const c = blank();
  c.card_summary = "Dishwasher to owner in eighteen years, one restaurant standing.";
  c.badges[0].earned_by = "Nearly two decades to climb from dishwasher to owner, all of it on the line.";
  c.ovr_rationale = "Eighteen years of climbing from dishwasher to owner of a restaurant.";
  const got = spansOf(c, COOK);
  assert.deepEqual(got.map((r: Comp) => [r.path, r.span]), [
    ["ovr_rationale", "Eighteen years"],
    ["card_summary", "eighteen years"],
    ["badges.0.earned_by", "Nearly two decades"],
  ].sort((a, b) => got.findIndex((r: Comp) => r.path === a[0]) - got.findIndex((r: Comp) => r.path === b[0])));
  assert.match(got.find((r: Comp) => r.path === "card_summary").why, /2008.*2019.*11 years/);
  // The right span, rounded down, or the whole career with no roles named, all pass.
  const ok = blank();
  ok.card_summary = "Dishwasher to owner in eleven years, one restaurant standing.";
  ok.badges[0].earned_by = "A decade from dishwasher to owner.";
  ok.ovr_rationale = "Eighteen years in kitchens, and you still taste everything.";
  assert.deepEqual(spansOf(ok, COOK), []);
});

test("durationClaims: a length about the person longer than the whole career is flagged; the player's own is not", () => {
  const c = blank();
  c.card_summary = "Nearly two decades of launches, and you still answer your own email.";
  c.full_report = "Isiah Thomas played nearly two decades of basketball, give or take, and you watched.\n\nQuiet.";
  const got = spansOf(c, MAURICE);
  assert.deepEqual(got.map((r: Comp) => [r.path, r.span]), [["card_summary", "Nearly two decades"]]);
  assert.match(got[0].why, /whole career is 15 years 10 months/);
  const ok = blank();
  ok.card_summary = "Fifteen years of launches, and you still answer your own email.";
  assert.deepEqual(spansOf(ok, MAURICE), []);
});

test("durationClaims: 'from A to B to C' is one span, A to the last role named (12/17 live)", () => {
  const cv = `${MAURICE}\n### Senior Deputy Editor | ESPN | Bristol, CT | March 2022 - August 2026`;
  const ok = blank();
  ok.ovr_rationale = "Fifteen years from Barstool Philadelphia to ESPN to PressBox puts you in accomplished-operator territory.";
  assert.deepEqual(spansOf(ok, cv), []);
  // The chain's real length is still enforced, and a plain pair still reads as before.
  const bad = blank();
  bad.ovr_rationale = "Eleven years from Barstool Philadelphia to ESPN to PressBox puts you here.";
  bad.card_summary = "Fifteen years from Barstool to ESPN, then a desk of your own.";
  const got = spansOf(bad, cv);
  assert.deepEqual(got.map((r: Comp) => r.path).sort(), ["card_summary", "ovr_rationale"]);
  assert.match(got.find((r: Comp) => r.path === "ovr_rationale").why, /2011.*PressBox.*2026/);
  const pair = blank();
  pair.card_summary = "Eleven years from Barstool to ESPN, then a desk of your own.";
  assert.deepEqual(spansOf(pair, cv), []);
});

test("answerClaims: 'Try to coach them up' turned into 'replaced rather than coached' (badge label too) is a contradicted behavior", () => {
  const c = blank();
  c.badges[1].label = "Rebuilds Teams Instead Of Coaching Them";
  c.badges[1].earned_by = "Restructured the desk, and the weak spots were replaced rather than coached up.";
  c.strengths[0] = "You coach people up before you give up on them.";
  const got = fl.answerClaims(c, { q5: "Try to coach them up" }, cc.claimSentences(c));
  assert.deepEqual(got.map((r: Comp) => [r.path, r.kind]), [["badges.1.label", "contradicted"], ["badges.1.earned_by", "contradicted"]]);
  assert.match(got[0].why, /conflict.*Try to coach them up/);
  // A different answer, no flag.
  assert.deepEqual(fl.answerClaims(c, { q5: "Say it to their face, fast" }, cc.claimSentences(c)), []);
});

test("answerClaims: a self-image answer turned around ('They think I have a plan, I'm improvising' -> 'you describe it as a plan')", () => {
  const c = blank();
  c.screenshot_line = "You describe the restaurant as a plan, but the tape reads like improvising.";
  c.card_summary = "Others see a plan; you say you improvise, and the menu agrees.";
  const got = fl.answerClaims(c, { q6: "They think I have a plan, I'm improvising" }, cc.claimSentences(c));
  assert.deepEqual(got.map((r: Comp) => r.path), ["screenshot_line"]);
});

test("fillerHits: stock filler lines, empty 'WHY:' fields and nothing-lines are flagged; real lines are not", () => {
  const c = blank();
  c.why_this_player = "The tape speaks for itself.";
  c.front_office_fit = "WHY:";
  c.badges[0].earned_by = "Shows up on the film.";
  c.season_stats[0].line = "On the tape.";
  c.ovr_rationale = "The scout has the film, and the film is good.";
  c.card_summary = "Ran the line for 120 covers a night and still plates every special.";
  const got = fl.fillerHits(c).map((f: Comp) => f.path);
  assert.deepEqual(got.sort(), ["badges.0.earned_by", "front_office_fit", "ovr_rationale", "season_stats.0.line", "why_this_player"].sort());
  assert.deepEqual(fl.fillerHits(blank()), []);
});

test("backstop never pads: a lone WHY line a code floor proves wrong in every version is left empty, never a résumé bullet", () => {
  const c = blank();
  c.why_this_player = "Payton ran one franchise for eighteen years, the way you ran the line for 120 covers.";
  const recs = [{ s: 1, path: "why_this_player", sentence: c.why_this_player, claim: "eighteen years", span: "eighteen years", kind: "duration", ok: false, floor: true }];
  const { comp, kept } = cc.backstopClaims(c, recs, COOK);
  assert.ok(comp.why_this_player.trim().length > 10 && !COOK.includes(comp.why_this_player.replace(/\.$/, "")), comp.why_this_player); // the fact-built sentence, never a bullet
  assert.ok(!COOK.includes("Ran the line") || !JSON.stringify(comp).includes("Ran the line on dinner service"));
  assert.match(kept.find((k: Comp) => k.path === "why_this_player").why, /plain sentence|left empty/);
});

// ---- Round 5: headline fields never get a résumé bullet ----
test("headline: one model read alone (soft) never cuts a lone headline sentence; it stays whole (cook live 12/17)", () => {
  const c = blank();
  const LINE = "People see a plan in you; you say you're improvising.";
  c.screenshot_line = LINE;
  c.contract.descriptor = "A max deal for the operator who runs patient flow.";
  const recs = [
    { s: 1, path: "screenshot_line", sentence: LINE, claim: "you say you're improvising", span: "you say you're improvising", kind: "contradicted", ok: false, votes: 1 },
    { s: 2, path: "contract.descriptor", sentence: c.contract.descriptor, claim: "A max deal", span: "A max deal", kind: "count", ok: false, votes: 1 },
  ];
  const { comp, cut, kept } = cc.backstopClaims(c, recs, COOK);
  assert.equal(comp.screenshot_line, LINE);
  assert.equal(comp.contract.descriptor, "A max deal for the operator who runs patient flow.");
  assert.deepEqual(cut, []);
  assert.equal(kept.length, 2);
  // The same lone line in a season stat line is still cut to a bullet (that field takes one).
  const s2 = blank();
  s2.season_stats[0].line = LINE;
  const r2 = cc.backstopClaims(s2, [{ ...recs[0], path: "season_stats.0.line" }], COOK);
  assert.ok(COOK.includes(r2.comp.season_stats[0].line.replace(/\.$/, "")));
});

test("headline: firm flags (a code floor, or two reads) cut their sentences; a soft-flagged sentence is what's left, never a bullet", () => {
  const c = blank();
  const A = "Fifteen years from Barstool to PressBox.";
  const B = "You ran a desk of thirty.";
  c.ovr_rationale = `${A} ${B}`;
  const recs = [
    { s: 1, path: "ovr_rationale", sentence: A, claim: "Fifteen years", span: "Fifteen years", kind: "duration", ok: false, votes: 1 },
    { s: 2, path: "ovr_rationale", sentence: B, claim: "thirty", span: "desk of thirty", kind: "count", ok: false, votes: 2 },
  ];
  const { comp } = cc.backstopClaims(c, recs, MAURICE);
  assert.equal(comp.ovr_rationale, A);
});

test("headline: a sentence three reads flag never ships, even when every version has one; the screenshot borrows the card's clean sentence (nurse live 12/17)", () => {
  const draft = blank();
  draft.screenshot_line = "You say you run less than you do, and the 140 people reporting to you are the only ones who didn't get the memo.";
  draft.card_summary = "A cardiac nurse who now runs patient flow for 310 beds. Quiet second.";
  const now = { ...structuredClone(draft), screenshot_line: "You think you run more than you do, and the 140 staff would settle it." };
  const recs = [
    { s: 1, path: "screenshot_line", sentence: draft.screenshot_line, claim: "x", span: "You say you run less than you do", kind: "contradicted", ok: false, votes: 3 },
    { s: 1, path: "screenshot_line", sentence: now.screenshot_line, claim: "x", span: "You think you run more", kind: "contradicted", ok: false, floor: true },
  ];
  const { comp, kept } = cc.backstopClaims(now, recs, COOK, [now, draft]);
  assert.equal(comp.screenshot_line, "A cardiac nurse who now runs patient flow for 310 beds.");
  assert.ok(kept.some((k: Comp) => /borrowed/.test(k.why)));
  // Any other headline field in the same spot is filled from the facts, never given a bullet.
  const w = { ...structuredClone(draft), why_this_player: "You say you run less than you do." };
  const r2 = cc.backstopClaims(w, [{ ...recs[0], path: "why_this_player", sentence: w.why_this_player }], COOK);
  assert.ok(r2.comp.why_this_player.trim().length > 10 && !COOK.includes(r2.comp.why_this_player.replace(/\.$/, "")));
});

test("headline: a borrowed screenshot sentence is moved, never shown twice; a duplicate elsewhere is skipped; nothing clean means empty (cook live 12/17)", () => {
  const A = "Dishwasher at Luigi's to your own forty-seat room.";
  const B = "You run the pass like a metronome.";
  const draft = blank();
  draft.screenshot_line = "Everyone sees a plan, and you improvise it.";
  draft.card_summary = `${A} ${B}`;
  const rec = [{ s: 1, path: "screenshot_line", sentence: draft.screenshot_line, claim: "x", span: "a plan", kind: "contradicted", ok: false, floor: true }];
  // First sentence is moved out of the card, so it shows once.
  const r1 = cc.backstopClaims(structuredClone(draft), rec, COOK);
  assert.equal(r1.comp.screenshot_line, A);
  assert.equal(r1.comp.card_summary, B);
  // First sentence already used in another field: the next clean sentence is picked.
  const d2 = { ...structuredClone(draft), ovr_rationale: A };
  const r2 = cc.backstopClaims(d2, rec, COOK);
  assert.equal(r2.comp.screenshot_line, B);
  assert.equal(r2.comp.card_summary, A);
  // Only one sentence in the card: borrowing would show it twice, so the field is empty.
  const d3 = { ...structuredClone(draft), card_summary: A };
  const r3 = cc.backstopClaims(d3, rec, COOK);
  assert.ok(r3.comp.screenshot_line.trim().length > 10 && r3.comp.screenshot_line !== A); // never empty: built from the facts
  assert.equal(r3.comp.card_summary, A);
});

test("headline: a rewrite two reads reject goes back to the repair's version when that one is only softly flagged", () => {
  const draft = blank();
  draft.why_this_player = "Thomas ran Detroit the way you ran a dozen employers.";
  const repaired = { ...structuredClone(draft), why_this_player: "Thomas ran Detroit the way you ran the Complex desk, top to bottom." };
  const now = { ...structuredClone(draft), why_this_player: "Thomas ran Detroit the way you ran every desk at Complex." };
  const recs = [
    { s: 1, path: "why_this_player", sentence: draft.why_this_player, claim: "a dozen employers", span: "a dozen employers", kind: "count", ok: false, floor: true },
    { s: 1, path: "why_this_player", sentence: repaired.why_this_player, claim: "top to bottom", span: "top to bottom", kind: "title", ok: false, votes: 1 },
    { s: 1, path: "why_this_player", sentence: now.why_this_player, claim: "every desk", span: "every desk", kind: "superlative", ok: false, votes: 2 },
  ];
  const { comp, kept } = cc.backstopClaims(now, recs, MAURICE, [repaired, draft]);
  assert.equal(comp.why_this_player, repaired.why_this_player);
  assert.ok(kept.some((k: Comp) => /the repair's/.test(k.why)));
});

test("runClaimStage: a right rewrite of a headline field flagged again by one overlapping re-check read stays (Maurice A RATIONALE live 12/17)", async () => {
  const c = blank();
  const DRAFT = "A self-built app puts you in accomplished-operator territory with nobody else in the building.";
  const FIX = "Fifteen years and a self-built app put you in accomplished-operator territory.";
  c.ovr_rationale = DRAFT;
  const seen = { d: 0, f: 0 };
  const call = async (_s: string, user: string) => {
    const at = (t: string) => cc.claimSentences({ ...c, ovr_rationale: t }).find((x: Comp) => x.text === t).s;
    // One read of the draft and one read of the rewrite flag the same words; the other reads pass them.
    if (user.includes(DRAFT) && !seen.d++) return JSON.stringify({ facts: [{ s: at(DRAFT), span: "accomplished-operator territory", ok: false, kind: "title" }] });
    if (user.includes(FIX) && !seen.f++) return JSON.stringify({ facts: [{ s: at(FIX), span: "accomplished-operator territory", ok: false, kind: "title" }] });
    return '{"facts":[]}';
  };
  const st = await cc.runClaimStage(c, MAURICE, {}, call, async (comp: Comp) => comp, { rewrite: async () => JSON.stringify({ "1": FIX }) });
  assert.equal(seen.f >= 1, true);
  assert.ok(st.rewrite.verify.some((r: Comp) => r.path === "ovr_rationale"), "the re-check vote counted under the old rule");
  assert.equal(st.comp.ovr_rationale, FIX);
  assert.ok(st.kept.some((k: Comp) => k.path === "ovr_rationale"));
});

test("applyRewrites: a whole field and a badge pair go in; a rewrite with an invented number or a filler line is refused", () => {
  const c = blank();
  const units = cc.rewriteUnits(c, [
    { path: "why_this_player", text: c.why_this_player, why: "x" },
    { path: "badges.1.label", text: c.badges[1].label, why: "y" },
    { path: "front_office_fit", text: c.front_office_fit, why: "z" },
    { path: "ovr_rationale", text: c.ovr_rationale, why: "w" },
  ]);
  assert.deepEqual(units.map((u: Comp) => u.path), ["why_this_player", "badges.1", "front_office_fit", "ovr_rationale"]);
  const reply = JSON.stringify({
    "1": "Thomas ran the show at the point the way you ran the line on dinner service.",
    "2": { label: "Runs The Dinner Line", earned_by: "Ran the line on dinner service for 120 covers a night." },
    "3": "A group that wants 450 covers a night.",
    "4": "The tape speaks for itself.",
  });
  const r = cc.applyRewrites(c, units, reply, COOK);
  assert.deepEqual(r.applied, ["1", "2"]);
  assert.match(r.rejected["3"], /invented: 450/);
  assert.match(r.rejected["4"], /filler/);
  assert.equal(r.comp.badges[1].label, "Runs The Dinner Line");
  assert.equal(r.comp.front_office_fit, c.front_office_fit);
});

test("runClaimStage: a fact the repair can't fix sends its whole field to one rewrite call; the rewrite is re-checked and kept, no cut, no filler", async () => {
  const c = blank();
  const BAD = "Dishwasher to owner in eighteen years, one restaurant standing.";
  c.why_this_player = BAD;
  const calls: string[] = [];
  const call = async (sys: string, user: string) => {
    calls.push(sys.slice(0, 22));
    return '{"facts":[]}'; // the model desks find nothing; the duration floor finds it
  };
  // The repair keeps the slip (rephrased), so the field goes to the rewrite desk.
  const repair = async (comp: Comp, items: Comp[]) => {
    assert.ok(items.some((it) => it.notes.some((n: string) => /2008.*2019.*11 years/.test(n))), "the repair is told the real span");
    return { ...comp, why_this_player: "Dishwasher to owner in eighteen years, and one restaurant standing." };
  };
  let asked = "";
  const rewrite = async (sys: string, user: string) => {
    asked = user;
    assert.ok(sys.startsWith("You are the rewrite desk"));
    return JSON.stringify({ "1": "Isiah Thomas ran one team his whole way, and you went dishwasher to owner in eleven years." });
  };
  const st = await cc.runClaimStage(c, COOK, { q5: "Try to coach them up" }, call, repair, { rewrite });
  const msg = JSON.parse(asked);
  assert.equal(msg.units.length, 1);
  assert.equal(msg.units[0].field, "why_this_player");
  assert.ok(msg.dated_lines.some((l: string) => /2008 to 2011/.test(l)), "the rewrite desk gets the dated lines");
  assert.ok(msg.quiz_answers.some((a: string) => /coach them up/.test(a)), "and the quiz answers");
  assert.equal(st.comp.why_this_player, "Isiah Thomas ran one team his whole way, and you went dishwasher to owner in eleven years.");
  assert.deepEqual(st.cut, []);
  assert.deepEqual(st.filler, []);
  assert.deepEqual(st.rewrite.applied, ["1"]);
});

test("runClaimStage: when the rewrite still carries the fact, the backstop never ships it and never uses a résumé line in a headline field", async () => {
  const c = blank();
  c.why_this_player = "Dishwasher to owner in eighteen years, one restaurant standing.";
  const st = await cc.runClaimStage(c, COOK, {}, async () => '{"facts":[]}', async (comp: Comp) => comp, {
    rewrite: async () => JSON.stringify({ "1": "Dishwasher to owner in nearly two decades, one restaurant standing." }),
  });
  assert.ok(!/eighteen years|two decades/.test(st.comp.why_this_player), st.comp.why_this_player);
  assert.ok(st.rewrite.verify.some((r: Comp) => r.span === "nearly two decades"));
  // Every version has a code-floor span error in its only sentence: the field gets the fact-built sentence, not a bullet.
  assert.ok(st.comp.why_this_player.trim().length > 10 && !COOK.includes(st.comp.why_this_player.replace(/\.$/, "")));
  assert.ok(st.kept.some((k: Comp) => k.path === "why_this_player" && /plain sentence|left empty/.test(k.why)));
  // The same chain in a season stat line still lands on the résumé's own line.
  const s = blank();
  s.season_stats[0].line = "Dishwasher to owner in eighteen years, one restaurant standing.";
  const st2 = await cc.runClaimStage(s, COOK, {}, async () => '{"facts":[]}', async (comp: Comp) => comp, {
    rewrite: async () => JSON.stringify({ "1": "Dishwasher to owner in nearly two decades, one restaurant standing." }),
  });
  assert.ok(COOK.includes(st2.comp.season_stats[0].line.replace(/\.$/, "")), st2.comp.season_stats[0].line);
});

test("orderClaims: a plain list followed by 'then a year building' is not an order claim; a 'then' sequence still is", () => {
  const R2 = "Editor | ESPN | 2022 - 2024\nEditor | Complex | 2014 - 2017\nEditor | Barstool | 2011 - 2014";
  const c = blank();
  c.ovr_rationale = "Fifteen years across ESPN, Complex and Barstool, then a year building your own products.";
  c.card_summary = "You started at Barstool, then ESPN, then Complex.";
  assert.deepEqual(cc.orderClaims(c, R2).map((r: Comp) => r.path), ["card_summary"]);
});

test("runClaimStage: a re-check read that calls a span wrong is overruled when the résumé's dates prove it right", async () => {
  const c = blank();
  c.card_summary = "Dishwasher to owner in eighteen years, one room standing.";
  const FIX = "Dishwasher to owner in eleven years, one room standing.";
  const call = async (_s: string, user: string) => {
    const sents = cc.claimSentences({ ...c, card_summary: FIX });
    return user.includes(FIX) ? JSON.stringify({ facts: [1, 2].map(() => ({ s: sents.find((x: Comp) => x.text === FIX).s, span: "in eleven years", ok: false, kind: "duration" })) }) : '{"facts":[]}';
  };
  const st = await cc.runClaimStage(c, COOK, {}, call, async (comp: Comp) => ({ ...comp, card_summary: FIX }));
  assert.equal(st.comp.card_summary, FIX);
  assert.deepEqual(st.cut, []);
});

test("answerClaims: live misses 12/16 ('Improvises Then Calls It A Plan', 'You say you run the whole building')", () => {
  const c = blank();
  c.badges[1].label = "Improvises Then Calls It A Plan";
  c.screenshot_line = "You say you run the whole building, and the tape reads like a director with six managers.";
  assert.deepEqual(fl.answerClaims(c, { q6: "They think I have a plan, I'm improvising" }, cc.claimSentences(c)).map((r: Comp) => r.path), ["badges.1.label"]);
  assert.deepEqual(fl.answerClaims(c, { q6: "They think I run more than I do" }, cc.claimSentences(c)).map((r: Comp) => r.path), ["screenshot_line"]);
});

// ---- Round 4: numbers ------------------------------------------------------------
const numsOf = (c: Comp, resume: string, answers: Comp = {}) => fl.numberClaims(c, resume, answers, cc.claimSentences(c), DEC) as Comp[];
// Maurice's résumé line 38, as written: it supports "eight-editor desk", "~30 people" and "20 reporters".
const ESPN = `### Senior Deputy Editor | ESPN | Bristol, CT | March 2022 - April 2024
- Led all digital basketball coverage (NBA, WNBA, NCAA, recruiting) and combat sports coverage (MMA, boxing, WWE) for ESPN.com: an eight-editor desk coordinating about 20 reporters, roughly 30 people.
- Restructured the NBA edit organization in 2023, redistributing 17 writers across 6 editors.
### Editor-in-Chief | SportsNet New York (SNY) | New York, NY | July 2018 - October 2020
- Rebuilt SNY's digital operation, growing the team from 3 to 12 across editorial, social, reporting, video, and business intelligence; within two months the new process helped SNY close a DraftKings deal.
- Grew the Yankees' share of SNY.com's audience from 12% to 18% in 2019.`;

test("numberClaims: an invented count about the person is flagged; the résumé's own figures pass", () => {
  const c = blank();
  c.card_summary = "You ran a kitchen staff of 23 and still wrote the prep lists.";
  c.season_stats[0].line = "4 seasons on grill and sauté, 11 line swaps, fluent in two stations";
  c.strengths[0] = "Ran dinner service for 120 covers a night with a crew of 16"; // 9 + 7 on one line is 16
  c.badges[0].earned_by = "Opened a 40-seat room after saving for three years.";
  c.season_stats[1].line = "Owner, kitchen staff of 9, front-of-house of 7, 40 seats"; // replay 12/17: was read as "7 seats"
  const got = numsOf(c, COOK);
  assert.deepEqual(got.map((r) => [r.path, r.span]), [["card_summary", "23"], ["season_stats.0.line", "11"]]);
  assert.equal(got[0].kind, "count");
  assert.match(got[0].why, /no 23/);
});

test("numberClaims: a spelled-out figure matches the résumé's digits and the other way round", () => {
  const c = blank();
  c.card_summary = "Dinner service for one hundred and twenty covers a night, on a staff of nine.";
  c.screenshot_line = "Your forty-seat room is still open five years on.";
  c.full_report = "You took the line at 120 covers.\n\nThen the line at The Copper Table for a hundred and twenty covers a night.\n\nQuiet.";
  assert.deepEqual(numsOf(c, COOK), []);
  const wrong = blank();
  wrong.card_summary = "Dinner service for one hundred and fifty covers a night.";
  assert.deepEqual(numsOf(wrong, COOK).map((r) => r.span), ["one hundred and fifty"]);
  // Spelled decimals: "four point one" is 4.1, so "four point two" is not the résumé's figure.
  const NURSE = "Director of Patient Operations, St. Brendan, 2021 to present\n- Cut the ED wait from 4.1 to 2.9 hours.";
  const dec = blank();
  dec.card_summary = "Four point one hours down to two point nine, and you call it teamwork.";
  assert.deepEqual(numsOf(dec, NURSE), []);
  dec.card_summary = "Four point two hours down to two point nine, and you call it teamwork.";
  assert.deepEqual(numsOf(dec, NURSE).map((r) => r.span), ["Four point two"]);
});

test("numberClaims: a year that isn't the résumé's is flagged ('Keeper since 1998'); the résumé's years pass", () => {
  const c = blank();
  c.badges[0].label = "Keeper Since 1998";
  c.card_summary = "Named best new restaurant in a readers poll in 2020, and you opened in 2019.";
  c.screenshot_line = "Dishwasher at 18, owner at 36.";
  const got = numsOf(c, COOK + "\n- Named best new restaurant in a local magazine readers poll in 2020.");
  assert.deepEqual(got.map((r) => [r.path, r.span]).sort(), [["badges.0.label", "Since 1998"], ["screenshot_line", "18"], ["screenshot_line", "36"]]);
  assert.match(got.find((r) => r.path === "badges.0.label").why, /1998 is not a year on the résumé/);
  assert.match(got.find((r) => r.span === "18").why, /no age/);
});

test("numberClaims: a span computed from the résumé's dates passes; one no pair of dates gives is flagged", () => {
  const c = blank();
  c.card_summary = "Eleven years from dishwasher to owner, and four years on grill and sauté before the sous job.";
  c.season_stats[0].line = "7 seasons as owner, 40 seats"; // 2019 to now
  c.screenshot_line = "Two decades in kitchens, and you still taste everything.";
  const got = numsOf(c, COOK);
  assert.deepEqual(got.map((r) => [r.path, r.span]), [["screenshot_line", "Two decades"]]);
  assert.equal(got[0].kind, "duration");
});

test("numberClaims: the comp player's numbers and basketball stats in the comedy are left alone", () => {
  const c = blank();
  c.why_this_player = "Isiah Thomas won two titles and made 12 All-Star teams, the same way you run 120 covers a night.";
  c.full_report = "Isiah Thomas averaged 19.2 points over 13 seasons. He was 6-foot-1 and won 2 rings.\n\nYou shoot 30 percent from three on the paperwork and grab 9 boards a night in the walk-in.\n\nQuiet.";
  c.weaknesses[0] = "Hits 45 free throws a game when nobody is guarding the prep list";
  assert.deepEqual(numsOf(c, COOK), []);
  // The person's half of the same sentence is still read.
  c.why_this_player = "Isiah Thomas won two titles, the same way you run 300 covers a night.";
  assert.deepEqual(numsOf(c, COOK).map((r) => r.span), ["300"]);
});

test("numberClaims: OVR, the draft slot, the contract and the stat line are the engine's and pass", () => {
  const c = blank();
  c.ovr = 84; c.pot = 88;
  c.contract = { ...c.contract, value: "$55M", years: "3" };
  c.draft = { ...c.draft, pick: "46th overall (Round 2)" };
  c.ovr_rationale = "An 84 now with room to 88, because the room is yours.";
  c.contract.descriptor = "A three-year, $55M deal for the owner of the room";
  c.draft.note = "The 46th pick, which is about where a dish pit start lands.";
  c.card_summary = "Rated 84 overall and ranked like a sixth man.";
  assert.deepEqual(numsOf(c, COOK), []);
});

test("numberClaims: Maurice B false positives stay passing (eight-editor desk, ~30 people, 20 reporters); a figure moved to another thing is flagged", () => {
  const c = blank();
  c.card_summary = "You ran an eight-editor desk at ESPN, thirty people all told.";
  c.season_stats[0].line = "Eight-editor desk, ~30 people, 17 writers across 6 editors";
  c.weaknesses[0] = "The 20 reporters on the desk heard about the restructure from the spreadsheet";
  c.screenshot_line = "You took SNY from three people to twelve inside two months, and the Yankees share went 12% to 18%.";
  c.ovr_rationale = "A 30-person desk and a team grown fourfold.";
  assert.deepEqual(numsOf(c, ESPN), []);
  const moved = blank();
  moved.card_summary = "Your career runs across a dozen employers.";
  assert.deepEqual(numsOf(moved, ESPN).map((r) => r.span), ["a dozen employers"]);
});

test("numberClaims: ordinal words, one/a, idioms and clock times are not counts", () => {
  const c = blank();
  c.card_summary = "Your first restaurant, second act, third kitchen: one room, a 24/7 job, home at 2 a.m.";
  c.screenshot_line = "A two-way cook in the twenty-first century.";
  assert.deepEqual(numsOf(c, COOK), []);
});

test("runClaimStage: an invented number rides the repair (whole field) and, if it survives, the backstop never pads", async () => {
  const c = blank();
  c.card_summary = "You ran a kitchen staff of 23 and still wrote the prep lists. Quiet start.";
  const seen: Comp[] = [];
  const st = await cc.runClaimStage(c, COOK, {}, async () => '{"facts":[]}', async (comp: Comp, items: Comp[]) => { seen.push(...items); return comp; });
  const item = seen.find((it) => it.path === "card_summary");
  assert.ok(item, "the number went to the repair");
  assert.equal(item.text, c.card_summary); // the whole field
  assert.match(item.notes.join(" "), /no 23/);
  assert.equal(st.comp.card_summary, "Quiet start."); // the one sentence cut, nothing added
  assert.deepEqual(st.filler, []);
});

// ---- Round 5c (12/17 night): the floors behind r5b's three empty headline fields ----
test("durationClaims r5c: the cook's true lines from r5b pass; time-to-reach and the climb are still held to 2008 to 2019", () => {
  const ok = blank();
  // r5b repair RATIONALE (floor-flagged then), r5b draft CARD (floor-flagged, repaired to "Eleven years"), r5b rewrite RATIONALE.
  ok.ovr_rationale = "Eighteen years of kitchens, from dishwasher to owner, and a Casa Ruiz still in business five years on make a mastery-and-durability résumé, the kind of steady ladder climb that earns a solid veteran number without any flash to inflate it.";
  ok.card_summary = "Eighteen years up one ladder, dishwasher to owner, with every step earned in a kitchen.";
  ok.full_report = "Dated lines put you in kitchens from 2008 on, dishwasher at Luigi's to owner at Casa Ruiz, with the restaurant still open five years after you opened it.";
  ok.badges[0].earned_by = "Nearly two decades from dishwasher to owner, all of it on the line.";
  ok.why_this_player = "Eleven years from dishwasher to owner, and you still run the pass.";
  assert.deepEqual(spansOf(ok, COOK), []);
  const bad = blank();
  bad.card_summary = "Dishwasher to owner in eighteen years, one restaurant standing.";
  bad.ovr_rationale = "It took eighteen years to get from dishwasher to owner.";
  bad.full_report = "Fifteen years from dishwasher to owner, with the restaurant still open.";
  const got = spansOf(bad, COOK);
  assert.deepEqual(got.map((r: Comp) => r.path).sort(), ["card_summary", "full_report", "ovr_rationale"]);
  // The note the repair reads names both lengths, so it doesn't swap in "Eleven years" as the career.
  assert.match(got.find((r: Comp) => r.path === "card_summary").why, /2008.*2019.*11 years.*whole career.*to now.*18 years/);
  // A role that ended keeps the old rule: Barstool to ESPN is 11, not 15 (r5b Maurice B repair, rightly flagged).
  const cv = `${MAURICE}\n### Senior Deputy Editor | ESPN | Bristol, CT | March 2022 - April 2024`;
  const m = blank();
  m.ovr_rationale = "Fifteen years from Barstool Philadelphia to ESPN's NBA desk, plus a BET sports vertical built from zero, earns a solid accomplished band.";
  assert.deepEqual(spansOf(m, cv).map((r: Comp) => r.span), ["Fifteen years"]);
});

test("firm r5c: a model flag whose only ground is an undated degree is soft, however many reads; other two-read flags stay firm", () => {
  // The exact r5b records on Maurice B's draft note (draft, then the rewrite's re-check).
  const draftRec = { s: 26, path: "draft.note", sentence: "Entered through a Rutgers journalism degree and a first stop at Barstool, a conventional start with no blue-chip signal, so the slot sits mid second round.", claim: "Entered through a Rutgers journalism degree and a first stop at Barstool", kind: "life_event", ok: false, span: "Entered through a Rutgers journalism degree and a first stop at Barstool", why: "résumé: Rutgers BA Journalism & Media Studies; first job Barstool Philadelphia (Feb 2011); degree date not given", votes: 2 };
  const rwRec = { s: 26, path: "draft.note", sentence: "Barstool Philadelphia in February 2011, a site you launched and ran solo, after a Rutgers journalism degree: no blue-chip pedigree, just a first job where you owned the content, the audience and the social, which is why the slot lands mid second round.", claim: "after a Rutgers journalism degree", kind: "life_event", ok: false, span: "after a Rutgers journalism degree", why: "résumé: Education: Rutgers, Bachelor of Arts Journalism & Media Studies; no graduation date given, so order is unverifiable.", votes: 2 };
  assert.equal(cc.firm(draftRec), false);
  assert.equal(cc.firm(rwRec), false);
  assert.equal(cc.firm({ ...rwRec, floor: true }), true);
  assert.equal(cc.firm({ ...rwRec, why: "résumé: ESPN ended April 2024, BET began October 2024, a gap of about six months." }), true);
  const c = blank();
  c.draft.note = rwRec.sentence;
  const k = cc.headlineKeep("draft.note", [rwRec.sentence, draftRec.sentence], [draftRec, rwRec]);
  assert.deepEqual([k.how, k.from, k.text], ["trimmed", 0, rwRec.sentence]);
});

test("headline r5c: when every version is firm-flagged, the draft's first sentence no code floor flags ships (Maurice B RATIONALE r5b); a reversed answer never does", () => {
  const draft = "Fifteen years of steady climbing across six newsrooms, then a 2025 rebuild from zero that moved SEO and sports verticals, earns a solid accomplished band with real range and a lot of proof, and the climb itself is the reason the gap stays small.";
  const repair = "Fifteen years from Barstool Philadelphia to ESPN's NBA desk, plus a BET sports vertical built from zero, earns a solid accomplished band with real range and a lot of proof, and the Wembanyama beat in San Antonio is why the gap stays small.";
  const now = "Barstool Philadelphia to an eight-editor ESPN desk leading all digital basketball coverage, plus a BET sports vertical you built from zero, earns an accomplished rating with real range and a lot of proof; the one-year gap between your 129M-pageview 2023 postseason and a 20% visit lift at BET keeps the floor high.";
  const P = "ovr_rationale";
  const recs = [
    { s: 4, path: P, sentence: draft, claim: "x", span: "Fifteen years of steady climbing across six newsrooms", kind: "count", ok: false, votes: 3, why: "six newsrooms is not clearly supported as a count" },
    { s: 4, path: P, sentence: draft, claim: "x", span: "a 2025 rebuild from zero that moved SEO and sports verticals", kind: "duration", ok: false, votes: 3 },
    { s: 4, path: P, sentence: repair, claim: "x", span: "the Wembanyama beat in San Antonio is why the gap stays small", kind: "life_event", ok: false, votes: 2 },
    { s: 4, path: P, sentence: repair, claim: "x", span: "Fifteen years", kind: "duration", ok: false, floor: true },
    { s: 4, path: P, sentence: now, claim: "x", span: "the one-year gap between your 129M-pageview 2023 postseason", kind: "duration", ok: false, votes: 2 },
  ];
  // The repair's floor flag ("Fifteen years", rightly: ESPN ended, so 11) is tied to the sentence it was made on;
  // the draft's sentence shares the two words but no floor fired on it.
  const k1 = cc.headlineKeep(P, [now, repair, draft], recs);
  assert.deepEqual([k1.how, k1.from, k1.text], ["draft", 2, draft]);
  // A floor record made on the draft's own sentence does block it.
  const k2 = cc.headlineKeep(P, [now, repair, draft], [...recs, { s: 4, path: P, sentence: draft, claim: "x", span: "Fifteen years", kind: "duration", ok: false, floor: true }]);
  assert.equal(k2.how, "empty");
  const recs2 = recs;
  const c = blank();
  c.ovr_rationale = now;
  const r = cc.backstopClaims(c, recs2, MAURICE, [{ ...blank(), ovr_rationale: repair }, { ...blank(), ovr_rationale: draft }]);
  assert.equal(r.comp.ovr_rationale, draft);
  assert.match(r.kept.find((x: Comp) => x.path === P && x.text === draft).why, /draft's first sentence no code floor flags/);
  // A firm reversed-answer flag is never the fallback; with nothing else the field stays empty.
  const ans = "You tell people you have a plan, and somehow the 40-seat restaurant came from improvising.";
  const k3 = cc.headlineKeep("screenshot_line", [ans], [{ s: 1, path: "screenshot_line", sentence: ans, claim: "x", span: "You tell people you have a plan", kind: "contradicted", ok: false, votes: 3 }]);
  assert.equal(k3.how, "empty");
});

test("sentenceSpans r5c: no split after 'St.' or an initial (nurse run 1 shipped a screenshot ending '...at St.')", () => {
  const card = "From cardiac step-down at Ohio Valley Hospital to Director of Patient Operations at St. Brendan, with a 310-bed building to show for it. The ED wait fell from 4.1 hours to 2.9 and nurse turnover dropped from 24% to 15%.";
  const got = vc.sentenceSpans(card).map((sp: { start: number; end: number }) => card.slice(sp.start, sp.end));
  assert.deepEqual(got, ["From cardiac step-down at Ohio Valley Hospital to Director of Patient Operations at St. Brendan, with a 310-bed building to show for it.", "The ED wait fell from 4.1 hours to 2.9 and nurse turnover dropped from 24% to 15%."]);
  const t = "You worked the U.S. Open desk with Dr. Ruiz. The No. 1 pick went early. No. That was it.";
  assert.equal(vc.sentenceSpans(t).length, 4);
  // A borrowed screenshot from that card takes the whole first sentence.
  const k = cc.headlineKeep("screenshot_line", ["You say you run the whole thing."], [{ s: 1, path: "screenshot_line", sentence: "You say you run the whole thing.", claim: "x", span: "You say you run the whole thing", kind: "contradicted", ok: false, floor: true }], { path: "card_summary", text: card, others: [] });
  assert.equal(k.text, got[0]);
});

test("headline r5c run 2: the cook's draft carries a three-read reversed-answer flag, so the repair's true sentence ships, never the field empty", () => {
  const P = "ovr_rationale";
  const draft = "Eighteen years of climbing one ladder into a restaurant that is still open and still named in local reader polls is real mastery, but the menu is built on someone else's recipes, so the ceiling stays close to the floor.";
  const repair = "Eighteen years from dishwasher to owner of a restaurant that is still open five years on, and a 2020 readers poll win for best new restaurant, is real mastery, but the menu is built on your grandmother's recipes, so the ceiling stays close to the floor.";
  const recs = [
    { s: 4, path: P, sentence: draft, claim: "x", span: "still named in local reader polls", kind: "superlative", ok: false, votes: 3 },
    { s: 4, path: P, sentence: draft, claim: "x", span: "Eighteen years of climbing one ladder", kind: "contradicted", ok: false, votes: 3 },
    { s: 4, path: P, sentence: repair, claim: "x", span: "a 2020 readers poll win for best new restaurant", kind: "superlative", ok: false, votes: 3 },
  ];
  const k = cc.headlineKeep(P, [repair, repair, draft], recs);
  assert.deepEqual([k.how, k.from, k.text], ["draft", 0, repair]);
  const c = blank();
  c.ovr_rationale = repair;
  const r = cc.backstopClaims(c, recs, COOK, [{ ...blank(), ovr_rationale: repair }, { ...blank(), ovr_rationale: draft }]);
  assert.equal(r.comp.ovr_rationale, repair);
  // The duration floor has nothing on the repair's line now (r5b flagged "Eighteen years ... dishwasher to owner").
  const d = blank();
  d.ovr_rationale = repair;
  assert.deepEqual(spansOf(d, COOK), []);
  // The rewrite refused for "Sonoran" (the résumé says Sonora) goes through.
  assert.deepEqual(vc.inventedFacts("Built on your grandmother's Sonoran recipes, and Andre Miller never needed a highlight reel.", COOK + "\nrecipes from Sonora", { player_name: "Andre Miller" }), []);
  assert.deepEqual(vc.inventedFacts("A Gannett-style chain bought it.", COOK, { player_name: "Andre Miller" }), ["Gannett-style"]);
});

test("r5c final run, nurse: the right '24 percent to 15' isn't cut on '15'; the two turned-around answers are caught", () => {
  const NURSE = "Nurse Manager, Medical-Surgical Unit, St. Brendan Regional Medical Center, 2017 to 2021\n- Reduced nurse turnover on the unit from 24% to 15%.";
  const c = blank();
  c.full_report = "You went floor nurse on cardiac step-down, precepted new graduate nurses, then took the medical-surgical unit and cut turnover from 24 percent to 15.";
  assert.deepEqual(numsOf(c, NURSE), []);
  c.full_report = "You cut turnover from 24 percent to 12.";
  assert.deepEqual(numsOf(c, NURSE).map((r: Comp) => r.span), ["12"]);
  const a = blank();
  a.screenshot_line = "You say you're the one who runs the place, but the tape reads like a director who makes six managers feel like they run it, and the ER wait got shorter anyway.";
  a.full_report = "You think the credit lands on you for more than you did, and the scout reads it the other way around.";
  a.why_this_player = "Gasol made a bigger star look like the whole plan, and you still say people think you run more than you do.";
  assert.deepEqual(fl.answerClaims(a, { q6: "They think I run more than I do" }, cc.claimSentences(a)).map((r: Comp) => r.path).sort(), ["full_report", "screenshot_line"]);
});

test("applyRewrites r5c: a rewritten badge never takes another badge's label (cook final run: two 'Prep List Poet')", () => {
  const c = blank();
  c.badges[1].label = "Prep List Poet";
  const units = cc.rewriteUnits(c, [{ path: "badges.2.earned_by", text: c.badges[2].earned_by, why: "y" }]);
  const reply = JSON.stringify({ [units[0].id]: { label: "Prep List Poet", earned_by: "Wrote the prep lists at The Copper Table and trained new line cooks on a line doing 120 covers a night" } });
  const r = cc.applyRewrites(c, units, reply, COOK);
  assert.deepEqual(r.applied, [units[0].id]);
  assert.equal(r.comp.badges[2].label, "Wrote the Prep Lists");
  assert.equal(r.comp.badges[1].label, "Prep List Poet");
});

test("numberClaims r5c final run, teacher: 'nine of them' after 'Thirteen years' is a span the dates give", () => {
  const T = "Middle School Science Teacher, Roosevelt Middle School, Chicago IL, 2013 to 2022\n- Taught 5 sections of 8th-grade science.\n\nUX Designer, Brightpath Learning, Chicago IL, 2023 to present";
  const c = blank();
  c.full_report = "Thirteen years in total, nine of them at Roosevelt Middle School, teaching five sections of eighth-grade science and coaching a robotics club to state.";
  assert.deepEqual(numsOf(c, T), []);
  c.full_report = "Thirteen years in total, twenty of them at Roosevelt Middle School.";
  assert.deepEqual(numsOf(c, T).map((r: Comp) => r.span), ["twenty years"]);
});

test("answerClaims r5c final run, cook: three more ways of turning 'They think I have a plan, I'm improvising' around; the faithful lines pass", () => {
  const c = blank();
  c.screenshot_line = "You have climbed from pizzeria dishwasher to owner and still describe every rung as a plan, and the quiz answer says you are improvising.";
  c.badges[2].earned_by = "Says there's a plan, but the record reads like a cook who finds the menu on the fly and writes it down later";
  c.full_report = "You may think of yourself as the one with the plan, but the tape suggests a cook who keeps finding the plan mid-service.";
  c.card_summary = "Everyone assumes there's a plan, and the quiz answer reads like a cook tasting the sauce mid-service.";
  c.why_this_player = "Conley stayed quiet and dependable, and by your own answer the nights are improvised.";
  const got = fl.answerClaims(c, { q6: "They think I have a plan, I'm improvising" }, cc.claimSentences(c)).map((r: Comp) => r.path).sort();
  assert.deepEqual(got, ["badges.2.earned_by", "full_report", "screenshot_line"]);
});
