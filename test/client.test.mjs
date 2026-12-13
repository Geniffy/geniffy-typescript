// The built client against a fake fetch: requests, results, errors and retries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Geniffy, AuthenticationError, BadRequestError, NotFoundError, UnreadableError, InternalServerError, GeniffyError } from "../dist/index.js";

const KEY = "gnf_live_" + "k".repeat(43);
const SOURCE = { id: "a".repeat(32), kind: "note", title: "Priya Nair signs the Lumen renewal.", status: "reading" };
const MEM = { id: 7, text: "Priya Nair signs the Lumen renewal.", kind: "people", status: "current", source: { id: "a".repeat(32), kind: "note", title: "Call with Priya" } };

function fake(reply) {
  const calls = [];
  const fetch = async (url, init) => {
    const call = { url: new URL(url), method: init.method, headers: init.headers, body: init.body };
    calls.push(call);
    const out = await reply(call, calls.length);
    if (out instanceof Error) throw out;
    const [status, body, headers] = out;
    return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...(headers ?? {}) } });
  };
  return { fetch, calls };
}

const make = (reply, opts = {}) => {
  const f = fake(reply);
  return { g: new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch: f.fetch, ...opts }), calls: f.calls };
};

test("a key is required, and requests carry it", async () => {
  delete process.env.GENIFFY_API_KEY;
  assert.throws(() => new Geniffy({ fetch: async () => new Response("{}") }), /GENIFFY_API_KEY/);
  const { g, calls } = make(() => [200, { name: "Omkar", memory: "personal" }]);
  assert.equal((await g.me()).name, "Omkar");
  assert.equal(calls[0].url.href, "https://api.test/v1/me");
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
});

test("adding a note, a link and a file", async () => {
  const { g, calls } = make((c) => [201, { source: { ...SOURCE, kind: c.url.pathname.endsWith("/file") ? "file" : "note" } }]);
  assert.equal((await g.memories.add("Priya Nair signs the Lumen renewal.")).status, "reading");
  assert.deepEqual(JSON.parse(calls[0].body), { text: "Priya Nair signs the Lumen renewal." });
  await g.memories.add({ url: "https://acme.test/team", title: "Acme team" });
  assert.deepEqual(JSON.parse(calls[1].body), { url: "https://acme.test/team", title: "Acme team" });
  const src = await g.memories.addFile(new TextEncoder().encode("%PDF-1.7"), { filename: "Pricing.pdf", title: "Pricing" });
  assert.equal(src.kind, "file");
  assert.ok(calls[2].body instanceof FormData);
  assert.equal(calls[2].body.get("file").name, "Pricing.pdf");
  assert.equal(calls[2].body.get("title"), "Pricing");
});

test("something said in the past carries its date", async () => {
  const { g, calls } = make(() => [201, { source: SOURCE }]);
  await g.memories.add({ messages: [{ role: "user", content: "We moved the launch to May." }], saidAt: new Date("2025-03-04T09:30:00Z") });
  assert.equal(JSON.parse(calls[0].body).said_at, "2025-03-04T09:30:00.000Z");
  await g.memories.add({ text: "Priya signs the renewal.", saidAt: "2025-03-04" });
  assert.deepEqual(JSON.parse(calls[1].body), { text: "Priya signs the renewal.", said_at: "2025-03-04" });
  await g.memories.add("No date.");
  assert.deepEqual(JSON.parse(calls[2].body), { text: "No date." });
  await g.memories.addMany([{ text: "One.", saidAt: "2024-01-02" }, "Two."]);
  assert.deepEqual(JSON.parse(calls[3].body).items, [{ text: "One.", said_at: "2024-01-02" }, { text: "Two." }]);
});

