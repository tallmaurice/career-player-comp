// NIGHT_GATE_AFTER set: closed hour stays open until the day's counter reaches it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { rootUrl } from "./setup.mts";

const FAKE_SDK = new URL("./fake-anthropic.mts", import.meta.url).href;
const FAKE_UPSTASH = new URL("./fake-upstash.mts", import.meta.url).href;
registerHooks({
  resolve: (spec, ctx, next) => {
    if (spec === "@anthropic-ai/sdk") return { url: FAKE_SDK, shortCircuit: true };
    if (spec === "@upstash/ratelimit" || spec === "@upstash/redis") return { url: FAKE_UPSTASH, shortCircuit: true };
    return next(spec, ctx);
  },
});
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.UPSTASH_REDIS_REST_URL = "http://fake";
process.env.UPSTASH_REDIS_REST_TOKEN = "fake";
process.env.FREE_OPEN_HOUR = "24";
process.env.NIGHT_GATE_AFTER = "60";

const { POST } = await import(rootUrl("app/api/generate-comp/route.ts"));
const answers = { q1: "a", q2: "b", q3: "c", q4: "d", q5: "e", q6: "f", q7: "g", q8: "h" };
const req = () =>
  new Request("http://localhost/api/generate-comp", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify({ careerText: "Editor at a newspaper, 2015 to 2020.", answers }),
  });

test("counter at the threshold: closed hour answers after_hours, no model call", async () => {
  (globalThis as any).__fake = { calls: [], comp: "{}", repair: "{}" };
  (globalThis as any).__counter = 60;
  const res = await POST(req());
  assert.equal(res.status, 429);
  assert.equal((await res.json()).reason, "after_hours");
  assert.equal((globalThis as any).__fake.calls.length, 0);
});

test("counter under the threshold: closed hour is not turned away for the clock", async () => {
  (globalThis as any).__fake = { calls: [], comp: "{}", repair: "{}" };
  (globalThis as any).__counter = 5;
  const res = await POST(req());
  const body = await res.json().catch(() => ({}));
  assert.notEqual(body.reason, "after_hours");
  assert.ok((globalThis as any).__fake.calls.length >= 1);
});
