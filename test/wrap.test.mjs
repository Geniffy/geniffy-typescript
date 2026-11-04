// mem.wrap(client), through the real Anthropic and OpenAI SDKs with only the network faked: what reaches the model, what
// reaches Geniffy, tool steps, streaming, and a Geniffy that can't be reached.
import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { Geniffy } from "../dist/index.js";

// The current openai package needs Node 22, so its tests run there and up. Anthropic's run on every Node the SDK supports.
const HAS_OPENAI = Number(process.versions.node.split(".")[0]) >= 22;
const OpenAI = HAS_OPENAI ? (await import("openai")).default : null;
const gptTest = HAS_OPENAI ? test : test.skip;

const KEY = "gnf_live_" + "k".repeat(43);
const MODEL = "any-model";
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Both ends of the wire: Geniffy's API and the model's, each recording what it was sent.
function net({ replies = [], briefing = "- Prefers WhatsApp.  [note, 2026-10-05]", down = false } = {}) {
  const seen = { briefed: [], saved: [], model: [] };
  const queue = [...replies];
  const memory = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : {};
    if (down) return json({ error: { code: "bad_key", message: "No." } }, 401);
    const path = new URL(url).pathname;
    if (path === "/v1/briefing") { seen.briefed.push(body); return json({ briefing }); }
    if (path === "/v1/memories") {
      seen.saved.push(body);
      return json({ source: { id: "a".repeat(32), kind: "note", title: "t", status: "reading" } }, 201);
    }
    return json({ error: { code: "not_found", message: path } }, 404);
  };
  const model = async (url, init) => {
    seen.model.push(JSON.parse(init.body));
    const reply = queue.length > 1 ? queue.shift() : queue[0];
    if (typeof reply === "string") {
      return new Response(reply, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return json(reply);
  };
  const mem = () => new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch: memory, maxRetries: 0 });
  return {
    seen, mem,
    user: () => mem().space("user_1"),
    claude: () => new Anthropic({ apiKey: "x", maxRetries: 0, fetch: model }),
    gpt: () => new OpenAI({ apiKey: "x", maxRetries: 0, fetch: model }),
  };
}

const anthropicReply = (text = "Noted.", stop = "end_turn", content) => ({
  id: "msg_1", type: "message", role: "assistant", model: MODEL, stop_reason: stop, stop_sequence: null,
  content: content ?? [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } });
const chatReply = (text = "Noted.", finish = "stop", tool_calls) => ({
  id: "c1", object: "chat.completion", created: 1, model: MODEL,
  choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content: text, ...(tool_calls ? { tool_calls } : {}) } }] });
const responseReply = (text = "Noted.", output) => ({
  id: "r1", object: "response", created_at: 1, model: MODEL, status: "completed", tools: [], parallel_tool_calls: true,
  tool_choice: "auto", output: output ?? [{ type: "message", id: "m1", role: "assistant", status: "completed",
                                            content: [{ type: "output_text", text, annotations: [] }] }] });

const sse = (...events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const anthropicStream = (words = ["Not", "ed."], stop = "end_turn") => sse(
  { type: "message_start", message: anthropicReply("", null, []) },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  ...words.map((w) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } })),
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } },
  { type: "message_stop" });
