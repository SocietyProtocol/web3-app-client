import type { BrowserContext, Request, Route } from "@playwright/test";

/**
 * Reusable traffic recorder and refusal injector for sponsorship / relayer
 * endpoints (kept decoupled so the upcoming /api/relay route can plug into
 * it directly).
 */
export type AaCall = {
  method: string;
  params: unknown[];
  at: number;
  /** The error the call was answered with, once the answer is in. */
  error?: { code: number; message: string };
  /** HTTP status of the answer, once it is in. */
  status?: number;
};

/**
 * An answer a test gives in place of the sponsorship endpoint: a JSON error
 * or, with `body`, any other response (e.g., a gateway's 429 page).
 */
export type AaAnswer = {
  /** Action / method names to answer. Left out: every call to the endpoint. */
  methods?: readonly string[];
  error?: { code: number; message: string; data?: unknown };
  /** HTTP status; 200 when left out. */
  status?: number;
  /** A body that is not a JSON reply, sent as text/plain. */
  body?: string;
};

export type AaFault = {
  /** How many calls it has answered so far. */
  hits(): number;
  /** The methods of those calls, in order. */
  methods(): string[];
  /** Stops answering: later calls reach the real endpoint again. */
  lift(): Promise<void>;
};

type Answer = { status: number; error?: { code: number; message: string } };

export class AaTraffic {
  /** Every call the page made to the watched endpoint, in order. */
  readonly calls: AaCall[] = [];

  private context?: BrowserContext;
  private endpointPath = "/api/relay";
  private readonly entries = new WeakMap<Request, AaCall>();
  private readonly early = new WeakMap<Request, Answer>();

  private isEndpoint = (url: URL) => url.pathname === this.endpointPath;

  /**
   * Starts recording POST requests to `endpointPath` (default `/api/relay`)
   * and their answers.
   */
  async attach(context: BrowserContext, options: { testIp: string; endpointPath?: string }) {
    this.context = context;
    if (options.endpointPath) this.endpointPath = options.endpointPath;
    context.on("request", (request) => {
      if (request.method() !== "POST") return;
      let url: URL;
      try {
        url = new URL(request.url());
      } catch {
        return;
      }
      if (!this.isEndpoint(url)) return;
      let body: unknown;
      try {
        body = JSON.parse(request.postData() ?? "");
      } catch {
        return;
      }
      for (const call of Array.isArray(body) ? body : [body]) {
        const { method, action, params } = (call ?? {}) as {
          method?: unknown;
          action?: unknown;
          params?: unknown;
        };
        const name = typeof method === "string" ? method : typeof action === "string" ? action : undefined;
        if (!name) continue;
        const entry: AaCall = { method: name, params: Array.isArray(params) ? params : [], at: Date.now() };
        this.calls.push(entry);
        if (Array.isArray(body)) continue;
        this.entries.set(request, entry);
        const answer = this.early.get(request);
        if (answer) Object.assign(entry, answer);
      }
    });
    await context.route(this.isEndpoint, async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.fallback();
      const response = await route.fetch({
        headers: {
          ...request.headers(),
          "x-forwarded-for": options.testIp,
          "cf-connecting-ip": options.testIp,
        },
        maxRedirects: 0,
        timeout: 0,
      });
      let error: Answer["error"];
      try {
        const reply = JSON.parse((await response.body()).toString("utf8")) as { error?: Answer["error"] };
        if (reply && !Array.isArray(reply) && reply.error) {
          error = { code: reply.error.code, message: reply.error.message };
        }
      } catch {
        // Not JSON: a gateway's page, or no body.
      }
      this.recordAnswer(request, { status: response.status(), ...(error ? { error } : {}) });
      await route.fulfill({ response });
    });
  }

  private recordAnswer(request: Request, answer: Answer) {
    const entry = this.entries.get(request);
    if (entry) Object.assign(entry, answer);
    else this.early.set(request, answer);
  }

  /**
   * Answers the page's calls to the endpoint in place of the server: all of
   * them, or those of `answer.methods`, `times` times or until the returned
   * fault is lifted.
   */
  async answer(answer: AaAnswer, options: { times?: number } = {}): Promise<AaFault> {
    const context = this.context;
    if (!context) throw new Error("AaTraffic.answer: attach(context) first");
    const methods = answer.methods ? new Set(answer.methods) : undefined;
    const answered: string[] = [];
    let remaining = options.times ?? Number.POSITIVE_INFINITY;
    const handler = async (route: Route) => {
      const request = route.request();
      if (request.method() !== "POST" || remaining <= 0) return route.fallback();
      let call: { id?: unknown; method?: unknown; action?: unknown } | undefined;
      try {
        call = JSON.parse(request.postData() ?? "") as { id?: unknown; method?: unknown; action?: unknown };
      } catch {
        return route.fallback();
      }
      const name =
        typeof call?.method === "string" ? call.method : typeof call?.action === "string" ? call.action : undefined;
      if (!call || Array.isArray(call) || !name) return route.fallback();
      if (methods && !methods.has(name)) return route.fallback();
      remaining -= 1;
      answered.push(name);
      this.recordAnswer(request, {
        status: answer.status ?? 200,
        ...(answer.body === undefined && answer.error
          ? { error: { code: answer.error.code, message: answer.error.message } }
          : {}),
      });
      if (answer.body !== undefined) {
        return route.fulfill({ status: answer.status ?? 200, contentType: "text/plain", body: answer.body });
      }
      return route.fulfill({
        status: answer.status ?? 200,
        contentType: "application/json",
        headers: { "cache-control": "no-store" },
        body: JSON.stringify({ error: answer.error }),
      });
    };
    await context.route(this.isEndpoint, handler);
    return {
      hits: () => answered.length,
      methods: () => [...answered],
      lift: () => context.unroute(this.isEndpoint, handler),
    };
  }

  clear() {
    this.calls.length = 0;
  }

  methods(): string[] {
    return this.calls.map((call) => call.method);
  }

  callsOf(...methods: string[]): AaCall[] {
    return this.calls.filter((call) => methods.includes(call.method));
  }

  /** The calls that were answered with an error, by the server or by `answer()`. */
  refusedCalls(): AaCall[] {
    return this.calls.filter((call) => call.error !== undefined);
  }
}
