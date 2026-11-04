/**
 * mem.wrap(client): a model client that remembers, in one line.
 *
 *   const claude = client.space(user.id).wrap(new Anthropic(), { session: chat.id });
 *   const reply = await claude.messages.create({ model, max_tokens: 1024, messages });
 *
 * Before each reply the user's briefing goes in the system prompt, after the app's own. After the final answer the
 * run is saved, tool calls included, into one memory for the conversation. Nothing here imports a model's SDK: a
 * client is told apart by what it has. Three calls carry memory: Anthropic's messages.create, and OpenAI's
 * chat.completions.create and responses.create, each with `stream: true` too. The SDKs' stream() helpers start the
 * model before anything can be awaited, so they are refused rather than quietly left without memory; everything else
 * on the client goes straight through.
 *
 * A failed read or save never fails the reply: the model is called without memory, and onError hears about it.
 */
import type { ChatMessage, Geniffy } from "./index.js";

export interface WrapOptions {
  /** The conversation: your chat's id. The history you send with every call is not saved again. Without it, each run
   *  is a memory of its own. */
  session?: string;
  /** The project label its sources carry, and what the briefing is read for. */
  project?: string;
  /** false: read only, nothing is saved. */
  remember?: boolean;
  /** false: save only, nothing is read. */
  briefing?: boolean;
  /** How long the briefing may be. 6000 by default. */
  budgetChars?: number;
  /** Replaces the words that tell the model what its memory is. "" for none. */
  instructions?: string;
  /** Hears a read or a save that failed. By default, console.warn. */
  onError?: (error: unknown) => void;
  /** A client with no space is refused, since a user with no id would land in your own memory. true allows it. */
  ownMemory?: boolean;
}

export const DEFAULT_INSTRUCTIONS =
  "What follows is this user's memory: what this app knows from before, each line with its date. " +
  "Use it when it helps and don't recite it. If it doesn't cover something, say so instead of guessing.";
// Without this a model tells the user it can't remember anything, in the very turn that is being saved.
const SAVED_AS_IT_GOES =
  " This conversation is saved to that memory as it goes, so what the user tells you here will be there next time. " +
  "Never tell them you can't remember things.";
// A briefing with nothing in it still says so: a model reads an empty memory as permission to invent.
const NOTHING_YET = "Nothing is remembered about this user yet.";

const NO_SPACE =
  "wrap() needs a user: client.space(userId).wrap(...). A client with no space reads your own memory, so every user " +
  "of your app would land in it. For your own memory, pass { ownMemory: true }.";
const NOT_A_MODEL = "wrap() takes an Anthropic or OpenAI client, one that has messages, or chat and responses.";
const NO_HELPER =
  "A wrapped client remembers through create({ stream: true }). The stream() helper starts the model before Geniffy " +
  "can be read, so it is refused rather than left without memory.";

const PER_CALL = 500;           // the most messages Geniffy takes in one call
// What Geniffy keeps of a message, so nothing larger is sent: a turn's words, a tool call's input and a tool's output.
const TURN_CHARS = 50_000;
const CALL_CHARS = 2_000;
const RESULT_CHARS = 4_000;
// A run with tools calls the model once per step with the same question, so Geniffy is asked once. Kept for a few
// seconds and a few hundred questions, so a client wrapped once for a whole app neither grows nor goes stale.
const KEEP_MS = 30_000;
const MOST_HELD = 256;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Said = ChatMessage & { content: string };
type Reply = { text: string; final: boolean };

const TEXT_TYPES = new Set(["text", "input_text", "output_text"]);

function textOf(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.filter((p) => TEXT_TYPES.has(p?.type) && p.text).map((p) => String(p.text)).join("\n");
  }
  return "";
}

const clip = (text: unknown, most: number) => String(text ?? "").trim().slice(0, most);