test("an integration names itself after the SDK", async () => {
  const { g, calls } = make(() => [200, { name: "x", memory: "personal" }], { integration: "geniffy-ai-sdk/0.1.0" });
  await g.me();
  await g.space("customer_1042").me();
  assert.match(calls[0].headers["X-Geniffy-Client"], /^geniffy-js\/\S+ geniffy-ai-sdk\/0\.1\.0$/);
  assert.equal(calls[1].headers["X-Geniffy-Client"], calls[0].headers["X-Geniffy-Client"], "kept by space() too");
  for (const bad of ["ai sdk/1", "no-version", "a/b c"]) {
    assert.throws(() => new Geniffy({ apiKey: KEY, integration: bad, fetch: async () => new Response("{}") }), /a name and a version/);
  }
});

test("export is the user's own copy", async () => {
  const { g, calls } = make(() => [200, { exported_at: "2026-10-06T00:00:00+00:00", stored_in: "x",
    memories: [{ ...MEM, status: "current", quote: "q" }], sources: [SOURCE] }]);
  const out = await g.space("customer_1042").export();
  assert.equal(out.memories[0].quote, "q");
  assert.equal(calls[0].url.pathname, "/v1/export");
  assert.equal(calls[0].headers["X-Geniffy-Space"], "customer_1042");
});

test("sources are listed and deleted by label", async () => {
  let left = 3;
  const { g, calls } = make((c) => {
    if (c.method === "GET") return [200, { sources: [{ ...SOURCE, labels: { channel: "gmail" } }], total: 1, next: null }];
    const took = Math.min(2, left);
    left -= took;
    return [200, { sources_deleted: took, more: left > 0, labels: { channel: "gmail" } }];
  });
  const page = await g.sources.list({ labels: { channel: "gmail" } });
  assert.deepEqual(page.sources[0].labels, { channel: "gmail" });
  assert.deepEqual(calls[0].url.searchParams.getAll("label"), ["channel:gmail"]);
  assert.equal(await g.sources.deleteLabelled({ channel: ["gmail", "outlook"] }), 3);
  assert.deepEqual(calls.slice(1).map((c) => c.method), ["DELETE", "DELETE"]);
  assert.deepEqual(calls[2].url.searchParams.getAll("label"), ["channel:gmail", "channel:outlook"]);
  await assert.rejects(g.sources.deleteLabelled({}), /Name the labels/);
});

test("a delete by label can keep what a sync still has", async () => {
  const held = [{ ...SOURCE, id: "s1", external_id: "drive:a" }, { ...SOURCE, id: "s2", external_id: "drive:b" }, { ...SOURCE, id: "s3" }];
  const { g, calls } = make((c) => {
    if (c.method === "GET") {
      const i = Number(c.url.searchParams.get("cursor") ?? 0);
      return [200, { sources: [held[i]], total: 3, next: i < 2 ? i + 1 : null }];
    }
    if (c.url.pathname.endsWith("/s3")) return [404, { error: { code: "not_found", message: "No such source." } }];
    return [200, { id: "s2", deleted: true }];
  });
  assert.equal(await g.sources.deleteLabelled({ channel: "drive" }, { keep: new Set(["drive:a"]) }), 1);
  assert.deepEqual(calls.map((c) => c.method), ["GET", "GET", "GET", "DELETE", "DELETE"]);
  assert.deepEqual(calls.filter((c) => c.method === "DELETE").map((c) => c.url.pathname), ["/v1/sources/s2", "/v1/sources/s3"]);
  await assert.rejects(g.sources.deleteLabelled({ channel: "drive" }, { keep: "drive:a" }), /not one id/);
});

