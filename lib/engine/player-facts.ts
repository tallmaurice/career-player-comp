// =============================================================================
// Code floor for facts about the comp player (12/17, after r6). The report may joke about the player, but what
// it states about the player's career must not contradict the player pool: bench or role vs star, titles, MVP,
// All-Star, era. r6 Maurice B called Bob Pettit "a deep-bench specialist"; the pool has him as a star and the
// first-ever league MVP.
//
// The pool is qualitative (altitude, prominence, descriptors like "won-it-all", a few lines of career text), so
// this only flags a claim the pool's own data rules out. Silence in the pool is never a contradiction. Teams are
// not in the pool, so team claims are not checked.
// No network here. Records come back in the claim check's shape and go to the existing repair.
// =============================================================================

import type { Comp } from "@/lib/types";
import type { ClaimRecord, ClaimSentence } from "./claim-check";
import poolJson from "./player-pool.json";

type PoolEntry = {
  name: string; position_era: string; altitude: string; distinctive_detail: string; work_style: string;
  career_traits: string[]; "2k_label": string; comp_tone: string;
  tags: { prominence: string; descriptors: string[]; hook: string };
};
const POOL = poolJson as unknown as PoolEntry[];

export type PlayerFacts = {
  name: string; last: string; star: boolean; role: boolean; titles: "won" | "none" | null; mvp: boolean; allStar: boolean;
  bench: boolean; upWords: boolean; years: [number, number] | null; summary: string;
};

export function playerFacts(name: string): PlayerFacts | null {
  const p = POOL.find((x) => x.name.trim().toLowerCase() === (name ?? "").trim().toLowerCase());
  if (!p) return null;
  const text = [p.distinctive_detail, p.work_style, ...p.career_traits, p["2k_label"], p.tags.hook, p.comp_tone].join(" ");
  const d = new Set(p.tags.descriptors);
  const decades = [...p.position_era.matchAll(/\b(19|20)(\d)0s\b/g)].map((m) => Number(`${m[1]}${m[2]}0`));
  return {
    name: p.name,
    last: p.name.split(/\s+/).pop()!,
    star: ["star", "founder"].includes(p.altitude) && ["star", "apex"].includes(p.tags.prominence),
    role: ["role", "glue"].includes(p.altitude) && ["role", "deep-cut"].includes(p.tags.prominence),
    // A player tagged both ways (Wilt, Garnett, Jerry West...) is left alone.
    titles: d.has("won-it-all") && !d.has("never-won-big") ? "won" : d.has("never-won-big") && !d.has("won-it-all") ? "none" : null,
    mvp: /(?<!Finals |All-Star |Sixth Man |Rookie |Defensive |Conference )\bMVPs?\b(?![- ]level)/.test(text),
    allStar: p.tags.prominence === "apex" || /(?<!no-stats )\bAll-Star\b/.test(text),
    bench: /\b(?:bench|sixth[- ]man|backup|reserve|role player)\b/i.test(text),
    upWords: /\b(?:superstar|franchise|cornerstone|first option|All-Star|MVP)\b/i.test(text),
    years: decades.length ? [Math.min(...decades), Math.max(...decades) + 9] : null,
    summary: `${p.tags.prominence} (pool altitude "${p.altitude}"; ${p.career_traits.join(", ")})`,
  };
}

