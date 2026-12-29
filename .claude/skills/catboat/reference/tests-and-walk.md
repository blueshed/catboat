# Tests and the walk

## Contents

- [The rules, in SQL](#the-rules-in-sql)
- [The page, in happy-dom](#the-page-in-happy-dom)
- [The gate](#the-gate)
- [The walk](#the-walk)
- [An agent](#an-agent)

Shown working in `tests/northwind/` and `tests/dom.ts`.

## The rules, in SQL

`tests/northwind/story.test.ts` starts the app on `:memory:`, on any free port, and writes as each person:

```ts
const app = northwind(":memory:", 0, "foo");
const write = (who, doc, kind, key, fields) => app.s.write(who, { doc, kind, key: key ?? undefined, fields });
await expect(write(suyama, "orders", "an-order", null, { customer: "NOONE" })).rejects.toThrow("no such customer");
```

- Assert what each who reads (`select … from docs where who = ? and doc = ?`) and each refusal's words, an
  agent's who (`agent/<id>`) included.
- `await s.write(…)` answers what it changed in that doc, where `who` has it open, and what each reader of another was told. A thing that was there already says only the fields that changed (or all of them, where they come in another order; and where the things in it changed, every field that holds things), so assert
  on those, or read the doc (`await s.read(who, doc)`) for the whole of it.
- Stop each server afterwards: `server.stop(true)`.

## The page, in happy-dom

`tests/northwind/page.test.ts` runs the page against the real server:

1. `enter(url)`, from `tests/dom.ts`.
2. Put the page's body html into `document.body`, set `browser.link = "foo"`, then import the page's script.
3. `await until(() => …, "what")` waits for what the websocket sends. `await drawn()` waits for an element to render.
4. `part(thing, "name")` is a part of a thing's display. `type(field, words, "Enter")` types into an input
   and presses a keyboard key.
5. `leave()` in `afterAll`.

- Test what was asked, in its words: a write in the order is heard in its row beside it.
- `sockets.at(-1)!.close()` loses the page's socket.
- Compute: the page opens `cells` as any doc, and a test writes a member's as another page of theirs would,
  `await s.write(1, { doc: "cells", kind: "a-cell", fields })`. Give `compute` a clock that the test moves (`Timers`,
  `tests/core/features/compute/sources.test.ts`) and a `Net` of its own (`src/features/compute/sources/credentials/credentials.ts`), so that nothing waits or reaches the network.
  That `fetch` is asked for the address its `lookup` answered, with the name in the `Host` header and `tls.serverName`.
- happy-dom has no popover, so mock `hidePopover`. Set `part` by its attribute, because happy-dom has no `a.part`.
  `tests/dom.ts` already gives elements their states (`:state`).

## The gate

`bun run verify` checks the format, the lint and the types, and runs the tests, which must reach every line and function of
what runs: an example's tests cover all of that example. Without `POSTGRES_URL` it skips PostgreSQL's tests. So after a change
to a `postgres/` folder of `src/`, run `POSTGRES_URL=postgres://… bun run verify` too. Each test uses a schema of its own,
and drops it.

## The walk

- Start it on a port of its own, on an in-memory database: `PORT=3461 NORTHWIND=:memory: bun examples/northwind/main.ts`.
  It doesn't watch for changes, so restart it after any change to `src/` or the app.
- An in-memory database is lost when the server stops, and a person's approval in blank with it. Walk blank on a database file.
- If `bun --watch` says "Failed to load bundled module" in the middle of an edit, restart the server.
- Look at every route at a desk and on a phone (the browser pane's `mobile`). Walk it as each person: someone who
  isn't the owner sees no control the SQL would refuse them.
- Show each change in a screenshot.
- If you can't open a browser, say so when you hand it over. The person tries it, and the look is theirs to judge.

## An agent

Give a fresh model only a sign-in link and one request ("Ship order 11074"). Read what it did against the database, and
what it said. Where it misreads, the MCP endpoint's instructions are wrong.
