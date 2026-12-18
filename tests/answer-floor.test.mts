// The quiz-answer floor (round 6, 12/17): all 8 questions x 5 options. Code only, no network.
// Real lines come from the live reports in claim-check-2026-12-16 (r3 to r5c); the rest are written to the same shapes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const fl = await import(rootUrl("lib/engine/claim-floors.ts"));
const cc = await import(rootUrl("lib/engine/claim-check.ts"));
const at = await import(rootUrl("lib/engine/answer-table.ts"));
const { QUESTIONS } = await import(rootUrl("lib/types.ts"));
const { FEW_SHOT_EXAMPLES } = await import(rootUrl("lib/engine/system-prompt.ts"));

type Comp = Record<string, any>;
function blank(): Comp {
  const b = FEW_SHOT_EXAMPLES.split("COMP:\n")[1];
  const c = JSON.parse(b.slice(0, b.lastIndexOf("}") + 1));
  c.player_name = "Isiah Thomas";
  for (const k of ["archetype_title", "ovr_rationale", "card_summary", "screenshot_line", "why_this_player", "secondary_comp", "front_office_fit", "comp_tone", "full_report"]) c[k] = "Quiet.";
  for (const x of c.badges) { x.label = "Quiet"; x.earned_by = "Quiet."; }
  c.strengths = c.strengths.map(() => "Quiet.");
  c.weaknesses = c.weaknesses.map(() => "Quiet.");
  return c;
}
const flagged = (q: number, option: string, text: string, path = "screenshot_line") => {
  const c = blank();
  if (path.startsWith("badges.")) c.badges[Number(path.split(".")[1])][path.split(".")[2]] = text; else c[path] = text;
  return (fl.answerClaims(c, { ["q" + q]: option }, cc.claimSentences(c)) as Comp[]).filter((r) => r.sentence === text || text.includes(r.sentence.trim())).length > 0;
};
const optionOf = (q: number, i: number): string => QUESTIONS[q - 1].options[i];

test("answer table: every one of the 40 options has exactly one rule, with a reversal and a restatement test below", () => {
  for (let q = 1; q <= 8; q++) {
    assert.equal(QUESTIONS[q - 1].options.length, 5);
    for (const o of QUESTIONS[q - 1].options) {
      const hits = at.ANSWER_TABLE.filter((r: Comp) => r.q === q && r.key.test(o));
      assert.equal(hits.length, 1, `${q}: ${o}`);
      assert.ok(hits[0].own && hits[0].says && (hits[0].wrong || hits[0].bad?.length), `${q}: ${o} has no patterns`);
    }
  }
  assert.equal(at.ANSWER_TABLE.length, 40);
  // every option is covered by a case in each list
  for (const list of [REVERSED, FAITHFUL]) for (let q = 1; q <= 8; q++) for (let i = 0; i < 5; i++) assert.ok(list.some((c) => c[0] === q && c[1] === i), `case for ${q}.${i}`);
});

