// =============================================================================
// Claim check. After the report is written, ONE model call lists every specific
// claim the report makes about the person (counts, years, titles, employers,
// team sizes, rankings, superlatives, behaviors stated as fact) and marks each
// supported or not by the résumé and quiz answers. Unsupported ones go into the
// existing voice repair call (same call, one more problem type). A code
// backstop then cuts any sentence whose unsupported words survived the repair.
// Jokes about the player, comps and the scout's read framed as a read stay.
// Nothing here calls the network: the route owns the client (see claimCheck()).
// =============================================================================

import type { Comp, QuizAnswers } from "@/lib/types";
import { todayLine, careerSpanLine } from "./index";
import { sentenceSpans, getAt, setAt, personPaths, prosePaths, type RepairItem } from "./voice-checks";

export type ClaimKind = "count" | "duration" | "title" | "employer" | "superlative" | "life_event" | "contradicted";

/** One numbered sentence of the report, as the checker sees it. */
export type ClaimSentence = { s: number; path: string; text: string };

export type ClaimRecord = {
  s: number;
  path: string;
  sentence: string;
  claim: string;
  kind: ClaimKind | string;
  ok: boolean;
  span?: string; // exact words in the sentence that carry the unsupported part
  why?: string;
  votes?: number; // how many check calls flagged this sentence
};

// Fields that can carry a claim about the person. stat_line and the grade letters
// are numbers and letters the engine derives; comp_tone and secondary_comp are
// about the player.
const SKIP = new Set(["comp_tone", "secondary_comp"]);

export function claimSentences(comp: Comp): ClaimSentence[] {
  const out: ClaimSentence[] = [];
  const paths = prosePaths(comp).filter((p) => !SKIP.has(p));
  for (const path of paths) {
    const text = getAt(comp, path);
    if (typeof text !== "string" || !text.trim()) continue;
    for (const sp of sentenceSpans(text)) out.push({ s: out.length + 1, path, text: text.slice(sp.start, sp.end) });
  }
  return out;
}

