// An app's migrations on PostgreSQL, each run once, as `tests/core/features/people/catboat.test.ts` has them on SQLite: what they make
// stays, at the next start, on a trial's copy, and when the version before one is put back for a while.
import { expect, spyOn } from "bun:test";

import type { Catboat } from "catboat";

import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { approve, assembly, edit } from "../../building/assemblies-harness.ts";

const { sql, fresh, rows, trialRole } = onPostgres();

const view = (name: string, fields: string, from = "note") => `create view doc_${name} (who, doc, kind, key, fields) as
  select a.who, '${name}', 'a-thing', t.id, jsonb_build_object(${fields}) from asks a, ${from} t;`;
const notes = `create table note (id serial primary key, text text);
  create view shouted as select id, upper(text) as text from note;
  ${view("notes", "'text', t.text")}
  create function add_note() returns trigger language plpgsql as $$
    begin insert into note (text) values (new.fields ->> 'text'); return new; end $$;
  create trigger add_note instead of insert on doc_notes for each row execute function add_note();`;

pgTest(
  "an app on PostgreSQL is its migrations: each is run once, what it made stays, and a change is another",
  async () => {
    const schema = fresh();
    const { postgresApp } = await loadPg();
    const start = async (once: Record<string, string>, look: (s: Catboat) => Promise<unknown>, options = {}) => {
      const { s, stop } = await postgresApp(sql, once, { schema, root: "foo", secret: "bar", ...options });
      try {
        await look(s);
      } finally {
        await stop();
      }
    };
    const texts = async (s: Catboat, doc = "notes") => (await s.readAsync(1, doc)).map((t) => t.fields);
    const add = (s: Catboat, text: string) => s.writeAsync(1, { doc: "notes", kind: "a-thing", fields: { text } });

    await start({ notes }, (s) => add(s, "milk"), { undo: true, trail: true });
    await start({ notes }, async (s) => expect(await texts(s)).toEqual([{ text: "milk" }]));
    // a change is another migration: a table a view reads, views made again where they stand to read ones made after them, a
    // doc and a view that catboat makes where the app doesn't, a rule on one, and one held to the end of a write
    const due = `drop view doc_notes; alter table note add column due text; ${view("notes", "'text', t.text, 'due', t.due")}
      create trigger add_note instead of insert on doc_notes for each row execute function add_note();
      create view quiet as select id, text from note;
      create view hushed as select id, lower(text) as text from note;
      create or replace view quiet as select id, text from hushed;
      create or replace view shouted as select id, upper(text) as text, (select count(*) from quiet) as notes from note;
      ${view("loud", "'text', t.text, 'notes', t.notes", "shouted")}
      create function no_guests() returns trigger language plpgsql set search_path from current as $$
        begin if new.fields ->> 'name' = 'guest' then raise exception 'no guests'; end if; return new; end $$;
      create view doc_members (who, doc, kind, key, fields) as select * from members;
      create trigger no_guests instead of insert on doc_members for each row execute function no_guests();
      create function few_notes() returns trigger language plpgsql as $$
        begin if (select count(*) from note) > 3 then raise exception 'three notes will do'; end if; return null; end $$;
      create constraint trigger few_notes after insert on note deferrable initially deferred
        for each row execute function few_notes();
      create view link (token, who, agent) as select token, who, agent from member_links;
      create view doc_doors (who, doc, kind, key, fields) as
        select '1', 'doors', 'a-door', l.who, '{}'::jsonb from link l;`;
    const later = async (s: Catboat, all: string[]) => {
      expect(await texts(s)).toEqual(all.map((text) => ({ text, due: null })));
      expect(await texts(s, "loud")).toEqual(all.map((text) => ({ text: text.toUpperCase(), notes: all.length })));
      expect((await s.readAsync(1, "doors")).map((t) => t.key)).toEqual(["1"]);
      const guest = s.writeAsync(1, { doc: "members", kind: "a-member", fields: { name: "guest" } });
      await expect(guest).rejects.toThrow("no guests");
    };
    await start({ notes, due }, (s) => later(s, ["milk"]));
    await start({ notes, due }, async (s) => {
      await later(s, ["milk"]);
      await add(s, "bread");
    });
    // the version before it, put back, and forward again
    await start({ notes }, async (s) => expect(await texts(s)).toHaveLength(2));
    await start({ notes, due }, async (s) => {
      await later(s, ["milk", "bread"]);
      await add(s, "jam");
      await expect(add(s, "eggs")).rejects.toThrow("three notes will do");
    });
    // one that fails changes nothing, and is tried again at the next start
    const wrong = start({ notes, due, extra: "create table extra (id int); create nonsense" }, async () => {});
    await expect(wrong).rejects.toThrow("nonsense");
    // a view that another reads is replaced where it stands; and a start touches none of them: each is the one it was
    const link = "create or replace view link as select token, who, agent from member_links where who = '1'";
    const all = { notes, due, extra: "create table extra (id int)", link };
    const own = () =>
      rows(`select c.oid, relname from pg_class c join pg_namespace n on n.oid = relnamespace where nspname = '${schema}'
        and relname in ('link', 'hushed', 'quiet', 'shouted', 'doc_doors', 'doc_loud', 'doc_members', 'doc_notes') order by 2`);
    await start(all, (s) => later(s, ["milk", "bread", "jam"]));
    const was = await own();
    expect(was).toHaveLength(8);
    await start(all, (s) => later(s, ["milk", "bread", "jam"]));
    expect(await own()).toEqual(was);
  },
);

