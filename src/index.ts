/**
 * The official TypeScript and JavaScript SDK for Geniffy, the memory infrastructure for AI applications and agents.
 *
 *   import { Geniffy } from "geniffy";
 *   const g = new Geniffy();                       // reads GENIFFY_API_KEY
 *   await g.memories.add({ text: "Priya Nair signs the Lumen renewal, and it comes up in March." });
 *   const { answer } = await g.ask("Who signs the Lumen renewal?");
 *
 * No dependencies: the platform's fetch, FormData and Blob (Node 18+, Deno, Bun, edge runtimes).
 * Retries: reads, deletes and files.put (the same text twice is the same file) are retried on network errors,
 * 408, 429 and 5xx; adding is retried only on 429, so a retry never saves a note twice.
 */

import { wrapClient, type WrapOptions } from "./wrap.js";

export type { WrapOptions };

export const VERSION = "0.9.0";
export const DEFAULT_BASE_URL = "https://api.geniffy.com";
/** Each region's address, by name. An account's memory is stored in the region it was made in, and its key works only
 *  there, so a client calls that region; "in" is the default. */
export const REGIONS = { in: DEFAULT_BASE_URL, eu: "https://eu.api.geniffy.com" } as const;
export type Region = keyof typeof REGIONS;

export type Kind = "all" | "people" | "plan" | "pref" | "detail";

export interface SourceRef {
  id: string | null;
  kind: string;
  title: string;
  /** the labels on that source */
  labels?: Labels;
}

export interface Memory {
  id: number;
  text: string;
  /** people, plan, pref or detail */
  kind: string;
  about?: string | null;
  /** current, or clash when two memories disagree */
  status: string;
  learned_at?: string | null;
  /** when it was said */
  said_at?: string | null;
  /** the day it is about, when it is about one */
  date?: string | null;
  source?: SourceRef | null;
  /** the sentence it came from (on memories.get) */
  quote?: string | null;
}

export interface MemoryPage {
  memories: Memory[];
  counts: Record<string, number>;
  total: number;
  next: number | null;
}

export interface MemoryDetail {
  memory: Memory;
  history: Memory[];
}

/** This month's use, for the whole account, against the plan (usage()). Saving, briefings and search are free and
 *  never counted. */
export interface Usage {
  /** free, pro or max: the same plans for everyone, the API in every one; startup or scale: a company's plan */
  plan: string;
  /** on the 14 days of Pro every account gets once */
  trial: boolean;
  period_start: string;
  /** when it resets */
  period_end: string;
  /** tokens learned this month from everything saved, every way in, your app's users included */
  learned_tokens: number;
  /** the tokens the plan learns in a month */
  included_tokens: number;
  /** saved and searchable, waiting to be learned next month (or at once with extra learning on) */
  waiting_tokens: number;
  /** written answers and context blocks */
  answers: number;
  included_answers: number;
  /** extra learning: past the plan, learned and answered at once, per million tokens and per 1,000 answers at the rate on geniffy.com/pricing */
  extra_on: boolean;
  extra_cap_usd: number;
  extra_used_usd: number;
  /** learning against the plan: near at 80%; over: new saves wait; extra: extra learning carries on */
  state: "ok" | "near" | "over" | "extra" | "paused";
}

export interface Source {
  id: string;
  kind: "note" | "file" | "link";
  title: string;
  /** waiting: saved past this month's use, kept, and learned once there is room */
  status: "reading" | "learned" | "failed" | "waiting";
  /** why it failed, in plain words */
  error?: string | null;
  facts?: number | null;
  url?: string | null;
  file_name?: string | null;
  file_type?: string | null;
  size_bytes?: number | null;
  added_by?: string | null;
  added_at?: string | null;
  /** your own id for it, when you gave one */
  external_id?: string | null;
  /** your own name/value pairs on it */
  labels?: Labels;
}

/** A source's labels: your own name/value pairs, such as { channel: "email" }. */
export type Labels = Record<string, string>;
/** A filter by labels: every name must match, and a list of values is any one of them
 *  ({ channel: ["email", "chat"] }). */
export type LabelFilter = Record<string, string | string[]>;

/** A filter in a query string: label=name:value, once for each value. */
function labelQuery(labels?: LabelFilter): string[] | undefined {
  if (!labels) return undefined;
  return Object.entries(labels).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}:${x}`));
}

export interface SourcePage {
  sources: Source[];
  total: number;
  next: number | null;
}

export interface Answer {
  question: string;
  /** null when nothing you added supports an answer; `message` then says so */
  answer: string | null;
  message: string | null;
  /** When there is no answer, why: never_told (nothing added says it), forgotten (forgotten on request),
   *  out_of_date (what was said no longer holds) or held (it reads as someone else's private detail). */
  why?: "never_told" | "forgotten" | "out_of_date" | "held" | null;
  memories: Memory[];
  clash: boolean;
}

export interface ClientOptions {
  /** Defaults to GENIFFY_API_KEY. */
  apiKey?: string;
  /** Defaults to GENIFFY_BASE_URL, then the address of `region`. */
  baseURL?: string;
  /** The region your account was made in; leave it out. Defaults to GENIFFY_REGION. A baseURL wins over it, but one
   *  that is another region's address is refused. */
  region?: Region;
  /** Milliseconds per attempt. Default 60000. */
  timeout?: number;
  /** Default 2. */
  maxRetries?: number;
  /** Your own fetch (tests, proxies). */
  fetch?: typeof fetch;
  /**
   * One of YOUR users. Every call this client makes then reaches that user's memory alone, and no
   * other space can read it. Leave it out and the client reaches your own memory, the one the
   * Geniffy app shows you, which is what a personal script wants.
   *
   * You usually want `client.space(id)` instead: one client for the process, one bound client per
   * request, so a space can never be forgotten on a call.
   */
  space?: string | number;
  /** For a package built on this SDK: its own name and version ("geniffy-ai-sdk/0.1.0"), sent after the SDK's,
   *  so the Requests page shows which integration made each call. */
  integration?: string;
}

const INTEGRATION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/;

/** The API's own words for a space name it refuses, so a name refused here reads as one refused there. */
export const BAD_SPACE = "A space is your own name for one of your users: up to 128 letters, digits, dots, dashes, " +
  "underscores, @ or +, starting with a letter, a digit or +, like customer_1042, rina.das@example.com or +14155550123.";

// One of your users, by your own name for them: a string, or an integer id. A blank one is refused, not
// read as no space: a client with no space reads YOUR memory, so a user with no id would land in it. Only what cannot
// travel at all is refused here besides: a space goes in a header, and fetch throws a bare TypeError for a header
// holding a letter outside ASCII ("Couldn't reach Geniffy: TypeError." for a Bengali name; outsider test, 12 Dec
// 2026). The rest of the rule is the API's to apply, so a name a later API allows is never refused by this one.
function spaceName(space: unknown, what: string): string {
  const named = typeof space === "number" && Number.isSafeInteger(space) ? String(space) : space;
  if (typeof named !== "string") {
    throw new TypeError(`${what} takes your name for one of your users, a string or an integer id, not ` +
      `${named === null ? "null" : typeof named}.`);
  }
  const name = named.trim();
  if (!name) {
    throw new TypeError(`${what} got a blank space. A client with no space reads your own memory, so a user ` +
      "with no id would land in it. Pass the user's id, or use the client itself for your own memory.");
  }
  if (!/^[\x20-\x7e]+$/.test(name)) {
    throw new BadRequestError(BAD_SPACE + " This one has letters outside A to Z: name the space by your own id for " +
      "the person (a number, an email address or a phone number), and keep their name in what you save.",
      { code: "bad_space" });
  }
  return name;
}

// The docs' own stand-in for a key, and the usual others. Sent, each is refused by the API with a sentence that only
// says the key is wrong; caught here, the client says where the stand-in came from before any call. Only these are
// refused here: whether a real-looking key works is the API's to say, so a key of a shape this version does not know
// is never turned away by it.
const PLACEHOLDER = /^(?:gnf_live_)?(?:\.{2,}|\u2026|x{3,}|\*{3,}|<[^>]*>|\{[^}]*\}|\[[^\]]*\]|(?:your|my)?[_-]?(?:geniffy)?[_-]?(?:api)?[_-]?(?:key|token|secret)(?:[_-]?here)?)$/i;
const KEY_HOME = "Make one at https://geniffy.com/app/api/keys (in the Geniffy app: API, Keys).";

// A key as it was meant: without the quotes or spaces a .env file, a shell or a copy and paste left around it.
function tidyKey(key: string): string {
  let k = key.trim();
  while (k.length >= 2 && k[0] === k[k.length - 1] && "\"'`".includes(k[0]!)) k = k.slice(1, -1).trim();
  return k.replace(/^["'`]+|["'`]+$/g, "").replace(/\s+/g, "");
}

// GENIFFY_API_KEY from a .env file in the folder the program runs in, on Node (20.16 and later, 22.3 and later), and
// the file's path. Only that one line is read, and nothing is put in the environment: the file is where a key is kept,
// not a configuration this client applies. Elsewhere (a browser, an edge runtime, an older Node) there is none.
function dotenvKey(): [string, string] {
  const g = globalThis as { process?: { cwd?: () => string; getBuiltinModule?: (id: string) => unknown } };
  try {
    const fs = g.process?.getBuiltinModule?.("node:fs") as { readFileSync?: (p: string, e: string) => string } | undefined;
    const path = g.process?.getBuiltinModule?.("node:path") as { join?: (...p: string[]) => string } | undefined;
    const cwd = g.process?.cwd?.();
    if (!fs?.readFileSync || !path?.join || !cwd) return ["", ""];
    const file = path.join(cwd, ".env");
    for (const line of fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?GENIFFY_API_KEY\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      let value = m[1]!.trim();
      const q = value[0];
      if (q === '"' || q === "'") {
        const end = value.indexOf(q, 1);
        value = end > 0 ? value.slice(1, end) : value.slice(1);
      } else {
        value = value.split(/\s+#/)[0]!;
      }
      return [tidyKey(value), file];
    }
  } catch {
    // no .env file, or one that can't be read: as if there were none
  }
  return ["", ""];
}

// The key: apiKey, else GENIFFY_API_KEY, else GENIFFY_API_KEY in a .env file where the program runs. Each is used only
// when the one before it is not set, so a key passed or set in the environment always wins.
function apiKey(given: string | undefined): string {
  let said = given?.trim() ? "apiKey" : "GENIFFY_API_KEY";
  let key = tidyKey((given?.trim() ? given : env("GENIFFY_API_KEY")) ?? "");
  if (!key) {
    const [fromFile, file] = dotenvKey();
    [key, said] = [fromFile, `GENIFFY_API_KEY in ${file}`];
  }
  if (!key) {
    throw new AuthenticationError("No API key. Pass { apiKey }, set GENIFFY_API_KEY, or put the line " +
      `GENIFFY_API_KEY=gnf_live_... in a .env file in the folder you run from. ${KEY_HOME}`);
  }
  if (PLACEHOLDER.test(key)) {
    throw new AuthenticationError(`${said} holds "${key.slice(0, 24)}", the example from the docs, not a key. ${KEY_HOME}`);
  }
  return key;
}

// ── errors ────────────────────────────────────────────────────────────────────
export class GeniffyError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly body?: Record<string, unknown>;
  /** The id Geniffy gave the call (its X-Request-ID): log it, and paste it into Requests in the Geniffy app
   *  to see exactly what was sent and what came back. Undefined when the call never arrived. */
  readonly requestId?: string;

  constructor(message: string, opts: { status?: number; code?: string; body?: Record<string, unknown>; cause?: unknown; requestId?: string } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = new.target.name;
    this.status = opts.status;
    this.code = opts.code;
    this.body = opts.body;
    this.requestId = opts.requestId;
  }
}
/** Geniffy could not be reached, after the retries. */
export class APIConnectionError extends GeniffyError {}
/** The key is missing, wrong or revoked. */
export class AuthenticationError extends GeniffyError {}
export class NotFoundError extends GeniffyError {}
export class BadRequestError extends GeniffyError {}
/** A file or link could not be read; `source` is the row it left, with the reason. */
export class UnreadableError extends BadRequestError {
  get source(): Source | undefined {
    const err = (this.body?.error ?? {}) as { source?: Source };
    return err.source;
  }
}
export class RateLimitError extends GeniffyError {}
/**
 * This month's use is up (402, code allowance_used): past the plan, what waits to be learned has reached its fair-use
 * limit (ten months of the plan's learning). Search and recall keep working; saving resumes when the month resets
 * (usage() says when), at once with extra learning on, or on a bigger plan. Not retried.
 */
export class UsageLimitError extends GeniffyError {}
export class InternalServerError extends GeniffyError {}
/** A delivery verifyWebhook could not prove Geniffy sent, signed with your webhook's secret, in the last few minutes:
 *  answer it 400 and do nothing with it. */
export class WebhookSignatureError extends GeniffyError {}

function errorFrom(status: number, body: Record<string, unknown>, requestId?: string): GeniffyError {
  const err = (typeof body.error === "object" && body.error !== null ? body.error : {}) as { code?: string; message?: string };
  const message = err.message ?? (typeof body.detail === "string" ? body.detail : `Geniffy answered ${status}.`);
  const opts = { status, code: err.code, body, requestId };
  if (status === 401 || status === 403) return new AuthenticationError(message, opts);
  if (status === 404) return new NotFoundError(message, opts);
  if (status === 422 && err.code === "unreadable") return new UnreadableError(message, opts);
  if ([400, 409, 413, 422].includes(status)) return new BadRequestError(message, opts);
  if (status === 402) return new UsageLimitError(message, opts);
  if (status === 429) return new RateLimitError(message, opts);
  if (status >= 500) return new InternalServerError(message, opts);
  return new GeniffyError(message, opts);
}

// ── the client ────────────────────────────────────────────────────────────────
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);

