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
import { todayLine, careerSpanLine, noSpanLine } from "./index";
import { sentenceSpans, getAt, setAt, personPaths, prosePaths, inventedFacts, type RepairItem } from "./voice-checks";
import { QUESTIONS } from "@/lib/types";
import { careerYears, numberWord, statusForOvr, descriptorTierClash, TIER_FALLBACK, tierFamily } from "./report-facts";
import { durationClaims, answerClaims, numberClaims, dutyClaims, fillerHits, roles } from "./claim-floors";
import { playerClaims } from "./player-facts";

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
  floor?: boolean; // a code floor (numbers, spans, answers, times, order) found it or backs it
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
- an order the dates contradict: a job "after" a degree it came before, a list joined by "then" in the wrong order. A degree with no date counts as coming before the first job; a missing date is never a reason to flag an order.
- "nobody else", "the only", "the first", "best in the building" said of the person as fact.
- a duty, scene or relationship attributed to the person that no résumé line and no quiz answer gives (kind "duty"): teaching or training others ("taught new aides", "trains the cooks"), people calling or routing work to them ("everyone called when it was bad", "hard calls were routed to you"), dealing with customers, patients or clients, running or closing shifts, supervising people, being where people go or drive to. The résumé's own titles and bullets, and the quiz answers read faithfully, support it; a title alone does not support a scene in it. Badge labels, strengths and season lines count here when they state such a duty.
- a career length when the résumé gives no dates (see NO CAREER LENGTH in the message): any "N years", "N seasons", "a decade", "yrs 1-10" about the person is unsupported; so is an age used as a length.
- a word that adds a fact the résumé doesn't give: "part-time", "solo", "from scratch", "award-winning", "district-wide", "for the whole league".

NOT hard facts (never list these): character reads, motives, feelings, habits and patterns ("reads like a series of exits", "quiet refusal", "would rather nobody noticed", "plans for trouble"); a reason or cause given as the scout's take ("still standing because you keep answering the bell"); figurative images ("with a whiteboard and a rubric", "the building is on fire"); badge labels, archetype titles and nicknames (unless one states a duty, above); the quiz answers restated or read; sentences about the basketball player; the comparison itself; the draft pick, round, OVR, STATUS and contract tier (the engine sets those); the career length when it matches YEARS OF EXPERIENCE; a character read that names no duty, scene or person. A sentence framed as the scout's read ("the tape suggests", "reads like", "the scout") is soft unless the words inside it state a wrong number, title, employer, date or event. A line that restates a quiz answer as who they are ("you are the person they call in the crisis" from "they underestimate me until they need me") is soft.

Supported means the résumé or answers state it, or it follows directly from them (a count you can make from the jobs listed, a duration from the dates). A number must stay attached to what the résumé attaches it to ("90% of the decline was old articles" does not support "a 90 percent decline"). "Every", "each", "always" and "never" about their jobs are checked job by job: one counterexample in the résumé makes it unsupported. A when or an order ("in the first week", "the first thing on each desk", "then", "after") needs the résumé to give it. Read verbs strictly: "wrote" is not "owned", "worked on" is not "ran", "helped" is not "led", "rebuilt" is not "built from scratch". An age is unsupported unless the résumé gives it.

Go sentence by sentence. List only the hard facts that do NOT plainly match the résumé; skip the ones that clearly do. For each, write the résumé's own words on it first, then decide. Return JSON only:
{"facts":[{"s":<sentence number>,"span":"<exact words from that sentence, copied character for character, at most 10 words>","resume":"<what the résumé or answers say on this, 12 words max, or 'nothing'>","ok":true|false,"kind":"count|duration|title|employer|superlative|life_event|duty|contradicted"}]}
ok is true when, on a second look, the résumé does support it; false when it does not. If nothing is off, return {"facts":[]}.`;

/** The answers desk: one narrow job, run beside the fact desk (same moment, no added wait). The fact desk
 *  missed "replaced rather than coached up" live when the answer was "Try to coach them up"; badge labels are
 *  exempt there and are not here. */
export const ANSWER_SYSTEM = `You are the answers desk for Career Player Comp, a comedy scouting report that compares a person's career to a basketball player. You get the person's quiz answers (each with its question) and the numbered sentences of the report. Find every sentence that TURNS AROUND or CONTRADICTS a quiz answer.

Count it when:
- a behavior is stated about the person as fact that is the opposite of an answer. Answer "Try to coach them up" vs "replaced rather than coached up", "cuts the weak link", a badge label "Rebuilds Teams Instead Of Coaching Them". Answer "Say it to their face, fast" vs "avoids the hard conversation". Answer "Stay out of it, not my call" vs "steps in".
- an answer is reversed: who thinks what is swapped. "They think I have a plan, I'm improvising" means OTHER PEOPLE think there is a plan and the person says they improvise; "you describe it as a plan" or "your confidence says you planned it" turns that around. "They think I love this, I'm just good at it" means they do not claim to love it; "says she loves the work" turns it around. "They think I run more than I do" means others overrate their reach; "you say you run more than the tape shows" turns it around.
- an answer is stretched into something it doesn't say ("built it from nothing" read as "built every place from nothing").

Do NOT count: the scout's read of the gap between an answer and the résumé when it keeps the answer the right way round; jokes about the player; anything that matches the answer. Badge labels, strengths, weaknesses and season lines all count.

