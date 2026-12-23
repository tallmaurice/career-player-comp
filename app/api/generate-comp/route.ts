// =============================================================================
// POST /api/generate-comp  — the Career Player Comp v7 engine
//
// Body:    { careerText: string; answers: QuizAnswers }
// Returns: 200 { comp: Comp }
//          400 { error } on bad input
//          429 { error } on per-IP or global daily-spend limit
//          503 { error } on Anthropic / timeout failure
//
// Engine (v7): a SINGLE balanced generation pass. The v7 spike that locked the
// engine was single-generation (no best-of-3, no judge) and produced shippable,
// biting cards on 6/6 profiles. Best-of-3 + a judge call added 3-4x the latency,
// which blew the serverless function budget (the "scout took too long" error)
// for no quality gain we'd validated. So v1 ships single-pass: fast, cheap, and
// exactly what we tested. Best-of-3 can return later on a plan with more time.
//
// Caching: the system string (the v7 prompt alone, ~13k tokens — the candidate
// roster is injected per-request into the USER message) is byte-identical
// across every request, so it is the prompt-cache prefix — marked with
// cache_control: ephemeral. Per-request content lives after the breakpoint.
//
// Model: claude-haiku-5-5 (draft), repaired by Sonnet 5.5.
// =============================================================================

import Anthropic from "@anthropic-ai/sdk";
import type { Comp, QuizAnswers } from "@/lib/types";
import { finalizeFacts } from "@/lib/engine/report-facts";
import { SYSTEM_STRING, buildUserMessage, parseComp, PLAYER_POOL } from "@/lib/engine";
import { freeHours, etHourOf, isOutsideFreeHours } from "@/lib/hours";
import { retrieveCandidates } from "@/lib/engine/retrieval";
import { runVoiceRepair, type RepairItem } from "@/lib/engine/voice-checks";
import { runClaimStage, type ClaimStage } from "@/lib/engine/claim-check";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel function budget. On the Pro plan the ceiling is 300s; we set 120 so a
// COLD-cache run (the system prompt is ~13k input tokens now that the pool
// moved to a per-request roster in the user message, but a cold ephemeral cache
// must still prefill all of it before generating — historically the cause of
// the "scout took too long" timeouts at ~60k) has ample headroom.
// Warm-cache runs (steady traffic) finish far faster; this is just the ceiling.
export const maxDuration = 120;

// ---- Tunables ---------------------------------------------------------------

const MODEL = "claude-haiku-5-5";
// Haiku 5.5 rejects temperature, and thinks unless told not to: "off" is disabled.
const DRAFT_THINKING = { type: "disabled" } as const;
// The Comp now carries the full_report plus the enrichment fields (OVR/POT/
// rationale, badge tiers, contract, draft, a stats-by-season table, and
// strengths/weaknesses). max_tokens is a cap, not a target — the model stops
// when done (~1200-1600 tokens typical now), so this only sets headroom (enough
// that a long résumé's season table can't truncate the JSON), not latency.
const GEN_MAX_TOKENS = 2400;
// A long résumé (his runs ~12K characters) fills a longer season table and
// longer paragraphs; at 2400 the JSON can run out of room before it closes.
const LONG_RESUME_CHARS = 6_000;
const LONG_RESUME_MAX_TOKENS = 3600;
// The voice checks' one repair call (lib/engine/voice-checks.ts): a model
// rewrites only the passages the checks flag. It never blocks a report: if it
// fails or runs long, the unrepaired comp goes out. Round 5's Haiku repair left
// jokes in place, so the default is Sonnet 5.5; REPAIR_MODEL switches it.
const REPAIR_MODEL = process.env.REPAIR_MODEL || "claude-sonnet-5-5";
// Sonnet 5.5's "off" is between_tools (it rejects "disabled"); Haiku 5.5 thinks unless told not to.
const REPAIR_THINKING = REPAIR_MODEL.includes("sonnet-5") ? ({ type: "between_tools" } as const) : ({ type: "disabled" } as const);
const REPAIR_MAX_TOKENS = 2000;
// The claim check (lib/engine/claim-check.ts): after the draft, cheap Haiku calls (sentences in 3 runs, each read
// 3 times, all at once) plus code floors (counts, employer order, spans from the résumé's dates, quiz answers
// turned around) list the HARD facts about the person the résumé doesn't support. Those ride the voice repair
// call, which rewrites a flagged short field WHOLE (filler lines too); the sentences it wrote are re-checked;
// a field the cut would leave empty (or a filler line) is written again whole in one rewrite call, re-checked;
// whatever is still flagged is cut without padding (a field left empty gets the résumé's own closest line).
// Soft reads are left alone. Every step fails open.
const CLAIM_MODEL = process.env.CLAIM_MODEL || "claude-haiku-5-5";
const CLAIM_MAX_TOKENS = 3000;
const CLAIM_TIMEOUT_MS = 15_000;
// CPC_AUDIT=1 adds the claim list and timings to the response (test runs only; off in production).
const AUDIT = process.env.CPC_AUDIT === "1";
const REPAIR_TIMEOUT_MS = 40_000;
// Abort comfortably under maxDuration so the user gets the friendly message, not
// a 504. Streaming keeps the call robust across the full budget. 105s leaves
// room even for a cold prefill + the full generation, with margin to respond.
const OVERALL_TIMEOUT_MS = 105_000;