// Why a call never arrived, in words: the name and the reason, and the system's own code beneath it (fetch says only
// "fetch failed", and Node keeps ENOTFOUND or ECONNREFUSED in its cause). "Couldn't reach Geniffy: TypeError." told
// nobody anything (outsider test, 12 Dec 2026).
function unreached(base: string, cause: unknown, timedOut: boolean, timeout: number): string {
  if (timedOut) return `Geniffy at ${base} did not answer within ${Math.round(timeout / 1000)} seconds.`;
  const e = cause as { name?: string; message?: string; cause?: { code?: string; message?: string } } | undefined;
  const why = [e?.message || e?.name || "network error", e?.cause?.code || e?.cause?.message].filter(Boolean);
  return `Couldn't reach Geniffy at ${base}: ${why.join(" (")}${why.length > 1 ? ")" : ""}.`;
}

function env(name: string): string | undefined {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return g.process?.env?.[name];
}

// An option, else its environment variable. A blank one counts as not set: docker compose passes a variable the
// host never set as "", which means the default, not a region or an address named "".
function setting(given: string | undefined, name: string): string | undefined {
  return given?.trim() || env(name)?.trim() || undefined;
}

// Where calls go: baseURL, else GENIFFY_BASE_URL, else the region's address (region, else GENIFFY_REGION, else "in").
// A region is checked wherever it is named, a base URL or not. A base URL that is another region's address is refused
// rather than called: a GENIFFY_BASE_URL left over in an environment would otherwise send one region's data to the
// other, under a key that works only in its own. Any other address (a local server, a test double) wins as before.
function baseAddress(baseURL?: string, region?: string): string {
  const said = region?.trim() ? "region" : "GENIFFY_REGION";
  const where = setting(region, "GENIFFY_REGION")?.toLowerCase();
  if (where && !Object.prototype.hasOwnProperty.call(REGIONS, where)) {
    throw new TypeError(`${said} is one of: ${Object.keys(REGIONS).join(", ")} (the region your account was made in).`);
  }
  const given = baseURL?.trim() ? "baseURL" : "GENIFFY_BASE_URL";
  const named = setting(baseURL, "GENIFFY_BASE_URL");
  if (!named) return REGIONS[(where ?? "in") as Region];
  const url = named.replace(/\/+$/, "");
  const other = Object.keys(REGIONS).find((name) => REGIONS[name as Region] === url.toLowerCase());
  if (where && other && other !== where) {
    throw new TypeError(`${said} is '${where}', but ${given} is the address of region '${other}' (${url}). Keep one ` +
      "of the two: the region your account was made in.");
  }
  return url;
}

function delay(attempt: number, response?: Response): number {
  const after = Number(response?.headers.get("retry-after"));
  if (response && Number.isFinite(after) && after >= 0 && after <= 60) return after * 1000;
  return Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() / 2);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Body = { json?: unknown; form?: FormData; query?: Record<string, string | number | string[] | undefined> };

export class Geniffy {
  readonly memories: Memories;
  readonly sources: Sources;
  /** Files kept with their exact text, such as the ones Claude's memory tool writes (see `geniffy/claude`) */
  readonly files: Files;
  /** Keys limited to one of your users, on a client bound to them: client.space(id).keys */
  readonly keys: Keys;
  /** The sections profiles are grouped into: every user's on the plain client, one user's on client.space(id) */
  readonly sections: Sections;
  /** Skills: how-tos a run proved, with their steps, how to check them and their proof; matched to an error the
   *  moment a tool fails */
  readonly skills: Skills;
  /** Addresses of yours told the moment a source is learned or fails: webhooks.create(url). */
  readonly webhooks: Webhooks;
  readonly maxRetries: number;
  readonly timeout: number;
  /** The one of your users this client is bound to, or "" for your own memory. */
  readonly boundSpace: string;
  readonly #opts: ClientOptions;
  readonly #key: string;
  readonly #base: string;
  readonly #fetch: typeof fetch;

  constructor(opts: ClientOptions = {}) {
    const key = apiKey(opts.apiKey);
    this.#opts = opts;
    this.#key = key;
    this.#base = baseAddress(opts.baseURL, opts.region);
    this.#fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeout = opts.timeout ?? 60_000;
    this.maxRetries = Math.max(0, opts.maxRetries ?? 2);
    this.boundSpace = opts.space === undefined || opts.space === null ? "" : spaceName(opts.space, "space:");
    if (opts.integration !== undefined && !INTEGRATION.test(opts.integration)) {
      throw new TypeError('integration is a name and a version, such as "geniffy-ai-sdk/0.1.0".');
    }
    this.memories = new Memories(this);
    this.sources = new Sources(this);
    this.files = new Files(this);
    this.keys = new Keys(this);
    this.sections = new Sections(this);
    this.skills = new Skills(this);
    this.webhooks = new Webhooks(this);
  }

