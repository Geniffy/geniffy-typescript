# Geniffy for TypeScript and JavaScript

[![CI](https://github.com/Geniffy/geniffy-typescript/actions/workflows/ci.yml/badge.svg)](https://github.com/Geniffy/geniffy-typescript/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/geniffy)](https://www.npmjs.com/package/geniffy) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Docs](https://img.shields.io/badge/docs-docs.geniffy.com-1A1814)](https://docs.geniffy.com/sdks/typescript)

The official TypeScript and JavaScript SDK for Geniffy, the memory infrastructure for AI applications
and agents. Write what each of your users tells you, and put what is known about them in front of your
model, with where every line came from. When nothing is known, it says so instead of guessing. No
dependencies: it uses the platform's `fetch` (Node 18+, Deno, Bun, edge runtimes).

```bash
npm install geniffy
```

Make a key in the Geniffy app under **API keys** and set it as `GENIFFY_API_KEY`.

```ts
import { Geniffy } from "geniffy";

const client = new Geniffy();                  // reads GENIFFY_API_KEY
const mem = client.space("customer_1042");     // one of your users; nothing else can read it

const source = await mem.memories.add("Priya Nair signs the Lumen renewal, and it comes up in March.");
await mem.sources.wait(source.id);             // learning usually takes a few seconds

const context = await mem.context("Who signs the Lumen renewal?");
const prompt = `${context}\n\nUser: Who signs the Lumen renewal?`;
```

`context()` returns the memories that bear on the question, one per line, each with where it came from.
Ask about something that was never stored and it returns one sentence, `There is nothing stored about
this yet. Say so rather than guessing.`, never an empty string: a model reads silence as permission to
invent.

## Recall: fast reads every turn, a checked answer when it matters

```ts
await mem.briefing({ cue: userMessage });             // what this moment needs, for your system prompt; read, not
                                                      // generated: a fraction of a second, fit for every turn
await mem.search("renewal", { limit: 5 });            // the memories, ranked, fast
await mem.searchFull("port 6543");                    // the same, with the lessons, stories and open promises
await mem.ask("Who signs the renewal?");              // { answer, memories }, or answer: null and a message
await mem.context("Who signs the renewal?");          // the memories an answer stands on, as a prompt block
```

`briefing()` and `search()` read: nothing is generated, so they are fast enough for every turn, voice calls included.
`ask()` and `context()` have a model judge whether anything bears on the question, which takes a couple of seconds
and never invents: use them when an answer must be checked, not on every turn of a call. `search()` ranks and does
not judge: it returns its best matches for any question at all.

## Agents: open with the briefing, save every turn

An agent, or any chat that runs over many turns, does two things: it opens each session with the briefing, and it
saves every turn as it goes.

```ts
const system = await mem.briefing({ project: "checkout", cue: task });   // where things stand, what is due, the
                                                                         // rules that apply, what happened, then
                                                                         // the memories, each dated
const run = mem.session(runId, { title: "Refund agent" });
// ...
await run.save(messages);                                                // after every turn: only what is new is sent
```

`briefing()` is written to go straight into a system prompt. `briefingFull()` has its parts, and each part can be
read on its own: `now()` (where each project stands), `episodes()`, `lessons()` and `intentions()`;
`setIntention(id, "done")` marks a promise kept, and `memoryHealth()` says how well the memory answers about its
own work.

A session's turns go into one memory for the whole session, tool calls and what came back included, in the shapes
OpenAI, Anthropic, the Vercel AI SDK, Gemini and LangChain hold them. `save()` sends only the messages after the
last one it sent, 500 at a time, so a session of any length is never sent twice; if your agent rewrites its
history, what it holds now is saved again rather than lost. Sending the new turns yourself instead:
`mem.memories.add({ messages: newTurns, session: runId })`.

## One line: wrap your model client

Hand `wrap()` your Anthropic or OpenAI client and use what comes back the same way. Before each reply the user's
briefing goes in the system prompt, after your own. After the final answer the run is saved, tool calls included.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { Geniffy } from "geniffy";

const client = new Geniffy();
const claude = client.space(user.id).wrap(new Anthropic(), { session: chat.id });

const reply = await claude.messages.create({ model: "claude-opus-5-5", max_tokens: 1024, messages });
```

```ts
const gpt = client.space(user.id).wrap(new OpenAI(), { session: chat.id });

await gpt.chat.completions.create({ model: "gpt-5.5", messages });
await gpt.responses.create({ model: "gpt-5.5", input: "What did I say about refunds?" });
```

- **Memory is on** `messages.create`, `chat.completions.create` and `responses.create`, with `stream: true` too, and
  a stream handed on with `toReadableStream()` is saved as well. The rest of the client is its own. The `stream()`
  helpers start the model before Geniffy can be read, so they are refused rather than quietly left without memory.
- **`session`** is the conversation, your chat's id. The history you send with every call is not saved again. Without
  it, each run is a memory of its own.
- **A run with tools** asks Geniffy once and saves once, when the final answer comes.
- **If Geniffy can't be reached**, the reply goes on without memory, and `onError` hears about it.
- **A cached system prompt** stays cached: the memory goes after your blocks.
- `project: "billing"` keeps the briefing to one project and labels what is saved. `remember: false` only reads, and
  `briefing: false` only saves.
- A client with no space is refused, since every user of your app would land in your own memory. For your own memory,
  pass `{ ownMemory: true }`.

Building on the Vercel AI SDK? `geniffy-ai-sdk` does this for any model the AI SDK supports.

## Skills: what worked, at the moment it is needed

An agent that saves its runs, tool calls and results included (`session().save()` or `wrap()`), gets skills: a fix a
run proved, kept with its steps, how to check it and the line that proved it. When one of your agent's tools fails, ask
for the skills that bear on that error and put their cards into its next prompt:

```ts
const found = await mem.skills.match(error, { command, project: "checkout" });   // [] when nothing fits
const hint = found.map((s) => s.card).join("\n\n");
// ...
await mem.skills.outcome(found[0].id, { helped: true });   // or false when the same error came back
```

- **The error's own words decide**, so the same error seen again brings its fix and an unrelated one brings nothing.
  Read, not written by a model, so it is fast enough for every failed call. Leave secrets out of what you send.
- **Skills keep score.** `helped` and `failed` are counted on each one, and a skill that fails three times without ever
  helping retires.
- `skills.list({ project })` lists them; `skills.check(id, { ok: false, missing })` parks one whose files or names are
  gone. The coding-agent add-ons (Claude Code, Cursor, Codex, OpenCode) do all of this by themselves.

## When something changes

Memory stays current by itself. `changes()` says what ended, was replaced, was done or moved after a cursor, so an agent
that holds a briefing through a long run hears about it:

```ts
const held = await mem.briefingFull({ cue: task });
// ...
const news = await mem.changes({ since: held.cursor ?? 0 });   // { changes, cursor, more }
```

Set where a user is once, and "tomorrow" and "the end of the month" read on their clock:

```ts
await mem.setTimezone("Europe/Berlin");                        // or an offset, "+05:30"; { dateOrder: "MDY" } for 11/12 as November
await mem.memories.add({ text: "Call me tomorrow", timezone: "America/Los_Angeles" });   // or for one save
```

`said_at` on a memory is when it was said, and `date` is the day it is about.

## Spaces: one memory per user

A space is your own name for one of your users. Bind a client to it and every call stays inside it.
A space exists from the first time you write to it; there is nothing to create.

```ts
const mem = client.space(`user_${user.id}`);          // per request
await client.memories.add("...");                     // no space: your own memory, the one the Geniffy app shows
await client.spaces();                                // which spaces hold anything, most recently written first
await client.space("user_8841").export();             // everything held for that user, as their own copy
await client.forgetSpace("user_8841");                // everything held for that user, gone, when they ask
```

To let a user's own app or device reach their memory, and nothing else, give it a key limited to them:

```ts
const key = await client.space(`user_${user.id}`).keys.create({ name: "Asha's phone" });   // key.key is shown once
await client.space(`user_${user.id}`).keys.revoke(key.id);
```

Group your users' profiles your way with sections: `client.sections.create({ name: "billing", keywords: ["invoice"] })`
for every user, or on `client.space(id)` for one.

## Add

```ts
await mem.memories.add({ text: "Pilots run for 6 weeks.", title: "GTM plan" });
await mem.memories.add({ url: "https://example.com" });        // a web page, read once
await mem.memories.add({ messages: chatHistory });                  // a conversation, as your framework holds it
await mem.memories.add({ text: "We moved the launch to March.", saidAt: "2026-09-12" }); // dated by when it was said
await mem.memories.addFile(fileOrBlob, { filename: "Pricing.pdf" }); // PDF, .docx, .pptx, .xlsx or text
await mem.memories.addMany([{ text: "..." }, { url: "https://..." }]);
```

A file or page that can't be read rejects with `UnreadableError`; `error.source` is the row it left, with the reason.

Syncing your own records? Give each its id. Sent again under the same `externalId`, the source is updated
rather than added twice: only what changed is learned, and what was removed is taken back.

```ts
await mem.memories.add({ text: ticket.body, title: ticket.subject, externalId: `ticket-${ticket.id}` });
await mem.sources.get({ externalId: `ticket-${ticket.id}` });
await mem.sources.delete({ externalId: `ticket-${ticket.id}` });   // when the ticket is deleted in your app
```

Label what you add with your own name/value pairs, then keep any read to them. Every name must match, and a
list of values is any one of them.

```ts
await mem.memories.add({ text: email.body, title: email.subject, labels: { channel: "email", account: "lumen" } });
await mem.context("When does the renewal come up?", { labels: { account: "lumen" } });
await mem.search("pricing", { labels: { channel: ["email", "chat"] } });
await mem.memories.list({ labels: { account: "lumen" } });
await mem.sources.deleteLabelled({ channel: "email" });                   // the user disconnected it: all it brought goes
await mem.sources.deleteLabelled({ channel: "email" }, { keep: seen });   // the end of a full sync: all but what is still there
```

To keep a whole data source in step, such as a user's Gmail, Drive or Notion, see
[Sync a data source](https://docs.geniffy.com/add-memories/sync-a-data-source).

## Told when learning ends

`sources.wait(id)` waits for one source. To hear about every one without waiting, give Geniffy an address of yours:

```ts
const hook = await client.webhooks.create("https://example.com/geniffy");   // source.learned and source.failed
hook.secret;                                                                // shown this once: keep it like a key
```

Each delivery is a POST of JSON, signed with that secret. Check it first, with the body exactly as it arrived:

```ts
import { verifyWebhook } from "geniffy";

app.post("/geniffy", express.raw({ type: "application/json" }), async (req, res) => {
  const event = await verifyWebhook(req.body, req.get("Geniffy-Signature"), process.env.GENIFFY_WEBHOOK_SECRET!);
  if (event.type === "source.learned") refresh(event.data.space, event.data.source);
  res.sendStatus(204);
});
```

In a Next.js route handler or on another runtime, pass `await request.text()`. A signature that doesn't match, or one
more than 5 minutes old, rejects with `WebhookSignatureError`: answer 400. An address that doesn't answer 2xx is tried
5 more times, over about 9 hours. `webhooks.deliveries(hook.id)` says how each went, and `webhooks.test(hook.id)` sends
a ping.
Webhooks are your account's, so a key limited to one user can't make them.

## Read and correct

```ts
const page = await mem.memories.list({ kind: "people" }); // all, people, plan, pref or detail; newest first
for await (const m of mem.memories.iterate()) { /* every memory */ }
const { memory, history } = await mem.memories.get(42);  // memory.quote is the sentence it came from
await mem.memories.delete(42);                           // forget it for good
await mem.profile("Priya Nair");                         // what is lastingly true about someone, and what is going on now
await mem.brief("Priya Nair");                           // what to read before talking to them
await mem.sources.list();
await mem.sources.delete(source.id);                     // a source, and what only it taught
```

`sources.text(id)` gives a saved prompt, rule or document back word for word and whole, not the facts learned from
it. `sources.text({ externalId: "doc-1" })` finds it by your own id. `sources.learnAgain(id)` reads one again, for a
source read before the reader improved or one that failed: what only it taught is taken back and learned anew, and what
you struck or forgot stays that way.

`graph()` is who and what the memory holds and how they connect. `graph({ history: true })` adds the lines that ended.
Each of `(await graph()).possible_duplicates` names two nodes that may be one: `resolveDuplicate(pair.id, { same: true })`
merges them and `undoMerge(mergeId)` takes that back, while `{ same: false }` keeps them apart for good.

## Files, and Claude's memory tool

Keep files by path with their text exactly as written, whitespace and line endings included. Geniffy also learns
from each one like a note titled by its path, so `context()` and `ask()` recall what it says: a replace learns only
what changed, and deleting a file takes back what only it taught.

```ts
await mem.files.put("/notes/plan.md", "# Plan\n- Pilots run for 6 weeks.\n");  // creates or replaces it
const { text } = await mem.files.get("/notes/plan.md");                        // exactly as it was put
await mem.files.list({ prefix: "/notes/" });                                    // by path, without the text
await mem.files.move("/notes", "/archive/notes");                               // a file, or a folder and all in it
await mem.files.delete("/archive/notes/plan.md");
await mem.files.deletePrefix("/archive/");                                      // everything in that folder
```

That makes Geniffy the storage for Claude's memory tool, which keeps Claude's own notes as files under `/memories`.
With `geniffy/claude` those files live in that user's memory: each comes back to Claude exactly as it wrote it, and
what Claude wrote is recalled by `context()` and `ask()` like anything else the user told you.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { betaMemoryTool } from "@anthropic-ai/sdk/helpers/beta/memory";
import { geniffyMemoryHandlers } from "geniffy/claude";

const message = await new Anthropic().beta.messages.toolRunner({
  model: "claude-opus-5-5",
  max_tokens: 16000,
  tools: [betaMemoryTool(geniffyMemoryHandlers(client.space(`user_${user.id}`)))],
  messages: [{ role: "user", content: "Remember that I prefer email follow-ups." }],
});
```

Every command answers with the sentences Anthropic's memory tool documentation gives, a path outside `/memories` is
refused, and every file carries the labels `{ channel: "claude-memory" }`: `{ labels: LABELS }` keeps a read to what
Claude wrote, and `clearAllMemory(mem)` deletes it all (both from `geniffy/claude`). The tool runner runs the tool
calls of one reply at the same time, so the handlers take them one after another: two edits to one file both land.
`geniffy/claude` needs `@anthropic-ai/sdk` 0.72 or later, an optional peer dependency; `geniffy` itself still has none.

## This month's use

```ts
await client.usage();   // tokens learned and waiting, answers, what the plan includes, extra learning, when it resets
```

Saving, briefings, search and recall are free. Past your plan, a source comes back with status `"waiting"`: kept,
found by search, and learned next month or at once with extra learning on. Only at the fair-use limit does adding
throw `UsageLimitError`.

## Errors, retries and request ids

Every error carries the API's own sentence: `AuthenticationError` (a wrong or revoked key),
`NotFoundError`, `BadRequestError`, `UnreadableError`, `RateLimitError`, `UsageLimitError` (this month's use is
up; not retried), `InternalServerError`, `APIConnectionError`; all extend `GeniffyError`. Reads, and putting a file (the same text twice is the same
file), are retried twice on network errors, 408, 429 and 5xx; adding is retried only on 429, so a retry never
saves a note twice. Pass `{ maxRetries, timeout }` to the constructor to change that.

Every response carries an `X-Request-ID`, and every error carries it as `error.requestId`. Paste it into
**Requests** in the Geniffy app to see that exact call: what was asked, what came back, and how long it took.

A key reaches its owner's memory and every space beneath it. Keep it on your server: anyone with it can
read that memory. Docs: https://docs.geniffy.com
