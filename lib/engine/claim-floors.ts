// =============================================================================
// Code floors under the claim check (round 3, 12/16), plus the filler check.
// - durationClaims: "dishwasher to owner in eighteen years", "nearly two decades": a span the
//   report puts on the person, computed from the résumé's own dates.
// - answerClaims: a quiz answer the report turns around ("replaced rather than coached up" when
//   the answer was "Try to coach them up").
// - fillerHits: generic lines ("The tape speaks for itself.") and empty fields.
// No network here. Each floor returns records in the claim check's shape.
// =============================================================================

import type { Comp, QuizAnswers } from "@/lib/types";
import { QUESTIONS } from "@/lib/types";
import { sentenceSpans, getAt, prosePaths, personPaths } from "./voice-checks";
import type { ClaimRecord, ClaimSentence } from "./claim-check";
import { careerYears } from "./report-facts";
import { ruleFor, citePattern } from "./answer-table";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = /\b(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(19[5-9]\d|20\d\d)\b|\b(present|current|now)\b/gi;
const RANGE = /(?:19|20)\d\d\s*(?:-|–|—|to|through)\s*(?:[a-z]+\.?\s+)?(?:(?:19|20)\d\d|present|current|now)\b/i;
const EDU = /\b(?:universit|college|degree|bachelor|master|diploma|certificat)\w*/i;

// Words in a role line that name nothing (locations, filler, connectives).
const STOP = new Set(["then", "with", "from", "into", "self", "employed", "remote", "and", "the", "inc", "llc", "for", "new", "york", "city", "senior", "lead", "associate", "assistant", "deputy", "head", "chief", "editor", "manager", "director"]);
// Generic seniority words are kept out of matching ("editor" is on nine of Maurice's lines and on none
// uniquely); the specific ones ("dishwasher", "owner", "intern", "nurse", "sous") carry the span.

export type Role = { text: string; words: Set<string>; start: number; end: number; startLabel: string; yearOnly: boolean };

const stem = (w: string) => w.toLowerCase().replace(/['’]s$/, "").replace(/['’]/g, "").replace(/s$/, "");

function nowParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric" }).formatToParts(now);
  return { y: Number(parts.find((p) => p.type === "year")?.value), m: Number(parts.find((p) => p.type === "month")?.value) };
}

