// 0.5.0: the EU region by name, and searchFull with the lessons, stories and promises beside the memories.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Geniffy, REGIONS } from "../dist/index.js";

const KEY = "gnf_live_" + "k".repeat(43);
const FOUND = { memories: [{ id: 1, text: "Asha pays on Monday.", kind: "plan", status: "current" }], counts: { plan: 1 },
                total: 1, next: null, lessons: [{ id: 3, statement: "Use port 6543 through the pooler" }],
                episodes: [{ id: 5, title: "Payment moved" }], intentions: [{ id: 7, what: "Call Asha on Monday", status: "open" }] };

function make() {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : {}, space: new Headers(init.headers).get("x-geniffy-space") });
    return new Response(JSON.stringify(FOUND), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { calls, fetch };
}

test("the EU region by name, kept by a bound space", async () => {
  delete process.env.GENIFFY_BASE_URL;
  delete process.env.GENIFFY_REGION;
  const { calls, fetch } = make();
  await new Geniffy({ apiKey: KEY, region: "eu", fetch }).space("caller_1").search("payment");
  assert.ok(calls[0].url.startsWith("https://eu.api.geniffy.com/v1/search"));
  assert.equal(calls[0].space, "caller_1");
  assert.equal(REGIONS.in, "https://api.geniffy.com");
});

test("the region from the environment; baseURL wins", async () => {
  delete process.env.GENIFFY_BASE_URL;
  process.env.GENIFFY_REGION = "EU";
  const { calls, fetch } = make();
  await new Geniffy({ apiKey: KEY, fetch }).search("x");
  assert.ok(calls[0].url.startsWith("https://eu.api.geniffy.com/"));
  await new Geniffy({ apiKey: KEY, baseURL: "http://localhost:8000", fetch }).search("x");
  assert.ok(calls[1].url.startsWith("http://localhost:8000/"));
  delete process.env.GENIFFY_REGION;
});

test("an unknown region is refused, naming the setting it came from", () => {
  assert.throws(() => new Geniffy({ apiKey: KEY, region: "us" }), { name: "TypeError", message: /^region is one of/ });
  try {
    process.env.GENIFFY_REGION = "us";
    assert.throws(() => new Geniffy({ apiKey: KEY }), { name: "TypeError", message: /^GENIFFY_REGION is one of/ });
  } finally {
    delete process.env.GENIFFY_REGION;
  }
});

// A GENIFFY_BASE_URL left over in an environment must not carry one region's data to the other, under a key that works
// only in its own: with a region named, another region's address is refused, naming both settings. A local or test
// address still wins, and a named region is checked even then.
test("a region is checked beside a base URL, and another region's address is refused", async () => {
  const { calls, fetch } = make();
  try {
    delete process.env.GENIFFY_REGION;
    process.env.GENIFFY_BASE_URL = "https://api.geniffy.com";
    assert.throws(() => new Geniffy({ apiKey: KEY, region: "eu", fetch }),
                  /region is 'eu', but GENIFFY_BASE_URL is the address of region 'in' \(https:\/\/api\.geniffy\.com\)\. Keep one/);
    assert.throws(() => new Geniffy({ apiKey: KEY, region: "zz", fetch }), /region is one of/, "checked beside a base URL");
    process.env.GENIFFY_REGION = "eu";
    assert.throws(() => new Geniffy({ apiKey: KEY, fetch }),
                  /GENIFFY_REGION is 'eu', but GENIFFY_BASE_URL is the address of region 'in'/);
    assert.throws(() => new Geniffy({ apiKey: KEY, baseURL: "https://API.geniffy.com/", fetch }),
                  /GENIFFY_REGION is 'eu', but baseURL is the address of region 'in'/);
    await new Geniffy({ apiKey: KEY, region: "in", baseURL: "https://api.geniffy.com", fetch }).search("x");
    process.env.GENIFFY_BASE_URL = "http://127.0.0.1:8791";
    await new Geniffy({ apiKey: KEY, region: "eu", fetch }).space("caller_1").search("x");
    assert.deepEqual(calls.map((c) => new URL(c.url).origin), ["https://api.geniffy.com", "http://127.0.0.1:8791"]);
  } finally {
    delete process.env.GENIFFY_REGION;
    delete process.env.GENIFFY_BASE_URL;
  }
});