test("labels go with every add, and a filter with every read", async () => {
  const { g, calls } = make((c) => {
    const path = c.url.pathname;
    if (path === "/v1/ask") return [200, { question: "q", answer: null, message: "nothing", memories: [] }];
    if (path === "/v1/context") return [200, { question: "q", context: "- x", memories: [], used: 0, empty: false }];
    if (path === "/v1/search" || (c.method === "GET" && path === "/v1/memories")) {
      return [200, { memories: [MEM], counts: {}, total: 1, next: null }];
    }
    if (path === "/v1/brief") return [200, { subject: null, memories: [], total: 0 }];
    return [201, { source: { ...SOURCE, labels: { channel: "email" } } }];
  });
  const last = () => calls[calls.length - 1];
  const body = () => JSON.parse(last().body);
  const src = await g.memories.add({ text: "Lumen renews in March.", labels: { channel: "email" } });
  assert.deepEqual(src.labels, { channel: "email" });
  assert.deepEqual(body(), { text: "Lumen renews in March.", labels: { channel: "email" } });
  await g.memories.add({ messages: [{ role: "user", content: "I moved to Pune." }], labels: { team: "sales" } });
  assert.deepEqual(body().labels, { team: "sales" });
  await g.memories.add({ url: "https://acme.test", labels: {} });
  assert.deepEqual(body().labels, {}, "{} goes, so a source's labels can be cleared");
  await g.memories.add("No labels.");
  assert.equal(body().labels, undefined);
  await g.memories.addFile(new TextEncoder().encode("%PDF-1.7"), { filename: "plan.pdf", labels: { channel: "drive" } });
  assert.equal(last().body.get("labels"), '{"channel":"drive"}');

  const either = { channel: ["email", "chat"], team: "sales" };
  await g.search("lumen", { labels: either });
  assert.deepEqual(body(), { q: "lumen", limit: 10, labels: either });
  await g.context("Who signs?", { labels: { channel: "chat" } });
  assert.deepEqual(body().labels, { channel: "chat" });
  await g.ask("Who signs?", { labels: { channel: "chat" } });
  assert.deepEqual(body(), { question: "Who signs?", labels: { channel: "chat" } });
  await g.memories.list({ labels: either });
  assert.deepEqual(last().url.searchParams.getAll("label"), ["channel:email", "channel:chat", "team:sales"]);
  await g.brief("Priya", { labels: { channel: "email" } });
  assert.deepEqual(last().url.searchParams.getAll("label"), ["channel:email"]);
  assert.equal(last().url.searchParams.get("subject"), "Priya");
  await g.search("lumen");
  assert.equal(body().labels, undefined, "no filter, no field");
  for await (const m of g.memories.iterate({ labels: { channel: "email" } })) assert.equal(m.id, MEM.id);
  assert.deepEqual(last().url.searchParams.getAll("label"), ["channel:email"]);
});

test("your own id goes with every add, and finds and deletes the source", async () => {
  // Sending again under the same externalId updates that source on Geniffy's side; the client's part is to
  // send the id with a note, a conversation, a link and a file, and to find and delete by it.
  const held = { ...SOURCE, external_id: "ticket-42" };
  const { g, calls } = make((c) => {
    if (c.method === "GET" && c.url.pathname === "/v1/sources") {
      const found = c.url.searchParams.get("external_id") === "ticket-42" ? [held] : [];
      return [200, { sources: found, total: found.length, next: null }];
    }
    if (c.method === "DELETE") return [200, { id: held.id, external_id: "ticket-42", deleted: true }];
    return [201, { source: held }];
  });
  const src = await g.memories.add({ text: "Customer asked about invoice 7.", title: "Ticket 42", externalId: "ticket-42" });
  assert.equal(src.external_id, "ticket-42");
  assert.deepEqual(JSON.parse(calls[0].body), { text: "Customer asked about invoice 7.", title: "Ticket 42", external_id: "ticket-42" });
  await g.memories.add({ messages: [{ role: "user", content: "I moved to Pune." }], externalId: "chat-7", saidAt: "2025-03-04" });
  assert.deepEqual(JSON.parse(calls[1].body), { messages: [{ role: "user", content: "I moved to Pune." }], said_at: "2025-03-04", external_id: "chat-7" });
  await g.memories.add({ url: "https://acme.test/pricing", externalId: "pricing" });
  assert.equal(JSON.parse(calls[2].body).external_id, "pricing");
  await g.memories.addMany([{ text: "One.", externalId: "one" }, "Two."]);
  assert.deepEqual(JSON.parse(calls[3].body).items, [{ text: "One.", external_id: "one" }, { text: "Two." }]);
  await g.memories.addFile(new TextEncoder().encode("%PDF-1.7"), { filename: "plan.pdf", externalId: "plan-pdf" });
  assert.equal(calls[4].body.get("external_id"), "plan-pdf");

  assert.equal((await g.sources.get({ externalId: "ticket-42" })).id, SOURCE.id);
  assert.equal(calls[5].url.pathname, "/v1/sources");
  assert.equal(calls[5].url.searchParams.get("external_id"), "ticket-42");
  await assert.rejects(g.sources.get({ externalId: "ticket-43" }), NotFoundError);
  await g.sources.delete({ externalId: "ticket-42" });
  assert.equal(calls.at(-1).method, "DELETE");
  assert.equal(calls.at(-1).url.pathname, "/v1/sources");
  assert.equal(calls.at(-1).url.searchParams.get("external_id"), "ticket-42");
  await g.sources.delete(SOURCE.id);
  assert.equal(calls.at(-1).url.pathname, `/v1/sources/${SOURCE.id}`);
  for (const wrong of [undefined, null, {}, { externalId: 42 }]) {
    await assert.rejects(g.sources.get(wrong), { name: "TypeError" });
    await assert.rejects(g.sources.delete(wrong), { name: "TypeError" });
  }
});

