# What is open

What catboat does wrong, and what could be simpler. What it leaves out on purpose is in [deferred.md](deferred.md).

Each line is a todo: its number, the phase of the [spec](spec.md) it is in, and what is so. A new one takes the next number, which is 707. One that
is done goes from here in the commit that does it, with a test that fails without the mend. The numbers up to 698 are told at length, with how each might be
mended, in [the archive](archive/todo-open-0.6.jsonl).

## Faults

Most need two things to meet at one moment, or an app to do something unusual.

### Writing and being told

- **613** (`triggers`): Where a view gives one thing keyed `1` and another keyed `"1"`, a write to one changes both.
- **696** (`write`): On SQLite, what an app's `around` hook wrote before a write that is then refused is kept. On PostgreSQL and in a bucket it goes with the write.
- **660** (`write`): A server that is handing its bucket over answers a write as failed where an upload meets a passing error. It doesn't try again, though it could, and the write may have been kept.
- **682** (`delta`): The answer to a write can hold a change of somebody else's, made between the two readings of the doc by code that takes no turn (`lock: false`) or by another program. On PostgreSQL it can be any other server's, where a table that was written has a deferred trigger.
- **659** (`delta`): Where a write is kept and the connection is lost before it is told, whoever wrote it isn't answered with what changed in other docs. The pages hear a second later.
- **691** (`publish`): A page that is sent only the first of two changes, as its connection fails between them, can stay behind if the second is then taken back.
- **692** (`delta`): Where one part of a view gives a thing twice, and the two swap what they say, no page is told.
- **697** (`delta`): A thing whose `fields` become NULL goes from an open page, though it is there when the page is loaded again.
- **694** (`triggers`): On SQLite, what `mutate` writes inside a transaction of the app's own is told before it is kept. If the app rolls back, the pages show what never was until the doc next changes.
- **695** (`triggers`): On SQLite, after a rollback that took catboat's triggers away, some tables can be taken to have theirs still. Writes to those tables are then told to nobody.
- **703** (`triggers`): On SQLite, a write that adds a row to a table and then takes all its rows away is said to have changed nothing, though there were some before. No page is told until the doc next changes.
- **693** (`triggers`): In a bucket, what code writes with `s.db.run` outside `mutate` is shown to the pages and lost at the next start.
- **680** (`socket`): An app's second hearer is still told a write of somebody who was shut out while the first hearer was at work. The store refuses the write itself.
- **676** (`door`): Agents that call without a pause keep `s.drain()` waiting, where the app doesn't refuse new calls first.
- **704** (`socket`): A page that goes on talking can keep `s.drain()` waiting up to three times over, as it asks three times for what has been heard so far to be answered. It is so only where an app calls `s.drain()` itself with pages connected.
- **705** (`write`): On PostgreSQL, where code writes for a page (`s.write(me, message, page)`) and that write replaces the page's own link, the code is told that the doc couldn't be read, if a table that was written has a deferred trigger. The write is kept, and the page goes on with its new link.

### Who somebody is

- **689** (`who`): On PostgreSQL, a page whose link runs out just as a change is being told may be sent that one change before it is closed.
- **666** (`who`): Where an app's people sign in with accounts, a guest who changes their own link is shut out. The new link works.
- **698** (`who`): A guest whose `who` is the word "null" isn't seen to be shut out while their page is being filled.
- **609** (`who`): An open store that was given a wrong key first refuses the right one. A new process takes it.

### Pages and examples

- **617** (`component`): One doc that can't be read stops its whole page from being served, with a 500. Over a socket the other docs go on.
- **621** (`dom`): An address with a broken `%` in it stops a page's routing.
- **700** (`component`): The page's styles for the parts of catboat's own elements (`catboat-doc ::part(row)`, `name`, `words` and others) reach an app's elements inside a doc too, where they have parts by the same names.
- **706** (`dom-change`): A thing at a doc's top that goes into another while somebody types in it is the same element there, but the field loses the keyboard, and what `fillIn` shows in it is the saved words again. What was typed and not yet saved is lost, unless its form has a Save button.
- **612** (`component-again`): In Lists, Undo can share a list with the wrong person: where somebody a list was shared with changes their name and another member takes it, undoing the end of the sharing shares it with the second.

### Compute

- **611** (`apps`): Where compute was off as a member was taken away, their cells and credentials stay in the store, and a formula over every member (`/*/x`) still counts the cells. Where undo was off, what it kept of their changes stays.
- **616** (`apps`): A formula can make more than a million characters or parts in one step, by `replaceAll`, `replace`, `flat` or `flatMap`. It isn't mended yet. The mend goes in shinko, and is then brought here.
- **627** (`apps`): Where a source's question changes and the server then stops, nobody is told that the post for the first question may have been charged for.
- **628** (`apps`): Two ends of a post are told wrongly: an answer that came and couldn't be kept is said never to have come, and a post whose place was taken by another source that is since gone says nothing.
- **661** (`apps`): From reading, not seen: on PostgreSQL, as compute's sources stop or move to another server, a write may be logged as failed, or two servers may ask at once.