function call(name: unknown, args: unknown, id: unknown): Record<string, unknown> {
  let input = args;
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);        // OpenAI hands a call's input as JSON text
    } catch { /* kept as it came */ }
  }
  const shown = typeof input === "string" ? input : JSON.stringify(input ?? {});
  const out: Record<string, unknown> = {
    name: String(name || "tool").slice(0, 200),
    args: shown.length <= CALL_CHARS ? (input ?? {}) : shown.slice(0, CALL_CHARS),
  };
  if (id) out.id = String(id).slice(0, 200);
  return out;
}

function toolResult(content: any, id: unknown, name?: unknown): Said {
  const text = typeof content === "string" ? content : textOf(content) || JSON.stringify(content ?? "");
  const out: Said = { role: "tool", content: clip(text, RESULT_CHARS) };
  if (name) out.name = String(name).slice(0, 200);
  if (id) out.tool_call_id = String(id).slice(0, 200);
  return out;
}

// The run being answered: from just after the last answer before the user's last words, so the history an app sends
// with every call is not saved again, and two messages sent at once are both in it.
function turnOf(said: Said[]): Said[] {
  let user = -1;
  for (let i = said.length - 1; i >= 0; i--) if (said[i].role === "user") { user = i; break; }
  for (let i = user - 1; i >= 0; i--) if (said[i].role === "assistant") return said.slice(i + 1);
  return said;
}

function titleOf(said: Said[]): string | undefined {
  const first = said.find((m) => m.role === "user" && m.content.trim());
  if (!first) return undefined;
  const words = first.content.split(/\s+/).join(" ").trim();
  return words.length <= 80 ? words : `${words.slice(0, 80).replace(/\s+\S*$/, "")}...`;
}

function lastUser(said: Said[]): string {
  for (let i = said.length - 1; i >= 0; i--) if (said[i].role === "user" && said[i].content) return said[i].content;
  return "";
}

const ANTHROPIC_FINAL = new Set(["end_turn", "stop_sequence", "max_tokens"]);
const OPENAI_FINAL = new Set(["stop", "length"]);

interface Shape {
  said(params: any): Said[];
  withMemory(params: any, block: string): any;
  reply(response: any): Reply;
  collect(reply: Reply, event: any): void;
}

// ── each API's shapes: what was said, where the memory goes, what came back ──────────────────────────────────────
const anthropic: Shape = {
  said(params) {
    const out: Said[] = [];
    for (const m of params.messages ?? []) {
      const blocks: any[] = Array.isArray(m.content) ? m.content : [];
      if (m.role === "user") {
        for (const b of blocks) {          // what a tool returned arrives in a user message
          if (b?.type === "tool_result") out.push(toolResult(b.content ?? "", b.tool_use_id));
        }
        const text = clip(textOf(m.content), TURN_CHARS);
        if (text) out.push({ role: "user", content: text });
      } else if (m.role === "assistant") {
        const turn: Said = { role: "assistant", content: clip(textOf(m.content), TURN_CHARS) };
        const calls = blocks.filter((b) => b?.type === "tool_use").slice(0, 100).map((b) => call(b.name, b.input, b.id));
        if (calls.length) turn.tool_calls = calls;
        out.push(turn);
      }
    }
    return out;
  },
  withMemory(params, block) {
    const { system } = params;
    if (Array.isArray(system)) return { ...params, system: [...system, { type: "text", text: block }] };   // a cached prefix stays cached
    return { ...params, system: typeof system === "string" && system ? `${system}\n\n${block}` : block };
  },
  reply(response) {
    return { text: textOf(response?.content), final: ANTHROPIC_FINAL.has(response?.stop_reason) };
  },
  collect(reply, event) {
    if (event?.type === "content_block_delta" && event.delta?.type === "text_delta") reply.text += event.delta.text ?? "";
    else if (event?.type === "message_delta") reply.final = ANTHROPIC_FINAL.has(event.delta?.stop_reason);
  },
};

