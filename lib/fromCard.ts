// A shared card carries ?s=card on the site link. On landing we count one
// synthetic pageview at /from-card (free Vercel Web Analytics, same method as
// 50 State Hoops' /picked), then strip the param so a re-share from another
// source does not carry it.
export const SHARE_URL = "https://careerplayercomp.com/?s=card";

type Va = ((...args: unknown[]) => void) & { q?: unknown };

export function trackFromCard(): boolean {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("s") !== "card") return false;
    url.searchParams.delete("s");
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search + url.hash,
    );
    const w = window as unknown as { va?: Va; vaq?: unknown[] };
    if (!w.va) {
      w.va = function () {
        // eslint-disable-next-line prefer-rest-params
        (w.vaq = w.vaq || []).push(arguments);
      } as Va;
    }
    w.va("pageview", { route: "/from-card", path: "/from-card" });
    return true;
  } catch {
    return false;
  }
}