test("a file is put with its exact text, read back, listed, moved and deleted", async () => {
  const text = "  Priya prefers WhatsApp.\r\n\n\tAsk before calling.  \n";
  const info = { path: "/memories/notes.md", size: text.length, updated_at: "2026-10-06T00:00:00+00:00", created: true,
    source: { id: SOURCE.id, kind: "note", title: "/memories/notes.md" } };
  let left = 103;
  const { g, calls } = make((c) => {
    const q = c.url.searchParams;
    if (c.method === "PUT") return [200, info];
    if (c.method === "POST") return [200, { moved: 2 }];
    if (c.method === "DELETE" && q.has("prefix")) {
      const took = Math.min(100, left);
      left -= took;
      return [200, { deleted: took, more: left > 0 }];
    }
    if (c.method === "DELETE") return [200, { deleted: 1, path: q.get("path") }];
    if (q.has("path")) return [200, { path: q.get("path"), text, size: text.length, updated_at: info.updated_at }];
    return [200, { files: [{ path: info.path, size: info.size, updated_at: info.updated_at }], total: 1, next: null }];
  });
  const mem = g.space("customer_42");
  const put = await mem.files.put("/memories/notes.md", text, { labels: { channel: "claude-memory" } });
  assert.equal(put.created, true);
  assert.equal(put.source.title, "/memories/notes.md");
  assert.equal(calls[0].method, "PUT");
  assert.equal(calls[0].url.pathname, "/v1/files");
  assert.equal(calls[0].headers["X-Geniffy-Space"], "customer_42");
  assert.equal(calls[0].headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].body), { path: "/memories/notes.md", text, labels: { channel: "claude-memory" } });
  await mem.files.put("/memories/empty.md", "");
  assert.deepEqual(JSON.parse(calls[1].body), { path: "/memories/empty.md", text: "" }, "an empty file is sent, and no labels");

  const file = await mem.files.get("/memories/notes.md");
  assert.equal(file.text, text, "the text comes back exactly");
  assert.equal(calls[2].method, "GET");
  assert.deepEqual([...calls[2].url.searchParams], [["path", "/memories/notes.md"]]);

  assert.equal((await mem.files.list()).files[0].path, "/memories/notes.md");
  assert.deepEqual([...calls[3].url.searchParams], [["prefix", "/"], ["limit", "100"], ["cursor", "0"]]);
  await mem.files.list({ prefix: "/memories/", limit: 200, cursor: 200 });
  assert.deepEqual([...calls[4].url.searchParams], [["prefix", "/memories/"], ["limit", "200"], ["cursor", "200"]]);

  assert.equal(await mem.files.move("/memories/old", "/memories/new"), 2);
  assert.equal(calls[5].url.pathname, "/v1/files/move");
  assert.deepEqual(JSON.parse(calls[5].body), { from: "/memories/old", to: "/memories/new" });

  await mem.files.delete("/memories/notes.md");
  assert.equal(calls[6].method, "DELETE");
  assert.deepEqual([...calls[6].url.searchParams], [["path", "/memories/notes.md"]]);
  assert.equal(await mem.files.deletePrefix("/memories/"), 103, "every page of a folder");
  assert.deepEqual(calls.slice(7).map((c) => [c.method, c.url.searchParams.get("prefix")]),
    [["DELETE", "/memories/"], ["DELETE", "/memories/"]]);
  assert.ok(calls.every((c) => c.headers["X-Geniffy-Space"] === "customer_42"));
});

