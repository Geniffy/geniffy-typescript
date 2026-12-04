// Skills from TypeScript: the list, the match at the moment an error appears (a long error sent as its first and last
// lines, then the command), the check against the code and the outcome, each asking for exactly what the API takes,
// on a bound space too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Geniffy } from "../dist/index.js";

const KEY = "gnf_live_" + "k".repeat(43);
const CARD = "Skill: Generate the routes before running tests\nUse it when: npm test fails with ERR_MODULE_NOT_FOUND on " +
             "src/generated/routes.js\nSteps:\n1. run npm run routes\n2. run npm test\nHow to check: npm test passes";
const SKILL = { id: 4, project: "routes", statement: "Generate the routes before running tests", steps: ["run npm run routes"],
                mentions: { errors: ["ERR_MODULE_NOT_FOUND"], files: [], commands: ["npm run routes"], symbols: [] },
                uses: 2, helped: 1, failed: 0, review: "live", card: CARD };

function make() {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body,
                 space: new Headers(init.headers).get("x-geniffy-space") });
    const reply = (status, b) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (u.pathname === "/v1/skills") return reply(200, { skills: [SKILL] });
    if (u.pathname === "/v1/skills/match") return reply(200, { skills: body.text.includes("ERR_MODULE_NOT_FOUND") ? [SKILL] : [] });
    if (u.pathname === "/v1/skills/4/check") return reply(200, { id: 4, status: "current", review: body.ok ? "live" : "parked", missing: body.missing });
    if (u.pathname === "/v1/skills/report") return reply(200, { month: u.searchParams.get("month") ?? "2026-12", learned: 3, handed: 12, helped: 9,
                                                                 failed: 2, parked: 1, restored: 0, retired: 1, live_now: 2, parked_now: 0, top: [{ id: 4, helped: 6 }] });
    if (u.pathname === "/v1/skills/retired") return reply(200, { skills: [{ ...SKILL, retired_by: "person", retired_at: "2026-12-04T10:00:00Z", missing: [] }] });
    if (u.pathname === "/v1/skills/4/review") return reply(200, { id: 4, status: body.action === "retire" ? "ended" : "current", review: "live" });
    if (u.pathname === "/v1/skills/4/outcome") return reply(200, { id: 4, status: "current", helped: body.helped ? 2 : 1, failed: body.helped ? 0 : 1 });
    return reply(404, { error: { code: "not_found", message: "No such thing." } });
  };
  return { g: new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch }), calls };
}

test("skills ask for what the API takes", async () => {
  const { g, calls } = make();
  assert.equal((await g.skills.list({ project: "routes" }))[0].card, CARD);
  assert.deepEqual(calls.at(-1).query, { project: "routes", limit: "50" });
  const found = await g.skills.match("Error [ERR_MODULE_NOT_FOUND]: Cannot find module src/generated/routes.js",
                                     { command: "npm test", project: "routes" });
  assert.equal(found[0].id, 4);
  assert.deepEqual(calls.at(-1).body, { text: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module src/generated/routes.js\n$ npm test",
                                         k: 3, project: "routes" });
  assert.deepEqual(await g.skills.match("docker: permission denied"), [], "an unrelated error brings nothing");
  assert.equal((await g.skills.check(4, { ok: false, missing: ["src/generated/routes.js"] })).review, "parked");
  assert.deepEqual(calls.at(-1).body, { ok: false, missing: ["src/generated/routes.js"] });
  assert.equal((await g.skills.outcome(4, { helped: true })).helped, 2);
  assert.deepEqual(calls.at(-1).body, { helped: true });
  await g.space("customer_1042").skills.list();
  assert.equal(calls.at(-1).space, "customer_1042", "a bound client reads its user's own");
});

test("a long error is sent as its first and last lines, where a traceback says what went wrong", async () => {
  const { g, calls } = make();
  const tb = ["Traceback (most recent call last):", ...Array.from({ length: 40 }, (_, i) => `  File "app.py", line ${i}`),
              "ModuleNotFoundError: No module named 'ledger.fields'"];
  await g.skills.match(tb.join("\n"), { command: "python -m pytest -q", limit: 20 });
  const { text, k } = calls.at(-1).body;
  assert.ok(text.startsWith("Traceback (most recent call last):"));
  assert.ok(text.includes("\n...\n") && text.includes("No module named 'ledger.fields'"));
  assert.ok(text.endsWith("\n$ python -m pytest -q"));
  assert.equal(k, 10, "at most ten come back");
  await assert.rejects(g.skills.match("  \n "), TypeError);
});

test("the month's report, the retired skills and a person's word", async () => {
  const { g, calls } = make();
  const out = await g.skills.report({ month: "2026-11", project: "routes" });
  assert.equal(out.helped, 9);
  assert.deepEqual(calls.at(-1).query, { month: "2026-11", project: "routes" });
  assert.equal((await g.skills.report()).month, "2026-12");
  assert.deepEqual(calls.at(-1).query, {});
  assert.equal((await g.skills.retired())[0].retired_by, "person");
  assert.equal((await g.skills.retire(4)).status, "ended");
  assert.deepEqual(calls.at(-1).body, { action: "retire" });
  assert.equal((await g.skills.restore(4)).status, "current");
  assert.deepEqual(calls.at(-1).body, { action: "restore" });
});