// Per-IP and global limits (only enforced when Upstash env is present).
const PER_IP_LIMIT = 5; // requests
const PER_IP_WINDOW = "1 h" as const;
// Global daily kill-switch: max non-bypass generations per UTC day — the hard
// ceiling on a runaway bill. Cost per comp ≈ $0.06 warm / ≈ $0.13 cold (the
// ~13k-token cached system prompt is the swing between the two).
// So worst-case daily spend ≈ this count × ~$0.13. To set a $ ceiling:
// count = $ / 0.13.
// LAUNCH WEEK (set 2026-06-30, bumped 2500→5000 the night before launch so a
// viral spike — e.g. a radio mention — isn't cut off mid-moment). Worst case
// (all cold) ≈ $650; warm launch traffic runs ~$0.06/comp so realistic spend is
// well under that. REVISIT after this week (Maurice) — drop back down once the
// spike passes. When this trips, the front end shows the branded "scouts are out"
// page (sponsor + tip).
// Tunable from Vercel (Settings -> Environment Variables -> DAILY_SPEND_CAP,
// then Redeploy). Default 425 runs/day ~= $47/day at ~11c/run: the old ~6.7c base
// report plus the claim-check stage (median $0.043, round 5). Was 700 at 6.7c.
// This paces the FREE tier; the $2 valve and sponsors are unlimited past it.
const DAILY_SPEND_CAP = Number(process.env.DAILY_SPEND_CAP ?? 425);

// Free-room HOURS (ET): open 8am, close 8pm — a clean 12-hour window. Overnight = lowest-value free
// distribution at the priciest per-run (cold cache); the $2 valve stays on
// 24/7. Env-tunable: FREE_OPEN_HOUR / FREE_CLOSE_HOUR.
const { open: FREE_OPEN_HOUR, close: FREE_CLOSE_HOUR, nightGateAfter: NIGHT_GATE_AFTER } = freeHours();

function etHour(): number {
  return etHourOf(new Date());
}