pgTest(
  "what an app's migrations made in PostgreSQL is followed as it is renamed, whatever shares its name",
  async () => {
    const schema = fresh();
    const { postgresApp } = await loadPg();
    const once: Record<string, string> = {
      notes: `create table note (id serial primary key, text text); create table pen (id serial primary key, text text);
      create view shouted as select upper(text) as text from note;
      create function words(n integer) returns text language sql as $$ select n || ' words' $$;
      create function words(t text) returns text language sql as $$ select t || '!' $$;
      create function kept() returns trigger language plpgsql set search_path from current as $$
        begin new.text := words(new.text); return new; end $$;
      create trigger touch before insert on note for each row execute function kept();
      create trigger touch before insert on pen for each row execute function kept();`,
    };
    const start = async (look: () => Promise<unknown> = async () => {}, options = {}) => {
      const its = await postgresApp(sql, once, { schema, root: "foo", secret: "", ...options });
      try {
        await look();
        return its.compute;
      } finally {
        await its.stop();
      }
    };
    const said = async (table: string) => {
      await rows(`insert into "${schema}".${table} (text) values ('milk')`);
      return (await rows<{ text: string }>(`select text from "${schema}".${table} order by id desc limit 1`))[0]!.text;
    };
    for (let n = 0; n < 2; n++)
      await start(async () => expect([await said("note"), await said("pen")]).toEqual(["milk!", "milk!"]));
    once.renamed = `alter view shouted rename to loud; alter trigger touch on pen rename to touched; alter table note rename to paper;
    drop trigger touch on paper`;
    for (let n = 0; n < 2; n++)
      await start(async () => {
        expect([await said("paper"), await said("pen")]).toEqual(["milk", "milk!"]);
        expect((await rows(`select text from "${schema}".loud`))[0]).toEqual({ text: "MILK!" });
        expect((await rows(`select "${schema}".words(2) as n`))[0]).toEqual({ n: "2 words" });
      });
    // a doc of its own that compute has too, given another name: from then on it has compute
    once.cells = view("cells", "'text', t.text", "pen");
    const { trialSql } = await trialRole();
    const options = { compute: true, assemblies: { trialSql } };
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    const off = await start(undefined, options);
    once.sheet = "alter view doc_cells rename to doc_sheet";
    const on = await start(undefined, options);
    delete once.sheet;
    expect([off, on, await start(undefined, options)]).toEqual([false, true, true]);
    warned.mockRestore();
  },
);

