# Changelog

## 0.9.0

- `webhooks`: told the moment learning ends, instead of waiting on it. `client.webhooks.create(url, { events,
  description })` makes one, an https address on a public host, for `"source.learned"`, `"source.failed"` or both (the
  default), with its `secret` shown this once; `list()`, `test(id)` (a ping, sent now), `deliveries(id, { limit })` and
  `delete(id)` too.
- `await verifyWebhook(body, signature, secret)`, where a delivery lands: checks its `Geniffy-Signature` header and
  returns the event (`event.type`, `event.data.source`, `event.data.space`), or rejects with `WebhookSignatureError`
  for a signature that doesn't match or is more than 5 minutes old. Web Crypto, so it runs on Node, Deno, Bun and
  edge runtimes alike.
- `profile()` is typed: each item of `lasting` and `current` is a `Trait` (`statement`, `topic`, `bucket`, `since`,
  `clash` and the rest), and `grouped` lists memory ids, so `trait.statement` compiles as the docs show it.

## 0.8.0

- `client.space("customer_1042").setPerson("Rina Das", { about: "..." })` says who one of your users is, and
  `person()` reads it back. What is said of them by name, or by "the user", is then theirs: a doctor's note about a
  patient in the patient's own space is kept, while a third party's private details are still held back. Naming
  someone later keeps what was held back about them; the answer says how many (`released`).
- `require("geniffy")` works as well as `import`: the package ships CommonJS beside ES modules, `geniffy/claude`
  included.
- The key: `apiKey`, else `GENIFFY_API_KEY`, else a `GENIFFY_API_KEY=` line in a `.env` file in the folder you run
  from (on Node 20.16 and later, 22.3 and later). Each is used only when the one before it is not set. Quotes and
  spaces around a key are removed, and the docs' example key, or a variable's name sent as the key, is refused at once
  with what to do.
- A space name the API would refuse is refused before any call, in the API's own words; space names may hold `@` and
  `+`, so an email address or a phone number can name one. A call that cannot reach Geniffy says what to check.
- An answer that holds back says why in `why`: `never_told`, `forgotten`, `out_of_date` or `held`.
- `searchFull()` brings `saved`: saved text whose own words match, so what you added a moment ago is found before
  its memories are learned.

## 0.7.0

- `skills`: how-tos a run proved, each with its steps, how to check it and the proof that it worked, for any agent that
  saves its runs with `session().save()` or `wrap()`, tool calls included. `skills.match(error, { command, project })`
  brings the ones that bear on an error the moment a tool fails (an unrelated error brings an empty list); put each
  `card` into the agent's next prompt. `skills.outcome(id, { helped })` says whether it fixed the work, and a skill that
  fails three times without ever helping retires. `skills.list()` and `skills.check(id, { ok, missing })` too, on a
  bound space as well. A long error is sent as its first and last lines and the lines between them that read as an
  error.
- `skills.report({ month })`: a month of skills in numbers (learned, handed out, helped, failed, retired) and the
  ones that helped most. `skills.retired()` lists the ones that retired, with why; `skills.retire(id)` and
  `skills.restore(id)` are a person's word on one.

## 0.6.0

- `mem.wrap(client)`: a model client that remembers, in one line. Hand it an Anthropic or OpenAI client and use what
  comes back the same way: the user's briefing goes in the system prompt before each reply, and each finished run is
  saved, tool calls included, into one memory for the conversation. On `messages.create`,
  `chat.completions.create` and `responses.create`, with `stream: true` too. If Geniffy can't be reached the reply goes
  on without memory, and `onError` hears about it.
- `changes({ since, limit })`: what ended, was replaced, was done or moved after a cursor. `briefingFull()` carries the
  cursor to start from.
- `setTimezone()`, `timezone()`, and `timezone` on `memories.add()` and `session()`: "tomorrow" reads on the person's
  own clock.
- `sources.text(id)` or `sources.text({ externalId })`: what a source said, word for word and whole.
- `sources.learnAgain(id)`: read a source again from the words it holds. It counts like any save.
- `graph({ history: true })` adds the lines that ended. `resolveDuplicate(id, { same })` and `undoMerge(mergeId)`
  decide the graph's possible duplicates.
