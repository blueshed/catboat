// How often a write by an app's own code reads the doc it is to: once, as what the doc said before is what its page was last told. It is
// read before the write too only where something else may have changed it since.
import { expect, test } from "bun:test";

import { app, database } from "../../../src/app/app.ts";
import type { Told } from "../../../src/core/compare.ts";
import type { Catboat } from "../../../src/core/loop.ts";
import { loadPg, onPostgres, pgTest } from "../../pg.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-read-once";

// two docs, each of a table of its own. What is added to `both` is in either
const VIEWS = (json: string, text: string) =>
  ["note", "jot"]
    .map(
      (table) => `create table ${table} (id integer primary key, text text not null);
        create view doc_${table}s (who, doc, kind, key, fields) as
          select a.who, '${table}s'${text}, 'a-${table}'${text}, n.id, ${json}('text', n.text) from asks a cross join ${table} n;`,
    )
    .join("\n") +
  `create view doc_both (who, doc, kind, key, fields) as select who, 'both'${text}, kind, key, fields from doc_notes;
  create view doc_dated (who, doc, kind, key, fields) as
    select a.who, 'dated'${text}, 'a-note'${text}, n.id, ${json}('text', n.text, 'on', current_date) from asks a cross join note n;`;
const ADD: Record<string, string> = {
  notes: "insert into note (id, text) values ((select count(*) + 1 from note), new.fields ->> 'text');",
  jots: "insert into jot (id, text) values ((select count(*) + 1 from jot), new.fields ->> 'text');",
};
ADD.dated = ADD.notes!;
ADD.both = ADD.notes! + ADD.jots!;
const LITE =
  VIEWS("json_object", "") +
  Object.entries(ADD)
    .map(([doc, add]) => `create trigger add_${doc} instead of insert on doc_${doc} begin ${add} end;`)
    .join("\n");
const PG =
  VIEWS("jsonb_build_object", "::text") +
  Object.entries(ADD)
    .map(
      ([
        doc,
        add,
      ]) => `create function add_${doc}() returns trigger language plpgsql as $$ begin ${add} return new; end $$;
        create trigger add_${doc} instead of insert on doc_${doc} for each row execute function add_${doc}();`,
    )
    .join("\n");

/** An app, every query it makes, and how another program writes to its store. */
type On = { s: Catboat; asked: string[]; byAnother: (text: string) => Promise<unknown>; stop: () => Promise<void> };

/** `sql`, noting in `asked` what each transaction asks. */
function noting<T extends object>(on: T, asked: string[]): T {
  return new Proxy(on, {
    get(on, name) {
      const is = Reflect.get(on, name) as unknown;
      if (typeof is !== "function") return is;
      return (...args: unknown[]) => {
        if (name === "unsafe") asked.push(String(args[0]));
        const given = args.map((arg) =>
          typeof arg === "function" && (name === "begin" || name === "savepoint")
            ? (tx: object) => (arg as (tx: object) => unknown)(noting(tx, asked))
            : arg,
        );
        return (is as (...args: unknown[]) => unknown).apply(on, given);
      };
    },
  });
}

function onEach(name: string, walk: (on: On) => Promise<void>) {
  test(`${name}, on SQLite`, async () => {
    const db = database(":memory:");
    const { s } = app(db, LITE, { root: ROOT });
    const asked: string[] = [];
    const query = db.query.bind(db);
    db.query = (text: string) => (asked.push(text), query(text));
    await walk({ s, asked, byAnother: async (text) => void db.run(text), stop: s.drain });
  });
  pgTest(`${name}, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const [asked, schema]: [string[], string] = [[], fresh()];
    const { s, stop } = await postgresApp(noting(sql, asked), PG, { schema, root: ROOT });
    // it isn't told of, so that whoever is answered can't have heard of it
    const byAnother = (text: string) =>
      sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}; set local session_replication_role = replica; ${text}`);
      });
    await walk({ s, asked, byAnother, stop });
  });
}

const add = (doc: string, text: string) => ({ doc, kind: doc === "jots" ? "a-jot" : "a-note", fields: { text } });
const textsOf = (told: Told[], doc: string) =>
  told.filter((change) => change.doc === doc).map(({ fields }) => fields?.text);

/** How often each of these docs is read as something is done. */
async function readsOf(asked: string[], docs: string[], work: () => Promise<unknown>) {
  asked.length = 0;
  await work();
  const isRead = (doc: string) => (text: string) =>
    /json_group_array|jsonb_agg/.test(text) && new RegExp(`a.who, '${doc}'|doc_${doc}\\b`).test(text);
  return docs.map((doc) => asked.filter(isRead(doc)).length);
}

onEach("code's write to a doc that is open reads it once", async ({ s, asked, stop }) => {
  await s.open(1, "notes");
  await s.open(1, "jots");
  await s.write(1, add("notes", "first"));
  await s.write(1, add("jots", "first"));
  for (const doc of ["notes", "jots", "jots", "notes"]) {
    const other = doc === "notes" ? "jots" : "notes";
    const write = async () => expect(textsOf(await s.write(1, add(doc, "more")), doc)).toEqual(["more"]);
    expect(await readsOf(asked, [doc, other], write)).toEqual([1, 0]);
  }
  await stop();
});

onEach("what a write to another doc changed in it is read before the next", async ({ s, asked, stop }) => {
  await s.open(1, "notes");
  await s.write(1, add("notes", "one"));
  // nobody is told of this one yet as the next is made
  const [, told] = await Promise.all([s.write(1, add("both", "two")), s.write(1, add("notes", "three"))]);
  expect(textsOf(told, "notes")).toEqual(["three"]);
  await s.write(1, add("both", "four"));
  expect(textsOf(await s.write(1, add("notes", "five")), "notes")).toEqual(["five"]);
  // and once it is told, nothing is new
  expect(await readsOf(asked, ["notes"], () => s.write(1, add("notes", "six")))).toEqual([1]);
  await stop();
});

onEach("what another program wrote is no part of the answer", async ({ s, asked, byAnother, stop }) => {
  await s.open(1, "notes");
  await s.write(1, add("notes", "one"));
  await byAnother("insert into note (id, text) values (2, 'by another')");
  const reads = await readsOf(asked, ["notes"], async () =>
    expect(textsOf(await s.write(1, add("notes", "mine")), "notes")).toEqual(["mine"]),
  );
  expect(reads[0]).toBeGreaterThan(1);
  expect((await s.read(1, "notes")).map(({ fields }) => fields!.text)).toEqual(["one", "by another", "mine"]);
  await stop();
});

onEach("a doc that reads the clock is read before the write and after it", async ({ s, asked, stop }) => {
  await s.open(1, "dated");
  await s.write(1, add("dated", "one"));
  expect((await readsOf(asked, ["dated"], () => s.write(1, add("dated", "two"))))[0]).toBeGreaterThan(1);
  await stop();
});

onEach("whoever is answered may change what they are given", async ({ s, stop }) => {
  await s.open(1, "notes");
  const [told] = await s.write(1, add("notes", "one"));
  told!.fields!.text = "changed";
  expect(textsOf(await s.write(1, add("notes", "two")), "notes")).toEqual(["two"]);
  expect((await s.read(1, "notes")).map(({ fields }) => fields!.text)).toEqual(["one", "two"]);
  await stop();
});