// The "scout day" rolls at 8:00am EASTERN, not midnight UTC — so the free
// budget opens with the American morning instead of getting burned overnight.
function scoutDay(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "0";
  let y = Number(get("year"));
  let m = Number(get("month"));
  let d = Number(get("day"));
  const h = Number(get("hour")) % 24;
  if (h < 8) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - 1);
    y = dt.getUTCFullYear();
    m = dt.getUTCMonth() + 1;
    d = dt.getUTCDate();
  }
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
// IPs that skip ALL limits (your own, for testing/demos). Comma-separated env var.
const BYPASS_IPS = new Set(
  (process.env.RATE_LIMIT_BYPASS_IPS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

// ---- Anthropic client -------------------------------------------------------

const apiKey = process.env.ANTHROPIC_API_KEY;
const anthropic = apiKey ? new Anthropic({ apiKey }) : null;

// The cached system block: stable prefix → cache_control ephemeral. Built once.
const SYSTEM_BLOCKS: Anthropic.TextBlockParam[] = [
  {
    type: "text",
    text: SYSTEM_STRING,
    // 1-hour cache TTL (vs the 5-minute default). Keeps the ~13k-token system
    // prompt warm for a full hour after each comp, so sporadic launch traffic
    // (people trickling in minutes-to-an-hour apart) gets a cheap cache read
    // (comp ≈ $0.06 warm) instead of a fresh cold write (≈ $0.13). The 1h write
    // costs 2x vs the 5m write's 1.25x, so a truly isolated comp is slightly
    // pricier, but any clustering within the hour wins big; the daily spend cap
    // bounds the downside either way.
    cache_control: { type: "ephemeral", ttl: "1h" },
  },
];

// ---- Rate limiting / kill-switch (graceful no-op without Upstash) -----------

type LimitState = { rateLimited: boolean; spendExhausted: boolean; afterHours?: boolean };

async function checkLimits(ip: string): Promise<LimitState> {
  if (BYPASS_IPS.has(ip)) {
    // Allowlisted (you): no per-IP limit, and don't count toward the daily cap.
    return { rateLimited: false, spendExhausted: false };
  }
  // Accept either the native Upstash names OR the Vercel-Upstash marketplace
  // names (KV_REST_API_*), so the limiter works however Upstash was provisioned.
  const url =
    process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    // Dev / unconfigured: no limits.
    return { rateLimited: false, spendExhausted: false };
  }

  // Lazy-import so the route still builds and runs when Upstash isn't configured.
  try {
    const [{ Ratelimit }, { Redis }] = await Promise.all([
      import("@upstash/ratelimit"),
      import("@upstash/redis"),
    ]);
    const redis = new Redis({ url, token });

    const ratelimit = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(PER_IP_LIMIT, PER_IP_WINDOW),
      prefix: "cpc:ip",
    });
    const { success } = await ratelimit.limit(ip);
    // Rate-limited requests must NOT count toward the daily cap — otherwise
    // free 429s (one hot IP or a stuck retry loop) trip the kill-switch for everyone.
    if (!success) return { rateLimited: true, spendExhausted: false };

    // After-hours: free room is closed outside open hours; paid passes bypass
    // checkLimits entirely, so the $2 lane stays open all night.
    const h = etHour();
    const closedByClock = isOutsideFreeHours(h, FREE_OPEN_HOUR, FREE_CLOSE_HOUR);
    const spendKey = `cpc:spend:${scoutDay()}`;
    if (closedByClock) {
      // Night-open is OFF unless NIGHT_GATE_AFTER is set (then the room stays
      // open at night until that many free reports ran in the scout day).
      if (NIGHT_GATE_AFTER === null) {
        return { rateLimited: false, spendExhausted: false, afterHours: true };
      }
      const soFar = Number((await redis.get(spendKey)) ?? 0);
      if (soFar >= NIGHT_GATE_AFTER) {
        return { rateLimited: false, spendExhausted: false, afterHours: true };
      }
    }

    // Global daily spend kill-switch: a per-UTC-day counter.
    const count = await redis.incr(spendKey);
    if (count === 1) {
      await redis.expire(spendKey, 60 * 60 * 48);
    }
    const spendExhausted = count > DAILY_SPEND_CAP;

    return { rateLimited: !success, spendExhausted };
  } catch {
    // Infra blip: fail OPEN on the limiter; the 503 wrap still bounds cost.
    return { rateLimited: false, spendExhausted: false };
  }
}

/** Increment the global "careers scouted" counter and return this user's number
 *  (social proof). No-ops to null when Upstash isn't configured, or for bypass
 *  IPs (so your own test runs don't inflate it). Stores only a counter — no user
 *  content, consistent with the no-storage promise. */
async function recordScouted(ip: string): Promise<number | null> {
  if (BYPASS_IPS.has(ip)) return null;
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  try {
    const { Redis } = await import("@upstash/redis");
    const redis = new Redis({ url, token });
    return await redis.incr("cpc:scouted:total");
  } catch {
    return null;
  }
}

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip")?.trim() || "anon";
}

// ---- Generation -------------------------------------------------------------

function textFromMessage(msg: Anthropic.Message): string {
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

/** One generation pass on a given lens, with a single retry on invalid JSON or
 *  out-of-pool player. Returns null if both attempts fail. */
async function generateCandidate(
  client: Anthropic,
  userMessage: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<Comp | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    // Stream the generation. The output is large now (full report + season table
    // + enrichment fields); a non-streaming blocking call risks socket/idle
    // timeouts as it approaches the function budget. Streaming keeps the
    // connection active and reliably completes within maxDuration. We still only
    // act on the final assembled message.
    const msg = await client.messages
      .stream(
        {
          model: MODEL,
          max_tokens: maxTokens,
          thinking: DRAFT_THINKING as never,
          system: SYSTEM_BLOCKS,
          messages: [
            {
              role: "user",
              content:
                attempt === 0
                  ? userMessage
                  : userMessage +
                    "\n\nREMINDER: output VALID JSON ONLY, exactly the schema, and player_name MUST be one of the approved pool names exactly.",
            },
          ],
        },
        { signal },
      )
      .finalMessage();
    const parsed = parseComp(textFromMessage(msg));
    if (parsed.ok) return parsed.comp;
  }
  return null;
}

