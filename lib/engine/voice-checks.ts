// =============================================================================
// Voice checks (voice-rules branch). VOICE AND JOKES rules that models still
// break are checked in code after parseComp, with one cheap repair:
//   pronoun:    he/she/him/her/his/hers/himself/herself in a field that
//               describes only the person, when the résumé states no pronouns.
//   isnt-shape: a not/isn't/wasn't clause followed by that's/it's/it is/you're
//               in the next clause or sentence ("That's not X, that's Y").
//   count:      a number before employers/jobs/outlets/stops/places/teams/titles
//               ("six outlets", "eleven stops") in any prose field. stat_line is
//               not prose, so its counts stand.
//   crutch:     the ", which is the most..." / ", which is exactly what..." tag,
//               more than once per report (the first one stays).
//   copy:       six or more words in a row shared with the worked examples; or,
//               when the picked player is one a worked example uses (Billups,
//               Nick Young, Collison), the whole screenshot_line, sent to the
//               repair with that example's line to stay away from.
//   banned:     the prompt's slop list, references/banned-phrases.md's hard bans
//               and the scaffolding phrases ("the part worth saying out loud").
//   theme:      the same joke or image in more than two fields (a theme word
//               family, or a three-word phrase once names and stopwords are set
//               aside). The screenshot_line and the best one other keep it.
// pronoun also catches any gendered noun for the person ("a man", "the guy", "a man who says he is"), mixed fields included.
// call-shape: "You call it X. The record calls it Y." and variants, every prose field.
// runVoiceRepair() finds them, sends only the offending passages to a model the
// caller supplies (one call, never a loop), splices the rewrites back in and
// checks again. Whatever the repair leaves behind is reported, not retried.
// Nothing here calls the network; the route or a test harness owns the client.
// =============================================================================

import type { Comp } from "@/lib/types";
import { FEW_SHOT_EXAMPLES } from "./system-prompt";
import { careerYears, numberWord, statusForOvr, descriptorTierClash, draftSlot, draftNoteClash } from "./report-facts";

export type VoiceProblem = "pronoun" | "isnt-shape" | "count" | "crutch" | "copy" | "theme" | "banned" | "pair" | "call-shape" | "years" | "tier" | "slot" | "claim";

/** One passage to rewrite: a sentence (or two, for the two-sentence shape)
 *  inside the field at `path` ("card_summary", "badges.1.earned_by", ...).
 *  `notes` says what to avoid (the repeated theme, the copied words). */
export type RepairItem = { id: string; path: string; problems: VoiceProblem[]; text: string; notes?: string[] };

export type VoiceRepairResult = {
  comp: Comp;
  found: RepairItem[];
  applied: string[]; // ids whose rewrite was spliced in
  rewrites: Record<string, string>; // id -> the passage as rewritten
  remaining: RepairItem[]; // what the checks still find after the repair
  rejected: string[]; // ids whose rewrite was thrown out (a fact not in the résumé or report, or half a badge pair); the original text stays
  called: boolean; // false when there was nothing to fix
};

// Fields that describe only the person, never the player.
export function personPaths(c: Comp): string[] {
  return [
    "screenshot_line", "card_summary", "ovr_rationale", "archetype_title", "front_office_fit",
    ...c.badges.flatMap((_, i) => [`badges.${i}.label`, `badges.${i}.earned_by`]),
    ...c.strengths.map((_, i) => `strengths.${i}`),
    ...c.weaknesses.map((_, i) => `weaknesses.${i}`),
    ...c.season_stats.map((_, i) => `season_stats.${i}.line`),
    "contract.descriptor", "draft.note",
  ];
}

// Every prose field (stat_line is a stat block, not prose).
export function prosePaths(c: Comp): string[] {
  return [...personPaths(c), "full_report", "why_this_player", "secondary_comp", "comp_tone"];
}

export function getAt(obj: unknown, path: string): unknown {
  return path.split(".").reduce<any>((o, k) => (o == null ? undefined : o[k]), obj);
}

export function setAt(obj: unknown, path: string, value: string): void {
  const keys = path.split(".");
  const last = keys.pop()!;
  const parent = keys.reduce<any>((o, k) => o[k], obj);
  parent[last] = value;
}

// ---- Sentences and fields -----------------------------------------------------

