// Real example reports for the front page. Each was produced by the live
// /api/generate-comp route on 2026-12-17 (samples/2026-12-17/<slug>.json in the
// repo's working copy). Résumé lines come from the sources noted. Quiz answers
// were picked by us for the role (no real person answered), so these are
// EXAMPLES, labeled that way on the card.
export type Example = {
  slug: string;
  role: string; // the career that was fed in
  source: string; // where the résumé came from
  comp: string;
  position: string;
  archetype: string;
  badges: string[];
  summary: string;
  grades: [string, string, string, string]; // scoring, defense, playmaking, culture
  ovr: number;
  pot: number;
  status: string;
  fileNo: string;
};

export const EXAMPLES: Example[] = [
  {
    slug: "boston-light-keeper",
    role: "Lighthouse keeper, Boston Light",
    source: "Wikipedia, Boston Light (first lit 1716; automated 1998; resident Coast Guard keeper until Dec 30, 2023)",
    comp: "Nick Collison",
    position: "POWER FORWARD · 2000s–2010s",
    archetype: "The Light That Never Moved",
    badges: ["Keeper Since 1998", "Already Saw It Coming", "Stays Out, Gets the Call"],
    summary:
      "Collison spent his career with one franchise doing the screens and charges nobody photographed. Your version runs longer and gets even less light. The beam did the rotating.",
    grades: ["C", "A", "B+", "A+"],
    ovr: 86,
    pot: 88,
    status: "MAX",
    fileNo: "2026-5938",
  },
  {
    slug: "elementary-teacher",
    role: "Elementary school teacher",
    source: "U.S. Bureau of Labor Statistics, Occupational Outlook Handbook (median pay $63,820, 2025)",
    comp: "Nick Collison",
    position: "POWER FORWARD · 2000s–2010s",
    archetype: "The Quiet Floor Plate",
    badges: ["Keeps The Room Level", "Coaches Them Up Instead"],
    summary:
      "The kids think you have a plan, and you smile like you do. You have quietly stopped needing anyone to notice the difference between a plan and a very good Tuesday.",
    grades: ["C+", "B+", "B", "A"],
    ovr: 78,
    pot: 82,
    status: "STARTER",
    fileNo: "2026-3730",
  },
  {
    slug: "bookkeeping-clerk",
    role: "Bookkeeping clerk",
    source: "U.S. Bureau of Labor Statistics, Occupational Outlook Handbook (median pay $50,670, 2025)",
    comp: "Vlade Divac",
    position: "CENTER · 1990s–2000s",
    archetype: "The Quiet Hub Operator",
    badges: ["Quietly Keeps The Books Balanced", "Sends The Credit Elsewhere"],
    summary:
      "One lane, gone deep, with the unglamorous records work done so well nobody notices it exists. Divac ran the offense from the high post, the work that made the highlights possible and never the highlight itself.",
    grades: ["C", "B+", "B", "A-"],
    ovr: 79,
    pot: 82,
    status: "STARTER",
    fileNo: "2026-2387",
  },
];

const BAR: Record<string, number> = { "A": 90, "B": 70, "C": 48, "D": 34 };
export function gradeParts(g: string): { letter: string; suffix: string; width: string } {
  const letter = g[0];
  const suf = g.slice(1);
  const base = BAR[letter] ?? 50;
  const w = base + (suf === "+" ? 5 : suf === "-" ? -6 : 0);
  return { letter, suffix: suf === "-" ? "−" : suf, width: `${w}%` };
}
