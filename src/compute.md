# Compute: a member's cells, formulas and sources

Each member keeps cells beside the app's docs: values, formulas over them, and sources that bring values in. They are
docs too, read with `read_doc` and written with `add_thing`, `edit_thing` and `remove_thing`.

- `cells`: your member's own.
- `cells/<member>`: what that member shares with yours. `cells/*`: what every other member does, each keyed as a formula
  names it (`/2/guests`), with `by`, whose it is. These are read, not written.
- `credentials`: the keys your member has given for services, never their values.
- `needs`: what the app needs of your member's cells, where it needs any.

## Cells

An `a-cell` is keyed by its `name`, a path of words (`guests`, `cart/total`).

| Field        | What it says                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------- |
| `json`       | its value, as JSON text: `"3"`, `"\"words\""`. At most 5 MiB.                                 |
| `formula`    | how its value is worked out from other cells                                                  |
| `type`       | what the value is, and how it shows (Types, below)                                            |
| `shared`     | who else may read it: member ids (`[2]`), or `["*"]` for everyone                             |
| `error`      | why it couldn't be worked out, or why a source can't run                                      |
| `trouble`    | why it isn't up to date, though nothing is wrong with it: something it depends on can't go on |
| `with`, `at` | the names of who it is shared with, and when its value was last written, in UTC               |

- Add: `{"name": "guests", "json": "3", "shared": []}`. Change: `{"json": "4"}`. Make a formula a value:
  `{"formula": null, "json": "4"}`.
- A cell with an `error` or a `trouble` still holds its last value. Never give that to your person as how things stand:
  say it is the last, and why.

## Formulas

A formula names the cells it reads in braces, and changes with them in the same write.

- `{~/guests} * 2` reads your member's. `{/2/guests}` reads member 2's, where it is shared.
- `{/*/guests}` is every member's, as an object by member:
  `Object.values({/*/guests}).reduce((a, n) => a + n, 0)` adds them up.
- `{/2/cart}` is the cells below `cart` as an object, or a value inside the cell: `{/2/cart/eggs}` reads `cart/eggs`, or
  the `eggs` of a `cart` that holds `{"eggs": 3}`.
- To read several, write a function and call it: `((cost, rate) => cost * rate)({~/cost}, {~/rate})`.

It is one JavaScript expression. It has numbers, strings, `true`, `false`, `null`, `undefined`, lists and objects (with
`...`), `(x) => …` (a parameter may be taken apart, with no defaults and no rest), `+ - * / % **`,
`== != === !== < <= > >=` (which compare by value, lists too), `&& || ?? !`, `typeof`, `? :`, `a.b`, `a?.b` and `a[i]`. It
has no statement, assignment, `new`, `this`, class, regular expression or template string. What it may call is this and
no more:

- on a list: `map filter find findIndex some every reduce flatMap includes indexOf join slice concat flat at reverse sort
toSorted toReversed`, none of which change it. A function given to one of them is given the item and its place, and not the
  list (`reduce`: what it has so far, the item and its place; `sort`: the two to compare);
- on a string: `toUpperCase toLowerCase trim split includes startsWith endsWith indexOf slice substring at replace
replaceAll padStart padEnd repeat`;
- on a number: `toFixed`; and `Math.` `abs ceil floor round trunc sign sqrt cbrt pow min max log log2 log10 exp sin cos
tan atan atan2 hypot PI E`;
- `Object.` `keys values entries fromEntries assign`, `Array.isArray`, `Number.isInteger`, `Number`, `String`, `Boolean`,
  `parseInt`, `parseFloat`;
- `error("why")`, to fail on purpose; `time(x)`, a time with its zone or a day alone, in milliseconds; `json(x)`, a value
  as JSON text.

**A field that isn't there is `undefined`, and here `undefined == null` is false**, where JavaScript says true: ask
`(x ?? null) === null` for both. A number that isn't finite, as `1 / 0`, fails. Text is not a number:
`Number({~/typed})` makes it one. A formula reaches no clock and no network: a source brings those in. With the time in `~/now`,
`Math.ceil((time({~/due}) - time({~/now})) / 86400000)` is the days to go. A formula that can't be read is refused. One
that fails says why in `error`.

A formula does at most ten million steps, about a tenth of a second, and fails where it would do more. Going through a long
list again for each thing in another is what comes to that: pick out what is wanted from the long one first, once. Text it
puts together is at most 1,000,000 characters, though a cell it reads may hold more.

## Types