const chatStream = (words = ["Not", "ed."]) => {
  const chunk = { id: "c1", object: "chat.completion.chunk", created: 1, model: MODEL };
  const parts = words.map((w) => ({ ...chunk, choices: [{ index: 0, delta: { content: w }, finish_reason: null }] }));
  parts.push({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  return `${parts.map((p) => `data: ${JSON.stringify(p)}\n\n`).join("")}data: [DONE]\n\n`;
};
const responsesStream = (words = ["Not", "ed."]) => sse(
  ...words.map((w, i) => ({ type: "response.output_text.delta", delta: w, item_id: "m1", output_index: 0, content_index: 0, sequence_number: i })),
  { type: "response.completed", response: responseReply(words.join("")), sequence_number: 9 });

const HISTORY = [{ role: "user", content: "Hi there" }, { role: "assistant", content: "Hello" },
                 { role: "user", content: "I prefer WhatsApp" }];
const SAVED_TURN = [{ role: "user", content: "I prefer WhatsApp" }, { role: "assistant", content: "Noted." }];

// ── Anthropic ───────────────────────────────────────────────────────────────────────────────────────────────────
test("Anthropic gets the briefing after its own system, and only this turn is saved", async () => {
  const n = net({ replies: [anthropicReply()] });
  const claude = n.user().wrap(n.claude(), { session: "chat-9", project: "billing" });
  const out = await claude.messages.create({ model: MODEL, max_tokens: 10, system: "You are kind.", messages: HISTORY });
  assert.equal(out.content[0].text, "Noted.");
  assert.deepEqual(n.seen.briefed, [{ project: "billing", cue: "I prefer WhatsApp", budget_chars: 6000 }]);
  const { system } = n.seen.model[0];
  assert.ok(system.startsWith("You are kind.\n\n"));
  assert.ok(system.includes("<memory>\n- Prefers WhatsApp.  [note, 2026-10-05]\n</memory>"));
  assert.deepEqual(n.seen.model[0].messages, HISTORY);
  assert.equal(n.seen.saved.length, 1);
  assert.equal(n.seen.saved[0].session, "chat-9");
  assert.deepEqual(n.seen.saved[0].labels, { project: "billing" });
  assert.equal(n.seen.saved[0].title, "I prefer WhatsApp");
  assert.deepEqual(n.seen.saved[0].messages, SAVED_TURN);
});

test("the model is told the conversation is kept, only when it is", async () => {
  const n = net({ replies: [anthropicReply()] });
  await n.user().wrap(n.claude()).messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
  assert.ok(n.seen.model.at(-1).system.includes("saved to that memory as it goes"));
  await n.user().wrap(n.claude(), { remember: false }).messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
  assert.ok(!n.seen.model.at(-1).system.includes("saved to that memory"));
});

test("a cached system prompt keeps its prefix", async () => {
  const n = net({ replies: [anthropicReply()] });
  const own = [{ type: "text", text: "Long rules", cache_control: { type: "ephemeral" } }];
  await n.user().wrap(n.claude()).messages.create({ model: MODEL, max_tokens: 10, system: own, messages: HISTORY });
  const { system } = n.seen.model[0];
  assert.deepEqual(system[0], own[0]);
  assert.equal(system.length, 2);
  assert.ok(system[1].text.includes("<memory>"));
});

test("an empty memory still tells the model so", async () => {
  const n = net({ replies: [anthropicReply()], briefing: "" });
  await n.user().wrap(n.claude()).messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
  assert.ok(n.seen.model[0].system.includes("Nothing is remembered about this user yet."));
});

test("a run with tools asks once and saves the whole run at the end", async () => {
  const step = anthropicReply("", "tool_use", [{ type: "text", text: "Checking." },
                                               { type: "tool_use", id: "t1", name: "lookup", input: { id: 7 } }]);
  const n = net({ replies: [step, anthropicReply("It shipped.")] });
  const claude = n.user().wrap(n.claude(), { session: "chat-9" });
  const messages = [{ role: "user", content: "Where is order 7?" }];
  const first = await claude.messages.create({ model: MODEL, max_tokens: 10, messages });
  assert.equal(n.seen.saved.length, 0);
  messages.push({ role: "assistant", content: first.content },
                { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "shipped" }] });
  await claude.messages.create({ model: MODEL, max_tokens: 10, messages });
  assert.equal(n.seen.briefed.length, 1);
  assert.deepEqual(n.seen.saved[0].messages, [
    { role: "user", content: "Where is order 7?" },
    { role: "assistant", content: "Checking.", tool_calls: [{ name: "lookup", args: { id: 7 }, id: "t1" }] },
    { role: "tool", content: "shipped", tool_call_id: "t1" },
    { role: "assistant", content: "It shipped." }]);
});

test("a stream passes through and saves at its end", async () => {
  const n = net({ replies: [anthropicStream()] });
  const claude = n.user().wrap(n.claude(), { session: "s" });
  const stream = await claude.messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY, stream: true });
  const texts = [];
  for await (const e of stream) if (e.type === "content_block_delta") texts.push(e.delta.text);
  assert.deepEqual(texts, ["Not", "ed."]);
  assert.deepEqual(n.seen.saved[0].messages.at(-1), { role: "assistant", content: "Noted." });
});

test("a stream left early saves nothing", async () => {
  const n = net({ replies: [anthropicStream()] });
  const stream = await n.user().wrap(n.claude()).messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY, stream: true });
  for await (const e of stream) { assert.ok(e); break; }
  assert.equal(n.seen.saved.length, 0);
});

