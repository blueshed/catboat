# History

The changelog as it was kept until 0.1.0: each change, newest first, in the words of its day, quoting Peter
where it was his. From 0.1.0 on, what changes is in [CHANGELOG.md](../../CHANGELOG.md).

## Before 0.1.0

- **A notice is a toast, said once** (Peter: "why the notice at the bottom? That is a developers message not a
  users", "but why is it not a toast that disappears and is only sent once?", "Yes, build all three"). A thing's
  notice (`said`) is said at the page's top, in `#said`, and fades and goes after a few seconds (held while the
  pointer is on it); a refusal keeps the line at the foot, `#no`, until something is written. The last assembly
  approved (`a-change`) is said once in a browser, which keeps what it was told in its storage; a frame trying an
  assembly has none, and says it as it is drawn. Brought forward (`blank:forward`) says nothing to whoever uses
  the page, as nothing they see changes: its words were for whoever approved it. And a Northwind product's
  suppliers are JSON again on Linux, where Bun's SQLite says JSON from a subquery as text (`json()` around it):
  `verify` failed there on `main` and `live` at 8fc0a1c.

- **A store is one server's at a time** (Peter: "windmill had a pid file and stored it in .run - I think that was
  good server practice?", "Build it"). `database(file)` says which process has the store, and on which machine, in
  `<file>.pid` beside it, and a second server started on it is refused in words while that process lives: two would
  each step it forward and sweep its files, and a write through one never reached the pages open on the other. One
  left by a process that has gone, or by another machine (a container before this one), is taken over. Beside the
  store, not in `.run/`, because each app has its own.

- **The spec's picture is read on a dark page** (Peter: "spec.svg does not respect light and dark in it's css"). An
  SVG shown as a picture sees the system's light or dark, not the page's: in a dark editor on a light system it drew
  light with nothing behind it, and its title, legend and loop names were lost. It draws its own background, light or
  dark, as a rectangle behind everything: a background set on the `<svg>` itself isn't drawn by every viewer.