const openaiChat: Shape = {
  said(params) {
    const out: Said[] = [];
    for (const m of params.messages ?? []) {
      if (m.role === "user") {
        const text = clip(textOf(m.content), TURN_CHARS);
        if (text) out.push({ role: "user", content: text });
      } else if (m.role === "assistant") {
        const turn: Said = { role: "assistant", content: clip(textOf(m.content), TURN_CHARS) };
        const calls = (m.tool_calls ?? []).slice(0, 100).map((c: any) => call(c.function?.name, c.function?.arguments, c.id));
        if (calls.length) turn.tool_calls = calls;
        out.push(turn);
      } else if (m.role === "tool") {
        out.push(toolResult(m.content ?? "", m.tool_call_id, m.name));
      }
    }
    return out;
  },
  withMemory(params, block) {
    const messages = [...(params.messages ?? [])];
    let at = 0;
    while (at < messages.length && (messages[at].role === "system" || messages[at].role === "developer")) at++;   // after the app's own
    messages.splice(at, 0, { role: "system", content: block });
    return { ...params, messages };
  },
  reply(response) {
    const choice = response?.choices?.[0];
    return { text: textOf(choice?.message?.content), final: OPENAI_FINAL.has(choice?.finish_reason) };
  },
  collect(reply, chunk) {
    const choice = chunk?.choices?.[0];
    if (!choice) return;
    reply.text += choice.delta?.content ?? "";
    if (choice.finish_reason) reply.final = OPENAI_FINAL.has(choice.finish_reason);
  },
};

const finishedResponse = (response: any) =>
  response?.status === "completed" && !(response?.output ?? []).some((item: any) => item?.type === "function_call");

const openaiResponses: Shape = {
  said(params) {
    const given = params.input;
    if (typeof given === "string") return given.trim() ? [{ role: "user", content: clip(given, TURN_CHARS) }] : [];
    const out: Said[] = [];
    for (const item of given ?? []) {
      if (item?.type === "function_call") {
        out.push({ role: "assistant", content: "", tool_calls: [call(item.name, item.arguments, item.call_id)] });
      } else if (item?.type === "function_call_output") {
        out.push(toolResult(item.output ?? "", item.call_id));
      } else if (item?.role === "user" || item?.role === "assistant") {
        const text = clip(textOf(item.content), TURN_CHARS);
        if (text) out.push({ role: item.role, content: text });
      }
    }
    return out;
  },
  withMemory(params, block) {
    const own = params.instructions;
    return { ...params, instructions: typeof own === "string" && own ? `${own}\n\n${block}` : block };
  },
  reply(response) {
    const text = response?.output_text ||
      (response?.output ?? []).filter((item: any) => item?.type === "message").map((item: any) => textOf(item.content)).join("\n");
    return { text: String(text ?? ""), final: finishedResponse(response) };
  },
  collect(reply, event) {
    if (event?.type === "response.output_text.delta") reply.text += event.delta ?? "";
    else if (event?.type === "response.completed") reply.final = finishedResponse(event.response);
  },
};

// ── what the wrapper does around a call ──────────────────────────────────────────────────────────────────────────
class Memory {
  readonly #mem: Geniffy;
  readonly #session?: string;
  readonly #project?: string;
  readonly #remember: boolean;
  readonly #briefing: boolean;
  readonly #budgetChars: number;
  readonly #instructions: string;
  readonly #onError: (error: unknown) => void;
  readonly #held = new Map<string, { at: number; text: Promise<string | null> }>();

  constructor(mem: Geniffy, options: WrapOptions) {
    this.#mem = mem;
    this.#session = options.session;
    this.#project = options.project;
    this.#remember = options.remember !== false;
    this.#briefing = options.briefing !== false;
    this.#budgetChars = options.budgetChars ?? 6000;
    this.#instructions = options.instructions ?? DEFAULT_INSTRUCTIONS + (this.#remember ? SAVED_AS_IT_GOES : "");
    this.#onError = options.onError ?? ((error) => console.warn(`[geniffy] ${(error as Error)?.message || error}`));
  }

