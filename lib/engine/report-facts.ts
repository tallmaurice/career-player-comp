// Facts the report states in code, not by the model: career length, the STATUS
// label, and the report's file number. Pure functions, shared by the prompt
// builder, the voice checks, the route and the screens.

import type { Comp } from "@/lib/types";

// A degree line. Every word needs a closing boundary: without it "b.a." matched
// the start of "Barstool" and dropped 2011-2014 from the career (12/15/2026: 12 years, not 15).
// "school" and "education" are not here (12/17/2026): they dropped "Science Teacher, Roosevelt
// Middle School, 2013 to 2022" and "UX Designer, Brightpath Learning (education software)", and a
// 13-year teacher came back with a 1-season career. They are weak words, below.
const EDU = /\b(?:universit(?:y|ies)|college|degree|b\.?a\.?|b\.?s\.?|m\.?b\.?a\.?|a\.?a\.?s\.?|m\.(?:a|s|\s?ed)\.?|bachelors?|masters?|ph\.?d\.?|diploma|certificat\w*|graduated|gpa)(?![a-z])/i;
// Words that name a school or an education company as often as a degree. A line with one of
// them is a degree line only when it has no date range: "Lincoln High School, 2004" is skipped,
// "Teacher, Lincoln Middle School, 2013 to 2022" is a job.
const EDU_WEAK = /\b(?:schools?|education(?:al)?|academy|institute)(?![a-z])/i;
const RANGE = /(?:19|20)\d\d\s*(?:-|–|—|to|through|until)\s*(?:[a-z]+\.?\s+)?(?:(?:19|20)\d\d|present|current|now)\b/i;

const SINCE = /\b(?:since|from)\s+(?:[a-z]+\.?\s+)?(?:19[5-9]\d|20\d\d)\b/i;

/** A line about a degree, not a job: a degree word, or a school word with no date range. */
// High school with years ("Lincoln High School, 2000 to 2004") is a student's line unless it
// names a job there (12/17/2026): a range alone would stretch the career back four years.
const HIGH_SCHOOL = /\bhigh school\b/i;
const SCHOOL_JOB = /\b(?:teach(?:er|ing)|coach|principal|counselor|instructor|director|manager|coordinator|administrator|aide|librarian|dean|specialist|staff|nurse|chair|head of)\b/i;

export function isEducationLine(line: string): boolean {
  if (EDU.test(line)) return true;
  if (HIGH_SCHOOL.test(line) && !SCHOOL_JOB.test(line)) return true;
  return EDU_WEAK.test(line) && !RANGE.test(line);
}

function nyYear(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(now));
}

/** The career's first and last year from the dated lines (education skipped;
 *  "present"/"current"/"now" count as this year). null when the dates don't span a year. */
export function careerYears(careerText: string, now: Date = new Date()): { first: number; last: number; years: number } | null {
  const year = nyYear(now);
  let first = Infinity;
  let last = -Infinity;
  let dated = false;
  for (const line of careerText.split("\n")) {
    if (isEducationLine(line)) continue;
    // A span is established only when some line dates a stretch of work (a range, or "since 2015"). Two stray years
    // in a bio ("went automatic in 1998", "ran until 2023", "ordained in 1963", "aired in 1968") are events, not a
    // career: the span between them is not the person's career length (12/18: keeper "25 years", Rogers "5 seasons").
    if (RANGE.test(line) || SINCE.test(line)) dated = true;
    const ys = [...line.matchAll(/\b(19[5-9]\d|20\d\d)\b/g)].map((m) => Number(m[1])).filter((y) => y <= year);
    if (/\b(present|current|now)\b/i.test(line) || SINCE.test(line)) ys.push(year);
    for (const y of ys) {
      first = Math.min(first, y);
      last = Math.max(last, y);
    }
  }
  if (!dated || !Number.isFinite(first) || last - first < 1) return null;
  return { first, last, years: last - first };
}

/** True when the résumé text has words but the dates give no career span: no career length may be stated. */
export function undatedCareer(careerText: string, now: Date = new Date()): boolean {
  return careerText.trim().length > 0 && careerYears(careerText, now) === null;
}

/** What stat_line.seasons says when the dates give no span. A short plain label, never a number. */
export const NO_SPAN = "N/A";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** 15 -> "fifteen"; above twenty the digits. */
export function numberWord(n: number): string {
  return n >= 0 && n <= 20 ? WORDS[n] : String(n);
}

/** STATUS (stat_line.contract_status) comes from OVR alone, so the label can
 *  never disagree with the number printed beside it (12/15/2026: "MID-LEVEL"
 *  next to 85 OVR). Bands: 90+ SUPERMAX, 84-89 MAX CONTRACT, 76-83 STARTER DEAL,
 *  66-75 MID-LEVEL, 55-65 ROLE PLAYER, under 55 VETERAN MINIMUM. */