// Claims, each with the pool fact that rules it out.
const DOWN = /\b(?:deep[- ]bench|end[- ]of[- ](?:the[- ])?bench|bench[- ](?:player|guy|piece|warmer|specialist|role|body)|benchwarmer|(?:came|coming|come) off the bench|role player|backup|sixth man|never (?:a|an) (?:star|starter|all-star)|never started|fringe player|scrub)\b/i;
const UP = /\b(?:franchise player|franchise cornerstone|face of the franchise|superstar|MVP[- ]caliber|perennial all-star|first option|go-to scorer)\b/i;
const NO_TITLE = /\b(?:never won (?:a|an|the) (?:title|ring|championship)|never won it all|without (?:a|ever winning a) (?:ring|title|championship)|no rings?|ringless|zero (?:titles|rings|championships)|never (?:got|caught|grabbed) (?:a|the|his|her) ring)\b/i;
const WON_TITLE = /\b(?:won (?:a|an|the|two|three|four|five|six|seven|eight|multiple|several|\d+) (?:NBA |WNBA )?(?:titles?|rings?|championships?)|(?:two|three|four|five|six|seven|eight|\d+)-time (?:NBA |WNBA )?champion|championship rings?|won it all|(?:title|championship|ring)[- ]winning)\b/i;
const NO_MVP = /\b(?:never (?:won|was|became) (?:an? |the )?MVP|no MVPs?|without an? MVP|never an MVP)\b/i;
const NO_ALLSTAR = /\b(?:never (?:an?|made (?:an?|the)|became an?|named an?) all-stars?|no all-star (?:nods|selections|appearances))\b/i;
// "1990s", "2000s", "'90s". A bare "30s" is skipped: "in his 30s" is an age.
const DECADE = /(?:\b(19|20)|['’])([0-9])0s\b/g;
const NEGATED = /(?:\b(?:not|never|no longer|far from|rather than|instead of|hardly|anything but|than|nobody's|no one's)|n't)\s+(?:\S+\s+){0,3}$/i;
const YOU = /\b(?:you|your|you've|you're|yours|yourself)\b/i;
const HE = /\b(?:he|his|him|she|her|hers)\b/i;

/** Clauses, so "Pettit did it for a decade, the same way you run a desk" keeps the player's half apart. */
function clauses(text: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  const re = /;|:|\s[—–]\s|—|\s--\s|,\s+(?=(?:and|but|while|whereas|just as|the same way|much as|like|where)\b)|\.\s+/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    out.push({ at: last, text: text.slice(last, m.index!) });
    last = m.index! + m[0].length;
  }
  out.push({ at: last, text: text.slice(last) });
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every sentence that states something about the comp player the pool rules out. */
export function playerClaims(comp: Comp, sents: ClaimSentence[]): ClaimRecord[] {
  const f = playerFacts(comp.player_name);
  if (!f) return [];
  const named = new RegExp(`\\b(?:${esc(f.name)}|${esc(f.last)})\\b`);
  const out: ClaimRecord[] = [];
  for (let i = 0; i < sents.length; i++) {
    const x = sents[i];
    if (/^secondary_comp$|^comp_tone$/.test(x.path)) continue; // another player, or the engine's note
    // About the player: the sentence names them, or opens with he/she right after one that does.
    const prev = sents[i - 1];
    const cont = /^\s*(?:He|She|His|Her)\b/.test(x.text) && prev?.path === x.path && named.test(prev.text);
    if (!named.test(x.text) && !cont) continue;
    for (const c of clauses(x.text)) {
      if (YOU.test(c.text) || !(named.test(c.text) || HE.test(c.text) || cont)) continue;
      const hit = (re: RegExp, why: string) => {
        const m = re.exec(c.text);
        if (!m || NEGATED.test(c.text.slice(0, m.index))) return;
        if (out.some((r) => r.sentence === x.text && r.path === x.path && r.span === m[0])) return;
        out.push({ s: x.s, path: x.path, sentence: x.text, claim: `a fact about ${f.name} that the player pool contradicts: "${m[0]}"`, kind: "player", ok: false, span: m[0], why: `player pool: ${f.name} ${why}; ${f.summary}` });
      };
      if (f.star && !f.bench) hit(DOWN, "was a star, not a bench or role player");
      if (f.role && !f.upWords) hit(UP, "was a role player, not a franchise star");
      if (f.titles === "won") hit(NO_TITLE, "won a title");
      if (f.titles === "none") hit(WON_TITLE, "never won a title");
      if (f.mvp) hit(NO_MVP, "won MVP");
      if (f.allStar) hit(NO_ALLSTAR, "was an All-Star");
      if (f.years) {
        for (const m of c.text.matchAll(DECADE)) {
          const d = m[1] ? Number(`${m[1]}${m[2]}0`) : Number(m[2]) <= 2 ? 2000 + Number(m[2]) * 10 : 1900 + Number(m[2]) * 10;
          if (d + 9 >= f.years[0] - 2 && d <= f.years[1] + 2) continue;
          if (NEGATED.test(c.text.slice(0, m.index))) continue;
          out.push({ s: x.s, path: x.path, sentence: x.text, claim: `${f.name}'s era: "${m[0]}"`, kind: "player", ok: false, span: m[0], why: `player pool: ${f.name} played ${f.years[0]}s to ${f.years[1] - 9}s` });
        }
      }
    }
  }
  return out;
}
