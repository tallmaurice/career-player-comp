// Real example reports for the front page. Each was produced by the live
// /api/generate-comp route (the version with the claim check) on 2026-12-18.
// Every field below is copied word for word from the report, and every number,
// title, year, employer, duration and quiz-attributed belief on it was checked
// against the résumé and the quiz answers fed in (audit table:
// aios/projects/career-player-comp/examples-v2-2026-12-18.md). Quiz answers
// were picked by us for the role (no real person answered), so these are
// EXAMPLES, labeled that way on the card. Keep a badge off the card if its
// label is not supported.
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
    archetype: "The Light That Never Left",
    badges: ["Kept It Humming", "Quiet Credit Donor", "Outlasts The Automation"],
    summary:
      "A light first lit in 1716, kept by you as the resident Coast Guard keeper until December 30, 2023, and automatic since 1998. You kept watch, stayed out of the conflict when a teammate struggled, and let the building take the credit.",
    grades: ["C", "A", "B-", "A"],
    ovr: 84,
    pot: 86,
    status: "MAX",
    fileNo: "2026-7122",
  },
  {
    slug: "chef-owner",
    role: "Chef-owner of a 38-seat restaurant",
    source: "A made-up résumé: dishwasher in 1999, line cook, sous chef, then chef-owner since 2012 on a $40,000 loan",
    comp: "Dirk Nowitzki",
    position: "POWER FORWARD · 2000s–2010s",
    archetype: "The Quiet Kitchen Lifer",
    badges: ["Dishwasher to Owner", "Keeps the Receipts", "Takes the Ugly Work"],
    summary:
      "Dishwasher to chef-owner across Marlow's Diner, Harbor Grill and Corner Table, with a $40,000 loan and nine staff now depending on the room. The craft is elite, the calm reads as serene, and the ledger in your head is the least serene thing in the building.",
    grades: ["B+", "C", "A-", "A"],
    ovr: 86,
    pot: 88,
    status: "MAX",
    fileNo: "2026-2066",
  },
  {
    slug: "hvac-founder",
    role: "HVAC technician turned shop founder",
    source: "A made-up résumé: apprentice in 2004, licensed technician, service manager of six technicians, founder of a four-truck company in 2020",
    comp: "Tony Parker",
    position: "POINT GUARD · 2000s–2010s",
    archetype: "Built The Shop Inside The Shop",
    badges: ["Needed Eventually", "Coaches Techs Up"],
    summary:
      "Apprentice to licensed tech to service manager of six technicians at Delmar, then four trucks under the Keystone Air name. Twenty-two years, one trade, no detours.",
    grades: ["C+", "B+", "A-", "A"],
    ovr: 84,
    pot: 88,
    status: "MAX",
    fileNo: "2026-9354",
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