  /**
   * The same client, pointed at one of YOUR users. Everything it reads and writes is that user's
   * memory alone; nothing else can see it.
   *
   *     const client = new Geniffy({ apiKey });          // once, for the process
   *     const mem = client.space(req.user.id);           // per request
   *     await mem.memories.add("Prefers WhatsApp.");
   *     const answer = await mem.ask("How should we reach them?");
   *
   * `space` is your own name for that user and nothing is read into it: the id you already give them,
   * up to 128 letters, digits, dots, dashes, underscores, @ or +, so an id, an email address or a phone number. A
   * blank one (or undefined, or null) throws rather than reading your own memory.
   */
  space(space: string | number): Geniffy {
    return new Geniffy({ ...this.#opts, apiKey: this.#key, space: spaceName(space, "space()") });
  }

  /** @internal */
  async request<T>(method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH", path: string, body: Body = {}): Promise<T> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(body.query ?? {})) {
      if (Array.isArray(v)) for (const each of v) url.searchParams.append(k, each);
      else if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#key}`,
      Accept: "application/json",
      "X-Geniffy-Client": `geniffy-js/${VERSION}${this.#opts.integration ? ` ${this.#opts.integration}` : ""}`,
    };
    // One header carries the space, so every call a bound client makes is scoped without any
    // method having to take it, and a space can never be dropped by forgetting an argument.
    if (this.boundSpace) headers["X-Geniffy-Space"] = this.boundSpace;
    if (body.json !== undefined) headers["Content-Type"] = "application/json";
    const payload = body.form ?? (body.json !== undefined ? JSON.stringify(body.json) : undefined);

    for (let attempt = 0; ; attempt++) {
      const last = attempt >= this.maxRetries;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeout);
      let response: Response | undefined;
      try {
        response = await this.#fetch(url, { method, headers, body: payload, signal: ctrl.signal });
      } catch (cause) {
        clearTimeout(timer);
        // a POST that failed in flight may have arrived: never sent twice
        if (!last && method !== "POST" && method !== "PATCH") {
          await sleep(delay(attempt));
          continue;
        }
        throw new APIConnectionError(unreached(this.#base, cause, ctrl.signal.aborted, this.timeout), { cause });
      }
      clearTimeout(timer);
      const retry = response.status === 429 || (method !== "POST" && method !== "PATCH" && RETRY_STATUS.has(response.status));
      if (!last && retry) {
        await sleep(delay(attempt, response));
        continue;
      }
      const text = await response.text();
      let data: Record<string, unknown> = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { error: { code: "bad_response", message: text.slice(0, 300) } };
        }
      }
      if (!response.ok) throw errorFrom(response.status, data, response.headers.get("x-request-id") ?? undefined);
      return data as T;
    }
  }

  /** An answer from your memory only. `answer` is null when nothing you added supports one. With labels, only
   *  from what the sources carrying them said. */
  ask(question: string, opts: { labels?: LabelFilter } = {}): Promise<Answer> {
    return this.request<Answer>("POST", "/v1/ask", { json: { question, labels: opts.labels } });
  }

  /** The memories that best match `q`, best first. `labels: { channel: "email" }` keeps to the sources
   *  carrying them: every name must match, and a list of values is any one of them. */
  async search(q: string, opts: { limit?: number; kind?: Kind; labels?: LabelFilter } = {}): Promise<Memory[]> {
    const out = await this.request<MemoryPage>("POST", "/v1/search", {
      json: { q, limit: opts.limit ?? 10, kind: opts.kind, labels: opts.labels },
    });
    return out.memories;
  }

  /** The same search, with everything else the memory learned that bears on `q`: the memories, then the lessons
   *  (rules and how-tos), episodes (what happened) and intentions (open promises) that match it, by meaning and by
   *  the words themselves, each naming its source. `saved` holds saved text whose own words match, so what was added a
   *  moment ago is found before its memories are learned. With labels, or a kind other than all, only memories come
   *  back. */
  async searchFull(q: string, opts: { limit?: number; kind?: Kind; labels?: LabelFilter } = {}): Promise<SearchFull> {
    const out = await this.request<Partial<SearchFull>>("POST", "/v1/search", {
      json: { q, limit: opts.limit ?? 10, kind: opts.kind, labels: opts.labels },
    });
    return { memories: out.memories ?? [], saved: out.saved ?? [], lessons: out.lessons ?? [],
             episodes: out.episodes ?? [], intentions: out.intentions ?? [] };
  }

  /**
   * The memories that bear on a question, already written out for YOUR prompt.
   *
   *     const prompt = `${await mem.context(question)}

User: ${question}`;
   *
   * This is the ten lines of formatting every integration writes after calling search, so it is
   * written here once. It is never empty: when nothing is held it says so in words, because an
   * empty block reads to a model as permission to invent.
   */
  async context(question: string,
                opts: { limit?: number; kind?: Kind; withSources?: boolean; labels?: LabelFilter } = {}): Promise<string> {
    const out = await this.contextFull(question, opts);
    return out.context;
  }

  /** The same, with the memories behind it and whether anything was found. */
  contextFull(question: string,
              opts: { limit?: number; kind?: Kind; withSources?: boolean; labels?: LabelFilter } = {}): Promise<ContextResult> {
    return this.request<ContextResult>("POST", "/v1/context", {
      json: { question, limit: opts.limit ?? 12, kind: opts.kind, with_sources: opts.withSources ?? true,
              labels: opts.labels },
    });
  }

  /** What stays true about someone, and what is going on with them now. */
  profile(subject?: string): Promise<Profile> {
    return this.request<Profile>("GET", "/v1/profile", { query: { subject } });
  }

  /** What to read before dealing with someone. */
  brief(subject?: string, opts: { limit?: number; labels?: LabelFilter } = {}): Promise<Brief> {
    return this.request<Brief>("GET", "/v1/brief", { query: { subject, limit: opts.limit, label: labelQuery(opts.labels) } });
  }

  // ── what a session opens with: where things stand, what happened, what was learned and promised

  /**
   * What this moment needs, written out for YOUR prompt within `budgetChars`: where the project stands (goal,
   * focus, open items, decisions, next steps), what is due or was promised, the rules and lessons that apply,
   * what happened (the latest and the most related to `cue` first), then the memories, each dated. Open a session
   * with it, and call it again when the task changes:
   *
   *     const system = `${await mem.briefing({ project: "checkout", cue: userMessage })}\n\n${instructions}`;
   *
   * `project` is the label your sources carry (a project, context, thread or repo label); leave it out for every
   * project. Read, not written by a model, so it is fast enough for every turn.
   */
  async briefing(opts: { project?: string; cue?: string; budgetChars?: number } = {}): Promise<string> {
    return (await this.briefingFull(opts)).briefing;
  }

  /** The same, with its parts: now (each with its status), due (each with due and overdue), lessons, episodes and
   *  memories, each with its source; last (the latest sitting), unread (the newest turns not yet read into the rest)
   *  and cursor (what changes() takes, to hear what ends while you hold this). */
  briefingFull(opts: { project?: string; cue?: string; budgetChars?: number } = {}): Promise<Briefing> {
    return this.request<Briefing>("POST", "/v1/briefing", {
      json: { project: opts.project, cue: opts.cue ?? "", budget_chars: opts.budgetChars ?? 6000 },
    });
  }

  /** Where things stand, per project: goal, focus, what is open (and since when), decisions with their reasons,
   *  next steps, blockers and what was finished. */
  async now(project?: string): Promise<State[]> {
    return (await this.request<{ now: State[] }>("GET", "/v1/now", { query: { project } })).now;
  }

  /** What happened, as stories, newest first: what happened, how it ended, what it led to, its source. */
  async episodes(opts: { project?: string; limit?: number } = {}): Promise<Episode[]> {
    return (await this.request<{ episodes: Episode[] }>("GET", "/v1/episodes",
      { query: { project: opts.project, limit: opts.limit ?? 20 } })).episodes;
  }

  /** Rules, how-tos and lessons, strongest first, each with when it applies and why. */
  async lessons(opts: { project?: string; limit?: number } = {}): Promise<Lesson[]> {
    return (await this.request<{ lessons: Lesson[] }>("GET", "/v1/lessons",
      { query: { project: opts.project, limit: opts.limit ?? 50 } })).lessons;
  }

  /** Promises and plans, yours and those made to you, with their triggers: open (the default), done or dropped. */
  async intentions(opts: { status?: "open" | "done" | "dropped"; limit?: number } = {}): Promise<Intention[]> {
    return (await this.request<{ intentions: Intention[] }>("GET", "/v1/intentions",
      { query: { status: opts.status ?? "open", limit: opts.limit ?? 50 } })).intentions;
  }

  /** How well the memory answers about its own work: each night it writes questions from what it read, answers them
   *  and marks the answers. `health` is the share right (0 to 1), with the questions; null before its first night. */
  memoryHealth(): Promise<MemoryHealth> {
    return this.request<MemoryHealth>("GET", "/v1/memory-health");
  }

  /** Mark a promise or plan done, dropped, or open again. */
  async setIntention(id: number, status: "done" | "dropped" | "open" = "done"): Promise<Intention> {
    return (await this.request<{ intention: Intention }>("POST", `/v1/intentions/${Number(id)}`, { json: { status } })).intention;
  }

  /** Who and what the memory holds, and how they connect, as it is now: nodes, edges, possible_duplicates (pairs to
   *  decide with resolveDuplicate) and typing (true while older memories are still being sorted). { history: true }
   *  adds lines that ended: such an edge has current false and until, the day it ended. */
  graph(opts: { history?: boolean } = {}): Promise<Graph> {
    return this.request<Graph>("GET", "/v1/graph", { query: { history: opts.history ? "true" : undefined } });
  }

  /** Decide one of graph()'s possible_duplicates. same: true merges the two, keeping the fuller name and every memory
   *  and line of both, and returns merge_id, which undoMerge takes. same: false keeps them apart, and the pair is not
   *  suggested again. */
  resolveDuplicate(id: number, opts: { same: boolean }): Promise<{ id: number; same: boolean; merge_id: number | null }> {
    return this.request("POST", `/v1/graph/duplicates/${Number(id)}`, { json: { same: Boolean(opts.same) } });
  }

  /** The two records apart again, each with its own memories and lines. */
  undoMerge(mergeId: number): Promise<{ merge_id: number; undone: boolean; already: boolean }> {
    return this.request("POST", `/v1/graph/merges/${Number(mergeId)}/undo`);
  }

  /** What changed after a cursor, oldest first: what ended, was replaced, was done, was moved or now clashes. For an
   *  agent that holds a briefing through a long run: pass briefingFull()'s cursor, act on what comes back, then pass
   *  the cursor this returns. since 0 reads every change. */
  changes(opts: { since?: number; limit?: number } = {}): Promise<Changes> {
    return this.request<Changes>("GET", "/v1/changes", { query: { since: opts.since ?? 0, limit: opts.limit ?? 50 } });
  }

  /** Where this user is, as setTimezone left it. */
  timezone(): Promise<Timezone> {
    return this.request<Timezone>("GET", "/v1/timezone");
  }

  /** Set where this user is, once, so their dates read right: "tomorrow" said at 22:30 in Los Angeles is the next day
   *  there, whatever the day is in UTC. timezone is an IANA zone or an offset ("Europe/Berlin", "+05:30"; "" goes back
   *  to UTC). dateOrder is how they write a numeric date: "DMY", "MDY", or "" for their zone's way. */
  setTimezone(timezone?: string, opts: { dateOrder?: string } = {}): Promise<Timezone> {
    if (timezone === undefined && opts.dateOrder === undefined) {
      throw new TypeError("Pass a timezone (an IANA zone or an offset such as +05:30), dateOrder, or both.");
    }
    return this.request<Timezone>("PUT", "/v1/timezone", { json: { timezone, date_order: opts.dateOrder } });
  }

  /** Everything held, as the user's own copy: every memory, current or not, with its status and the sentence it
   *  came from, every source, every file by its path (files.get(path) reads each one's text), and the stories,
   *  lessons and promises read from them, each with every source it names, and where things stand. On
   *  client.space(id), for a user who asks what you hold about them. */
  export(): Promise<Export> {
    return this.request<Export>("GET", "/v1/export");
  }

  /** Whose key this is, and which space this client is reading. */
  me(): Promise<{ name: string | null; memory: string; space: string | null }> {
    return this.request("GET", "/v1/me");
  }

  /**
   * This month's use for the whole account, against the plan: tokens learned and waiting, answers, what the plan
   * includes, extra learning, and when it resets. Saving, briefings and search are free and never counted.
   */
  usage(): Promise<Usage> {
    return this.request<Usage>("GET", "/v1/usage");
  }

  /**
   * An agent's or a chat's session, saved as it goes into one memory: hand save() the whole conversation after each
   * turn, and only the messages it has not sent yet go to Geniffy.
   *
   *   const run = mem.session("run-42", { title: "Refund agent" });
   *   await run.save(messages);   // after every turn
   */
  session(id: string, opts: { title?: string } & WithLabels & WithTimezone = {}): Session {
    return new Session(this, id, opts);
  }

  /**
   * A model client that remembers, in one line. Hand it an Anthropic or OpenAI client and use what comes back the same
   * way:
   *
   *   const claude = client.space(user.id).wrap(new Anthropic(), { session: chat.id });
   *   const reply = await claude.messages.create({ model, max_tokens: 1024, messages });
   *
   * Before each reply the user's briefing goes in the system prompt, after your own. After the final answer the run is
   * saved, tool calls included, into one memory for the session. `stream: true` works as it did. If Geniffy can't be
   * reached the reply goes on without memory, and onError hears about it.
   */
  wrap<T extends object>(client: T, options: WrapOptions = {}): T {
    return wrapClient(this, client, options);
  }

  /** Who this user is, as setPerson() left it. */
  person(): Promise<Person> {
    return this.request<Person>("GET", this.personPath("person()"));
  }

  /**
   * Say who this user is. Named, what is said about them by name (a doctor's note, a support chat, an email about
   * them) is theirs and kept; unnamed, it reads like someone else's health, faith or record and is held back. Naming
   * them later keeps what was held back about them (`released` counts it). `about`: a few lines that help read what
   * they say. "" clears either; only what you pass changes.
   */
  setPerson(name?: string, opts: { about?: string } = {}): Promise<Person> {
    const json: Record<string, string> = {};
    if (name !== undefined) json.name = String(name);
    if (opts.about !== undefined) json.about = String(opts.about);
    if (!Object.keys(json).length) throw new TypeError("Pass name, about, or both: only what you pass changes.");
    return this.request<Person>("PATCH", this.personPath("setPerson()"), { json });
  }

  private personPath(call: string): string {
    if (!this.boundSpace) {
      throw new TypeError(`${call} is for one of your users: client.space("customer_1042").${call.replace("()", "")}(...)`);
    }
    return `/v1/spaces/${encodeURIComponent(this.boundSpace)}`;
  }

  /** Which of your users have memory, busiest first. */
  async spaces(): Promise<SpaceRow[]> {
    const out = await this.request<{ spaces: SpaceRow[] }>("GET", "/v1/spaces");
    return out.spaces;
  }

  /**
   * Everything one of your users ever said, gone: facts, sources, all of it. This is the call to
   * make when they ask to be forgotten. It cannot be undone.
   */
  async forgetSpace(space: string | number): Promise<void> {
    await this.request("DELETE", `/v1/spaces/${encodeURIComponent(spaceName(space, "forgetSpace()"))}`);
  }
}

export interface BatchResult {
  results: Array<{ index: number; source: Source | null; error: { code: string; message: string } | null }>;
  added: number;
  failed: number;
}

export interface ContextResult {
  question: string;
  /** Put this straight into your prompt. Never empty. */
  context: string;
  memories: Memory[];
  used: number;
  /** true when nothing stored bears on the question. */
  empty: boolean;
}

/** One thing a profile holds about someone. */
export interface Trait {
  /** the memory it rests on */
  fact_id: number;
  /** what it is about, such as employer or job_title */
  topic: string | null;
  /** the section it falls in, such as work or preferences */
  bucket: string;
  value: string | null;
  /** the sentence it rests on */
  statement: string;
  /** since when it has held, and until when, as ISO 8601 */
  since: string | null;
  until: string | null;
  /** true when two memories disagree about it */
  clash: boolean;
  /** worked out from what was said, rather than said */
  inference: boolean;
  /** how many times it was told */
  corroborations: number | null;
}

export interface Profile {
  subject: string | null;
  /** what stays true about them */
  lasting: Trait[];
  /** what is going on just now */
  current: Trait[];
  /** the memory ids under each section */
  grouped: Record<string, number[]>;
  memories: number;
}

export interface Brief {
  subject: string | null;
  summary: string | null;
  memories: Memory[];
  total: number;
}

/** A user's own copy of what is held. */
export interface Export {
  exported_at: string;
  /** where the memory is kept */
  stored_in: string;
  memories: (Memory & { quote?: string | null })[];
  sources: Source[];
  /** every file kept, by path and without its text, which files.get(path) returns exactly as written (left out by
   *  an API from before files) */
  files?: FileEntry[];
  /** every story of what happened, oldest first, each with its status: closed, or open when it was still going as
   *  its source ended (left out by an older API) */
  episodes?: Array<Episode & { status: string | null }>;
  /** every rule, how-to and lesson, oldest first, in use or not (its status: current, merged or struck), each with
   *  every source it was learned from, oldest first (left out by an older API) */
  lessons?: Array<Omit<Lesson, "sources"> & { sources: SourceRef[]; status: string | null }>;
  /** every promise and plan, oldest first: open, done or dropped, each with every source it came from, oldest first
   *  (left out by an older API) */
  intentions?: Array<Omit<Intention, "sources"> & { sources: SourceRef[] }>;
  /** where things stand, per project (left out by an older API) */
  now?: State[];
}

/** Where one project stands. */
export interface State {
  project: string | null;
  goal: string | null;
  focus: string | null;
  /** the work's state in a line: where it stopped */
  status?: string | null;
  open: Array<{ text: string; since: string | null }>;
  decisions: Array<{ what: string; why: string | null; when: string | null }>;
  /** in the order they were said */
  next_steps: string[];
  blockers: string[];
  /** what was finished; `by`, the words that closed it */
  done: Array<{ text: string; when: string | null; by?: string | null }>;
  updated_at: string | null;
}

/** Something that happened, as a story. */
export interface Episode {
  id: number;
  project: string | null;
  title: string | null;
  what_happened: string | null;
  /** how it ended */
  outcome: string | null;
  led_to: string | null;
  people: string[];
  decisions: Array<{ what: string; why: string | null }>;
  /** endings a later conversation corrected, oldest first: what it first seemed, and what showed otherwise */
  revised?: Array<{ was: string | null; why: string | null; at: string | null }>;
  started_at: string | null;
  ended_at: string | null;
  source: SourceRef;
}

/** A rule, how-to or lesson, with when it applies and why. */
export interface Lesson {
  id: number;
  project: string | null;
  kind: "rule" | "how_to" | "lesson" | null;
  statement: string | null;
  applies_when: string | null;
  why: string | null;
  /** how many times it was learned again */
  strength: number;
  /** the sources it was learned from last, five at most, the oldest of them first */
  sources: SourceRef[];
  /** how many sources it was learned from in all (left out by an older API) */
  sources_total?: number;
}

/** A promise or plan, with its trigger. */
export interface Intention {
  id: number;
  project: string | null;
  what: string | null;
  owner: string | null;
  trigger: "time" | "context" | "person" | "event" | null;
  /** when it is due, for a time */
  at: string | null;
  /** when it is due, as the person's own day or time */
  due?: string | null;
  /** true when that has passed and it is still open */
  overdue?: boolean;
  /** its trigger in words: "when testing ends" */
  when: string | null;
  status: "open" | "done" | "dropped" | null;
  /** the sources it came from last, five at most, the oldest of them first */
  sources: SourceRef[];
  /** how many sources it came from in all (left out by an older API) */
  sources_total?: number;
  /** when it was due before a later conversation moved it, oldest first, named as at and when are; empty when it
   *  was never moved (left out by an older API) */
  moved_from?: Array<{ at: string | null; when: string | null }>;
}

/** What searchFull() found: the memories, then the lessons, episodes and open promises that bear on the query. */
export interface SearchFull {
  memories: Memory[];
  /** saved text whose own words match, up to three (empty from an API before 0.8.0) */
  saved: Saved[];
  lessons: Lesson[];
  episodes: Episode[];
  intentions: Intention[];
}

/** Saved text found by its own words: a save from a moment ago before its memories are learned, or a prompt or
 *  document that teaches none. */
export interface Saved {
  /** the passage that matched, as it was sent, up to 600 characters */
  text: string;
  /** "saved": found by its own words, with no memory learned from it yet */
  status: string;
  source: { id: string | null; kind: string; title: string };
}

/** How well the memory answers about its own work, from the questions it asks itself each night. */
export interface MemoryHealth {
  health: number | null;
  tested_at: string | null;
  asked: number;
  score: number | null;
  items: Array<{ question: string | null; expected: string | null; answer: string | null; mark: "correct" | "partial" | "wrong" | null }>;
}

/** What a session opens with. */
export interface Briefing {
  project: string | null;
  /** Put this straight into your prompt. */
  briefing: string;
  now: State[];
  due: Intention[];
  lessons: Lesson[];
  episodes: Episode[];
  /** the latest sitting, oldest first */
  last?: Episode[];
  /** the newest turns, not yet read into the rest */
  unread?: { at: string | null; turns: Array<{ speaker: string | null; text: string | null }> } | null;
  memories: Memory[];
  /** what changes() takes, to hear what ends while you hold this */
  cursor?: number | null;
}

export interface Graph {
  /** type: person, company, project, place or other */
  nodes: Array<{ id: string; label: string; type: string; memories: number }>;
  /** current is false, and until is the day it ended, on a line from history: true */
  edges: Array<{ from: string; to: string; label: string; memory_ids: number[]; current?: boolean; until?: string | null }>;
  /** two nodes that may be one, a and b by their ids, to decide with resolveDuplicate() */
  possible_duplicates?: Array<{ id: number; a: string; b: string; reason: string }>;
  /** true while older memories are still being sorted */
  typing?: boolean;
}

/** Something that stopped being true: what ended, was replaced, was done, was moved or now clashes. */
export interface Change {
  id: number;
  at: string;
  /** replaced, ended, done, scheduled, moved or clash */
  change: string;
  /** memory, rule, promise, or where_things_stand */
  kind: string;
  was?: string | null;
  now?: string | null;
  because?: string | null;
  /** the day it ends, when that is still to come */
  until?: string | null;
  memory_id?: number | null;
  field?: string | null;
  project?: string | null;
  source: SourceRef;
}

export interface Changes {
  changes: Change[];
  /** pass this as `since` next time */
  cursor: number;
  more: boolean;
}

/** Who one of your users is: what is said about them by name is theirs. */
export interface Person {
  space: string;
  /** Who they are; null: not named yet. */
  name: string | null;
  about: string | null;
  timezone: string | null;
  date_order: string | null;
  /** After a change that names them: how many memories held back before were about them, and are kept from now on. */
  released?: number | null;
}

/** Where a user is, so their dates read right. */
export interface Timezone {
  space?: string | null;
  timezone: string | null;
  date_order: string | null;
}

export interface SpaceRow {
  /** Your own name for that user. */
  space: string;
  /** Notes, files and links added for them. */
  sources: number;
  /** Facts learned from those. */
  memories: number;
  last_added_at: string | null;
}

export interface ChatMessage {
  role: string;
  /** The words: a string, or the blocks or parts your framework holds (Anthropic, OpenAI), tool calls and tool
   *  results included. Facts come only from what was said; a tool's call and output tell Geniffy what
   *  happened. */
  content?: string | unknown[] | null;
  /** Or the parts, as the Vercel AI SDK and Gemini hold a message. */
  parts?: unknown[];
  /** Who, when the role does not say: a tool name, a participant. */
  name?: string;
  /** The tools an assistant called, as OpenAI and LangChain hold them. */
  tool_calls?: unknown[];
  /** For a tool result, the call it answers. */
  tool_call_id?: string;
  /** When it was said, ISO 8601, if your app keeps it. */
  time?: string;
}

/** When a note or conversation from the past was said: a Date, or an ISO 8601 string (2026-03-04,
 *  2026-03-04T09:30:00Z). What it teaches is dated by it. Left out, now. */
export interface SaidAt {
  saidAt?: Date | string;
}

/** Your own id for what you add: a ticket's, a document's, a conversation's. Sent again under the same id,
 *  the source is updated rather than added twice: only what changed is learned, and what was removed is
 *  taken back. Find or delete it by the same id with `sources.get({ externalId })` and `sources.delete`.
 *  An id that starts with "file:" is refused: those name the files kept with `files.put`. */
export interface ExternalId {
  externalId?: string;
}

/** Up to 20 of your own name/value pairs ({ channel: "email", project: "apollo" }) to filter search, context,
 *  ask, list and brief by. Sent again under the same externalId they replace the old ones, with nothing learned
 *  again; left out, they are kept; {} clears them. */
export interface WithLabels {
  labels?: Labels;
}

/** Where it was said: an IANA zone or an offset ("America/Los_Angeles", "+05:30"), so "tomorrow" and "the end of the
 *  month" read on that person's clock. Left out: the offset saidAt or the messages' times carry, else the zone
 *  setTimezone gave them, else UTC. */
export interface WithTimezone {
  timezone?: string;
}

export type AddInput =
  | string
  | ({ text: string; title?: string } & SaidAt & ExternalId & WithLabels & WithTimezone)
  | ({ url: string; title?: string } & ExternalId & WithLabels)
  /** A conversation as your framework already holds it. System and developer messages are skipped, and
   *  who said what is kept, so the user's words become facts about the user and not about your assistant. */
  | ({ messages: ChatMessage[]; title?: string } & SaidAt & ExternalId & WithLabels & WithTimezone)
  /** The next turns of an agent's or a chat's session: each call adds its messages to one memory for the whole
   *  session, however long it gets, so send only what is new since the last call (session().save() works that out). */
  | ({ messages: ChatMessage[]; session: string; title?: string } & WithLabels & WithTimezone);

// The body the API takes: saidAt goes as said_at, a Date as its moment in UTC; externalId as external_id.
function addBody(input: AddInput): Record<string, unknown> {
  const given = typeof input === "string" ? { text: input } : input;
  const { saidAt, externalId, ...rest } = given as typeof given & SaidAt & ExternalId;
  if ((rest as { session?: unknown }).session !== undefined) {   // the API says the same: refused before anything is sent
    if (!("messages" in rest)) throw new TypeError("session goes with messages: the turns of the session.");
    if (externalId !== undefined) throw new TypeError("Send session or externalId, not both: the session is the source's id.");
    if (saidAt !== undefined) throw new TypeError("saidAt does not go with session: each turn is dated as it arrives.");
  }
  const body: Record<string, unknown> = { ...rest };
  if (saidAt !== undefined) body.said_at = saidAt instanceof Date ? saidAt.toISOString() : String(saidAt);
  if (externalId !== undefined) body.external_id = String(externalId);
  return body;
}

/** A source named by Geniffy's id, or by the external id you added it under. */
export type SourceLookup = string | { externalId: string };

function lookup(ref: SourceLookup): { id?: string; externalId?: string } {
  if (typeof ref === "string") return { id: ref };
  if (ref && typeof ref.externalId === "string") return { externalId: ref.externalId };
  throw new TypeError("Name the source by its id, or as { externalId }.");
}

export class Memories {
  constructor(private readonly client: Geniffy) {}

