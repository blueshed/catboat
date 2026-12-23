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
expect(() => write(suyama, "orders", "an-order", null, { customer: "NOONE" })).toThrow("no such customer");
```

- Assert what each who reads (`select … from docs where who = ? and doc = ?`) and each refusal's words, an
  agent's who (`agent/<id>`) included.
- `s.write` answers what each reader was told. A thing that was there already says only the fields that changed, so assert
  on those, or read the doc (`s.read(who, doc)`) for the whole of it.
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
- Compute on a page: start the server with `app(db, "", { compute: true })`; the page opens `cells` as any doc, and a
  test writes Alice's as another page of hers would, `s.write(1, { doc: "cells", kind: "a-cell", fields })`.
  `sockets.at(-1)!.close()` loses the page's socket.
- Sources run on a clock the test moves (`Timers`, `tests/core/sources.test.ts`), and a fetch on a `Net` of the
  test's (`src/credentials.ts`), so nothing waits or reaches the network. Its `fetch` is asked the address its
  `lookup` answered, with the name as the `Host` header and `tls.serverName`.
- happy-dom has no popover, so mock `hidePopover`. Set `part` by its attribute, because happy-dom has no `a.part`.
  `tests/dom.ts` already gives elements their states (`:state`).

## The gate

`bun run verify` checks the format and the types, and runs the tests, which must reach every line and function of
what runs. An example's tests cover all of it. When touching PostgreSQL code (`src/postgres*.ts`), also run
`POSTGRES_URL=postgres://… bun run verify` against a live PostgreSQL instance (each test uses an isolated schema and
cleans it up in `afterAll`) so every Postgres line and function hits 100% too.

## The walk

Unlooked at, it doesn't work yet.

- Start it on a port of its own, on an in-memory database: `PORT=3461 NORTHWIND=:memory: bun examples/northwind/main.ts`.
  It doesn't watch for changes, so restart it after any change to `src/` or the app.
- An in-memory database is lost when the server stops. Walk blank on a database file, or a person's
  approval is lost with it.
- If `bun --watch` says "Failed to load bundled module" in the middle of an edit, restart the server.
- Look at every route at a desk and on a phone (the browser pane's `mobile`). Walk it as each person: someone who
  isn't the owner sees no control the SQL would refuse them.
- Show each change in a screenshot.
- If you can't open a browser, say so when you hand it over. The person tries it, and the look is theirs to judge.

## An agent

Give a fresh model only a sign-in link and one request ("Ship order 11074"). Read what it did against the database, and
what it said. Where it misreads, the MCP endpoint's instructions are wrong.