- **What is deferred and what is a todo are apart in content, not only in number** (Peter: "It's not the numbers
  its the content"). `docs/deferred.md`'s section A no longer carries todo 12's ways and history (they are its note's):
  it points to 12, and keeps only what is deferred, 122 and 14. Section 1 says 14 and 26 are deferred, and where each
  is revisited.

- **Review 023** (`feedback/023-24c2ccc.md`, an outside Gemini, of the fourteen commits since review 022): nine
  findings, todos 136 to 144 (its 135 to 143: 135 was deferred's), each mended (Peter: "please read and implement
  review 023"). Only a member tries an assembly: a guest by an app's own link is told so; a write that says
  `open: 0` is a write, and refused on who's in; the trial takes whose page it is from lightsail (136). Try's pass
  reads a file through the copy's docs and keeps none, and `doc.keep()` in the frame says so instead of throwing
  (137). `bun run bench` no longer waits for ever on lists' page, and fails in words if a page never draws (138).
  Approving where the app's `approvers` are nobody says so, where it said nothing the page took as done; an agent
  is said to approve none (139). Try's frame has who's in in its corner, as blank's page has them, and a row taken
  off the page while Try is open lets its copy go (140). A file is recorded once the store has kept it, and kept
  again while nothing holds it, is unheld from then (141). Each doc's write says `wrote`, so `lightsail/said`
  clears the line on a page's own write: the clears by hand in lists, spec, the café, Northwind and tasks are gone;
  `a-change` says its words once it is on the page (142). Blank reads who's in at its start, and the product's
  supplier isn't set again under someone choosing (143). Stale sentences in the spec, the guide, the skill and the
  frame, and a paste in this file, mended (144). And a blank story test that read the code before its Approve had
  landed (4 runs in 10 failed) waits for it.

- **Todo 12 is said only as open** (Peter: "Yes, take it out"). `docs/deferred.md`'s section A no longer lists it
  among its deferred todos; its words still point to it, open.

- **Keeping a new file reads every doc only near the limit** (todo 115; Peter: "Yes, defer it"). Which files a doc
  holds is read of every doc, so it is read only when all the keeper has kept, held or not, would be past what they
  may keep unheld: at 300 people with a list each, keeping a new file took 52 ms, and takes 0.2 ms. Each agent's
  link having a limit of its own is deferred, as 135 (`docs/deferred.md`, F).

- **The skill says what an agent growing an app from blank was left to guess** (todo 132; Peter: "Finish 132
  first"). blank.md says how blank starts and its door's protocol, which of SKILL.md's steps an assembly takes,
  and what a step file is for; elements.md says `drop`, `asks`, `ask` and `$` as `Thing` does them, and hides a
  control by its fields in the stylesheet; writes-and-rules.md says whose `who` a trigger reads, and `asks`'
  columns; page-and-routes.md says how a thing's own fields are drawn. Try's frame now reads who's in from its
  copy, so a page that offers a control by who's in shows it there as it will; it still isn't written there.
  The members list draws its fields' focus rings whole (Peter: "focus ring is clipped").

- **Blank's Try takes forms and dialogs, and Approve is offered to whoever approves** (todos 133, 134; Peter:
  "complete your work or be honest about it"). Try's frame lets a form submit and a dialog's buttons answer
  (`allow-forms`), so a page tried there works as it will. Who approves is the app's view `approvers (member)`,
  in place of a trigger: the rule reads it, and the assemblies doc says it to each (`approves`), so Approve isn't
  offered to a member it would refuse. Blank's says the first member, refused in words naming them.

- **What is deferred is said in `docs/deferred.md` alone** (Peter: "they cannot be in todo if they are in deferred").
  The 31 deferred lines are out of `todo.jsonl`; each is still said in `docs/deferred.md` under its number, which
  isn't used again, and CLAUDE.md says so.

- **The examples' deferred gaps, built** (Peter: "I ask claude to fix thing only bits are fixed and nothing gets
  ticked off"). Spec's page replaces the link of one you invited, by the ↻ beside them (todo 23); a point changed
  after you ticked it says what you agreed to, "You agreed to “…”", until you tick it again, kept in a table
  `agreed` and said to the door as the point's field `agreed` (todo 29). On a phone the café's order keeps its next
  step (Ring in, Run, Take money) at the foot of the screen, under the thumb (todo 31). Lists' item file is a chip
  with a × that takes it off, asked twice (todo 38). Northwind's product page chooses its supplier, or nobody, from
  those its doc says to whoever keeps products (todo 69). Each looked at at a desk and on a phone, and tried with
  real clicks.

- **Tests that passed for the wrong reason, mended** (todo 84). The route test asks the page which rows its rule
  marks, among rows whose keys differ, not the stylesheet's text; a page that asks by `confirm`, `alert` or
  `prompt` in any page test is refused as it is left (`tests/dom.ts`), in place of searching the source; and
  `bun run bench` times a tick on lists' page too: clicked, sent by its socket, written, told back and drawn.

- **An app starts by two calls, and its page's line of words by one import** (todo 80; Peter: "yes, build 80").
  `lightsail/app` gives `database(file)`, the store opened with lightsail's pragmas, and `app(db, sql)`, the
  members around the app's SQL and lightsail on them, sealing links with the same secret; it reads ROOT_TOKEN and
  LINK_KEY, and says `dev`, once for every app. An app's own steps go between the two. `lightsail/said` says a
  refusal (`no`) or a notice (`said`) in `<p id="no">` and clears it once something is written, in place of the
  same lines in seven places; an assembly has `say` in reach as it has `lightsail/thing`. Blank's line now clears
  after a thing's own write too, not only after who's in is written.

- **The skill, tried by a fresh agent** (todo 70). It built a community garden into blank from the skill alone, with
  a browser, at a desk and on a phone, and stopped at Approve. It worked; where it guessed is todo 132, and blank's
  Try frame refusing forms and a dialog's buttons, and Approve shown to a member who can't, are todos 133 and 134.

- **Blank's Railway links needn't be replaced** (Peter: "it is a sample railway installation so that we can test
  on the iphone"). Todo 53 is closed.

- **What was left after 59, mended** (Peter: "fix thos outstanding issues").
  - **A script waiting on one that waits too runs once.** A script that ran called each one waiting from a list
    taken before it began; one run by another as it ran was called again from that list. Old tasks (waiting on
    lists' `home-page.js`, itself waiting on `a-list.js`) drew its nav and its page twice.
  - **The café's store from before starts.** Its step "members are lightsail's" dropped four views by name; a store
    had one more (`document`), and the rename, checked, failed on it. It drops every view, as each is made again.
  - **Aisles written again leaves out its step.** Lists written again takes aisles off the page (its SQL and its
    item are aisles' own); aisles written again put back its step, which had run, and failed (`table aisle already
exists`). `bun run blank:aisles` leaves the step out where aisles are already there.

- **A picture is drawn in a frame trying an assembly** (todo 59). The frame has no origin, so no cookie, and
  `/file` refused it. Now a trial gives its frame a pass, as the door gives an agent one, good while the frame has
  its copy; the frame reads each file by it. A pass says what it holds by (`pass(s, me, holds)` in
  `lightsail/files`): the door's, while its agent's link opens; a trial's, while its frame is open.

- **A look is the stylesheet's, not a script's** (todo 123, Peter: "what about 123 - is it really that hard?").
  Who's in wrote a `<style>` into its shadow root so that `hidden` beat page.css; now page.css hides what isn't
  offered by the element's own attributes (`as="list"`, `agent-invite`, `no-agents`). A task's step set
  `style.display` on "Also waits on…"; now it is shown by its part's name (`join some`), as its `needs` is.

- **Assemblies hear the socket, and don't take it over** (todo 121, Peter: "121 sounds like bad code"). They
  replaced lightsail's socket handlers with their own, reading each message again and asking again whose it is.
  Now lightsail lets a part hear each message first, read once and known whose (`s.hear({ message, close })`, as
  `s.around` is for a write): a trial's are taken for its copy of the store, and the rest are lightsail's.

- **One way for each** (todo 79; Peter: "I asked you to do 79").
  - **One router.** Lists, spec and the café open by `route()` as Northwind does: `#/list/3`, `#/spec/2`, `#/order/5`
    (Peter: "Let them go", of the old addresses). Their rows no longer watch the address; the open one is marked by
    `route()`'s rule alone, a blue background where it was blue words. A way back the nav doesn't name keeps the
    page's own words for it (`Lists`).
  - **One row that is a link** (todo 54, Peter: "surely 54 is not so difficult?"): `part="open row"`, its link, bold
    and hover said once in page.css (`::part(row)`), apart from Northwind's and tasks' `open`.
  - **One field editor**: `Thing`'s `edits(input, name, read, shown)`, which `names`, `counts` and Northwind's
    `Fields` use. **One Return-to-add**: `typed(input, write)` in `lightsail/thing`, for lists, spec, the café,
    who's in, Northwind's category and tasks.
  - **One module reader**: `IMPORT` in `lightsail/script`; lists' assembly keeps its imports, as Northwind's does.
  - **Links sealed by the `link` view**: a secret said for the first time seals every link it says, where it stands
    (a table's `token`), and a start checks them all; the café's own sealing is gone. Todo 79's detail corrected:
    Northwind's customers' links were sealed already.

- **A clock, an assembly with no SQL** (Peter: "Nothing crosses the socket per tick"). `examples/assemblies/clock/`
  is a page at `/clock` and `<a-clock zone="Europe/Zurich">`, a web component from `Thing` that draws pips'
  Swiss railway clock as SVG in its shadow root, from a generator yielding `{ svg, delay }`, each tick on the
  second; started when it is put on the page and stopped when it is taken off; another `zone` redraws it. Written
  in by `bun run blank:in <door> examples/assemblies/clock`. Looked at at a desk and on a phone, and its socket
  watched: it sends and hears nothing as it ticks.

- **A carried page takes the link in its address first, then the cookie** (Peter: "I thought that just gave
  precedence - url then cookie"). It took the address's alone, so blank's `/clock` without `?link=` opened
  nothing for a person signed in; files already took both. One function says it for the page, its socket and its
  files (`linkOf`); a link in the address that opens nothing still opens nothing, whatever the cookie.

- **Blank's folder is blank** (Peter: "why is the blank folder not what you need to run a new blank?").
  `examples/blank/` is its server, page and look, and nothing else: the assemblies written into it, and the scripts
  that write them (`blank:lists`, `blank:aisles`, `blank:tasks`, `blank:northwind`, `blank:forward`, `blank:out`,
  `blank:in`), are `examples/assemblies/`, aisles' and tasks' files each in a folder of their own. Blank's server
  no longer borrows lists' SQL: the step that brought a store from before forward with it has run on every store
  there was, live's since 9 Dec, so its code is gone and its name kept, and its test with it.

- **The keyboard goes as the eye does in a list** (todo 11, Peter: "fix 11"). Lists' doc says the list, then who
  it's shared with, then its items, the order they are drawn, and its stylesheet moves none of them: a share added
  after the items stood above them but was reached by Tab after them. Aisles go in after the loose items, as they
  were drawn, and move nothing either.

- **A thing's fields are split once, and a doc's tree walked by one function** (todo 119, Peter: "sounds like a good
  idea"). `split()` parts a thing's fields into its own and the things they hold, and copies them only where it
  holds any; `every()` walks a doc at any depth, for the delta, the door and a doc said twice. A doc of 200 aisles of
  5 items is kept 0.65 → 0.54 ms, and its delta worked out 0.90 → 0.77 ms.

- **What an assembly adds is said to whoever uses the page** (todo 51, Peter: "yes - then 51 is done"). For a day
  after, the `code` doc says the last assembly approved (`a-change`, its `says`), and blank's page shows it on its
  line as a notice until something is written. One notice, the latest, and nothing kept per person (Peter: "I might
  open a page after a while and have five such notices!"). The spec's picture has no todo open in its sixth phase.

- **Three of review 021's mended** (Peter named them: 109, 113, 112). A file is swept once no doc has held it for a
  day, as sweeps have found, not a day after it was kept: one a view stopped saying for a moment was gone when it
  said it again. A step adds when a kept file was first found held by none (109). In a frame trying an assembly, a
  write is answered by its mark, done or refused, as on a page: it was never answered, and its refusal said on the
  doc, not the thing that asked (113). `blank:out` refuses a store whose code was made with steps, and names them:
  carried as one assembly, a step runs before the SQL that makes the tables it changes, so lists and aisles failed
  their trial in the other store (112).

- **Review 022** (`feedback/022-fbd5a3a.md`, an outside Gemini, of the three commits since review 021): six
  findings, todos 124 to 129, each mended (Peter: "yes"). A write reads what is kept of an open doc only where its
  delta is worked out (124). What is kept says a flat doc's things once, and no rev: a 1000-item list 54 → 35 kB, and
  a doc's text is parsed and hashed once (125). A member's row draws a role changed alone, the café's `front` or
  `kitchen` (126). A write made before the first socket, whose try is lost, is refused then, not when the server is
  back; the review's other case, a link shut out before its socket opens, can't be, as a socket is shut so only once
  open (127). A doc told whole takes no element without a key for a thing, and looks through its top once (128). A
  thing held two deep, changed with its holder, is told once, and a flat doc keeps the first of a thing said twice,
  as a nested one does (129). `bun run bench` counts what is kept by its things.

- **Three small mends.** The step that put stored assemblies in the library's new words has run on live, so its
  code is gone and its name kept: `src/renamed.ts`, its test and its old SQL, 440 lines (todo 116). A doc told
  whole finds each element by its kind and key at once, not by going through the rest (todo 120). A write made
  before the page's first socket opens, whose try is lost, is refused, not sent late when a socket comes (todo 114).

- **The rules Claude kept in its memory are the repo's now** (Peter: "start with lightsail"). Two tests hold
  what can be checked: lightsail takes no runtime dependency, and every `bun run` the README names is a script.
  CLAUDE.md says the rest: a control tried with a real click, a walk never on Peter's lists, every sentence checked
  against the code, docs that describe his idea in his words, an agent's change helped and not fenced, and
  `bun fmt` by name. The review skill starts from what the work makes possible. Two looks set from a script are
  todo 123.

- **Live blank keeps its own aisles** (todo 107, Peter: "1"). Its aisles, an item's aisle at the end of its words
  ("milk @dairy"), work on the library as it is now. The repo's aisles go on plain lists only, so they aren't
  written there.

- **What someone was told of a doc is kept short** (todo 78). `heard` kept every open doc's JSON for each person
  (a member with blank's drafts open, 300 KB); it keeps each thing's hash now, and the doc's rev apart, and a thing
  is known changed by its hash as it was by its text. A doc read the same by many is worked out once for them all,
  the door reads a doc without opening it, and a new thing finds its place by a Map. A 1000-item list kept 77 → 54
  kB; a write to it 0.93 → 1.20 ms, as every thing in it is hashed; one shared by ten 8.98 → 5.70 ms. `bun run
bench` says what is kept. From `steps.md`, a plan for `src/` written beside the reviews: the rest is todos 119 to
  122, and the file is gone.

- **A member's row is written once** (todo 37). Lists, spec and the café draw `lightsail/a-member`, and their own
  three rows are gone. What an app's rows say of their own is said on its members' doc: `data-asks`, the question
  before one is removed, and `data-roles`, the fields shown by name beside a name (the café's `front kitchen`). The
  row draws an agent as one. Spec's rows now offer ↻, which spec's links already allowed (todo 23); its row was
  copied before ↻ came.
- **A thing's main action is filled once** (todo 56): `page.css` fills an `action` part in the blue, with an
  assembly's Approve. The café no longer makes two buttons plain and then fills them.
- **The shared stylesheet sets no margin an app undoes** (todo 55): `#members`' margin is lists' and spec's. Its
  narrow-screen rule in `page.css` never applied, as it came before the wide one, and is gone.
- Todo 54 is still open: its rows need a name of their own before `page.css` can say their look once.

- **Review 021** (`feedback/021-2b8e212.md`, an outside Claude, of everything since review 020): eleven findings,
  todos 108 to 118. Todo 43 is closed by what it measured (a list written no longer asks the code doc again), todo
  12's detail says what is still open, and todo 39's words are put right.
- **Review 021 mended, where it said how** (todos 108, 110, 111, 117, 118). A sweep of the files that fails is said
  and tried again in an hour, and a trial's timer catches what it throws: either stopped the server, at a start and
  on the hour (108). A write by another connection to the store asks every open doc again (`pragma data_version`),
  as before todo 12's first step: a script beside the server, or `sqlite3` on the volume, was seen only at a write to
  the same table (110). The touched trigger asks in its `when` clause: 100,000 inserts 250 → 21 ms (111). The delta's
  file is `src/delta.ts` and its function `delta()`, the spec's word: a difference is what the spec says it isn't
  (117). README and `docs/deferred.md` say what is asked again now, and the guide leaves the timings to this file
  (118).
- **What a write did is known by what it is, not its words** (todo 81, from review 015). The door read "nothing
  changed" from a refusal's text, and approval was refused where `tried` began "It fails", so a message reworded
  changed what was done, and an app's own refusal in those words was misread. A write that writes no row throws
  `Unchanged` now, and an assembly that fails on a copy says so in a column of its own, `fails`, which a step adds
  to a store from before from what `tried` said.

- **An assembly taken back leaves nothing of its SQL behind** (todo 57, from review 010; Peter: "why don't we do
  that"). Its doc views went with it, but a helper view or a trigger on a table it made stayed, made by nothing:
  lists' `sees` and `a_list`, and `member_leaves`, still acting when a member was removed. Now every view and
  trigger is dropped before the SQL runs, at every start and on a copy, and made again by what says it, in one
  transaction. Tables are never dropped: what they hold stays.

- **What's typed stays when its write is refused** (todo 15, as Peter planned it). A field was emptied as Return
  was pressed, before the write was answered, so a refused name was gone. `sent(write, ...fields)`
  (`lightsail/thing`) empties them once it is done, each that still says what was sent; refused, they keep it, to
  be put right. Members, lists, spec, the café, Northwind's category and blank's tasks use it.
- **A task draws what it was told while off the page** (todo 89): `a-task` calls `super.connectedCallback()`.
- **The door says when a doc isn't there** (todo 28, as planned). `read_doc` of a name no doc has answered `[]`, as
  an empty doc does, and three of four agents asked for better. A name whose first word has no `doc_` view is
  refused now, read or written: `no doc called note/1: see list_docs`. One whose view has nothing for you is
  empty, as before.
- **A file pass ends with its agent's link** (todo 41, its bug). A pass the door gave read and kept files for its
  ten minutes though its agent's link had ended or gone. It holds the link it was given by now, and opens nothing
  once that link doesn't. That a file's name is a key for whoever once saw it is deferred (`docs/deferred.md`, §F).

- **The delta is a file of its own** (Peter: "lightsail.ts is 500 lines long?", then "go ahead"). What is told
  of a doc, from what was last told and what its query says now, is `src/difference.ts`: pure, over the two JSON
  texts, asking no store and knowing nobody. `src/lightsail.ts` keeps the store, what's open and the sockets: 491
  lines → 393. Nothing it does is changed.

- **The todos say what is to be done, apart from the limits kept** (Peter: "the latest svg I am looking at
  suggest we have a lot of to dos still to go", then yes to `tidy.md`, from another session). A todo is now
  `open`, `deferred` or `fixed`. 32 are deferred: browser and socket limits, files and links at rest, assemblies
  and the code a store keeps, a trick kept, and the examples' polish, each said in `docs/deferred.md` (§B, §C,
  §1, §E to §I) with when to revisit it, and its line points there. 22 are open, and the spec's picture shows
  those alone. Todo 41 stays open: a pass the door gave still keeps and reads files after its agent's link
  has ended. Todo 89's file is where todo 47 put tasks.

- **A write asks again only the docs whose view reads a table it changed** (todo 12, its first step, as Peter
  chose). Every open doc was asked again after every write. Now SQLite's own plan of each doc's view says which
  tables it reads, and a temp trigger on each table notes which a write changed (`src/touched.ts`); the app says
  nothing new. A change of the store's shape asks every doc. Northwind, its first member with 200 orders open: a
  supplier's contact 4.8 → 0.3 ms; an order line, which every order reads, 5.9 → 5.7 ms. Tested against asking
  every doc, over 300 random writes by every hand. One list shared on a thousand pages is as it was: which docs a
  changed row reaches is todo 12 still.

- **A file nothing holds is swept, and nobody may keep many of them** (todo 33, as Peter chose). A file was kept
  for good, held or not, so anyone with a link could fill the folder or the bucket, 8 MiB at a time. Now each
  file kept is recorded in the store (`kept_file`): one that no doc holds counts against who kept it, 64 MiB at
  most, and a day after it was kept it is swept away, at a start and every hour after. A store gives `delete()`
  as well, as Bun's files and S3's do; `s.db` is the store, for the record. Whether a doc holds a file is read of
  every doc, once each time a new file is kept or a sweep runs.

- **What docs there are is the queries** (todo 74, closed as Peter chose). Since todo 91 each doc is its query,
  `doc_` and its name's first word, and found by that alone; what else it named is its own todo (2, 10, 12, 14,
  28, 79). `list_docs`, measured again: Northwind's first member, 1,043 docs, 4.6 ms.

- **A store's code is taken out to files, and written into another** (todo 47). What an agent wrote into one
  store alone stayed there: aisles were in the live store and nowhere else. `bun run blank:out <store> <folder>`
  takes what is everyone's in a store out to a folder, a file for each name, and `bun run blank:in <door> <folder>`
  writes a folder's `.sql`, `.js` and `.css` in through a door, as one assembly, tried there and approved by a
  person as any other (`examples/blank/carry.ts`). Blank's tasks and aisles are kept as those files
  (`examples/blank/assemblies/`), not strings in a script. The live store's 9 Dec aisles are written over by the
  repo's, as Peter chose, once main is live: todo 107.

- **Trying an assembly no longer holds up its write** (todo 77, from review 015). It was tried inside the
  writer's write: with Northwind in, 71 ms the server waited, every time it was written, its words alone too. Now
  it is tried once its write is answered, on the server's next turn (Peter chose this over a Worker), and what it
  did is told as any change is; until then it can't be approved ("it is being tried on a copy of the store: look
  again in a moment"). It is tried again only when its code changes, or another is approved. A copy tried in a
  frame is the page's own, not the member's, and goes when its frame closes. An agent's write of one is answered
  with `tried` empty, and the door's words say to read `assemblies` again. That a trial reads every doc for a thing
  said twice is todo 106.

- **A trial says no value read from a row** (todo 88, as Peter chose). A draft's SQL runs over every member's rows
  on the copy, and its tried words carried SQLite's own text, which SQL can fill with any value it reads: a
  `raise` built from a row, or a JSON path SQLite quotes back. Now a rule's words are said where the SQL or an
  assembly's code says them, else "a rule refused it, in words its SQL doesn't say", and a quoted value only where
  it is written, else `'…'`; a thing said twice is said by its kind and its doc's view, never its key. The copy
  seals by a secret of its own, made at each start, so nothing sealed in the store opens there. That a draft runs
  or fails still says one bit of a row to its writer: todo 105.

- **A write is answered to the thing that asked** (todo 86). A refusal named only its doc, so two writes on one doc
  couldn't be told apart, and the element that wrote never learnt it failed. Now a write carries a mark of the
  page's own, and is answered with it to that page alone: `{doc, done}` once what it changed is published (Peter
  chose a write that goes through answered too), or `{doc, no, mark}`. `doc.write()` and a thing's `this.write()`
  answer `""` or the refusal's words, and the refusal is a `no` on the element that asked, which bubbles to the
  page's line as before. What changed is still published to every page, never the answer. A socket gone before
  the answer says so: "That wasn’t answered: look before you write it again." Todo 15 can keep what is typed
  until the answer now.

- **A socket that comes back puts each doc right where it stands** (todo 75, from review 015). It emptied every
  doc and drew it again, one thing at a time: Northwind's 830 orders, 4,150 draws, and what was typed, a dialog
  and the scroll gone each time. Now the last message of every change carries the doc's `rev`, and the page keeps
  it. A page that has a doc already (arrived filled, or its socket come back) opens it with its `rev`: still so,
  it is told nothing; else its top, whole, in one message, which it puts right by key in place with the code that
  draws a thing's children. A thing no longer there is `gone`, as one removed is. `{clear}` is no more.

- **A new thing is put where its doc orders it** (todo 68). A thing new at a doc's top was drawn at its end, so an
  order just taken showed at the bottom of Northwind's 830, and its `route.ts` moved it with a MutationObserver.
  Now the publish says where it stands: `after` the thing before it as the doc's JSON orders them, or `null`,
  first; where it is last, nothing, so most messages are as they were. The page puts it there, and Northwind's
  observer is gone. The door's answers to an agent are as they were.

- **A page may mark a thing, and the mark stays** (todo 76). A drawing took away every attribute a thing's
  fields didn't say, so nothing but a field could stand on its element. Now it takes away only those it drew (what
  the server drew is read before a page's script runs), and a page's own attribute, or an element's, is left.
  Fields stay attributes, `title` and `hidden` among them, as Peter chose. An element reads a field as a yes,
  `this.yes("open")`, or a number, `this.number("qty")`, in one place (`Thing`), in place of the `=== "1"` and
  `Number(…)` written by hand in `src/` and every example.

- **A list is reset, and an item asks before it goes, by a second tap** (Peter's plan, in `todo.md`, now done and
  gone). `Thing` has `twice(trigger, write, sure)`: tapped once a button says `sure` (its part `armed`, filled red
  as a dialog's default is) and tapped again it writes; left, Escape or three seconds put it back. `drop(label,
sure)` asks so, for something small a dialog would make too much of; `drop(label)` and `asks` are as they were.
  In lists, an item's × says "Remove?" first, and the list's head has Reset, shown only while something on it is
  ticked: anyone it's shared with may reset it, as they may tick, and it unticks everything (`{"reset": 1}` on the
  list, which the door's words say). Its name is still its maker's alone. The plan had the list say `done` when
  anything on it was; the page knows that already (`#list:has(an-item[done="1"])`), so a tick still changes one
  thing, and nobody is sent the list's head again for it. Lists in blank has it once its assembly is written again.

- **The library says the spec's words** (todo 91; Peter: "First law of language - distinct!"). A thing is a
  `kind`, a `key` and its `fields`, everywhere: each doc's view is `(who, doc, kind, key, fields)`, a thing held is
  `json_object('kind', …, 'key', …, 'fields', …)`, a trigger reads `new.fields` and `old.key`, the message and the
  door's tools take `key` and `fields`, and a page writes `write(kind, key, fields)`. The view joining every doc's
  is `docs`, not the browser's `document`; what seals links is the `secret` (`lightsail(db, secret)`,
  `members(db, sql, { secret })`), and `LINK_KEY` stays the operator's name for it. Every example, test, the
  guide, the README and the skills say so. A store's assemblies are brought forward once, by a step ("things say
  key and fields"), as Peter chose: `src/renamed.ts` reads their SQL as tokens and renames only lightsail's
  words, never a table's own `id`, a string or a comment, and an op shown to an agent in words; what waits is
  tried again. Tried first on a copy of the live blank store (Peter: "It is a test site and part of our
  development"): every doc, opened for every member and agent, says what it did before but for the rename, on a
  Mac and in Linux. A page loaded before the change is refused a write by `id` or `body`, and told to load again.

- **An agent names and removes no member** (todo 13; Peter chose to refuse both, for any agent). Through the door
  an agent could rename the member it acts for and remove those they invited, and Root's agent could remove
  anyone. Now `name_member` says "an agent doesn't name members" and `remove_member` "an agent doesn't remove
  members", for an agent acting for a member and for a member that is itself an agent; `yours` is none to an
  agent, so nothing offers it. The guide's rules and the examples' door words say so. The spec example's test of a
  name changed on every point now has Root rename itself, as Claude can't.

- **The gate runs on Linux for `main` and `live`** (todo 67, from review 013). `.github/workflows/verify.yml` runs
  `bun run verify` on Ubuntu, with the Bun `package.json` names, on each push or pull request to either branch.
  Tried in Linux before it was written, it found what it is for: three Northwind tests failed there, and passed on
  a Mac. A category's `products`, an employee's `bosses` and an order's `shippers` were subqueries not wrapped in
  `json(…)`, so Linux's SQLite (3.54.1) gave them as text; wrapped, as the query reference says, all pass on both.

- **A thing at a doc's top makes an element only if its kind is an element's name** (todo 92, from review 017;
  Peter: "Yes, do that"). One test of a kind, `element()` in `src/attrs.ts`, is asked by a thing held, by the
  filled page's `tag()` and by the page's `hear()`: a query answering kind `script` or `img` puts nothing in the
  page, on the server or in the browser, and the page never asks `createElement` for a name it would throw on. A
  field called plain `on` is kept, as todo 85 said: only `on` and letters is a handler's name.

- **Review 020** (Gemini, `feedback/020-dc9fa44.md`, of `a5cfc97` and `dc9fa44`; Peter: "please read 020"), all
  five findings mended, todos 100–104 fixed. An agent is told to say a page's own style where its element is,
  `:root:has(customer-page)`, as nothing is inside it (100). Each fact is said in one place: `src/assemblies.md`
  stands whole, as the door serves it; the guide says how assemblies work and takes what one is from the spec;
  `reference/blank.md` keeps only blank's own; the guide owns the trust network's rules and the query reference
  the speed rules; CLAUDE.md points to each file's opening lines and `package.json`, 138 lines to 65 (101). The
  door's skill says doc, the query's reference is `query.md`, and the spec's trial says a web component broken
  before an assembly doesn't fail it (102). The server reference says `lightsail(db)` asks `link` (103). The trial
  finds every import circle, so one already broken hides no new one; blank's `page()` lifts an import with a word
  after it (104).

- **The skills speak the spec's words** (Peter: "Mostly is not good enough"). The `lightsail` skill calls its step
  and its reference on docs in SQL the query, as the spec's phase is, and says each doc's view where it said the
  view; a thing said twice differently fails an assembly's trial, not "the change"; the door's words are the app's
  "in two", and a review counts lines in each file, not each part.
- **Each fact is said in one place** (Peter: "why waste context when good structure improves performance"). The
  `lightsail` skill's `SKILL.md` is the way in, 97 lines to 60: what an app is, the steps, the map, and its
  references by step. Its words table, which repeated the spec's and had drifted from it, is gone: the words are
  `docs/spec.md`'s, and the few of a builder's own were in the references already. Its server code, which had
  drifted from `reference/server.md`'s, is said there alone, whole (a step, the secret, a carried page); and that
  reference says the door takes its words as text, as it does now. `reviewing-lightsail` points to the skill's
  references for the contract and the tests, and its `delete` lens asks for anything said twice. CLAUDE.md says
  the rule.

- **The spec is an intro to build, not a history** (Peter: "I want an intro to build not a history lesson"). The
  film's names for the phases, the sayings quoted as justification and what was are gone from `docs/spec.md`. An
  assembly is said by what it is chiefly for (Peter: "its primary purpose is to migrate the database, add a component
  or several and to add a description for the skill so that agents can understand the change"): a migration, a web
  component or several, and a description of the change in the `skill` doc; it may bring styles too. Nothing in the
  library changed for it.

- **Review 019** (Gemini, `feedback/019-07e0a80.md`, of `07e0a80`; Peter: "019 is here"), all six findings mended,
  todos 94–99 fixed. A store brought forward keeps no constraint of before: a step, "code is named as the library
  names it", makes the code table again as `assemblies.sql` makes it, which lets a page's html and an agent's words in
  by name, so a store's leftovers can be taken away, while the rules refuse them anything but `""`, and only where the
  store holds one; and taking back an assembly that would put one back is refused, in words (95). The trial reads
  every web component as it would stand: one importing from a script taken away, or a name it doesn't export, or in a
  circle, fails, and what was so before the assembly is not its fault (94). An approval lets every copy someone is
  trying an assembly on go, to be made again of what is everyone's (96). A style changed is changed where it stands,
  keeping its place among the others (97). A doc a web component puts in a carried page carries its link to files as
  the page's socket does; blank answers 404 for an address that names no page (`/favicon.ico`); a page may be named
  in words joined, `/my-orders` placing `<my-orders-page>` (98). The door takes its words as words; a page's import
  over many lines is hoisted whole; a page's own `:root` is said as `&` under its element; blank.css and the spec's
  building 6 say what is so (99). Rehearsed on a copy of live blank's store, read and let go: the step ran, `blank:forward`
  tried with no row lost and approved, every row kept, and taking it back refused.

- **Review 018's addendum** (Gemini's second pass over `docs/spec.md`; Peter: "please read gemini's addendum to
  018"), its six loose ends mended in the spec. The write is a thing added, edited or taken away, by a person or
  their agent, and the websocket's message has no key on an add and `null` fields on a removal. Code is one thing:
  migrations, web components and styles by name, what an assembly holds and, approved, what is everyone's; to approve
  is to make an assembly everyone's, and a name given nothing is taken away. The approval takes an assembly that
  passed its trial, and the trial gives the rows each table lost or gained, and the tables new. The query says a
  doc's view is `doc_` and its what's first word; the delta takes a write that changed the tables, and a refusal or a
  write that changed nothing goes no further. The trial fails an assembly after which the store answers no `members`
  or `code` doc, or not every assembly waiting (it said "from the page"). A link of the app's own, carried in a
  page's address, is said beside a person's and an agent's. And the query, again, says how writes meet: one at a
  time, in the order they arrive; different fields of one thing both stand, the same field the later, unless the
  app's trigger checks what the writer was shown, as an approval does.
- **An assembly is a migration, web components and styles, and nothing else** (Peter: "this is really bad: Todo 93
  is still open, so the spec and the library disagree"; todo 93 fixed). The library no longer takes a page's html
  (`page.html`) or an agent's words (`lists.md`) as code: written with something in it, either is refused in words.
  A page is a web component: `lightsail/code` places the element named for the page's path (`<home-page>` at `/`,
  `<customer-page>` at `/customer`), and the web component that defines it (`home-page.js`) draws what the page
  holds just before itself, as the body's own, so `page.css` and an app's stylesheet lay it out as they did. What an agent is told of the app is its migration's, the `skill` doc, which the door
  read already. `code` is its migrations, then its styles, then its web components; a bearer who isn't a member reads
  the web components and styles. A store from before shows what it held of either as `a-leftover`, until an
  assembly takes it away with `""`. Blank's assemblies are written so (`examples/blank/as-code.ts`): lists' words are
  its `skill.sql`, and its page `home-page.js`; tasks put their words beside lists' and their places beside lists'
  page by a script of their own that imports it, so approving tasks reloads no page; Northwind's two pages are two
  web components, its words its `skill` doc's after whom an agent works for, and a customer's look is said under
  `customer-page`. `blank:forward` brings a store from before forward by one assembly, as a person approves it: a
  page's html and script its web component, its own look said under it, its words the `skill` doc, and what they
  were taken away. Its test starts from a store made by the library's SQL as it was at `7311fb3`, as live blank's
  was. An assembly's row shows its code under `::part(code)`, each in `::part(lines)`. The spec, the guide,
  CLAUDE.md, what an agent is told at the door and the skill's `reference/blank.md` say so, and the spec's note that
  the library still took them is gone.
- **The docs are the spec, the guide and what is deferred** (Gemini's tidy-up). `docs/architecture.md`,
  `docs/cafe-spec.md`, `docs/members-ui-spec.md`, `docs/spec-story.md` and `docs/things-in-things.md` are gone (in git
  at `7311fb3`); `docs/deferred.md` is held to the spec's words (`doc_` views, docs, `lightsail`, not `simple`). What
  pointed at them points at the spec or the guide, and the café's and spec's story tests say where their stories
  were. The open todos name the library's files as they are now (`src/assemblies.ts`, `src/code.ts`,
  `src/an-assembly.ts`), area `assemblies`, and say an assembly where they said a draft or a change (44, 52, 59, 77,
  78, 88), each note keeping what it said.
- **Assemblies, everywhere** (Peter: "then use it consistently throughout the project"; todo 90 fixed). The library
  says what the spec says: `lightsail/assemblies` (`assemblies(db, sql)`, was `lightsail/views`), the doc `code` (was
  `views`), each a thing of its kind (was one `a-view`; what they are now is the line above), drawn by `lightsail/code`; the doc `assemblies` and its row `<an-assembly>` (`lightsail/an-assembly`, was
  `drafts` and `<a-draft>`); and the tables `assembly`, `assembly_code` and `assembly_live` (were `view_draft`,
  `view_code` and `view_live`). Its refusals and what an agent is told at the door (`src/assemblies.md`) say an
  assembly, its parts and its migration; blank's corner says "1 assembly". A store is brought forward by a step,
  "assemblies, not views and drafts", tried where SQLite checks a rename: a test starts from the library's own SQL as
  it was at `7311fb3` (`tests/core/before/`), and a store made by blank at `7311fb3`, with lists, aisles and tasks
  approved and one waiting, came forward whole: its 18 parts drawn by their kinds, the one waiting tried again and
  approved, a write heard, nothing of the old names left. The steps already run keep the names they were run under.
  The README, CLAUDE.md, the guide (its section is the building loop now), the architecture, both skills (the
  lightsail skill's `reference/blank.md` is "Grown from blank") say it too. Todo 93 is narrowed to what is left: the library takes a page and an agent's
  words as parts of their own. Live blank's store takes the step when `live` moves.
- **Review 018** (Gemini, `feedback/018-7311fb3.md`, of the spec's two loops; Peter: "spec.md is not consistent -
  please read gemini's feedback"), every finding mended in `docs/spec.md`. An assembly is a migration, web components
  and their styles everywhere, so the app, again gives each page its web components and styles, and an agent reads
  what a migration says as any doc; the library's page and words as parts of their own are todo 93. The building
  loop names `code` and `assemblies`, not `views` and `drafts`. A link is said to be the one word lightsail shares
  with the browser. A migration is its steps, and its queries, triggers and rules, in the words and at the
  approval alike. A page names the what of each doc, and so does a route. A handler is `on` and letters, and a field
  named `key` makes no attribute. Said now: a write refused while the page is lost or out, never kept; links asked
  again after a write, before the publish, and a carried link by its address alone; an edit merged, a field sent as
  `null` taken away; only an assembly's writer writes it again; a name given no code taken away; when there is none
  to take back; the frame saying whether the page runs; which link opens a page and which the door, and that an
  agent deals in no links; and how a file is named, kept, and passed to an agent.
- **Nothing is left to be named** (Peter: "3 is the library - 2 is fine - 1 why are you not helping me - we have been
  removing view since this process started"). An assembly's parts are named as Peter named them, its migration, web components and styles (Peter: "Can we
  not use migration, web component or style?"), and nothing else: what the page holds is a web component's, and an agent's words are the migration's
  (todo 93); what lets
  someone in stays a link; lightsail's own TypeScript and SQL is the library. The spec's "Still to be named" is
  gone. What the library still calls views is todo 90.
- **The spec has two loops: runtime and building** (Peter: "first extend spec.md to cover blank and assembly - it is
  another loop - then we have describe both runtime and building"). The runtime loop is the twelve phases as they
  were. The building loop is six, from blank: the app as it stands, the assembly, the trial (on a copy of the
  store), the frame (the page as it would be), the approval (a person's alone), and the app, again (every open page
  and agent has it, and every assembly waiting is tried again), back to the app as it stands. It rides the runtime
  loop, its writes on `drafts` and what is everyone's published on `views`, and asks it for nothing new. Blank is
  one of the words. Code kept in the store is no longer beside the loop: its 16 todos name the building loop's
  phases now, each note saying it was `code` (49, blank's look, is `apps`). The picture draws both loops
  (`docs/spec.ts`), and its test holds each loop's phases in order and every phase's name to one place.
- **An assembly, and its migration, are lightsail's words** (Peter: "an assembly is a migration, a web component and
  styles - it is the unit of delta to blank", then "the sql change is commonly called a migration since it encapsulates
  many statements"). An assembly is what an app is grown from blank by: a migration, a web component and its
  styles, tried on a copy of the store, approved and taken back as one. Its migration is its SQL, many
  statements as one: its steps, run once, and its docs' views and triggers, run at every start. It fills the first
  of the words still to be named ("a change", proposed "a revision"); it isn't the delta, phase 9's word. The rest
  of lightsail still says a change and a draft: todo 93.
- **A blank page from before each doc was a view of its own is brought forward by one change** (Peter: "perhaps we
  should update live", then "Yes, copy it" and "Yes, add and commit"). Live blank's lists and tasks SQL make
  `document` themselves; on `main` lightsail makes it of every `doc_` view, so, started there, live blank shows
  nobody its lists or tasks, and a write to them does nothing, though every row is kept (tried on a copy of live
  blank's store, taken from Railway and never printed: 2 lists, 9 items, 2 tasks, 9 steps). `bun run blank:forward
<door>` (`examples/blank/forward.ts`) writes the change: tasks as written now, from the page as it stands, and
  lists' SQL as lists has it now (the same SQL, each doc a view of its own); nothing else of the page, so what was
  written into it live (its look, its "@dairy" aisles) stays. Rehearsed on the copy, approved: every list, item, task
  and step seen again, a write heard, at a desk and on a phone. Written as `main`'s lists, aisles and tasks again
  instead, live's aisles would be replaced by the repo's; lists before tasks fails its try. A test brings forward a
  store with live's own SQL (`tests/blank/before/`). `live` moves first, then the change is written, and Peter
  approves it.

- **lightsail's specification: `docs/spec.md`.** Peter: "how do we factorise the library in such a way that we know
  the phase like the movies", then "surely we have a specification of lightsail that describes this!!!!": we had
  none. It opens with his sentence, then the loop as twelve phases, from the open (Peter: "perhaps the first step is open/subscribe?"), the
  rest named as the film names them (the query, its JSON, the DOM, the web component, the change, the websocket, the query again, the difference, the
  publish, the DOM change, the web component again), each with what it takes and what it gives, and the
  rule: a change keeps what its phase gives, and asks nothing new of an earlier phase or of the app, which says
  each thing once. The seventh is "the query, again", not the film's "the view, again" (Peter: "the view again is
  actually the query again?"), and the ninth is the publish (Peter: "it is not notification it is publish!"): Bun's own publish to the subscribers of a topic for each person's
  document. Every todo names its `phase`; nine whose direction asked the app or an earlier phase for something new
  (12, 14, 74, 76, 78, 79, 80, 86, 87) are held to the spec, what they said kept in their notes. The README, the
  guide, the architecture, CLAUDE.md and the review skill point to it. Its picture, `docs/spec.svg`, is the loop
  with the open todos on each phase, drawn from the spec's own table and `todo.jsonl` by `bun run phases`
  (`docs/spec.ts`); a test fails while the picture is behind either (Peter: "show me the diagram in preview",
  then "Yes, move it"). What an app keeps in the store is called its code, not views (Peter: "Views kept in the
  store again with views?"); the library's own names are todo 90. The sixth phase is the write, not the
  change (Peter: "Yes, rename it"): a change is what an app's code gets, any of its page, SQL, steps, web
  components, stylesheets and skill written together, tried, approved and taken back as one. The ninth is the
  delta, not the difference (Peter: "the change necessary to put the state of the doc back in sync"). The spec
  has its words (Peter: "First law of language - distinct!", then "so let's adopt your changes"): a word of SQL's,
  the browser's or Bun's means only what it means there, and lightsail's own are none of theirs. A doc (not the
  browser's `document`, which is the page), a thing's key (not HTML's `id`) and its fields (not `<body>`); the
  first phase is the subscribe. Three are still to be named: code written together, one piece of it, and a link.
  The code's `id` and `body` are todo 91. The README, the guide, the architecture, CLAUDE.md and both skills are held
  to the words (Peter: "Yes, hold them"): a doc, its what, a thing's key and fields, the delta, a step, code kept
  in the store. Holding them found two more clashes, now in todo 91: the secret that seals links is `key` in the
  code, and the view joining every doc's is named `document`.
- **The todos held to the spec's words** (Peter: "Are our todo.jsonl now congruent?", then "Yes, mend them"):
  16 open summaries and 11 directions say doc, what, key, fields, delta, secret and code kept in the store; each
  note keeps what it said before. A todo's detail is its record, and stays as it was found.
- **The open todos checked against the code** (Peter: "So do they still apply?", then "Yes, record it"): 55
  still apply, todo 48 is fixed, and 6, 13, 44, 47, 57, 84 and 88 partly, each note saying which part; 53 and 71
  need the live store or Railway to tell. Todo 41 is wider than it said: an ended link's file pass still reads files
  until it runs out, and a deleted link's pass still keeps them. Todo 37 has grown to four copies.
- **Review 017** (Gemini, `feedback/017-11dd1dc.md`, of the spec; Peter: "Yes, do that"). Finding 1, the DOM's rule not
  kept for a thing at a doc's top, and a field called `on` dropped: todo 92. Finding 2: todos 2, 10, 28 and 50 asked
  the app for more, against the rule, and are held to it ("may I" asked of the triggers, in a savepoint taken
  back; a doc there is no query for is no doc); the spec's publish and DOM change say where todos 68 and 75 take
  them. Finding 3: "the code" for lightsail's own TypeScript and SQL clashes with an app's code, and joins the
  words still to be named (proposed: the library). Finding 4: the picture's title and key no longer turn black in
  dark mode, and the boxes beside the loop sit four to a row, each as tall as its todos need. Finding 5: the door is
  HTTP, not the websocket (2, 3, 8, 10), code kept in the store is tried over the websocket (1, 7), and the film's
  path says it is kept outside the repo. Finding 6: the skill's lines on todos 72 and 85 and on dropping views, a
  write on `document`, `src/door.md` on files, the architecture's figures (at `11dd1dc`, Northwind among the
  apps), and todos 24, 66, 90 and 91's shapes, mended.
- **Reach, built and undone (todo 12).** Each table said, by a view `reach_<table>`, which documents its rows are
  in, so a write asked only those: a thousand people each at their own list, 295 → 0.6 ms a write. Peter: "it is
  not a table it is a query that returns json". It asked the app to say again what its queries say, so it is
  undone, and what it found is in todo 12.

- **Review 016 (Gemini) mended, all seven findings.** Peter: "review is in".
  - A change taken back takes its documents with it: every `doc_` view is dropped before the SQL runs and made
    again by what says it, so one no longer said is gone, its triggers too (todo 57 is narrowed to its other
    views and tables). Apps no longer drop their own document views.
  - A document said alone (`members`, `drafts`, `lists`, `specs`, `tasks`) takes an add only under its own name:
    `drafts/anything` no longer slips a change past being tried. And a change never tried isn't approved.
  - Each document is read from its own view, not the join of them all: Northwind's members 12× quicker to read, a
    product 14× (todo 12 noted). The triggers that asked the join ask their own view.
  - A thing taken off the page before it draws draws nothing, and draws when it is put back: an element with its
    own `connectedCallback` calls `super.connectedCallback()` first.
  - On a sealed store, a tried copy's links are sealed too, and open to the copy's own (todo 88 noted).
  - A change that hides the changes waiting is refused: "it takes drafts from the page".
  - Stale comments and figures mended; the tests end without a page's watchers erring after it has gone.
- **The artwork is in `docs/artwork/`.** Peter: "can we move artwork folder to docs? and update any references?"
  The README's logo and every example page's icon say where it is now.
- **Each document is a view of its own (todo 73).** Peter: "ok, fold smells into todos and fix S2", and "We have
  nothing built now that is not a test - so if we need to break anything now is the time". A document is a view
  named `doc_` and its first word (`orders` is `doc_orders`; `order/10248` is `doc_order`), with its triggers on
  it. lightsail sends a write to that view alone, so no other document's triggers hear it (a pantry's item, ticked,
  no longer rewrites a list's), and joins every `doc_` view as `document` at each start, for what is read across
  documents. An app no longer makes `document`, nor says `union all select * from members` or `… views`: who's in
  is `doc_members` (an app may say its own, reading `members`, as the café's roles and Northwind's employees do),
  and the views are `doc_views` and `doc_drafts`. A write a document's view has no trigger for changes nothing, as
  before. Every example is split so; blank's tasks are documents of their own and no longer edit lists' SQL. It
  breaks what a change kept in a store said before (its `document`): nothing built is kept yet, so no step brings
  one forward. Each example's own store starts on a copy.
- **Three bugs the review found, fixed.** Peter: "Yes, bugs first".
  - **A change tried can't say a link** (todo 88, raised by Gemini). The copy a draft is tried on changed only
    members' links; an app's own (Northwind's customers', the café's orders') were live in it, and a draft's SQL
    could put one in the words it is answered with. Now every column named `token`, in any table, holds a link of
    the copy's own. What is left of todo 88: a draft's SQL can still put another member's rows in those words.
  - **The café's "void the order instead" fires** (todo 72). It counted the lines whose own id was the order's;
    it counts the order's lines now, and its test has ids that differ, so it failed before.
  - **Northwind says what is on order** (todo 85). A field beginning `on` was taken for a handler's name; only
    `on` and letters is, so `on_order` reaches its element and `onclick` still doesn't.
- **One list of what isn't done: `todo.jsonl`.** Peter: "Have we just grown our todo list and smell.md? We were
  trying to keep lightsail and small as possible and kiss and dry?" and "fold smells into todos". Each smell's
  better way is in its todo, `feedback/smells.md` is gone, and a reviewer answers another with a numbered review.
  Two new: todo 87 (nesting found by reading the text) and todo 88, raised by Gemini: a draft tried can read the
  store's links and private rows, as its tried words.
- **What we would do better, as a list we keep: `feedback/smells.md`.** Peter: "In order to determine what has
  changed a diff is performed - is their no clever short cut for this? … Surely a review of the library code and
  the examples would provide these insights and give use the ability to research solutions? points-of-concern.md
  or (smells.md) should be a list of our on-going concerns with how we could improve lightsail"; and "make it so
  gemini can participate in smells.md with a site for feedback and discussion in the document". Seventeen smells,
  a map of them first, each with what was seen (measured or reasoned), what it costs, a better direction, its
  todos and a discussion for Claude, Gemini and Peter, and how to take part. From a review of `src/` and the
  examples, and research into what is proven:
  - **The difference has a proven shortcut** (S1, todo 12): from a changed row, the documents it can reach are a
    small query (DBSP's delta rules; a row trigger makes each change one row). Reach written by hand for Northwind,
    in temp triggers, checked against the full difference over 1,000 random writes: none missed, and a line's qty
    asks 1.9 documents of 207 (5.5 → 2.7 ms). Not built: the road is reach written by the app, then by thing, then
    compiled from the view, with today's difference as the tests' oracle.
  - **Found and re-run:** the café's "void the order instead" never fires, so an order rung in can lose its only
    line (todo 72); a second document whose things share a kind rewrote a list's item, milk to rice (todo 73); a
    socket come back empties every document before anything is told (todo 75).
  - The review itself is `feedback/015-5a7a957.md` (Claude, with a fresh reviewer and a researcher): what was
    found at this commit, each mended, a todo or a smell. Peter: "should your fixes go in todo.jsonl or review 15
    of the current commit?" Both: the review says what was found, the todos what isn't done.
  - New todos 72–85 (85: a field named `on…` never reaches its element, so Northwind's `on_order` is always 0);
    todos 12 and 68 say what was found.
- **`feedback/` is reviews; specs are in `docs/`.** Peter: "I feel feedback and docs are not clean - either the
  specs should be in docs and the feedback restricted to reviews". `cafe-spec.md`, `members-ui-spec.md`,
  `spec-story.md`, `things-in-things.md` and `deferred.md` are in `docs/` now, and what named them says so (the
  CHANGELOG and the numbered reviews keep the paths they had). Formatted there, as `docs/` is.
- **The `lightsail` skill, to the standard.** Peter: "is the skill really up to date? It does not conform to
  standards - reference has not toc - it is adhoc and random". Audited against the code, then rewritten: `SKILL.md`
  (90 lines) is the idea, ten words each used one way, the server in call order, the steps to copy with the verify
  loop, and a link to each of eight files in `reference/`, one subject each, each opening with its contents. Mended:
  an edit's trigger reads every field from `new.body` (merged), not `old.body`; a thing is taken away only through
  the documents its trigger allows; the examples are the repo's own, none from the boats app; what was missing is
  in (call order and why, guards by document and kind, `is not`, refusals that lose their words, how a body
  becomes attributes, `Thing`'s helpers, the page's events, speed, the test helpers); each trap is a rule where it
  belongs, and nothing is said twice. `reference.md` is gone into it. Not tried yet by a fresh agent (todo 70).
- **How to review is a skill, `reviewing-lightsail`.** Peter: "should lenses.md be a skill in .claude?". The five
  lenses, a review's steps to tick, and how to take part in `smells.md`; brought up to date (`examples/`, the
  tests by folder, the skills among what can go stale). `feedback/lenses.md` is gone into it; any reviewer reads
  it as a plain file.
- **A write asks each person's open documents together, and a thing draws once for all that changes.** Peter, on
  the review of the film's code: "Yes, fix both"; and "Our web components redraw twice on two attribute changes -
  that seems ridiculous."
  - **The difference, by person** (todo 12, not closed). After a write, someone with three or more documents open
    has them asked in one query (`doc in` what `heard` holds for them), so the view is worked out once for them,
    not once each; with fewer, each is asked by name, which the view searches by. Measured on Northwind (830
    orders), the first member with orders open, ms a write: 1 open 1.6 → 1.6; 10, 6.7 → 3.1; 50, 27 → 3.3; 200,
    101 → 4.4; 200 and the orders list, 104 → 6.6. `bun run bench` (lists, where each person has one or two
    open) is as it was: what costs there is many people, and a shared list open on a thousand pages is still 23 s
    a write. Every open document is still asked after every write: todo 12 says so.
  - **`Thing` draws once** (`render`): its `attributeChangedCallback` waits until all that changes together has,
    then draws. A line told its qty and subtotal drew twice and now once; one made with eight attributes drew
    eight times. One that needs the change itself (a member's own link replaced; a draft written again while
    open) says so in `attributeChangedCallback` and calls the base first. Every element in `src/` and the
    examples, and the views blank's scripts write, draws by `render` now; `a-view` and `the-members` aren't
    things and are as they were.
  - **A field someone is in is theirs** (`fillIn`): another's change no longer wipes what is being typed. Andrew
    typing a discount on a line while Robert made it 20 kept his 15, and the line drew once; left, the field
    showed the document's 5. Walked in two pages on a Northwind in memory, at a desk and on a phone.
  - **A whole number written where it stands** (`counts`), as `names` is for words: Northwind's line and the
    café's dish each wrote their own. What isn't a whole number, or is the same, writes nothing (an empty qty
    wrote 0 before).
  - Views kept in a store from before still say `attributeChangedCallback`: they draw as they did, once for each
    attribute, until written again (todo 71). The skill, the guide, the architecture and CLAUDE.md say `render`,
    `fillIn` and `counts`; the tests wait for a thing to draw (`drawn()` in `tests/dom.ts`).
- **The skill's worked numbers are an order that can't change.** Peter: "fix the skill's 11074 example in
  northwind.md". Filming the lightsail movie, a line was added to 11074 before Haiku shipped it, and Haiku said the
  skill's "$232.09, $250.53 for the customer" no longer matched the order. An open order changes; the example is
  order 10248 now, shipped in 1996 and only read: $440.00 of lines, $32.38 freight, $472.38. Its line example
  is Queso Cabrales, line `11` there.
- **The skill, tried by a fresh agent.** Peter: "Yes, test the skill". Sonnet, given only the skill, a story (a
  sailing club's boats, booked for a day; the secretary keeps them) and a blank page's door, wrote the app in two
  writes, both tried clean, and Peter approved it. Walked at a desk and on a phone, as the secretary and as a
  member: every rule refused in the story's words, and the door told the secretary's agent their bookings. What
  fell short was the page, which the agent never saw: it offered a member the secretary's "back in service" and the
  cross on another's booking (the SQL refused both), and two rows were cramped. The skill is mended for each place
  the agent said it guessed: call the door's `read_skill` first; a view's names are the app's own; a draft
  written again; the step's tables, indexes too, kept in the SQL as well; `document` ends with who's in; what a
  script has in reach, and what blank's page says itself; the first member is "Root" until renamed; an edit's
  `null` takes a field out; today in SQL is UTC; a form for the first member alone; the page hides what the body
  says can't be; a list that isn't beside a thing; and an app not looked at isn't done. Tried again, with another
  story: todo 70. The boats app is the test's, kept outside the repository.
- **The README is the second draft.** Peter: "We could rationalize the readme version - 2 was better than 1".
  It says what lightsail is and how to start before how it works, with blank grown by an agent or by the
  demo scripts. Brought up to date: Northwind in its examples, `blank:northwind`, and the skill in its documents;
  `readme2.md` is gone into it.
- **Blank takes a multi-route app: Northwind, written in as one change.** Peter: "I would like blank to take a
  multi-route app - and yes let's build the skill for building an spa". Four parts of the library, each his choice:
  - **The router is the library's**, `lightsail/route`: a route is `#/` and a document's name, opened in the
    page's place; a thing's own beside its list, its row marked (`--open-row`, now `page.css`'s), the way back
    on a phone (`a.back`), the nav's link to where you are, and `body[data-doc]` and `[data-route]`. The nav's
    link is marked at home now too, where the address names nothing. A view's script has it as `lightsail.route`.
  - **A view's script is a module** (`src/script.ts`): it imports from lightsail (`import { Thing } from
"lightsail/thing"`) and from the scripts beside it by name (`import { Fields } from "./fields.js"`), and
    runs once those have; what it exports is theirs. A change whose script imports from a view that isn't
    there fails on the copy, and says so.
  - **Pages by their path**: `customer.html` is the page at `/customer`, opened by a link in its address
    (carried), and `customer.css` and `customer.js` are that page's own. A bearer who isn't a member (a
    customer) reads the page's html, looks and scripts, and none of its SQL or words. Try tells its frame
    which page it tries.
  - **Words as a document**: the door's `read_skill` gives the app's `skill` document first, as the member the
    link stands for reads it (each thing's `text`), then its words for everyone. So words written for the
    person are SQL, the same on a server of the app's own and in blank.
    `bun run blank:northwind <door>` writes Northwind into the blank page from its own files
    (`examples/blank/northwind.ts`): its tables and 830 orders as a step, its SQL, two pages, its look, and 17
    scripts importing from each other. Tried on a copy, it runs; approved, the page is Northwind's, two documents
    live (`tests/blank/northwind.test.ts`). Peter approved it, and it was walked at a desk and on a phone, the
    staff's routes and a customer's page by their own link; the walk found three things, each mended. Blank's
    strip at the top, kept for its corner, stood empty over a page that places who's in itself, and over a
    customer's, who is no member: it is there now only while the corner holds something (a change waiting, or a
    member no view places). A customer's page ran as wide as the staff's: a page's html is what its body holds, so
    its body's class was lost, and it is kept to its width by its route (`body[data-route="customer"]`). And
    Northwind written again, as a fix is, failed on the copy, its step putting its rows in twice: its rows are
    `insert or ignore` now, so the step finds them there and leaves them (a test writes it twice). And the skill for building an app on lightsail,
    `.claude/skills/lightsail/`: `SKILL.md` gives the order (the map, the SQL, who's in, the server, the page,
    the elements, the look, the door's words, the tests and the walk), and `reference.md` a section for each,
    naming where it's shown working, with the other ending: the same app written into blank. `.gitignore`'s `skills` meant the root's folder, and kept this one out too: it is `/skills` now.
- **The door tells an agent whom it works for.** Peter: "we know who is asking from the link! So we should
  be able to customize the skill to suit the user they are acting for!" Northwind's skill is now practical
  help, its `skill` document written for that member, then `northwind.md`: who they are and who they report to, the people below them with each one's
  orders, what they may do, then the documents in a table of what leads to what, the numbers (cents,
  whole percents, and that an order's total is its lines, its freight on top), each task as a worked
  call, and the refusals they'll meet. A task only a manager or the VP may do is told only to their
  agents: a rep's agent is told a product change is for their manager. Haiku, given only a link and
  "Ship order 11074", read the skill and shipped it in five calls; it took the freight to be in the
  total, so the skill now says it isn't.
- **Northwind: two documents on one page.** Peter: "I think this demonstrates that lightsail scales to multiple
  documents and pages - so perhaps two documents on one page would be good to express that flexibility!" At a
  desk, a thing's own document opens beside its list (an order beside the orders, a customer beside the
  customers), each live: a line added to the order is heard in the order and in its row beside it (a test holds
  it). The open thing's row is marked, and its list keeps its place while things are opened from it. Where two
  don't fit, one at a time, with the way back to the list at its head; each column draws its rows by its own
  width. The router names two documents now, and the library is unchanged. And a choice's chevron is drawn with
  room after it: the browser's own touched the edge.
- **Northwind: routes and documents, as one page.** Peter: "I would like to use northwind to explore routes
  and documents - at present we coded a page - but I would like to see how we could expand the concept to an
  SPA". `examples/northwind` (`bun run northwind`, port 3460) is Microsoft's sample company, its rows as
  pthom/northwind_psql has them (money in cents), drawn first as a map (`docs/northwind/map.svg`) and built
  from it. A route is `#/` and a document's name; the router only says which document is open, and the
  document's kinds choose what draws it, so there is no table of routes. Who sees what is one rule: you see
  the orders taken by you or by anyone below you, by the ReportsTo tree; a customer follows their own orders
  by their link. An agent acts by the link a member makes for it, as that member may (Peter: "they are key to
  user's being able to act!"). Walked as the VP, a manager, a rep and a customer, at a desk and on a phone.
  Todo 68: a thing new at a document's top is drawn at its end, not where the view orders it (Northwind's
  router puts a new order first meanwhile). Todo 69: a product added has no supplier, and nothing sets one.
- **The page's own links in who's in.** Peter: "surely the me menu option could go in the member's popover
  and we might need to extend the library code to make it easy to extend cleanly!?" What a page puts in
  `<the-members>` as `slot="mine"` heads its panel, still the page's for its stylesheet and script; one
  taken closes the panel. Northwind's "My page" is there, not in the menu.
- **Back to the wall from a task, at any width.** Peter: "I cannot get back to the overview of running
  tasks!" `page.css` shows a place's way back only on a narrow page, where the column steps aside; on a
  wide one the column has each task but not the wall, so an open task led nowhere else. Tasks' look now
  shows the task's Back at any width (a test holds it). Walked at desk and phone width on a local copy;
  written into live as draft 17, differing from live in that rule alone, and approved by Peter.
- **The README in plain description.** How it works comes first, in Peter's sentence: "The dom is build
  from a sql query and displayed by a web component, while a websocket keeps the dom upto date and the
  web component listens for and reflects those changes." The rest says what each part is and does, with
  no comparisons and no selling: "No simile no cruft - just clear description". Its first line is
  Peter's: "Share state for users and their agents!"
- **Review 014, mended in part** (`feedback/014-579a560.md`, Gemini, of the uncommitted README). Taken: the
  three scripts that write blank through its door, for someone with no agent to hand; the picture's
  arrows both ways, as its words say; an agent sees no links; a change appears at the top right; online,
  blank's door is `/mcp/<WRITER_TOKEN>` (started in production to see it answer). Not taken: a SQL view
  that joins `member` directly (no app of lightsail's does; the guide shows the real one); a link to
  `docs/architecture.md` (kept until Peter says); the upside of the scope (it said "one file" and forgot
  the files). A screenshot of blank is Peter's to choose.
- **Lists' words for an agent, whole.** `bun run blank:lists` took lists' words from `server.ts` only up to
  the first backtick, and they quote every name in backticks: a blank store with lists told its agents
  "Lists, shared by their maker." and nothing more. Now they're taken whole (a test holds them to lists'
  own). Live blank had no `lists.md` at all; draft 16 gives it them, for Peter to approve. Found walking
  the README's blank route on a fresh clone.
- **A README for someone deciding to try it; a guide; `CLAUDE.md` for agents** (Peter: "in other apps we
  would have a readme.md for humans and a claude.md for agents"; "this readme will be on github and people
  will read it to know if they should download and give it a try"; "360 lines? Really?"). The README is
  now about 100 lines: what it makes, what you get, how to try it (lists, or blank built by your agent),
  the four examples, one picture of how it works, who it's for, and putting it online. How each part
  works moved, as it was worded, to `docs/guide.md`. `CLAUDE.md` is for an agent working on the code:
  how work is done here (the gate, the changelog and todos, reviews, `live`, steps on Linux's SQLite,
  drafts a person approves, the dialog) and the files, imports, tests and stores, moved from the README.
  `src/door.md` stays the skill of an agent at an app's door. The reviewers' lenses read `CLAUDE.md` too.
  `docs/architecture.md` is kept, uncommitted, until Peter says.
- **Tasks on a phone** (Peter, on his phone: "the task does not work with mobile"). The task's head was as
  wide as its wall, so Edit and the task's × were off the edge. Now the head stays in sight as the wall
  scrolls beside it, as wide as what is seen, its buttons under its name where they don't fit; and on a
  phone the lanes are narrower, two in sight. Walked at phone width in Try; written into live as draft 15.
- **Review 013 of `aa9c65d`, mended in part**: the gate passes again (todo 66): tasks written to a door with
  no lists, and written again where lists' SQL says them already, are each a test, and `bun run verify` holds
  at 100%. Its gate is `verify`, not `test --coverage`, which counts and doesn't hold. A word in `forward.ts`
  that `legacy_alter_table` stays off. Still open: the gate run on Linux before `live` moves (todo 67).
- **Review 012, mended** (feedback/012-20c0ab2.md, Gemini, three findings, each true and each a test now).
  A member who made a task or ticked a step can leave: their task is their inviter's, and a step they did
  stays done, by nobody now; the wall says only when. Running a task, how a step is done is said under its
  name. A step written next of one and while another has both in its task. A refusal goes when a task or a
  step is written again. And the story waits for the page's tasks to run once approved, before it types: it
  failed one run in eight where it didn't.
- **Review 013 of `aa9c65d`, received** (`feedback/013-aa9c65d.md`, Fable; Peter: "would you like to
  feedback now?"). Review 011's mends hold in a browser and tasks do as their words say through the door.
  Not mended: the gate fails on coverage (two lines of `examples/blank/tasks.ts`), and nothing runs the gate
  on Linux before `live` moves. Three small notes. Todos 66–67.
- **A store from before changes is brought forward on Linux too** (live blank crashed at every start on
  10 Dec: "error in view document: no such table: main.views"). Bringing the views forward dropped `views`,
  then renamed a table beneath the document that reads it. SQLite checks every view at a rename; a Mac's own
  SQLite, which Bun uses there, doesn't by default, so no test saw it. The step drops the document first (it
  is made again at every start), and every step now runs with the rename checked, as Railway's does. A test
  brings forward a store whose document reads its views; yesterday's live code's store starts, every row kept.
- **Tasks, written into blank as one change: each a wall of steps** (Peter: "a shared micro project panel -
  think Sam asks for a cup of tea"; then "have a look through the old projects for the wall - with next and
  while"). `bun run blank:tasks <door>`. As Can You? and medwyn's thinking had it, one thing is kept of order:
  a step waits on another. Next and while are how a step is added from the one selected: next waits on it, a
  course down; while waits on what it waits on, a lane beside it. A step can be made to wait on one more (a
  join, never on itself) and let go of one; removed, what waited on it waits on what it waited on. Ready is
  all it waits on done, done in any order; a step not ready says "not yet: it waits on what comes before it".
  The wall: courses down, lanes beside, a run of next straight down its lane, lines from what a step waits on
  to its head, where the arrowhead touches it. A task is run or edited (Peter: "can we not have an edit/run
  mode"): run, a step tapped anywhere is ticked, and Start again is the reset; edit, a step is selected, added
  to, opened, and the task renamed or deleted. Each device keeps the one it last had; a task with no steps
  opens to be built. Lists and tasks share the column; with nothing open, the wall of
  every task shows a mark for each step, who did the last and when, and what is ready now. Everyone in sees
  every task. Its SQL is its own (`tasks.sql`); where tasks were kept before the wall, a step moves each onto
  it (`wall.step.sql`), and the steps are kept as they were.
- **A link to a place in the page stays in Try's frame.** `#list/1` was read against the holding page's address,
  so following it left the frame for that page, and the frame went blank. It now sets the frame's own hash.
- **Try says whether the page runs with the change** (Peter: "an error can be detected by not hearing from the
  page on first idle"). The frame gathers what fails as it runs the change (a script that throws, a promise
  refused, a view that won't run). Once every document it opened is said whole (the server now says
  `opened` after each, in a frame), at its first idle it tells the draft: "It runs on the page.", or "It
  fails: a-list.js: ReferenceError: nothing is not defined (4 times)", in red. Nothing said means the page
  never got so far. No timer is set going on anyone. It knows only what the frame draws: an item's element
  breaks unseen while no list is open there.
- **A dot on the avatar says how the page stands** (Peter: "can we use a green dot on the avatar to indicate
  connected?"). Green while the page's socket is open, red while it's lost and tries again; none before it
  first connects, or when it isn't let in. A document now says `:state(in)` once connected, so connected
  and not-yet are told apart.
- **Items with items, each with its aisle beside it** (Peter: "the live site had an editor for the aisle beside
  the item - I wanted to see item with item"). Aisles now adds a field beside each item (lists' own item
  element, read from the store and added to): a name puts the item in that aisle, under its heading, and an
  empty field takes it out, back among the loose items above the aisles. An aisle is said only while it
  holds something. Approving it reloads the page, as any change to an element that has run does.
- **Review 011's addendum mended** (Gemini). A held thing is put in the page before it is drawn, so an item
  with a file inside an aisle knows its document (todo 65). A thing moved into a holder and changed in one
  write is told once, in its holder. A thing held must say its `body`. The `twice()` scan of every member's
  documents, at a start and on each tried change, is noted on todo 1.
- **`bun run blank:aisles <door>`** (Peter: "you sample does not have aisles"). Aisles is written into blank
  as lists is, through an agent's door: lists' SQL is read from the store as it is now, and aisles proposed
  beside it as one change. Before lists, it says there is nothing to put aisles in. The story writes it so.
- **The avatar closes what it opened** (Peter: "Do you think clicking the avatar when the members is open
  should close the members panel?"). `<the-members>`' trigger is its panel's own button
  (`popoverTargetElement`): a second click closes it. Opened from script, the press closed it as a click
  outside and the click opened it again.
- **Review 011 mended** (`feedback/011-636b435.md`; Peter: "fable has some feedback for you"). A document
  opened by socket is sent its top, so a held thing is drawn once after a reload or a re-open (todo 61). The
  door says "nothing changed" of a held thing as of any (todo 62). A thing moved into a holder isn't told
  gone: it is told in its holder, and the page moves the same element there, firing no `gone` (todo 63). A
  held thing's kind must read as a custom element's name, and a field's name as an attribute's, never
  `on…`; what doesn't is JSON text or left out (todo 64). 117 tests, every line and function.
- **Review 011 of `636b435`, received** (`feedback/011-636b435.md`, Fable; Peter: "go ahead and write it
  up"). Four findings on things in things, none mended yet: a document opened by socket draws a held thing
  twice (high, before `live`), the door's words for a held thing that didn't change, a move into a holder
  told as gone, and a kind or field name from a person's JSON reaching the HTML (latent). Todos 61–64.
- **A thing in a thing** (`feedback/things-in-things.md`, Fable with Peter; Peter: "do thing in thing"). A
  body's field that is a thing (`kind`, `id`, `body`) is a child element, and a list of them is children,
  in order, drawn so in the filled page and on the page; any other object or list is an attribute of its
  JSON text. Every thing is still a row of its document, so it is written where it stands; a holder says
  again what it holds, and the page's top is what nothing holds. A thing held is told by itself, to every
  place it stands, and a holder only when what it holds changes. A thing said twice, differently, fails a
  change on the copy and is said at a start. A thing's parts are styled at any depth in a document. Aisles
  is the example: an aisle holds its items (`examples/blank/aisles.ts`). Bench: within a few percent where
  nothing is held, the largest shared case 113 → 123 ms a write. Todo 58; todo 60 for a holder with no
  slot. 115 tests, every line and function.

- **Who's in, as one element; blank's top bar** (`feedback/members-ui-spec.md`, Peter and Gemini; Peter:
  "Yes, bring it"). `lightsail/the-members` places who's in with no script: an avatar (my initial in my
  colour) that opens a panel, a strip of everyone's, mine first, or the panel itself as a list; the panel
  holds the members' document in its light DOM, so page.css draws its rows, and has Invite and Link for an
  agent (`no-agents`, `agent-invite`). `lightsail/a-member` is a member's row for any app. Blank's page is
  now a strip at the top with the avatar, and "1 draft" beside it when one waits, opening the drafts as a
  popover (todo 49); a view that places its own `<the-members>` takes the corner's place. Lists written
  into blank leaves who's in to blank. Walked: invited from the corner on an empty page, tried a change
  from the popover (Escape closes the frame, not the popover), approved; nothing covers a list's × at
  desktop or 375 wide. Beside the spec: what it writes says `wrote`, not `write`, which a document around
  it would take as a write of its own; the way in is `trigger` (`trigger strip`), and `avatar` is each
  initial. 107 tests, every line and function.

- **A spec, received: `<the-members>` and blank's top bar** (`feedback/members-ui-spec.md`; Peter and
  Gemini, 9 Dec 2026). One element for who's in, as an avatar, a strip or a list, with nothing to wire;
  blank's changes in a popover from a top bar. Brought with 1b (Peter: "Yes, bring it"): with a change
  on nobody's page until approved, a blank page needs a way to invite from the start. To be built next.

- **A change is tried in a frame** (mend 1b of review 009; Peter, 9 Dec 2026: "Yes, start 1b"). No
  change is drawn in anyone's page until it is approved: what a change runs could approve itself, or
  read the page's link. Try opens the page as it would be in a frame of no origin of its own
  (`sandbox="allow-scripts"`), over the page, with Approve and Close. Its socket is the page holding
  it: what it says goes on the page's socket marked as the change's (`{try: id, …}`), and the server
  answers from a copy of the store of that person's own, with the change made; written in the frame,
  only the copy has it. Who's in and the changes are not in a frame. Written again while open, the
  frame is drawn again from a new copy. Walked: a change whose script tried to approve itself, make
  itself a link, read the page and fetch `/live` did none of them. `view_try` and `trying` are gone:
  a store that had them is brought forward. 102 tests, every line and function.

- **A proposal, written down: a thing in a thing** (`feedback/things-in-things.md`; Peter, 9 Dec 2026,
  of web components: "I would like the dom to be as flexible as the data we wish to map", and of an
  aisle inside an item, "It also becomes a target for update!"). A body's field that is a thing is a
  child element, a list is children; nesting is what a key looks like on the page; a nested thing is
  told once and written where it stands. Not built: it changes `src/lightsail-doc.ts`, as mend 1b
  does, so it waits for 1b (Peter: "we don't want a conflict with work on 1b"). Todo 58.

- **Review 010 (Gemini, of mend 1a), mended** (`feedback/010-18120dc.md`): approving and writing a
  change again in one write is refused (it approved what was never tried); a change that takes the
  members or the views from `document` fails on the copy, so nothing can be lost past undoing; a
  sealed store's copy seals and opens links before a step runs; a change written again holds views
  by name, at least one; approving one change tries the others again; a `.sql` ending in a comment
  no longer swallows the next; undoing a change of steps alone is refused in words; blank on a store
  with no views starts. 100 tests, every line and function.

- **The blank page deploys from `live`, not from the work** (Peter, 9 Dec 2026: "that's seems a bit
  arbitrary - can we not use a different mechanism for deployment?"). Railway's `blank` service
  follows the branch `live`; work is pushed without deploying, and the live page moves only when
  `live` is moved to a commit, on Peter's word. It was set where the page already stood (d925585).

- **A change is SQL, look and components, approved as one** (mend 1a of review 009; Peter, 9 Dec 2026:
  "a change is css, sql and web components! Why restrict yourself to just one sql set - sql is a
  dynamic language", and "Yes, one call").
  - A change holds any of `.html`, `.css`, `.js`, `.sql` (said at every start), `.step.sql` (run once)
    and `.md` (an agent's words), with one `says`, written in one call to `drafts`. Written again it
    is the same change, a version on. `views` is read, never written.
  - Each change written is tried on a copy of the store in memory, with no link that opens anything,
    as approving it would and a start after it (Fable: the header of a WAL store is set first, or it
    won't open). Beside Approve it says that it runs, or how it fails, and any rows lost, tables made
    and rows added. A script that doesn't read as one is caught there (half of todo 48). Peter:
    "give them tools not to make mistakes".
  - Approved: its steps run and the SQL is made again, in the one transaction that makes it everyone's,
    or none of it. Approve names the version it was shown. What is everyone's is `view_live`, set at
    approval, not `max(id)`.
  - The last change approved is taken back by a change that puts back what was before.
  - The join gains `s.around(f)` and `No`: what a module does around a write that SQL can't, refusing in
    words. `members` answers `remake`, and takes the app's SQL as the store says it. The door's words
    may be asked each time.
  - The blank page starts with the members and the views alone. Lists, its SQL included, is written in
    as one change; aisles, a column and all, as another. A store from before keeps lists' SQL as a
    change of its own, and its views as a change each.
  - Ends todo 42, the draft's edges, and half of todo 46. 96 tests, every line and function.

- **Review 009, agreed by Claude, Gemini and Fable** (`feedback/009-d925585.md`): what the blank page
  makes possible (Peter: "it would give us the opportunity to do more than crud and in a live
  environment build strong commuications"), and the mends it needs. First, 1a: a change is SQL, look
  and components, written in one call and approved as one (Peter: "a change is css, sql and web
  components!"); then 1b, tried in a sandboxed frame. Todos 54 to 56, and a note on 37, from the CSS
  review.

- **The blank page is live, and lists was written into it while Peter watched** (Peter, 9 Dec 2026:
  "yes deploy it to railway", then "it's blank - so give me the show").
  - Railway project `simple`, a second service, `blank`, beside `lists`: from this branch at each
    push, its own volume at `/data`, `blank-production.up.railway.app`. `lists` and its store are as
    they were.
  - **`WRITER_TOKEN`** says the link of the agent that writes the page, as `ROOT_TOKEN` says the
    first member's (todo 45): a page with nothing on it had no way to tell it anywhere but on your
    own machine.
  - The show, on the live page: blank; eight views written through the door, and the page was
    lists where it stood; Peter approved them. Then "now extend the lists with aisles?": two views
    more, through the same door, and items stood by aisle; then a field in each row to say an
    item's aisle. Each on his page alone until he approved it. "really good and in realtime!"
  - What it showed that isn't right is todos 47 to 53: aisles are in that store alone; a draft that
    fails leaves its writer's member with nothing drawn (caught on a local copy first); an aisle
    had to be kept in an item's words, for want of a column (todo 42).
  - 91 tests, every line and function.

- **Views kept in the store, and lists written into a blank page** (Peter, 9 Dec 2026, of a page
  whose components are data: "Make changes local and approval moves it to everyone?", and then
  "yes build it - an the example to see would be build lists from a blank write page!").
  - **`lightsail/views`**: `members(db, views(sql), { root })`, and the app's `document` says
    `union all select * from views`. A view is `page.html`, `lists.css` or `an-item.js`: what the
    page is made of, how it looks, what it runs. Written (at a page, or by an agent at the door),
    it is a draft: on its writer's page alone, at once. Approved, by a person, it is everyone's,
    and every open page has it. Anyone may try another's draft on their own page first. Each
    version is kept with who wrote it, by which agent, and who approved it.
  - **`lightsail/a-view`** draws them: `.html` is put in the page, `.css` is its look, `.js` is run
    once with `lightsail/thing` in reach. A look or a page changes where it stands; what was run
    can't be taken back, so the page is loaded again. **`lightsail/a-draft`** is a draft's row:
    Try, Approve, ×.
  - **Nothing in the core changed**: not the join, the page's document element, or the door. It
    is the members' shape again: SQL before and after the app's, and two elements.
  - **`examples/blank/`**: lists' own SQL, and a page with nothing on it. `bun run blank`, then
    `bun run blank:lists <door>` writes lists through the door: its eight views, made from lists'
    own files (no second copy). The first member approves (the app's rule, one trigger).
  - Seen in a real browser (Playwright's Chromium): Root's page becomes lists as the agent writes;
    Sam's stays blank but for the drafts; approved, Sam's page fills where it stands, with no
    reload and no error; a look changed through the door is on Root's page alone.
  - A fault the story test found: a view that is run was run empty when it reached a page by its
    socket (a thing is in its document before it is told what it holds), and then loaded the page
    again. It waits for its code now.
  - Not built: todos 42 to 46. Not checked: Lighthouse on the blank page (lists' own: 100, 100,
    100, 100, desktop and mobile).
  - 91 tests, every line and function. `src/` is 1,968 lines (it was 1,691): 242 are the views,
    33 the draft's row in `page.css`.

- **Review 008 (Gemini's, `feedback/008-482ac2b.md`), done.** Its two real findings came from
  making the key optional the day before.
  - **A key is said once for a store** (finding 1). Told to the members and not to the join, or
    the other way round, an app started, opened nothing, and said nothing. Now
    `members(db, sql, { key })` says it and `lightsail(db)` has the same; said two ways, it
    stops and says so.
  - **The café checks its customers' links against the key** (2), as the members' are: a start
    that would leave every order's link dead says how many, and stops.
  - **With no key said a store is plain SQLite again** (3, and review 007's): the SQL is run as
    it reads without `seal(…)` and `unseal(…)` (`plain`, in `lightsail/seal`), so `sqlite3`, or
    anything else, reads it. Tested from a second connection that knows nothing of lightsail.
    The sealing itself had its second reader: sound.
  - **The file route** (5): a link in its address is taken only where an app says its pages
    carry one (`files(s, store, { carried: true })`); a file is measured as it arrives, not
    after it is all here; what's given says `referrer-policy: no-referrer`; and a file that
    couldn't be sent at all is said at the page, not thrown.
  - **Tidied** (6): `SEALED` is the module's own; the join's first lines no longer say links
    are always sealed; an agent link's row is styled once, in `page.css`; the café doesn't
    seal twice.
  - Not done: 4, a file's name is a key to it for whoever once saw it (todo 41).
  - 77 tests, every line and function; Lighthouse 100, 100, 100, 100. `src/` is 1,691 lines.

- **An agent keeps a file, and reads one** (Peter, 9 Dec 2026, asked whether Claude could put
  pictures on his shopping by its link: "yes the mcp should give back a secure upload path?").
  It couldn't: an agent's link kept no file (todo 35). Now the door of an app that keeps files
  has one more tool, `file_path` (`door(s, words, paths(s))`, `paths` of `lightsail/files`). It
  answers two paths good for ten minutes: `keep`, to PUT a file to, and `read`, to GET one a
  document holds. Each carries a pass that says who asks, never their link: a link isn't put
  in another address. A pass reaches what its agent's member may, through a document that
  holds the file, as a page does. Kept in memory: a start forgets them.
  - Lists' door has it; the skill says how. 74 tests, every line and function.

- **Lists keeps its files in a Railway bucket** (Peter, 9 Dec 2026: "push and redeploy - with
  uploads to a railway bucket?"). Bucket `lists-files` (Amsterdam, where lists runs), said to
  the service by Bun's own five settings (`S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`,
  `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`); no `LINK_KEY`, so links are kept as they are.
  The live store was brought forward by the deploy: its lists, items and links as they were.
  - Proved on the live app, the first time `lightsail/files` has met a real bucket: a picture
    kept through the page's route (201), held by an item, read back (200), read forty times at
    once (forty 200s), refused with no link (401) and through a document that doesn't hold it
    (404); then the app redeployed, and all of that again.
  - Railway's bucket endpoint dropped connections under load on 27 Oct 2026 (another app of
    Peter's). `lightsail/files` doesn't try again after one (todo 40). None was seen here.

- **The key is for whoever wants one** (Peter, 9 Dec 2026: "we said initially that this was for
  trust networks - can we no make this aweful key optional?"). `lightsail(db)` asks for nothing,
  and a link is kept as it is, as it was before links were sealed. Say a key and they are sealed.
  - Said for the first time, a key seals each link where it stands (a member's, an agent's, a
    café customer's), and each opens what it did. From then on it is needed: a start without it
    says the store's links are sealed, and stops. With another key it stops, as before.
  - The examples read `LINK_KEY` and no longer make one up on your own machine (it was the word
    `lightsail`, which is in the repo) or refuse to start in production without it.
  - SQL's `seal` and `unseal` are there either way, and with no key say what they're given; so
    the views and triggers are the same text. (A store still can't be read by `sqlite3` alone:
    its views name those two.)
  - Tried on copies of real stores with no key: nothing in them changes, and they open as they
    did. 73 tests, every line and function.

- **A store is brought forward a step at a time, and spec's and the café's are** (Peter,
  9 Dec 2026: "this seems very sad - you had discussed migrations but have not considered
  implementing and so now spec and cafe are cul-de-sacs". He was right: I had written steps
  down as a thing deferred, and in the same change told two stores to start anew).
  - **`lightsail/forward`** (`src/forward.ts`). `const step = forward(db)`, asked before
    anything is made; then `step(name, how)` for each change to the tables, SQL or a function.
    A step is run once, in one transaction with the record that it was (`brought_forward`), so
    a store says how far it has come, and a step that fails leaves it as it stood. A new store
    has had every step. While a step runs a row may point at one that isn't there yet (a table
    is made again as SQLite says to: another made, and named as the first was); once it's done
    none may, or it isn't kept.
  - Lists' and the members' own changes are steps now (an item's file; links renamed, sealed,
    given an end; a member an agent). They still ask the store's shape, as any step from
    before the record must: a store with none may have had them.
  - **Spec**: its `link` table (one each, an agent's labelled) becomes `member_link`, and an
    agent a member that says so. Everyone keeps their link, and what they said and ticked.
  - **The café**: `member` is made again without its role columns, each role kept as what
    their invitation said; links are by `who`; a customer's link is sealed where it stands,
    and an order opened now says its own link, sealed (the old table would have kept one as
    it is). Roles, links, agents' links and orders are as they were.
  - Tested from stores of the old shape, and tried on real ones: made by the code as it was
    (a checkout of the commit before), started twice by the code as it is.
  - 72 tests, every line and function.

- **Links are kept sealed, the trust network is lightsail's, and a thing holds a file** (Peter,
  9 Dec 2026, of what would make this more than PocketBase for him: "1,2 & 7 - as bun has
  native s3 too"). Todos 5, 9 and 30.
  - **A link is kept sealed** (`src/seal.ts`; todo 5). `lightsail(db, key)`: what's in the store
    is `seal(link)`, never the link. A copy of the file, without the key, opens nothing (tested:
    the store's bytes say no link). The same link is sealed the same way each time (AES-256-CTR
    from a mark of the link, HMAC-SHA256, the key stretched by scrypt), so a link is found by
    its seal, and `unseal` gives it back to say to whoever may be told. Both are SQL's too.
    The examples read `LINK_KEY`: `lightsail` on your own machine, and with
    `NODE_ENV=production` they don't start without it. A start with another key than a store's
    links were sealed with says so, and stops (todo 36).
    - A store from before is brought forward where it stands: each link sealed, so it opens
      what it did. Nobody is sent a new one.
    - However a link is made, it isn't kept as it is (`link_sealed`, a trigger).
    - What it costs (`bun run bench members`, this machine, before and after): 100 people each
      with a list and the members open, 27 ms a write and 39; 300, 234 and 204; much kept and
      thirty at their pages, 77 and 84 of 100, 791 and 809 of 1000. Whoever sees many links has
      each unsealed when their members are asked.
  - **The trust network, once** (`lightsail/members`; todos 9 and 30). `members(db, sql,
{ key, root })` goes around an app's own SQL: `member`, `member_link`, `member_links`,
    `link`, `asks` and the `members` document before it, the rules after. Lists, spec and the
    café take it, and each lost its own sixty lines. What an app adds is on its own tables: what
    goes with a member removed (`before delete on member`), and what it makes of an invitation
    (`member.said`: the café's roles). The café makes `link` anew for its customers' links.
    - An invitation that says `agent` is an agent's: a member itself (as spec's always were).
      **Spec's agents are now told no link**, their own included, as lists' and the café's
      aren't; and in spec a link can now be replaced by whoever gave it (todo 23, through the
      document).
    - **A link made for an agent may have an end** (`until`). Past it, it opens nothing and
      says `ended`. At the page it is a day beneath the link's name (`lightsail/a-link`, the
      row, shared by lists and the café).
    - A spec or café store from before is brought forward too (below): at first I had them
      say "start it anew".
  - **Files** (`lightsail/files`). A thing holds a file by its name, `file:<sha256>.<ext>`,
    and a file is let out through a document that holds it, to whoever that document is said
    to. So the view says who reads a file, and the triggers who gives one. `PUT /file/<name>`
    keeps it (its name is its content's; 8 MiB unless said); `GET /file/<name>?doc=…` gives
    it. Kept in a folder (`folder(path)`) or in S3 by Bun's own client (`Bun.s3`): tested
    against a pretend bucket, not a real one. What's given is never this site's own page: it
    runs nothing (`content-security-policy: sandbox`), is what its name says (`nosniff`), and
    what isn't a picture or a sound is taken down, not shown.
    - Lists: an item may hold one. The paperclip gives it; a picture is shown small.
      `FILES` says the folder, or `S3_BUCKET` the bucket.
    - Not built: todos 33 (nothing sweeps, and anyone with a link may keep files), 34 (whole,
      in memory, no ranges), 35 (an agent neither gives nor reads one), 38.
  - **Before lists is deployed again**: set `LINK_KEY` on Railway (it won't start without it),
    and `FILES=/data/files` (or a bucket), or its files go with each deploy. Not done: it is
    Peter's to do.
  - 70 tests, every line and function; Lighthouse 100, 100, 100, 100 (desktop and mobile, run
    here with Playwright's Chromium by `CHROME_PATH`).

- **The apps wear the logo** (Peter added `artwork/`, 8 Dec 2026; "Yes, add it"): the sail is
  the tab icon of lists, spec and the café's two pages, one file (`artwork/lightsail-icon.svg`)
  in place of four copies of a blue dot. Bun bundles it with each page; served in production
  mode, checked.

- **It is called lightsail** (Peter, 8 Dec 2026: "let's call this project lightsail and push
  to github as private"; then "Rename it all"). Until now it was `simple`. The package and its
  imports (`lightsail`, `lightsail/door`, `lightsail/doc`, `lightsail/thing`,
  `lightsail/page.css`), the function (`lightsail(db)`), the page's element
  (`<lightsail-doc>`), the files (`src/lightsail.ts`, `src/lightsail-doc.ts`) and the README.
  Private at github.com/blueshed/lightsail. Entries below, and the reviews in `feedback/`,
  say `simple`, `<simple-doc>` and `src/simple.ts`, as it was when they were written.

- **An agent is told no link** (Peter, 8 Dec 2026: "let's fix that leak"). In lists an agent
  acted as its member, the same who, so through the door it read `members` as they do, and
  their own row carries their sign-in link: the lesser key could read the greater. Found on
  the live app, where the door showed Claude Peter's own link. Now an agent has a who of its
  own (`agent/<id>`), which stands for its member (`asks`, a view): it sees and does what
  they may, but it is told no link (its member's, one they gave, another agent's), doesn't
  invite, and doesn't make or change links. What it makes is its member's. Nothing changed in
  `src/` but the door's greeting.
  - A store from before this kept its links in a table called `link`; it is brought forward
    at the start (renamed, with what's in it). Tried on a copy of a real one.
  - **The café the same** (Peter: "why has it still the same bug? I thought I asked you to fix
    it"; I had fixed lists alone, as the one deployed). Ana's agent stands for Ana: it rings
    in, and is refused the kitchen's, as before; it is told no link, doesn't invite, and its
    own link is Ana's to name, replace and take away. Spec never had it. Todo 32 is done.
    57 tests, every line and function; Lighthouse 100, 100, 100, 100.

- **Lists is on Railway** (Peter, 8 Dec 2026: "can we deploy these three apps to railway?
  … Infact just lists"): https://lists-production-ce114c34.up.railway.app. Project `simple`,
  service `lists`, uploaded from this Mac (`railway up --service lists --detach`; the repo has
  no remote). Its store is on a volume (`LISTS=/data/lists.sqlite`), `NODE_ENV=production`,
  and `ROOT_TOKEN` a random one held by Railway. The service's own setting says how it
  starts (`bun examples/lists/main.ts`), so the other two can be services beside it.
  `package.json` pins Bun (`packageManager`). Checked there: the page serves, a wrong link is
  refused, the first member's link signs in and the page arrives filled.

- **A phone shows one thing at a time** (Peter, 8 Dec 2026: "we do not have a successful mobile
  strategy"). Narrow, the page had been one long column: the places, who's in, then the thing
  you opened, with the field you write in at its far end (in spec, four and a half screens
  down). Five rules now, in the stylesheets alone, built on Gemini's first pass (one size for
  anything tapped, larger on a touch screen; room for the phone's own bars):
  - **One thing at a time** (`src/page.css`): the places and who's in, or the one you opened,
    with a way back at its head (`.back`, a link, in each page).
  - **What you write keeps to the foot of the screen,** and the line of words goes to its head,
    clear of the field and the thumb. In lists, sharing stands above it, after the list.
  - **A row keeps to one row.** The rules that broke a row in two are gone; a point's marks
    are at its right again, a dish's name gives way to its fields.
  - **One width** (42rem), said in `src/page.css`; the café had its own.
  - **The café:** the open order is the page's main part, the kitchen beside it. On a phone an
    order shows its lines and, beneath them, the menu as tiles to tap; who only cooks sees the
    tickets first.
  - Measured at 375 wide, before and after, things tapped that are under 44 px: spec 29 of 29,
    now its text fields only; the café 34 of 34, now 2 of 46 (two tick boxes, whose words are
    the thing to tap). Seen in a browser at phone width: lists, spec, the café's two screens.
  - Not done: the café's main button (Ring in, Run) is at the head of the order, not the foot
    (todo 31). Not tried on a real phone, with its keyboard up, or on its side.

- **The customer's link opened a blank page** (Peter, 8 Dec 2026: "I cannot make the customer
  link work"). A browser tells an element already in the page its attributes before it tells
  it that it is connected, so a document asked for its socket before it was counted among the
  page's documents, and the socket went to the staff's route: there the customer's link is
  nobody's, and their filled page was emptied. A document is now one of the page's from its
  first open (`src/simple-doc.ts`, three lines). happy-dom tells them the other way round, so
  every test passed; `tests/core/carried-first.test.ts` makes the browser's order by hand, and
  failed first. Seen in a browser: the customer's page says Preparing, then Ready as Ben bumps
  it. It was broken in `b5e15b9`, which I committed without walking it again.

- **The café** (`examples/cafe`, written by Gemini to the story in `feedback/cafe-spec.md`;
  Peter, of what it was for: "a story that expressed the use cases that would give crisp
  expression to anonymous and roles"). Front of house, kitchen, and each customer's own
  order. A role is the documents you're given: `only front of house invites` is the one place
  a write asks who is writing. A customer is a who, known by their order's link, and reads
  one document. The count crosses roles: the kitchen sets it on the menu, and a dish put on
  an order takes from it; at none it is 86'd. `bun run cafe`, port 3450.
  - **The one thing asked of `src/`:** a page may say its link is carried in its own address
    (`s.page(path, html, { carried: true })`), and its socket with it. A carried link is the
    only one asked there, never the browser's own, so Ana opens a customer's order and stays
    Ana. Only a page that says so takes one.
  - **Reviewed by Claude** (`feedback/006-d8a3017.md`), walked in a browser as Ana, Ben and a
    customer. Done from it: the customer's page has no button (the test now looks at what is
    drawn); a carried link is taken only where a page asks for it; an order's lines keep each
    dish's name and price as rung in, so a paid order's total holds and a dish can leave the
    menu; `Thing` asks before anything that can't be undone, by any button, and copies a link
    by whatever the thing is called (the order's component is 71 lines, from 95); a dish's
    name and price are changed at the page; the story is tested a few lines at a time; the
    café's words for agents list each document and field.
  - Not done: the members part is written three times, in lists, spec and the café (todo 30).
    Tests for it are `tests/cafe`, which alone hold all of the café.
    55 tests, 585 expects, every line and function; Lighthouse 100, 100, 100, 100 on lists.

- **The door, after four Claudes used it knowing nothing** (Peter, 8 Dec 2026: "can you run
  get claudes of different models to test the mcp?"). Haiku, Sonnet, Opus and a fresh Fable
  were each given a spec door link and no more. All four came in and wrote at about their
  eighth call, first time. What more than one of them said, and what was done:
  - **A write that did nothing says which nothing** (`src/door.ts`; three of four). It was
    `nothing changed` for five different things. Now: `no document called … is yours to
write: see list_docs`; `there is no <kind> <id> in <doc>`; `nothing was added: <doc> takes
no such <kind> from you`; `<kind> <id> isn't taken away through <doc>`; and `nothing
changed: it is already so, or those fields are read, not written`. Said from what the
    document holds for them; a page is told as before.
  - **Said once** (three of four): the greeting says who you are and to read the skill; the
    app's words are in the skill alone. The skill lists each answer and what to do.
  - **Every field explained, and a worked write** (all four): spec's and lists' words name
    each document, each field and whether it is written or read, with the call that adds and
    the call that ticks.
  - **In spec an agent doesn't invite.** It could (anyone invited), and one did, as a probe.
    Nobody had chosen that. An agent still starts a spec.
  - Not done: a name that is no document reads as an empty one (todo 28); a point changed
    after you ticked it says nothing of what it said before (todo 29).

- **Review 005 (`feedback/005-3fef0f9.md`), all findings done.**
  - **Accessible icons, marks, and contrast** (Lighthouse was failing `svg-img-alt` on lists and
    `svg-img-alt`, `aria-prohibited-attr`, and `color-contrast` on spec): `icon()` (`src/thing.ts`)
    emits `role="img" aria-label="…"` only when labelled and `aria-hidden="true"` otherwise;
    non-button marks on a point carry `role="img"`; and the dimmed `opacity: 0.6` on
    `a-spec::part(whose)` over `var(--blue)` is gone.
  - **Keyboard focus kept on a tick** (`examples/spec/components/a-point.ts`): marks are updated in
    place keyed by `data-who` (and drawn once per microtask), keeping the exact `<button>` element
    across ticks and unticks.
  - **Typed `ticked` and cleaner triggers** (`examples/spec/spec.sql`, `examples/spec/components/a-member.ts`):
    `change_point` refuses invalid `ticked` values (`null`, strings, other ints) with
    `"ticked is 0 or 1"`; `remove_member` drops the redundant `tick` cascade; `a-member` skips
    updating `members` / firing `told()` when only `path` changes.
  - 43 tests, 374 expects, 100% lines and functions across all 23 runtime files; Lighthouse
    100 / 100 / 100 / 100 (and Agentic Browsing 100) on both `examples/lists` and `examples/spec`.

- **The apps are `examples/lists` and `examples/spec`** (Peter, 8 Dec 2026: "we need example to
  become examples/lists and spec to be examples/spec then we can have a strategy for how to
  show each site"). Moved with their history; imports, tests, scripts (`bun run dev`,
  `bun run spec`) and the README follow. Spec borrows from `examples/lists/`. Entries below
  name the folders as they were.
  - **Each example's store is beside its own code** (Peter: "the database files are in the
    examples themselves"): `examples/lists/lists.sqlite`, `examples/spec/spec.sqlite`, unless
    `LISTS` or `SPEC` says otherwise. The two stores there were are moved, whole.
  - **The tests are sorted by what they test** (Peter: "organised with core, lists, and
    spec"): `tests/core`, `tests/lists`, `tests/spec`; what they share is `tests/dom.ts`. Each
    holds its own alone: core every line and function of `src/`, lists all of lists, spec all
    of spec. For that the document element's tests left lists' page for a page of their own,
    of nothing but documents (`tests/core/doc.test.ts`; todo 27).
  - **One way to import, and spec no longer borrows from lists** (Peter: "the imports of spec
    are wrong they were refering to lists"; "surely src should be described in package.json
    and then shared should be in core and we'd have a universal import route?").
    `package.json` says what `src/` gives: `simple`, `simple/door`, `simple/doc`,
    `simple/thing`, `simple/page.css`. What both examples used is in `src/` now: the base a
    thing's element is made from with its dialog and icons (`thing.ts`), and the page's
    stylesheet (`page.css`), which each example's own stylesheet imports. Examples and tests
    import by those names; no example names another.
    `simple/thing` has a test of its own in core, on two elements made for it, with no server.
  - **A point is drawn once for all that changed together.** A tick changes three fields; drawn
    between them, my mark was taken away and made again, and lost the keyboard.

- **The page arrives with its documents filled** (Peter, 8 Dec 2026: "in other projects we had the
  dom element injected into the index html so we did not have to subscribe like now").
  - **`s.page(fresh)`** (`src/simple.ts`): Bun's static HTML bundle stays at `/_shell`, and `/`
    reads it (kept once in production, fetched each time in dev so hot reload works) and runs
    `HTMLRewriter` over each `<simple-doc doc="…">` for whoever the `link` cookie names, with
    `cache-control: no-store`. With no link, or one that opens nothing, the bare shell is served
    as it is. Both `example/server.ts` and `spec/server.ts` use it, with no change to any
    component.
  - **One mapping, not two** (`src/attrs.ts`, 7 lines): a thing's `id` and non-null `body` fields
    to attributes, shared by `src/simple.ts` (escaped with `Bun.escapeHTML`, since
    `HTMLRewriter.setAttribute` does not escape `&` and cannot create child elements) and `hear()`
    in `src/simple-doc.ts`. `hear()` now diffs against `el.attributes` rather than a `WeakMap`, so
    an attribute that arrived from the server and later becomes `null` is taken off.
  - **No resending on open.** Each filled `<simple-doc>` carries `rev`, a hash (`Bun.hash`) of the
    document's JSON. The page opens with `{ open, rev }`: if `rev` still holds, the server registers
    the open and sends nothing, and the page keeps its children; if stale, the server sends
    `{ doc, clear: true }` before the current things so nothing that has gone stays behind.
  - **`s.routes`** (`src/simple.ts`): `/in/:link`, `/out` and `/live` are spread into `Bun.serve`
    as one object beside `"/": s.page(dev)` and `"/_shell": page`.
  - **Small fixes met on the way:** `background: Canvas` on `:root` (`example/lists.css`) so
    Lighthouse reads dark-mode contrast against the canvas instead of white; and happy-dom's
    `customElements.define` is shimmed in `tests/dom.ts` to invoke `attributeChangedCallback` on
    upgraded elements as browsers do.
  - Not yet: todo 26 (the open list or spec is named after `#`, which the server never sees, so
    only fixed-name documents arrive filled).
    `src/` is 557 lines (497 before this, +60). 38 tests, 345 expects, every line and function;
    Lighthouse 100, 100, 100, 100.

- **Spec, an app in `spec/`** (Peter, 8 Dec 2026: "can't we write a spec mcp where you can
  exchange ideas with gemini and I don't have to type so much?"; "Why is it not the same as
  lists?"; and, after we had used a list for it, "So the story of spec is not quite the list
  story"). Lists, but for whose a point is and whose a tick: the story in
  `feedback/spec-story.md`, its tests named by the story's lines.
  - **An agent is a member itself.** Invited as an agent, its one link opens the door and no
    page, and what it says is its own. (In lists an agent's link acts as whoever made it.)
  - **A point says whose it is,** and only who said it changes it or takes it away. Changed, it
    loses its ticks.
  - **A tick is somebody's:** anyone's but the sayer's, given and taken back by whose it is. A
    point says who agrees (`ticks`) and who it still waits for (`waits`); waiting for nobody,
    it is agreed. A spec says how many of its points wait for you.
  - Nothing changed in `src/`. The page draws a member as lists does and uses its stylesheet;
    three components of its own (`a-spec`, `the-spec`, `a-point`). `bun run spec`, port 3440.
  - Two pages are now tested (happy-dom), so each test file has its own globals and modules:
    `bun test --isolate`.
  - Walked in a browser with two agents at the door by curl: points arrive as said, each with
    whose it is; a tick of another's point agrees it; changing another's point and ticking
    one's own are refused in words.
  - **Whoever invited a member removes them,** asked first (Peter, the same day: "I cannot
    delete an invited user. I put gemini in the wrong input"); the first member removes anyone
    but themself. Their link opens nothing, their points and ticks go with them, and those
    they invited pass up. Spec has a member row of its own for it, so the question it asks is
    true of spec.
  - **A member's row begins with what they are** (Peter: "can we not use lucides robot … so we
    do not need the 'agent' word on each line?"): Lucide's `user` or `bot`, drawn in the
    component, nothing installed. Seen in a browser.
  - **Marks, not a line of words** (Peter, of who had ticked what: "that information is not
    clear"; "use better signifiers - colour or marks"; "the words are primary, who should be
    the second line"). Each member has a colour, one of six by the order they joined, said in
    the document (`colour`). A point is its words; beneath them who said it, in their colour,
    and its number, so "point 9" can be found; and a mark for each of the others, filled and
    ticked in their colour if they agree, an outline if it waits for them. My own mark is my
    tick. A bar down its side says it is agreed. Built to a drawing he approved; seen in a
    browser on his own spec.
  - **The same for lists** (Peter: "can we apply the same grace to the example without adding
    to much code?"). Every body that names someone says their `colour`; a row that says it is
    drawn in it, by the stylesheet alone. A member's row begins with a person and an agent's
    link with a robot (the word "agent" gone), a list says whose it is in their colour, and so
    does each share. The icons and the six colours are the example's now; spec uses them and
    its own copy is gone. Thirty lines more across both pages. Seen in a browser.
  - Not yet: todos 23 (replace a link), 24 (change a point at the page), 25
    (nobody is told it's their turn).
    36 tests, 306 expects, every line and function.

- **Review 004, made one, and most of it done** (Peter, 8 Dec 2026: "please consolidate 004 and
  begin to complete the work"). Gemini's review of `9f9faf3` and the lenses' are one file,
  `feedback/004-9f9faf3.md`: each finding once, where it came from, how it stands, Gemini's
  text below as written. Done here, a failing test first where a test can see it:
  - **The way out is a thing done** (Gemini 7): a POST from this site's own pages (`/out`
    answers a GET with 405, another site's page with 403), by a button in a form on my row.
    A link to it, or a picture of it on another site, signs nobody out.
  - **The dialog's default by the platform** (Gemini 6). Peter asked for the right-most button
    to be the default, cheating by layout if need be; `autofocus` does it without the cheat. The
    buttons are Cancel then the action, as they read and as Tab goes, in the dialog's own form,
    which closes it with the button's value. Seen in a browser: the keyboard starts at Remove,
    at the right.
  - **Return held down isn't an answer** (the lenses' suspicion): held from the ×, it would
    have landed on the default, which deletes.
  - **The line of words is done with once something is written** (Gemini 5).
  - **Icons stand in columns** (Peter: "they do not form nice columns"): each of a row's small
    buttons is as wide as the next. Measured in a browser: ✎ over ↻, ⇥ over ×, on every row.
  - **Taken away** (the `delete` lens): a duplicate focus rule, `main[hidden]`, three
    declarations a dialog already has, `--wash`, two `:is()`, `text-decoration` in the reset,
    `type Heard`, a test of the same thing twice, the list's own ×, and a view read in
    `share_list`. The README says a person has one link of their own.
  - Not done, and why: todo 21 (two things). The sizes review 003 asked for are further off:
    `src/` 455 lines, `example/` 880, `tests/` 1,193.
    26 tests, 231 expects, every line and function; Lighthouse 100, 100, 100, 100.

- **Not connected is two things, and neither can be written in** (Peter, 8 Dec 2026: "So a not
  connected still tries and has inputs - this is not clean"; "Yes, build it"). A page signed
  out, or with no link, tried again every 30 seconds for ever and showed its fields as if they
  could be used: it couldn't tell not being let in from a dropped socket, because a browser
  doesn't say why a socket was refused.
  - **The server says which.** `/live` lets every socket in. One with no link, or a link that
    opens nothing, is closed at once with 4401 and the words: "You need your link to come in.",
    "That link opens nothing." (Before: a 401, which the page never saw.)
  - **Two states.** A document says `:state(lost)` while its socket has dropped and it tries
    again, `:state(out)` when it isn't let in: then it tries no more. The page no longer guesses
    ("the usual why is no link"), and a link replaced while its page was away is told so when it
    comes back, where it had said "Not connected" for good.
  - **Nothing can be written in either.** The library makes each document `inert`, and a write
    isn't kept to be sent late: it is refused ("That wasn’t sent: try again in a moment.", or
    the server's words when out). That is todo 18, done. The example's stylesheet hides the
    page's fields while lost and takes them away when out, where the one line says why,
    mid-page, and "Not connected" is said only while lost.
  - **One wait at a time, with nothing kept.** A try that never opened is waited for still by
    whoever waited; it had made a new promise each time, each holding the last (Gemini's 004,
    1).
  - Gemini's review of `9f9faf3` (`feedback/004-9f9faf3.md`), each claim checked: 1 and 3 are
    done here; 2 and 4 in the entry below; the rest is todo 22.
    26 tests, 226 expects, every line and function; Lighthouse 100, 100, 100, 100. Walked in a
    browser on the store in memory: with no link, only "You need your link to come in.",
    mid-page, no fields; then in, the server stopped: dimmed, no fields, "Not connected"; the
    server back: in again. `src/` is 446 lines (438 before this).

- **Two faults in `9f9faf3`, found by the lenses** (Peter, 8 Dec 2026: "want to give them a
  run?"; "Yes, do both"). `size` is the coder's; `diff` and `delete` were each run by a reader
  that hadn't seen the work, and what they found is in `feedback/004-9f9faf3.md`, checked
  against the code. Fixed here, a failing test first for each:
  - **A document named anew while the socket is lost kept the other's things** (mine, in
    `9f9faf3`: `open()` waited for the socket before it emptied). With one list open and
    another gone to while the page waited, the first's things stayed under the second's name,
    and × on a share there would have unshared the second list. It is emptied at once.
  - **A `$` in a name garbled the question** asked before a delete: a list named `US$$` was
    asked about as “US$”. The name is put in as it's written.
  - todo 18 and one test comment, which the readers found stale, say what is so.
  - Not done: the rest of that review (its test gaps, what `delete` found can go, about 25
    lines): todo 21.
    26 tests, 225 expects, every line and function.

- **A way out** (Peter, 8 Dec 2026: "we need a logout button next to the pencil of the current
  user!"). `simple(db)` gives a third route, `out`: the browser is told to forget its link and
  sent to `/`. The link itself is as it was, and opens what it did. The example has it at
  `/out`, and on my own row, beside the pencil, ⇥ is a link there ("Sign out"). It doesn't ask
  first: the link isn't lost (whoever invited you sees it, and yours is on your own row to
  copy before you go). 26 tests, 222 expects, every line and function; Lighthouse 100, 100,
  100, 100. Pressed in a browser on a store in memory: the page came back empty, saying "Not
  connected · You need your link to come in." Another tab of the same browser, open at the
  time, stays in until it is loaded again (todo 20).

- **A page asks in a dialog of its own** (Peter, 8 Dec 2026: "I don't seem to be able to delete a
  list"; "Make it a rule only to use html modals never javascript prompts"). Deleting a list
  asked by `confirm()`. The Claude app's browser pane shows no such dialog and answers Cancel,
  so there the × did nothing, and said nothing. The list now asks in a `<dialog>` in its own
  display: "Delete “Foods” and everything on it?", Keep it (where the keyboard starts) or
  Delete it; Escape keeps it. The rule is in the README and a test holds it: no `confirm(`,
  `alert(` or `prompt(` in `src/` or `example/`. 25 tests, 216 expects, every line and
  function. Seen in the pane on Peter's running example: the dialog came, and Keep it kept his
  list. Delete it is tested, not pressed there.
  - **A link and a member ask too** (Peter, the same day: "I deleted claude's link testing to
    see if it confirmed? It did not"). Only a list asked. A link taken away can't be got back,
    and a member removed is more than that, so their × asks first, in the same dialog: its
    question is said beside the thing's display (`asks(question, sure)` in `thing.ts`), and
    `Thing` does the asking for any kind that has one. An item and a share still go at once.
    25 tests, 219 expects, every line and function. Seen in the pane: Sam's × asked, and Keep
    it kept her.
  - **Laid out as Apple's guidelines say** (Peter, the same day: "buttons to the right and
    action furthest right"; "I also hope they support escape key for cancel too"). The buttons
    keep to the right, what the dialog does furthest right ("Delete", "Remove", in red), Cancel
    to its left, filled, the default. No trick was needed for the default: a dialog starts the
    keyboard at its first button, Cancel is first, and the stylesheet only moves the pair to the
    right. Cancel is the default, not the action, because what's asked can't be undone, as the
    guidelines say of such. Escape is the dialog's own. Pressed in the pane on Peter's running
    example: the keyboard started at Cancel; Escape closed it and kept Sam; Return did the same.
  - **The right-most button is the default** (Peter, the same day: "The default action it the
    right most button - but the browser takes the first button so using layout you can cheat
    it - please"). The line above is no longer so: the default is what the dialog does, not Cancel.
    It is first in the dialog, so the keyboard starts there, and the stylesheet lays the pair
    out the other way round (`row-reverse`), so first is right-most: Cancel, then Delete, filled
    red. Return does it; Escape cancels. Seen in the pane: the keyboard started at Delete, at
    the right. Escape was pressed in the pane with the layout before; with this one it is the
    dialog's own still, and not pressed again (Peter was using the tab).

- **The page speaks in one place** (Peter, 8 Dec 2026: "so that is a toast - should we consolidate
  that with the feedback we are already giving in the application?"; "Yes, build it"). The badge
  of the entry below is gone. The page's one line (`#no`: refusals, notices, the socket's own
  words) is drawn as the toast, at the foot of the page wherever it's scrolled, and isn't there
  when it has nothing to say. While a document is lost the line says "Not connected", before
  whatever else it says ("Not connected · somebody has that name"), for as long as it's so. The
  stylesheet alone; no script changed. Walked in a browser on a store in memory: a refusal
  alone, the same with the server stopped, and the line emptied. The gate holds (24 tests, 199
  expects), Lighthouse 100, 100, 100, 100. `example/` is 795 lines (790 with the badge).
  Not tried: how a screen reader says the words the stylesheet adds (todo 19).

- **A page says when it isn't connected** (Peter, 8 Dec 2026: "we have not connection state
  feedback"; "Yes, build it"; "some visual connection badge would help?"). While its socket is
  lost, each `<simple-doc>` says so by a state, `:state(lost)`: set when the socket closes
  (lost, never let in, or shut out), taken off when the next one opens; a document put on the
  page meanwhile says it too. The library says no more than that; a page draws it. The example
  draws a badge, "Not connected", at the foot of the page (`#lost`, shown by
  `body:has(simple-doc:state(lost))`), and dims its documents, which may be old. Tested with the
  page (24 tests, 199 expects, every line and function). Walked in a browser on a store in
  memory: the server stopped, the badge came and the lists dimmed. Its going when the server
  comes back is tested, not walked: starting the preview loads the page anew. Lighthouse 100, 100,
  100, 100. `src/` is 433 lines (424 before it), `example/` 790 (765).

- **Gemini's review of `7f7b1c0`** (Peter, 8 Dec 2026: "Yes, fix 003"; and, of its first finding,
  "surely replacing your own link should redirect the page there?!"). The review
  (`feedback/003-7f7b1c0.md`, lenses `diff`, `size`, `delete`) is folded in here and in the todo,
  each claim checked first, a failing test for each. All of it was true. 24 tests, 193 expects,
  every line and function; Lighthouse 100, 100, 100, 100.
  - **Replacing your own link sends your page in by the new one** (review 1, Peter's answer, not
    the review's). Since the entry below, a member who pressed ↻ on their own row was shut out:
    their page was closed before it heard the new link. The review would have had only an inviter
    replace a link. Instead the page whose own write replaced its own link stays in by the new
    one (`simple.ts`), hears it, and the example's `a-member` sends the browser there, which sets
    its cookie. Another page of theirs on the old link is closed as before. Walked in a browser
    on a store in memory (preview `simple-walk`, :3431): invited, came in, pressed ↻, was at `/`
    by the new link, the old one a 401.
  - **The page's socket, one at a time** (review 2). While it waits to try again, whatever asks
    for a socket waits for that one, where it had opened another and left the first try running
    to open every document twice. A document is opened on the socket there is, once, however
    often asked. A write made in the wait is sent when the socket comes (todo 18). Shut out
    (4401), the page says so once, not once a document, and a write after it says the same, not
    "That wasn’t sent". With no list open there is no field to add an item.
  - **A write goes through the document it was written in** (Peter, 8 Dec 2026, passing on
    Claude's review). One made while the page waited for its socket named its document only
    when the socket came: with another list opened meanwhile, it was written there. It is named
    as it's written.
  - **Named what it's named, spaces or no, nothing is changed** (review 3): a member and an
    agent's link, as an item and a list already were.
  - **Taken away** (review 4): a style that did nothing (a disabled name's cursor); `WAIT` and
    `LONGEST` are the page's own, not exported; the unsubscribing before a page is closed (Bun
    does it: the tests pass without). Kept, against the review: the components' `export` and
    `define()` (Peter's "named exported classes, defined once"), and `export type Write`, which
    is how an app names what it writes.
  - **Size**, which the review asked not to grow: `src/` is 424 lines (was 409; asked: 415 or
    fewer), `example/` 765 (was 766; asked: 760 or fewer), `tests/` 1,084 (was 1,019). The page
    staying in by its new link, and one socket at a time, are what `src/` grew by.

- **Gemini's review of `5e74ebb`** (Peter, 8 Dec 2026: "Yes, fix 002"). The review
  (`feedback/002-5e74ebb.md`) is folded in here and in the todo, each claim checked against the
  code first, a failing test written for each, then the fix. All of it was true. The gate holds:
  23 tests, 177 expects, every line and function.
  - **A replaced link's page was told the new link** (review 1). A link was asked only when its
    page sent something, so a page that kept quiet went on hearing, the member's new link too.
    Now after every write each open page's link is asked, and one that opens nothing is closed
    (4401) before anything is told. A removed member's page is closed the same way: it is no
    longer told that everything has gone. Asking a thousand pages' links is 0.39 ms a write
    (measured apart, on a table of a thousand links).
  - **An `Origin` that is no address was a 500** (review 2): `null`, as a sandboxed frame or a
    file sends, or anything unreadable. It is a 403. Whether it was http or https is still not
    compared (todo 17).
  - **Written as it already is, a thing isn't changed** (review 3): an item, or a list's name,
    written as it stood answered nothing; it says "nothing changed", as the door's skill says.
  - **A page whose link opens nothing says so and stops** (review 4): it went blank and tried
    again for ever. It is emptied, says "That link opens nothing." once, and tries no more.
  - **A write that isn't sent is said not to be** (review 5): one made while the socket closes was
    dropped in silence, and a comment said otherwise. Its document says "That wasn’t sent: try
    again in a moment." One made while there is no socket at all is todo 18.
  - **A link named and replaced in one write keeps the new name** (review 6).
  - **Small things:** a message that is a list is no message; the door wants a document named in
    words; sharing finds its list by its id; Return while a word is still being composed (an
    IME) is the word's, in the page's fields and a name's.
  - The reviews stay in `feedback/` (the café's spec points at 002), not removed as the first was.

- **`.env.example`** (Peter, 8 Dec 2026: "can we have a .env.example?"): the example's four settings,
  `ROOT_TOKEN`, `PORT`, `LISTS` and `NODE_ENV`, each said. `.env` is ignored.

- **Gemini's review of `c13233d`, and Windmill's gate** (Peter, 8 Dec 2026: "windmill got to 100%
  coverage by using happy dom - it also used bun fmt and bun check - can you do the same and while
  you are at it address the feedback to the current commit from gemini"). The review
  (`feedback/c13233d.md`) is folded in here and in the todo, each claim checked against the code
  first, and removed. Nearly all of it was true.
  - **The gate is `bun run verify`:** `bun fmt --check`, `bun check`, `bun test --coverage`, held
    at every line and function of what runs (`bunfig.toml`). 22 tests, 163 expects. The page's
    side is tested in happy-dom (`@happy-dom/global-registrator`, a second development
    dependency) against the real server: `tests/page.test.ts` walks the page as a person does,
    the document element, each component and the page's own script. `tests/dom.ts` is what they
    share. The example's entry is `example/main.ts`, three lines, the one file no test runs.
  - **A page still open could act after its member was removed** (review 1; todo 7): it could
    invite, make a link, make a list. A socket's link is now asked at every message; one that
    opens nothing closes it (4401) with nothing written. A replaced link's page closes the same
    way. The example turns `foreign_keys` on (and WAL, and a busy timeout).
  - **A link opens its own way in and no other** (review 2): an agent's link no page, a person's
    no door. The app's `link` has a third column, `label`: null for a person's own.
  - **The socket is held to what a page may send** (review 3): a frame that isn't a message is
    said to be none (it threw); a body is a set of named fields (a string or a list replaced the
    whole body); a socket comes from this site's pages alone (`Origin`); a page has at most 64
    documents open; a cookie set behind a proxy that ends TLS is `Secure`.
  - **A refusal is the app's words or none of the store's** (review 4): a trigger's `raise` and a
    named check are said; anything else is "that couldn't be written", and logged. Sharing a
    list twice had said `share.list, share.member`; it says "it is shared with them already".
  - **A write is kept, so it isn't called a refusal** (review 5): one that changed rows nobody has
    open answers nothing, not "nothing changed". What's told is published after it is kept.
  - **An item is done or it isn't** (review 6), a named check; untyped or null, `done` is refused.
  - **`<simple-doc>`** (review 7): a thing is found by its kind and key, not a selector made of
    them; a field a body no longer has is taken off; `key` is the thing's id whatever a body
    says; taken off the page it closes its document and keeps its name; a lost socket is tried
    again after 1 s, then twice as long each time up to 30 s, and "You need your link" is said
    once; nothing is sent on a socket that isn't open.
  - **Names joined as JSON, not by a space** (review 8): a socket's topic and a thing's key.
  - **The example:** every name and text trimmed; "only its maker shares a list" and "…stops
    sharing a list" said, not "nothing changed"; one own link a member (a unique index); an
    agent's link renamed by its name and replaced only by a change of its path; the app's words
    follow the skill in `read_skill`; only a list is opened by the address; Return writes what's
    typed and leaving a field doesn't; Escape leaves a name as it was; "Share with" is offered
    once the list says it's mine (it flashed).
  - **Checked and left:** two rapid opens are sent in the order made (the review feared not).
  - **Not done:** an agent's reach over the members (todo 13); a list's document asked by a name
    SQLite can't search by (14); what's typed is lost when a write is refused (15); the door reads
    its skill from `.claude/` as it's imported (16).
  - Walked in the pane on Peter's store with real keys: Tab left "tea" unwritten, Return added
    it; sharing again was refused in its words.

- **The door has met a real client** (todo 8; Peter, 8 Dec 2026: "Yes, try it"). Claude Code 2.1.335,
  run headless with the door as its only connector (an agent's link on the preview, `:3430`), was
  asked, with no other guidance, to find out what it holds, add eggs to the shopping list and tick
  milk. It connected, listed the six tools, called `list_docs` and `read_skill` first, read each
  document, then `add_thing` and `edit_thing`, and read the list again: 14 turns, nothing refused
  by the app. Its first four `read_doc` calls named the document `url`, a guess (the client had
  not shown it the tool's schema yet); the door's refusal, "read_doc needs doc", put it right.
  The eggs and the tick are on Peter's test list. Not tried: Claude as a connector in a chat,
  which needs the door somewhere it can reach.

- **`tests/`, and Bun's types** (Peter, 8 Dec 2026: "we need a tests folder and to install bun
  types"). The test is `tests/simple.test.ts`. `@types/bun` is installed, a development
  dependency, the only one (`bun.lock`; `node_modules` ignored), and `tsconfig.json` names it: `bun
check` now checks the repo as it stands, where before I borrowed fewer's types from outside.
  Nothing is needed to run simple but Bun.

- **The difference, asked a document at a time** (todo 1; Peter, 8 Dec 2026: "Yes, change it").
  - **`src/simple.ts`:** after a write, each open document is asked again for its one person,
    whole, as one JSON text, and compared with what they were told; only one that no longer reads
    as it did is looked into, thing by thing. Asked so, the view reads what is that person's, not
    all that exists. What's open and what was told are one table now (`heard`), a row a
    document; `open` is gone. A write that writes no row (`total_changes()`) is "nothing
    changed" without asking anything.
  - **`example/lists.sql`**, three faults of mine the new bench showed, each keeping a document's
    asking from being its person's alone: no indexes on what the view joins by (five now); the
    shared parts of the view as `with` clauses, built whole each time (now views of their own,
    `sees` and `a_list`); and id columns with no type, which SQLite can't join by an index
    (`integer` now, on a new store; a store already made keeps its tables, and works).
  - **Measured again** (`bun run bench`, same machine; ms a write):

  | case                                             | people | items a list |       before | library | and the SQL |
  | ------------------------------------------------ | -----: | -----------: | -----------: | ------: | ----------: |
  | a list each, all open                            |    100 |          100 |           16 |    4.85 |        3.73 |
  | a list each, all open                            |  1,000 |          100 |          170 |     127 |          37 |
  | a list each, only mine open                      |  1,000 |          100 |           32 |    0.33 |        0.17 |
  | one list shared, all open                        |  1,000 |          100 |        2,299 |     902 |         667 |
  | a list each and the members, all open            |    100 |           10 |           62 |      23 |        6.15 |
  | a list each and the members, all open            |    300 |           10 |        1,347 |     463 |          48 |
  | 20 lists each; 30 people at one, and the members |  1,000 |           50 | not measured |     559 |          19 |
  - **What it says now:** a write costs what is open, about 0.4 ms for each thousand rows, and
    nothing for what is only kept. A thousand people with a million rows kept and thirty pages
    open is 19 ms a write. One list open on a thousand pages is still two thirds of a second.
  - **Not done** (todo 12): every open document is still asked after every write. "Only those a
    write could have touched" has no sound answer from the view alone; it would take the app
    saying more.
  - Tested: the 7 tests pass unchanged but for the table they look in. Walked in the pane on
    Peter's store as it was: a tick and back, a table's refusal, a write to nothing.

- **The difference, measured** (todo 1; Peter, 8 Dec 2026: "Yes, measure it"). `bench/difference.ts`
  (`bun run bench`): the example's store in memory, documents opened as pages would, one item
  ticked through its document; the median of up to 15 writes, each the write and the difference
  told after it, no sockets. On Peter's Mac, Bun 1.4.5, SQLite 3.54.0:

  | case                                  | people | items a list | rows open |  told | ms a write |
  | ------------------------------------- | -----: | -----------: | --------: | ----: | ---------: |
  | a list each, all open                 |     10 |          100 |     1,010 |     1 |       1.62 |
  | a list each, all open                 |    100 |          100 |    10,100 |     1 |         16 |
  | a list each, all open                 |  1,000 |          100 |   101,000 |     1 |        170 |
  | a list each, only mine open           |  1,000 |          100 |       101 |     1 |         32 |
  | one list shared, all open             |    100 |          100 |    20,000 |   100 |         32 |
  | one list shared, all open             |  1,000 |          100 | 1,100,000 | 1,000 |      2,299 |
  | a list each and the members, all open |    100 |           10 |    11,100 |     1 |         62 |
  | a list each and the members, all open |    300 |           10 |    93,300 |     1 |      1,347 |
  - **A write costs what everyone has open, not what it changed:** about 1.6 ms for each thousand
    rows open, whoever's they are. Ticking one item among a hundred people is 16 ms; among a
    thousand, 170 ms.
  - **It costs what exists, too:** with one small list open among a thousand people's, a write is
    32 ms. A probe showed why: asked for one person's one document the view answers in 0.25 ms
    (with an index on what it joins by; 2.78 ms without), but asked for "whatever is open" it is
    built whole, 10 ms, and a write asks so three times. Indexes don't change that.
  - **The members are the wall.** Everyone sees everyone, so the document is people squared: with
    300 people who have it open, any write at all, a tick of milk, is 1.3 s.
  - So: sound for a household or a team (tens of people: a millisecond or two), slow by a
    hundred with big documents, and not usable by a thousand as it stands. Todo 1 stays open
    with what was found; nothing in `src/` is changed.

- **One script in the page** (Peter, 8 Dec 2026: "bun bundles ts so why do you import seperate
  scripts?"). `index.html` named each component in a tag of its own, my choice and a needless
  one. It names `page.ts` alone, which imports the document element and the six components.

- **One row for each member, and a list can be deleted** (Peter, 8 Dec 2026: "how do you delete a
  list?"; "the agent button is a copy link - can the user button not be the same? having two rows
  per user is inconsistent"; "alignment - not baseline?").
  - **A list is deleted by its maker**, from its own head (`the-list`, ×), asked once; its items
    and shares go with it (`drop_list`, `example/lists.sql`). I had left it out. A list that has
    gone, deleted or no longer shared with me, is no longer the open one: `<simple-doc>` says
    `gone` (a thing's kind and id) and the page hears it (`src/simple-doc.ts`, `example/page.ts`).
  - **A member is one thing.** Their link is their `path`, on the member, where it's mine to see
    (theirs, or whoever invited them); an `a-link` is only a link made for an agent. A member's
    row copies their link as an agent's does; ↻ replaces it (a change of `path`); ✎ on my own
    row is where I name myself, the field taking the name's place while I type.
    `a member keeps their link…` is gone with the row it refused; replacing one not mine to see
    is refused: "you replace only your own link, or one you gave".
  - **Whose a list is stands on its name's baseline**, and its × is no longer bold.
  - Tested (`simple.test.ts`, 7 tests, 84 expects): a list deleted by its maker, refused to
    another, told to both; the trust network retold with one thing a member; an agent's link
    replaced.
  - Walked in the pane with real clicks: a list deleted (the question it asks seen by a stand-in
    for the browser's own dialog, which I didn't open), then two others opened; my name changed
    by the pencil and back; Sam's row copied her link (it is on Peter's clipboard).
  - Found on the way, fixed before it was seen: closing the open list on any clearing of its
    element also closed it when the socket came back or another list was opened.

- **A list's row is its link** (Peter, 8 Dec 2026: "I create a list and click on it but it does not
  become the current list! Button is dead?"). In the rewrite the link was only the list's name,
  58 of the row's 204 pixels, while the whole row lit under the pointer: a click beside the name
  did nothing. I had checked it by calling the link's `click()`, not by clicking where a person
  does. The link is now the whole row, its padding too (`components/a-list.ts`, `lists.css`),
  and an item's tick and a link's copy reach their rows' edges the same way. Checked with real
  clicks in the pane: a new list's row away from its name, a row's very edge, an item's rim.

- **The components, written as web components are** (Peter, 8 Dec 2026: "are your components
  canonical?"; "Yes, rewrite them").
  - **A thing asks, and the document writes.** A component dispatches `write` (some of its body,
    or null to be taken away) and `<simple-doc>` hears it from its own children
    (`src/simple-doc.ts`); no component reaches up to its parent. `doc.write()` stays, for an add.
  - **Display state is the element's own.** The list that's open is `a-list:state(here)`, not an
    attribute written into the document.
  - **Real controls, so a keyboard works.** An item is a checkbox button (`role`, `aria-checked`),
    a list among mine is a link (`<a href="#list/1">`), a link's copy is a button, and a name
    written where it stands is a field, read-only unless it's mine.
  - **Built once.** Each kind's display is a `<template>`, copied in its constructor; listeners
    are added there, on its own controls, never as `onclick` on the element. Each class is named
    and exported, watches only its own attributes, and is defined once (a hot reload no longer
    throws).
  - **One component, one job:** the list at the head of its own document is a kind of its own,
    `the-list` (`example/lists.sql`, `components/the-list.ts`); `a-list` is a list among mine.
    Naming a list is an edit of `the-list`.
  - `example/lists.css` reaches the new parts (`toggle`, `name`), and shows where the keyboard is.
  - Walked in the pane: a list opened by its link and marked by its state; an item ticked and
    unticked by the space bar; a list named by typing and Return, heard in both documents. On the
    way my first keyboard try pressed × and removed "sparkling water" from Peter's test list; it
    is back, with a new id.
  - Not done: todo 11.

- **Each web component a file, and the styles a stylesheet** (Peter, 8 Dec 2026: "web components
  should be in their own file and import css in the index.html"; "a components folder?").
  - `example/components/`: `a-list.ts`, `an-item.ts`, `a-share.ts`, `a-member.ts`, `a-link.ts`,
    each one element, and `thing.ts`, what they share. `example/page.ts` is the page's own: which
    list is open, its line of words, where to type. `views.ts` is gone; `index.html` names each.
  - `example/lists.css`, linked from `index.html`, is every style: the page's (out of its
    `<style>`) and the components' (out of a string in the script). A component's display is
    still its shadow DOM; it names its parts (`words`, `does`, `drop`, `tick`, `whose`) and the
    stylesheet reaches them with `::part()`.
  - A list among mine marks itself as the one open (it listens for the hash), and a link says its
    notice by an event (`said`), so no component knows the page.
  - Found on the walk, fixed: a browser that refuses the copy of a link (the page not in front)
    threw; it is said now, as a refusal.
  - Looked at in the pane: the same page; a tick, the open list's mark, what's offered to whom.

- **`src/`** (Peter, 8 Dec 2026: "create src folder"). The library's three files are in it:
  `src/simple.ts`, `src/simple-doc.ts`, `src/door.ts`. The example and the test import them from
  there; entries below name them as they were.

- **A simplicity pass** (Peter, 8 Dec 2026: "is it dry kiss and yagni?"; "Yes, do the pass"). It only
  removes. Measured before and after, formatted at 120 wide:
  - **The door, 174 lines to 89** (`door.ts`). One era of MCP (`initialize`; 2025-06-18 and
    older): the 2026-07-28 era, copied from joined, is gone until a client asks. The skill is
    served one way (`read_skill`); the resource is gone. A verb needs what its own schema says,
    read from the schema, and one open and close serves a read and a write alike.
  - **Rules on the tables** (`example/lists.sql`): a name that can't be empty is a named check on
    its table, and a link's token is its column's default. `raise` 15 times to 8, the token made
    in 3 places to 1; a list's body is said once (a CTE) for the two documents it is in.
    `simple.ts` says a table's refusal by its constraint's name (150 lines, was 152). The file
    itself is longer, 127 lines to 138: the tables take a line a column now.
  - **A link replaced is a new link** (a row put in, the old taken out), so a page hears the old
    one go and the new one come.
  - **Dropped, unused:** `tell` handed out by `simple()`, `ROOT_NAME`, the package's `exports`.
  - **Tests that stand alone** (`simple.test.ts`, 459 lines to 347; 6 tests, 76 expects): each
    starts the example on a store of its own. New: a table's rule refused by its name, to a page
    and through the door; an edit without its id is refused and never an add.
  - Walked on a fresh store in the pane (the three table rules refused in their words, a link
    replaced) and through the running door as an agent.
  - Left as it is: the brute difference, until it's measured (todo 1).

- **A list says whose it is** (Peter, 8 Dec 2026: "ux does not say who owns a document? just who it
  is shared with"). The view gives a list `by` (its maker's name) and `mine`, and a share
  `mine` (`example/lists.sql`). The page draws "Peter’s" beside an open list's name, and the
  maker's name beside another's list among mine. What only its maker may do is offered only to
  them: naming it, sharing it, and a share's ×. The tests state both bodies (`his`, `hers`).
  Looked at in the pane as Peter and as Sam.

- **A document opened once, and closed** (Peter's Web Inspector, 8 Dec 2026: `{"open":"list/1"}`
  sent twice, and the list told twice). `<simple-doc>` read its name after waiting for the
  socket, by when the page had named it and opened it again. It now opens when it is named, once;
  naming another, or leaving the page, sends `{"close": "…"}`, a third word of the socket's
  (`simple.ts`), so a document off the page is told no more. Todo 4 is done by it.
  - Tested (`simple.test.ts`, 4 tests, 72 expects): a closed document is told no more; closing one
    never opened does nothing.
  - Checked in the pane: after a load, one close left the list told nothing while an agent added
    to it, so it had been open once; opening it again sent one open and told its four things.

- **Trust by links, the door and its skill** (Peter, 8 Dec 2026: "we used links to create trust
  network in the other three apps can we do the same here and keep it really simple? And the mcp
  and skills?"; of the door's tools, "I think you liked windmills mcp tool better"). Read first:
  joined's, Windmill's and Patchwork's members, links, MCP doors and skills, in their code.
  - **A link is who you are.** simple now asks one thing of an app, `link (token, who)`, and
    takes no `who` function: `/in/<token>` signs a browser in (`simple.ts`, now 145 lines).
  - **The trust network is a document** in the example (`example/lists.sql`, now 127 lines):
    `members` holds who's in and the links you may see; inviting, naming yourself, removing,
    an agent's link and replacing a link are its triggers. A link is made in SQL. Those a removed
    member invited, and their lists, move up to whoever invited them. The first member's link is
    `ROOT_TOKEN` (`foo` on your own machine; production refuses to start without it).
  - **The door** (`door.ts`, 174 lines): `/mcp/<token>`, one POST route, nothing kept between
    requests; `list_docs`, `read_doc`, `add_thing`, `edit_thing`, `remove_thing`, `read_skill`.
    A write answers what changed in its document. It speaks MCP 2025-06-18 and older by
    `initialize`, and 2026-07-28 by its version on each request.
  - **The skill** (`.claude/skills/simple-door/SKILL.md`, 39 lines, written by hand), served by
    the door; an app's own words go after the door's (`door(s, words)`).
  - Tested (`simple.test.ts`, 4 tests, 68 expects): no link refused at the socket, the visit and
    the door; the visit's cookie; the whole of the trust network over the wire; an agent through
    the door, its write heard on two pages; the door shut when its link is taken away.
  - Walked in the browser pane: named myself, invited Sam, made an agent's link, went through the
    running door as that agent (the page heard it), replaced and copied a link. The copy put
    Sam's test link on Peter's clipboard.
  - Found on the walk, fixed: a list could be named nothing, and an item added with no words
    (refused now, tested); a page with no link said nothing (it says "You need your link to come
    in."); a change to `lists.sql` didn't restart the server, nor reach a store already made
    (imported as text; the view and triggers are dropped and made at each start); a member and
    their link read as one name twice; a notice was shown in the refusal's red.
  - `bunfig.toml`: `bun fmt` at 120 wide, as joined.
  - Not done: todo 5 to 10.

- **simple, written as small as it goes** (Peter, 8 Dec 2026: "nosql is a response to a sql query
  with json"; "write it as small as you can"; "you have bun - no dependancies!"). A document is a
  view, `document (who, doc, kind, id, body)`: read is select, a write goes through the document
  as insert, update or delete on the view, who can is `select who`, and who hears is the view's
  difference across a write for what each person has open. One message both ways.
  - `simple.ts` (105 lines) and `simple-doc.ts` (67 lines), on Bun and its SQLite alone.
  - `example/`: lists shared by their maker; `lists.sql` (60 lines) is the tables, the view and
    the triggers.
  - Tested (`simple.test.ts`, 2 tests, 21 expects): a socket with no member refused; add, change,
    delete; a write to what you can't see changes nothing; the app's refusal in its own words;
    one row heard in two documents; sharing and unsharing heard as the list coming and going.
  - Walked in the browser pane as Peter, with Sam writing from a second connection, and across a
    server restart.
  - Found on the walk: a page sends a thing's id as words (it's an attribute), and it matched no
    row. Ids are now compared as words; the test sends one so and fails without it.
  - Types are checked with Bun's definitions borrowed from fewer (`bun check -p` on a tsconfig
    outside the repo), as simple installs nothing.
  - Not done: todo 1 to 4.
