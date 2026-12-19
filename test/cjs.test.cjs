// The CommonJS build: require("geniffy") works in a CommonJS project, on any Node the package supports, and is the
// same client as the ES module one.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

test("require() gets the whole client from the CommonJS build", async () => {
  const pkg = path.join(__dirname, "..");
  const geniffy = require(pkg);                       // resolved through package.json "exports", "require"
  assert.equal(require.resolve(pkg), path.join(pkg, "dist", "cjs", "index.js"));
  assert.equal(typeof geniffy.Geniffy, "function");
  assert.equal(geniffy.VERSION, require(path.join(pkg, "package.json")).version);
  const calls = [];
  const g = new geniffy.Geniffy({ apiKey: "gnf_live_" + "k".repeat(43), baseURL: "https://api.test",
    fetch: async (url, init) => { calls.push(String(url)); return new Response('{"name":"Omkar"}', { status: 200 }); } });
  assert.equal((await g.me()).name, "Omkar");
  assert.deepEqual(calls, ["https://api.test/v1/me"]);
  assert.throws(() => g.space("\u09b0\u09b9\u09bf\u09ae"), (e) => e instanceof geniffy.BadRequestError && e.code === "bad_space");
  const claude = require(path.join(pkg, "dist", "cjs", "claude.js"));
  assert.equal(typeof claude.geniffyMemoryHandlers, "function");
  assert.equal(require.resolve(path.join(pkg, "node_modules", "..", "dist", "cjs", "claude.js")), path.join(pkg, "dist", "cjs", "claude.js"));
});

test("verifyWebhook in the CommonJS build, with Web Crypto global or only in node:crypto as on Node 18", async () => {
  const { verifyWebhook, WebhookSignatureError } = require(path.join(__dirname, ".."));
  const body = '{"id":"evt_1","type":"ping","created_at":"2026-12-19T03:20:00Z","data":{"webhook_id":7}}';
  const t = 1797650400;
  const mac = require("node:crypto").createHmac("sha256", "whsec_x").update(`${t}.${body}`).digest("hex");
  const global = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  for (const hidden of [false, true]) {
    if (hidden) Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    try {
      assert.equal((await verifyWebhook(body, `t=${t},v1=${mac}`, "whsec_x", { now: t })).data.webhook_id, 7);
      await assert.rejects(verifyWebhook(body, `t=${t},v1=${mac}`, "whsec_y", { now: t }), WebhookSignatureError);
    } finally {
      if (hidden) Object.defineProperty(globalThis, "crypto", global);
    }
  }
});
