// The briefing doors from TypeScript: the briefing and its parts, where things stand, episodes, lessons and
// intentions, each asking for exactly what the API takes, on a bound space too; and a whole session with its tool
// calls going in as the framework holds it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Geniffy, NotFoundError } from "../dist/index.js";

const KEY = "gnf_live_" + "k".repeat(43);
const STATE = { project: "checkout", goal: "Ship the new checkout", focus: "Payments", open: [{ text: "Refunds", since: null }],
                decisions: [], next_steps: ["Test refunds"], blockers: [], done: [], updated_at: null };
const EPISODE = { id: 5, project: "checkout", title: "Refund test", what_happened: "Refunds failed.", outcome: "Fixed",
                  led_to: null, people: [], decisions: [], started_at: null, ended_at: null,
                  source: { id: "a".repeat(32), kind: "note", title: "Session" } };

function make() {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body,
                 space: new Headers(init.headers).get("x-geniffy-space") });
    const reply = (status, b) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (u.pathname === "/v1/briefing") {
      return reply(200, { project: body.project ?? null, briefing: "Where things stand (checkout):", now: [STATE], due: [],
                          lessons: [], episodes: [EPISODE], memories: [] });
    }
    if (u.pathname === "/v1/now") return reply(200, { now: [STATE] });
    if (u.pathname === "/v1/episodes") return reply(200, { episodes: [EPISODE] });
    if (u.pathname === "/v1/lessons") return reply(200, { lessons: [{ id: 3, statement: "Test refunds before release" }] });
    if (u.pathname === "/v1/intentions") return reply(200, { intentions: [{ id: 7, what: "Revoke the test key", status: "open" }] });
    if (u.pathname === "/v1/memory-health") return reply(200, { health: 0.75, tested_at: null, asked: 2, score: 1.5, items: [] });
    if (u.pathname === "/v1/intentions/7") return reply(200, { intention: { id: 7, what: "Revoke the test key", status: body.status } });
    if (u.pathname === "/v1/memories") return reply(201, { source: { id: "a".repeat(32), kind: "note", title: "Session", status: "reading" } });
    return reply(404, { error: { code: "not_switched_on", message: "Briefings aren't switched on." } });
  };
  return { g: new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch }), calls };
}

test("the briefing and every part ask for what the API takes", async () => {
  const { g, calls } = make();
  assert.equal(await g.briefing({ project: "checkout", cue: "refunds fail" }), "Where things stand (checkout):");
  assert.deepEqual(calls.at(-1).body, { project: "checkout", cue: "refunds fail", budget_chars: 6000 });
  const full = await g.briefingFull({ budgetChars: 2000 });
  assert.equal(full.episodes[0].title, "Refund test");
  assert.deepEqual(calls.at(-1).body, { cue: "", budget_chars: 2000 });
  assert.equal((await g.now("checkout"))[0].goal, "Ship the new checkout");
  assert.deepEqual(calls.at(-1).query, { project: "checkout" });
  assert.equal((await g.episodes({ limit: 5 }))[0].outcome, "Fixed");
  assert.deepEqual(calls.at(-1).query, { limit: "5" });
  assert.equal((await g.lessons({ project: "checkout" }))[0].statement, "Test refunds before release");
  assert.equal((await g.intentions())[0].what, "Revoke the test key");
  assert.deepEqual(calls.at(-1).query, { status: "open", limit: "50" });
  assert.equal((await g.setIntention(7)).status, "done");
  assert.deepEqual(calls.at(-1).body, { status: "done" });
  assert.equal((await g.memoryHealth()).health, 0.75);
  await g.space("customer_1042").now();
  assert.equal(calls.at(-1).space, "customer_1042", "a bound client reads its user's own");
  await assert.rejects(g.setIntention(8), NotFoundError);
});

// A rule learned again in hundreds of saved sessions would name hundreds of sources: the API names the five it was
// learned from last, the oldest of them first, and says how many there are in all.
test("a lesson and a promise name the sources they came from last, and how many in all", async () => {
  const sources = [6, 7, 8, 9, 10].map((i) => ({ id: String(i).padStart(32, "0"), kind: "note", title: `Session ${i}` }));
  const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fetch = async (url) => new URL(url).pathname === "/v1/lessons"
    ? reply({ lessons: [{ id: 3, statement: "Never commit without asking", sources, sources_total: 10 }] })
    : reply({ intentions: [{ id: 7, what: "Send the report", status: "open", sources, sources_total: 10 }] });
  const g = new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch });
  const [lesson] = await g.lessons();
  const [promise] = await g.intentions();
  assert.equal(lesson.sources_total, 10);
  assert.deepEqual(lesson.sources.map((s) => s.title), ["Session 6", "Session 7", "Session 8", "Session 9", "Session 10"]);
  assert.equal(promise.sources_total, 10);
  assert.equal(promise.sources.length, 5);
  const dts = await readFile(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  for (const name of ["Lesson", "Intention"]) {
    const body = dts.match(new RegExp(`export interface ${name} \\{([^}]*)\\}`))[1];
    assert.match(body, /five at most, the oldest of them first \*\/\s*sources: SourceRef\[\];/, `${name}.sources`);
    assert.match(body, /in all \(left out by an older API\) \*\/\s*sources_total\?: number;/, `${name}.sources_total`);
  }
});