// [question, option index, line, path?]
// REAL = a line from a saved live report.
const REVERSED: Array<[number, number, string, string?]> = [
  [1, 0, "You describe yourself as the one who inherited a working desk and kept it humming."],
  [1, 1, "You say you built it from nothing, and the tape shows a desk that never needed repair."],
  [1, 2, "You describe the work as something you built from scratch."],
  [1, 3, "You describe yourself as someone who worked on the team from the outside."],
  [1, 4, "You describe yourself as a generalist who does everything."],
  [2, 0, "You say you led a team of twelve."],
  [2, 1, "You describe the whole thing as a solo job."],
  [2, 2, "You say you ran the whole thing."],
  [2, 3, "You describe it as a small crew job."],
  [2, 4, "The quiz says you took the credit.", "full_report"],
  [2, 4, "The quiz says you take credit quietly, and the reading is that the work gets the applause while you move on.", "full_report"], // REAL r5 teacher
  [3, 0, "You say you set up whoever takes the shot."],
  [3, 1, "You say you take the last shot."],
  [3, 2, "You are the one who panics when the room gets loud."],
  [3, 3, "You avoid the ugly work and call it delegating."],
  [3, 4, "You say you improvise your way out of it."],
  [4, 0, "You describe the career as a lot of stops and pivots."],
  [4, 1, "You describe it as a series of reinventions."],
  [4, 2, "You say it was a steady climb."],
  [4, 3, "You describe it as one lane and one ladder."],
  [4, 4, "You describe it as an overnight success."],
  [5, 0, "You say you let it slide."],
  [5, 1, "You say it to their face when the room is quiet."],
  [5, 2, "You confront them head-on."],
  [5, 3, "Rebuilds Teams Instead Of Coaching Them", "badges.1.label"], // REAL r3 Maurice
  [5, 3, "Restructured the NBA desk by importing editors from other desks instead of waiting for headcount, and replaced rather than coached up", "badges.1.earned_by"], // REAL
  [5, 4, "You step in before anyone asks."],
  [6, 0, "You say you run the whole building, and the tape reads like a director with six managers."], // REAL r3 nurse
  [6, 0, "You say you're the one who runs the place, but the tape reads like a director who makes six managers feel like they run it."], // REAL r5c
  [6, 0, "You think the credit lands on you for more than you did, and the scout reads it the other way around.", "full_report"], // REAL r5c
  [6, 0, "You think you run more than you do, and the tape says you run more than you admit.", "full_report"], // REAL r5
  [6, 1, "You say you're chill."],
  [6, 2, "You say you underestimate yourself so people will come looking, then you build the desk and the product yourself so nobody has to."], // REAL r4
  [6, 2, "You got through nine years of teaching eighth graders without once being underestimated, and somehow the grudge still needs a sequel."], // REAL r5 teacher
  [6, 3, "Says she loves the work and then describes only the paycheck.", "badges.0.earned_by"],
  [6, 3, "You love this work, and it shows."],
  [6, 4, "You have climbed from pizzeria dishwasher to owner and still describe every rung as a plan, and the quiz answer says you are improvising."], // REAL r5c
  [6, 4, "Says there's a plan, but the record reads like a cook who finds the menu on the fly and writes it down later", "badges.2.earned_by"], // REAL r5c
  [6, 4, "You may think of yourself as the one with the plan, but the tape suggests a cook who keeps finding the plan mid-service.", "full_report"], // REAL r5c
  [6, 4, "Improvises Then Calls It A Plan", "badges.1.label"], // REAL r3
  [6, 4, "You tell people you have a plan, and somehow the 40-seat restaurant came from improvising at the pass and calling it a menu."], // REAL r5b
  [6, 4, "The grandmother's recipes did the heavy lifting on the menu, and you keep describing those calls as a plan.", "full_report"], // REAL r5b
  [7, 0, "You don't want to run anything."],
  [7, 1, "You say you want to run the whole thing."],
  [7, 2, "You describe your endgame as the corner office at a big company."],
  [7, 3, "You are always restless for the next job."],
  [7, 4, "You say you have a ten-year plan."],
  [8, 0, "You say you stay in it for the paycheck."],
  [8, 1, "You say you stay for the trophy."],
  [8, 2, "You say you stay for the money."],
  [8, 3, "You say you stay for the mission."],
  [8, 4, "You say you are in it for the craft."],
];
const FAITHFUL: Array<[number, number, string, string?]> = [
  [1, 0, "You say you built it from nothing, and the tape shows a desk that did not exist before 2018."],
  [1, 0, "You inherited a 30-person desk at ESPN and rebuilt it.", "full_report"],
  [1, 1, "You took a broken desk and fixed it, and the tape agrees."],
  [1, 2, "You say you kept it humming, and the résumé shows a desk that never missed a deadline."],
  [1, 3, "You made a good team better from the inside, and the tape shows it."],
  [1, 4, "You say you are a specialist, and the résumé shows the same craft for fifteen years."],
  [2, 0, "You say you did it mostly solo, and the résumé backs that up."],
  [2, 0, "You built the app yourself.", "full_report"],
  [2, 1, "You say you led a small crew, and the tape shows seven reports."],
  [2, 2, "You describe yourself as one piece of a big team."],
  [2, 3, "You say you ran a large operation, and 140 staff agree."],
  [2, 4, "The quiz says you worked quietly while other people got the credit.", "full_report"],
  [2, 4, "An owner who will finally let you take credit for the blueprint you already drew.", "front_office_fit"], // REAL r5 Maurice
  [3, 0, "You take the last shot, and the tape shows it."],
  [3, 1, "You say you set up whoever takes it, and the assist numbers agree."],
  [3, 2, "You say you're the steady one who keeps everyone calm, and you cut the average ED wait from 4.1 hours to 2.9."], // REAL r5 nurse
  [3, 3, "The quiz answer says you do the ugly work nobody will touch, and the room runs on that.", "full_report"], // REAL r5c cook
  [3, 4, "You saw it coming and planned for it, and the tape shows the checklist."],
  [4, 0, "You say it's one lane gone deep."],
  [4, 1, "You say it was a steady climb up one ladder.", "full_report"],
  [4, 2, "You say it took a couple of full reinventions."],
  [4, 3, "You say you always land on your feet."],
  [4, 4, "You say it was a slow burn that took a while to click."],
  [5, 0, "You say it to their face, fast, and the tape shows you sat the whole room down."],
  [5, 1, "You go over their head to the VP, and the tape shows it."],
  [5, 2, "You quietly cover it and resent it a little."],
  [5, 3, "Your answer says you coach them up, which is the most flattering word for deciding who stays in the rotation.", "full_report"], // REAL r3 nurse
  [5, 3, "Asked how you would handle the friction, you chose to coach people up instead of cutting them.", "full_report"], // REAL r4 nurse
  [5, 3, "You coach people up before you give up on them.", "strengths.0"],
  [5, 4, "You stay out of it, and the tape shows twelve years of letting managers manage."],
  [6, 0, "The quiz says people still think you run more than you do.", "card_summary"], // REAL r5c nurse
  [6, 0, "Says people think you run more than you do, while the résumé lists six department managers.", "badges.2.earned_by"], // REAL r5c nurse
  [6, 0, "The tell is in the self-description: the quiz answer says people think you run more than you do, and the tape suggests you let them.", "full_report"], // REAL
  [6, 1, "People think you're chill, and the tape says you keep score."],
  [6, 2, "You say people underestimate you until they need you, and fifteen years of résumé suggests the need keeps showing up right on time.", "full_report"], // REAL r5 Maurice
  [6, 2, "Your self-image says you are underestimated until someone needs you, but the tape says the people who needed you most were the ones you left.", "full_report"], // REAL
  [6, 2, "You say the people who underestimate you are the same people who come running when the thing breaks.", "full_report"], // REAL r5c teacher
  [6, 2, "You make it easy for people to underestimate you, then wait for them to need the work done right.", "full_report"], // REAL
  [6, 3, "Says they think you love the work, then describes only the paycheck.", "badges.0.earned_by"],
  [6, 4, "Everyone assumes there's a plan, and the quiz answer reads like a cook tasting the sauce mid-service.", "card_summary"], // REAL r5c cook
  [6, 4, "You say you're improvising like it's a confession, but a man who runs nine cooks and seven servers is running a play.", "full_report"], // REAL r5c
  [6, 4, "You say they think you have a plan and you're improvising, and the tape disagrees.", "full_report"], // REAL r5c
  [6, 4, "Five years in, you still say the plan is out the window, and that's the one part of the story you never wrote down.", "full_report"], // REAL r5a cook
  [6, 4, "You say you have no plan, and yet a nine-person kitchen runs with the timing of a set play.", "full_report"], // REAL r5c run3
  [7, 0, "You say you want to run the whole thing."],
  [7, 1, "You say you want to be best in the building at one craft."],
  [7, 2, "You say you want to be out on your own with something that's yours."],
  [7, 2, "You say you want to be great at the craft, then you take a newsroom from three people to twelve."], // REAL r5c Maurice A (his Q8 answer is the craft)
  [7, 3, "Still here, still steady, you say, is the win."],
  [7, 4, "You say you are not sure, and fine with that."],
  [8, 0, "You say winning keeps you in it."],
  [8, 1, "You say the craft itself keeps you in it, and the résumé shows fifteen years of the same craft."],
  [8, 1, "You say the credit doesn't matter, and then you set up the system so it goes somewhere else.", "full_report"], // REAL r5c teacher
  [8, 2, "You say the people you'd let down keep you in it."],
  [8, 3, "You say it's the paycheck, no shame."],
  [8, 4, "You say proving the doubters wrong keeps you in it."],
  [6, 0, "See a stale archive and your first instinct is a refresh program.", "full_report"], // REAL r5c Maurice A (once cut as "fir...")
];

test("answer floor: reversed lines are flagged, for every option", () => {
  const missed = REVERSED.filter(([q, i, text, path]) => !flagged(q, optionOf(q, i), text, path)).map((c) => `${c[0]}.${c[1]}: ${c[2]}`);
  assert.deepEqual(missed, []);
});

test("answer floor: faithful restatements and plain facts are left alone, for every option", () => {
  const wrong = FAITHFUL.filter(([q, i, text, path]) => flagged(q, optionOf(q, i), text, path)).map((c) => `${c[0]}.${c[1]}: ${c[2]}`);
  assert.deepEqual(wrong, []);
});

test("answer floor: a different answer is not flagged for another option's reversal", () => {
  assert.ok(!flagged(5, optionOf(5, 0), "You say you coach people up, and it works."));
  assert.ok(flagged(5, optionOf(5, 1), "You say you coach people up, and it works."));
});