test("a stream handed on as a web stream is still saved", async () => {
  const n = net({ replies: [anthropicStream()] });
  const stream = await n.user().wrap(n.claude(), { session: "s" }).messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY, stream: true });
  const body = await new Response(stream.toReadableStream()).text();
  assert.ok(body.includes("text_delta"));
  assert.equal(n.seen.saved[0].messages.at(-1).content, "Noted.");
});

test("the stream helpers are refused rather than left without memory", () => {
  const n = net();
  assert.throws(() => n.user().wrap(n.claude()).messages.stream({ model: MODEL, max_tokens: 10, messages: HISTORY }), /stream: true/);
});

gptTest("OpenAI's stream helpers are refused too", () => {
  const n = net();
  assert.throws(() => n.user().wrap(n.gpt()).chat.completions.stream({ model: MODEL, messages: HISTORY }), /stream: true/);
  assert.throws(() => n.user().wrap(n.gpt()).responses.stream({ model: MODEL, input: "Hi" }), /stream: true/);
});

// ── OpenAI ──────────────────────────────────────────────────────────────────────────────────────────────────────
gptTest("OpenAI chat gets the briefing after its system messages", async () => {
  const n = net({ replies: [chatReply()] });
  const gpt = n.user().wrap(n.gpt(), { session: "s" });
  const sent = [{ role: "system", content: "Be kind." }, ...HISTORY];
  const out = await gpt.chat.completions.create({ model: MODEL, messages: sent });
  assert.equal(out.choices[0].message.content, "Noted.");
  const got = n.seen.model[0].messages;
  assert.deepEqual(got[0], sent[0]);
  assert.equal(got[1].role, "system");
  assert.ok(got[1].content.includes("<memory>"));
  assert.deepEqual(got.slice(2), HISTORY);
  assert.equal(sent.length, 4, "the app's list is not touched");
  assert.deepEqual(n.seen.saved[0].messages, SAVED_TURN);
});

gptTest("OpenAI chat tool steps", async () => {
  const call = { id: "c1", type: "function", function: { name: "lookup", arguments: '{"id": 7}' } };
  const n = net({ replies: [chatReply(null, "tool_calls", [call]), chatReply("It shipped.")] });
  const gpt = n.user().wrap(n.gpt(), { session: "s" });
  const messages = [{ role: "user", content: "Where is order 7?" }];
  const first = await gpt.chat.completions.create({ model: MODEL, messages });
  assert.equal(n.seen.saved.length, 0);
  messages.push(first.choices[0].message, { role: "tool", tool_call_id: "c1", content: "shipped" });
  await gpt.chat.completions.create({ model: MODEL, messages });
  assert.equal(n.seen.briefed.length, 1);
  assert.deepEqual(n.seen.saved[0].messages, [
    { role: "user", content: "Where is order 7?" },
    { role: "assistant", content: "", tool_calls: [{ name: "lookup", args: { id: 7 }, id: "c1" }] },
    { role: "tool", content: "shipped", tool_call_id: "c1" },
    { role: "assistant", content: "It shipped." }]);
});

gptTest("OpenAI chat streams", async () => {
  const n = net({ replies: [chatStream()] });
  const stream = await n.user().wrap(n.gpt(), { session: "s" }).chat.completions.create({ model: MODEL, messages: HISTORY, stream: true });
  const texts = [];
  for await (const c of stream) texts.push(c.choices[0].delta.content);
  assert.deepEqual(texts.slice(0, 2), ["Not", "ed."]);
  assert.equal(n.seen.saved[0].messages.at(-1).content, "Noted.");
});

gptTest("OpenAI responses with plain input", async () => {
  const n = net({ replies: [responseReply()] });
  const gpt = n.user().wrap(n.gpt(), { session: "s" });
  const out = await gpt.responses.create({ model: MODEL, instructions: "Be kind.", input: "I prefer WhatsApp" });
  assert.equal(out.output_text, "Noted.");
  assert.ok(n.seen.model[0].instructions.startsWith("Be kind.\n\n"));
  assert.ok(n.seen.model[0].instructions.includes("<memory>"));
  assert.equal(n.seen.briefed[0].cue, "I prefer WhatsApp");
  assert.deepEqual(n.seen.saved[0].messages, SAVED_TURN);
});