  /** Add a note (a string or { text }), or a web page ({ url }) that Geniffy reads once. */
  async add(input: AddInput): Promise<Source> {
    const json = addBody(input);
    const out = await this.client.request<{ source: Source }>("POST", "/v1/memories", { json });
    return out.source;
  }

  /** Add a file: PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), or text (.txt, .md, .csv, .html). Under an
   *  externalId, a new version updates the source that id names. */
  async addFile(file: Blob | ArrayBuffer | Uint8Array,
                opts: { filename?: string; title?: string } & ExternalId & WithLabels = {}): Promise<Source> {
    const blob = file instanceof Blob ? file : new Blob([file as BlobPart]);
    const named = (file as unknown as { name?: unknown }).name;
    const name = opts.filename ?? (typeof named === "string" && named ? named : "file");
    const form = new FormData();
    form.append("file", blob, name);
    if (opts.title) form.append("title", opts.title);
    if (opts.externalId !== undefined) form.append("external_id", String(opts.externalId));
    if (opts.labels !== undefined) form.append("labels", JSON.stringify(opts.labels));
    const out = await this.client.request<{ source: Source }>("POST", "/v1/memories/file", { form });
    return out.source;
  }

  /**
   * Up to a hundred at once. One bad item does not take the rest down: every item comes back in
   * the order you sent it, with either its source or why it was refused.
   */
  async addMany(items: AddInput[]): Promise<BatchResult> {
    const json = { items: items.map(addBody) };
    return this.client.request<BatchResult>("POST", "/v1/memories/batch", { json });
  }