export const CLAIM_SYSTEM = `You are the fact desk for Career Player Comp, a comedy product that compares a person's career to one NBA or WNBA player in a scouting report. You get the person's résumé, their quiz answers, and the numbered sentences of the finished report. List the HARD facts the report states about the person and check each against the résumé and answers. Opinions are allowed: leave every soft read alone.

HARD facts (check each one):
- count: how many jobs, teams, launches, products, people, times ("six times", "four outlets", "team of 12", "two-step").
- duration or year: a year, a span, how long something lasted ("three years", "a decade", "since 2015"). Check it against the dates and TODAY. Use the DATED LINES. A rounded-up figure is unsupported (2.5 years is not "three years"); rounding down is fine.
- title or seniority: a job title, a rank, how senior a seat was ("top editorial seat", "ran the newsroom", "head of", "lead"). A bigger title or higher seat than the résumé gives is unsupported.
- employer: a company, outlet, school or product named as theirs, or work placed at the wrong employer.
- ranking or superlative stated as fact: best, first, only, top, biggest, never, every, award, "number one".
- life event: who did what and when, the order things happened, "his first job", "went solo after", "left to", "was hired to", "built from scratch", "launched".
- a behavior stated as plain fact that the résumé or answers CONTRADICT ("never managed anyone" when the résumé lists a team).
- a quiz answer turned around or stretched: "says she loves the work" from "they think I love this, I'm just good at it"; "you say you run more than the tape shows" from "they think I run more than I do". Restating an answer faithfully is fine; reversing who said it or what it says is a hard error.
- a figure reshaped: "an hour and a quarter" for a drop the résumé gives as 4.1 to 2.9 hours (1.2 hours); "a 90 percent decline" from "90% of the decline". Any figure that is not the résumé's figure is unsupported.
- an order the dates contradict: a job "after" a degree it came before, a list joined by "then" in the wrong order.
- "nobody else", "the only", "the first", "best in the building" said of the person as fact.
- a word that adds a fact the résumé doesn't give: "part-time", "solo", "from scratch", "award-winning", "district-wide", "for the whole league".

NOT hard facts (never list these): character reads, motives, feelings, habits and patterns ("reads like a series of exits", "quiet refusal", "would rather nobody noticed", "plans for trouble"); a reason or cause given as the scout's take ("still standing because you keep answering the bell"); figurative images ("with a whiteboard and a rubric", "the building is on fire"); badge labels, archetype titles and nicknames; the quiz answers restated or read; sentences about the basketball player; the comparison itself; the draft pick, round, OVR, STATUS and contract tier (the engine sets those); the career length when it matches YEARS OF EXPERIENCE. A sentence framed as the scout's read ("the tape suggests", "reads like", "the scout") is soft unless the words inside it state a wrong number, title, employer, date or event. A line that restates a quiz answer as who they are ("you are the person they call in the crisis" from "they underestimate me until they need me") is soft.

Supported means the résumé or answers state it, or it follows directly from them (a count you can make from the jobs listed, a duration from the dates). A number must stay attached to what the résumé attaches it to ("90% of the decline was old articles" does not support "a 90 percent decline"). "Every", "each", "always" and "never" about their jobs are checked job by job: one counterexample in the résumé makes it unsupported. A when or an order ("in the first week", "the first thing on each desk", "then", "after") needs the résumé to give it. Read verbs strictly: "wrote" is not "owned", "worked on" is not "ran", "helped" is not "led", "rebuilt" is not "built from scratch". An age is unsupported unless the résumé gives it.

Go sentence by sentence. List only the hard facts that do NOT plainly match the résumé; skip the ones that clearly do. For each, write the résumé's own words on it first, then decide. Return JSON only:
{"facts":[{"s":<sentence number>,"span":"<exact words from that sentence, copied character for character, at most 10 words>","resume":"<what the résumé or answers say on this, 12 words max, or 'nothing'>","ok":true|false,"kind":"count|duration|title|employer|superlative|life_event|contradicted"}]}
ok is true when, on a second look, the résumé does support it; false when it does not. If nothing is off, return {"facts":[]}.`;