test("a missing file is a NotFoundError, a taken destination a conflict", async () => {
  const { g } = make((c) => c.method === "POST"
    ? [409, { error: { code: "conflict", message: "A file already has the path /memories/b.md." } }]
    : [404, { error: { code: "not_found", message: "No file has that path." } }]);
  await assert.rejects(g.files.get("/memories/a.md"), NotFoundError);
  await assert.rejects(g.files.delete("/memories/a.md"), NotFoundError);
  await assert.rejects(g.files.move("/memories/a.md", "/memories/b.md"), (e) => e instanceof BadRequestError && e.code === "conflict");
});

test("putting a file is retried like a read, and a move is not sent twice", async () => {
  const { g, calls } = make((c, n) => {
    if (c.method === "PUT") return n === 1 ? [503, { error: { code: "memory_unavailable", message: "busy" } }, { "retry-after": "0" }]
      : [200, { path: "/a.md", size: 1, updated_at: "2026-10-06T00:00:00+00:00", created: false, source: SOURCE }];
    return [502, { error: { code: "memory_unavailable", message: "Your memory didn't answer." } }];
  });
  assert.equal((await g.files.put("/a.md", "x")).created, false);
  await assert.rejects(g.files.move("/a.md", "/b.md"), InternalServerError);
  assert.deepEqual(calls.map((c) => c.method), ["PUT", "PUT", "POST"]);
});

test("a key limited to one user is made, listed and revoked on that user's client", async () => {
  const made = { id: 21, name: "Asha's phone", space: "customer_42", key: "gnf_live_" + "l".repeat(43) };
  const { g, calls } = make((c) => {
    if (c.method === "POST") return [201, made];
    if (c.method === "GET") return [200, { keys: [{ ...made, key: null, starts_with: "gnf_live_ll" }] }];
    return [200, { id: 21, space: "customer_42", revoked: true }];
  });
  const mem = g.space("customer_42");
  const key = await mem.keys.create({ name: "Asha's phone", rpm: 60 });
  assert.equal(key.key, made.key);
  assert.equal(calls[0].url.pathname, "/v1/keys");
  assert.equal(calls[0].headers["X-Geniffy-Space"], "customer_42");
  assert.deepEqual(JSON.parse(calls[0].body), { name: "Asha's phone", rpm: 60 });
  assert.deepEqual((await mem.keys.list()).map((k) => [k.id, k.key]), [[21, null]]);
  await mem.keys.revoke(21);
  assert.equal(calls[2].method, "DELETE");
  assert.equal(calls[2].url.pathname, "/v1/keys/21");
  await mem.keys.create();
  assert.deepEqual(JSON.parse(calls[3].body), {});
  await mem.keys.create({ name: "A week", expiresAt: "2026-10-13" });
  assert.deepEqual(JSON.parse(calls[4].body), { name: "A week", expires_at: "2026-10-13" });
  await mem.keys.create({ expiresAt: new Date("2026-10-13T18:00:00Z") });
  assert.equal(JSON.parse(calls[5].body).expires_at, "2026-10-13T18:00:00.000Z");
});