gptTest("OpenAI responses tool steps and streams", async () => {
  const step = responseReply("", [{ type: "function_call", id: "f1", call_id: "c1", name: "lookup", arguments: '{"id": 7}', status: "completed" }]);
  const n = net({ replies: [step, responseReply("It shipped."), responsesStream()] });
  const gpt = n.user().wrap(n.gpt(), { session: "s" });
  const items = [{ role: "user", content: "Where is order 7?" }];
  await gpt.responses.create({ model: MODEL, input: items });
  assert.equal(n.seen.saved.length, 0);
  items.push({ type: "function_call", call_id: "c1", name: "lookup", arguments: '{"id": 7}' },
             { type: "function_call_output", call_id: "c1", output: "shipped" });
  await gpt.responses.create({ model: MODEL, input: items });
  assert.equal(n.seen.briefed.length, 1);
  assert.deepEqual(n.seen.saved[0].messages, [
    { role: "user", content: "Where is order 7?" },
    { role: "assistant", content: "", tool_calls: [{ name: "lookup", args: { id: 7 }, id: "c1" }] },
    { role: "tool", content: "shipped", tool_call_id: "c1" },
    { role: "assistant", content: "It shipped." }]);
  const stream = await gpt.responses.create({ model: MODEL, input: "Thanks", stream: true });
  const texts = [];
  for await (const e of stream) if (e.type === "response.output_text.delta") texts.push(e.delta);
  assert.deepEqual(texts, ["Not", "ed."]);
  assert.equal(n.seen.saved[1].messages.at(-1).content, "Noted.");
});

// ── what goes wrong, and the switches ───────────────────────────────────────────────────────────────────────────
test("a Geniffy that can't be reached never stops the reply", async () => {
  const n = net({ replies: [anthropicReply()], down: true });
  const heard = [];
  const claude = n.user().wrap(n.claude(), { onError: (e) => heard.push(e) });
  const out = await claude.messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
  assert.equal(out.content[0].text, "Noted.");
  assert.equal(n.seen.model[0].system, undefined, "no memory, and no empty block either");
  assert.equal(heard.length, 2, "the read and the save");
});

test("a broken onError is not the reply's problem", async () => {
  const n = net({ replies: [anthropicReply()], down: true });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const claude = n.user().wrap(n.claude(), { onError: () => { throw new Error("the app's own bug"); } });
    const out = await claude.messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
    assert.equal(out.content[0].text, "Noted.");
  } finally {
    console.warn = warn;
  }
});

test("the switches", async () => {
  const n = net({ replies: [anthropicReply()] });
  const ask = { model: MODEL, max_tokens: 10, messages: HISTORY };
  await n.user().wrap(n.claude(), { remember: false }).messages.create(ask);
  assert.equal(n.seen.saved.length, 0);
  assert.ok(n.seen.model.at(-1).system.includes("<memory>"));
  n.seen.briefed.length = 0;
  await n.user().wrap(n.claude(), { briefing: false }).messages.create(ask);
  assert.equal(n.seen.briefed.length, 0);
  assert.equal(n.seen.saved.length, 1);
  assert.equal(n.seen.model.at(-1).system, undefined);
  await n.user().wrap(n.claude(), { instructions: "" }).messages.create(ask);
  assert.ok(n.seen.model.at(-1).system.startsWith("<memory>"));
});

test("without a session each run is its own memory", async () => {
  const n = net({ replies: [anthropicReply()] });
  const claude = n.user().wrap(n.claude());
  await claude.messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
  await claude.messages.create({ model: MODEL, max_tokens: 10, messages: [...HISTORY, { role: "assistant", content: "Noted." }, { role: "user", content: "Thanks" }] });
  assert.ok(n.seen.saved[0].session.startsWith("run-"));
  assert.notEqual(n.seen.saved[0].session, n.seen.saved[1].session);
});

test("the rest of the client is its own, and withOptions keeps the memory", async () => {
  const n = net({ replies: [anthropicReply()] });
  const client = n.claude();
  const claude = n.user().wrap(client);
  assert.equal(claude.apiKey, "x");
  assert.equal(typeof claude.models.list, "function");
  await claude.withOptions({ timeout: 5000 }).messages.create({ model: MODEL, max_tokens: 10, messages: HISTORY });
  assert.ok(n.seen.model.at(-1).system.includes("<memory>"));
});

test("refusals", () => {
  const n = net();
  assert.throws(() => n.mem().wrap(n.claude()), /needs a user/);
  n.mem().wrap(n.claude(), { ownMemory: true });
  assert.throws(() => n.user().wrap({}), /Anthropic or OpenAI/);
});
