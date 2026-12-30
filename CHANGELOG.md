# Changelog

What each version of catboat changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Earlier versions:
[0.5](docs/archive/changelog-0.5.md), [0.4](docs/archive/changelog-0.4.md), [0.1 to 0.3](docs/archive/changelog-0.1-0.3.md), and before 0.1.0, day by day,
[docs/archive/history.md](docs/archive/history.md).

## [Unreleased]

This is to be 0.6.0. It says what changes for an app; [each change as it was made](docs/archive/changelog-0.6-in-full.md) is in the archive.

### To upgrade from 0.5

- **Put `await` before `s.read`, `s.write`, `s.open` and `s.list` wherever your own code calls them**, in tests and scripts too. The guide has
  every call that changed ([A database is brought forward](docs/guide.md#a-database-is-brought-forward)). TypeScript misses a write that lacks its `await`, and
  a refusal of it then ends the process, so run Bun's type-aware lint as well. An app that only starts and serves changes nothing.
- `s.who`, `s.current` and `heldPass` throw, and say what to write in their place. The `Async` names still work, and go in 0.7.
- A migration on SQL that is a function now runs whatever features the app has, and on PostgreSQL. Try it on a copy first.

### What is new

- A member's row shows their link as a QR code, for a phone.
- `LINK_HOST`, or `linkHost`, gives links a host name that other machines can open. `address(path)` in `catboat/thing` makes one.
- The doc `members` says `ended` for an invitation that is past its end, and the row offers another.
- `s.hear` may wait for another write of the app. One that says `writes: false` hears no writes, and those of a page are then told together. Where
  an app hears them, each waits until those before it are answered, so what the app answers comes in order (672).
- `s.open` takes `onOpened`, a snapshot store's `commit` can be told of a change that is kept, and a provider of your own can have `mayHaveEnded`
  and `hashed`. `AuthStore`'s `createSession` takes the account. An app that doesn't use these changes nothing.

### What behaves differently

- Writes that come together are told together. On PostgreSQL, 40 people writing at once with 58 pages open take about 0.12 s, where it was 0.9 s.
  One write by code, to a doc of theirs that is open, takes as long as it did but for 0.03 ms on SQLite and up to 0.7 ms on PostgreSQL. Ten asked for at once
  on PostgreSQL take about half as long again.
- `s.write` answers what that write itself changed. What other code wrote just before is told to the pages, and isn't in the answer. That is what the
  time above is for: each such write is read by itself, where several were told, and answered, from one reading.
- Things that a view's `sort` puts in one place now go by kind and key, so they may show in another order than they did. Give each a place of
  its own to choose.
- A thing that a view gives twice is one element on the page. One that moves between two tables of a `union all` stays on it.
- A view that fails keeps nobody from being told of the others.
- A database or bucket that can't be reached is answered with `503`, and nobody is signed out by it.
- A server that stops makes every write it has heard, and tells it, first. An `s.hear` that never answers holds the stop up for 5 s, however many
  messages it leaves (685).
- On PostgreSQL a provider of your own is asked about each open page at each telling. One that makes a query for each takes about 37 ms for 200
  pages, where it took 9. On SQLite, an `auth` of your own that answers with a promise can't be asked then, and closes the page.
- An open doc of short things takes less memory, and one of long texts more: 200 KB for 100 texts of 2 KB, where it was 35 KB.

### Who sees what

- A page whose link or session has ended is closed before it is told anything more. On PostgreSQL that is so where only its time has passed.
- A session is kept only as a hash in the tables of passes and Previews on PostgreSQL. A page that was open during the upgrade loads again by itself.
- Somebody invited again, to sign in with another account, can't be let in by the old one.
- On PostgreSQL, a member who has signed in with an account can be removed.
- An assembly is approved only from a page that shows the draft as it is now.

### In the repository

- The code is laid out by feature, each in one folder of `src/`. What an app imports has the same names.
- A step is finished by a red pass and a green one (`CLAUDE.md`, A finished step is reviewed), which leave tests and lines in the list of what is
  open, and no numbered reviews.
- `catboat/postgres` loads none of what starts an app on SQLite, so it can be built as CommonJS. An app
  on PostgreSQL compiled to one file tries an assembly, where it started a second time. A start asks once where files are kept.
- Code's write to an open doc reads it once, not three times (in a bucket, still three). A page that is only looked at keeps less of its docs in memory (690). On PostgreSQL
  a write is answered with what a deferred trigger did (678).
- What brings a 0.3 store's assemblies forward is one file (`src/assemblies/carry.ts`), and so are their routes (`routes.ts`). `docs/contracts.md`
  draws which layer uses which.
- A feature gives an agent tools of its own (`tools`), and the door names none, so a new one needs no change there. Two
  tools of one name stop the start, and so does one that takes a `trial`. `mcp()` is called as it was, and an app has the same tools (699).
- [What is open](docs/open.md) is one short list. The changelog is short again, and the long one is archived.