test("a blank region or base URL counts as not set, as docker compose passes an unset variable", async () => {
  const { calls, fetch } = make();
  const origin = async (opts = {}) => {
    await new Geniffy({ apiKey: KEY, fetch, ...opts }).search("x");
    return new URL(calls.at(-1).url).origin;
  };
  try {
    delete process.env.GENIFFY_BASE_URL;
    process.env.GENIFFY_REGION = "";
    assert.equal(await origin(), "https://api.geniffy.com");
    assert.equal(await origin({ region: "" }), "https://api.geniffy.com");
    process.env.GENIFFY_REGION = "  ";
    assert.equal(await origin(), "https://api.geniffy.com");
    process.env.GENIFFY_REGION = "eu";
    assert.equal(await origin({ region: " " }), "https://eu.api.geniffy.com", "a blank option falls to the variable");
    assert.equal(await origin({ region: "in" }), "https://api.geniffy.com", "a region named wins over the variable");
    process.env.GENIFFY_BASE_URL = "";
    assert.equal(await origin(), "https://eu.api.geniffy.com", "a blank base URL falls to the region");
    assert.equal(await origin({ baseURL: " " }), "https://eu.api.geniffy.com");
    process.env.GENIFFY_BASE_URL = " http://localhost:8000/ ";
    assert.equal(await origin(), "http://localhost:8000");
    delete process.env.GENIFFY_BASE_URL;
    process.env.GENIFFY_REGION = "us";
    assert.throws(() => new Geniffy({ apiKey: KEY, fetch }), /GENIFFY_REGION is one of/, "a wrong name is still refused");
  } finally {
    delete process.env.GENIFFY_REGION;
    delete process.env.GENIFFY_BASE_URL;
  }
});

test("searchFull brings lessons, stories and promises; search is unchanged", async () => {
  const { calls, fetch } = make();
  const g = new Geniffy({ apiKey: KEY, fetch });
  const out = await g.searchFull("payment", { limit: 5 });
  assert.equal(out.memories[0].text, "Asha pays on Monday.");
  assert.equal(out.lessons[0].statement, "Use port 6543 through the pooler");
  assert.equal(out.intentions[0].what, "Call Asha on Monday");
  assert.deepEqual(calls[0].body, { q: "payment", limit: 5 });
  assert.deepEqual((await g.search("payment")).map((m) => m.text), ["Asha pays on Monday."]);
  assert.deepEqual(out.saved, [], "an API from before 0.8.0 sends no saved text");
});

test("searchFull brings saved text found by its own words, from the moment it is saved", async () => {
  const said = { text: "Rahim owes 450 taka, to pay next Monday.", status: "saved",
                 source: { id: "src_1", kind: "note", title: "Rahim owes 450 taka, to pay next Monday." } };
  const fetch = async () => new Response(JSON.stringify({ ...FOUND, memories: [], counts: {}, total: 0, saved: [said] }),
                                         { status: 200, headers: { "content-type": "application/json" } });
  const out = await new Geniffy({ apiKey: KEY, fetch }).searchFull("What does Rahim owe?");
  assert.deepEqual(out.memories, []);
  assert.deepEqual(out.saved, [said]);
});

test("the typings that ship give SearchFull its own doc and leave MemoryHealth its", async () => {
  const dts = await readFile(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  // the doc comment right above a declaration: what an editor shows on hover
  const doc = (name) => dts.match(new RegExp(`/\\*\\*((?:(?!\\*/)[\\s\\S])*)\\*/\\s*export interface ${name} `))?.[1];
  assert.match(doc("SearchFull"), /What searchFull\(\) found/);
  assert.match(doc("MemoryHealth"), /How well the memory answers about its own work/);
});

// A published version's typings never change. Until the EU region is switched on their docs describe no region in
// words, and they promise no more than is true: memory is stored in its region, while the models that read it may run
// elsewhere.
test("the typings that ship say where memory is stored, and their docs describe no region", async () => {
  const dts = await readFile(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  assert.match(dts, /\/\*\* Each region's address, by name\. An account's memory is stored in the region it was made in/);
  assert.match(dts, /The region your account was made in; leave it out\./);
  assert.doesNotMatch(dts, /never leaves|India|Frankfurt|\bEU\b/);
});
