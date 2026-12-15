// Facts the report states in code, not by the model: career length, the STATUS
// label, and the report's file number. Pure functions, shared by the prompt
// builder, the voice checks, the route and the screens.

import type { Comp } from "@/lib/types";

// A degree line. Every word needs a closing boundary: without it "b.a." matched
// the start of "Barstool" and dropped 2011-2014 from the career (12/15/2026: 12 years, not 15).
const EDU = /\b(?:education|universit(?:y|ies)|college|school|degree|b\.?a\.?|b\.?s\.?|m\.?b\.?a\.?|a\.?a\.?s\.?|bachelors?|masters?|ph\.?d\.?|diploma|certificat\w*)(?![a-z])/i;

function nyYear(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(now));
}

/** The career's first and last year from the dated lines (education skipped;
 *  "present"/"current"/"now" count as this year). null when the dates don't span a year. */
export function careerYears(careerText: string, now: Date = new Date()): { first: number; last: number; years: number } | null {
  const year = nyYear(now);
  let first = Infinity;
  let last = -Infinity;
  for (const line of careerText.split("\n")) {
    if (EDU.test(line)) continue;
    const ys = [...line.matchAll(/\b(19[5-9]\d|20\d\d)\b/g)].map((m) => Number(m[1])).filter((y) => y <= year);
    if (/\b(present|current|now)\b/i.test(line)) ys.push(year);
    for (const y of ys) {
      first = Math.min(first, y);
      last = Math.max(last, y);
    }
  }
  if (!Number.isFinite(first) || last - first < 1) return null;
  return { first, last, years: last - first };
}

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

/** What the server fixes after the model and the copy desk are done: seasons
 *  (the one career length), STATUS (from OVR) and the file number. */
export function finalizeFacts(comp: Comp, careerText: string, now: Date = new Date()): Comp {
  const span = careerYears(careerText, now);
  return {
    ...comp,
    file_no: fileNo(comp, careerText, now),
    stat_line: {
      ...comp.stat_line,
      ...(span ? { seasons: String(span.years) } : {}),
      contract_status: statusForOvr(comp.ovr),
    },
  };
}