test("profile sections for every user, or one", async () => {
  const { g, calls } = make((c) => c.method === "GET" ? [200, { sections: [{ id: 300, name: "billing", applies_to: "every user" }] }]
    : c.method === "POST" ? [201, { id: 300, name: "billing", applies_to: "every user" }] : [200, { id: 300, deleted: true }]);
  await g.sections.create({ name: "Billing", keywords: ["invoice"] });
  assert.equal(calls[0].headers["X-Geniffy-Space"], undefined, "the plain client: every user");
  assert.deepEqual(JSON.parse(calls[0].body), { name: "Billing", description: "", keywords: ["invoice"], topics: [] });
  await g.space("customer_42").sections.create({ name: "Allergies", topics: ["diet"] });
  assert.equal(calls[1].headers["X-Geniffy-Space"], "customer_42");
  assert.equal((await g.sections.list())[0].name, "billing");
  await g.sections.delete(300);
  assert.equal(calls[3].method, "DELETE");
  assert.equal(calls[3].url.pathname, "/v1/profile/sections/300");
});

test("listing pages through every memory, and asking", async () => {
  const { g } = make((c) => {
    if (c.url.pathname === "/v1/memories") {
      const cursor = Number(c.url.searchParams.get("cursor"));
      return [200, { memories: [{ ...MEM, id: cursor + 1 }, { ...MEM, id: cursor + 2 }], counts: { all: 4 }, total: 4, next: cursor === 0 ? 2 : null }];
    }
    return [200, { question: "Who signs the Lumen renewal?", answer: "Priya Nair.", message: null, memories: [MEM], clash: false }];
  });
  const ids = [];
  for await (const m of g.memories.iterate({ pageSize: 2 })) ids.push(m.id);
  assert.deepEqual(ids, [1, 2, 3, 4]);
  const { answer, memories } = await g.ask("Who signs the Lumen renewal?");
  assert.equal(answer, "Priya Nair.");
  assert.equal(memories[0].source.title, "Call with Priya");
});

test("errors carry the API's own sentence", async () => {
  const replies = [
    [401, { error: { code: "bad_key", message: "This key doesn't work. It may have been revoked." } }],
    [404, { error: { code: "not_found", message: "That memory wasn't found." } }],
    [422, { error: { code: "unreadable", message: "This PDF is a scan with no text in it.", source: { ...SOURCE, status: "failed" } } }],
  ];
  const { g } = make((_, n) => replies[n - 1]);
  await assert.rejects(g.me(), (e) => e instanceof AuthenticationError && /revoked/.test(e.message));
  await assert.rejects(g.memories.get(1), NotFoundError);
  await assert.rejects(g.memories.addFile(new Uint8Array([1]), { filename: "scan.pdf" }),
    (e) => e instanceof UnreadableError && e.source.status === "failed" && e instanceof GeniffyError);
});

test("reads are retried, but a failed add is not sent twice", async () => {
  const { g, calls } = make((c, n) => {
    if (c.method === "GET" && n === 1) return [503, { error: { code: "memory_unavailable", message: "busy" } }, { "retry-after": "0" }];
    if (c.method === "POST") return [502, { error: { code: "memory_unavailable", message: "Your memory didn't answer." } }];
    return [200, { sources: [], total: 0, next: null }];
  });
  assert.equal((await g.sources.list()).total, 0);
  await assert.rejects(g.memories.add("once only"), InternalServerError);
  assert.deepEqual(calls.map((c) => c.method), ["GET", "GET", "POST"]);
});

test("a rate-limited add is retried, and waiting ends when learning does", async () => {
  const { g, calls } = make((c, n) => (n === 1 ? [429, { error: { code: "busy", message: "slow" } }, { "retry-after": "0" }] : [201, { source: SOURCE }]));
  assert.equal((await g.memories.add("hello")).id, SOURCE.id);
  assert.equal(calls.length, 2);
  const stages = ["reading", "learned"];
  const w = make((_, n) => [200, { source: { ...SOURCE, status: stages[Math.min(n - 1, 1)], facts: 6 } }]);
  const src = await w.g.sources.wait(SOURCE.id, { intervalMs: 0 });
  assert.equal(src.status, "learned");
  assert.equal(src.facts, 6);
});

