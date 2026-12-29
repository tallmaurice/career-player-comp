// Guards against a line showing twice (questions 9 and 10, and the result).
// No paid calls. It also saves each screen's HTML under node_modules/.cache
// for a phone-size look in a browser.
import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import OptionalText from "@/app/components/OptionalText";
import Results from "@/app/components/Results";
import { Q10_EXAMPLES, Q10_PROMPT, Q9_EXAMPLES, Q9_PROMPT } from "@/lib/types";
import type { Comp } from "@/lib/types";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  vi.stubGlobal("innerWidth", 375);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function snap(name: string, html: string) {
  mkdirSync("node_modules/.cache/snaps", { recursive: true });
  writeFileSync(`node_modules/.cache/snaps/${name}.html`, html);
}

const comp: Comp = {
  player_name: "Manu Ginobili",
  position_era: "SG, 2000s",
  archetype_title: "Sixth Man Who Runs It",
  ovr: 88,
  pot: 91,
  ovr_rationale: "Steady production off the bench.",
  badges: [],
  card_summary: "SUMMARY-LINE-ONCE comes off the bench because the team needs it.",
  screenshot_line: "Takes the shot nobody drew up.",
  full_report: "A full report.",
  why_this_player: "Changes the game without starting it",
  stat_line: { seasons: "12", teams: "4", pivots: "2", contract_status: "Signed" },
  grades: { scoring: "A-", defense: "B+", playmaking: "A", culture: "A" },
  contract: { value: "$40M", years: "3 yrs", descriptor: "Team friendly" },
  draft: { pick: "57", note: "Second round steal" },
  season_stats: [],
  strengths: ["Reads the floor"],
  weaknesses: ["Gambles"],
  secondary_comp: "Andre Iguodala",
  front_office_fit: "A team that trusts its bench.",
  comp_tone: "wry",
};

describe("no line shows twice", () => {
  for (const [which, prompt, examples] of [
    [9, Q9_PROMPT, Q9_EXAMPLES],
    [10, Q10_PROMPT, Q10_EXAMPLES],
  ] as const) {
    it(`question ${which}: the box text is not repeated underneath`, () => {
      const { container } = render(
        <OptionalText
          which={which}
          prompt={prompt}
          placeholder={examples[0]}
          examples={[...examples]}
          onContinue={() => {}}
          onSkip={() => {}}
          onBack={() => {}}
          onHome={() => {}}
        />,
      );
      expect(container.querySelector("textarea")!.getAttribute("placeholder")).toBe(examples[0]);
      expect(container.textContent).not.toContain(`e.g. ${examples[0]}`);
      expect(container.textContent).toContain(`e.g. ${examples[1]}`);
      snap(`q${which}`, container.innerHTML);
    });
  }

  it("result: the summary prints once", () => {
    const { container } = render(
      <Results comp={comp} onAppeal={() => {}} onHome={() => {}} tipUrl="#" />,
    );
    expect((container.textContent ?? "").split("SUMMARY-LINE-ONCE").length - 1).toBe(1);
    expect(container.textContent).toContain(comp.why_this_player);
    snap("result", container.innerHTML);
  });
});
