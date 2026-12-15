// Report fixes 12/15/2026: file number, STATUS from OVR, one career length. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const { fileNo, statusForOvr, careerYears, finalizeFacts } = await import(rootUrl("lib/engine/report-facts.ts"));
const { findVoiceIssues, wrongCareerLength } = await import(rootUrl("lib/engine/voice-checks.ts"));
const { careerSpanLine } = await import(rootUrl("lib/engine/index.ts"));

const NOW = new Date("2026-12-15T15:00:00Z");
const comp = (o: object = {}) => ({ player_name: "Joe Dumars", archetype_title: "Quiet Closer", ovr: 85, pot: 88, stat_line: { seasons: "12", teams: "6", pivots: "1", contract_status: "Mid-Level" }, ...o }) as never;

test("fileNo: stable per report, different across reports, year from the date", () => {
  const a = fileNo(comp(), "resume one", NOW);
  assert.equal(a, fileNo(comp(), "resume one", NOW));
  assert.match(a, /^2026-\d{4}$/);
  assert.notEqual(a, fileNo(comp(), "resume two", NOW));
  assert.notEqual(a, fileNo(comp({ player_name: "Pat Riley" }), "resume one", NOW));
  assert.match(fileNo(comp(), "resume one", new Date("2027-03-01T15:00:00Z")), /^2027-/);
  assert.notEqual(a, "2026-4471");
});

test("statusForOvr: one label per OVR band, 85 is never Mid-Level", () => {
  assert.equal(statusForOvr(85), "Max Contract");
  assert.equal(statusForOvr(90), "Supermax");
  assert.equal(statusForOvr(84), "Max Contract");
  assert.equal(statusForOvr(83), "Starter Deal");
  assert.equal(statusForOvr(70), "Mid-Level");
  assert.equal(statusForOvr(60), "Role Player");
  assert.equal(statusForOvr(40), "Veteran Minimum");
});

const CV = "Head of Editorial, PressBox, August 2026 - Present\nLead Blogger, Barstool, February 2011 - May 2014\nEducation: Rutgers University, B.A. 2009";

test("careerYears + careerSpanLine give one number", () => {
  assert.equal(careerYears(CV, NOW).years, 15);
  const line = careerSpanLine(CV, NOW);
  assert.match(line, /YEARS OF EXPERIENCE: 15 \(fifteen\)/);
  assert.match(line, /exactly/);
});

test("finalizeFacts sets seasons, status and file number in code", () => {
  const out = finalizeFacts(comp(), CV, NOW);
  assert.equal(out.stat_line.seasons, "15");
  assert.equal(out.stat_line.contract_status, "Max Contract");
  assert.equal(out.file_no, fileNo(comp(), CV, NOW));
  // no dates: the model's seasons stays
  assert.equal(finalizeFacts(comp(), "no dates", NOW).stat_line.seasons, "12");
});

test("wrongCareerLength flags a near-miss career length, not other year counts", () => {
  assert.deepEqual(wrongCareerLength("Twelve years in the business and it shows.", 15), ["Twelve years"]);
  assert.deepEqual(wrongCareerLength("Fifteen years in the business and it shows.", 15), []);
  assert.deepEqual(wrongCareerLength("Two years at ESPN in a career of moves.", 15), []);
  assert.deepEqual(wrongCareerLength("He returned 12 years after interning there.", 15), []);
});

test("findVoiceIssues sends a wrong career length to the repair with the right number", () => {
  const c = {
    ...comp(), badges: [], strengths: [], weaknesses: [], season_stats: [],
    screenshot_line: "x.", card_summary: "x.", ovr_rationale: "Twelve years in the business, and the dates say so.", front_office_fit: "x.",
    full_report: "x.", why_this_player: "x.", secondary_comp: "x.", comp_tone: "x.", position_era: "x",
    contract: { value: "", years: "", descriptor: "x" }, draft: { pick: "", note: "x" },
  } as never;
  const items = findVoiceIssues(c, CV, { skip: ["pronoun"] });
  const hit = items.find((i: { problems: string[] }) => i.problems.includes("years"));
  assert.ok(hit);
  assert.match(hit.notes.join(" "), /15 years \(fifteen\)/);
});

test("an employer whose name starts like a degree (Barstool) still counts toward the career", () => {
  assert.equal(careerYears("Head of Editorial, PressBox, 2026 - Present\nLead Blogger, Barstool Sports, February 2011 - May 2014", NOW).years, 15);
});
