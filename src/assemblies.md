## Changing the app itself

This app is grown by assemblies, and you may write one. An assembly is a set of files that add to the app or change it: SQL
for what is kept and who may do what, web components for the page, styles for how it looks. It is tried on a copy of the
database, a person sees it in Preview, and it becomes live when they approve it. You can't approve one.

1. Read `code` (`a-plan`, live files `a-code`/`a-word`/`a-need`, schema `a-table`/`a-view`/`a-trigger`). It is blank only
   with no live files or pages and `member` as its only table — if so, say so and ask what they want; otherwise preserve what
   it already does.
2. A small, complete request needs no more questions: build it, and say in `says` what you decided. Read `modelling` first
   where people are to see different things, where a wrong guess would cost them much, or to change who sees or does what in
   an app in use.
3. Read the reference for each part you write: `query` and `writes` for the SQL, `elements` and `page` for what people see.
   Where the app wants something from outside (results, prices, the weather, the time) or works something out for one member,
   that is compute, where this app has it: read `compute` and `needs`. Don't have someone type in what a public address
   already gives.
4. Write the assembly whole, in one call: everything the change needs, and nothing else.
5. Read `assemblies` a few seconds later. `tested` says what the trial found, and `fails` is `0` where it passed, `1` where
   it failed, `null` while it waits. If it failed, mend it with `edit_thing` and read again.
6. Tell your person it is waiting at the top right of their page, to Preview and then Approve. Tell them what to try there.
   The trial runs the SQL and checks each script's imports. It doesn't draw the page or try who may write what.

## A whole one

Jobs in a shared house. Anyone adds one or ticks it. Only who added a job takes it away.

`jobs.sql`, run once, when it is approved — the table, the doc `jobs`, and what a write to it means:

```sql
create table job (
  id integer primary key,
  words text constraint "a job needs words" check (words is not null and trim(words) <> ''),
  done integer not null default 0,
  by integer references member on delete set null
);

create view doc_jobs (who, doc, kind, key, fields) as
select a.who, 'jobs', 'a-job', j.id, json_object('words', j.words, 'done', j.done,
    'by', (select name from member where id = j.by), 'mine', iif(j.by = a.member, 1, null))
  from asks a join job j;

create trigger add_job instead of insert on doc_jobs when new.kind = 'a-job' begin
  insert into job (words, by) select trim(new.fields ->> 'words'), member from asks where who = new.who;
end;

create trigger tick_job instead of update on doc_jobs when new.kind = 'a-job' begin
  update job set done = new.fields ->> 'done' where id = old.key and done is not new.fields ->> 'done';
end;

create trigger drop_job instead of delete on doc_jobs when old.kind = 'a-job' begin
  select raise(abort, 'only who added a job takes it away')
    where not exists (select 1 from job j join asks a on a.member = j.by where j.id = old.key and a.who = old.who);
  delete from job where id = old.key;
end;
```

`jobs.md`, what the next agent is told:

```md
`jobs` is the house's jobs (`a-job`: `words`, `done` 1 or 0, `by`, `mine`). Add one with its `words`. Tick it with `done`.
```

`a-job.js`, how one job is drawn, wherever it is:

```js
import { define, drop, template, Thing } from "catboat/thing";

const display = template(`<label part="row"><input part="done" type="checkbox"><span part="words"></span></label>
  <small part="by"></small>${drop("Take it away")}`);

/** A job: ticked by anyone, taken away by who added it. */
class AJob extends Thing {
  constructor() {
    super(display);
    this.$("done").addEventListener("change", async (e) => {
      if (await this.write({ done: Number(e.target.checked) })) this.render();
    });
  }
  render() {
    this.$("words").textContent = this.field("words");
    this.$("by").textContent = this.field("by") ?? "";
    this.$("done").checked = this.yes("done");
  }
}
define("a-job", AJob);
```

`home-page.js`, the page at `/`:

```js
import { adds, define } from "catboat/thing";

/** The jobs, and a field to add one. */
class HomePage extends HTMLElement {
  connectedCallback() {
    if (this.firstChild) return;
    document.title = "Jobs";
    this.innerHTML = `<main>
      <h1>Jobs</h1>
      <catboat-doc doc="jobs"></catboat-doc>
      <form><input name="words" aria-label="A job" placeholder="Add a job" required></form>
    </main>`;
    const jobs = this.querySelector("catboat-doc");
    adds(this.querySelector("form"), (says) => jobs.add("a-job", says));
  }
}
define("home-page", HomePage);
```

`jobs.css`:

```css
a-job[data-done="1"]::part(words) {
  text-decoration: line-through;
}
a-job:not([data-mine="1"])::part(drop) {
  display: none;
}
```

It is written with `add_thing`:
`{"doc": "assemblies", "kind": "an-assembly", "fields": {"says": "Jobs for the house: …", "code": {"jobs.sql": "…", "a-job.js": "…"}}}`.

## The files

A name is lower-case letters, digits, dots and hyphens, starting with a letter. Its ending says what it is.

- `*.sql` is a migration: runs once on approval (alphabetically), recorded in `catboat_forward`. Tables, indexes, seed rows,
  views, triggers and (PostgreSQL) functions stay across restarts; change or drop them with another `*.sql`. `code` shows live
  `a-table`/`a-view`/`a-trigger` (`a-function` on PG). May replace `link`, `doc_members`, `approvers` or `auditors`, not other
  start-made catboat views or triggers.
- `*.js` is a browser module importing `catboat/*` (`thing`, `route`, `said`, `patch`, `qr`, compute elements in `needs`) or
  siblings (`./fields.js`). `home-page.js` serves `/`, `chat-page.js` serves `/chat`; without `home-page.js`, `/` lists pages.
  Link between pages explicitly.
- `*.css` applies to every page (later sheets come after earlier ones; order within an assembly via `places`: `["base.css", "jobs.css"]`).
- `*.md` is agent instructions read by `read_instructions` in first-approved order (replacing keeps its slot, like `.js`/`.css`).
  Give each part its own name (`jobs.md`) and state its docs, writes and refusals.
- `*.needs.json` declares member compute needs (`needs`).

`code`, `assemblies`, `members`, `undo`, `cells`, `credentials` and `needs` are catboat's own docs, and `trail`, the log of an
app that keeps one: give yours other names. `catboat_` begins the names of its own tables.

## Changing one, and what is live

- The live app holds the last approved `.js`, `.css`, `.md` and `.needs.json` files, plus what approved `*.sql` migrations
  made. An assembly holds only what it adds or changes; `""` removes a live `.js`/`.css`/`.md`/`.needs.json` file (`""` for
  `*.sql` is refused — write a migration to change or drop what it made).
- To mend a waiting assembly, edit it: `code` with the files that changed, or `says`. In `code`, `null` drops a file from
  the assembly. It is tried again. `remove_thing` takes away one of yours.
- To go back, add `{"revert": 1}`. It puts back the live `.js`/`.css`/`.md`/`.needs.json` files from before the last
  approval; what its SQL made stays.
- `assemblies` shows everyone's that wait: `says`, `by`, `via` (the agent), `mine`, `code`, `draft` (how many times it has been
  written), and `changed`, the files approved since it was written: read those again before you go on. Its other fields are
  for the page that approves it.
- For words only some members may read (such as staff, not guests), define `doc_instructions` in SQL (`who, doc, kind, key,
fields` with `fields` holding `text`). If `code` has one already, copy it from there, keep every branch, and add yours with
  `union all`; don't build it from `read_doc` of `instructions`, which leaves out what is said to others.

## In Preview

Preview is the page as it would be, on a private copy, for one person. It reaches no network: no fetch, no outside font or
image, no `localStorage`. To try your own writes there, ask your person to open Agent in Preview's bar and give you its
`trial` ID. Pass that as `trial` with each call and you work on the same copy. Without it you write to the live app. When
the trial ends, ask for a new ID. A trial can't write `assemblies` or `members`, or keep files.