Return JSON only: {"facts":[{"s":<sentence number>,"span":"<exact words from that sentence, character for character, at most 10 words>","resume":"<the answer it turns around>","ok":false,"kind":"contradicted"}]}. If nothing does, return {"facts":[]}.`;

export function answerMessage(comp: Comp, _careerText: string, answers: Partial<QuizAnswers>, sents: ClaimSentence[]): string {
  const ans = Object.entries(answers)
    .filter(([, v]) => typeof v === "string" && v.trim())
    .map(([k, v]) => `- ${QUESTIONS[Number(k.slice(1)) - 1]?.prompt ?? ANSWER_NAMES[k] ?? k} -> "${(v as string).trim()}"`)
    .join("\n");
  return [
    `QUIZ ANSWERS (question -> their answer):\n${ans || "(none)"}`,
    `PLAYER THE REPORT COMPARES THEM TO: ${comp.player_name}`,
    `REPORT SENTENCES:\n${sents.map((x) => `${x.s}. [${x.path}] ${x.text}`).join("\n")}`,
  ].join("\n\n");
}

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
    ...(careerText.trim() ? [careerSpanLine(careerText), noSpanLine(careerText)].filter((l): l is string => !!l) : []),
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
export function claimRepairItems(records: ClaimRecord[], comp?: Comp, filler: Array<{ path: string; text: string; why: string }> = []): RepairItem[] {
  const bad = records.filter((r) => !r.ok);
  const items: RepairItem[] = [];
  // Round 3: a short field (everything but the full report) goes to the repair WHOLE, so it comes back complete
  // and on-voice instead of losing a sentence later. A full-report sentence still goes alone (a paragraph is
  // long, and cutting one sentence from it leaves the paragraph standing).
  const unit = (path: string, sentence: string) => {
    if (!comp || path === "full_report") return sentence;
    const field = getAt(comp, path);
    return typeof field === "string" && field.includes(sentence) ? field : sentence;
  };
  const add = (path: string, text: string, note: string) => {
    const same = items.find((it) => it.path === path && it.text === text);
    if (same) same.notes!.push(note);
    else items.push({ id: String(items.length + 1), path, problems: ["claim"], text, notes: [note] });
  };
  for (const r of bad) {
    const text = unit(r.path, r.sentence);
    const note = `the résumé and answers do not support: ${r.claim}${r.why ? ` (${r.why})` : ""}${r.span ? `, in the words "${r.span}"` : ""}${text !== r.sentence ? `. This passage is the whole field: return it whole, complete and specific, with only supported facts` : ""}`;
    add(r.path, text, note);
  }
  for (const f of filler) {
    if (!comp || !f.text) continue;
    add(f.path, f.path === "full_report" ? f.text : String(getAt(comp, f.path) ?? f.text), `"${f.text}" ${f.why === "a stock filler line" ? "is a stock line that could sit in anyone's report" : f.why}: write this field again from one specific résumé fact`);
  }
  return items;
}

// ---- Backstop -----------------------------------------------------------------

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
  // A sentence that would open its field (or a full_report paragraph) once the cut is made, and that points back
  // at what was cut ("That's the crossover you keep going back to...", r6 Maurice A's card), goes with it. The field
  // then counts as empty, so the rewrite desk writes it whole, and the backstop's headline rule covers it after.
  for (const path of [...new Set(out.map((o) => o.path))]) {
    const field = getAt(comp, path) as string;
    const spans = sentenceSpans(field);
    const cut = new Set(spans.map((sp, i) => (out.some((o) => o.path === path && o.text === field.slice(sp.start, sp.end)) ? i : -1)).filter((i) => i >= 0));
    for (const i of dangling(field, spans, cut)) if (!cut.has(i)) out.push({ path, text: field.slice(spans[i].start, spans[i].end), why: "points back at a sentence that was cut" });
  }
  return out;
}

/** A sentence that opens by pointing back ("That's", "This", "It", "Which"...). */
export const BACKREF = /^["“‘(]?(?:that|this|these|those|it|its|which|such)\b/i;

/** Spans to cut, grown by every sentence that would open its field or paragraph pointing back at a cut one. A
 *  sentence that opened the field before any cut is left alone. */
export function dangling(field: string, spans: Array<{ start: number; end: number }>, cut: Set<number>): Set<number> {
  const out = new Set(cut);
  const breakBefore = (i: number) => i > 0 && /\n/.test(field.slice(spans[i - 1].end, spans[i].start));
  for (let i = 1; i < spans.length; i++) {
    if (out.has(i) || breakBefore(i) || !out.has(i - 1) || !BACKREF.test(field.slice(spans[i].start, spans[i].end))) continue;
    // It would open its paragraph only if everything before it in the paragraph is cut.
    let j = i - 1;
    while (j >= 0 && out.has(j) && !breakBefore(j)) j--;
    if (j < 0 || (out.has(j) && breakBefore(j))) out.add(i);
  }
  return out;
}

/** The résumé's bullet lines, as written ("Ran the line on dinner service for 120 covers a night."). */
export function resumeBullets(careerText: string): Array<{ text: string; role: string }> {
  const out: Array<{ text: string; role: string }> = [];
  let role = "";
  for (const raw of careerText.split("\n")) {
    const line = raw.trim();
    if (/^[-*•]\s+/.test(line)) {
      const t = line.replace(/^[-*•]\s+/, "").replace(/\*\*/g, "").trim();
      if (t.split(/\s+/).length >= 4) out.push({ text: /[.!?]$/.test(t) ? t : `${t}.`, role });
    } else if (line) role = line.replace(/^#+\s*/, "");
  }
  if (out.length) return out;
  // No bullets: the résumé's own sentences that say what was done (a dated title line alone says nothing).
  for (const sp of sentenceSpans(careerText.replace(/\s+/g, " ").trim())) {
    const t = careerText.replace(/\s+/g, " ").trim().slice(sp.start, sp.end).trim();
    if (t.split(/\s+/).length >= 4 && !RANGE.test(t)) out.push({ text: /[.!?]$/.test(t) ? t : `${t}.`, role: "" });
  }
  return out;
}

/** A last-resort line for a field whose every sentence had to go: the résumé bullet closest to what the field
 *  was about, word for word (true by construction, specific, never a stock line). Trimmed at a clause. */
export function factLine(comp: Comp, path: string, was: string, careerText: string): string | null {
  const bullets = resumeBullets(careerText);
  if (!bullets.length) return null;
  const used = JSON.stringify(comp).toLowerCase();
  const season = /^season_stats\.(\d+)\.line$/.exec(path);
  const team = season ? norm(comp.season_stats[Number(season[1])]?.team ?? "") : "";
  // A whole bullet, or a bullet's first clause before a semicolon; never one cut mid-list (live 12/16: a
  // screenshot line that ended "...from the NFL, soccer." read broken).
  const whole = (t: string) => (t.length <= 170 ? t : (() => { const i = t.indexOf(";"); return i > 40 && i <= 170 ? `${t.slice(0, i).trim()}.` : null; })());
  const scored = bullets
    .filter((b) => !used.includes(b.text.toLowerCase().slice(0, 40)) && whole(b.text))
    .map((b) => ({ b, score: overlap(was, b.text) + (team && norm(b.role).includes(team.split(" ")[0] ?? "") ? 1 : 0) }))
    .sort((x, y) => y.score - x.score);
  const pick = scored[0]?.b.text;
  return pick ? whole(pick) : null;
}

// ---- Headline fields (round 5) ------------------------------------------------------

/** Fields a reader sees first and shares: the screenshot line, the card summary, the rating's rationale, the
 *  front-office fit, why this player, the contract and draft notes. A résumé bullet never goes in one (12/17 live:
 *  in 4 of 5 reports a correct line here was swapped for a raw bullet that didn't do the field's job). */
export const HEADLINE = /^(?:screenshot_line|card_summary|ovr_rationale|front_office_fit|why_this_player|contract\.descriptor|draft\.note)$/;

/** A flag strong enough to cut a headline sentence: a code floor found it or backs it, or at least two model
 *  reads agreed. One model read alone is soft (live 12/17: one Haiku vote cut "People see a plan in you; you
 *  say you're improvising", the cook's own answer, stated right). A record with no vote count (made by hand) is firm. */
export const firm = (r: ClaimRecord) => !r.ok && (r.floor === true || r.votes === undefined || (r.votes >= 2 && !undatedOrder(r)));

/** A model flag whose only ground is that a degree carries no date ("degree date not given", "no graduation date
 *  given, so order is unverifiable") is soft, however many reads agree: an undated degree reads as coming before
 *  the first job (12/17 r5b: Maurice B's true Rutgers draft note shipped empty on two such reads). */
const UNDATED = /\b(?:no|not|without)\b[^.;]{0,25}\bdates?\b|\bdates? (?:is |are |was )?not (?:given|listed|stated|shown)|\bundated\b|\bunverifiable\b/i;
const DEGREE = /\b(?:degree|bachelor\w*|master\w*|diploma|graduat\w*|B\.?A\.?|B\.?S\.?|M\.?Ed\.?|MBA|college|universit\w*)\b/i;
export const undatedOrder = (r: ClaimRecord) => !r.floor && UNDATED.test(r.why ?? "") && DEGREE.test(`${r.span ?? r.claim} ${r.why ?? ""}`);

const hitBy = (r: ClaimRecord, path: string, text: string) =>
  !r.ok && r.path === path && (r.span ? norm(text).includes(norm(r.span)) : norm(text) === norm(r.sentence));

/** What a headline field gets when the cut would empty it. Versions newest first (what the stage ended with, then
 *  the repair's, then the draft's): the first one that keeps at least one sentence once its firm-flagged sentences
 *  are out is used, soft-flagged sentences included. A firm-flagged sentence never ships in a headline field (12/17
 *  live, first run: keeping a version "flagged only by model reads" shipped a 3-read reversed answer). When every
 *  version is firm-flagged in every sentence, the screenshot line borrows the card summary's first sentence that
 *  carries no firm flag (written for this person and checked; the share text is never blank); any other field is
 *  left empty. Never a résumé bullet. */
export function headlineKeep(path: string, versions: string[], records: ClaimRecord[], borrow?: { path: string; text: string; others?: string[] }): { text: string; how: "trimmed" | "borrowed" | "draft" | "empty"; from: number; moved?: { start: number; end: number } } {
  // `from` is the index in `versions` as given (0 = newest), so the caller can name it.
  const idx = versions.map((v, i) => (typeof v === "string" && v.trim() && versions.indexOf(v) === i ? i : -1)).filter((i) => i >= 0);
  const clean = (p: string, v: string) => {
    const spans = sentenceSpans(v);
    const out = dangling(v, spans, new Set(spans.map((sp, i) => (records.some((r) => firm(r) && hitBy(r, p, v.slice(sp.start, sp.end))) ? i : -1)).filter((i) => i >= 0)));
    return spans.filter((_, i) => !out.has(i));
  };
  for (const i of idx) {
    const v = versions[i];
    const keep = clean(path, v);
    if (keep.length) return { text: keep.map((sp) => v.slice(sp.start, sp.end).trim()).join(" "), how: "trimmed", from: i };
  }
  if (borrow?.text.trim()) {
    // The borrowed sentence is moved, not copied (12/17 evening: the cook's showed twice). So it must not already
    // sit anywhere else on the page, and the source field must keep another sentence once it is gone; otherwise the
    // next clean sentence is tried, and if none fits the field stays empty.
    const spans = sentenceSpans(borrow.text);
    const seen = new Set((borrow.others ?? []).flatMap((o) => sentenceSpans(o).map((sp) => norm(o.slice(sp.start, sp.end)))));
    const pick = spans.length > 1 ? clean(borrow.path, borrow.text).find((sp) => !seen.has(norm(borrow.text.slice(sp.start, sp.end)))) : undefined;
    if (pick) return { text: borrow.text.slice(pick.start, pick.end).trim(), how: "borrowed", from: -1, moved: { start: pick.start, end: pick.end } };
  }
  // A headline field never ships empty (12/17 r5c). Last resort: the draft's (then the repair's) first sentence that no code floor
  // flags, even if model reads did (r5b: "Fifteen years of steady climbing across six newsrooms", true, three
  // reads). Not a sentence that carries a firm reversed-answer flag ("contradicted"): that's the r5a nurse line
  // three reads caught, and a turned-around answer in a headline is worse than a thin field. Nothing left: empty.
  // The draft first, then the repair's version (r5c run 2: the cook's draft carried a three-read "contradicted"
  // flag, and the repair's true "a 2020 readers poll win" line had only model reads). Never the rewrite when an
  // earlier version exists: r5b's Maurice B rewrite was the garbled "one-year gap" line.
  // (Index 0 stands for the repair too when no rewrite changed the field: identical versions keep their first index.)
  for (const last of (idx.includes(1) ? idx.filter((i) => i > 0) : idx).reverse()) {
    const v = versions[last];
    // Floors ran on the draft itself, so a floor record counts here only on the exact sentence it was made on (r5b:
    // the repair's "Fifteen years ... to ESPN" floor flag matched the draft's true "Fifteen years ... six newsrooms"
    // by its two-word span).
    const floorOn = (r: ClaimRecord, t: string) => !r.ok && r.floor === true && r.path === path && norm(r.sentence) === norm(t);
    // Not a sentence that opens by pointing back at the ones skipped before it (r6 Maurice A).
    const sp = sentenceSpans(v).find((x, i) => !(i > 0 && BACKREF.test(v.slice(x.start, x.end))) && !records.some((r) => floorOn(r, v.slice(x.start, x.end)) || (firm(r) && r.kind === "contradicted" && hitBy(r, path, v.slice(x.start, x.end)))));
    if (sp) return { text: v.slice(sp.start, sp.end).trim(), how: "draft", from: last };
  }
  return { text: "", how: "empty", from: -1 };
}

// ---- Never-empty fallback (12/17 r7) -----------------------------------------------

export const HEADLINE_PATHS = ["screenshot_line", "card_summary", "ovr_rationale", "front_office_fit", "why_this_player", "contract.descriptor", "draft.note"] as const;

/** The first and latest dated roles, how many employers, and the career length, from the résumé alone. */
export function resumeFacts(careerText: string, now: Date = new Date()): { years: number | null; first: { title: string; org: string } | null; latest: { title: string; org: string } | null; employers: number; firstYear: number | null } {
  const split = (head: string) => {
    const bar = head.includes("|");
    const parts = (bar ? head.split("|") : head.split(",")).map((x) => x.trim()).filter(Boolean);
    const title = parts[0] ?? "";
    const org = (bar ? parts[1] : parts.slice(1).find((x) => !/^then\b/i.test(x))) ?? "";
    return { title, org: org.replace(/\s*\(.*?\)\s*$/, "").trim() };
  };
  const rs = roles(careerText, now);
  const parsed = rs.map((r) => ({ ...split(r.text), year: Math.floor(r.start) })).filter((r) => r.title);
  const orgs = new Set(parsed.map((r) => norm(r.org)).filter(Boolean));
  const cy = careerYears(careerText, now);
  return { years: cy ? cy.years : null, first: parsed[0] ?? null, latest: parsed[parsed.length - 1] ?? null, employers: orgs.size, firstYear: parsed[0]?.year ?? null };
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** One plain, true sentence for a blank headline field, shaped for it. Only the résumé's career length, its first
 *  and latest dated roles and its employer count go in; no adjectives. With none of those it says the comp's OVR
 *  band (the same wording as STATUS); with no OVR either, a flat line. Never an empty string. */
export function neverEmpty(path: string, comp: Comp, careerText: string, now: Date = new Date()): string {
  const f = resumeFacts(careerText, now);
  const at = (r: { title: string; org: string }) => (r.org ? `${r.title} at ${r.org}` : r.title);
  // The span is the whole career and the roles are its ends, said apart: "eighteen seasons from dishwasher to
  // owner" reads as the climb's length, which can be wrong (12/17 r7 cook: that climb was 11 years).
  const span = f.years ? `${numberWord(f.years)} seasons on the résumé` : null;
  const arc = f.first && f.latest && (f.first.title !== f.latest.title || f.first.org !== f.latest.org) ? `starting as ${at(f.first)}, latest as ${at(f.latest)}` : f.latest ? `as ${at(f.latest)}` : null;
  const emp = f.employers >= 2 ? `${numberWord(f.employers)} employers` : null;
  const name = String(comp.player_name ?? "").trim();
  const band = typeof comp.ovr === "number" ? `An overall of ${comp.ovr} puts this career in the ${statusForOvr(comp.ovr)} band.` : "";
  const flat = "This report rates the career on the résumé as written.";
  const plain = (withEmp: boolean) => {
    const head = [span, withEmp && emp ? `across ${emp}` : ""].filter(Boolean).join(" ");
    return head && arc ? `${head}, ${arc}` : head || arc || "";
  };
  let out = "";
  switch (path) {
    case "ovr_rationale": { const b = plain(true); out = b ? `${cap(b)}.` : ""; break; }
    case "screenshot_line": out = arc ? `${cap(arc)}${span ? `, with ${span}` : ""}.` : span ? `${cap(span)}.` : ""; break;
    case "card_summary": { const b = plain(true); out = b ? `${cap(b)}.` : ""; break; }
    case "why_this_player": { const b = plain(false); out = b ? `${name ? `${name} is the comp for a career of ` : "The comp fits a career of "}${b}.` : ""; break; }
    case "front_office_fit": { const b = plain(true); out = b ? `A front office reads ${b}.` : ""; break; }
    case "contract.descriptor": { const b = plain(false); out = b ? `${cap(b)}.` : ""; if (out && descriptorTierClash(out, comp.ovr ?? 0).length) out = ""; break; }
    case "draft.note": out = f.first ? `The first dated role on the résumé is ${at(f.first)}${f.firstYear ? `, from ${f.firstYear}` : ""}.` : ""; break;
  }
  if (out) return out;
  if (path === "contract.descriptor" && typeof comp.ovr === "number") return TIER_FALLBACK[tierFamily(statusForOvr(comp.ovr))];
  return band || flat;
}

/** Two badge names that say the same thing: equal once lowercased, or sharing at least 70% of their words once
 *  stopwords and units are out (12/17 r6 nurse: "Cut The ED Wait 4.1 To 2.9" and "Cut ED Wait From 4.1 To 2.9
 *  Hours" on one report). */
const BADGE_STOP = new Set(["the", "a", "an", "of", "to", "from", "by", "in", "on", "at", "for", "and", "with", "your", "you", "it", "hours", "hour", "hrs", "years", "year", "percent", "pct", "points"]);
const badgeWords = (t: string) => new Set((norm(t).match(/\d+(?:\.\d+)?|[a-z][a-z'-]*/g) ?? []).map((w) => w.replace(/'s$/, "")).filter((w) => !BADGE_STOP.has(w)));
export function sameBadge(a: string, b: string): boolean {
  if (norm(a) === norm(b)) return true;
  const A = badgeWords(a), B = badgeWords(b);
  if (A.size < 2 || B.size < 2) return false;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size) >= 0.7;
}

/** No two badges on a report with the same name. Of a near-duplicate pair, the badge whose name fits its own
 *  earned_by less gets an earlier version's name for that badge (the repair's, then the draft's) when it is not
 *  flagged and clashes with no other badge; failing that, a name from its own earned_by, the way the backstop
 *  names a badge. Returns the badges renamed. */
export function dedupeBadges(comp: Comp, records: ClaimRecord[], earlier: Comp[] = []): number[] {
  const fit = (i: number) => { const L = badgeWords(comp.badges[i].label), E = badgeWords(comp.badges[i].earned_by); let n = 0; for (const w of L) if (E.has(w)) n++; return L.size ? n / L.size : 0; };
  const clashes = (i: number, label: string) => comp.badges.some((b, k) => k !== i && sameBadge(b.label, label));
  const renamed: number[] = [];
  for (let i = 0; i < comp.badges.length; i++) {
    for (let k = i + 1; k < comp.badges.length; k++) {
      if (!sameBadge(comp.badges[i].label, comp.badges[k].label)) continue;
      const x = fit(k) <= fit(i) ? k : i;
      const path = `badges.${x}.label`;
      const old = earlier.map((c) => c.badges?.[x]?.label).find((l): l is string => typeof l === "string" && !!l.trim() && !clashes(x, l) && !records.some((r) => firm(r) && hitBy(r, path, l)));
      comp.badges[x].label = old ?? titleCase((comp.badges[x].earned_by.match(/[A-Za-z0-9'’-]+/g) ?? []).slice(0, 4).join(" "));
      renamed.push(x);
    }
  }
  return renamed;
}

const titleCase = (t: string) => t.split(/\s+/).map((w) => (w.length > 3 || /^\d/.test(w) ? w[0].toUpperCase() + w.slice(1) : w.toLowerCase())).join(" ");

/** Cut the sentences that still carry a flagged fact, without ever padding. A field with other sentences just
 *  loses the one (paragraph breaks stay); a strengths or weaknesses entry is dropped while another is left;
 *  a field left with nothing gets the résumé's own closest bullet (a badge whose label had to go too gets a
 *  label made from that bullet). No stock lines. Returns what was cut, for the log. */
export function backstopClaims(comp: Comp, records: ClaimRecord[], careerText = "", earlier: Comp[] = [], now: Date = new Date()): { comp: Comp; cut: Array<{ path: string; text: string; why: string }>; kept: Array<{ path: string; text: string; why: string }> } {
  const out = structuredClone(comp);
  const cut = survivors(out, records);
  const kept: Array<{ path: string; text: string; why: string }> = [];
  const drop: Record<"strengths" | "weaknesses", Set<number>> = { strengths: new Set(), weaknesses: new Set() };
  const emptied: Array<{ path: string; was: string }> = [];
  for (const c of cut) {
    const field = getAt(out, c.path) as string;
    const spans = sentenceSpans(field);
    const sp = spans.find((x) => field.slice(x.start, x.end) === c.text);
    if (spans.length > 1 && sp) {
      // Take the sentence out where it sits, so the paragraph breaks around it stay.
      const rest = (field.slice(0, sp.start) + field.slice(sp.end)).replace(/[ \t]{2,}/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      setAt(out, c.path, rest);
      continue;
    }
    const arr = /^(strengths|weaknesses)\.(\d+)$/.exec(c.path);
    if (arr) {
      drop[arr[1] as "strengths" | "weaknesses"].add(Number(arr[2]));
      continue;
    }
    emptied.push({ path: c.path, was: field });
  }
  for (const e of emptied) {
    if (e.path === "archetype_title") continue; // a title stays; the checker never lists one
    if (HEADLINE.test(e.path)) {
      // Round 5: a headline field is never handed a résumé bullet. Work from the whole field as it stood before
      // any cut (a two-sentence field loses its first sentence above before the second empties it).
      const others: string[] = [];
      const walk = (v: unknown, p: string) => {
        if (typeof v === "string") { if (p !== "screenshot_line" && p !== "card_summary") others.push(v); }
        else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}.${i}`));
        else if (v && typeof v === "object") for (const [k2, x] of Object.entries(v)) walk(x, p ? `${p}.${k2}` : k2);
      };
      if (e.path === "screenshot_line") walk(out, "");
      const k = headlineKeep(e.path, [String(getAt(comp, e.path) ?? ""), ...earlier.map((c) => String(getAt(c, e.path) ?? ""))], records,
        e.path === "screenshot_line" ? { path: "card_summary", text: String(getAt(out, "card_summary") ?? ""), others } : undefined);
      setAt(out, e.path, k.text);
      if (k.moved) {
        const cs = String(getAt(out, "card_summary") ?? "");
        setAt(out, "card_summary", (cs.slice(0, k.moved.start) + cs.slice(k.moved.end)).replace(/\s{2,}/g, " ").trim());
      }
      const ks = sentenceSpans(k.text).map((sp) => norm(k.text.slice(sp.start, sp.end)));
      for (let i = cut.length - 1; i >= 0; i--) {
        if (cut[i].path === e.path && ks.includes(norm(cut[i].text))) kept.push(...cut.splice(i, 1).map((c) => ({ ...c, why: `${c.why} (kept: ${k.how === "draft" ? "model reads only, no code floor; a headline field never ships empty" : "one model read, no code floor"})` })));
      }
      if (k.from > 0 || k.how !== "trimmed") kept.push({ path: e.path, text: k.text, why: k.how === "empty" ? "every version flagged by a code floor or a reversed answer in every sentence; left empty" : k.how === "borrowed" ? "every version firm-flagged; borrowed the card summary's first clean sentence" : k.how === "draft" ? `every version firm-flagged; kept the ${k.from === 1 ? "repair's" : "draft's"} first sentence no code floor flags (model reads only)` : `went back to an earlier version (${k.from === 1 ? "the repair's" : "the draft's"})` });
      continue;
    }
    const badge = /^badges\.(\d+)\.(label|earned_by)$/.exec(e.path);
    if (badge && badge[2] === "label") {
      const eb = out.badges[Number(badge[1])].earned_by;
      const words = (eb.match(/[A-Za-z0-9'’-]+/g) ?? []).slice(0, 4).join(" ");
      if (words) out.badges[Number(badge[1])].label = titleCase(words);
      continue;
    }
    const line = factLine(out, e.path, e.was, careerText);
    if (line) setAt(out, e.path, line);
    if (badge && line && emptied.some((x) => x.path === `badges.${badge[1]}.label`)) {
      out.badges[Number(badge[1])].label = titleCase((line.match(/[A-Za-z0-9'’-]+/g) ?? []).slice(0, 4).join(" "));
    }
  }
  for (const k of ["strengths", "weaknesses"] as const) {
    if (!drop[k].size) continue;
    const left = out[k].filter((_, i) => !drop[k].has(i));
    out[k] = left.length ? left : out[k].slice(0, 1).map((t, i) => factLine(out, `${k}.${i}`, t, careerText) ?? t);
  }
  // Never-empty floor (12/17 r7): a headline field that is still blank after every step gets one plain sentence
  // built from the résumé's own facts. Runs last so nothing above can undo it.
  for (const path of HEADLINE_PATHS) {
    if ((path === "contract.descriptor" && !out.contract) || (path === "draft.note" && !out.draft)) continue;
    if (String(getAt(out, path) ?? "").trim()) continue;
    const text = neverEmpty(path, out, careerText, now);
    setAt(out, path, text);
    kept.push({ path, text, why: "every version was cut or left blank; filled with a plain sentence built from the résumé's facts" });
  }
  for (const i of dedupeBadges(out, records, earlier)) kept.push({ path: `badges.${i}.label`, text: out.badges[i].label, why: "renamed: its name nearly matched another badge's" });
  return { comp: out, cut, kept };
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
  opts: { chunks?: number; samples?: number; only?: (s: ClaimSentence) => boolean; minVotes?: number; system?: string; message?: typeof claimMessage } = {},
): Promise<{ claims: ClaimRecord[] | null; calls: number; failed: number }> {
  const sents = claimSentences(comp);
  const look = opts.only ? sents.filter(opts.only) : sents;
  if (!look.length) return { claims: [], calls: 0, failed: 0 };
  const runs = chunkSentences(look, opts.chunks ?? 2).flatMap((c) => Array.from({ length: opts.samples ?? 2 }, () => c));
  const results = await Promise.all(runs.map(async (chunk) => {
    try {
      return parseClaims(await call(opts.system ?? CLAIM_SYSTEM, (opts.message ?? claimMessage)(comp, careerText, answers, chunk)), sents);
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

// ---- The field rewrite (round 3) ---------------------------------------------------

/** One field (or one full_report paragraph, or one badge's label and earned_by together) to write again whole. */
export type RewriteUnit = { id: string; path: string; para?: number; text: string; label?: string; earned_by?: string; problems: string[] };

const JOBS: Array<[RegExp, string]> = [
  [/^screenshot_line$/, "one sentence, the line people screenshot: a specific, funny read of this career"],
  [/^card_summary$/, "one or two short sentences that sum up this career on the card"],
  [/^ovr_rationale$/, "one or two sentences on why the rating sits where it does, from the record"],
  [/^front_office_fit$/, "one sentence: the kind of organization that should sign this person, and why"],
  [/^why_this_player$/, "one or two sentences tying the player's career to this person's; name the player"],
  [/^full_report$/, "one paragraph of the scouting report; keep the paragraph's point and roughly its length"],
  [/^badges\.\d+$/, "a badge: a short Title Case label (2 to 6 words) and one earned_by sentence that shows how the résumé earned it"],
  [/^strengths\.\d+$/, "one short strength line"],
  [/^weaknesses\.\d+$/, "one short weakness line, roast welcome"],
  [/^season_stats\.\d+\.line$/, "a short stat line for this one job, from that job's résumé lines (the year and team print beside it)"],
  [/^contract\.descriptor$/, "a short deal description that fits the report's STATUS"],
  [/^draft\.note$/, "a short note on the draft slot"],
];
const jobOf = (path: string) => JOBS.find(([re]) => re.test(path))?.[1] ?? "the same kind of line";

/** The units to rewrite: every field that still holds a flagged sentence or a filler line. A full_report
 *  problem rewrites only its paragraph; a badge goes as label plus earned_by. */
export function rewriteUnits(comp: Comp, bad: Array<{ path: string; text: string; why: string }>): RewriteUnit[] {
  const units: RewriteUnit[] = [];
  for (const b of bad) {
    const badge = /^badges\.(\d+)\.(label|earned_by)$/.exec(b.path);
    if (b.path === "archetype_title") continue;
    let key: { path: string; para?: number };
    if (badge) key = { path: `badges.${badge[1]}` };
    else if (b.path === "full_report") {
      const paras = comp.full_report.split(/\n\s*\n/);
      const i = paras.findIndex((p) => p.includes(b.text.trim()));
      key = { path: "full_report", para: i < 0 ? 0 : i };
    } else key = { path: b.path };
    let u = units.find((x) => x.path === key.path && x.para === key.para);
    if (!u) {
      const id = String(units.length + 1);
      if (badge) {
        const bd = comp.badges[Number(badge[1])];
        u = { id, path: key.path, text: `${bd.label}: ${bd.earned_by}`, label: bd.label, earned_by: bd.earned_by, problems: [] };
      } else if (key.path === "full_report") {
        u = { id, path: key.path, para: key.para, text: comp.full_report.split(/\n\s*\n/)[key.para!] ?? "", problems: [] };
      } else u = { id, path: key.path, text: String(getAt(comp, key.path) ?? ""), problems: [] };
      units.push(u);
    }
    u.problems.push(b.text ? `"${b.text}": ${b.why}` : b.why);
  }
  return units;
}

export const REWRITE_SYSTEM = `You are the rewrite desk for Career Player Comp, a comedy product that compares a person's career to one NBA or WNBA player in a scouting report. Some fields of a finished report still state something the résumé and quiz answers do not support, or say nothing at all. Each unit below is one whole field (or one paragraph of the full report, or one badge). Write each unit again from scratch so it reads complete and lands on its own.

Rules:
- Use only facts in the RESUME, the DATED LINES and the QUIZ ANSWERS. Every number, year, length of time, count, title, employer, place, team size, award and "first/only/every/never" must be in them, attached to the same thing they attach it to. When you give a length of time, take it from the DATED LINES. No order words ("then", "after", "before", "went on to") unless the dates give that order.
- A quiz answer is the person's own words: never turn it around (if they answered "Try to coach them up", they coach them up; if they answered "They think I have a plan, I'm improvising", other people see the plan and they say they improvise).
- Drop the unsupported thing entirely; do not restate it in other words.
- Keep the report's voice: second person ("you"), dry, specific, a scout's read. A read of their character can stay as the scout's read ("reads like", "the tape suggests"). The funny part ends the sentence.
- Never write a generic line that could sit in anyone's report ("The tape speaks for itself", "Shows up on the film", "The scout liked the film"). Every unit names something specific from this résumé.
- Keep the unit's job (given) and roughly its length. A badge returns {"label": "...", "earned_by": "..."}; every other unit returns a string.
- No "it's not X, it's Y" shapes, no advice, no count of employers.

Return JSON only: {"<id>": "<text>" or {"label": "...", "earned_by": "..."}, ...} with one entry for every id.`;

export function rewriteMessage(comp: Comp, units: RewriteUnit[], careerText: string, answers: Partial<QuizAnswers>): string {
  const ans = Object.entries(answers)
    .filter(([, v]) => typeof v === "string" && v.trim())
    .map(([k, v]) => `${QUESTIONS[Number(k.slice(1)) - 1]?.prompt ?? ANSWER_NAMES[k] ?? k} -> "${(v as string).trim()}"`);
  return JSON.stringify({
    player: comp.player_name,
    status: (comp as Comp & { status?: string }).status,
    resume: careerText,
    dated_lines: datedLines(careerText),
    quiz_answers: ans,
    units: units.map((u) => ({
      id: u.id, field: u.para !== undefined ? `full_report paragraph ${u.para + 1}` : u.path, job: jobOf(u.path),
      ...(u.label !== undefined ? { label: u.label, earned_by: u.earned_by } : { text: u.text }),
      ...(/^season_stats\.(\d+)/.test(u.path) ? { season: comp.season_stats[Number(/^season_stats\.(\d+)/.exec(u.path)![1])] && `${comp.season_stats[Number(/^season_stats\.(\d+)/.exec(u.path)![1])].year} ${comp.season_stats[Number(/^season_stats\.(\d+)/.exec(u.path)![1])].team}` } : {}),
      problems: u.problems,
    })),
  });
}

/** Put the rewrites in a copy of the comp. A unit is refused (left as it was, for the backstop) when its
 *  rewrite is missing or empty, names a fact in neither the résumé nor the report, or is a filler line. */
export function applyRewrites(comp: Comp, units: RewriteUnit[], reply: string, careerText: string): { comp: Comp; applied: string[]; rejected: Record<string, string>; rewrites: Record<string, string> } {
  const out = structuredClone(comp);
  const rejected: Record<string, string> = {};
  const rewrites: Record<string, string> = {};
  const applied: string[] = [];
  let got: Record<string, unknown> = {};
  try {
    got = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
  } catch {
    for (const u of units) rejected[u.id] = "unreadable reply";
    return { comp: out, applied, rejected, rewrites };
  }
  for (const u of units) {
    const v = got[u.id];
    const badge = /^badges\.(\d+)$/.exec(u.path);
    const parts: Array<{ path: string; text: string; label: boolean }> = [];
    if (badge) {
      const o = (v ?? {}) as { label?: unknown; earned_by?: unknown };
      if (typeof o.label !== "string" || typeof o.earned_by !== "string" || !o.label.trim() || !o.earned_by.trim()) { rejected[u.id] = "missing"; continue; }
      let label = o.label.trim();
      // Never two badges with one name (12/17 r5c: the cook's rewrite named badge 3 "Prep List Poet", badge 2's
      // label). A clash takes its label from its own earned_by, the way the backstop names a badge.
      if (out.badges.some((b, i) => i !== Number(badge[1]) && sameBadge(b.label, label))) label = titleCase((o.earned_by.match(/[A-Za-z0-9'’-]+/g) ?? []).slice(0, 4).join(" "));
      parts.push({ path: `badges.${badge[1]}.label`, text: label, label: true }, { path: `badges.${badge[1]}.earned_by`, text: o.earned_by.trim(), label: false });
    } else {
      if (typeof v !== "string" || !v.trim()) { rejected[u.id] = "missing"; continue; }
      parts.push({ path: u.path, text: v.trim().replace(/\s*\n+\s*/g, " "), label: false });
    }
    const invented = parts.flatMap((p) => inventedFacts(p.text, careerText, comp, p.label));
    if (invented.length) { rejected[u.id] = `invented: ${invented.join(", ")} in "${parts.map((p) => p.text).join(" | ").slice(0, 300)}"`; continue; }
    const trial = structuredClone(out);
    for (const p of parts) {
      if (u.para !== undefined) {
        const paras = trial.full_report.split(/\n\s*\n/);
        paras[u.para] = p.text;
        trial.full_report = paras.join("\n\n");
      } else setAt(trial, p.path, p.text);
    }
    const filler = fillerHits(trial).filter((f) => parts.some((p) => p.path === f.path || (u.para !== undefined && f.path === "full_report" && p.text.includes(f.text))));
    if (filler.length) { rejected[u.id] = `filler: ${filler[0].text}`; continue; }
    Object.assign(out, trial);
    applied.push(u.id);
    rewrites[u.id] = parts.map((p) => p.text).join(" | ");
  }
  return { comp: out, applied, rejected, rewrites };
}

export type ClaimStage = {
  comp: Comp;
  claims: ClaimRecord[];      // what the first check (plus the code floors) found in the draft
  verify: ClaimRecord[];      // hard facts the re-check found in the repair's new sentences
  rewrite: { units: RewriteUnit[]; applied: string[]; rejected: Record<string, string>; rewrites: Record<string, string>; verify: ClaimRecord[] };
  cut: Array<{ path: string; text: string; why: string }>;
  kept: Array<{ path: string; text: string; why: string }>; // headline sentences the backstop would have cut but kept (round 5)
  filler: Array<{ path: string; text: string; why: string }>; // what the filler check still finds at the end (should be none)
  checkOk: boolean;
  calls: number;
  ms: { check: number; repair: number; verify: number; rewrite: number };
};

const key = (path: string, text: string) => `${path}\u0000${norm(text)}`;

/** Every code floor, run over some of the comp's sentences. */
export function floors(comp: Comp, careerText: string, answers: Partial<QuizAnswers>, only?: Set<string>): ClaimRecord[] {
  const sents = claimSentences(comp).filter((x) => !only || only.has(key(x.path, x.text)));
  const inScope = (r: ClaimRecord) => !only || only.has(key(r.path, r.sentence));
  return [
    ...timesClaims(comp, careerText).filter(inScope),
    ...orderClaims(comp, careerText).filter(inScope),
    ...durationClaims(comp, careerText, sents),
    ...answerClaims(comp, answers, sents),
    ...numberClaims(comp, careerText, answers, sents),
    ...dutyClaims(comp, careerText, answers, sents),
    ...playerClaims(comp, sents),
  ].map((r) => ({ ...r, floor: true }));
}

function addUnique(into: ClaimRecord[], more: ClaimRecord[]) {
  for (const f of more) if (!into.some((c) => !c.ok && c.path === f.path && c.sentence === f.sentence && norm(c.span ?? c.claim) === norm(f.span ?? f.claim))) into.push(f);
}

/** Re-read sentences a model just wrote: the fact desk (3 reads) and the answers desk (1 read), at once. */
async function recheck(comp: Comp, careerText: string, answers: Partial<QuizAnswers>, call: ClaimCall, fresh: Set<string>, samples: number, answerDesk = false) {
  if (!fresh.size) return { claims: [] as ClaimRecord[], calls: 0 };
  const only = (x: ClaimSentence) => fresh.has(key(x.path, x.text));
  const [a, b] = await Promise.all([
    runClaimCheck(comp, careerText, answers, call, { chunks: 1, samples, minVotes: 1, only }),
    answerDesk
      ? runClaimCheck(comp, careerText, answers, call, { chunks: 1, samples: 1, minVotes: 1, only, system: ANSWER_SYSTEM, message: answerMessage })
      : Promise.resolve({ claims: [] as ClaimRecord[], calls: 0, failed: 0 }),
  ]);
  // The answers desk is narrow: one read of it counts as much as two of the fact desk.
  const fromAnswers = (b.claims ?? []).map((r) => ({ ...r, votes: Math.max(r.votes ?? 1, 2) }));
  return { claims: [...(a.claims ?? []), ...fromAnswers], calls: a.calls + b.calls };
}

/** The whole claim stage, network injected:
 *  1. check the draft: the fact desk (sentences in 3 runs x 3 reads) and the answers desk (2 reads), all at
 *     once, unioned, plus the code floors (counts, order, durations, quiz answers);
 *  2. hand the flagged facts to `repair` (which also does the voice fixes and decides whether a call is needed);
 *  3. re-check only the sentences the repair wrote;
 *  4. any field that still holds a flagged fact, or a filler line, is written again whole in ONE rewrite call
 *     (`rewrite`), and those new sentences are re-checked once;
 *  5. whatever still carries a flagged fact is cut without padding (see backstopClaims).
 *  Every step fails open. */
export async function runClaimStage(
  draft: Comp,
  careerText: string,
  answers: Partial<QuizAnswers>,
  call: ClaimCall,
  repair: (comp: Comp, items: RepairItem[]) => Promise<Comp>,
  opts: { chunks?: number; samples?: number; verifySamples?: number; verifyVotes?: number; rewrite?: ClaimCall; answerDesk?: boolean } = {},
): Promise<ClaimStage> {
  const t0 = Date.now();
  // The answers desk (ANSWER_SYSTEM) is off by default: in replay it flagged faithful restatements of the answers
  // as often as reversals, which doubled the repair. The code floor (answerClaims) carries the reversals.
  const [first, ans] = await Promise.all([
    runClaimCheck(draft, careerText, answers, call, { chunks: opts.chunks ?? 3, samples: opts.samples ?? 3 }),
    opts.answerDesk
      ? runClaimCheck(draft, careerText, answers, call, { chunks: 1, samples: 2, system: ANSWER_SYSTEM, message: answerMessage })
      : Promise.resolve({ claims: [] as ClaimRecord[], calls: 0, failed: 0 }),
  ]);
  const claims = [...(first.claims ?? [])];
  addUnique(claims, ans.claims ?? []);
  for (const f of floors(draft, careerText, answers)) {
    // A floor's note (the résumé's real span, the answer) is worth more to the repair than the model's.
    const same = claims.find((c) => c.path === f.path && c.sentence === f.sentence && !c.ok);
    if (same) Object.assign(same, { why: `${same.why ? `${same.why}; ` : ""}${f.why}`, floor: true });
    else claims.push(f);
  }
  const t1 = Date.now();
  const repaired = await repair(draft, claimRepairItems(claims, draft, fillerHits(draft)));
  const t2 = Date.now();
  const fresh = changedSentences(draft, repaired);
  const second = await recheck(repaired, careerText, answers, call, fresh, opts.verifySamples ?? 3, opts.answerDesk);
  // A rewrite of a sentence that had a hard fact flagged is cut on one vote (the repair often rephrases the same
  // slip); any other rewrite needs most calls to agree, so one call's noise can't cut it.
  // A rewrite is cut on one re-check vote only when that vote flags the same fact again (its words overlap a span
  // flagged in the draft); anything else needs most reads to agree. Round 3: the old rule (any overlap with the
  // flagged sentence) cut whole-field rewrites that were right ("Dishwasher to owner in eleven years").
  const bad = claims.filter((c) => !c.ok);
  const verifiedSpans = new Set<string>();
  durationClaims(repaired, careerText, claimSentences(repaired), undefined, verifiedSpans);
  const overruled = (r: ClaimRecord) => [...verifiedSpans].some((k) => {
    const [p, raw] = k.split("\u0000");
    return p === r.path && !!r.span && (norm(r.span).includes(raw) || raw.includes(norm(r.span)));
  });
  const verify = second.claims.filter((r) => !overruled(r) && ((r.votes ?? 0) >= (opts.verifyVotes ?? 2)
    || bad.some((c) => c.path === r.path && overlap(c.span ?? c.claim, r.span ?? r.claim) >= 0.5)));
  addUnique(verify, floors(repaired, careerText, answers, fresh));
  const t3 = Date.now();

  // 4. One rewrite pass for every field still carrying a flagged fact or a filler line.
  let comp = repaired;
  const rw: ClaimStage["rewrite"] = { units: [], applied: [], rejected: {}, rewrites: {}, verify: [] };
  let calls = first.calls + ans.calls + second.calls;
  // Only a field the cut would leave empty goes to the rewrite desk (a sentence out of a longer field just goes).
  const surv = survivors(repaired, [...claims, ...verify]);
  const empties = surv.filter((sv) => {
    if (/^(strengths|weaknesses)\.\d+$/.test(sv.path)) return false;
    const field = getAt(repaired, sv.path);
    if (typeof field !== "string") return false;
    const all = sentenceSpans(field).map((sp) => field.slice(sp.start, sp.end));
    return all.every((t) => surv.some((o) => o.path === sv.path && o.text === t));
  });
  const left = [...empties, ...fillerHits(repaired)];
  if (left.length && opts.rewrite) {
    rw.units = rewriteUnits(repaired, left);
    try {
      const r = applyRewrites(repaired, rw.units, await opts.rewrite(REWRITE_SYSTEM, rewriteMessage(repaired, rw.units, careerText, answers)), careerText);
      Object.assign(rw, { applied: r.applied, rejected: r.rejected, rewrites: r.rewrites });
      comp = r.comp;
    } catch (err) {
      for (const u of rw.units) rw.rejected[u.id] = `call failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    calls += 1;
    const fresh2 = changedSentences(repaired, comp);
    const third = await recheck(comp, careerText, answers, call, fresh2, opts.verifySamples ?? 3, opts.answerDesk);
    calls += third.calls;
    // Two reads must agree, or one read must flag the same fact again (its words overlap a flagged span).
    const flagged = [...claims, ...verify].filter((c) => !c.ok);
    const ok2 = new Set<string>();
    durationClaims(comp, careerText, claimSentences(comp), undefined, ok2);
    rw.verify = third.claims.filter((r) => ![...ok2].some((k) => { const [p, raw] = k.split("\u0000"); return p === r.path && !!r.span && (norm(r.span).includes(raw) || raw.includes(norm(r.span))); })
      && ((r.votes ?? 0) >= 2 || flagged.some((c) => overlap(c.span ?? c.claim, r.span ?? r.claim) >= 0.5)));
    addUnique(rw.verify, floors(comp, careerText, answers, fresh2));
  }
  const t4 = Date.now();
  const b = backstopClaims(comp, [...claims, ...verify, ...rw.verify], careerText, [repaired, draft]);
  return {
    comp: b.comp, claims, verify, rewrite: rw, cut: b.cut, kept: b.kept, filler: fillerHits(b.comp), checkOk: first.claims !== null, calls,
    ms: { check: t1 - t0, repair: t2 - t1, verify: t3 - t2, rewrite: t4 - t3 },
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
    hits.sort((a, b) => a.at - b.at);
    // Only the sequence counts: from the employer just before the first "then" to the end. A plain list followed
    // by "then a year building" is not an order claim.
    const seqAt = t.search(SEQUENCE);
    const before = hits.filter((h) => h.at < seqAt);
    hits.splice(0, Math.max(0, before.length - 1));
    if (hits.length < 2) continue;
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
