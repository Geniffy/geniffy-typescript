// Webhooks: made, listed, pinged and deleted through the API, and a delivery checked where it lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Geniffy, AuthenticationError, BadRequestError, WebhookSignatureError, verifyWebhook } from "../dist/index.js";

const KEY = "gnf_live_" + "k".repeat(43);
// The server signs with this exactly (its tests check the same vector), and so does the Python SDK's verify_webhook.
const VECTOR = {
  secret: "whsec_" + "test_0123456789",   // split, as KEY is, so a leak scan never reads it as a real one
  t: 1797650400,
  body: '{"id":"evt_0123456789abcdef01234567","type":"source.learned","created_at":"2026-12-19T03:20:00Z",' +
    '"data":{"space":null,"source":{"id":"src_1","status":"learned"}}}',
  signature: "t=1797650400,v1=335157aae34d06cb3c2201655cf0cb68beff20fbddaca4c11efa174d6cd2424b",
};
const HOOK = { id: 7, url: "https://example.com/geniffy", events: ["source.learned", "source.failed"], description: "",
  created_at: "2026-12-19T03:20:00Z", delivered_at: null, failing_since: null, last_error: null, disabled_at: null };

function api() {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    calls.push({ url: u, method: init.method, body: init.body });
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const at = `${init.method} ${u.pathname}`;
    if (at === "POST /v1/webhooks") {
      const sent = JSON.parse(init.body);
      if (!sent.url.startsWith("https://")) return reply(422, { error: { code: "bad_url", message: "Use an https address." } });
      return reply(201, { ...HOOK, url: sent.url, events: sent.events ?? HOOK.events, description: sent.description ?? "", secret: "whsec_" + "abc" });
    }
    if (at === "GET /v1/webhooks") return reply(200, { webhooks: [HOOK] });
    if (at === "DELETE /v1/webhooks/7") return reply(200, { id: 7, deleted: true });
    if (at === "POST /v1/webhooks/7/test") return reply(200, { id: "evt_1", delivered: true, status: 204, error: null, ms: 80 });
    if (at === "GET /v1/webhooks/7/deliveries") {
      return reply(200, { deliveries: [{ id: "evt_2", event: "source.failed", source_id: "src_9", space: "customer_1042",
        created_at: "2026-12-19T03:21:00Z", attempts: 2, status: 503, error: "Answered 503.", ms: 30, delivered_at: null,
        gave_up_at: null, next_at: "2026-12-19T03:26:00Z" }] });
    }
    return reply(404, { error: { code: "not_found", message: "No webhook of yours has that id." } });
  };
  return { g: new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch }), calls };
}

test("a webhook is made, listed, pinged and deleted, with its secret shown once", async () => {
  const { g, calls } = api();
  const hook = await g.webhooks.create("https://example.com/geniffy", { events: "source.learned", description: "Pipeline" });
  assert.equal(hook.secret, "whsec_abc");
  assert.deepEqual(hook.events, ["source.learned"]);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { url: "https://example.com/geniffy", events: ["source.learned"], description: "Pipeline" });
  await g.webhooks.create("https://example.com/both");
  assert.deepEqual(JSON.parse(calls.at(-1).body), { url: "https://example.com/both" }, "both events unless told");
  const [listed] = await g.webhooks.list();
  assert.equal(listed.id, 7);
  assert.equal(listed.secret, undefined);
  assert.deepEqual(await g.webhooks.test(7), { id: "evt_1", delivered: true, status: 204, error: null, ms: 80 });
  const [d] = await g.webhooks.deliveries(7, { limit: 5 });
  assert.deepEqual([d.event, d.attempts, d.status, d.space], ["source.failed", 2, 503, "customer_1042"]);
  assert.equal(calls.at(-1).url.searchParams.get("limit"), "5");
  assert.equal(await g.webhooks.delete(7), undefined);
  assert.equal(calls.at(-1).method, "DELETE");
  await assert.rejects(g.webhooks.create("http://example.com/geniffy"), (e) => e instanceof BadRequestError && e.code === "bad_url");
  assert.equal(calls.filter((c) => c.method === "POST" && c.url.pathname === "/v1/webhooks").length, 3,
    "making a webhook is never sent twice by a retry");
});