  /** Say what we got wrong and what is right. The wrong one is marked and never used again; what
   *  is right is learned as a new memory with its own source. Nothing is quietly overwritten. */
  async correct(id: number, text: string): Promise<{ id: number; corrected: boolean; source: Source }> {
    return this.client.request("PATCH", `/v1/memories/${id}`, { json: { text } });
  }

  /** One page of memories, newest first; with labels, only what the sources carrying them said. */
  list(opts: { kind?: Kind; limit?: number; cursor?: number; labels?: LabelFilter } = {}): Promise<MemoryPage> {
    return this.client.request<MemoryPage>("GET", "/v1/memories", {
      query: { kind: opts.kind, limit: opts.limit ?? 50, cursor: opts.cursor ?? 0, label: labelQuery(opts.labels) },
    });
  }

  /** Every memory, newest first, a page at a time: for await (const m of g.memories.iterate()) */
  async *iterate(opts: { kind?: Kind; pageSize?: number; labels?: LabelFilter } = {}): AsyncGenerator<Memory> {
    let cursor: number | null = 0;
    while (cursor !== null) {
      const page: MemoryPage = await this.list({ kind: opts.kind, limit: opts.pageSize ?? 100, cursor, labels: opts.labels });
      yield* page.memories;
      cursor = page.next;
    }
  }

  /** A memory, the sentence it came from, and the values it held before. */
  get(id: number): Promise<MemoryDetail> {
    return this.client.request<MemoryDetail>("GET", `/v1/memories/${Math.trunc(id)}`);
  }