// ── spaces: one of YOUR users ─────────────────────────────────────────────────
test("a bound client carries its space on every call, and a plain one carries none", async () => {
  // The space rides a header, not an argument, so no method can lose it by forgetting to pass it on.
  const { g, calls } = make(() => [200, { name: "Omkar", memory: "personal", space: null }]);
  const mem = g.space("customer_1042");

  assert.equal(g.boundSpace, "");
  assert.equal(mem.boundSpace, "customer_1042");

  await g.me();
  await mem.me();
  await mem.search("renewal");
  await mem.memories.list();

  assert.equal(calls[0].headers["X-Geniffy-Space"], undefined, "a plain client reaches your own memory");
  assert.deepEqual(calls.slice(1).map((c) => c.headers["X-Geniffy-Space"]),
    ["customer_1042", "customer_1042", "customer_1042"], "every call a bound client makes is scoped");
});

test("two bound clients do not share a space, and binding keeps the key", async () => {
  const { g, calls } = make(() => [200, { memories: [], counts: {}, total: 0 }]);
  await g.space("customer_1042").search("x");
  await g.space("customer_1043").search("x");
  assert.deepEqual(calls.map((c) => c.headers["X-Geniffy-Space"]), ["customer_1042", "customer_1043"]);
  assert.deepEqual(calls.map((c) => c.headers.Authorization), [`Bearer ${KEY}`, `Bearer ${KEY}`]);
});

test("a blank space throws, never reading your own memory", async () => {
  // A blank space is what a missing user id looks like by the time it reaches space(): read as no space,
  // that user's words would land in your own memory, with every other user missing an id.
  const { g, calls } = make(() => [200, {}]);
  for (const blank of ["", "   ", "	"]) {
    assert.throws(() => g.space(blank), { name: "TypeError", message: /blank/ });
    await assert.rejects(g.forgetSpace(blank), { name: "TypeError", message: /blank/ });
    assert.throws(() => make(() => [200, {}], { space: blank }), { name: "TypeError", message: /blank/ });
  }
  for (const wrong of [undefined, null, true, 3.5, NaN, ["customer_1042"], {}]) {
    assert.throws(() => g.space(wrong), { name: "TypeError", message: /a string or an integer id/ });
    await assert.rejects(g.forgetSpace(wrong), { name: "TypeError" });
  }
  assert.equal(calls.length, 0, "nothing was asked of the API");

  assert.equal(g.space(1042).boundSpace, "1042", "an integer id is the same user as its digits");
  assert.equal(g.space(" customer_1042 ").boundSpace, "customer_1042");
  for (const none of [undefined, null]) {
    assert.equal(make(() => [200, {}], { space: none }).g.boundSpace, "", "no space in the options is your own memory");
  }
});

test("listing your users, and forgetting one", async () => {
  const rows = [{ space: "customer_1042", sources: 3, memories: 11, last_added_at: "2026-10-04T06:00:00+00:00" }];
  const { g, calls } = make((c) => (c.method === "DELETE" ? [200, { erased: true }] : [200, { spaces: rows, total: 1 }]));
  assert.equal((await g.spaces())[0].memories, 11);
  await g.forgetSpace("customer 1042/../x");
  assert.equal(calls[1].url.pathname, "/v1/spaces/customer%201042%2F..%2Fx", "the name is escaped, never pasted into the path");
});

test("a failed call's error carries the id Geniffy gave it", async () => {
  const { g } = make(() => [404, { error: { code: "not_found", message: "No memory with that id." } },
    { "x-request-id": "e15cf212-341b-4e36-859e-fed587b87eca" }]);
  await assert.rejects(g.memories.get(1), (e) => {
    assert.ok(e instanceof NotFoundError);
    assert.equal(e.requestId, "e15cf212-341b-4e36-859e-fed587b87eca");
    return true;
  });
});

