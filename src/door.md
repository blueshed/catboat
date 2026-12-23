# A catboat doc, through its door

Your link is a member's: you see and may change what that member does, no more.

## Read first

- `read_instructions` ends with what this app says, and may list more, each with a name (`query`):
  `read_instructions` with `{"name": "query"}` reads that one. Read the one for what you're asked to do.
- `list_docs` names the docs that hold something for you now. One with nothing in it isn't named, though you may read
  it (`[]`) and add to it: `cells`, where the app keeps compute, before there is a cell. A doc you can't read isn't
  there for you: `read_doc` of it answers `[]` too. A name that is no doc's is refused.
- `read_doc` answers a doc's things. Each is a `kind`, a `key` and its `fields`:
  `{"kind": "an-item", "key": 2, "fields": {"text": "bread", "done": 0}}`.
- A thing can hold others: a field that is a thing, or a list of them, as an aisle holds its items:
  `{"kind": "an-aisle", "key": 3, "fields": {"name": "dairy", "items": [{"kind": "an-item", "key": 7, …}]}}`.
  A thing held is still a thing of its own: edit it by its own `kind` and `key`, through the doc
  you read it in, wherever it stands.
- The same thing can be in two docs. Others change them while you work, on their pages:
  read again before a write if a while has passed.

## Write through the doc

A write names the doc it goes through, and the kind of thing.

- `add_thing`: its `fields`, those you know. It is given its key.
- `edit_thing`: its `key`, and either `fields` (only those that change) or RFC 6902 `patch` ops (including `test`
  preconditions and exact `null` vs `remove`). A `patch` addresses the thing's own stored fields, with held children
  represented as `{ kind, key }` references rather than filled-in fields — edit a held child by its own `kind` and `key`.
- `remove_thing`: its `key`.

Where the app enables undo, `list_docs` includes `undo` while you have steps to undo or redo (one `the-undo` thing
holding `undo`, `redo`, `last` and `next`, `lastBy` and `nextBy`, whose those steps are where not yours, and `lastId` and
`nextId`, the steps themselves); edit it with `{"step": "undo"}` or `{"step": "redo"}` to step through your own changes,
with `"id"` the step you mean where another may have been written since. The member whose link you have may take yours back too, from their page: a step you didn't undo that
is now yours to `redo` is one they took back, so don't redo it unless they ask.

Each answers what changed in that doc, as `read_doc` shows a thing; a thing that has gone
has `"fields": null`. A thing moved into another (an item put in an aisle) isn't gone: it is told
inside what holds it now. Every page open on it has the change at once.

A field that says `file:…` names a file the app keeps (a picture, a letter). A person gives a thing
its file at their page; where the door offers `file_path`, you may too (Files, below). You may write a name you have read into another thing of
the same doc, or take it off by writing `null`.