  /** Forget a memory for good. */
  async delete(id: number): Promise<void> {
    await this.client.request("DELETE", `/v1/memories/${Math.trunc(id)}`);
  }
}

/** A key limited to one of your users: it reads and writes their memory and nothing else. */
export interface Key {
  id: number;
  name: string;
  /** the user it is limited to */
  space: string;
  /** the key itself: only when it is made, never again */
  key?: string | null;
  starts_with?: string | null;
  created_at?: string | null;
  last_used_at?: string | null;
  /** when it stops working by itself; null: when it is revoked */
  expires_at?: string | null;
}

/** Keys limited to one of your users, on a client bound to that user: `client.space(id).keys`. Such a key is
 *  safe to hand to that user's own app or device, since it reaches their memory and nothing else. */
export class Keys {
  constructor(private readonly client: Geniffy) {}

  /** A new key limited to this client's user. `key` is shown once. rpm: requests a minute (up to 600, the default).
   *  expiresAt: when it stops working by itself (a Date, or an ISO date it works through); left out, never. */
  create(opts: { name?: string; rpm?: number; expiresAt?: Date | string } = {}): Promise<Key> {
    const json: Record<string, unknown> = {};
    if (opts.name) json.name = opts.name;
    if (opts.rpm !== undefined) json.rpm = opts.rpm;
    if (opts.expiresAt !== undefined) {
      json.expires_at = opts.expiresAt instanceof Date ? opts.expiresAt.toISOString() : String(opts.expiresAt);
    }
    return this.client.request<Key>("POST", "/v1/keys", { json });
  }

  /** The keys limited to this client's user that still work. */
  async list(): Promise<Key[]> {
    return (await this.client.request<{ keys: Key[] }>("GET", "/v1/keys")).keys;
  }

  /** One of this user's keys stops at once. */
  async revoke(id: number): Promise<void> {
    await this.client.request("DELETE", `/v1/keys/${Math.trunc(id)}`);
  }
}

// ── webhooks ──────────────────────────────────────────────────────────────────
export type WebhookEventType = "source.learned" | "source.failed";

/** An address of yours that Geniffy tells the moment a source is learned or fails. */
export interface Webhook {
  id: number;
  url: string;
  events: WebhookEventType[];
  description: string;
  /** what each delivery is signed with: only when it is made, never again */
  secret?: string;
  created_at: string | null;
  /** when a delivery last arrived */
  delivered_at: string | null;
  /** when deliveries began failing; null while they arrive */
  failing_since: string | null;
  /** what went wrong last, while they fail */
  last_error: string | null;
  /** when Geniffy stopped calling it, after failing for 3 days: make a new one */
  disabled_at: string | null;
}

/** One event sent to a webhook, and how it went. */
export interface WebhookDelivery {
  /** the event's id: the same on every try (its Geniffy-Delivery header) */
  id: string;
  event: WebhookEventType | "ping";
  source_id: string | null;
  space: string | null;
  created_at: string | null;
  attempts: number;
  /** what the address answered last */
  status: number | null;
  error: string | null;
  ms: number | null;
  delivered_at: string | null;
  /** after 6 tries over about 9 hours */
  gave_up_at: string | null;
  /** when it is tried next, while it still is */
  next_at: string | null;
}

/** What a ping got back from the address. */
export interface WebhookTest {
  /** the ping's event id */
  id: string;
  /** whether it answered 2xx within 10 seconds */
  delivered: boolean;
  status: number | null;
  error: string | null;
  ms: number;
}

/** What a delivery carries, once verifyWebhook has checked Geniffy sent it. */
export interface WebhookEvent {
  /** the same on every try: drop one you already had */
  id: string;
  type: WebhookEventType | "ping";
  created_at: string;
  data: {
    /** which of your users it is about; null for your own memory */
    space?: string | null;
    /** the source as sources.get() would have returned it when learning ended; absent for a ping */
    source?: Source;
    /** for a ping: the webhook it tested */
    webhook_id?: number;
  };
}

/**
 * Addresses of yours that Geniffy tells the moment a source is learned or fails, so nothing has to wait on
 * sources.wait(). They are your account's and tell about every space in it, so a key limited to one user can't make
 * or see them, and in a team only an Admin can.
 *
 *     const hook = await client.webhooks.create("https://example.com/geniffy");
 *     keep(hook.secret);                     // shown this once: every delivery is signed with it
 *
 * and where it arrives, before anything else: `const event = await verifyWebhook(body, signatureHeader, secret)`.
 */
export class Webhooks {
  constructor(private readonly client: Geniffy) {}

  /** A new webhook: an https address on a public host. events: "source.learned", "source.failed", or both, the
   *  default. `secret` is shown this once. An account has at most 5. */
  create(url: string, opts: { events?: WebhookEventType | WebhookEventType[]; description?: string } = {}): Promise<Webhook> {
    const json: Record<string, unknown> = { url };
    if (opts.events !== undefined) json.events = Array.isArray(opts.events) ? opts.events : [opts.events];
    if (opts.description) json.description = opts.description;
    return this.client.request<Webhook>("POST", "/v1/webhooks", { json });
  }

  /** Your webhooks, with how their deliveries go: delivered_at, failing_since, last_error, disabled_at. */
  async list(): Promise<Webhook[]> {
    return (await this.client.request<{ webhooks: Webhook[] }>("GET", "/v1/webhooks")).webhooks;
  }

  /** Nothing more is sent to it, what was still waiting included. */
  async delete(id: number): Promise<void> {
    await this.client.request("DELETE", `/v1/webhooks/${Math.trunc(id)}`);
  }

  /** A ping, signed like every delivery and sent now: what the address answered. */
  test(id: number): Promise<WebhookTest> {
    return this.client.request<WebhookTest>("POST", `/v1/webhooks/${Math.trunc(id)}/test`);
  }

  /** Its latest deliveries, newest first, kept 30 days: each try, what the address answered, and when. */
  async deliveries(id: number, opts: { limit?: number } = {}): Promise<WebhookDelivery[]> {
    return (await this.client.request<{ deliveries: WebhookDelivery[] }>(
      "GET", `/v1/webhooks/${Math.trunc(id)}/deliveries`, { query: { limit: opts.limit } })).deliveries;
  }
}

const WEBHOOK_TOLERANCE = 300;     // seconds a delivery's signature stays good: an old one sent again is refused
const utf8 = new TextEncoder();

async function subtleCrypto(): Promise<SubtleCrypto> {
  const web = (globalThis as { crypto?: Crypto }).crypto;
  if (web?.subtle) return web.subtle;
  // Node 18 keeps Web Crypto in its own module; named at run time, so a bundler for another runtime leaves it be
  const name = "node:crypto";
  const mod = (await import(/* webpackIgnore: true */ /* @vite-ignore */ name)) as { webcrypto: Crypto };
  return mod.webcrypto.subtle;
}

function payloadBytes(payload: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof payload === "string") return utf8.encode(payload);
  if (payload instanceof Uint8Array) return payload;          // a Node Buffer is one
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  throw new WebhookSignatureError("Pass the body as it arrived: a string, a Buffer, a Uint8Array or an ArrayBuffer.");
}

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * The event a delivery carries, once its Geniffy-Signature header proves Geniffy sent it, signed with this webhook's
 * secret, at most `tolerance` seconds ago (300; 0 skips that check). Pass the body exactly as it arrived, before any
 * JSON parsing (express.raw(), or await request.text()): a body parsed and written out again no longer matches.
 * Anything else throws WebhookSignatureError: answer it 400 and do nothing with it.
 *
 *     app.post("/geniffy", express.raw({ type: "application/json" }), async (req, res) => {
 *       const event = await verifyWebhook(req.body, req.get("Geniffy-Signature"), process.env.GENIFFY_WEBHOOK_SECRET!);
 *       if (event.type === "source.learned") {
 *         // event.data.source, event.data.space
 *       }
 *       res.sendStatus(204);
 *     });
 */
