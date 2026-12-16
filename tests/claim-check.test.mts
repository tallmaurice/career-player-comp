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

test("backstop: a lone unsupported sentence gets its field's neutral line; a strengths or weaknesses entry is dropped", () => {
  const c = blank();
  c.screenshot_line = SIX;
  c.card_summary = "Quiet first. Quiet second.";
  c.weaknesses[0] = SIX;
  const before = c.weaknesses.length;
  const recs = [
    { s: 1, path: "screenshot_line", sentence: SIX, claim: "six", kind: "count", ok: false, span: "six times" },
    { s: 2, path: "weaknesses.0", sentence: SIX, claim: "six", kind: "count", ok: false, span: "six times" },
  ];
  const { comp } = cc.backstopClaims(c, recs);
  assert.equal(comp.screenshot_line, "Quiet first.");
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

test("route: an unsupported claim rides the one repair call and the report comes back repaired (2 extra calls total only when something is flagged)", async () => {
  const c = blank();
  c.card_summary = `${SIX} Quiet.`;
  fake().comp = JSON.stringify(c);
  const sents = cc.claimSentences(c);
  fake().claims = JSON.stringify({ claims: [{ s: sents.find((x: Comp) => x.text === SIX).s, claim: "six teams", kind: "count", ok: false, span: "six times", why: "no count" }] });
  fake().repair = JSON.stringify({ "1": "You have started a few desks from scratch." });
  const res = await post(RESUME);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(fake().calls.map((x: Comp) => `${x.kind}${x.claim ? ":claim" : ""}`), ["stream", "create:claim", "create"]);
  assert.match(JSON.parse(fake().calls[2].params.messages[0].content).passages[0].notes[0], /six times/);
  assert.equal(body.comp.card_summary, "You have started a few desks from scratch. Quiet.");
});

test("route: the repair keeps the claim, so the backstop cuts the sentence", async () => {
  const c = blank();
  c.card_summary = `Quiet start. ${SIX}`;
  fake().comp = JSON.stringify(c);
  const sents = cc.claimSentences(c);
  fake().claims = JSON.stringify({ claims: [{ s: sents.find((x: Comp) => x.text === SIX).s, claim: "six teams", kind: "count", ok: false, span: "six times" }] });
  fake().repair = JSON.stringify({ "1": "You built it six times, again." });
  const body = await (await post(RESUME)).json();
  assert.equal(body.comp.card_summary, "Quiet start.");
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

test("route: the claim check is one create call on the claim model, with the résumé and the quiz answers in it", async () => {
  await post(RESUME);
  const call = fake().calls.find((x: Comp) => x.claim);
  assert.equal(call.params.model, "claude-sonnet-5-5");
  assert.match(call.params.messages[0].content, /RESUME:\nSenior Deputy Editor/);
  assert.match(call.params.messages[0].content, /QUIZ ANSWERS:/);
});