/** Each dated role line: the words that name it (title and employer), its start and end in years. */
export function roles(careerText: string, now: Date = new Date()): Role[] {
  const N = nowParts(now);
  const out: Role[] = [];
  for (const raw of careerText.split("\n")) {
    const line = raw.replace(/^[#\s*-]+/, "").trim();
    if (!RANGE.test(line) || EDU.test(line)) continue;
    const pts: Array<{ v: number; s: string; month: boolean }> = [];
    for (const m of line.matchAll(DATE)) {
      if (m[3]) pts.push({ v: N.y + (N.m - 1) / 12, s: m[0], month: true });
      else pts.push({ v: Number(m[2]) + (m[1] ? MONTHS.indexOf(m[1].toLowerCase()) / 12 : 0), s: m[0], month: !!m[1] });
    }
    if (pts.length < 2) continue;
    const cut = line.search(new RegExp(DATE.source, "i"));
    const head = cut >= 0 ? line.slice(0, cut) : line;
    const words = new Set((head.match(/[A-Za-z][A-Za-z'’-]+/g) ?? []).map(stem).filter((w) => w.length >= 4 && !STOP.has(w)));
    const a = pts[0], b = pts[pts.length - 1];
    out.push({ text: head.replace(/[|,\s]+$/, "").trim(), words, start: a.v, end: b.v, startLabel: a.s, yearOnly: !a.month || !b.month });
  }
  return out.sort((x, y) => x.start - y.start);
}

// ---- Durations ------------------------------------------------------------------

const UNITS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  "a dozen": 12, "half a dozen": 6, "a couple of": 2, "a couple": 2,
};
const NUM = `(?:\\d{1,2}|(?:twenty|thirty)[- ](?:one|two|three|four|five|six|seven|eight|nine)|half a dozen|a dozen|a couple(?: of)?|${Object.keys(UNITS).filter((k) => !k.includes(" ")).join("|")})`;
const QUAL = "nearly|almost|close to|just under|the better part of|about|roughly|around|over|more than|north of|upwards of|better than";
const DURATION = new RegExp(`\\b(?:(${QUAL})\\s+)?(${NUM})(?:\\s+|-)(years?|decades?)(?:\\s+and\\s+a\\s+half)?\\b`, "gi");

function numValue(t: string): number {
  const k = t.toLowerCase();
  if (/^\d+$/.test(k)) return Number(k);
  const m = /^(twenty|thirty)[- ](\w+)$/.exec(k);
  if (m) return UNITS[m[1]] + (UNITS[m[2]] ?? 0);
  return UNITS[k] ?? NaN;
}

export type Duration = { at: number; end: number; raw: string; n: number; qual: string };

export function durations(text: string): Duration[] {
  const out: Duration[] = [];
  for (const m of text.matchAll(DURATION)) {
    let n = numValue(m[2]) * (/^decade/i.test(m[3]) ? 10 : 1);
    if (/and a half$/i.test(m[0])) n += /^decade/i.test(m[3]) ? 5 : 0.5;
    if (!Number.isFinite(n)) continue;
    out.push({ at: m.index!, end: m.index! + m[0].length, raw: m[0], n, qual: (m[1] ?? "").toLowerCase() });
  }
  return out;
}

/** Does a stated duration fit an actual span `d` (years)? Rounding down is fine; rounding up is not. */
export function fits(dur: Pick<Duration, "n" | "qual">, d: number, yearOnly: boolean): boolean {
  const tol = yearOnly ? 1 : 0.25;
  const { n, qual } = dur;
  if (/nearly|almost|close to|just under|better part/.test(qual)) return d < n + tol && d >= n - 3 - tol;
  if (/over|more than|north of|upwards|better than/.test(qual)) return d > n - tol;
  if (/about|roughly|around/.test(qual)) return Math.abs(d - n) <= 1.5 + tol;
  return n <= d + tol && n >= d - 1.5 - tol;
}

const fmtYears = (d: number) => {
  const months = Math.round(d * 12);
  const y = Math.floor(months / 12), m = months % 12;
  return `${y} year${y === 1 ? "" : "s"}${m ? ` ${m} month${m === 1 ? "" : "s"}` : ""}`;
};

/** Where each role is named in a sentence (by a word only its lines carry). */
function roleHits(text: string, rs: Role[]): Array<{ at: number; end: number; word: string; roles: Role[] }> {
  const out: Array<{ at: number; end: number; word: string; roles: Role[] }> = [];
  for (const m of text.matchAll(/[A-Za-z][A-Za-z'’-]+/g)) {
    const w = stem(m[0]);
    if (w.length < 4 || STOP.has(w)) continue;
    const mine = rs.filter((r) => r.words.has(w));
    if (mine.length && mine.length < rs.length) out.push({ at: m.index!, end: m.index! + m[0].length, word: m[0], roles: mine });
  }
  return out;
}

// A length measured from some other event, not a role-to-role span: "still open five years after you opened it",
// "five years on", "two years later" (12/17 r5b: the cook's "five years after you opened it" was tied to dishwasher
// to owner and a true rationale was cut).
const RELATIVE = /^\s*(?:after|since|later|ago|on\b|into|old\b|in business|running|open\b)/i;
// Words that make a length the time it took to reach the last role, so the first-role-to-now reading is out.
const REACH_BEFORE = /\b(?:in|within|took|taking|after|inside)\s+(?:(?:just|only|under|over|about|nearly|almost|roughly)\s+)?$/i;
const REACH_WORDS = /\b(?:climb\w*|rise|rose|risen|rising|promot\w*|worked (?:your|his|her|their) way|to get|to reach|to become|became|went|made it)\b/i;

const aboutPerson = (comp: Comp, path: string, text: string) =>
  personPaths(comp).includes(path) || /\b(?:you|your|you've|you're|yours)\b/i.test(text);

/** Code floor for spans: "<role> to <role> in <N> years" (or "<N> years from <role> to <role>") is checked
 *  against the start dates of the two roles; any other length stated about the person is checked against
 *  the whole career (it can't be longer). */
export function durationClaims(comp: Comp, careerText: string, sents: ClaimSentence[], now: Date = new Date(), verified?: Set<string>): ClaimRecord[] {
  const rs = roles(careerText, now);
  if (!rs.length) return [];
  const nowV = (() => { const N = nowParts(now); return N.y + (N.m - 1) / 12; })();
  const career = nowV - rs[0].start;
  const careerYearOnly = rs[0].yearOnly;
  const playerLast = (comp.player_name ?? "").split(/\s+/).pop()?.toLowerCase() ?? "";
  const out: ClaimRecord[] = [];
  for (const x of sents) {
    const ds = durations(x.text);
    if (!ds.length) continue;
    const hits = roleHits(x.text, rs);
    const used = new Set<Duration>();
    // Pairs "A ... to ... B" with a short run of words between.
    const linked = (i: number, j: number) => /^(?:['’]s)?\s+(?:[\w'’&-]+\s+){0,3}to\s+(?:[\w'’&-]+\s+){0,2}$/i.test(x.text.slice(hits[i].end, hits[j].at));
    for (let i = 0; i < hits.length; i++) {
      for (let j0 = i + 1; j0 < hits.length; j0++) {
        if (!linked(i, j0)) continue;
        // A chain "from A to B to C" is one span, A to the last role named (12/17 live: "Fifteen years from
        // Barstool Philadelphia to ESPN to PressBox" was read as Barstool to ESPN, 11 years, and a right line cut).
        let j = j0;
        for (let k = j + 1; k < hits.length; k++) if (linked(j, k)) j = k;
        const spans: Array<{ d: number; a: Role; b: Role }> = [];
        for (const a of hits[i].roles) for (const b of hits[j].roles) if (b.start > a.start + 0.01) spans.push({ d: b.start - a.start, a, b });
        if (!spans.length) continue;
        const lo = hits[i].at, hi = hits[j].end;
        const near = ds
          .filter((d) => !RELATIVE.test(x.text.slice(d.end)))
          .map((d) => ({ d, gap: d.end <= lo ? lo - d.end : d.at >= hi ? d.at - hi : 0 }))
          .filter((z) => z.gap <= 70)
          .sort((p, q) => p.gap - q.gap)[0];
        if (!near || used.has(near.d)) continue;
        used.add(near.d);
        // When the last role named is still held ("Owner, 2019 to present"), "Eighteen years of kitchens, from
        // dishwasher to owner" is the first role to now, and true (12/17 r5b: the cook's right line was cut, and the
        // repair swapped in "Eleven years" beside a stat line of 18). Not when the words say it took that long to get
        // there ("dishwasher to owner in eighteen years", "eighteen years of climbing").
        const reach = REACH_BEFORE.test(x.text.slice(Math.max(0, near.d.at - 25), near.d.at)) ||
          REACH_WORDS.test(x.text.slice(Math.min(near.d.at, lo), Math.max(near.d.end, hi)));
        const toNow = spans.filter((s) => s.b.end >= nowV - 0.01).map((s) => ({ ...s, d: nowV - s.a.start }));
        if (spans.some((s) => fits(near.d, s.d, s.a.yearOnly || s.b.yearOnly)) || (!reach && toNow.some((s) => fits(near.d, s.d, s.a.yearOnly || s.b.yearOnly)))) {
          // The code has the dates; a model read that calls this span wrong is overruled (see runClaimStage).
          verified?.add(`${x.path}\u0000${near.d.raw.toLowerCase()}`);
          continue;
        }
        const s = spans.sort((p, q) => p.d - q.d)[0];
        const yrs = (d: number, yo: boolean) => (yo ? `${Math.round(d)} years by the years given` : fmtYears(d));
        const now1 = toNow.find((t) => t.a === s.a && t.b === s.b);
        out.push({
          s: x.s, path: x.path, sentence: x.text, claim: `${near.d.raw} for ${hits[i].word} to ${hits[j].word}`, kind: "duration", ok: false, span: near.d.raw,
          why: `by the résumé's dates, ${s.a.text} (${s.a.startLabel}) to ${s.b.text} (${s.b.startLabel}) is ${yrs(s.d, s.a.yearOnly || s.b.yearOnly)}` +
            (now1 ? `; the whole career, ${s.a.text} to now (still ${s.b.text}), is ${now1.a.yearOnly ? `${Math.floor(now1.d)} years by the years given` : fmtYears(now1.d)}, and a length beside the stat line should be that one` : ""),
        });
      }
    }
    // Any other length about the person: no longer than the career.
    if (!aboutPerson(comp, x.path, x.text) || (playerLast.length > 2 && x.text.toLowerCase().includes(playerLast))) continue;
    for (const d of ds) {
      if (used.has(d)) continue;
      if (fits(d, career, careerYearOnly)) continue;
      const tol = careerYearOnly ? 1 : 0.25;
      const shortest = /nearly|almost|close to|just under|better part/.test(d.qual) ? d.n - 3 : d.n;
      if (shortest <= career + tol) continue; // shorter than the career: a role's length, a stretch, fine
      out.push({
        s: x.s, path: x.path, sentence: x.text, claim: d.raw, kind: "duration", ok: false, span: d.raw,
        why: `the whole career is ${careerYearOnly ? `${Math.round(career)} years by the years given` : fmtYears(career)} (${rs[0].startLabel} to now)`,
      });
    }
  }
  return out;
}

// ---- Quiz answers turned around -------------------------------------------------

// The table of reversals lives in answer-table.ts: one rule per option, all 40.

const CITES_ANSWER = /\byou (?:say|said|told|answered|picked|chose|claim|insist|describe yourself)\b|\byour (?:answer|quiz|pick)\b|\bself-report\b/i;

// A sentence that cites the answer and then reads the gap ("you say you coach them up, the tape shows replaced") may state
// the opposite after the cite. A reversal inside the cite's own clause ("you say you underestimate yourself") may not.
function readsTheGap(text: string, at: number, len: number): boolean {
  const cites = [...text.matchAll(new RegExp(CITES_ANSWER.source, "gi"))];
  if (!cites.length) return false;
  for (const c of cites) {
    const end = c.index! + c[0].length;
    if (end <= at && !/[,;:.]/.test(text.slice(end, at)) && at - end < 60) return false;
    if (c.index! < at + len && end > at) return false; // the match is itself the cite
  }
  return true;
}

// "they think you love the work": the stance belongs to other people, which is what the answer says.
function othersFrame(text: string, at: number): boolean {
  return /\b(?:they|people|others|everyone|everybody|folks|colleagues|coworkers|assum\w+|expect\w*)\b[^,;.:]*$/i.test(text.slice(Math.max(0, at - 35), at));
}

export function answerClaims(comp: Comp, answers: Partial<QuizAnswers>, sents: ClaimSentence[]): ClaimRecord[] {
  const given = Object.entries(answers).filter(([, v]) => typeof v === "string" && v.trim()) as Array<[string, string]>;
  const out: ClaimRecord[] = [];
  for (const [q, a] of given) {
    const n = Number(q.slice(1));
    const rule = ruleFor(n, a);
    if (!rule) continue;
    const cite = citePattern(rule);
    for (const x of sents) {
      if (!aboutPerson(comp, x.path, x.text) && !/^badges\./.test(x.path)) continue;
      let span: string | null = null;
      // A quoted answer followed by a different stance ("you say you cover for them" when the answer was "coach them up").
      const cm = cite?.exec(x.text);
      if (cm) span = cm[0];
      else {
        for (const re of rule.bad ?? []) {
          const m = re.exec(x.text);
          if (!m) continue;
          // A cite of the answer is the scout reading the gap, unless the reversal itself is the cite.
          if (readsTheGap(x.text, m.index, m[0].length) || othersFrame(x.text, m.index)) continue;
          span = m[0];
          break;
        }
      }
      if (span) out.push({ s: x.s, path: x.path, sentence: x.text, claim: `turns around the quiz answer "${a}"`, kind: "contradicted", ok: false, span, why: `their answer (${QUESTIONS[n - 1]?.section?.toLowerCase() ?? q}) is "${a}"` });
    }
  }
  return out;
}

// ---- Filler -----------------------------------------------------------------------

/** Lines the old backstop used to pad a cut field, and their shapes. */
const FILLER = [
  /\bthe tape speaks for itself\b/i, /\bshows up on the film\b/i, /^on the tape\.?$/i, /\bthe scout (?:liked|has) the film\b/i,
  /\bthe tape is on file\b/i, /\bthe rating comes off the tape\b/i, /\ba deal sized to the tape\b/i, /^tape study$/i,
  /^reads the room\.?$/i, /^hard to find on tape\.?$/i, /\bpick set by where the career started\b/i,
];
// Words a line can be made of and still say nothing about this person.
const GENERIC = new Set(["the", "tape", "film", "scout", "scouts", "rating", "file", "speaks", "itself", "shows", "show", "liked", "likes", "has", "have", "deal", "sized", "career", "started", "pick", "set", "where", "room", "reads", "read", "hard", "find", "study", "on", "up", "of", "for", "to", "is", "it", "a", "an", "and", "in", "by", "from", "off", "comes", "come", "there", "this", "that", "says", "enough", "all", "you", "your", "work", "good", "solid", "real"]);

// Fields that must say something (a label or archetype is short by design).
const SHORT_OK = /(?:\.label|archetype_title|comp_tone|secondary_comp)$/;

export function fillerHits(comp: Comp): Array<{ path: string; text: string; why: string }> {
  const out: Array<{ path: string; text: string; why: string }> = [];
  for (const path of [...prosePaths(comp), ...(comp.season_stats ?? []).map((_, i) => `season_stats.${i}.line`)]) {
    if (out.some((o) => o.path === path)) continue;
    const v = getAt(comp, path);
    if (typeof v !== "string") continue;
    const text = v.trim();
    // "WHY:" with nothing after it, or a field left blank.
    if (!text || /^[A-Z ]{2,}:\s*$/.test(text)) { out.push({ path, text, why: "empty" }); continue; }
    const sents = sentenceSpans(text).map((sp) => text.slice(sp.start, sp.end).trim());
    for (const s of sents) {
      const words = (s.toLowerCase().match(/[a-z0-9'’]+/g) ?? []);
      if (FILLER.some((re) => re.test(s))) { out.push({ path, text: s, why: "a stock filler line" }); break; }
      if (words.length && words.length <= 8 && words.every((w) => GENERIC.has(w))) { out.push({ path, text: s, why: "says nothing about the person" }); break; }
    }
    if (out.some((o) => o.path === path)) continue;
    if (!SHORT_OK.test(path) && !/^season_stats/.test(path) && (text.match(/[A-Za-z0-9'’]+/g) ?? []).length < 2) out.push({ path, text, why: "too short to say anything" });
  }
  return out;
}

// ---- Numbers (round 4, 12/17) -----------------------------------------------------
// Every number the report states about the person must be in the résumé or the quiz answers (same number, digit
// or spelled form), or come straight from them: a difference or ratio of two figures on one résumé line, a count
// of the dated roles, a span from the dates (as durationClaims computes them), a year the person was working.
// Left alone: numbers about the comp player, basketball stats in the comedy, numbers the engine assigns (OVR,
// POT, stat line, contract, draft pick), one/a/single, ordinal words ("first", "third"), clock times, idioms.

const ONES: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const ONE_DIGIT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALE: Record<string, number> = { hundred: 1e2, thousand: 1e3, million: 1e6, billion: 1e9, k: 1e3, m: 1e6, mm: 1e6, b: 1e9, bn: 1e9 };
// "one hundred and twenty" and "a hundred and twenty" are 120; a bare "a hundred" is a figure of speech and is skipped.
const SPELLED = `(?:one(?=\\s+(?:hundred|thousand|million|billion)\\b)|a(?=\\s+(?:hundred|thousand)\\s+(?:and\\s+)?(?:${[...Object.keys(TENS), ...Object.keys(ONES), ...Object.keys(ONE_DIGIT)].join("|")})\\b)|(?:${Object.keys(TENS).join("|")})(?:[- ](?:${Object.keys(ONE_DIGIT).join("|")}))?|${Object.keys(ONES).join("|")}|half a dozen|a dozen|dozen)`;
const QUALIFIER = /(?:about|roughly|around|nearly|almost|close to|more than|over|north of|upwards of|some|approximately|just under|just over|better than|~)\s*$/i;
// A number this close before one of these words is a basketball stat or a rating, not a fact about the person.
const SPORT_AFTER = /^[\s-]*(?:[\w'’-]+\s+){0,2}?(?:points?|pts|rebounds?|boards|assists?|dimes|steals?|blocks?|turnovers?|ppg|rpg|apg|threes|three-pointers?|treys|dunks?|rings?|titles?|championships?|all-stars?|all-star (?:games?|nods|selections)|all-nba|mvps?|triple-doubles?|double-doubles?|games?|playoffs?|finals|jersey|overall|picks?|draft|foot|feet|inches|-foot|fouls?|free throws?|field goals?|percent from|from (?:three|deep|the line|the field)|minutes a (?:night|game)|wins?|losses|seed|ovr|pot|rating|rated|grade|per game)\b/i;
const SPORT_BEFORE = /(?:\bno\.|\bnumber|#|\bwore|\bovr|\brated|\brating|\bpot|\bpick|\bround|\bseed|\bgrade|\bshooting|\bwent|\bscored|\baveraged|\baveraging)\s*$/i;
const IDIOM = /^(?:24\/7|9-to-5|nine-to-five|two-way|one-way|three-point|3-point|two-step|four-letter|catch-22|high-five|first-|second-|20\/20|50\/50|fifty-fifty|100 percent|a hundred percent|one-on-one|1-on-1)/i;
const ORD_WORD = /^-?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|th|st|nd|rd)\b/i;
const CLOCK = /^\s*(?:a\.?m\.?|p\.?m\.?|o'clock|in the morning|at night)/i;

export type NumberToken = { at: number; end: number; raw: string; value: number; year: boolean; decade: boolean; qual: boolean; pct: boolean };

function spelledValue(t: string): number {
  const k = t.toLowerCase().replace(/\s+/g, " ");
  if (k === "one" || k === "a") return 1;
  if (k === "half a dozen") return 6;
  if (k === "a dozen" || k === "dozen") return 12;
  if (ONES[k]) return ONES[k];
  const m = /^(\w+)(?:[- ](\w+))?$/.exec(k);
  if (m && TENS[m[1]]) return TENS[m[1]] + (m[2] ? ONE_DIGIT[m[2]] ?? 0 : 0);
  return NaN;
}

/** Every number in a stretch of text: digits ("129M+", "$2.5 million", "20%", "1,400", "2019", "1990s") and spelled
 *  ("eight-editor", "thirty-five", "a dozen"). One/a/single and ordinal words are not returned. */
export function numberTokens(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  const DIG = /(?<![\w.\/-])\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:(s)\b|\s?(%|percent\b|k\b|m\b|mm\b|b\b|bn\b|million\b|billion\b|thousand\b|hundred\b)|(st|nd|rd|th)\b)?\+?/gi;
  for (const m of text.matchAll(DIG)) {
    const at = m.index!, end = at + m[0].length;
    const after = text.slice(end);
    if (/^[A-Za-z]/.test(after) && !m[3] && !m[4] && !m[5]) continue; // "Q4", "3D", "Web3"-like tokens
    if (/^[\/:]\d/.test(after) || /^-?to-\d/i.test(after)) continue; // 24/7, 9:30, 9-to-5
    if (CLOCK.test(after)) continue;
    let v = Number(m[1].replace(/,/g, "") + (m[2] ? `.${m[2]}` : ""));
    const unit = (m[4] ?? "").toLowerCase();
    if (SCALE[unit] && (unit.length <= 2 || !/^-/.test(after))) v *= SCALE[unit]; // "400K-uniques" is 400,000; "1 million-pageview story" is one story
    const isYear = !m[2] && !unit && !m[5] && !m[1].includes(",") && v >= 1950 && v <= 2039;
    out.push({ at, end, raw: m[0], value: v, year: isYear && !m[3], decade: isYear && !!m[3], qual: QUALIFIER.test(text.slice(0, at)), pct: /^(?:%|percent)/i.test(unit) || /^\s*(?:%|percent(?:age points?)?\b)/i.test(after) });
  }
  const DIGITS = "zero|one|two|three|four|five|six|seven|eight|nine";
  const SP = new RegExp(`\\b(${SPELLED}|one(?=\\s+point\\b)|zero(?=\\s+point\\b))(?:\\s+point\\s+(${DIGITS}))?(?:\\s+(hundred|thousand|million|billion)(?!-)(?:\\s+(?:and\\s+)?(${SPELLED}))?)?\\b`, "gi");
  for (const m of text.matchAll(SP)) {
    const at = m.index!, end = at + m[0].length;
    if (ORD_WORD.test(text.slice(end))) continue; // "twenty-first"
    let v = m[1].toLowerCase() === "zero" ? 0 : spelledValue(m[1]);
    if (!Number.isFinite(v)) continue;
    // "four point one hours" is 4.1.
    if (m[2]) v += ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"].indexOf(m[2].toLowerCase()) / 10;
    // "a million-pageview story" is one story; "three hundred and ten beds" is 310.
    if (m[3]) v = v * SCALE[m[3].toLowerCase()] + (m[4] ? spelledValue(m[4]) || 0 : 0);
    out.push({ at, end, raw: m[0], value: v, year: false, decade: false, qual: QUALIFIER.test(text.slice(0, at)), pct: /^\s*(?:%|percent)/i.test(text.slice(end)) });
  }
  out.sort((a, b) => a.at - b.at);
  // "from twenty-four to fifteen percent": the first figure is a percentage too.
  for (let i = out.length - 2; i >= 0; i--) {
    if (!out[i].pct && out[i + 1].pct && /^\s*(?:to|and|or|-|–|through)\s*$/i.test(text.slice(out[i].end, out[i + 1].at))) out[i].pct = true;
  }
  // "from 24 percent to 15": the second one too (12/17 r5c: the nurse's right "24 percent to 15" was cut on "15").
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].pct && !out[i + 1].pct && !out[i + 1].year && /^\s*(?:to|and|or|-|–|through)\s*$/i.test(text.slice(out[i].end, out[i + 1].at)) && !/^\s*[A-Za-z]/.test(text.slice(out[i + 1].end).replace(/^\s*(?:percent\b|%)/i, "")) ) out[i + 1].pct = true;
  }
  return out;
}

/** The figures the résumé and answers give, plus the ones that follow from a single line of them. */
// What a count is of. A figure must stay attached to the same kind of thing the résumé attaches it to: the résumé's
// "team from 3 to 12" does not support "a dozen employers".
const CATS: Array<[string, RegExp]> = [
  ["employers", /^(?:employers?|companies|company|outlets?|brands?|newsrooms?|organizations?|orgs?|jobs?|stops?|shops?|restaurants?|kitchens?|hospitals?|schools?|districts?|firms?|startups?|places|mastheads?|addresses)$/],
  ["people", /^(?:people|persons?|staff(?:ers)?|writers?|editors?|reporters?|employees?|hires?|nurses?|cooks?|engineers?|managers?|reports|headcount|freelancers?|students?|teachers?|designers?|chefs?|members?|crew|team)$/],
  ["roles", /^(?:roles?|titles?|promotions?|positions?|rungs?)$/],
];
const catOf = (words: string[]): Set<string> => new Set(CATS.filter(([, re]) => words.some((w) => re.test(w))).map(([c]) => c));
const wordsIn = (text: string) => (text.match(/[A-Za-z][A-Za-z'’]*/g) ?? []).map((w) => w.toLowerCase().replace(/['’]s$/, ""));
// The words right after a figure, up to the next comma, semicolon or full stop ("front-of-house of 7, 40 seats": 7 has none).
const wordsAfter = (text: string, n: number) => wordsIn(text.split(/[,;:.!?()]/)[0]).slice(0, n);
const wordsBefore = (text: string, n: number) => wordsIn(text.split(/[,;:.!?()]/).pop() ?? "").slice(-n);

type Occurrence = { value: number; cats: Set<string>; derived?: boolean; pct: boolean };

function supportedNumbers(careerText: string, answers: Partial<QuizAnswers>): { values: number[]; years: Set<number>; occ: Occurrence[]; derived: number[]; literal: number[] } {
  const text = [careerText, ...Object.values(answers).filter((v): v is string => typeof v === "string")].join("\n");
  const values: number[] = [];
  const derived: number[] = [];
  const literal: number[] = [];
  const occ: Occurrence[] = [];
  const years = new Set<number>();
  for (const line of text.split("\n")) {
    const toks = numberTokens(line);
    for (const t of toks) {
      if (t.year) years.add(t.value);
      else {
        values.push(t.value);
        literal.push(t.value);
        occ.push({ value: t.value, pct: t.pct, cats: catOf([...wordsBefore(line.slice(0, t.at), 3), ...wordsAfter(line.slice(t.end), 4)]) });
      }
    }
    // "from 4.1 to 2.9 hours" supports "1.2 hours"; "from 3 to 12" supports "four times" and "nine".
    const mine = occ.slice(occ.length - toks.filter((t) => !t.year).length);
    const plain = mine.filter((o, i) => !toks.filter((t) => !t.year)[i].decade);
    for (let i = 0; i < plain.length; i++) for (let j = i + 1; j < plain.length; j++) {
      const [a, b] = [plain[i].value, plain[j].value];
      const cats = new Set([...plain[i].cats, ...plain[j].cats]);
      // "a kitchen staff of 9 and a front-of-house team of 7" is 16 staff; "from 3 to 12" is "four times" and 300%.
      const same = plain[i].pct === plain[j].pct;
      const d: Array<[number, boolean]> = same ? [[Math.abs(a - b), plain[i].pct], [a + b, plain[i].pct]] : [];
      if (a && b && same && !plain[i].pct) d.push([Math.max(a, b) / Math.min(a, b), false], [Math.round((Math.abs(b - a) / a) * 100), true]);
      derived.push(...d.map(([v]) => v));
      for (const [v, pct] of d) occ.push({ value: v, cats, derived: true, pct });
    }
  }
  values.push(...derived);
  return { values, years, occ, derived, literal };
}

const sig = (v: number) => {
  const s = String(Math.abs(v)).replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
  return Math.max(1, s.length);
};
const roundSig = (v: number, n: number) => (v === 0 ? 0 : Number(v.toPrecision(n)));

/** Does a stated figure match one the résumé gives? Exact; or the résumé's figure rounded to the stated precision
 *  (129M+ as "130 million", 2+ significant digits only); or within 15% when the report hedges ("about", "over"). */
function matches(t: NumberToken, values: number[]): boolean {
  return values.some((r) => {
    if (Math.abs(r - t.value) < 1e-6 * Math.max(1, r)) return true;
    if (sig(t.value) >= 2 && t.value >= 100 && roundSig(r, sig(t.value)) === t.value) return true;
    if (Math.abs(Math.round(r * 10) / 10 - t.value) < 1e-9 && !Number.isInteger(r)) return true; // 1.1999 as 1.2
    if (t.qual && r > 0 && Math.abs(r - t.value) / r <= 0.15) return true;
    return false;
  });
}

/** Engine-assigned numbers (OVR, POT, the stat line, contract, draft slot, the season rows' years). */
function engineNumbers(comp: Comp, noSpan = false): number[] {
  const c0 = comp as Comp & Record<string, unknown>;
  // With no career span from the dates, the model's own seasons number and year rows are not support for the prose
  // ("Twenty-five years on one post" was backed by its own stat line, 12/18).
  const c = noSpan ? { ...c0, stat_line: { ...comp.stat_line, seasons: "" }, season_stats: [] } as typeof c0 : c0;
  const bits = [c.ovr, c.pot, c.stat_line, (c.contract as { value?: unknown; years?: unknown } | undefined)?.value, (c.contract as { years?: unknown } | undefined)?.years, (c.draft as { pick?: unknown } | undefined)?.pick, c.position_era, c.grades,
    ...(c.season_stats ?? []).map((s) => `${s.year} ${s.team}`)];
  return bits.flatMap((b) => numberTokens(typeof b === "string" || typeof b === "number" ? String(b) : JSON.stringify(b ?? "")).map((t) => t.value));
}

/** Split a sentence into clauses, so "Payton did it for over a decade, the same way you run a kitchen" keeps the
 *  player's half apart from the person's. */
function clauses(text: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  const re = /;|:|\s[—–]\s|—|\s--\s|,\s+(?=(?:and|but|while|whereas|just as|the same way|much as|like|where|which|who)\b)|\.\s+/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    out.push({ at: last, text: text.slice(last, m.index!) });
    last = m.index! + m[0].length;
  }
  out.push({ at: last, text: text.slice(last) });
  return out;
}

const YOU = /\b(?:you|your|you've|you're|yours|yourself)\b/i;

/** Code floor for numbers about the person: each must be in (or follow directly from) the résumé or answers. */
export function numberClaims(comp: Comp, careerText: string, answers: Partial<QuizAnswers>, sents: ClaimSentence[], now: Date = new Date()): ClaimRecord[] {
  if (!careerText.trim()) return [];
  const { years, occ, literal } = supportedNumbers(careerText, answers);
  // A percentage matches only a percentage (or a change worked out from two figures); a count only a count.
  const resumeDurations = durations(careerText).map((d) => d.n);
  const kin = (t: NumberToken) => occ.filter((o) => o.pct === t.pct).map((o) => o.value);
  const engine = engineNumbers(comp, careerYears(careerText, now) === null);
  const rs = roles(careerText, now);
  const N = nowParts(now);
  const nowV = N.y + (N.m - 1) / 12;
  const allYears = [...years, ...rs.flatMap((r) => [Math.floor(r.start), Math.floor(r.end)])];
  // Spans the dates give: each role's length, start to start, start to end, any start to now, the whole career.
  const spans: Array<{ d: number; yearOnly: boolean }> = [];
  for (const a of rs) {
    spans.push({ d: a.end - a.start, yearOnly: a.yearOnly }, { d: nowV - a.start, yearOnly: a.yearOnly });
    for (const b of rs) if (b !== a && b.start > a.start) spans.push({ d: b.start - a.start, yearOnly: a.yearOnly || b.yearOnly }, { d: b.end - a.start, yearOnly: a.yearOnly || b.yearOnly });
  }
  // Counts the dated lines give: roles, and distinct employers (with and without the current one / self-employment).
  const orgs = new Set(rs.map((r) => (r.text.includes("|") ? r.text.split("|")[1] : r.text.split(",")[1] ?? "").trim().toLowerCase().replace(/\s*\(.*\)$/, "")).filter(Boolean));
  const selfish = [...orgs].filter((o) => /^self|freelance|independent/.test(o)).length;
  const counts = { roles: [rs.length, rs.length - 1], employers: [orgs.size, orgs.size - 1, orgs.size - selfish, orgs.size - selfish - 1] };
  const playerNames = (comp.player_name ?? "").split(/\s+/).filter((w) => w.length > 2).map((w) => w.toLowerCase().replace(/[^a-z'’-]/g, ""));
  const persons = new Set(personPaths(comp));
  const out: ClaimRecord[] = [];
  for (const x of sents) {
    const lower = x.text.toLowerCase();
    const sentPlayer = playerNames.some((n) => n && new RegExp(`\\b${n}\\b`).test(lower));
    const durs = durations(x.text);
    for (const cl of clauses(x.text)) {
      const cLower = cl.text.toLowerCase();
      // In the person's own fields the player is named when he comes up ("his own answer" there is the person);
      // in the full report and the why, a he/she clause with no "you" is the player's.
      const player = playerNames.some((n) => n && new RegExp(`\\b${n}\\b`).test(cLower))
        || (!persons.has(x.path) && /\b(?:he|his|him|she|her|hers)\b/i.test(cl.text) && !YOU.test(cl.text)) || /\bboth\b/i.test(cl.text);
      if (player) continue;
      const aboutPerson = persons.has(x.path) ? true : x.path === "full_report" ? !sentPlayer || YOU.test(cl.text) : YOU.test(cl.text);
      if (!aboutPerson) continue;
      for (const t of numberTokens(cl.text)) {
        const at = cl.at + t.at, end = cl.at + t.end;
        const before = x.text.slice(0, at), after = x.text.slice(end);
        if (t.value === 1 || t.value === 0) continue;
        if (IDIOM.test(x.text.slice(at))) continue;
        if (SPORT_AFTER.test(after) || SPORT_BEFORE.test(before)) continue;
        // An age ("dishwasher at 18") needs the résumé to say it.
        if (/\b(?:at|by|age|aged|turned|turning)\s*$/i.test(before) && t.value >= 14 && t.value <= 90 && !/^\s*(?:%|percent|[A-Za-z]*\s*(?:people|staff|beds|seats|covers|stories|writers|editors))/i.test(after)) {
          if (literal.includes(t.value)) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: `age ${t.raw}`, kind: "count", ok: false, span: t.raw, why: `the résumé gives no age; ${t.raw} reads as one` });
          continue;
        }
        // Lengths of time in years go by the dates.
        // "7 seasons as owner" is a length in years too.
        // "Thirteen years in total, nine of them at Roosevelt": "nine of them" after a length in years is years too
        // (12/17 r5c teacher: a right line was cut on "nine").
        const ofThem = /^\s+of\s+(?:them|those)\b/i.test(after) && /\b(?:years?|seasons?|decades?)\b[^.;]{0,30}$/i.test(x.text.slice(0, at));
        const season = /^[\s-]+seasons?\b/i.test(after) || ofThem ? { at, end, raw: `${t.raw} ${ofThem ? "years" : "seasons"}`, n: t.value, qual: t.qual ? "about" : "" }
          : /^[\s-]+months?\b/i.test(after) && t.value >= 6 && !matches(t, kin(t)) ? { at, end, raw: `${t.raw} months`, n: t.value / 12, qual: "about" } : undefined;
        const dur = durs.find((d) => d.at <= at && d.end >= end) ?? season;
        if (dur) {
          if (dur.n <= 1 || engine.includes(dur.n) || resumeDurations.some((n) => Math.abs(n - dur.n) < 0.01) || spans.some((s) => fits(dur, s.d, s.yearOnly))) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: dur.raw, kind: "duration", ok: false, span: dur.raw, why: `no span on the résumé's dates comes to ${dur.raw} (the whole career is ${fmtYears(nowV - (rs[0]?.start ?? nowV))})` });
          continue;
        }
        if (engine.includes(t.value)) continue;
        if (t.year) {
          const since = /\b(?:since|from|starting in|as of|back in|in)\s*$/i.test(before);
          const inRole = rs.some((r) => t.value > Math.floor(r.start) && t.value < Math.floor(r.end));
          if (years.has(t.value) || t.value === N.y || allYears.includes(t.value) || (inRole && !/\bsince\s*$/i.test(before))) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: t.raw, kind: "duration", ok: false, span: since ? `${before.match(/(\S+\s*)$/)?.[1] ?? ""}${t.raw}`.trim() : t.raw, why: `${t.value} is not a year on the résumé` });
          continue;
        }
        if (t.decade) {
          if (allYears.some((y) => Math.floor(y / 10) * 10 === t.value)) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: t.raw, kind: "duration", ok: false, span: t.raw, why: `the résumé has no year in the ${t.raw}` });
          continue;
        }
        const cats = t.pct ? new Set<string>() : catOf(wordsAfter(after.replace(/^[\s-]+/, ""), 2));
        const counted = (cats.has("employers") && counts.employers.includes(t.value)) || ((cats.has("roles") || cats.has("employers")) && counts.roles.includes(t.value));
        if (counted) continue;
        if (matches(t, kin(t))) {
          // Same number, but is it a count of the same kind of thing? "six outlets" needs six employers, not six
          // channels; "a dozen employers" is not the résumé's team of 12.
          const same = occ.filter((o) => o.pct === t.pct && matches(t, [o.value]));
          const attached = !cats.size || same.some((o) => [...cats].some((c) => o.cats.has(c)));
          if (attached) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: `${t.raw} ${[...cats][0]}`, kind: "count", ok: false, span: `${t.raw}${after.match(/^[\s-]+[A-Za-z'’]+/)?.[0] ?? ""}`, why: `the résumé's ${t.raw} is a count of something else, not ${[...cats].join("/")}` });
          continue;
        }
        out.push({ s: x.s, path: x.path, sentence: x.text, claim: t.raw, kind: "count", ok: false, span: t.raw, why: `the résumé and answers give no ${t.raw} (use only their own figures, or drop the number)` });
      }
    }
  }
  return out;
}


// ---- Duties the résumé doesn't give --------------------------------------------------

// Verbs of teaching or training others, and the roots in the résumé or answers that would back them.
const TEACHING = /(?<![-\w])(?:taught|teach(?:es|ing)?|trained|trains|training|mentored|mentors?|mentoring|onboard(?:ed|s|ing)?|showed (?:the )?(?:new|young|junior) \w+)\s+(?:(?:the|new|young|junior|every|other|all|incoming|rookie|green|first-year|your|his|her|their)\s+){0,2}(?!(?:eye|ear|hands?|mind|nose|it|that|this|what|how|on|for|to)\b)[\w-]+/i;
const TEACH_SUPPORT = /\b(?:teach\w*|taught|instruct\w*|educat\w*|tutor\w*|train\w*|mentor\w*|onboard\w*|orient\w*)\b/i;
const CUSTOMERS = /\b(?:customers?|clients?)\b/i;
const CUSTOMER_SUPPORT = /\b(?:customers?|clients?|guests?|patients?|patrons?|buyers?|homeowners?|riders?|passengers?|shoppers?|callers?)\b/i;

/** Code floor for duties and scenes the résumé and answers never give: teaching or training others, and dealing
 *  with customers or clients, stated about the person. Soft reads stay; a verb with no root of it anywhere in
 *  the résumé or answers is an invented duty ("taught new aides and RNs", "Including The Customer", 12/18). */
export function dutyClaims(comp: Comp, careerText: string, answers: Partial<QuizAnswers>, sents: ClaimSentence[]): ClaimRecord[] {
  const source = [careerText, ...Object.values(answers).filter((v): v is string => typeof v === "string")].join("\n");
  const taught = TEACH_SUPPORT.test(source);
  const served = CUSTOMER_SUPPORT.test(source);
  const out: ClaimRecord[] = [];
  for (const x of sents) {
    if (!aboutPerson(comp, x.path, x.text)) continue;
    const t = !taught ? TEACHING.exec(x.text) : null;
    if (t) out.push({ s: x.s, path: x.path, sentence: x.text, claim: `${t[0]} (teaching or training others)`, kind: "duty", ok: false, span: t[0], why: "the résumé and answers never say they taught or trained anyone" });
    const c = !served ? CUSTOMERS.exec(x.text) : null;
    if (c) out.push({ s: x.s, path: x.path, sentence: x.text, claim: `${c[0]} (dealing with customers)`, kind: "duty", ok: false, span: c[0], why: "the résumé and answers never mention customers or clients" });
  }
  return out;
}