// A promise a later conversation moved ("on Friday", then "on Monday") still says when it was due before.
test("a moved promise says when it was due before, oldest first", async () => {
  const moved_from = [{ at: "2026-10-16", when: "on Friday" }];
  const fetch = async () => new Response(JSON.stringify({ intentions: [{ id: 7, what: "Send the report", status: "open",
    at: "2026-10-19", when: "on Monday", moved_from }] }), { status: 200, headers: { "content-type": "application/json" } });
  const [promise] = await new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch }).intentions();
  assert.equal(promise.when, "on Monday");
  assert.deepEqual(promise.moved_from, moved_from);
  const dts = await readFile(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  const body = dts.match(/export interface Intention \{([^}]*)\}/)[1];
  assert.match(body, /moved it, oldest first[^/]*\*\/\s*moved_from\?: Array<\{\s*at: string \| null;\s*when: string \| null;\s*$/);
});

// A user's own copy holds what the memory read as well as what it was given: every story, lesson and promise, each
// with every source it names rather than the five a lesson or promise names elsewhere, and where things stand.
test("a user's own copy holds the stories, lessons and promises, each with every source, and where things stand", async () => {
  const sources = [1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: String(i).padStart(32, "0"), kind: "note", title: `Session ${i}` }));
  const copy = { exported_at: "2026-10-17T00:00:00+00:00", stored_in: "x", memories: [], sources: [], files: [],
                 episodes: [{ ...EPISODE, status: "open" }],
                 lessons: [{ id: 3, statement: "Test refunds before release", strength: 7, sources, sources_total: 7,
                             status: "merged" }],
                 intentions: [{ id: 7, what: "Send the report", status: "done", sources, sources_total: 7,
                                moved_from: [{ at: "2026-10-16", when: "on Friday" }] }],
                 now: [STATE] };
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ path: new URL(url).pathname, space: new Headers(init.headers).get("x-geniffy-space") });
    return new Response(JSON.stringify(copy), { status: 200, headers: { "content-type": "application/json" } });
  };
  const out = await new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch }).space("customer_1042").export();
  assert.deepEqual(out, copy);
  assert.equal(out.lessons[0].sources.length, 7);
  assert.equal(out.intentions[0].sources.length, 7);
  assert.deepEqual(calls, [{ path: "/v1/export", space: "customer_1042" }]);
  // its lessons and promises declare sources of their own: the "five at most" of Lesson and Intention is not theirs
  const dts = await readFile(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  const body = dts.match(/export interface Export \{([\s\S]*?)\r?\n\}/)[1];
  assert.match(body, /\*\/\s*episodes\?: Array<Episode & \{\s*status: string \| null;\s*\}>;/);
  assert.match(body, /every source it was learned from[^/]*\*\/\s*lessons\?: Array<Omit<Lesson, "sources"> & \{\s*sources: SourceRef\[\];\s*status: string \| null;\s*\}>;/);
  assert.match(body, /every source it came from[^/]*\*\/\s*intentions\?: Array<Omit<Intention, "sources"> & \{\s*sources: SourceRef\[\];\s*\}>;/);
  assert.match(body, /\*\/\s*now\?: State\[\];/);
  assert.doesNotMatch(body, /five at most/);
});

test("a whole session goes in as the framework holds it, tool calls and results included", async () => {
  const { g, calls } = make();
  const messages = [
    { role: "user", content: "Refund order 42." },
    { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "refund", arguments: "{\"order\":42}" } }] },
    { role: "tool", tool_call_id: "c1", content: "refunded" },
    { role: "assistant", content: "Order 42 is refunded." },
  ];
  await g.memories.add({ messages, labels: { project: "checkout" } });
  assert.deepEqual(calls.at(-1).body.messages, messages);
  assert.deepEqual(calls.at(-1).body.labels, { project: "checkout" });
});