### Assemblies, files and starting

- **669** (`frame`): A page whose session ends as it opens a doc in a Preview is still sent that doc, from the Preview's own copy.
- **620** (`trial`): From reading, not seen: on PostgreSQL, a trial that can't copy the app's tables fails in words of its own fault, and leaves what it had copied.
- **662** (`files`): On PostgreSQL the hourly sweep of files can deadlock with SQL that makes the views again, such as an approval. PostgreSQL refuses one of the two, and it can be done again. Seen only between tests.
- **607** (`stands`): A start that is refused has touched the file by then: it makes one that wasn't there, and keeps its lock until the process ends.
- **618** (`apps`): A store from before 0.3.16, of an app that isn't a Blank, is refused in SQLite's words (`no such column: label`). The guide says what to do.

## Could be simpler

These work as they are. Most are what is left of [review 112](archive/reviews/112-873564c.md), of `src/` as a whole before 0.5.0.

- **546** (`apps`): Compute, the trail and undo each take the app's SQL only to add their rules to its end. Each could give its rules, and members put them together.
- **548** (`apps`): `members()` does some of compute's work: it looks for compute's table, makes its index and encrypts its credentials.
- **549** (`apps`): `remake` is a function with three more functions put on it. It could be an object of four.
- **550 and 649** (`apps`): `catboat()` and `mcp()` take up to six arguments by place, and some names that an app imports don't say what they do (`making`, `left`, `seals`, `plain`). Changing either changes what an app calls.
- **553** (`apps`): What a store must do is said in two places: `DocStore`, which an app sees, and some twenty functions kept beside it.
- **555** (`query`): Which SQL asks for the docs is chosen by timing three ways as the app runs. One way would be simpler, and slower for a very large app.
- **558** (`component`): The panels for cells, credentials and needs draw their rows by hand, and not as a doc's things are drawn everywhere else.
- **559** (`dom`): The look of assemblies, the trail and undo is in `page.css`, which every app is sent. Each element could keep its own.
- **560** (`component-again`): What a person is typing is kept through a redraw in four ways.
- **561** (`apps`): `src/preview/code.ts` holds two things that only tests use.
- **566** (`trail`): The trail keeps a table to give its view one number, which could be written into the view.
- **569** (`frame`): SHA-256 is written by hand, as a page on plain http has none.
- **575** (`apps`): Some 480 lines (`src/assemblies/carry.ts`) bring a 0.3 store's assemblies to 0.4, by patterns. When they can go is Peter's to decide.
- **577** (`trial`): Importing `catboat/assemblies`, or calling `postgresApp()`, runs a trial and ends the program where `CATBOAT_TRIAL=1` is set.
- **580** (`frame`): Preview could be an element of its own, which an assembly's row opens.
- **647** (`dom`): `<an-assembly>` is a row and its Preview in one element, some 300 lines whose states have to be kept in mind together. It goes with 580.
- **581** (`trial`): A start checks that catboat's own documents are laid out as it expects, which a test could do.
- **583** (`apps`): PostgreSQL has a second copy of most rules in SQL. Some could be one text for both.
- **585** (`triggers`): On PostgreSQL what a view reads is taken from the words of `explain`. If a later version words it another way, pages would stop hearing of writes, and nothing would say so.
- **587** (`apps`): On PostgreSQL each server keeps every member's cells in a SQLite copy in memory. A write could read only the cells it reaches.
- **588** (`apps`): Every app on PostgreSQL loads the move from SQLite, which one script calls.
- **590** (`assembly`): `examples/assemblies/as-code.ts` takes Lists apart by patterns to make an assembly of it.
- **591** (`apps`): Japan's and Northwind's maps are drawn by two programs that do the same.
- **646** (`apps`): The `Async` names (`readAsync`, `writeAsync` and the rest) go in 0.7.
- **648** (`apps`): On SQLite a need is set up by statements that are right only in their order (`needs.sql`).
- **650** (`apps`): `undoOptionsOf` is kept only as an app may import it. It goes with the next version that breaks something.
- **701** (`apps`): A feature's tool reads and writes for its agent by giving `who` and `link` itself (`AgentTool`). A `read` and a `write` that have them already would leave it no way to forget. The first tool that reads or writes a doc is to have them: `file_path` does neither.
- **702** (`apps`): A feature that turns itself off once it is made, as compute does where an app has a doc called `cells`, would still have its tools at the door. Compute has none.