/** The voice checks after parsing, with their one repair call. Whatever the
 *  repair leaves is logged, not retried; any failure keeps the comp as it was. */
/** One claim-check call. Haiku 5.5 runs with thinking off (allowed at its default effort). */
function claimCall(client: Anthropic, signal: AbortSignal, usage?: { in: number; out: number }) {
  return async (system: string, user: string): Promise<string> => {
    const msg = await client.messages.create(
      {
        model: CLAIM_MODEL,
        max_tokens: CLAIM_MAX_TOKENS,
        thinking: (CLAIM_MODEL.includes("sonnet-5") ? { type: "between_tools" } : { type: "disabled" }) as never,
        system,
        messages: [{ role: "user", content: user }],
      },
      { signal: AbortSignal.any([signal, AbortSignal.timeout(CLAIM_TIMEOUT_MS)]) },
    );
    if (usage && msg.usage) { usage.in += msg.usage.input_tokens ?? 0; usage.out += msg.usage.output_tokens ?? 0; }
    return textFromMessage(msg);
  };
}

/** The rewrite desk's one call (a field the backstop would otherwise empty is written again whole): the repair model. */
function rewriteCall(client: Anthropic, signal: AbortSignal, usage?: { in: number; out: number; called: boolean }) {
  return async (system: string, user: string): Promise<string> => {
    const msg = await client.messages.create(
      { model: REPAIR_MODEL, max_tokens: REPAIR_MAX_TOKENS, thinking: REPAIR_THINKING as never, system, messages: [{ role: "user", content: user }] },
      { signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]) },
    );
    if (usage) { usage.called = true; usage.in += msg.usage?.input_tokens ?? 0; usage.out += msg.usage?.output_tokens ?? 0; }
    return textFromMessage(msg);
  };
}

async function voiceRepair(
  client: Anthropic,
  comp: Comp,
  careerText: string,
  signal: AbortSignal,
  extra: RepairItem[] = [],
  usage?: { in: number; out: number; called: boolean },
): Promise<Comp> {
  try {
    const r = await runVoiceRepair(comp, careerText, async (system, user) => {
      const msg = await client.messages.create(
        {
          model: REPAIR_MODEL,
          max_tokens: REPAIR_MAX_TOKENS,
          // A copy-desk rewrite doesn't need thinking.
          thinking: REPAIR_THINKING as never,
          system,
          messages: [{ role: "user", content: user }],
        },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(REPAIR_TIMEOUT_MS)]) },
      );
      if (usage) { usage.called = true; usage.in += msg.usage?.input_tokens ?? 0; usage.out += msg.usage?.output_tokens ?? 0; }
      return textFromMessage(msg);
    }, extra);
    if (r.remaining.length) {
      console.warn(
        `[generate-comp] voice checks: ${r.found.length} found, ${r.applied.length} repaired, still failing:`,
        r.remaining.map((i) => `${i.path} (${i.problems.join(", ")})`).join("; "),
      );
    }
    return r.comp;
  } catch (err) {
    console.error("[generate-comp] voice repair failed; sending the unrepaired comp:", err);
    return comp;
  }
}

// ---- Handler ----------------------------------------------------------------

// ---- Paid skip-the-line pass (Stripe Checkout session ID as single-use token) ----
// Verify with Stripe (paid + livemode), reject if already burned in Redis.
// The pass is BURNED only after a successful generation (see the 200 return),
// so a failed run never eats a $2 payment. A used pass silently falls through
// to the normal free-tier limits instead of erroring.
async function passRedis() {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const { Redis } = await import("@upstash/redis");
  return new Redis({ url, token });
}

async function verifyPass(sessionId: string): Promise<boolean> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return false;
  try {
    const redis = await passRedis();
    if (!redis) return false;
    const used = await redis.get(`cpc:pass:${sessionId}`);
    if (used) return false;
    const res = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
      { headers: { Authorization: `Bearer ${key}` } },
    );
    if (!res.ok) return false;
    const sess = (await res.json()) as {
      payment_status?: string;
      livemode?: boolean;
    };
    return sess.payment_status === "paid" && sess.livemode === true;
  } catch {
    return false;
  }
}

