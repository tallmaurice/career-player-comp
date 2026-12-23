// Stands in for @anthropic-ai/sdk in the route test. It records every request
// and answers from globalThis.__fake: { comp: the generation's text, repair: the
// repair call's text, or an Error to throw }.
type Fake = {
  calls: Array<{ kind: "stream" | "create"; params: any; claim?: boolean; rewrite?: boolean }>;
  comp: string;
  repair: string | Error;
  // The claim check's reply: fixed text, an Error to throw, or a function of the call's user message.
  claims?: string | Error | ((user: string, system?: string) => string | Error);
  // The rewrite desk's reply (a field written again whole).
  rewrite?: string | Error;
  // The report call itself fails with this.
  streamError?: Error;
};
const fake = (): Fake => (globalThis as any).__fake;
const reply = (text: string) => ({ content: [{ type: "text", text }] });

export default class Anthropic {
  constructor(_opts: unknown) {}
  messages = {
    stream: (params: any) => {
      fake().calls.push({ kind: "stream", params });
      const s = fake().streamError;
      if (s) throw s;
      return { finalMessage: async () => reply(fake().comp) };
    },
    create: async (params: any) => {
      // The claim check's call (its system prompt opens "You are the fact desk") answers from fake().claims.
      const isClaim = typeof params.system === "string" && /^You are the (?:fact|answers) desk/.test(params.system);
      const isRewrite = typeof params.system === "string" && params.system.startsWith("You are the rewrite desk");
      fake().calls.push({ kind: "create", params, claim: isClaim, ...(isRewrite ? { rewrite: true } : {}) });
      const c = fake().claims ?? '{"claims":[]}';
      const r = isClaim ? (typeof c === "function" ? c(params.messages[0].content, params.system) : c) : isRewrite ? (fake().rewrite ?? "{}") : fake().repair;
      if (r instanceof Error) throw r;
      return reply(r);
    },
  };
}
