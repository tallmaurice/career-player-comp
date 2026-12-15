// Report fixes 2, 12/15/2026: contract descriptor vs STATUS, draft round vs pick. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const { descriptorTierClash, draftSlot, draftNoteClash, finalizeFacts } = await import(rootUrl("lib/engine/report-facts.ts"));
const { findVoiceIssues } = await import(rootUrl("lib/engine/voice-checks.ts"));

const base = (o: object = {}) =>
  ({
    player_name: "Sidney Moncrief", archetype_title: "Craftsman", ovr: 84, pot: 87,
    badges: [], strengths: [], weaknesses: [], season_stats: [],
    stat_line: { seasons: "15", teams: "6", pivots: "3", contract_status: "Max Contract" },
    contract: { value: "$72M", years: "4", descriptor: "Max-level money for a builder" },
    draft: { pick: "38th overall (early round 2)", note: "Entered through a side door." },
    ...o,
  }) as never;

test("descriptorTierClash: a starter-deal descriptor under 84 OVR clashes; a max one does not", () => {
  assert.deepEqual(descriptorTierClash("Fair starter deal for the operator", 84), ["starter"]);
  assert.deepEqual(descriptorTierClash("Max contract money for a builder", 84), []);
  assert.deepEqual(descriptorTierClash("A loyalty supermax for a lifer", 91), []);
  assert.deepEqual(descriptorTierClash("A loyalty supermax for a lifer", 84), []); // one family
  assert.deepEqual(descriptorTierClash("Max money for a role player", 60), ["Max"]);
  assert.deepEqual(descriptorTierClash("A prove-it deal", 85), ["prove-it"]);
  assert.deepEqual(descriptorTierClash("Rising-star extension", 85), []);
});

test("draftSlot: round and place in round from the number", () => {
  assert.deepEqual(draftSlot("38th overall (early round 2)"), { n: 38, round: 2, inRound: 8, band: "early", ordinal: "38th", label: "38th overall (early round 2)" });
  assert.equal(draftSlot("12th overall").label, "12th overall (mid round 1)");
  assert.equal(draftSlot("30th overall").label, "30th overall (late round 1)");
  assert.equal(draftSlot("31st overall").label, "31st overall (early round 2)");
  assert.equal(draftSlot("45th overall").label, "45th overall (mid round 2)");
  assert.equal(draftSlot("60th overall").label, "60th overall (late round 2)");
  assert.equal(draftSlot("Undrafted"), null);
  assert.equal(draftSlot("73rd overall"), null);
});

test("draftNoteClash: the 38th pick is early second, never late second", () => {
  assert.deepEqual(draftNoteClash("lift the slot from the late second.", "38th overall"), ["late second"]);
  assert.deepEqual(draftNoteClash("a slot in the early second round", "38th overall"), []);
  assert.deepEqual(draftNoteClash("a first-round pedigree", "38th overall"), ["first-round"]);
  assert.deepEqual(draftNoteClash("pulls it up from late round 2", "38th overall"), ["late round 2"]);
  assert.deepEqual(draftNoteClash("a lottery profile", "38th overall"), ["lottery"]);
  assert.deepEqual(draftNoteClash("nothing about rounds", "38th overall"), []);
  assert.deepEqual(draftNoteClash("late second", "Undrafted"), []);
});

test("voice checks flag a tier clash and a slot clash, with the right fact in the note", () => {
  const items = findVoiceIssues(base({
    contract: { value: "$72M", years: "4", descriptor: "Fair starter deal for the operator who fixes the room" },
    draft: { pick: "38th overall (early round 2)", note: "Entered as an editor, though the degree lifts the slot from the late second." },
  }), "");
  const tier = items.find((i: any) => i.path === "contract.descriptor");
  const slot = items.find((i: any) => i.path === "draft.note");
  assert.ok(tier?.problems.includes("tier") && /MAX CONTRACT/.test(tier.notes.join()));
  assert.ok(slot?.problems.includes("slot") && /early in round 2/.test(slot.notes.join()));
  assert.equal(findVoiceIssues(base(), "").filter((i: any) => i.problems.some((p: string) => p === "tier" || p === "slot")).length, 0);
});

test("finalizeFacts backstop: pick label from the number, clashing note phrase fixed, descriptor replaced", () => {
  const out = finalizeFacts(base({
    contract: { value: "$72M", years: "4", descriptor: "Fair starter deal for the operator" },
    draft: { pick: "38th overall (late round 2)", note: "The degree lifts the slot from the late second." },
  }), "ESPN 2010-2020") as any;
  assert.equal(out.draft.pick, "38th overall (early round 2)");
  assert.equal(out.draft.note, "The degree lifts the slot from the early second.");
  assert.equal(descriptorTierClash(out.contract.descriptor, 84).length, 0);
  assert.doesNotMatch(out.contract.descriptor, /starter/i);
  const ok = finalizeFacts(base(), "ESPN 2010-2020") as any;
  assert.equal(ok.contract.descriptor, "Max-level money for a builder");
});