/** Sentence spans (exact offsets, so a passage is always a substring of the field). */
const ABBREV = /(?:^|[\s(“"])(?:St|Ste|Dr|Mr|Mrs|Ms|Jr|Sr|Mt|Ft|Inc|Co|Corp|Ltd|vs|Gov|Sen|Rep|Gen|Lt|Col|Capt|Prof|Ave|Blvd|Dept|Univ|[A-Z])$|\.[A-Z]$/;
export function sentenceSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const boundary = /[.!?]["”’)]?(?=\s+["“‘(]?[A-Z0-9])/g;
  let start = 0;
  for (let m = boundary.exec(text); m; m = boundary.exec(text)) {
    // Not after an abbreviation or an initial: "St. Brendan", "Dr. Ruiz", "U.S. Open", "No. 1" (12/17 r5c: the
    // nurse's screenshot shipped "...Director of Patient Operations at St." and the card began "Brendan, with").
    if (m[0][0] === "." && (ABBREV.test(text.slice(Math.max(0, m.index - 6), m.index)) || (/\bNo$/.test(text.slice(0, m.index)) && /^\s+\d/.test(text.slice(m.index + 1))))) continue;
    const end = m.index + m[0].length;
    spans.push({ start, end });
    start = end;
    while (start < text.length && /\s/.test(text[start])) start++;
  }
  if (start < text.length) spans.push({ start, end: text.length });
  return spans;
}

/** A sentence and the field it counts toward for the theme cap: each full_report
 *  paragraph is its own field, and the badges and weaknesses are one field each. */
type Sentence = { path: string; unit: string; start: number; end: number; text: string };

function unitOf(path: string, text: string, start: number): string {
  if (path === "full_report") {
    const sep = /\n\s*\n/.test(text) ? /\n\s*\n/g : /\n/g;
    const before = text.slice(0, start).match(sep)?.length ?? 0;
    return `full_report ¶${before + 1}`;
  }
  const head = path.split(".")[0];
  return ["badges", "weaknesses", "strengths", "season_stats"].includes(head) ? head : path;
}

function sentencesOf(comp: Comp): Sentence[] {
  const out: Sentence[] = [];
  for (const path of prosePaths(comp)) {
    const text = getAt(comp, path);
    if (typeof text !== "string" || !text.trim()) continue;
    for (const s of sentenceSpans(text)) {
      out.push({ path, unit: unitOf(path, text, s.start), ...s, text: text.slice(s.start, s.end) });
    }
  }
  return out;
}

// The fields the theme cap counts, best first: when a theme is over the cap,
// the screenshot_line keeps it, plus the first other field in this order.
const THEME_UNITS = ["screenshot_line", "full_report", "card_summary", "badges", "weaknesses", "front_office_fit", "contract.descriptor", "ovr_rationale"];
const isThemeUnit = (u: string) => THEME_UNITS.includes(u.startsWith("full_report") ? "full_report" : u);
function rank(unit: string): number {
  if (unit.startsWith("full_report ¶")) return 1 + Number(unit.slice(13)) / 100;
  const i = THEME_UNITS.indexOf(unit);
  return i === -1 ? 100 : i;
}

// ---- Words ------------------------------------------------------------------

const STOPWORDS = new Set(
  ("a an the and or but nor so yet for of in on at to from by with without into onto over under about as than then that this these those " +
    "there here it its is are was were be been being am do does did done have has had having you your yours yourself i me my we us our " +
    "they them their he him his she her who whom whose which what when where why how all any both each every few more most other some such " +
    "no not only own same very can could will would shall should may might must just also even still ever never again once up down out off " +
    "if because while until after before since during through between against s t too much many like get got gets make made makes way thing " +
    "things whole enough long anyone anything everyone someone something nothing nobody else around back almost already really quite well " +
    "one now later ago re ve ll d m let lets").split(" "),
);

const words = (s: string): string[] =>
  (s.toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? []).map((w) => w.replace(/'(?:s|re|ve|ll|d|m|t)$/, ""));

/** Proper nouns: words capitalized mid-sentence in sentence-case fields (labels
 *  and the archetype title are Title Case, so they don't count), plus all-caps. */
function namesIn(sents: Sentence[], comp: Comp): Set<string> {
  const names = new Set(words(`${comp.player_name}`));
  for (const s of sents) {
    if (s.path === "archetype_title" || /^badges\.\d+\.label$/.test(s.path)) continue;
    const toks = s.text.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
    toks.forEach((t, i) => {
      if ((i > 0 && /^[A-Z]/.test(t)) || /^[A-Z]{2,}$/.test(t)) words(t).forEach((w) => names.add(w));
    });
  }
  return names;
}

// ---- The checks ---------------------------------------------------------------

/** Pronouns written on the page, e.g. "(He/Him)" on a LinkedIn PDF or "Pronouns: she/her". */
const STATED = /\b(?:he|she|they)\s*\/\s*(?:him|her|them|his|hers|they|theirs)\b|\bpronouns?\s*[:(]/i;
export const statesPronouns = (careerText: string): boolean => STATED.test(careerText);

const GENDER_NOUN = String.raw`(?:man|woman|guy|gal|lady|dude|gentleman|boy|girl|lad|bloke)`;
// A gendered noun for the person, with up to two words between ("a quiet man", "the one guy").
const GENDER_PHRASE = new RegExp(String.raw`\b(?:a|an|the|this|that|one|some|any|another|every|each|such a)\s+(?:[\w'’-]+\s+){0,2}?${GENDER_NOUN}\b`, "i");
const PRONOUN_WORD = /\b(?:he|she|him|her|his|hers|himself|herself)\b/i;
const PRONOUN = new RegExp(`${PRONOUN_WORD.source}|${GENDER_PHRASE.source}`, "i");
// In the fields that mix the person and the player, a gendered noun is the person's only with "you" in the sentence, and a pronoun only when
// it follows a "who says/claims" or reflexive, e.g. "a man who says he is", "calls himself".
const PERSON_PRONOUN_CUE = /\bwho\s+(?:says?|said|claims?|claimed|calls?|thinks?|thought|insists?|swears?|tells?|told|believes?|knows?|admits?|promises?)\s+(?:\w+\s+)?(?:he|she)\b|\b(?:himself|herself)\b/i;
const MIXED_PATHS = new Set(["full_report", "why_this_player", "secondary_comp", "comp_tone"]);

// "You call it X. The record calls it Y." and its close variants.
const CALL_SHAPE = /\byou(?:['’]d|['’]ll|\s+(?:would|might|could|will|may))?\s+(?:still\s+)?call\s+(?:it|this|that)\b|\bthe\s+[a-z]+(?:\s+[a-z]+)?\s+(?:calls?|would\s+call|will\s+call)\s+(?:it|this|that)\b/i;

// The prompt's slop list, references/banned-phrases.md's hard bans, and the
// prompt's own scaffolding phrases. Word forms count (unlocks, unlocked).
const BANNED: Array<[string, RegExp]> = [
  ...["delve", "unlock", "empower", "leverage", "elevate", "navigate", "foster", "harness", "streamline", "supercharge", "reimagine", "disrupt"].map(
    (w): [string, RegExp] => [w, new RegExp(`\\b${w}(?:s|d|ed|ing|e|es)?\\b`, "i")],
  ),
  ...["dive deep", "diving deep", "dove deep", "seamless", "seamlessly", "robust", "game-changing", "game changing", "thought leader", "move the needle", "north star", "transformative",
    "tapestry", "holistic", "value proposition", "journey", "ecosystem", "future-proof", "best-in-class", "cutting-edge", "powerful tool", "scale your", "excited to share",
    "humbled", "thrilled to announce", "in today's fast-paced world", "at the end of the day", "self-image gap", "the part worth saying out loud",
    "the thing nobody says out loud", "the part nobody says", "which brings us to the gap"].map((w): [string, RegExp] => [w, new RegExp(`\\b${w.replace(/[-' ]/g, "[-'’ ]")}\\b`, "i")]),
];
const bannedIn = (text: string): string[] =>
  BANNED.filter(([, re]) => re.test(text.replace(/[’]/g, "'"))).map(([w]) => w);
// The affirming clause, including the was/were and he/she/they forms of the same move.
const AFFIRM = String.raw`(?:that['’]s|that is|that was|it['’]s|it is|it was|this is|you['’]re|you are|you were|he['’]s|he is|she['’]s|she is|they['’]re|they are)\b`;
// Only a negated "to be" (is not, isn't, that's not, you were not...): the shape denies
// what something IS. A plain "could not" or "do not" followed by "That is..." is not it.
const NEG = String.raw`(?:\b(?:is|was|are|were|am)\s+not\b|\b(?:isn|wasn|aren|weren)['’]t\b|['’](?:s|re)\s+not\b)`;
// "isn't X, it's Y" in one sentence (comma, semicolon, colon or dash between the clauses).
const SAME_SENTENCE = new RegExp(`${NEG}[^.!?]*?[,;:—–]\\s*(?:but\\s+)?${AFFIRM}`, "i");
const HAS_NEG = new RegExp(NEG, "i");
// "It isn't X. It's Y." across two sentences.
const OPENS_AFFIRM = new RegExp(`^["“‘(]?${AFFIRM}`, "i");

// A number, then up to two words, then a kind of stop, then the end of the phrase
// ("six outlets", "eleven stops in", "seven different jobs,"). The noun has to end
// the phrase, so "thirty team guides" or "three title changes" don't count.
const NUMBER = String.raw`\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|dozen`;
const STOP_NOUN = String.raw`employers?|jobs?|outlets?|stops?|compan(?:y|ies)|places?|teams?|franchises?|titles?|roles?|positions?|gigs?|brands?|newsrooms?|networks?|publications?|organi[sz]ations?|startups?|shops?|firms?|agenc(?:y|ies)|schools?|districts?|hospitals?|uniforms?|jerseys?|logos?|cit(?:y|ies)`;
// The words between can't be stopwords, spans of time, team sizes or trophies ("five years of uniforms",
// "a three-person team", "six regional titles" and "eight video franchises" are the person's own numbers).
const BETWEEN = String.raw`(?:[\s-]+(?!(?:${[...STOPWORDS].join("|")}|years?|months?|seasons?|weeks?|days?|person|people|member|staff|video|podcast|content|regional|state|national|league|conference|division|championship)\b)[a-z][\w'’]*){0,2}?`;
const COUNT = new RegExp(
  String.raw`(?<![\w'’-])(${NUMBER})${BETWEEN}[\s-]+(?:${STOP_NOUN})\b(?=\s*$|\s*[^\w\s'’-]|\s+(?:${[...STOPWORDS].join("|")}|later|ago|deep|running|straight|apart|removed|total|combined)\b)`,
  "gi",
);
// "the one role nobody can promote you out of" is not a count.
const NOT_A_COUNT_ONE = /\b(?:the|this|that|any|every|each|no|which|only)\s+$/i;

function counts(sentence: string): string[] {
  const out: string[] = [];
  for (const m of sentence.matchAll(COUNT)) {
    if (m[1].toLowerCase() === "one" && NOT_A_COUNT_ONE.test(sentence.slice(0, m.index))) continue;
    out.push(m[0]);
  }
  return out;
}


// Career length stated as a number that is not the résumé's. Only a count of
// years/seasons in a sentence that talks about the career as a whole, and only
// near the real number (a distant one is a different claim: "2 years at ESPN").
const NUM_WORD_TO_N: Record<string, number> = Object.fromEntries(Array.from({ length: 41 }, (_, n) => [numberWord(n), n]).filter(([w]) => /^[a-z]+$/.test(w as string)));
const CAREER_YEARS = /\b(\d{1,2}|[a-z]+)[\s-]+(?:years?|seasons?)\b/gi;
const WHOLE_CAREER = /\b(?:career|experience|veteran|in the (?:business|industry|game|league|field)|total|tenure|all told)\b/i;
export function wrongCareerLength(sentence: string, years: number): string[] {
  if (!WHOLE_CAREER.test(sentence)) return [];
  const out: string[] = [];
  for (const m of sentence.matchAll(CAREER_YEARS)) {
    const raw = m[1].toLowerCase();
    const n = /^\d+$/.test(raw) ? Number(raw) : NUM_WORD_TO_N[raw];
    if (n === undefined || n === years) continue;
    if (n >= years - 5 && n <= years + 2) out.push(m[0]);
  }
  return out;
}

// The tag closer: ", which is the most...", ", which is exactly what...", ", which is what...".
const CRUTCH = /,\s+which\s+(?:is|was|might be|may be|could be|would be|is probably|is basically|is somehow|is also|is just)\s+(?:exactly|precisely|what|the\s+(?:most|least|only|single|best|worst|first|(?!(?:rest|interest|honest|request|forest|contest|protest|harvest|modest|guest|test|west|chest|quest|nest)\b)[a-z]+est))\b/gi;

// Theme word families common to career comedy. A family in more than two fields is one joke told too often.
const THEMES: Array<[string, RegExp]> = [
  ["leaving", /(?<!never )\bleav(?:e|es|ing)\b|\bleft (?:before|after|for|when|once|the|a|an|it|them|every|each)\b|\bwalk(?:s|ed|ing)? (?:out|away)\b|\bmov(?:e|es|ed|ing) on\b|\bexit(?:s|ed|ing)?\b|\bdepart(?:s|ed|ing|ures?)?\b|\bquit(?:s|ting)?\b|\bresign\w*|\bnext (?:stop|job|gig|logo|building|chapter|move)\b|\bgone (?:before|by)\b|\bout the door\b|\blinkedin\b|\bweeks['’]? notice\b|\bpack(?:s|ed|ing)? up\b|\bnew logo\b|\bstep(?:s|ped|ping)? aside\b|\bway out\b|\bshown the door\b|\bmoving van\b/i],
  ["staying", /\bstay(?:s|ed|ing)?\b(?!\s+(?:level|calm|cool|quiet|sharp|focused|great|good|ahead|humble|hungry|composed|steady|curious|relevant|awake))|\bnever (?:left|leaves|leaving|moved|moves|transferred|been traded)\b|\bsame (?:building|company|employer|district|school|classroom|hospital|unit|desk|seat|office|place|franchise|team|shop|firm|organi[sz]ation)\b|\blifers?\b|\bfree agen(?:cy|t)\b|\btrade (?:rumou?rs?|requests?)\b|\bloyal(?:ty)?\b|\bwithout (?:ever )?(?:leaving|moving|a trade)\b|\btenure\b/i],
  ["build-then-hand-off", /\bhand(?:s|ed|ing)? (?:it |them |the \w+ )?(?:off|over)\b|\bhand(?:s|ed|ing)? (?:it|them) to\b|\bhand-?offs?\b|\bpass(?:es|ed|ing)? (?:it|them) (?:on|off|along)\b|\bsome(?:body|one) else\b|\bthe next (?:person|editor|hire|guy|regime|owner|coach)\b|\bfrom (?:zero|scratch|nothing)\b|\bground up\b|\bsunset(?:s|ted|ting)?\b|\bexpansion (?:team|franchise)\b/i],
  ["titles and promotions", /\bpromot\w*|(?<!(?:regional|state|national|league|conference|division|world|championship) )\btitles?\b|\btitled\b|\bbusiness cards?\b|\borg chart\b|\bladder\b|\bcorner office\b|\bnameplate\b|\b(?:manager|management|principal|leadership) track\b/i],
  ["assists", /\bassists?\b|\bset(?:s|ting)? up (?:\w+ ){0,3}?(?:shots?|scorers?|buckets?|baskets?)\b|\b(?:takes?|took|taking) the (?:last |big |final |open )?shot\b|\bwhoever (?:takes|scores|shoots|gets the)\b|\bscreens? for\b|\bsetting screens\b|\bbylines?\b|\bother (?:people|guys|players|writers)(?:['’]s)? (?:score|scoring|shots?|buckets?)\b|\bshots go in\b/i],
  ["keeping score", /\bkeep(?:s|ing)? (?:the )?score\b|\bkept score\b|\bscorekeep\w*|\bscorecards?\b|\btally\b|\breceipts\b|\bgrudges?\b/i],
];

/** Content words of a sentence, names and stopwords set aside, as three-word phrases. */
function phrases(text: string, names: Set<string>): string[] {
  const w = words(text).filter((x) => !STOPWORDS.has(x) && !names.has(x) && !/^\d+$/.test(x));
  const out: string[] = [];
  for (let i = 0; i + 2 < w.length; i++) out.push(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}

type Hit = { path: string; start: number; end: number; problem: VoiceProblem; note?: string };

function themeHits(sents: Sentence[], names: Set<string>): Hit[] {
  const pool = sents.filter((s) => isThemeUnit(s.unit));
  const groups: Array<{ label: string; sents: Sentence[] }> = THEMES.map(([name, re]) => ({
    label: `the ${name} joke`,
    sents: pool.filter((s) => re.test(s.text)),
  }));
  const byPhrase = new Map<string, Sentence[]>();
  for (const s of pool) for (const p of new Set(phrases(s.text, names))) byPhrase.set(p, [...(byPhrase.get(p) ?? []), s]);
  const seen = new Set<string>();
  for (const [p, ss] of byPhrase) {
    const key = ss.map((s) => `${s.path}@${s.start}`).join("|");
    if (seen.has(key)) continue; // a longer repeated run: one group, not one per three words
    seen.add(key);
    groups.push({ label: `the phrase "${p}"`, sents: ss });
  }
  const hits: Hit[] = [];
  for (const g of groups) {
    const units = [...new Set(g.sents.map((s) => s.unit))].sort((a, b) => rank(a) - rank(b));
    if (units.length <= 2) continue;
    const keep = units.includes("screenshot_line") ? ["screenshot_line", units.find((u) => u !== "screenshot_line")!] : units.slice(0, 2);
    const note = `${g.label} is already in the ${keep.join(" and the ")}; start from a different résumé fact`;
    for (const s of g.sents) if (!keep.includes(s.unit)) hits.push({ path: s.path, start: s.start, end: s.end, problem: "theme", note });
  }
  return hits;
}

// Six-word runs in the worked examples (their prose, not their field names).
let exampleRuns: Set<string> | null = null;
function examplesSixGrams(): Set<string> {
  if (exampleRuns) return exampleRuns;
  const w = words(FEW_SHOT_EXAMPLES.replace(/\\n/g, " "));
  exampleRuns = new Set();
  for (let i = 0; i + 5 < w.length; i++) {
    const run = w.slice(i, i + 6);
    if (run.filter((x) => !STOPWORDS.has(x)).length >= 2) exampleRuns.add(run.join(" "));
  }
  return exampleRuns;
}

function copiedRun(text: string): string | null {
  const runs = examplesSixGrams();
  const w = words(text);
  for (let i = 0; i + 5 < w.length; i++) {
    const run = w.slice(i, i + 6).join(" ");
    if (runs.has(run)) return run;
  }
  return null;
}

// The worked examples' players and their screenshot_lines.
let exampleLines: Map<string, string> | null = null;
function exampleScreenshotLines(): Map<string, string> {
  if (exampleLines) return exampleLines;
  exampleLines = new Map();
  for (const block of FEW_SHOT_EXAMPLES.split("COMP:\n").slice(1)) {
    try {
      const c = JSON.parse(block.slice(0, block.lastIndexOf("}") + 1));
      if (c.player_name && c.screenshot_line) exampleLines.set(String(c.player_name).toLowerCase(), c.screenshot_line);
    } catch {
      /* an example that doesn't parse has no line to guard */
    }
  }
  return exampleLines;
}

/** Every passage that breaks a rule, merged per field so no two overlap.
 *  `skip` leaves checks out (the tests run the worked examples without `copy`). */
export function findVoiceIssues(comp: Comp, careerText: string, opts: { skip?: VoiceProblem[] } = {}): RepairItem[] {
  const on = (p: VoiceProblem) => !opts.skip?.includes(p);
  const checkPronouns = on("pronoun") && !statesPronouns(careerText);
  const person = new Set(personPaths(comp));
  const sents = sentencesOf(comp);
  const hits: Hit[] = [];
  const yearsOfExp = careerText.trim() ? (careerYears(careerText)?.years ?? null) : null;

  sents.forEach((s, i) => {
    if (checkPronouns && person.has(s.path) && PRONOUN.test(s.text)) hits.push({ ...s, problem: "pronoun" });
    else if (checkPronouns && MIXED_PATHS.has(s.path)) {
      // Mixed fields also talk about the player, so only a gendered noun phrase (unless the
      // sentence names the player) or a pronoun tied to the person is flagged.
      const aboutYou = /\byou(?:r|rs|rself)?\b/i.test(s.text);
      if ((aboutYou && GENDER_PHRASE.test(s.text)) || PERSON_PRONOUN_CUE.test(s.text)) hits.push({ ...s, problem: "pronoun" });
    }
    if (on("call-shape") && CALL_SHAPE.test(s.text)) {
      // The pair goes to the repair as one passage.
      const next = sents[i + 1]?.path === s.path ? sents[i + 1] : undefined;
      const prev = sents[i - 1]?.path === s.path ? sents[i - 1] : undefined;
      if (prev && CALL_SHAPE.test(prev.text)) {
        /* already covered by the previous sentence's hit */
      } else hits.push({ ...s, end: next && CALL_SHAPE.test(next.text) ? next.end : s.end, problem: "call-shape" });
    }
    if (on("isnt-shape")) {
      const next = sents[i + 1]?.path === s.path ? sents[i + 1] : undefined;
      if (SAME_SENTENCE.test(s.text)) hits.push({ ...s, problem: "isnt-shape" });
      else if (HAS_NEG.test(s.text) && next && OPENS_AFFIRM.test(next.text)) hits.push({ ...s, end: next.end, problem: "isnt-shape" });
    }
    if (on("count")) {
      const c = counts(s.text);
      if (c.length) hits.push({ ...s, problem: "count", note: `counts ${c.map((x) => `"${x}"`).join(", ")}; name them instead` });
    }
    if (on("years") && yearsOfExp !== null) {
      const w = wrongCareerLength(s.text, yearsOfExp);
      if (w.length) hits.push({ ...s, problem: "years", note: `says ${w.map((x) => `"${x}"`).join(", ")}; the career is ${yearsOfExp} years (${numberWord(yearsOfExp)}) from the résumé's dates, so say that number` });
    }
    if (on("tier") && s.path === "contract.descriptor" && typeof comp.ovr === "number") {
      const w = descriptorTierClash(s.text, comp.ovr);
      if (w.length) hits.push({ ...s, problem: "tier", note: `says ${w.map((x) => `"${x}"`).join(", ")}, but this report's STATUS is ${statusForOvr(comp.ovr).toUpperCase()} (OVR ${comp.ovr}); describe a deal that fits that status and drop the other tier's name` });
    }
    if (on("slot") && s.path === "draft.note") {
      const slot = draftSlot(comp.draft?.pick ?? "");
      const w = draftNoteClash(s.text, comp.draft?.pick ?? "");
      if (slot && w.length) hits.push({ ...s, problem: "slot", note: `says ${w.map((x) => `"${x}"`).join(", ")}, but the pick is ${slot.ordinal} overall: ${slot.band} in round ${slot.round}; say that, or drop the round position` });
    }
    if (on("copy")) {
      const run = copiedRun(s.text);
      if (run) hits.push({ ...s, problem: "copy", note: `repeats "${run}" from the examples` });
    }
    if (on("banned")) {
      const b = bannedIn(s.text);
      if (b.length) hits.push({ ...s, problem: "banned", note: `uses ${b.map((x) => `"${x}"`).join(", ")}, which the report may not; say the plain thing` });
    }
  });

  if (on("copy")) {
    // Picked a worked example's player: its screenshot_line is the likeliest thing to echo.
    const line = exampleScreenshotLines().get(`${comp.player_name}`.toLowerCase());
    const mine = comp.screenshot_line;
    if (line && typeof mine === "string" && mine.trim()) {
      hits.push({ path: "screenshot_line", start: 0, end: mine.length, problem: "copy", note: `this player is also a worked example's; don't echo the worked example's line ("${line}") in joke, fact or shape` });
    }
  }

  if (on("crutch")) {
    // The first tag (screenshot_line first, then the full_report) stays; every later one goes.
    let kept = false;
    for (const s of [...sents].sort((a, b) => rank(a.unit) - rank(b.unit))) {
      const n = s.text.match(CRUTCH)?.length ?? 0;
      if (!n) continue;
      if (!kept && n === 1) kept = true;
      else hits.push({ ...s, problem: "crutch", note: "the report already has its one \", which is the most...\" tag" });
    }
  }

  if (on("theme")) hits.push(...themeHits(sents, namesIn(sents, comp)));

  // Merge per field, in field order, so overlapping hits become one passage.
  const items: RepairItem[] = [];
  for (const path of prosePaths(comp)) {
    const text = getAt(comp, path) as string;
    const mine = hits.filter((h) => h.path === path).sort((a, b) => a.start - b.start);
    const merged: Array<{ start: number; end: number; problems: Set<VoiceProblem>; notes: Set<string> }> = [];
    for (const h of mine) {
      const last = merged[merged.length - 1];
      if (last && h.start < last.end) {
        last.end = Math.max(last.end, h.end);
        last.problems.add(h.problem);
        if (h.note) last.notes.add(h.note);
      } else merged.push({ start: h.start, end: h.end, problems: new Set([h.problem]), notes: new Set(h.note ? [h.note] : []) });
    }
    for (const m of merged) {
      const item: RepairItem = { id: String(items.length + 1), path, problems: [...m.problems], text: text.slice(m.start, m.end) };
      if (m.notes.size) item.notes = [...m.notes];
      items.push(item);
    }
  }
  return items;
}

// ---- The repair -----------------------------------------------------------------

export const REPAIR_SYSTEM = `You are the copy desk for Career Player Comp, a comedy product that compares a person's career to one NBA or WNBA player in a scouting report. You get passages from one report, each with its problems and notes, and, when a fix needs facts, the person's résumé. Rewrite each passage so every problem is gone. Unless a problem says otherwise, keep its facts, its joke and roughly its length, and change as few words as you can.

Problems:
- pronoun: the passage calls the person he, she, him, her, his, hers, himself or herself, or any gendered noun for them ("a man", "a woman", "the guy", "this guy", "a man who says he is"), and the résumé gives no pronouns. Rewrite it neutral: speak to the person as "you", or drop the word. A pronoun for the basketball player can stay.
- call-shape: the passage uses the "You call it X. The record calls it Y." move ("you'd call it", "the tape calls it", "the numbers call it"). Say the true thing directly, once, without a second voice renaming the first.
- isnt-shape: the passage says what something isn't, then what it is ("That's not X, that's Y"; "It isn't X. It's Y."). Say the true thing directly, as one statement.
- count: the passage counts employers, jobs, outlets, stops, places, teams or titles ("six outlets", "one company"). Name them from the résumé ("the same company" for one), or drop the count.
- crutch: the passage ends on a ", which is the most..." or ", which is exactly what..." tag the report has already used. Land the joke inside the sentence, without that tag.
- copy: the passage repeats words from the prompt's examples, or the player is also one a worked example uses and the notes quote that example's line. Write a new joke from a different résumé fact, in new words and a different sentence shape; keep the player. Echoing the quoted line's joke, fact or shape fails.
- banned: the passage uses a phrase the report may not (the notes name it). Say the plain thing.
- theme: this joke or image is already in other fields (the notes say which). Throw that joke away. Pick one résumé fact the notes' joke does not touch (a specific project, a title, a place, a skill, an oddity) and write a new joke from it, in the same form and about the same length: a badge label stays a short Title Case label, a weakness stays a weakness. A theme rewrite must not mention leaving, staying, loyalty, handing off, titles or keeping score if the notes name that joke, even in passing. No two theme rewrites use the same fact.

- years: the passage gives the length of the career as a number that is not the résumé's. The notes give the right one; say that number.
- tier: the contract descriptor names a deal tier other than the report's STATUS. The notes give the STATUS; describe a deal that fits it.
- slot: the draft note says a round or place in the round that is not the pick's. The notes give the right one; say that, or drop it.
- claim: the passage states a specific about the person (a count, a year, a title, how senior a seat was, a team size, a ranking, "top"/"best", or a habit or motive stated as fact) that the résumé and quiz answers do not support; the notes name it. Say only what the résumé supports, or turn it into the scout's read ("reads like", "the tape suggests"), or cut that part and keep the rest of the joke. Do not swap it for another invented specific (no new count, year, title, "first", "every", "each", "in the first week", "then"), and do not restate it in other words. When the notes say the passage is the whole field, return the whole field: complete, in the report's voice, built on a fact the résumé gives (a length of time only as the notes or the résumé's dates give it), never a generic line that could sit in anyone's report ("The tape speaks for itself", "Shows up on the film"). A quiz answer stays the right way round.
- pair: a badge's label and its earned_by are one badge. One of them is being rewritten, so rewrite both together: the label names what the new earned_by earns, and the earned_by explains the new label. A label stays a short Title Case label.

Facts: a rewrite may use only facts that are already in the résumé or in the report. Do not add a name, a place, an employer, a person, a title or a number that appears in neither. A number stays attached to the claim it came with in the résumé: never move a figure to another claim or job, and never present a sitewide or company-wide figure as one team's or vertical's. Counts and behaviors attributed to the person ("six times", "every time", "handed it off", "left once it was built", a playbook, a habit) must come from the résumé or the quiz answers. A read of their personality may stay, but as the scout's read ("reads like", "the tape suggests"), never as a fact about what they did. If the résumé does not give the count or the behavior, drop it or turn it into that read. If a note says a rewrite used facts that are in neither, redo it without them. This holds for every passage, voice fixes included: never add a when, an order or a habit the résumé does not give ("in the first week", "the first thing on each desk", "every time").

Every rewrite: the funny part ends the sentence, with no sentence after it that explains it; no advice; no count of employers or stops; years only as the résumé's dates give them; nothing that says what something isn't, then what it is.

Return JSON only, nothing before or after: {"<id>": "<rewritten passage>", ...} with one entry for every id.`;

// No surrounding paragraph goes along: in round 5 Haiku pasted it back into its rewrite.
export function repairMessage(items: RepairItem[], careerText = "", player = ""): string {
  // A count, a repeated joke or a copied line needs a different résumé fact, so the résumé goes along (it is most of the message's cost); the other fixes don't.
  const needsFacts = items.some((it) => it.problems.some((p) => p === "theme" || p === "count" || p === "copy" || p === "claim"));
  return JSON.stringify({
    ...(player ? { player } : {}),
    ...(needsFacts && careerText.trim() ? { resume: careerText } : {}),
    passages: items.map(({ id, path, problems, notes, text }) => ({ id, field: path, problems, ...(notes?.length ? { notes } : {}), text })),
  });
}

/** Splice the model's rewrites into a copy of the comp. Unusable entries are skipped. */
export function applyRepair(
  comp: Comp,
  items: RepairItem[],
  reply: string,
): { comp: Comp; applied: string[]; rewrites: Record<string, string> } {
  const out = structuredClone(comp);
  let fixes: Record<string, unknown> = {};
  try {
    fixes = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
  } catch {
    return { comp: out, applied: [], rewrites: {} };
  }
  const applied: string[] = [];
  const rewrites: Record<string, string> = {};
  for (const it of items) {
    const next = fixes[it.id];
    const current = getAt(out, it.path);
    if (typeof next !== "string" || !next.trim() || next.trim() === it.text.trim()) continue; // unchanged is not a repair
    if (typeof current !== "string" || !current.includes(it.text)) continue;
    setAt(out, it.path, current.replace(it.text, () => next.trim()));
    applied.push(it.id);
    rewrites[it.id] = next.trim();
  }
  return { comp: out, applied, rewrites };
}

// ---- Facts and badge pairs -------------------------------------------------------

const NOT_NAMES = new Set(["i", "you", "your", "yours", "the", "a", "an", "and", "but", "or", "so", "it", "its", "that", "this", "these", "those", "he", "she", "they", "we", "if", "when", "then", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  // Common workplace shorthand that names no fact (12/17 live: a correct nurse line was refused for "ER" when the
  // résumé says "emergency department").
  "er", "icu", "hr", "ceo", "cfo", "coo", "cto", "vp", "gm", "ux", "ui", "ai", "kpi", "kpis", "roi", "seo", "nba", "wnba"]);

function norm(w: string): string {
  return w.toLowerCase().replace(/['’]s$/, "").replace(/['’]/g, "");
}
function wordSet(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.match(/[\p{L}\p{N}][\p{L}\p{N}'’&-]*/gu) ?? []) {
    const n = norm(w);
    out.add(n);
    if (n.endsWith("s")) out.add(n.slice(0, -1));
  }
  return out;
}
const numbersIn = (t: string): string[] => (t.match(/\d[\d,]*\d|\d/g) ?? []).map((n) => n.replace(/,/g, ""));
function allStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => allStrings(x, out));
  return out;
}

const OPENING_VERB = /^(?:[a-z]{3,}(?:ed|ing)|built|ran|grew|took|led|made|won|left|became|kept|sold|wrote|drove|brought|cut|set|put|held|got|went|came|saw|spent|began|rose|stood|turned|moved|helped|joins?|runs?|builds?|leads?|takes?|makes?|keeps?)$/;

/** Proper nouns and numbers in `text` that appear in neither the résumé nor the
 *  report. A capitalized word that only starts a sentence is skipped unless a
 *  capitalized word follows it (a name); a Title Case badge label gets the
 *  number check only. */
export function inventedFacts(text: string, resume: string, comp: Comp, isLabel = false): string[] {
  const hay = `${resume}\n${allStrings(comp).join("\n")}`;
  const words = wordSet(hay);
  const nums = new Set(numbersIn(hay));
  const bad: string[] = [];
  for (const n of numbersIn(text)) if (!nums.has(n) && !bad.includes(n)) bad.push(n);
  if (isLabel) return bad;
  // A capital right after a digit or letter is a unit, not a name: "781M", "129M+", "400K" (12/16 and 12/17
  // live: a correct rewrite was refused as "invented: M").
  const re = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’&-]*/gu;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const w = m[0];
    const n = norm(w);
    if (NOT_NAMES.has(n) || words.has(n) || bad.includes(w)) continue;
    // A place's adjective: "Sonoran" from "Sonora", "Philadelphian" (12/17 r5c: a right cook rewrite was refused).
    if (["n", "an", "ian", "ese"].some((suf) => n.length > suf.length + 3 && n.endsWith(suf) && words.has(n.slice(0, -suf.length)))) continue;
    // "|" joins a badge's label and body in a log line, so it starts a sentence too.
    const starts = m.index === 0 || /[.!?:|"“\n]\s*$/.test(text.slice(0, m.index));
    const next = /^\s+(\p{Lu}[\p{L}\p{N}'’&-]*)/u.exec(text.slice(m.index + w.length));
    if (starts && !next) continue;
    // A verb opening a sentence before a name the résumé has is not a name: "Joined Complex as..." (12/17 r6: a
    // right badge rewrite was refused as "invented: Joined"). Only verb shapes, so "Marcus Hale" or "Fox Sports"
    // at a sentence start still count.
    if (starts && next && words.has(norm(next[1])) && OPENING_VERB.test(n)) continue;
    bad.push(w);
  }
  return bad;
}

const badgeOf = (path: string): number => {
  const m = /^badges\.(\d+)\.(label|earned_by)$/.exec(path);
  return m ? Number(m[1]) : -1;
};

/** A badge's label and earned_by travel together: whichever one the checks found,
 *  the other is added as a passage so the model rewrites both. */
function withBadgePairs(comp: Comp, items: RepairItem[]): RepairItem[] {
  const out = [...items];
  let next = items.reduce((n, it) => Math.max(n, Number(it.id) || 0), 0);
  for (const b of new Set(items.map((it) => badgeOf(it.path)).filter((b) => b >= 0))) {
    for (const field of ["label", "earned_by"]) {
      const path = `badges.${b}.${field}`;
      const text = getAt(comp, path);
      if (typeof text !== "string" || !text.trim() || out.some((it) => it.path === path)) continue;
      out.push({ id: String(++next), path, problems: ["pair"], text, notes: [`badge ${b + 1}: its ${field === "label" ? "earned_by" : "label"} is being rewritten, so rewrite this ${field === "label" ? "label" : "earned_by"} to match it`] });
    }
  }
  return out;
}

/** Which rewrites to throw out, with why. Invented facts fail the passage; a badge
 *  pair fails together unless both halves came back changed and clean. */
function vet(items: RepairItem[], rewrites: Record<string, string>, resume: string, comp: Comp): Record<string, string> {
  const bad: Record<string, string> = {};
  for (const it of items) {
    const rw = rewrites[it.id];
    if (rw === undefined) continue;
    const facts = inventedFacts(rw, resume, comp, /\.label$/.test(it.path));
    if (facts.length) bad[it.id] = `the first rewrite used ${facts.join(", ")}, which is in neither the résumé nor the report; use only facts that are`;
  }
  for (const b of new Set(items.map((it) => badgeOf(it.path)).filter((b) => b >= 0))) {
    const pair = items.filter((it) => badgeOf(it.path) === b);
    if (pair.length !== 2) continue;
    const incomplete = pair.some((it) => rewrites[it.id] === undefined);
    if (incomplete || pair.some((it) => bad[it.id])) {
      for (const it of pair) bad[it.id] ??= `badge ${b + 1}'s label and earned_by must both be rewritten together, and the label must still match the earned_by`;
    }
  }
  return bad;
}

/** Check, repair, vet, send the failures back once, then keep the original text of
 *  whatever still fails. The repaired comp is kept even when a check still finds
 *  something; `remaining` says what. */
/** Fold extra passages (the claim check's) into the checks' passages: the same sentence becomes one passage
 *  with both problems; a passage that overlaps another is widened to cover it. */
export function mergeItems(found: RepairItem[], extra: RepairItem[]): RepairItem[] {
  const out = found.map((it) => ({ ...it, problems: [...it.problems], ...(it.notes ? { notes: [...it.notes] } : {}) }));
  for (const e of extra) {
    const mine = out.find((it) => it.path === e.path && (it.text.includes(e.text) || e.text.includes(it.text)));
    if (mine) {
      if (e.text.length > mine.text.length) mine.text = e.text;
      mine.problems = [...new Set([...mine.problems, ...e.problems])];
      if (e.notes?.length) mine.notes = [...(mine.notes ?? []), ...e.notes];
    } else out.push({ ...e, problems: [...e.problems], ...(e.notes ? { notes: [...e.notes] } : {}) });
  }
  return out.map((it, i) => ({ ...it, id: String(i + 1) }));
}

export async function runVoiceRepair(
  comp: Comp,
  careerText: string,
  callModel: (system: string, user: string) => Promise<string>,
  extra: RepairItem[] = [],
): Promise<VoiceRepairResult> {
  const found = extra.length ? mergeItems(findVoiceIssues(comp, careerText), extra) : findVoiceIssues(comp, careerText);
  if (!found.length) return { comp, found, applied: [], rewrites: {}, remaining: [], rejected: [], called: false };
  const items = withBadgePairs(comp, found);
  const ask = async (list: RepairItem[]) => applyRepair(comp, list, await callModel(REPAIR_SYSTEM, repairMessage(list, careerText, comp.player_name))).rewrites;
  let rewrites = await ask(items);
  let bad = vet(items, rewrites, careerText, comp);
  if (Object.keys(bad).length) {
    // Back once: the failing passages (a badge pair stays whole), each with why.
    const again = items.filter((it) => bad[it.id]).map((it) => ({ ...it, notes: [...(it.notes ?? []), bad[it.id]] }));
    const second = await ask(again);
    for (const it of again) delete rewrites[it.id];
    Object.assign(rewrites, second);
    bad = vet(items, rewrites, careerText, comp);
  }
  const rejected = items.filter((it) => bad[it.id]).map((it) => it.id);
  const keep = Object.fromEntries(Object.entries(rewrites).filter(([id]) => !bad[id]));
  const { comp: repaired, applied, rewrites: done } = applyRepair(comp, items.filter((it) => keep[it.id] !== undefined), JSON.stringify(keep));
  return { comp: repaired, found, applied, rewrites: done, remaining: findVoiceIssues(repaired, careerText), rejected, called: true };
}