export const STATUS_RULE = "90+ Supermax; 84-89 Max Contract; 76-83 Starter Deal; 66-75 Mid-Level; 55-65 Role Player; under 55 Veteran Minimum";
export function statusForOvr(ovr: number): string {
  if (ovr >= 90) return "Supermax";
  if (ovr >= 84) return "Max Contract";
  if (ovr >= 76) return "Starter Deal";
  if (ovr >= 66) return "Mid-Level";
  if (ovr >= 55) return "Role Player";
  return "Veteran Minimum";
}


// ---- Contract descriptor vs STATUS ----------------------------------------------

// Words in a contract descriptor that name a deal tier. A descriptor that names a
// tier other than the STATUS's contradicts it ("Fair starter deal" under MAX
// CONTRACT, 12/15/2026). Max and Supermax are one family.
const TIER_WORDS: Array<[string, RegExp]> = [
  ["max", /\b(?:super-?max|max(?:imum)?(?:\s+(?:contract|deal))?)\b/i],
  ["starter", /\bstarter\b/i],
  ["mid", /\bmid-?\s?level\b/i],
  ["role", /\brole[\s-]+player\b/i],
  ["min", /\b(?:veteran[\s-]+minimum|vet[\s-]+min(?:imum)?|minimum[\s-]+(?:deal|contract)|prove-?\s?it|rookie[\s-]+scale)\b/i],
];
export const tierFamily = (status: string): string =>
  /max/i.test(status) ? "max" : /starter/i.test(status) ? "starter" : /mid/i.test(status) ? "mid" : /role/i.test(status) ? "role" : "min";

/** The tier words in `descriptor` that name a tier other than the STATUS for this OVR. */
export function descriptorTierClash(descriptor: string, ovr: number): string[] {
  const mine = tierFamily(statusForOvr(ovr));
  const out: string[] = [];
  for (const [fam, re] of TIER_WORDS) {
    const m = descriptor.match(re);
    if (fam !== mine && m) out.push(m[0]);
  }
  return out;
}

export const TIER_FALLBACK: Record<string, string> = {
  max: "Top-of-the-market money for a career that earned it",
  starter: "A starter's deal for a career that has held its spot",
  mid: "A mid-level deal for steady work",
  role: "A role player's deal for useful work",
  min: "A minimum deal for a career still proving itself",
};

// ---- Draft slot -------------------------------------------------------------------

export type DraftSlot = { n: number; round: 1 | 2; inRound: number; band: "early" | "mid" | "late"; ordinal: string; label: string };
const ord = (n: number): string => {
  const t = n % 100;
  const s = t >= 11 && t <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
};

/** The overall pick number in a draft.pick string -> its round, place in the round
 *  and early/mid/late (thirds of 30). null for Undrafted or anything outside 1-60. */
export function draftSlot(pick: string): DraftSlot | null {
  if (/undrafted/i.test(pick)) return null;
  const m = pick.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/);
  const n = m ? Number(m[1]) : 0;
  if (n < 1 || n > 60) return null;
  const round = n <= 30 ? 1 : 2;
  const inRound = n - (round - 1) * 30;
  const band = inRound <= 10 ? "early" : inRound <= 20 ? "mid" : "late";
  return { n, round, inRound, band, ordinal: ord(n), label: `${ord(n)} overall (${band} round ${round})` };
}

// "late second", "early round 2", "mid-first", "late in the second round", "first round", "lottery".
const SLOT_WORDS = /\b(?:(early|mid|middle|late)(?:[\s-]+in)?(?:[\s-]+the)?[\s-]+(?:(first|second|1st|2nd)(?:[\s-]+round)?|round[\s-]+(1|2|one|two))|(first|second)[\s-]+round|lottery)\b/gi;

const NEGATED = /\b(?:not|no|never|nothing|isn['’]t|wasn['’]t|short of|instead of|rather than|far from|without)\b[^.;,:]*$/i;
/** Round words in a draft note that disagree with the pick number. */
export function draftNoteClash(note: string, pick: string): string[] {
  const slot = draftSlot(pick);
  if (!slot) return [];
  const out: string[] = [];
  for (const m of note.matchAll(SLOT_WORDS)) {
    const word = (m[2] ?? m[3] ?? m[4] ?? "").toLowerCase();
    if (!word && !/lottery/i.test(m[0])) continue;
    const r = /^(?:first|1st|1|one)$/.test(word) ? 1 : /^(?:second|2nd|2|two)$/.test(word) ? 2 : slot.round;
    const band = m[1] ? (m[1].toLowerCase() === "middle" ? "mid" : m[1].toLowerCase()) : slot.band;
    const lottery = /lottery/i.test(m[0]) && slot.n > 14;
    // A round the note rules out isn't a clash: "nothing about it says first round" was rewritten to "nothing about
    // it says mid second ... so mid second round" (12/17 r5c teacher).
    if (NEGATED.test(note.slice(Math.max(0, m.index! - 40), m.index!))) continue;
    if (r !== slot.round || band !== slot.band || lottery) out.push(m[0]);
  }
  return out;
}