Some fields follow from others (a count, somebody's name beside their key, the things a thing holds).
They are read, never written: a write of one changes nothing. Change what a thing holds by writing
the things held (an item's `aisle`), not the holder.

## Files

Where the door offers `file_path`, a thing may hold a file: a field of its own that reads
`file:<name>`. `file_path` answers two paths, good for a few minutes:

- `keep`: PUT the file's bytes there, with `NAME` its name (`photo.jpg`). The answer is its name as
  kept (`file:…`): write that into the thing's field with `add_thing` or `edit_thing`.
- `read`: GET it, with `NAME` the name as kept (`file:…`) and `DOC` the doc holding it.

## Compute

Where the app keeps compute, the member you work for has cells beside its docs, in docs of their own. `cells` is
theirs: each an `a-cell`, keyed by its `name` (a path of words, as `guests` or `cart/total`), with `json` (its value as
JSON text, as `"3"` or `"\"words\""`, at most 1 MiB), or `formula` (worked out over other cells, kept up as they
change), `type`, `shared` (member ids as numbers, as `[2]`, or `"*"` for everyone) and, said by the app, `with` (those
members' names), `error` (why a formula couldn't be worked out, or a source can't run: `json` is the last value it had),
`trouble` (why its value isn't up to date though nothing is wrong with it itself: a source that feeds it, or a cell it
reads, can't go on, said with the cell where that began) and `at` (when a value was last written; a formula's is null,
and the cells it reads say theirs), in name order. Never tell your person a value with an `error` or `trouble` as it
stands now: say it is the last, and why. `cells/<member>` is what another member shares with them, values alone (an `error` says only that it couldn't be worked
out), and
`cells/*` what every other member does, each keyed as a formula names it (`/2/guests`), with `by`, whose it is. Read them
with `read_doc`; add one with `add_thing` (`{ "name": "guests", "json": "3", "shared": [] }`), change it with
`edit_thing` (only the fields that change: `{ "json": "4" }`, or `{ "formula": null, "json": "4" }` to make a formula
a value), and take it away with `remove_thing`. A formula reads only the cells it says, in braces: `{~/guests} * 2`
is theirs, `{/2/guests}` member 2's where shared, and `Object.values({/*/guests}).reduce((a, n) => a + n, 0)` each
member's together. A path reads a cell, or the cells below it as an object (`{/2/cart}` for `cart/eggs` and `cart/milk`), or
into a cell above it (`{/2/cart/eggs}` in a `cart` that holds `{"eggs": 3}`); `{/*/…}` reads each member's so. Write
one as a function of what it reads, called with them: `((cost, rate) => cost * rate)({~/cost}, {~/rate})` names each
once, and its result is the cell's value. It reaches no clock, network or host: a time comes from a cell a cron
writes, and `time({~/now})` reads one as milliseconds, where it says its zone (`2026-12-21T09:00:00Z`) or is a day
alone, so `Math.ceil((time({~/due}) - time({~/now})) / 86400000)` is the days to go. `json({~/wind})` is a cell's value as
JSON text, to put in what a post asks. One that can't be read is refused;
one that can't be worked out says why in its `error`, and formulas that read each other round about say so and keep
their values. What reads a cell changes with it, in the same write.

A formula looks like JavaScript and is one expression of it: no statement, assignment, `new`, `this`, class, regular
expression or template string. It has numbers, strings, `true`, `false`, `null`, `undefined`, lists and objects (with
`...`), `(x) => …` (a parameter may be taken apart, `([k, v]) => …`, with no defaults and no rest), `+ - * / % **`,
`== != === !== < <= > >=` (which compare values, so two lists with the same things in them are equal), `&& || ?? !`,
`typeof`, `? :`, `a.b`, `a?.b`, `a[i]`. What it may call is this and no more:

- of a list: `map filter find findIndex some every reduce flatMap includes indexOf join slice concat flat at reverse sort
toSorted toReversed`, none of which change it;
- of a string: `toUpperCase toLowerCase trim split includes startsWith endsWith indexOf slice substring at replace
replaceAll padStart padEnd repeat`;
- of a number: `toFixed`; and `Math.` `abs ceil floor round trunc sign sqrt cbrt pow min max log log2 log10 exp sin cos
tan atan atan2 hypot PI E`;
- `Object.` `keys values entries fromEntries assign`, `Array.isArray`, `Number.isInteger`, `Number`, `String`, `Boolean`,
  `parseInt`, `parseFloat`, `error("why")` to fail on purpose, and compute's own `time` and `json`.

A number that isn't finite, as `1 / 0`, fails, and text is not a number: `Number({~/typed})` makes one.

A cell's `type` says what it is and how it shows, as a media type. `text/plain` is words, `text/markdown` markdown,
and `application/json` a number, a list or an object; `shows=` is the way the member's page draws it: `text`,
`number`, `money` (with `currency=`, its three letters), `markdown`, `tree` (a value's parts) or `line` (a list of
numbers, as a line). `application/json; shows=money; currency=EUR` is a sum in euros. Say the type a value is: a
postcode kept as `"\"02134\""` with `text/plain` stays words, and is never read as a number. Left out, the page draws
a value by what it is. `text/javascript` is code, kept as words: a generator's body, as
`for (let i = 0; i < 50; i++) yield Math.sin(i / 5);`, whose numbers the member's page draws (`shows=line` or `tree`),
running it in a worker that reaches no network, page or store, and ending it after a second. Nothing else runs it: a
formula that names the cell reads its code, and an app's code still comes by an assembly.

What a formula can't reach comes in by a source: a cell under `sources/` (as `sources/aapl`) whose value says it, which
the server runs as the member, into a cell of their own:

- `{ "kind": "cron", "every": 60000, "into": "~/now" }`: the time, every so many milliseconds (1000 to a day).
- `{ "kind": "cron", "at": "0 9 * * 1", "into": "~/week" }`: the time at each minute a cron schedule says, in UTC.
- `{ "kind": "bag", "from": "~/now", "into": "~/seen", "keep": 10 }`: another cell's last values.
- `{ "kind": "fetch", "url": "https://finnhub.io/api/v1/quote?symbol=AAPL", "every": 60000, "into": "~/aapl", "credential": "finnhub" }`:
  what the address answers, JSON or its text, every so often or `at` a schedule. A formula picks out what is wanted:
  `{~/aapl}.c`. Only a public address is reached, and no redirect is followed. A server started again fetches once
  `every` has passed since it last set `into`, not at once, unless `into` was set by hand since; one that fails keeps
  what it had.
- `{ "kind": "doc", "doc": "list/1", "into": "~/list" }`: an app doc's things, as you may read them, again each time a
  write changes them (not `cells`: a formula reads those).
- `{ "kind": "post", "url": "https://api.anthropic.com/v1/messages", "from": "~/ask", "into": "~/answer", "credential": "anthropic", "headers": { "anthropic-version": "2026-10-21" } }`:
  another cell's value, as JSON, posted to an https address with a credential, each time it changes, and what is
  answered, JSON or its text. A formula makes what is sent, and another picks out what is wanted: for Claude, `~/ask`
  as `((q) => ({ model: "claude-opus-5-5", max_tokens: 400, messages: [{ role: "user", content: q }] }))({~/question})`
  and the words as `((a) => a.content.filter((b) => b.type === "text").map((b) => b.text).join(""))({~/answer})`,
  with a credential for `api.anthropic.com` whose header is `x-api-key`. What it costs is bounded: a post at most once
  a minute (the latest change sent when the minute is up), 100 a day with each credential, across your sources, both
  counted on through a change to the source or a server started again. It may post to any address on its credential's
  host. Changed, or run, while its post is out, it sends nothing beside it: it waits for that answer, and once
  answered, what was sent counts as sent, unless its `url` or `headers` changed (their order isn't a change): that is asked
  anew. One the service was too busy for (429, 503, 529), or that never reached it, is asked again
  within those bounds, later each time. One sent and not answered in two minutes may have been charged for, and is sent
  again only once `from` changes. While `into` waits for an answer, its `trouble` says so: what it holds answers what was
  asked before. The credential is one the member has said may post (`posts`, below). `headers` are at most 8, and not
  `host`, `content-type`, `content-length`, `cookie`, `connection` or `transfer-encoding`; the credential's own header is
  its own. A fetch's or a post's `url` carries no name or
  password: a secret is a credential's.

A source runs when it is due; `edit_thing` it with `{ "run": true }` to run it at once, as after its service is mended. A
post so run asks again what it last asked, within its bounds, and may be charged for again: do it only when your person asks.

One that can't run, or a fetch that fails, says why in its own cell's `error`, and in the `trouble` of the cell it feeds
and of all worked out from that; the why goes once it works. At most 20 run, and one more is refused as it is added;
each `into` is fed by one. One fed by what it sets, round about, stops after ten sets
and says so until it is changed.

A credential is what a service asks for, as an API key. `credentials` lists the member's, each an `a-credential` by its
name, with its `host`, where it goes there (`header` or `query`) and `posts`, whether it may be posted with, never a
value. The member gives one at their own page, and says there whether it may post, never through the door: if a source needs one they haven't given, ask them to. It is sent to its own host alone,
over https. To find a mistake in one before a source runs on it, `edit_thing` it with `{ "check": "<an address on its
host>" }` (in `fields`: a `patch` on a credential is refused): a moment later its `checked` says how the address
answered, by its status alone (`{ "said": "finnhub.io answered 401: it refused the credential", "fails": true }`). A
source whose service refused its credential is asked again once your person changes it.

Where the app's assemblies need something of the member's compute, `needs` says each: an `a-need` keyed by its name (a
cell's, `sources/<name>`, or `credentials/<name>`), with `what` it is (`cell`, `source` or `credential`), the `need`
as the app says it, `optional`, `met` (whether the member has it), `differs` (theirs is a formula, or a source, said
otherwise than the app now says it), `unshared` (the app needs it shared with everyone, and theirs isn't), and `shared`, the members who share that cell with them (for a source, the cell it
feeds), as `[{ "member": 2, "name": "Ben" }]`. Set one up only when your person asks: `edit_thing` it with
`{ "use": "mine" }` to add it to their cells as the app says it, or, where it differs, to make it so again; or
`{ "use": 2 }` to read member 2's in its place; or, where it is `unshared`, `{ "use": "everyone" }` to share theirs with
every member, which they must have asked for. One that is `left` is what an app since taken away set up, by its `file`,
and nothing needs now: where your person asks, `{ "use": "none" }` takes it away, a source with the cell it fed. A credential is theirs to give, at their own page.

## Refused

A refusal changes nothing and says why. Never make the same write twice.

- In the app's words (as it might be `only its maker names a list`): that write isn't yours to
  make. Do what the words say, or tell your person.
- `no doc called …`: there is no such doc. `list_docs` names the ones you have. A doc there is, with
  nothing in it for you, reads `[]`.
- `no doc called … is yours to write`: the name is wrong, or it isn't shared with you.
  `list_docs` names the ones you have.
- `there is no <kind> <key> in <doc>`: it has gone, or it was never in that doc. Read it again.
- `nothing was added: <doc> takes no such <kind> from you`: that kind isn't added there (or
  that one is there already). `read_doc` shows the kinds a doc holds.
- `<kind> <key> isn't taken away through <doc>`: the same thing is in another doc, and is
  removed there.
- `nothing changed: it is already so, or those fields are read, not written`.
- `it changed since you read it`: a patch `test` precondition failed. Read the doc again and rebuild the `test` and
  change against the current row's own fields.
- `that can't be undone any more` / `that can't be redone any more`: the top step was blocked (for example, edited by
  someone else or refused by a rule) and has been removed from your ledger.