- Types for what the API added: `date` on a memory, `last`, `unread` and `cursor` on a briefing, `status` on where things
  stand, `due` and `overdue` on a promise. Needs the API of November 2026.

## 0.5.1

- The package now describes Geniffy as the memory infrastructure for AI applications and agents.
- `usage()` no longer quotes a price for extra learning: past a plan, it is billed at the rate on
  geniffy.com/pricing. No code changed.

## 0.5.0

- `searchFull(q)`: search, with the lessons (rules and how-tos), episodes (what happened) and open promises that bear
  on the query beside the memories, matched by meaning and by the words themselves, so "port 6543" finds the how-to
  that holds it. `search()` is unchanged. Needs the API of October 2026.
- Each `Lesson` and `Intention` names the sources it was learned from last, five at most and the oldest of them first,
  and `sources_total` says how many in all. `Usage.plan` may also be `"startup"` or `"scale"`, a company's plan. Needs
  the API of October 2026.
- Each `Intention` also says when it was due before a later conversation moved it (`moved_from`, oldest first). Needs
  the API of October 2026.
- `export()` also holds the stories, lessons and promises, each with every source, and where things stand
  (`episodes`, `lessons`, `intentions` and `now`). Needs the API of October 2026.
- `session(id).save()` no longer loses turns when a message repeats the last one it sent: an agent that says "Okay."
  again had the turns before it skipped.
- An empty `GENIFFY_BASE_URL` or `baseURL`, or one of spaces only, counts as not set, and one with spaces around it is
  trimmed, as in the Python SDK. Docker compose passes a variable the host never set as "", and every call used to
  fail with `Invalid URL`.

## 0.4.0

- Briefings. `briefing({ project, cue })` is what a session opens with, written out for your prompt: where the
  project stands (goal, focus, open items, decisions, next steps), what is due or was promised, the rules and
  lessons that apply, what happened, then the memories, each dated. `briefingFull()` has its parts. `now()`,
  `episodes()`, `lessons()` and `intentions()` read each part on its own, and `setIntention(id, "done")` marks a
  promise kept. `memoryHealth()`: how well the memory answers about its own work, from the questions it asks itself
  each night. Needs the API with briefings (October 2026).
- `memories.add({ messages })` takes a whole session: the assistant's tool calls and what came back go in too, in
  the shapes OpenAI, Anthropic, the Vercel AI SDK, Gemini and LangChain hold them (`tool_calls`, `tool_call_id` and
  `time` are typed now). Facts come only from what was said; the tool turns tell Geniffy what happened.
- Sessions saved as they go. `session(id).save(messages)`, after every turn, sends only the messages after the last
  one it sent, 500 a call, into one memory for the whole session however long it gets; if the agent rewrites its
  history, what it holds now is saved again rather than lost. `memories.add({ messages: newTurns, session: id })`
  does the same for turns you track yourself. Needs the API with sessions (October 2026).
- `usage()`: this month's use for the whole account, what it comes to in dollars, what your plan includes, the most
  the month can come to, and when it resets. `UsageLimitError` (402, code `allowance_used`): this month's use is up
  and what waits to be learned has reached its limit; search and recall keep working; not retried. `Source.status`
  may be `"waiting"`: saved past this month's use, kept, and learned once there is room.

## 0.3.0

- `files`: files kept exactly as they were written, each under a path such as `/memories/notes.md`.
  `files.put(path, text, { labels })` creates or replaces one (an empty file too), `get(path)` returns its exact
  text, `list({ prefix, limit, cursor })` lists them by path, `delete(path)` and `deletePrefix(prefix)` delete
  them, and `move(from, to)` moves a file, or a folder and everything in it. Geniffy also learns from each file
  like a note titled by its path, so `context()` and `ask()` recall what it says: a replace learns only what
  changed, a move learns nothing again, and deleting a file takes back what only it taught. Putting a file is
  retried like a read, since the same text twice is the same file. `export()` lists every file by path
  (`Export.files`), without its text: `files.get(path)` reads each one. Needs the API with `/v1/files` (October 2026).