test("a key limited to one user is told why it reaches no webhooks", async () => {
  const fetch = async () => new Response(JSON.stringify({ error: { code: "out_of_scope",
    message: "A key limited to one user can't see or make webhooks: they tell about every space of your account." } }), { status: 403 });
  const g = new Geniffy({ apiKey: KEY, baseURL: "https://api.test", fetch });
  await assert.rejects(g.webhooks.list(), (e) => e instanceof AuthenticationError && e.code === "out_of_scope" && /every space/.test(e.message));
});

test("a delivery signed by Geniffy is read, from a string, a Buffer, a Uint8Array or an ArrayBuffer", async () => {
  const at = { now: VECTOR.t + 30 };
  const event = await verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, at);
  assert.deepEqual([event.id, event.type, event.created_at, event.data.space], ["evt_0123456789abcdef01234567", "source.learned", "2026-12-19T03:20:00Z", null]);
  assert.deepEqual(event.data.source, { id: "src_1", status: "learned" });
  const bytes = new TextEncoder().encode(VECTOR.body);
  for (const body of [Buffer.from(VECTOR.body), bytes, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)]) {
    assert.equal((await verifyWebhook(body, VECTOR.signature, VECTOR.secret, at)).id, event.id);
  }
  assert.equal((await verifyWebhook(VECTOR.body, VECTOR.signature, `  ${VECTOR.secret}\n`, at)).id, event.id, "a secret read from a file with its newline");
  const both = `t=${VECTOR.t},v1=${"0".repeat(64)},${VECTOR.signature.split(",")[1]}`;
  assert.equal((await verifyWebhook(VECTOR.body, both, VECTOR.secret, at)).type, "source.learned", "any one v1 that matches will do");
  assert.equal((await verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, { tolerance: 0 })).id, event.id, "0: no time check");
});

test("a delivery Geniffy did not sign with this secret is refused", async () => {
  const cases = [
    [VECTOR.body, VECTOR.signature, "whsec_someone_else", /doesn't match/],
    [VECTOR.body.replace("learned", "failed"), VECTOR.signature, VECTOR.secret, /doesn't match/],
    [JSON.stringify(JSON.parse(VECTOR.body), null, 2), VECTOR.signature, VECTOR.secret, /doesn't match/],
    [VECTOR.body, undefined, VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, null, VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, "", VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, "v1=" + "a".repeat(64), VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, `t=${VECTOR.t}`, VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, `t=1e9,v1=${"a".repeat(64)}`, VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, `t=${VECTOR.t},v1=zz`, VECTOR.secret, /No Geniffy-Signature/],
    [VECTOR.body, VECTOR.signature, "", /No secret/],
  ];
  for (const [body, signature, secret, said] of cases) {
    await assert.rejects(verifyWebhook(body, signature, secret, { now: VECTOR.t }),
      (e) => e instanceof WebhookSignatureError && said.test(e.message), `${String(signature)} / ${secret}`);
  }
});

test("an old delivery sent again is refused after five minutes", async () => {
  await verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, { now: VECTOR.t + 299 });
  await assert.rejects(verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, { now: VECTOR.t + 301 }), /300 seconds ago/);
  await assert.rejects(verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, { now: VECTOR.t - 400 }), /clock/);
  await assert.rejects(verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, { now: VECTOR.t + 61, tolerance: 60 }), /60 seconds ago/);
});

test("a signed body that is not an event is refused", async () => {
  const { createHmac } = await import("node:crypto");
  for (const body of ["not json", "[1, 2]", '{"id": "evt_1"}']) {
    const mac = createHmac("sha256", "whsec_x").update(`${VECTOR.t}.${body}`).digest("hex");
    await assert.rejects(verifyWebhook(body, `t=${VECTOR.t},v1=${mac}`, "whsec_x", { now: VECTOR.t }), /JSON|event/);
  }
});

test("on a Node without a global Web Crypto (18), node:crypto's is used", async () => {
  const global = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
  try {
    assert.equal((await verifyWebhook(VECTOR.body, VECTOR.signature, VECTOR.secret, { now: VECTOR.t })).type, "source.learned");
  } finally {
    Object.defineProperty(globalThis, "crypto", global);
  }
});