async function burnPass(sessionId: string): Promise<void> {
  try {
    const redis = await passRedis();
    if (redis) {
      await redis.set(`cpc:pass:${sessionId}`, "used", {
        nx: true,
        ex: 60 * 60 * 24 * 30,
      });
    }
  } catch {
    // A burn failure risks one extra free run for a paid user; acceptable.
  }
}

interface RequestBody {
  careerText?: unknown;
  answers?: unknown;
  paidSession?: unknown;
}

function validateAnswers(a: unknown): QuizAnswers | null {
  if (typeof a !== "object" || a === null) return null;
  const o = a as Record<string, unknown>;
  const out: Partial<QuizAnswers> = {};
  // q1-q8 required, q9/q10 optional.
  for (const k of ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8"] as const) {
    if (typeof o[k] !== "string" || (o[k] as string).trim() === "") return null;
    out[k] = o[k] as string;
  }
  for (const k of ["q9", "q10"] as const) {
    if (typeof o[k] === "string") out[k] = (o[k] as string).slice(0, 1_000);
  }
  return out as QuizAnswers;
}

export async function POST(req: Request): Promise<Response> {
  if (!anthropic) {
    return Response.json(
      { error: "The scout is not configured. Try again later." },
      { status: 503 },
    );
  }

  // ---- Parse + validate input ----
  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  // Cap input: LinkedIn exports run ~2-10K chars; an uncapped paste/PDF
  // multiplies token cost up to 4x on the retry path or 400s outright.
  const careerText = (typeof body.careerText === "string" ? body.careerText : "").slice(0, 20_000);
  const answers = validateAnswers(body.answers);
  if (!answers) {
    return Response.json(
      { error: "Answer all eight questions before the scout can read you." },
      { status: 400 },
    );
  }
  // With no resume the quiz still carries it — the v7 prompt handles a thin tape.

  // ---- Limits ----
  const ip = clientIp(req);
  // A verified, unused $2 pass bypasses both the per-IP limiter and the
  // free-budget kill-switches for exactly one run.
  const paidSessionRaw =
    typeof body.paidSession === "string" ? body.paidSession.slice(0, 200) : "";
  const paidSession = /^cs_[A-Za-z0-9_]+$/.test(paidSessionRaw)
    ? paidSessionRaw
    : "";
  const paidPass = paidSession ? await verifyPass(paidSession) : false;

  const { rateLimited, spendExhausted, afterHours } = paidPass
    ? { rateLimited: false, spendExhausted: false, afterHours: false }
    : await checkLimits(ip);
  if (afterHours) {
    // The free room is closed by the clock, not by the budget.
    return Response.json(
      {
        error: "The scouts are out for the day. Back tomorrow.",
        reason: "after_hours",
      },
      { status: 429 },
    );
  }
  if (spendExhausted) {
    // Global daily cap tripped -> the branded "scouts are out for the day" page.
    return Response.json(
      {
        error: "The scouts are out for the day. Back tomorrow.",
        reason: "daily_cap",
      },
      { status: 429 },
    );
  }
  if (rateLimited) {
    return Response.json(
      {
        error: "Easy. The scout can only read so many careers an hour. Try again soon.",
        reason: "rate_limit",
      },
      { status: 429 },
    );
  }

  // ---- Generate (single balanced pass) ----
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OVERALL_TIMEOUT_MS);

  try {
    // RETRIEVAL: deterministically classify this career and pick a ~40-player
    // candidate roster that is relevant but internally varied (no API call).
    // Only this shortlist is shown to the model — it forces variety across users
    // (the ~12-20-names-only problem) and keeps the per-call payload small.
    const { candidates } = retrieveCandidates(careerText, answers, PLAYER_POOL);
    const maxTokens = careerText.length > LONG_RESUME_CHARS ? LONG_RESUME_MAX_TOKENS : GEN_MAX_TOKENS;

    // The balanced "best" lens: maximum accuracy AND maximum earned bite in one
    // pass (the v7 spot-check config). The system prompt makes both co-primary.
    let comp = await generateCandidate(
      anthropic,
      buildUserMessage(careerText, answers, "best", candidates),
      maxTokens,
      controller.signal,
    );
    // If the first pass failed twice (rare), one fallback on the roast lens.
    if (!comp) {
      comp = await generateCandidate(
        anthropic,
        buildUserMessage(careerText, answers, "roast", candidates),
        maxTokens,
        controller.signal,
      );
    }
    if (!comp) {
      return Response.json(
        { error: "The scout couldn't get a clean read. Try again." },
        { status: 503 },
      );
    }
    const draftComp = comp;
    const claimUsage = { in: 0, out: 0 };
    const repairUsage = { in: 0, out: 0, called: false };
    const rewriteUsage = { in: 0, out: 0, called: false };
    let stage: ClaimStage | null = null;
    try {
      stage = await runClaimStage(
        comp, careerText, answers,
        claimCall(anthropic, controller.signal, claimUsage),
        (c, items) => voiceRepair(anthropic, c, careerText, controller.signal, items, repairUsage),
        { rewrite: rewriteCall(anthropic, controller.signal, rewriteUsage) },
      );
      comp = stage.comp;
      if (!stage.checkOk) console.error("[generate-comp] claim check failed; the report went out with the code floor only");
      if (stage.cut.length) console.warn("[generate-comp] claim backstop cut:", stage.cut.map((c) => `${c.path}: ${c.text}`).join(" | "));
      if (stage.filler.length) console.warn("[generate-comp] filler left:", stage.filler.map((f) => `${f.path}: ${f.text}`).join(" | "));
    } catch (err) {
      // runClaimStage fails open step by step; this is the last net, so the report still ships.
      console.error("[generate-comp] claim stage failed; sending the draft with the voice repair only:", err instanceof Error ? err.message : err);
      comp = await voiceRepair(anthropic, comp, careerText, controller.signal);
    }
    // Career length, STATUS (from OVR) and the file number are set in code, last.
    comp = finalizeFacts(comp, careerText);
    const scouted = await recordScouted(ip);
    if (paidPass && paidSession) {
      await burnPass(paidSession);
    }
    return Response.json(
      {
        comp,
        scouted: scouted ?? undefined,
        ...(AUDIT ? { audit: { draft: draftComp, stage: stage && { claims: stage.claims, verify: stage.verify, rewrite: stage.rewrite, cut: stage.cut, kept: stage.kept, filler: stage.filler, checkOk: stage.checkOk, calls: stage.calls, ms: stage.ms }, claimUsage, repairUsage, rewriteUsage } } : {}),
      },
      { status: 200 },
    );
  } catch (err) {
    const aborted =
      controller.signal.aborted ||
      (err instanceof Error && err.name === "AbortError");
    if (aborted) {
      return Response.json(
        { error: "The scout took too long on this one. Give it another shot." },
        { status: 503 },
      );
    }
    // Anthropic API errors (overload, auth, upstream limit) → friendly 503.
    // Surface the REAL cause in Vercel function logs so a fast-fail can be
    // diagnosed (status + name + message); the user still gets the friendly
    // message. Anthropic SDK errors carry a numeric `.status` (401 auth, 429
    // rate/credit limit, 529 overloaded).
    console.error("[generate-comp] generation failed:", {
      name: err instanceof Error ? err.name : typeof err,
      status: (err as { status?: unknown } | null)?.status ?? null,
      message: err instanceof Error ? err.message : String(err),
    });
    // Out-of-credits / auth-dead upstream = the room is genuinely closed, not a
    // blip. Render the branded scouts-out page (same reason the cap uses) so a
    // dead balance never shows users a raw retry error mid-wave.
    const upstreamStatus = (err as { status?: unknown } | null)?.status;
    const upstreamMsg = err instanceof Error ? err.message : String(err);
    const creditsDead =
      upstreamStatus === 401 ||
      ((upstreamStatus === 400 || upstreamStatus === 402) &&
        /credit|billing|balance|usage limit/i.test(upstreamMsg));
    if (creditsDead) {
      return Response.json(
        {
          error: "The scouts are out for the day. Back tomorrow.",
          // Not "daily_cap": that page offers a $2 pass, and a pass bought
          // now would hit the same dead key.
          reason: "upstream_down",
        },
        { status: 503 },
      );
    }
    return Response.json(
      { error: "The scout's having a moment. Try again in a few seconds." },
      { status: 503 },
    );
  } finally {
    clearTimeout(timer);
  }
}