  #heard(error: unknown): void {
    try {
      this.#onError(error);
    } catch (broken) {          // a broken handler must not take the reply down either
      console.warn(`[geniffy] onError failed: ${(broken as Error)?.message || broken}`);
    }
  }

  #read(cue: string): Promise<string | null> {
    if (!this.#briefing) return Promise.resolve(null);
    const held = this.#held.get(cue);
    if (held && Date.now() - held.at < KEEP_MS) return held.text;
    this.#held.delete(cue);
    const text = this.#mem.briefing({ project: this.#project, cue, budgetChars: this.#budgetChars })
      .then((got) => got || NOTHING_YET)
      .catch((error) => {
        this.#held.delete(cue);
        this.#heard(error);
        return null;
      });
    this.#held.set(cue, { at: Date.now(), text });
    while (this.#held.size > MOST_HELD) this.#held.delete(this.#held.keys().next().value as string);
    return text;
  }

  async prepared(shape: Shape, params: any): Promise<any> {
    const context = await this.#read(lastUser(shape.said(params)));
    if (!context) return params;
    const words = this.#instructions ? `${this.#instructions}\n\n` : "";
    return shape.withMemory(params, `${words}<memory>\n${context}\n</memory>`);
  }

  async save(shape: Shape, params: any, reply: Reply): Promise<void> {
    if (!this.#remember || !reply.final || !reply.text.trim()) return;
    const said = turnOf(shape.said(params)).filter((m) => m.content || m.tool_calls || m.role === "tool");
    if (!said.some((m) => m.role === "user")) return;
    const all: Said[] = [...said, { role: "assistant", content: clip(reply.text, TURN_CHARS) }];
    const name = this.#session ?? `run-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`}`;
    const title = titleOf(all);
    try {
      for (let i = 0; i < all.length; i += PER_CALL) {
        await this.#mem.memories.add({ messages: all.slice(i, i + PER_CALL), session: name,
                                       ...(title ? { title } : {}), ...(this.#project ? { labels: { project: this.#project } } : {}) });
      }
    } catch (error) {
      this.#heard(error);
    }
  }
}

// The model's stream, passed on as it comes, and the end of it is the save. The rest (controller, tee) is the stream's;
// toReadableStream reads through the iterator below, so a stream handed straight to a Response is saved too.
function watched(stream: any, memory: Memory, shape: Shape, params: any): any {
  const reply: Reply = { text: "", final: false };
  let saved = false;
  const iterate = async function* () {
    for await (const event of stream) {
      shape.collect(reply, event);
      yield event;
    }
    if (!saved) {
      saved = true;
      await memory.save(shape, params, reply);
    }
  };
  const proxy: any = new Proxy(stream, {
    get(target, name) {
      if (name === Symbol.asyncIterator) return iterate;
      const value = Reflect.get(target, name, target);
      if (name === "toReadableStream") return (value as (...a: unknown[]) => unknown).bind(proxy);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return proxy;
}

function door(real: any, shape: Shape, memory: Memory): any {
  return new Proxy(real, {
    get(target, name) {
      if (name === "create") {
        return async (params: any, ...rest: unknown[]) => {
          const response = await target.create(await memory.prepared(shape, params), ...rest);
          if (params?.stream === true) return watched(response, memory, shape, params);
          await memory.save(shape, params, shape.reply(response));
          return response;
        };
      }
      if (name === "stream") return () => { throw new TypeError(NO_HELPER); };
      const value = Reflect.get(target, name, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function withMemory(client: any, memory: Memory): any {
  return new Proxy(client, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (name === "messages" && value) return door(value, anthropic, memory);
      if (name === "responses" && value) return door(value, openaiResponses, memory);
      if (name === "chat" && value) {
        return new Proxy(value, {
          get(chat, part) {
            const got = Reflect.get(chat, part, chat);
            if (part === "completions") return door(got, openaiChat, memory);
            return typeof got === "function" ? got.bind(chat) : got;
          },
        });
      }
      if (name === "withOptions" && typeof value === "function") {
        return (...args: unknown[]) => withMemory(value.apply(target, args), memory);
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function wrapClient<T extends object>(mem: Geniffy, client: T, options: WrapOptions = {}): T {
  if (!mem.boundSpace && !options.ownMemory) throw new TypeError(NO_SPACE);
  const given = client as any;
  if (!given || !(given.messages || given.chat || given.responses)) throw new TypeError(NOT_A_MODEL);
  return withMemory(client, new Memory(mem, options)) as T;
}
