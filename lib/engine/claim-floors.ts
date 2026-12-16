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
    for (let i = 0; i < hits.length; i++) {
      for (let j = i + 1; j < hits.length; j++) {
        const between = x.text.slice(hits[i].end, hits[j].at);
        if (!/^(?:['’]s)?\s+(?:[\w'’&-]+\s+){0,3}to\s+(?:[\w'’&-]+\s+){0,2}$/i.test(between)) continue;
        const spans: Array<{ d: number; a: Role; b: Role }> = [];
        for (const a of hits[i].roles) for (const b of hits[j].roles) if (b.start > a.start + 0.01) spans.push({ d: b.start - a.start, a, b });
        if (!spans.length) continue;
        const lo = hits[i].at, hi = hits[j].end;
        const near = ds
          .map((d) => ({ d, gap: d.end <= lo ? lo - d.end : d.at >= hi ? d.at - hi : 0 }))
          .filter((z) => z.gap <= 70)
          .sort((p, q) => p.gap - q.gap)[0];
        if (!near || used.has(near.d)) continue;
        used.add(near.d);
        if (spans.some((s) => fits(near.d, s.d, s.a.yearOnly || s.b.yearOnly))) {
          // The code has the dates; a model read that calls this span wrong is overruled (see runClaimStage).
          verified?.add(`${x.path}\u0000${near.d.raw.toLowerCase()}`);
          continue;
        }
        const s = spans.sort((p, q) => p.d - q.d)[0];
        out.push({
          s: x.s, path: x.path, sentence: x.text, claim: `${near.d.raw} for ${hits[i].word} to ${hits[j].word}`, kind: "duration", ok: false, span: near.d.raw,
          why: `by the résumé's dates, ${s.a.text} (${s.a.startLabel}) to ${s.b.text} (${s.b.startLabel}) is ${s.a.yearOnly || s.b.yearOnly ? `${Math.round(s.d)} years by the years given` : fmtYears(s.d)}`,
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

// For each answer with a fixed wording: statements that reverse it. Only sentences about the person count,
// and a sentence that cites the answer itself ("you say you coach them up, the tape...") is the scout
// reading the gap, which the product allows.
const REVERSALS: Array<{ answer: RegExp; bad: RegExp[] }> = [
  {
    answer: /coach them up/i,
    bad: [
      /\b(?:rather than|instead of|not|never|without|over|n[o']t)\s+(?:\w+\s+){0,2}?coach(?:ing|ed|es)?\b/i,
      /\breplac\w*\b[^.]{0,40}\b(?:rather than|instead of)\b/i,
      /\b(?:cuts?|fires?|replaces?|swaps? out|trades? away|benches)\s+(?:the\s+)?(?:weak|struggling|slow|underperform\w*)\b/i,
      /\bnever coach/i,
    ],
  },
  {
    answer: /say it to their face/i,
    bad: [/\b(?:avoids?|ducks?|dodges?|skips?)\s+(?:the\s+)?(?:conflict|confrontation|hard conversations?)\b/i, /\bgo(?:es)? over (?:their|people'?s|someone'?s) heads?\b/i, /\bquietly cover/i],
  },
  {
    answer: /go over their head/i,
    bad: [/\bsays? it to (?:their|the|your|his|her) face\b/i, /\bnever go(?:es)? over\b/i],
  },
  {
    answer: /quietly cover it/i,
    bad: [/\bsays? it to (?:their|the) face\b/i, /\bconfronts? (?:them|people|it) (?:head-on|directly)\b/i],
  },
  {
    answer: /stay out of it/i,
    bad: [/\bsteps? in\b/i, /\bcoach(?:es|ed)? (?:them|people) up\b/i, /\bsays? it to (?:their|the) face\b/i],
  },
  {
    // "They think I love this, I'm just good at it": she does not say she loves it.
    answer: /think I love this/i,
    bad: [/\b(?:says?|claims?|insists?)\s+(?:she|he|you|they)\s+loves?\b/i, /\byou love (?:the|this|it|your)\b/i],
  },
  {
    // "They think I run more than I do": others think it; the person does not claim it.
    answer: /think I run more than I do/i,
    bad: [/\byou (?:say|claim|think|insist|believe)\s+you run (?:more|the whole|everything)\b/i, /\bself-report says you run more\b/i],
  },
  {
    // "They think I have a plan, I'm improvising": the person says improvising; others see a plan.
    answer: /think I have a plan, I'm improvising/i,
    bad: [/\bcalls? (?:it|the \w+) a plan\b/i, /\byou (?:describe|call|frame|pitch|sell)\b[^.]{0,40}\bas a plan\b/i, /\byou (?:say|claim|insist)\b[^.]{0,20}\b(?:planned|a plan|the plan)\b/i, /\bself-image\b[^.]{0,30}\b(?:strategist|planner)\b/i, /\byour confidence says you planned\b/i],
  },
  {
    answer: /think I'm chill, I'm keeping score/i,
    bad: [/\byou (?:say|claim|insist)\s+you(?:'re| are) chill\b/i],
  },
];

const CITES_ANSWER = /\byou (?:say|said|told|answered|picked|chose|claim|insist|describe yourself)\b|\byour (?:answer|quiz|pick)\b|\bself-report\b/i;

export function answerClaims(comp: Comp, answers: Partial<QuizAnswers>, sents: ClaimSentence[]): ClaimRecord[] {
  const given = Object.entries(answers).filter(([, v]) => typeof v === "string" && v.trim()) as Array<[string, string]>;
  const out: ClaimRecord[] = [];
  for (const [q, a] of given) {
    for (const r of REVERSALS.filter((x) => x.answer.test(a))) {
      for (const x of sents) {
        if (!aboutPerson(comp, x.path, x.text) && !/^badges\./.test(x.path)) continue;
        for (const re of r.bad) {
          const m = re.exec(x.text);
          if (!m) continue;
          // A cite of the answer is the scout reading the gap, unless the reversal itself is the cite.
          if (CITES_ANSWER.test(x.text) && !/\byou (?:say|claim|describe|call|frame|insist)/i.test(m[0])) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: `turns around the quiz answer "${a}"`, kind: "contradicted", ok: false, span: m[0], why: `their answer (${QUESTIONS[Number(q.slice(1)) - 1]?.section?.toLowerCase() ?? q}) is "${a}"` });
          break;
        }
      }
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
