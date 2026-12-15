// Funnel counts beyond /from-card, same free method: one synthetic Vercel Web
// Analytics pageview per event (custom events need a paid plan).
//   /made-report  a report finished rendering for the user (once per report)
//   /shared-card  the user shared, copied the link to, or downloaded the card
type Va = ((...args: unknown[]) => void) & { q?: unknown };

function pageview(route: string): boolean {
  try {
    const w = window as unknown as { va?: Va; vaq?: unknown[] };
    if (!w.va) {
      w.va = function () {
        // eslint-disable-next-line prefer-rest-params
        (w.vaq = w.vaq || []).push(arguments);
      } as Va;
    }
    w.va("pageview", { route, path: route });
    return true;
  } catch {
    return false;
  }
}

// Remembers the last report object counted, so a re-render or a Strict Mode
// double effect never counts the same report twice.
let lastCounted: object | null = null;

export function trackMadeReport(report: object): boolean {
  if (lastCounted === report) return false;
  lastCounted = report;
  return pageview("/made-report");
}

export function trackSharedCard(): boolean {
  return pageview("/shared-card");
}

export function _resetFunnelForTests() {
  lastCounted = null;
}