pgTest(
  "an assembly on an app of migrations reads what they made in PostgreSQL, and changes it by one of its own",
  async () => {
    const { postgresApp } = await loadPg();
    const { trialSql } = await trialRole();
    const options = { schema: fresh(), root: "foo", secret: "bar", assemblies: { trialSql } };
    // one reads a view made after it, so a copy makes that one first
    const quiet = `create view hushed as select text from note; create view low as select lower(text) as text from note;
      create or replace view hushed as select text from low;`;
    const once = { notes, quiet };
    let its = await postgresApp(sql, once, options);
    try {
      await its.s.writeAsync(1, { doc: "notes", kind: "a-thing", fields: { text: "milk" } });
      const tried = async (code: Record<string, string>) => {
        await its.s.writeAsync(1, assembly(code));
        const last = async () => (await its.s.readAsync(1, "assemblies")).at(-1)!;
        await until(async () => ((await last()).fields as { tested: string | null }).tested != null);
        const { key, fields } = await last();
        const { tested, fails, version } = fields as { tested: string; fails: number; version: number };
        if (!fails) await its.s.writeAsync(1, edit(key as number, approve(1, version)));
        return tested;
      };
      expect(await tried({ "loud.sql": view("loud", "'text', t.text", "shouted") })).toStartWith("It runs on a copy");
      // trying to create an existing view without dropping/replacing fails with Postgres's error
      expect(await tried({ "notes.sql": view("notes", "'text', 'a ' || t.text") })).toBe(
        'It fails on a copy of the store: notes.sql: relation "doc_notes" already exists',
      );
      // an assembly migration CAN replace a migrated view (via create or replace view or drop + create)
      const change = `drop view doc_notes cascade; ${view("notes", "'text', 'a ' || t.text")}`;
      expect(await tried({ "notes-v2.sql": change })).toStartWith("It runs on a copy");
      // an assembly migration CANNOT replace or drop non-overridable catboat start-made views, functions or triggers,
      // or place a trigger on a start-made view
      expect(await tried({ "bad-code.sql": "drop view doc_code; create view doc_code as select 1 as who;" })).toEndWith(
        "doc_code is a view that catboat remakes at each start and can't be replaced",
      );
      expect(
        await tried({
          "bad-tr.sql": "create trigger hush instead of insert on doc_code for each row execute function add_note();",
        }),
      ).toEndWith("hush can't be placed on doc_code, which catboat remakes at each start");
      expect(
        await tried({
          "bad-fn.sql":
            "create or replace function catboat_needs_held(code jsonb) returns void language plpgsql as $$ begin return; end $$;",
        }),
      ).toEndWith("catboat_needs_held is a function that catboat remakes at each start and can't be replaced");
      expect(
        await tried({
          "bad-drop-tr.sql": "drop trigger catboat_doc_assemblies_i on doc_assemblies;",
        }),
      ).toEndWith("catboat_doc_assemblies_i is a trigger that catboat remakes at each start and can't be replaced");
      // replacing an overridable start-made view (`approvers`) with `create or replace view` promotes it and survives restarts
      expect(
        await tried({
          "approvers.sql": "create or replace view approvers (member) as select id from member where id = 1;",
        }),
      ).toStartWith("It runs on a copy");
      for (let n = 0; n < 2; n++) {
        expect((await its.s.readAsync(1, "notes")).map((t) => t.fields)).toEqual([{ text: "a milk" }]);
        expect((await its.s.readAsync(1, "loud")).map((t) => t.fields)).toEqual([{ text: "MILK" }]);
        // `doc_code` exposes live migrated views, functions and triggers (including promoted `approvers`)
        const codeDoc = await its.s.readAsync(1, "code");
        expect(codeDoc.some((t) => t.kind === "a-view" && t.key === "doc_loud")).toBe(true);
        expect(codeDoc.some((t) => t.kind === "a-view" && t.key === "approvers")).toBe(true);
        expect(codeDoc.some((t) => t.kind === "a-function" && String(t.key).startsWith("add_note("))).toBe(true);
        await its.stop();
        its = await postgresApp(sql, once, options);
      }
    } finally {
      await its.stop();
    }
  },
);

pgTest(
  "postgresApp asks sign-in for its routes once, and preserves disabled and always/replica triggers on trials",
  async () => {
    const schema = fresh();
    const { postgresApp } = await loadPg();
    let built = 0;
    const signIn = {
      routes: () => {
        built++;
        return { "/sign-in": () => new Response("ok") };
      },
    };
    const once = {
      notes: `${notes}
        create function noop() returns trigger language plpgsql as $$ begin return new; end $$;
        create trigger off_tr after insert on note for each row execute function noop();
        alter table note disable trigger off_tr;
        create trigger always_tr after insert on note for each row execute function noop();
        alter table note enable always trigger always_tr;
        create trigger rep_tr after insert on note for each row execute function noop();
        alter table note enable replica trigger rep_tr;`,
    };
    const { trialSql } = await trialRole();
    const { s, stop } = await postgresApp(sql, once, {
      schema,
      root: "foo",
      secret: "bar",
      signIn,
      assemblies: { trialSql },
    });
    try {
      expect(built).toBe(1);
      await s.writeAsync(1, assembly({ "ok.css": "body {}" }));
      const last = async () => (await s.readAsync(1, "assemblies")).at(-1)!;
      await until(async () => ((await last()).fields as { tested: string | null }).tested != null);
      expect(((await last()).fields as { tested: string }).tested).toStartWith("It runs on a copy");
    } finally {
      await stop();
      await trialSql.close();
    }
  },
);
