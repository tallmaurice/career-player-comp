// Free-room hours (ET). One source for the route (which enforces them) and the
// screens (which tell people up front). Env-tunable: FREE_OPEN_HOUR / FREE_CLOSE_HOUR.
// NIGHT_GATE_AFTER (unset = OFF): when set to a number, the free room stays open
// at night until that many free reports have run in the scout day.

export function freeHours(env: Record<string, string | undefined> = process.env) {
  return {
    open: Number(env.FREE_OPEN_HOUR ?? 8),
    close: Number(env.FREE_CLOSE_HOUR ?? 20),
    nightGateAfter:
      env.NIGHT_GATE_AFTER !== undefined && env.NIGHT_GATE_AFTER !== "" && !Number.isNaN(Number(env.NIGHT_GATE_AFTER))
        ? Number(env.NIGHT_GATE_AFTER)
        : null,
  };
}

export function etHourOf(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  return Number(parts.find((x) => x.type === "hour")?.value ?? "12") % 24;
}

export function isOutsideFreeHours(hour: number, open: number, close: number): boolean {
  return hour < open || hour >= close;
}

function label(h: number): string {
  const hh = h % 24;
  if (hh === 0) return "midnight";
  if (hh === 12) return "noon";
  return `${hh % 12} ${hh < 12 ? "am" : "pm"}`;
}

export function hoursLine(open: number, close: number): string {
  return `Free reports run ${label(open)} to ${label(close)} ET.`;
}

// The line to show before someone puts in effort: only when the room is closed
// right now and no night-open rule is active. null = show nothing.
export function hoursNotice(
  now: Date,
  cfg: { open: number; close: number; nightGateAfter: number | null },
): string | null {
  if (cfg.nightGateAfter !== null) return null;
  if (!isOutsideFreeHours(etHourOf(now), cfg.open, cfg.close)) return null;
  return `${hoursLine(cfg.open, cfg.close)} Come back then, or skip the wait for $2.`;
}
