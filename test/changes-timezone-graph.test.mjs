// What the API gained in November: what changed since a cursor, a user's clock, a source's own words, and the graph's
// history and duplicates, each asking for exactly what the API takes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Geniffy, NotFoundError } from "../dist/index.js";

const KEY = "gnf_live_" + "k".repeat(43);
const SID = "s".repeat(32);
const CHANGE = { id: 12, at: "2026-11-03T10:00:00+00:00", change: "ended", kind: "memory", was: "Priya has admin access" };
const EDGE = { from: "a", to: "b", label: "worked at", memory_ids: [1], current: false, until: "2026-10-01" };

function make() {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body,
                 space: new Headers(init.headers).get("x-geniffy-space") });
    const send = (out, status = 200) => new Response(JSON.stringify(out), { status, headers: { "content-type": "application/json" } });
    switch (u.pathname) {
      case "/v1/changes": return send({ changes: [CHANGE], cursor: 12, more: false });
      case "/v1/timezone": return send({ space: null, timezone: body.timezone ?? "Asia/Kolkata", date_order: body.date_order ?? "DMY" });
      case "/v1/graph":
        return send({ nodes: [], edges: [EDGE], possible_duplicates: [{ id: 3, a: "1882", b: "1883", reason: "Same first name" }], typing: false });
      case "/v1/graph/duplicates/3": return send({ id: 3, same: body.same, merge_id: body.same ? 8 : null });
      case "/v1/graph/merges/8/undo": return send({ merge_id: 8, undone: true, already: false });
      case `/v1/sources/${SID}/learn`: return send({ source: { id: SID, kind: "note", title: "Prompt", status: "reading" } }, 202);
      case `/v1/sources/${SID}/text`:
        return send(u.searchParams.get("offset") === "0"
          ? { id: SID, title: "Prompt", kind: "note", chars: 7, offset: 0, text: "Say ", next: 4 }
          : { id: SID, title: "Prompt", kind: "note", chars: 7, offset: 4, text: "hi.", next: null });
      case "/v1/sources": {
        const found = u.searchParams.get("external_id") === "doc-1";
        return send({ sources: found ? [{ id: SID, kind: "note", title: "Prompt", status: "learned" }] : [], total: found ? 1 : 0 });
      }
      case "/v1/memories": return send({ source: { id: SID, kind: "note", title: "t", status: "reading" } }, 201);
      default: return send({ error: { code: "not_found", message: "no" } }, 404);
    }
  };
  return { g: new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch, maxRetries: 0 }), calls };
}

test("changes after a cursor", async () => {
  const { g, calls } = make();
  const out = await g.changes({ since: 7, limit: 20 });
  assert.equal(out.changes[0].was, "Priya has admin access");
  assert.equal(out.cursor, 12);
  assert.deepEqual(calls.at(-1).query, { since: "7", limit: "20" });
  await g.changes();
  assert.deepEqual(calls.at(-1).query, { since: "0", limit: "50" });
});

test("a user's clock is set and read on their space", async () => {
  const { g, calls } = make();
  const mem = g.space("user_1");
  assert.equal((await mem.setTimezone("Europe/Berlin", { dateOrder: "DMY" })).timezone, "Europe/Berlin");
  assert.equal(calls.at(-1).method, "PUT");
  assert.deepEqual(calls.at(-1).body, { timezone: "Europe/Berlin", date_order: "DMY" });
  assert.equal(calls.at(-1).space, "user_1");
  assert.equal((await mem.timezone()).timezone, "Asia/Kolkata");
  await mem.setTimezone("");
  assert.deepEqual(calls.at(-1).body, { timezone: "" });
  assert.throws(() => mem.setTimezone(), /timezone/);
});

test("a save says where it was said", async () => {
  const { g, calls } = make();
  await g.memories.add({ text: "See you tomorrow", timezone: "America/Los_Angeles" });
  assert.deepEqual(calls.at(-1).body, { text: "See you tomorrow", timezone: "America/Los_Angeles" });
  await g.session("run-1", { timezone: "+05:30" }).save([{ role: "user", content: "Tomorrow works" }]);
  assert.equal(calls.at(-1).body.timezone, "+05:30");
  assert.equal(calls.at(-1).body.session, "run-1");
});

test("a source's own words come back whole across pages", async () => {
  const { g, calls } = make();
  assert.equal(await g.sources.text(SID), "Say hi.");
  assert.deepEqual(calls.map((c) => c.query.offset), ["0", "4"]);
  assert.equal(await g.sources.text({ externalId: "doc-1" }), "Say hi.");
  await assert.rejects(g.sources.text({ externalId: "nothing" }), NotFoundError);
});

test("a source is read again by its id or your own", async () => {
  const { g, calls } = make();
  assert.equal((await g.sources.learnAgain(SID)).status, "reading");
  assert.equal(calls.at(-1).method, "POST");
  assert.equal(calls.at(-1).path, `/v1/sources/${SID}/learn`);
  assert.equal((await g.sources.learnAgain({ externalId: "doc-1" })).id, SID);
  await assert.rejects(g.sources.learnAgain({ externalId: "nothing" }), NotFoundError);
});

test("the graph's history and duplicates", async () => {
  const { g, calls } = make();
  assert.equal((await g.graph()).possible_duplicates[0].b, "1883");
  assert.deepEqual(calls.at(-1).query, {});
  assert.equal((await g.graph({ history: true })).edges[0].until, "2026-10-01");
  assert.deepEqual(calls.at(-1).query, { history: "true" });
  assert.equal((await g.resolveDuplicate(3, { same: true })).merge_id, 8);
  assert.deepEqual(calls.at(-1).body, { same: true });
  assert.equal((await g.resolveDuplicate(3, { same: false })).merge_id, null);
  assert.deepEqual(calls.at(-1).body, { same: false });
  assert.equal((await g.undoMerge(8)).undone, true);
  assert.equal(calls.at(-1).path, "/v1/graph/merges/8/undo");
});

test("a user is named, so what is said of them by name is theirs", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, raw: String(url), body: init.body ? JSON.parse(init.body) : undefined });
    const out = { space: "rina.das@example.com", name: "Rina Das", about: null, timezone: null, date_order: null };
    return new Response(JSON.stringify(init.method === "PATCH" ? { ...out, released: 2 } : out),
                        { status: 200, headers: { "content-type": "application/json" } });
  };
  const g = new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch, maxRetries: 0 });
  const rina = g.space("rina.das@example.com");
  assert.equal((await rina.setPerson("Rina Das", { about: "A patient of Dr Mehta's clinic." })).released, 2);
  assert.equal(calls.at(-1).method, "PATCH");
  assert.ok(calls.at(-1).raw.endsWith("/v1/spaces/rina.das%40example.com"));
  assert.deepEqual(calls.at(-1).body, { name: "Rina Das", about: "A patient of Dr Mehta's clinic." });
  assert.equal((await rina.person()).name, "Rina Das");
  assert.equal(calls.at(-1).method, "GET");
  await rina.setPerson(undefined, { about: "" });            // "" clears, and is sent; only what is passed changes
  assert.deepEqual(calls.at(-1).body, { about: "" });
  assert.throws(() => rina.setPerson(), /name, about/);
  assert.throws(() => g.setPerson("Me"), /client\.space\("customer_1042"\)\.setPerson/);
  await g.space("+14155550123").setPerson("Rahim");
  assert.ok(calls.at(-1).raw.endsWith("/v1/spaces/%2B14155550123"));
});