export async function verifyWebhook(payload: string | Uint8Array | ArrayBuffer, signature: string | null | undefined,
  secret: string, opts: { tolerance?: number; now?: number } = {}): Promise<WebhookEvent> {
  const key = String(secret ?? "").trim();
  if (!key) throw new WebhookSignatureError("No secret given: pass the whsec_ secret shown when the webhook was made.");
  const raw = payloadBytes(payload);
  let stamp = "";
  const signed: string[] = [];
  for (const part of String(signature ?? "").split(",")) {
    const at = part.indexOf("=");
    const name = (at < 0 ? part : part.slice(0, at)).trim();
    const value = at < 0 ? "" : part.slice(at + 1).trim();
    if (name === "t" && !stamp) stamp = value;
    else if (name === "v1" && /^[0-9a-fA-F]{64}$/.test(value)) signed.push(value);
  }
  if (!/^[0-9]{1,12}$/.test(stamp) || signed.length === 0) {
    throw new WebhookSignatureError("No Geniffy-Signature header, or not one Geniffy wrote (t=...,v1=...).");
  }
  const subtle = await subtleCrypto();
  const hmac = await subtle.importKey("raw", utf8.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const head = utf8.encode(`${stamp}.`);
  const message = new Uint8Array(head.length + raw.length);
  message.set(head);
  message.set(raw, head.length);
  let matched = false;
  for (const one of signed) {           // Web Crypto compares in constant time
    if (await subtle.verify("HMAC", hmac, hexBytes(one), message)) {
      matched = true;
      break;
    }
  }
  if (!matched) {
    throw new WebhookSignatureError("The signature doesn't match. Check the secret is this webhook's, and pass the body " +
      "exactly as it arrived, before parsing it.");
  }
  const tolerance = opts.tolerance ?? WEBHOOK_TOLERANCE;
  if (tolerance && Math.abs((opts.now ?? Date.now() / 1000) - Number(stamp)) > tolerance) {
    throw new WebhookSignatureError(`Signed more than ${Math.trunc(tolerance)} seconds ago: an old delivery sent ` +
      "again, or a clock that is off.");
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new WebhookSignatureError("The body isn't JSON.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data) || typeof (data as { type?: unknown }).type !== "string") {
    throw new WebhookSignatureError("The body isn't a Geniffy event.");
  }
  return data as WebhookEvent;
}

/** The files, commands, names and errors a skill uses, exactly as the run wrote them. */
export interface SkillMentions {
  errors: string[];
  files: string[];
  commands: string[];
  symbols: string[];
}

/** A how-to a run proved: its steps, how to check it, and the proof that it worked. */
export interface Skill {
  id: number;
  project: string | null;
  statement: string | null;
  applies_when: string | null;
  why: string | null;
  steps: string[];
  check: string | null;
  proof: Array<Record<string, unknown>>;
  mentions: SkillMentions;
  /** goes up when a later run changes it */
  version: number;
  /** how many times it was handed to an agent */
  uses: number;
  /** how many times the work it was handed for then passed */
  helped: number;
  /** how many times the same error came back after it was handed out */
  failed: number;
  /** live, or parked while something it names is missing */
  review: string;
  /** the skill as an agent reads it: put it straight into a prompt */
  card: string;
}

const ERROR_LINE = /^\s*E\s{2,}\S|\b\w*(Error|Exception)\b|\bfatal\b|\bcannot\b|\bnot found\b|\bno such\b|\bFAIL(ED)?\b/i;

/** What /v1/skills/match takes: the error as the agent saw it, then the command on a line of its own. A long error goes
 *  as its first and last lines and, from between them, the lines that read as an error: a traceback or a test run says
 *  what went wrong at its end, pytest's collection errors in the middle. */
function matchBody(error: string, opts: { command?: string; project?: string; limit?: number }): Record<string, unknown> {
  const lines = String(error ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  let said = lines.join("\n").slice(0, 2500);
  if (lines.length > 15) {
    const middle = lines.slice(6, -6).filter((l) => ERROR_LINE.test(l)).slice(0, 6);
    said = [lines.slice(0, 6).join("\n").slice(0, 1000), "...", ...(middle.length ? [middle.join("\n").slice(0, 1000), "..."] : []),
            lines.slice(-6).join("\n").slice(-1000)].join("\n");
  }
  const cmd = (opts.command ?? "").trim();
  const text = `${said}${cmd ? `\n$ ${cmd.slice(0, 500)}` : ""}`.trim();
  if (!text) throw new TypeError("Pass the error your agent saw, as the tool printed it.");
  const body: Record<string, unknown> = { text: text.slice(0, 4000), k: Math.max(1, Math.min(10, Math.trunc(opts.limit ?? 3))) };
  if (opts.project) body.project = opts.project;
  return body;
}

/** Skills: how-tos a run proved, each with its steps, how to check it and the proof that it worked. A coding agent
 *  with a Geniffy add-on gets them by itself; so does any agent of yours that saves its runs with `session().save()`
 *  or `wrap()`, tool calls and results included. When one of its tools fails, `match()` the error and put each card
 *  into the agent's next prompt; once it is clear whether that fixed it, say so with `outcome()`:
 *
 *      const found = await mem.skills.match(error, { command, project: "checkout" });
 *      const hint = found.map((s) => s.card).join("\n\n");
 *      ...
 *      await mem.skills.outcome(found[0].id, { helped: true });
 */
export class Skills {
  constructor(private readonly client: Geniffy) {}

  /** This memory's skills, strongest first, each with its card. */
  async list(opts: { project?: string; limit?: number } = {}): Promise<Skill[]> {
    return (await this.client.request<{ skills: Skill[] }>("GET", "/v1/skills",
      { query: { project: opts.project, limit: opts.limit ?? 50 } })).skills;
  }

  /** The skills that bear on an error, best first, the moment it appears. One comes back only when the error's own
   *  words agree with what it is for, so the same error seen again brings its fix and an unrelated one brings an
   *  empty list. Read, not written by a model: fast enough for every failed tool call. Leave secrets out. */
  async match(error: string, opts: { command?: string; project?: string; limit?: number } = {}): Promise<Skill[]> {
    return (await this.client.request<{ skills: Skill[] }>("POST", "/v1/skills/match", { json: matchBody(error, opts) })).skills;
  }

  /** Say whether the files and names a skill uses are still there. Something gone parks the skill (never handed out)
   *  until it is found again; still gone a day later, it retires. */
  check(id: number, opts: { ok: boolean; missing?: string[] }): Promise<{ id: number | null; status: string | null; review: string | null; missing: string[] }> {
    return this.client.request("POST", `/v1/skills/${Math.trunc(id)}/check`,
      { json: { ok: Boolean(opts.ok), missing: (opts.missing ?? []).map(String).slice(0, 12) } });
  }

  /** Say what happened after a skill was handed out: helped when the work it was for then passed, not when the same
   *  error came back. Both are counted on the skill; one that fails three times without ever helping retires. */
  outcome(id: number, opts: { helped: boolean }): Promise<{ id: number | null; status: string | null; helped: number; failed: number }> {
    return this.client.request("POST", `/v1/skills/${Math.trunc(id)}/outcome`, { json: { helped: Boolean(opts.helped) } });
  }

  /** A month of skills in numbers (UTC): learned, handed (to an agent, for an error), helped (the work then passed),
   *  failed (the same error came back), parked, restored and retired; live_now and parked_now; and `top`, the skills that
   *  helped most that month. `month` is "YYYY-MM"; left out, this month. */
  report(opts: { month?: string; project?: string } = {}): Promise<SkillReport> {
    return this.client.request<SkillReport>("GET", "/v1/skills/report", { query: { month: opts.month, project: opts.project } });
  }

  /** The skills that retired, latest first, each with `retired_by` (check: its code was gone; outcome: it failed three
   *  times without ever helping; person), `retired_at` and what was missing. */
  async retired(opts: { project?: string; limit?: number } = {}): Promise<RetiredSkill[]> {
    return (await this.client.request<{ skills: RetiredSkill[] }>("GET", "/v1/skills/retired",
      { query: { project: opts.project, limit: opts.limit ?? 50 } })).skills;
  }

  /** Stop handing a skill out. It stays as history, and `restore()` brings it back. */
  retire(id: number): Promise<{ id: number | null; status: string | null; review: string | null }> {
    return this.client.request("POST", `/v1/skills/${Math.trunc(id)}/review`, { json: { action: "retire" } });
  }

  /** Bring back a skill that retired, for any reason: live again, its failures forgiven. */
  restore(id: number): Promise<{ id: number | null; status: string | null; review: string | null }> {
    return this.client.request("POST", `/v1/skills/${Math.trunc(id)}/review`, { json: { action: "restore" } });
  }
}

/** A skill that retired, with who retired it and when. */
export interface RetiredSkill extends Skill {
  retired_by: "check" | "outcome" | "person" | null;
  retired_at: string | null;
  missing: string[];
}

/** A month of skills, in numbers. */
export interface SkillReport {
  month: string;
  project: string | null;
  learned: number;
  handed: number;
  helped: number;
  failed: number;
  parked: number;
  restored: number;
  retired: number;
  live_now: number;
  parked_now: number;
  top: Array<{ id: number; project: string | null; statement: string | null; handed: number; helped: number; failed: number }>;
}

/** A section a profile is grouped into. */
export interface Section {
  id?: number | null;
  name: string;
  description?: string;
  keywords?: string[];
  topics?: string[];
  /** "every user", "this user" or "built in" */
  applies_to?: string;
}

/** The sections profiles are grouped into. On the plain client, for every one of your users; on a client bound
 *  to one user (`client.space(id).sections`), for that user only. A memory goes in a section when one of its
 *  keywords appears in it, or its topic is one of the section's. */
export class Sections {
  constructor(private readonly client: Geniffy) {}

  /** The sections, the app's own first, then the built-in ones. */
  async list(): Promise<Section[]> {
    return (await this.client.request<{ sections: Section[] }>("GET", "/v1/profile/sections")).sections;
  }

  /** Add a section (or, under a name it already has, update it). Profiles regroup within a minute or so. */
  create(section: { name: string; keywords?: string[]; topics?: string[]; description?: string }): Promise<Section> {
    const json = { name: section.name, description: section.description ?? "", keywords: section.keywords ?? [],
                   topics: section.topics ?? [] };
    return this.client.request<Section>("POST", "/v1/profile/sections", { json });
  }

  async delete(id: number): Promise<void> {
    await this.client.request("DELETE", `/v1/profile/sections/${Math.trunc(id)}`);
  }
}

// Each call deletes up to 100 sources (or files) and says whether more are left; this many calls is the most one
// deleteLabelled() or files.deletePrefix() makes, so a filter that somehow keeps matching cannot loop for ever.
const DELETE_CALLS = 1000;

const TEXT_PAGE = 100_000;    // the most characters one call returns

export class Sources {
  constructor(private readonly client: Geniffy) {}

  /** What was added, newest first; with labels, only the sources carrying them. */
  list(opts: { limit?: number; cursor?: number; labels?: LabelFilter } = {}): Promise<SourcePage> {
    return this.client.request<SourcePage>("GET", "/v1/sources", {
      query: { limit: opts.limit ?? 100, cursor: opts.cursor ?? 0, label: labelQuery(opts.labels) },
    });
  }

  /** Delete every source carrying these labels, and every memory learned only from them: the call when your
   *  user disconnects a data source whose things you added under its label. Resolves to how many.
   *
   *  `keep`: the external ids to leave, for the end of a sync that read everything: every other source with
   *  these labels, such as what is gone from the data source, is deleted. */
  async deleteLabelled(labels: LabelFilter, opts: { keep?: Iterable<string> } = {}): Promise<number> {
    if (!labels || !Object.keys(labels).length) {
      throw new TypeError('Name the labels whose sources to delete, such as { channel: "gmail" }.');
    }
    if (opts.keep !== undefined) return this.deleteAllBut(labels, opts.keep);
    let total = 0;
    for (let i = 0; i < DELETE_CALLS; i++) {
      const out = await this.client.request<{ sources_deleted: number; more: boolean }>("DELETE", "/v1/sources", {
        query: { label: labelQuery(labels) },
      });
      total += out.sources_deleted ?? 0;
      if (!out.more) break;
    }
    return total;
  }

  private async deleteAllBut(labels: LabelFilter, keep: Iterable<string>): Promise<number> {
    // one id on its own would read as its letters, and keep nothing
    if (typeof keep === "string") throw new TypeError("keep is a list or set of external ids, not one id.");
    const kept = new Set(Array.from(keep, String));
    const gone: string[] = [];
    for (let cursor: number | null = 0; cursor !== null; ) {   // the whole list first: deleting moves the pages
      const page: SourcePage = await this.list({ labels, cursor });
      for (const s of page.sources) if (!(s.external_id != null && kept.has(s.external_id))) gone.push(s.id);
      cursor = page.next;
    }
    let deleted = 0;
    for (const id of gone) {
      try {
        await this.delete(id);
        deleted++;
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;            // deleted meanwhile: gone either way
      }
    }
    return deleted;
  }

  /** A source, by its id or as { externalId } (a NotFoundError when no source has that external id). */
  async get(ref: SourceLookup): Promise<Source> {
    const { id, externalId } = lookup(ref);
    if (id !== undefined) {
      return (await this.client.request<{ source: Source }>("GET", `/v1/sources/${encodeURIComponent(id)}`)).source;
    }
    const { sources } = await this.client.request<SourcePage>("GET", "/v1/sources", { query: { external_id: externalId } });
    if (!sources.length) {
      throw new NotFoundError("No source in this space has that external_id.", { status: 404, code: "not_found" });
    }
    return sources[0];
  }

  /** What a source said, word for word and whole, by its id or as { externalId }: a saved prompt, rule or document back
   *  as it went in, not the facts learned from it. A conversation comes turn by turn with who said each. Secrets are
   *  masked and a forgotten person is redacted, as in every other read. */
  async text(ref: SourceLookup): Promise<string> {
    const { id, externalId } = lookup(ref);
    const sid = id !== undefined ? id : (await this.get({ externalId: externalId as string })).id;
    let out = "";
    let offset: number | null = 0;
    while (offset !== null) {
      const page: { text: string; next: number | null } = await this.client.request(
        "GET", `/v1/sources/${encodeURIComponent(sid)}/text`, { query: { offset, limit: TEXT_PAGE } });
      out += page.text ?? "";
      offset = page.next ?? null;
    }
    return out;
  }

  /** Read a source again from the words it holds, for one read before the reader improved or one that failed. What only
   *  it taught is taken back and it is learned anew under the same id, so wait() on it as on a new source. It counts
   *  like any save. What you struck or forgot stays that way. */
  async learnAgain(ref: SourceLookup): Promise<Source> {
    const { id, externalId } = lookup(ref);
    const sid = id !== undefined ? id : (await this.get({ externalId: externalId as string })).id;
    return (await this.client.request<{ source: Source }>("POST", `/v1/sources/${encodeURIComponent(sid)}/learn`)).source;
  }

  /** Delete a source and every memory learned only from it, by its id or as { externalId }: the call for a
   *  record your app deleted. */
  async delete(ref: SourceLookup): Promise<void> {
    const { id, externalId } = lookup(ref);
    if (id !== undefined) await this.client.request("DELETE", `/v1/sources/${encodeURIComponent(id)}`);
    else await this.client.request("DELETE", "/v1/sources", { query: { external_id: externalId } });
  }

  /** Wait until Geniffy has learned from a source (or could not), then return it. Geniffy holds the
   *  call open until the source is done, so this returns the moment it is, usually in one call. */
  async wait(id: string, opts: { timeoutMs?: number; intervalMs?: number } = {}): Promise<Source> {
    const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
    for (;;) {
      const asked = Date.now();
      // held up to 30 s, never past the deadline, and never so long that this client's own timeout fires first
      const hold = Math.max(0, Math.min(deadline - asked, this.client.timeout - 5_000, 30_000));
      const { source } = await this.client.request<{ source: Source }>(
        "GET", `/v1/sources/${encodeURIComponent(id)}`, { query: { wait: (hold / 1000).toFixed(1) } });
      const now = Date.now();
      if (source.status !== "reading" || now >= deadline) return source;
      if (now - asked < 1_000) await sleep(Math.min(opts.intervalMs ?? 2000, deadline - now));   // answered at once: don't spin
    }
  }
}

/** A file kept in a memory, without its text. */
export interface FileEntry {
  /** such as /memories/notes.md */
  path: string;
  /** how long its text is, in characters */
  size: number;
  updated_at: string;
}

/** A file and its text, exactly as it was put. */
export interface MemoryFile extends FileEntry {
  text: string;
}

/** What files.put did. */
export interface FileInfo extends FileEntry {
  /** true when no file had that path before */
  created: boolean;
  /** the source it is learned from, titled by its path */
  source: SourceRef;
}

export interface FilePage {
  files: FileEntry[];
  total: number;
  next: number | null;
}

/**
 * Files kept exactly as they were written, each under a path such as /memories/notes.md: what an agent keeps for
 * itself, like the notes Claude's memory tool writes (see `geniffy/claude`). Geniffy also learns from each file like
 * a note titled by its path, so context() and ask() recall what it says, and deleting it takes back what only it
 * taught.
 *
 * A path starts with "/" and has at most 255 characters, with no empty, "." or ".." parts and no backslash.
 */
export class Files {
  constructor(private readonly client: Geniffy) {}

  /** Create a file, or replace its text. The text is kept exactly as sent, whitespace and line endings included,
   *  and learned like a note; a replace learns only what changed. An empty file is kept too, with nothing learned
   *  from it. labels: as on memories.add. */
  put(path: string, text: string, opts: WithLabels = {}): Promise<FileInfo> {
    return this.client.request<FileInfo>("PUT", "/v1/files", { json: { path, text, labels: opts.labels } });
  }

  /** A file and its exact text (a NotFoundError when no file has that path). */
  get(path: string): Promise<MemoryFile> {
    return this.client.request<MemoryFile>("GET", "/v1/files", { query: { path } });
  }

  /** The files whose paths start with `prefix`, by path, without their text ("/", the default, for all of them).
   *  Up to 200 a page; `next` is the cursor of the page after, null at the end. */
  list(opts: { prefix?: string; limit?: number; cursor?: number } = {}): Promise<FilePage> {
    return this.client.request<FilePage>("GET", "/v1/files", {
      query: { prefix: opts.prefix ?? "/", limit: opts.limit ?? 100, cursor: opts.cursor ?? 0 },
    });
  }

  /** Delete a file, its text and what only it taught (a NotFoundError when no file has that path). */
  async delete(path: string): Promise<void> {
    await this.client.request("DELETE", "/v1/files", { query: { path } });
  }

  /** Delete every file whose path starts with `prefix` ("/memories/" for everything in that folder), with what
   *  only they taught. Resolves to how many. */
  async deletePrefix(prefix: string): Promise<number> {
    let total = 0;
    for (let i = 0; i < DELETE_CALLS; i++) {
      const out = await this.client.request<{ deleted: number; more: boolean }>("DELETE", "/v1/files", { query: { prefix } });
      total += out.deleted ?? 0;
      if (!out.more) break;
    }
    return total;
  }

  /** Move a file, or, when `from` is a folder, every file in it, keeping the text and what was learned. A
   *  NotFoundError when there is nothing to move; a BadRequestError with code "conflict" when a destination is
   *  already taken, and then nothing moves. Resolves to how many files moved. */
  async move(from: string, to: string): Promise<number> {
    const out = await this.client.request<{ moved: number }>("POST", "/v1/files/move", { json: { from, to } });
    return out.moved ?? 0;
  }
}

// ── sessions saved as they go ─────────────────────────────────────────────────────────────────────────────
const SESSION_CALL = 500;   // the most messages one call takes

// A message written out with its keys in order, so the same message reads the same however it was built.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// Where the messages not sent yet begin: after the last one already sent. A conversation that only grew still has it
// where it was sent from (at, the count of messages up to it), so a message said again later ("Okay.") is never taken
// for it and the turns before it lost. When it has moved (the conversation was rewritten or compacted), after its
// latest copy; when it is no longer there, at the start: saving a turn twice is better than losing what changed.
function unsentFrom(messages: ChatMessage[], last: string | null, at: number): number {
  if (last === null) return 0;
  if (at > 0 && at <= messages.length && stable(messages[at - 1]) === last) return at;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (stable(messages[i]) === last) return i + 1;
  }
  return 0;
}

/**
 * An agent's or a chat's session, saved as it goes into one memory for the whole session. Hand save() the whole
 * conversation after each turn: only the messages after the last one it sent go to Geniffy, at most 500 a call, so a
 * session of any length is never sent twice. When that message is no longer there (the agent rewrote or compacted
 * its history), what it holds now is saved again rather than lost. Made by client.session(id).
 */
export class Session {
  #last: string | null = null;
  #at = 0;   // where the last message sent was: how many messages, up to and including it
  readonly id: string;
  readonly title?: string;
  readonly labels?: Labels;
  readonly timezone?: string;

  constructor(private readonly client: Geniffy, id: string, opts: { title?: string } & WithLabels & WithTimezone = {}) {
    this.id = String(id);
    this.title = opts.title;
    this.labels = opts.labels;
    this.timezone = opts.timezone;
  }

  /** Sends what is new; resolves to the session's source, or null when nothing was new. */
  async save(messages: ChatMessage[]): Promise<Source | null> {
    const all = [...messages];
    const from = unsentFrom(all, this.#last, this.#at);
    const fresh = all.slice(from);
    let source: Source | null = null;
    for (let i = 0; i < fresh.length; i += SESSION_CALL) {
      const part = fresh.slice(i, i + SESSION_CALL);
      const input: AddInput = { messages: part, session: this.id };
      if (this.title) input.title = this.title;
      if (this.labels) input.labels = this.labels;
      if (this.timezone) input.timezone = this.timezone;
      source = await this.client.memories.add(input);
      this.#last = stable(part[part.length - 1]);
      this.#at = from + i + part.length;
    }
    return source;
  }
}

export default Geniffy;
