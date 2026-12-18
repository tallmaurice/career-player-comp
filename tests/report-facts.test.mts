// Report fixes 12/15/2026: file number, STATUS from OVR, one career length. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { rootUrl } from "./setup.mts";

const { fileNo, statusForOvr, careerYears, finalizeFacts, bareNumber } = await import(rootUrl("lib/engine/report-facts.ts"));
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
  // no dates: the model's seasons never prints (12/18: a number with no dates is an invention or an age)
  assert.equal(finalizeFacts(comp(), "no dates", NOW).stat_line.seasons, "N/A");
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

// 12/17/2026 live test: a 2013-to-now teacher came back "One year of tape" (seasons 1). The degree
// filter dropped every line with "school" or "education", so both jobs were skipped.
const TEACHER = `Jordan Okafor
UX Designer, Brightpath Learning (education software), Chicago IL, 2023 to present
- Designed the onboarding flow for a reading app used in about 200 schools.
- Created a hands-on weather unit that the district adopted for all 8th-grade classes in 2019.
UX Design Certificate, General Assembly, 2022
Middle School Science Teacher, Roosevelt Middle School, Chicago IL, 2013 to 2022
- Coached the robotics club, which went to the state tournament in 2018.
Education
M.Ed., DePaul University, 2013`;

test("a teacher at a school: the job counts toward the career", () => {
  assert.deepEqual(careerYears("Science Teacher, Lincoln Middle School, 2014 to 2022\nCurriculum Lead, Lincoln Middle School, 2022 to present", NOW), { first: 2014, last: 2026, years: 12 });
  assert.equal(careerYears(TEACHER, NOW)?.years, 13);
  assert.match(careerSpanLine(TEACHER, NOW), /YEARS OF EXPERIENCE: 13 \(thirteen\)/);
});

test("a job at an education company counts toward the career", () => {
  assert.equal(careerYears("Account Executive, Acme Education, March 2016 - May 2020\nSales Lead, Brightpath Learning (education software), 2020 to present", NOW)?.years, 10);
  assert.equal(careerYears("Director of Education, City Museum, 2012-2018\nCurator, City Museum, 2018 - Present", NOW)?.years, 14);
});

test("a real degree line is still skipped", () => {
  // Degree years before the first job would stretch the career if they counted.
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nB.A., Journalism, Rutgers University, 2005 - 2009", NOW)?.years, 11);
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nM.Ed., DePaul University, 2008", NOW)?.years, 11);
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nColumbia Journalism School, M.S., 2010", NOW)?.years, 11);
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nLincoln High School, 2009", NOW)?.years, 11);
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nHigh School Diploma, Lincoln High School, 2005 to 2009", NOW)?.years, 11);
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nUX Design Certificate, General Assembly, 2012", NOW)?.years, 11);
});

test("high school years are school, a job at a high school is a job", () => {
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nLincoln High School, 2005 - 2009", NOW)?.years, 11);
  assert.equal(careerYears("Editor, Daily News, 2015 - Present\nLincoln High School 2005 to 2009", NOW)?.years, 11);
  assert.equal(careerYears("English Teacher, Lincoln High School, 2010 - 2018\nEditor, Daily News, 2018 - Present", NOW)?.years, 16);
  assert.equal(careerYears("Head Coach, Lincoln High School, 2010 - 2018\nEditor, Daily News, 2018 - Present", NOW)?.years, 16);
});

test("finalizeFacts r5c: stat cells are bare numbers ('0 pivots' printed 'pivots 0 pivots' in r5b's cook report)", () => {
  const out = finalizeFacts(comp({ stat_line: { seasons: "18", teams: "4", pivots: "0 pivots", contract_status: "Max Contract" } }), "", NOW) as { stat_line: Record<string, string> };
  assert.equal(out.stat_line.pivots, "0");
  assert.equal(bareNumber("1 employer"), "1");
  assert.equal(bareNumber("19 years"), "19");
  assert.equal(bareNumber("2"), "2");
  assert.equal(bareNumber("none"), "none");
  // r5c run 1, the nurse: the page printed "01" but the raw value carried the prose.
  assert.equal(bareNumber("1 pivot (bedside nursing to operations)"), "1");
  assert.equal(bareNumber("3-4"), "3-4");
});

test("finalizeFacts r5c: a round the note rules out is left alone (teacher: 'nothing about it says first round')", () => {
  const note = "Entered as a middle school science teacher with a DePaul master's, nothing about it says first round, and a slow first climb into design, so mid second round.";
  const out = finalizeFacts(comp({ draft: { pick: "46th overall (Round 2)", note } }), "", NOW) as { draft: { note: string; pick: string } };
  assert.equal(out.draft.note, note);
  const out2 = finalizeFacts(comp({ draft: { pick: "46th overall (Round 2)", note: "A strong start, so late first round." } }), "", NOW) as { draft: { note: string } };
  assert.equal(out2.draft.note, "A strong start, so mid second.");
});