/** A short stable number for one report: the same report always gets the same
 *  one. Hashes the player, archetype, ratings and the résumé text; the year is
 *  the report's year. Format "2026-4471". */
export function fileNo(comp: Pick<Comp, "player_name" | "archetype_title" | "ovr" | "pot">, careerText = "", now: Date = new Date()): string {
  const s = [comp.player_name, comp.archetype_title, comp.ovr, comp.pot, careerText.trim()].join("|");
  let h = 2166136261; // FNV-1a, 32 bit
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${nyYear(now)}-${String(1000 + (h % 9000))}`;
}

/** "0 pivots" -> "0", "1 employer" -> "1", "1 pivot (bedside nursing to operations)" -> "1": the leading number,
 *  which is all the page and the card PNG print anyway. A value that doesn't start with a number stays. */
export function bareNumber(v: string): string {
  const m = /^\s*(\d+)\b(?!\s*[-–—\/.,]\s*\d)/.exec(String(v ?? ""));
  return m ? m[1] : String(v ?? "").trim();
}

/** A season row's label that counts years the résumé doesn't date: "Yrs 1-10", "Year 65", "Seasons 11", "1-11". */
function invented(label: string, careerText: string): boolean {
  const nums = label.match(/\d+/g) ?? [];
  if (!nums.length) return false;
  if (/\b(?:yrs?|years?|seasons?)\b/i.test(label) || /^\s*\d{1,2}\s*(?:-|–|to)\s*\d{1,2}\s*$/.test(label)) return true;
  return nums.some((n) => !careerText.includes(n));
}

/** What the server fixes after the model and the copy desk are done: seasons
 *  (the one career length), STATUS (from OVR) and the file number. */
export function finalizeFacts(comp: Comp, careerText: string, now: Date = new Date()): Comp {
  const span = careerYears(careerText, now);
  // Backstops for the two fields the copy desk may have left contradicting a fact
  // (the check names the passage; this only fires when its rewrite didn't hold).
  const slot = comp.draft ? draftSlot(comp.draft.pick) : null;
  let draft = comp.draft;
  if (draft && slot) {
    const phrase = `${slot.band} ${slot.round === 1 ? "first" : "second"}`;
    let note = draft.note;
    for (const bad of draftNoteClash(note, draft.pick)) note = note.replace(bad, () => phrase);
    draft = { ...draft, pick: slot.label, note };
  }
  let contract = comp.contract;
  if (contract && descriptorTierClash(contract.descriptor ?? "", comp.ovr).length) {
    contract = { ...contract, descriptor: TIER_FALLBACK[tierFamily(statusForOvr(comp.ovr))] };
  }
  // No span from the dates: a year-range split ("Yrs 1-10", "Year 65", "Seasons 11") has nothing to stand on, so
  // those rows go; a row labelled with a year or a phase the résumé itself gives stays.
  const season_stats = !Array.isArray(comp.season_stats) ? comp.season_stats
    : (span ? comp.season_stats : comp.season_stats.filter((r) => !invented(String(r.year ?? ""), careerText)))
      // "1968-present" on a show that ran 895 episodes and ended: a row runs to "present" only when the résumé says so.
      .map((r) => (/[-–—]\s*(?:present|current|now)\s*$/i.test(String(r.year ?? "")) && !/\b(?:present|current|now|ongoing)\b/i.test(careerText) ? { ...r, year: String(r.year).replace(/\s*[-–—]\s*(?:present|current|now)\s*$/i, "") } : r));
  return {
    ...comp,
    season_stats,
    ...(draft ? { draft } : {}),
    ...(contract ? { contract } : {}),
    file_no: fileNo(comp, careerText, now),
    stat_line: {
      ...comp.stat_line,
      // The stat block's cells are numbers under their own labels; the model copies "0 pivots" and "1 employer"
      // from the worked examples, which printed "pivots 0 pivots" in the audit text and in anything that reads the
      // raw value (the page and the card PNG already show only the number).
      ...(comp.stat_line ? { teams: bareNumber(comp.stat_line.teams), pivots: bareNumber(comp.stat_line.pivots) } : {}),
      // No span from the dates (none given, or no start): the model's number is an invention or an age, so it never prints.
      ...(span ? { seasons: String(span.years) } : comp.stat_line ? { seasons: NO_SPAN } : {}),
      contract_status: statusForOvr(comp.ovr),
    },
  };
}
