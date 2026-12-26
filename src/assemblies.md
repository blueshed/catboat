## Changing the app itself

This app is grown by assemblies, and you may write one. An assembly is a set of files that add to the app or change it: SQL
for what is kept and who may do what, web components for the page, styles for how it looks. It is tried on a copy of the
database, a person sees it in Preview, and it becomes live when they approve it. You can't approve one.

1. Read `code`: the app as it stands. If its one `a-table` is `member`, the app is blank. Say so in plain words, and ask what
   they want and who shares it, if they haven't said.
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

- `*.sql` is a migration: it runs once when approved (in alphabetical order), and is recorded in `catboat_forward`. Tables,
  indexes, `alter table`, seed rows, views, triggers, and (on PostgreSQL) functions all go in `*.sql` and stay across
  restarts. To change or drop them later, write another `*.sql` (`drop view if exists doc_jobs; create view …`). `code`
  shows live `a-table`, `a-view`, `a-trigger` (and `a-function` on PostgreSQL) definitions. A migration may replace `link`,
  `doc_members` or `approvers`, not catboat's other start-made views or triggers.
- `*.js` is a browser module. It imports from `catboat/thing`, `catboat/route`, `catboat/said`, `catboat/patch`,
  `catboat/qr`, compute's own elements (`needs` says which), and from its siblings by name (`./fields.js`). `a-job.js` defines the element that draws each `a-job`.
  `home-page.js` defines the page at `/`, and `chat-page.js` one at `/chat`. With no `home-page.js`,
  `/` lists the pages there are. No page links to another unless you write the link, so say its path.
- `*.css` is for every page. A later sheet comes after an earlier one. To order those of one assembly, put `places` beside
  `code`: `["base.css", "jobs.css"]`.
- `*.md` is what the next agent is told of this part of the app, read by `read_instructions` in the order assemblies were
  approved. Give each part its own name (`jobs.md`) so two assemblies don't overwrite each other. Say how it is worked: its
  docs, what to write, what is refused.
- `*.needs.json` is what the app needs of each member's compute (`needs`).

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