`type` is a media type, with `shows=` for how the member's page draws it. Left out, a value is drawn by what it is.

- `text/plain` is words: a postcode kept so is never read as a number. `text/markdown` is markdown.
- `application/json` is a number, a list or an object. `shows=` is `number`, `money` (with `currency=EUR`), `tree` (its
  parts) or `line` (a list of numbers, as a line): `application/json; shows=money; currency=EUR`.
- `text/javascript` is a generator's body, whose numbers the page draws: `for (let i = 0; i < 50; i++) yield Math.sin(i /
5);`. It runs in a worker that reaches nothing, for at most a second. A formula that names it reads its code.

## Sources

A source is a cell under `sources/` (`sources/aapl`). Its value says what to bring in, and `into` which of the member's
cells to put it in. The server runs it as the member.

- The time, at once and then every so many milliseconds (1,000 to a day), or on a cron schedule in UTC:
  `{"kind": "cron", "every": 60000, "into": "~/now"}`, `{"kind": "cron", "at": "0 9 * * 1", "into": "~/week"}`.
- A public address's answer, JSON or text, by `every` or `at`:
  `{"kind": "fetch", "url": "https://finnhub.io/api/v1/quote?symbol=AAPL", "every": 60000, "into": "~/aapl", "credential": "finnhub"}`.
  It is asked as `User-Agent: catboat`. No redirect is followed, and an answer over 5 MiB is refused. A formula picks out
  what is wanted: `{~/aapl}.c`.
- One of the app's docs, as the member reads it, again whenever it changes:
  `{"kind": "doc", "doc": "list/1", "into": "~/list"}`. Its value is the doc's things, as `read_doc` gives
  them: `[{"kind": "a-song", "key": 1, "fields": {"title": "…"}}]`.
- Another cell's last values: `{"kind": "bag", "from": "~/now", "into": "~/seen", "keep": 10}`.
- A cell's value posted as JSON to an https address with a credential, each time it changes, and the answer kept:
  `{"kind": "post", "url": "https://api.anthropic.com/v1/messages", "from": "~/ask", "into": "~/answer", "credential": "anthropic", "headers": {"anthropic-version": "2026-10-21"}}`.

To ask Claude, `~/ask` is a formula over `~/question`, and another reads the words out of `~/answer`. `max_tokens` counts
Claude's thinking too, so leave it room. The credential is for `api.anthropic.com`, in the header `x-api-key`.

```js
((q) => ({ model: "claude-opus-5-6", max_tokens: 4000, messages: [{ role: "user", content: q }] }))({~/question})
((a) => a.content.filter((b) => b.type === "text").map((b) => b.text).join(""))({~/answer})
```

What to know of them:

- At most 20 run for a member, and each `into` is fed by one. A loop of sources stops after ten turns, and says so.
- One that fails says why in its own `error`, and in the `trouble` of the cell it feeds and all that reads it. What that
  cell held stays.
- `{"run": true}` runs one now. A post run so asks its last question again, and may be charged for again: do it only when
  your person asks.
- A post is sent at most once a minute, and 100 times a day for each credential. While it waits, its `into` has a `trouble`
  that says so. A busy service (429, 503, 529) is asked again, later each time. A post with no answer in two minutes isn't
  sent again until `from` changes, as it may have been charged for.
- `headers` are at most 8. A `url` holds no name, password or key: a secret goes in a credential.

## Credentials

An `a-credential` is keyed by its name, and says its `host`, the `header` or `query` it goes in, and `posts`, whether a post
may use it. It is sent to that host alone, over https. You never see its value and can't add one: ask your person to give
it at their page, under Credentials, and to say there if it may post.

To test one, edit it with `{"check": "<an address on its host>"}`. A moment later `checked` says how the address answered:
`{"said": "finnhub.io answered 401: it refused the credential", "fails": true}`.

## Needs

`needs` lists what the app needs of your member's cells. An `a-need` is keyed by the cell's name, `sources/<name>` or
`credentials/<name>`, and says `what` it is (`cell`, `source`, `credential`), the `need` itself, whether it is `optional`,
and whether it is `met`. Set one up only when your person asks, by an edit:

- `{"use": "mine"}` adds it to their cells as the app says it. Where theirs `differs`, this makes it so again.
- `{"use": 2}` reads member 2's in its place, where `shared` lists them.
- `{"use": "everyone"}`, where it is `unshared`, shares theirs with every member. They must have asked for that.
- `{"use": "none"}`, where it is `left` by an app since taken away, removes it.