- `geniffy/claude`: Claude's memory tool (memory_20250818) with Geniffy as its storage.
  `betaMemoryTool(geniffyMemoryHandlers(client.space(userId)))` from `@anthropic-ai/sdk/helpers/beta/memory` keeps
  the files Claude writes under `/memories` in that user's memory, returns each one exactly as Claude wrote it, and
  lets `context()` and `ask()` recall what it says. Every command answers with the sentences Anthropic's memory tool
  documentation gives, the same as `geniffy.claude` in Python; a path outside `/memories` is refused however it is
  encoded, and a command that cannot be done throws the SDK's `ToolError`, so the tool runner sends it back to Claude
  as an error result. Every file carries the labels `LABELS` (`{ channel: "claude-memory" }`), and
  `clearAllMemory(mem)` deletes everything under `/memories`. The handlers run one command at a time, in the order
  they are called: the tool runner runs a reply's tool calls at once, and two edits to one file side by side would
  each read the old text, losing one edit while both said done. Needs `@anthropic-ai/sdk` 0.72 or later, an
  optional peer dependency: `geniffy` itself still has no dependencies.

## 0.2.0

- `memories.add({ ..., saidAt })` and the same in `addMany`: when a note or conversation from the past was
  said (a `Date` or an ISO 8601 string), so what it teaches is dated by it. Needs the API with `said_at` (October 2026).
- `externalId` on `memories.add`, `addMany` and `addFile`: your own id for a source. Sent again under the
  same id, the source is updated rather than added twice, and only what changed is learned.
  `sources.get({ externalId })` and `sources.delete({ externalId })` find and delete it by that id, and
  `Source.external_id` says which id a source was added under.
- `labels` on `memories.add`, `addMany` and `addFile`: up to 20 of your own name/value pairs on a source
  (`{ channel: "email" }`), and as a filter on `search`, `context`, `ask`, `memories.list`, `memories.iterate`
  and `brief`: every name must match, and a list of values is any one of them. `Source.labels` shows a
  source's. `sources.list({ labels })` lists the sources carrying them, and `sources.deleteLabelled(labels)`
  deletes them all, with what only they taught; with `{ keep }` (the external ids a sync still has) it deletes
  only the rest, such as what is gone from the source. Needs the API with labels (October 2026).
- `export()`: everything held, as the user's own copy (on `client.space(id)`, for a user who asks what you hold).
- `sections`: the sections profiles are grouped into. `client.sections.create({ name, keywords })` adds one
  for every one of your users; on `client.space(id)`, for that user only. `list()` and `delete(id)` too.
- `keys` on a client bound to one of your users: `client.space(id).keys.create({ name, rpm })` makes a key
  limited to that user (it reads and writes their memory and nothing else), and `keys.list()` and
  `keys.revoke(id)` manage them. `expiresAt` makes one that stops by itself. Needs the API with `/v1/keys`
  (October 2026).
- `space()`, `forgetSpace()` and the `space` option throw a `TypeError` for a blank space and for anything
  that isn't a string or an integer. A blank space used to mean your own memory, so a user with a missing id
  landed in it, and `forgetSpace(undefined)` erased a space named "undefined". Your own memory is still the
  client with no space. An integer id is taken as its digits.

## 0.1.1

- The package page links to the source on GitHub, the docs and the issue tracker.
- The example in the module comment uses the same sample note as the docs.

## 0.1.0 (5 October 2026)

The first release.

- `Geniffy`, reading `GENIFFY_API_KEY` and, to point at another server, `GENIFFY_BASE_URL`. No dependencies:
  it uses the platform's `fetch` (Node 18+, Deno, Bun and edge runtimes).
- Spaces: `space()` binds a client to one of your users; `spaces()` lists them; `forgetSpace()` erases one.
- Memories: add a note, a web page, a conversation, a PDF or Word file, or up to a hundred at once; list,
  iterate, get with the sentence each came from, correct and delete.
- Sources: list, get, wait until learned, and delete with everything only they taught.
- Recall: `context()` for your prompt, `ask()` for an answer or an honest "nothing stored", and `search()`.
- `profile()`, `brief()`, `graph()` and `me()`.
- Typed errors that carry the API's own sentence and the request id. Reads are retried; adding is retried
  only on 429, so it never saves a note twice.
