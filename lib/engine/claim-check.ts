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

export type ClaimKind = "count" | "year" | "title" | "employer" | "team_size" | "ranking" | "superlative" | "behavior";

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

export const CLAIM_SYSTEM = `You are the fact desk for Career Player Comp, a comedy product that compares a person's career to one NBA or WNBA player in a scouting report. You get the person's résumé, their quiz answers, and the numbered sentences of the finished report. List every specific claim the report makes ABOUT THE PERSON and mark each supported or not.

What counts as a claim about the person:
- count: how many jobs, teams, products, launches, times they did something ("six times", "four outlets", "three launches").
- year: a year, a span, how long they held something.
- title: a job title or level, or how senior a seat was ("top editorial seats", "ran the desk").
- employer: an employer, outlet, school or product named as theirs.
- team_size: how many people they led, managed or worked with.
- ranking: a rank, award, standing or comparison to others ("one of the best", "first in the building").
- superlative: top, best, biggest, only, first, elite, and the like, about them or their work.
- behavior: something they did or do, stated as fact: a habit, a pattern, a reason ("handed it off when bored", "left once the room was built", "every time", "always", "wrote the playbook").

Supported means the résumé or the quiz answers state it, or it follows directly from them: the same number, the same title, a count you can make from the dates and jobs listed. Not supported: a number or count the résumé does not give; a bigger title or higher standing than the résumé gives (a Senior Deputy Editor is not "a top editorial seat" unless the résumé says so); a habit, motive or pattern the résumé and answers do not state; a joke whose literal reading is a false specific fact ("built a team from nothing six times" is a count claim). A joke wrapper does not excuse a number or a behavior.

Do NOT list: sentences about the basketball player; the comparison itself; a read framed as the scout's opinion ("reads like", "the tape suggests", "I'd bet", "feels like", "looks like"); plain figurative lines with no checkable fact; the career length when the résumé's dates give it; a quiz answer restated as the person's own self-view ("you say you...", "by your own account"). A flat statement of a pattern ("you coach people into spots you'd already decided") is a behavior claim: list it, and mark it unsupported unless the résumé or answers say it.

Check these closely, because they are where reports slip:
- Durations and counts are checked against the dates and TODAY below. "2023 to present" is more than three years, not "one year". A figure the report rounds or reshapes ("a full hour and a quarter" for a drop the résumé gives as 1.2 hours) is a different figure: unsupported.
- Strength of verb. "Wrote" is not "owned", "helped with" is not "led", "worked on" is not "ran", "end to end" and "solo" and "from nothing" need the résumé to say so. A bigger verb than the résumé's is unsupported.
- Order and cause. "then", "after", "before", "because", "so" asserting a sequence or a reason the résumé does not give are unsupported. So is "first", "only" or "never" about the person.
- Quiz answers. Read them exactly: an answer that says people think you run MORE than you do does not support a line that says you run less, or the reverse. Restating an answer faithfully is supported; reversing or stretching it is not.
- What the page shows. Claims about what the résumé lists, leaves out or gives space to ("no first-job signal on the page", "undersells") are checked against the résumé text too.
- Motives and feelings ("would rather nobody noticed", "insists", "pretends", "refuses") are behavior claims unless the answers say so.

Keep claims short (12 words at most). For every claim that is NOT supported, give "span": the exact words from that sentence (copied character for character) that carry the unsupported part, and "why" in 12 words or fewer. Supported claims need only s, claim, kind, ok.

Return JSON only, nothing before or after: {"claims":[{"s":<sentence number>,"claim":"...","kind":"count|year|title|employer|team_size|ranking|superlative|behavior","ok":true|false,"span":"...","why":"..."}]}. A sentence with no claim gets no entry; a sentence with several gets several.`;

const ANSWER_NAMES: Record<string, string> = {
  q1: "proudest work", q2: "how they pulled it off", q3: "crunch time", q4: "shape of the career", q5: "weak teammate",
  q6: "what people get wrong about them", q7: "ten years out", q8: "what keeps them in it", q9: "secret weapon", q10: "résumé safety-net",
};

export function claimMessage(comp: Comp, careerText: string, answers: Partial<QuizAnswers>, sents: ClaimSentence[]): string {
  const ans = Object.entries(answers)
    .filter(([, v]) => typeof v === "string" && v.trim())
    .map(([k, v]) => `- ${ANSWER_NAMES[k] ?? k}: ${(v as string).trim()}`)
    .join("\n");
  return [
    todayLine(),
    ...(careerText.trim() ? [careerSpanLine(careerText)].filter((l): l is string => !!l) : []),
    `RESUME:\n${careerText.trim() || "(none provided; the quiz answers are the only source)"}`,
    `QUIZ ANSWERS:\n${ans || "(none)"}`,
    `PLAYER THE REPORT COMPARES THEM TO: ${comp.player_name}`,
    `REPORT SENTENCES:\n${sents.map((x) => `${x.s}. [${x.path}] ${x.text}`).join("\n")}`,
  ].join("\n\n");
}

/** Parse the checker's reply into records. Entries that don't point at a real sentence are dropped;
 *  a span that isn't in its sentence is dropped (the whole sentence is then what gets repaired). */
export function parseClaims(reply: string, sents: ClaimSentence[]): ClaimRecord[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)).claims;
  } catch {
    // A reply cut off by the token cap: keep every claim object that closed.
    const at = reply.indexOf('"claims"');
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
    if (!sent || typeof c.claim !== "string") continue;
    const ok = c.ok === true;
    const span = !ok && typeof c.span === "string" && c.span.trim() && sent.text.includes(c.span.trim()) ? c.span.trim() : undefined;
    out.push({
      s: sent.s, path: sent.path, sentence: sent.text, claim: c.claim, kind: String(c.kind ?? ""), ok,
      ...(span ? { span } : {}),
      ...(!ok && typeof c.why === "string" ? { why: c.why } : {}),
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
      const rest = spans.map((sp) => field.slice(sp.start, sp.end)).filter((t) => t !== c.text).join(" ").trim();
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