test("waiting asks Geniffy to hold the call, so one call is enough", async () => {
  const { g, calls } = make(() => [200, { source: { ...SOURCE, status: "learned", facts: 6 } }]);
  assert.equal((await g.sources.wait(SOURCE.id)).status, "learned");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get("wait"), "30.0", "held up to 30 seconds, not asked again every two");
  await g.sources.wait(SOURCE.id, { timeoutMs: 3_000 });
  assert.equal(calls[1].url.searchParams.get("wait"), "3.0", "and never past the caller's own deadline");
});

// ── refusals that say what to do next (production contracts, contract 6) ──────
// a .env file is read through process.getBuiltinModule, which Node has from 20.16 and 22.3 (CI also runs Node 18)
test("the key comes from apiKey, then GENIFFY_API_KEY, then a .env file where the program runs",
  { skip: typeof process.getBuiltinModule !== "function" && "this Node reads no .env file" }, async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "geniffy-env-"));
  const was = process.cwd();
  delete process.env.GENIFFY_API_KEY;
  process.chdir(dir);
  try {
    const seen = [];
    const fetch = async (url, init) => { seen.push(init.headers.Authorization); return new Response("{}", { status: 200 }); };
    assert.throws(() => new Geniffy({ fetch }), /a \.env file in the folder you run from/);
    writeFileSync(join(dir, ".env"), 'OTHER=1\nexport GENIFFY_API_KEY="gnf_live_' + "e".repeat(43) + '"  # mine\n');
    await new Geniffy({ fetch, baseURL: "https://api.test" }).me();
    assert.equal(seen.at(-1), "Bearer gnf_live_" + "e".repeat(43), "quotes, export and a comment are what a .env file holds");
    process.env.GENIFFY_API_KEY = `  '${KEY}'\n`;
    await new Geniffy({ fetch, baseURL: "https://api.test" }).me();
    assert.equal(seen.at(-1), `Bearer ${KEY}`, "the environment wins over the file, tidied of its quotes");
    await new Geniffy({ apiKey: "gnf_live_" + "a".repeat(43), fetch, baseURL: "https://api.test" }).me();
    assert.equal(seen.at(-1), "Bearer gnf_live_" + "a".repeat(43), "and apiKey wins over both");
  } finally {
    process.chdir(was);
    delete process.env.GENIFFY_API_KEY;
  }
});

test("the docs' placeholder is refused before any call; an unknown shape of key is the API's to judge", () => {
  const fetch = async () => { throw new Error("no call"); };
  for (const placeholder of ["gnf_live_...", "gnf_live_\u2026", "YOUR_API_KEY", "<your key>", "your-key-here"]) {
    assert.throws(() => new Geniffy({ apiKey: placeholder, fetch }),
      (e) => e instanceof AuthenticationError && /the example from the docs/.test(e.message), placeholder);
  }
  new Geniffy({ apiKey: "gnf_test_" + "k".repeat(43), fetch });
});

test("a space that cannot travel in a header is refused in the API's own words", async () => {
  const { g, calls } = make(() => [200, { name: "Omkar" }]);
  for (const name of ["\u09b0\u09b9\u09bf\u09ae", "caf\u00e9", "a\tb"]) {
    assert.throws(() => g.space(name),
      (e) => e instanceof BadRequestError && e.code === "bad_space" && /rina\.das@example\.com/.test(e.message), name);
  }
  await g.space("rina.das+clinic@example.com").me();
  await g.space("+14155550123").me();
  assert.deepEqual(calls.map((c) => c.headers["X-Geniffy-Space"]), ["rina.das+clinic@example.com", "+14155550123"]);
});

test("a call that never arrived says why, with the system's own code", async () => {
  const fetch = async () => { const e = new TypeError("fetch failed"); e.cause = { code: "ENOTFOUND" }; throw e; };
  const g = new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch, maxRetries: 0 });
  await assert.rejects(g.me(), (e) => e.name === "APIConnectionError" &&
    e.message === "Couldn't reach Geniffy at https://api.test: fetch failed (ENOTFOUND).");
});