const ANSWER_NAMES: Record<string, string> = {
  q1: "proudest work", q2: "how they pulled it off", q3: "crunch time", q4: "shape of the career", q5: "weak teammate",
  q6: "what people get wrong about them", q7: "ten years out", q8: "what keeps them in it", q9: "secret weapon", q10: "résumé safety-net",
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = /\b(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(19[5-9]\d|20\d\d)\b|\b(present|current|now)\b/gi;
const RANGE = /(?:19|20)\d\d\s*(?:-|–|—|to|through)\s*(?:[a-z]+\.?\s+)?(?:(?:19|20)\d\d|present|current|now)\b/i;

/** Every dated range in the résumé (a role line "2015 to 2019", "March 2022 - April 2024", "2024 to present")
 *  with its length counted in code, so the checker never does date arithmetic itself. Education is skipped;
 *  "present" is this month. Without months the length is the year difference. */
export function datedLines(careerText: string, now: Date = new Date()): string[] {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric" }).formatToParts(now);
  const nowY = Number(parts.find((p) => p.type === "year")?.value);
  const nowM = Number(parts.find((p) => p.type === "month")?.value);
  const out: Array<{ at: number; text: string }> = [];
  for (const raw of careerText.split("\n")) {
    const line = raw.replace(/^[#\s*-]+/, "").trim();
    if (!RANGE.test(line) || /\b(?:universit|college|degree|bachelor|master|diploma|certificat)\w*/i.test(line)) continue;
    const pts: Array<{ y: number; m: number | null; s: string }> = [];
    for (const m of line.matchAll(DATE)) {
      if (m[3]) pts.push({ y: nowY, m: nowM, s: m[0] });
      else pts.push({ y: Number(m[2]), m: m[1] ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : null, s: m[0] });
    }
    if (pts.length < 2) continue;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const months = a.m && b.m ? (b.y - a.y) * 12 + (b.m - a.m) : null;
    const len = months !== null
      ? `${Math.floor(months / 12)} year${Math.floor(months / 12) === 1 ? "" : "s"} ${months % 12} month${months % 12 === 1 ? "" : "s"}`
      : `${b.y - a.y} year${b.y - a.y === 1 ? "" : "s"} by the years given`;
    out.push({ at: a.y * 12 + (a.m ?? 1), text: `${line.length > 70 ? line.slice(0, 70) + "..." : line} (${a.s} to ${b.s}): ${len}` });
  }
  return out.sort((x, y) => x.at - y.at).map((x, i) => `${i + 1}. ${x.text}`);
}

export function claimMessage(comp: Comp, careerText: string, answers: Partial<QuizAnswers>, sents: ClaimSentence[]): string {
  const ans = Object.entries(answers)
    .filter(([, v]) => typeof v === "string" && v.trim())
    .map(([k, v]) => `- ${ANSWER_NAMES[k] ?? k}: ${(v as string).trim()}`)
    .join("\n");
  return [
    todayLine(),
    ...(careerText.trim() ? [careerSpanLine(careerText)].filter((l): l is string => !!l) : []),
    `RESUME:\n${careerText.trim() || "(none provided; the quiz answers are the only source)"}`,
    ...(datedLines(careerText).length ? [`DATED LINES (oldest first; spans counted for you; use these for every duration and every "then", do not redo the arithmetic):\n${datedLines(careerText).join("\n")}`] : []),
    `QUIZ ANSWERS:\n${ans || "(none)"}`,
    `PLAYER THE REPORT COMPARES THEM TO: ${comp.player_name}`,
    `REPORT SENTENCES:\n${sents.map((x) => `${x.s}. [${x.path}] ${x.text}`).join("\n")}`,
  ].join("\n\n");
}

/** Parse the checker's reply into records. The checker lists only unsupported hard facts
 *  ({"unsupported":[...]}); the older {"claims":[...ok...]} shape is read too. Entries that don't point at a
 *  real sentence are dropped; a span that isn't in its sentence is dropped (the whole sentence is then what
 *  gets repaired). Null means the reply could not be read at all. */
export function parseClaims(reply: string, sents: ClaimSentence[]): ClaimRecord[] | null {
  let raw: unknown;
  try {
    const obj = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
    raw = obj.facts ?? obj.unsupported ?? obj.claims;
  } catch {
    // A reply cut off by the token cap: keep every entry that closed.
    const at = Math.max(reply.indexOf('"facts"'), reply.indexOf('"unsupported"'), reply.indexOf('"claims"'));
    const objs = at < 0 ? [] : (reply.slice(at).match(/\{[^{}]*\}/g) ?? []);
    raw = [];
    for (const o of objs) {
      try { (raw as unknown[]).push(JSON.parse(o)); } catch { /* skip a broken one */ }
    }
    if (!(raw as unknown[]).length) return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: ClaimRecord[] = [];
  for (const c of raw as Array<Record<string, unknown>>) {
    const sent = sents.find((x) => x.s === Number(c?.s));
    if (!sent) continue;
    const ok = c.ok === true;
    const rawSpan = typeof c.span === "string" ? c.span.trim() : "";
    const claim = typeof c.claim === "string" && c.claim.trim() ? c.claim.trim() : rawSpan || (typeof c.why === "string" ? c.why : "");
    if (!claim) continue;
    const span = !ok && rawSpan && sent.text.includes(rawSpan) ? rawSpan : undefined;
    out.push({
      s: sent.s, path: sent.path, sentence: sent.text, claim, kind: String(c.kind ?? ""), ok,
      ...(span ? { span } : {}),
      ...(!ok && typeof (c.why ?? c.resume) === "string" ? { why: String(c.why ?? `résumé: ${c.resume}`) } : {}),
    });
  }
  return out;
}

/** The unsupported claims as repair passages: one per sentence, every claim of that sentence in its notes. */
export function claimRepairItems(records: ClaimRecord[]): RepairItem[] {
  const bad = records.filter((r) => !r.ok);
  const items: RepairItem[] = [];
  for (const r of bad) {
    const note = `the résumé and answers do not support: ${r.claim}${r.why ? ` (${r.why})` : ""}${r.span ? `, in the words "${r.span}"` : ""}`;
    const same = items.find((it) => it.path === r.path && it.text === r.sentence);
    if (same) same.notes!.push(note);
    else items.push({ id: String(items.length + 1), path: r.path, problems: ["claim"], text: r.sentence, notes: [note] });
  }
  return items;
}

// ---- Backstop -----------------------------------------------------------------

// What a field becomes when its only sentence has to go.
const FALLBACK: Record<string, string> = {
  screenshot_line: "The tape is on file.",
  archetype_title: "",
  ovr_rationale: "The rating comes off the tape.",
  front_office_fit: "The scout liked the film.",
  "contract.descriptor": "A deal sized to the tape.",
  "draft.note": "Pick set by where the career started.",
};

const norm = (t: string) => t.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim();

/** The sentences, in the repaired comp, that still carry something the checker marked unsupported:
 *  the span itself, or the sentence unchanged. */
export function survivors(comp: Comp, records: ClaimRecord[]): Array<{ path: string; text: string; why: string }> {
  const out: Array<{ path: string; text: string; why: string }> = [];
  for (const r of records.filter((x) => !x.ok)) {
    const field = getAt(comp, r.path);
    if (typeof field !== "string") continue;
    for (const sp of sentenceSpans(field)) {
      const text = field.slice(sp.start, sp.end);
      const hit = r.span ? norm(text).includes(norm(r.span)) : norm(text) === norm(r.sentence);
      if (hit && !out.some((o) => o.path === r.path && o.text === text)) out.push({ path: r.path, text, why: r.claim });
    }
  }
  return out;
}

/** Cut the surviving sentences. A field with other sentences just loses the one; a strengths or weaknesses
 *  entry is dropped (the last one left gets the neutral line); any other single-sentence field gets its
 *  neutral line. Returns what was cut, for the log. */
export function backstopClaims(comp: Comp, records: ClaimRecord[]): { comp: Comp; cut: Array<{ path: string; text: string; why: string }> } {
  const out = structuredClone(comp);
  const cut = survivors(out, records);
  const drop: Record<"strengths" | "weaknesses", Set<number>> = { strengths: new Set(), weaknesses: new Set() };
  for (const c of cut) {
    const field = getAt(out, c.path) as string;
    const spans = sentenceSpans(field);
    if (spans.length > 1) {
      // Take the sentence out where it sits, so the paragraph breaks around it stay.
      const sp = spans.find((x) => field.slice(x.start, x.end) === c.text)!;
      const rest = (field.slice(0, sp.start) + field.slice(sp.end)).replace(/[ \t]{2,}/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      setAt(out, c.path, rest);
      continue;
    }
    const arr = /^(strengths|weaknesses)\.(\d+)$/.exec(c.path);
    if (arr) {
      drop[arr[1] as "strengths" | "weaknesses"].add(Number(arr[2]));
      continue;
    }
    let fb = FALLBACK[c.path];
    if (c.path === "screenshot_line") {
      const first = sentenceSpans(out.card_summary).map((sp) => out.card_summary.slice(sp.start, sp.end)).find((t) => t !== c.text && !cut.some((x) => x.text === t));
      if (first) fb = first;
    }
    if (c.path.startsWith("badges.")) fb = /label$/.test(c.path) ? "Tape Study" : "Shows up on the film.";
    if (c.path.startsWith("season_stats.")) fb = "On the tape.";
    if (c.path === "card_summary") fb = out.screenshot_line && !cut.some((x) => x.text === out.screenshot_line) ? out.screenshot_line : "The scout has the film.";
    if (c.path === "full_report" || c.path === "why_this_player") fb = "The tape speaks for itself.";
    if (fb !== undefined && fb !== "") setAt(out, c.path, fb);
  }
  for (const k of ["strengths", "weaknesses"] as const) {
    if (!drop[k].size) continue;
    const kept = out[k].filter((_, i) => !drop[k].has(i));
    out[k] = kept.length ? kept : [k === "strengths" ? "Reads the room." : "Hard to find on tape."];
  }
  return { comp: out, cut };
}

/** Deterministic floor under the model check: "<number> times" where the résumé has no such number and no
 *  such wording. Cheap, and it catches the worst offender even if the checker call fails. */
const NUM_WORDS = "two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|half a dozen|several|countless|\\d+";
export function timesClaims(comp: Comp, careerText: string): ClaimRecord[] {
  const out: ClaimRecord[] = [];
  const resume = norm(careerText);
  for (const x of claimSentences(comp)) {
    if (!/\b(?:you|your|you're|you've)\b/i.test(x.text)) continue; // about the person, not the player
    for (const m of x.text.matchAll(new RegExp(`\\b(${NUM_WORDS})\\s+(?:separate\\s+|different\\s+|more\\s+)?times\\b`, "gi"))) {
      if (resume.includes(norm(m[0]))) continue;
      out.push({ s: x.s, path: x.path, sentence: x.text, claim: m[0], kind: "count", ok: false, span: m[0], why: "a count the résumé does not give" });
    }
  }
  return out;
}

export const personFields = personPaths;

// ---- The check, run -----------------------------------------------------------

/** Split the numbered sentences into `n` runs of about equal size, in order (numbers stay global). */
export function chunkSentences(sents: ClaimSentence[], n: number): ClaimSentence[][] {
  const k = Math.max(1, Math.min(n, sents.length));
  const size = Math.ceil(sents.length / k);
  const out: ClaimSentence[][] = [];
  for (let i = 0; i < sents.length; i += size) out.push(sents.slice(i, i + size));
  return out;
}

/** Union of several checkers' lists: an unsupported fact is kept if any call found it. One entry per
 *  sentence and span (a span inside another span on the same sentence counts as the same fact). */
export function unionClaims(lists: ClaimRecord[][]): ClaimRecord[] {
  const out: ClaimRecord[] = [];
  for (const r of lists.flat()) {
    if (r.ok) continue;
    const a = norm(r.span ?? r.claim);
    const dup = out.find((o) => o.path === r.path && o.sentence === r.sentence && (() => {
      const b = norm(o.span ?? o.claim);
      return a.includes(b) || b.includes(a);
    })());
    if (!dup) out.push(r);
    else if (!dup.span && r.span) Object.assign(dup, { span: r.span });
  }
  return out;
}

export type ClaimCall = (system: string, user: string) => Promise<string>;

/** The fast check: the report's sentences in `chunks` runs, each run read by `samples` independent calls,
 *  all at once; the unsupported facts any call found, unioned. A call that fails or returns junk is skipped;
 *  null only when every call failed (the route then ships with the code floor only). */
export async function runClaimCheck(
  comp: Comp,
  careerText: string,
  answers: Partial<QuizAnswers>,
  call: ClaimCall,
  opts: { chunks?: number; samples?: number; only?: (s: ClaimSentence) => boolean; minVotes?: number } = {},
): Promise<{ claims: ClaimRecord[] | null; calls: number; failed: number }> {
  const sents = claimSentences(comp);
  const look = opts.only ? sents.filter(opts.only) : sents;
  if (!look.length) return { claims: [], calls: 0, failed: 0 };
  const runs = chunkSentences(look, opts.chunks ?? 2).flatMap((c) => Array.from({ length: opts.samples ?? 2 }, () => c));
  const results = await Promise.all(runs.map(async (chunk) => {
    try {
      return parseClaims(await call(CLAIM_SYSTEM, claimMessage(comp, careerText, answers, chunk)), sents);
    } catch {
      return null;
    }
  }));
  const good = results.filter((r): r is ClaimRecord[] => r !== null);
  if (!good.length) return { claims: null, calls: runs.length, failed: runs.length };
  // Votes: how many calls flagged each sentence. minVotes 1 is the plain union.
  const votes = new Map<string, number>();
  for (const list of good) {
    for (const key of new Set(list.filter((r) => !r.ok).map((r) => `${r.path}\u0000${r.sentence}`))) votes.set(key, (votes.get(key) ?? 0) + 1);
  }
  const min = opts.minVotes ?? 1;
  const claims = unionClaims(good)
    .map((r) => ({ ...r, votes: votes.get(`${r.path}\u0000${r.sentence}`) ?? 0 }))
    .filter((r) => r.votes >= min);
  return { claims, calls: runs.length, failed: runs.length - good.length };
}

/** Sentences of `after` that are not in `before` (same field, same words): what a repair wrote. */
export function changedSentences(before: Comp, after: Comp): Set<string> {
  const old = new Set(claimSentences(before).map((x) => `${x.path}\u0000${norm(x.text)}`));
  return new Set(claimSentences(after).map((x) => `${x.path}\u0000${norm(x.text)}`).filter((k) => !old.has(k)));
}

/** Share of words two sentences have in common (Jaccard): how a rewrite is traced back to the sentence it replaced. */
export function overlap(a: string, b: string): number {
  const w = (t: string) => new Set(norm(t).replace(/[^a-z0-9' ]/g, " ").split(" ").filter((x) => x.length > 2));
  const A = w(a), B = w(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / (A.size + B.size - n);
}

export type ClaimStage = {
  comp: Comp;
  claims: ClaimRecord[];      // what the first check (plus the code floor) found in the draft
  verify: ClaimRecord[];      // hard facts the re-check found in the repair's new sentences
  cut: Array<{ path: string; text: string; why: string }>;
  checkOk: boolean;
  calls: number;
  ms: { check: number; repair: number; verify: number };
};

/** The whole claim stage, network injected: check the draft (chunked, sampled, unioned), add the code
 *  floor, hand the unsupported facts to `repair` (which also does the voice fixes and decides whether a
 *  call is needed), re-check only the sentences the repair wrote, then cut any sentence that still carries
 *  a flagged fact. Every step fails open. */
export async function runClaimStage(
  draft: Comp,
  careerText: string,
  answers: Partial<QuizAnswers>,
  call: ClaimCall,
  repair: (comp: Comp, items: RepairItem[]) => Promise<Comp>,
  opts: { chunks?: number; samples?: number; verifySamples?: number; verifyVotes?: number } = {},
): Promise<ClaimStage> {
  const t0 = Date.now();
  const first = await runClaimCheck(draft, careerText, answers, call, { chunks: opts.chunks ?? 3, samples: opts.samples ?? 3 });
  const claims = [...(first.claims ?? [])];
  for (const f of [...timesClaims(draft, careerText), ...orderClaims(draft, careerText)]) {
    if (!claims.some((c) => c.path === f.path && c.sentence === f.sentence && !c.ok)) claims.push(f);
  }
  const t1 = Date.now();
  const repaired = await repair(draft, claimRepairItems(claims));
  const t2 = Date.now();
  const fresh = changedSentences(draft, repaired);
  const second = fresh.size
    ? await runClaimCheck(repaired, careerText, answers, call, {
      chunks: 1, samples: opts.verifySamples ?? 3, minVotes: 1, only: (x) => fresh.has(`${x.path}\u0000${norm(x.text)}`),
    })
    : { claims: [] as ClaimRecord[], calls: 0, failed: 0 };
  // A rewrite of a sentence that had a hard fact flagged is cut on one vote (the repair often rephrases the same
  // slip); any other rewrite needs most calls to agree, so one call's noise can't cut it.
  const bad = claims.filter((c) => !c.ok);
  const verify = (second.claims ?? []).filter((r) =>
    (r.votes ?? 0) >= (opts.verifyVotes ?? 2) || bad.some((c) => c.path === r.path && overlap(c.sentence, r.sentence) >= 0.35));
  // The order floor runs on the rewrites too (no call, so it runs even when the re-check failed).
  for (const f of orderClaims(repaired, careerText)) if (fresh.has(`${f.path}\u0000${norm(f.sentence)}`)) verify.push(f);
  // The backstop cuts a sentence that still carries a flagged span (or, with no span, was left as it was), and a
  // rewritten sentence most re-check calls flagged.
  const b = backstopClaims(repaired, [...claims, ...verify]);
  return {
    comp: b.comp, claims, verify, cut: b.cut, checkOk: first.claims !== null, calls: first.calls + second.calls,
    ms: { check: t1 - t0, repair: t2 - t1, verify: Date.now() - t2 },
  };
}

// ---- Order floor ----------------------------------------------------------------

/** The employers on the dated lines with every year each one starts, oldest first. The name is the field after
 *  the title ("Editor-in-Chief | Complex | ..." or "Sous Chef, The Copper Table, ..."); a parenthetical short
 *  name ("SportsNet New York (SNY)") counts too. */
export function employerStarts(careerText: string): Map<string, { names: string[]; starts: number[] }> {
  const out = new Map<string, { names: string[]; starts: number[] }>();
  for (const raw of careerText.split("\n")) {
    const line = raw.replace(/^[#\s*-]+/, "").trim();
    if (!RANGE.test(line) || /\b(?:universit|college|degree|bachelor|master|diploma|certificat)\w*/i.test(line)) continue;
    const y = line.match(/\b(19[5-9]\d|20\d\d)\b/);
    const parts = line.includes("|") ? line.split("|") : line.split(",");
    const org = (parts[1] ?? "").replace(/\b(19|20)\d\d\b.*$/, "").trim();
    if (!y || !org || org.length < 2) continue;
    const key = norm(org.replace(/\s*\(.*\)$/, ""));
    const base = key.replace(/^the\s+/, "");
    const first = base.split(" ")[0];
    const names = [base, ...(first.length >= 5 && first !== base ? [first] : []), ...[...org.matchAll(/\(([^)]+)\)/g)].map((m) => norm(m[1]))]
      .filter((n) => n.length >= 3 && !/^self/.test(n));
    if (!names.length) continue;
    const e = out.get(key) ?? { names, starts: [] };
    e.starts.push(Number(y[1]));
    out.set(key, e);
  }
  return out;
}

const SEQUENCE = /\b(then|followed by|on the way)\b/i;

/** Code floor for order: a sentence about the person that names two or more of their employers in a sequence
 *  ("Barstool, then Bleacher Report, Complex twice, SNY") in an order no reading of the dates allows. */
export function orderClaims(comp: Comp, careerText: string): ClaimRecord[] {
  const emp = [...employerStarts(careerText).values()];
  if (emp.length < 2) return [];
  const out: ClaimRecord[] = [];
  for (const x of claimSentences(comp)) {
    if (!SEQUENCE.test(x.text) || !/\b(?:you|your|you've|you're)\b/i.test(x.text)) continue;
    const t = norm(x.text);
    const hits: Array<{ at: number; e: (typeof emp)[number]; name: string }> = [];
    for (const e of emp) {
      for (const n of e.names) {
        const m = new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).exec(t);
        if (m) { hits.push({ at: m.index, e, name: n }); break; }
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a.at - b.at);
    // Each named employer must have a start no earlier than the one picked for the name before it.
    let cur = -Infinity;
    let bad: string | null = null;
    for (const h of hits) {
      const next = h.e.starts.filter((s) => s >= cur).sort((a, b) => a - b)[0];
      if (next === undefined) { bad = h.name; break; }
      cur = next;
    }
    if (bad) out.push({ s: x.s, path: x.path, sentence: x.text, claim: `order of employers (${hits.map((h) => h.name).join(", ")})`, kind: "life_event", ok: false, why: `the dates put ${bad} earlier` });
  }
  return out;
}
