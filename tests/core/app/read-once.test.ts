// How often a write by an app's own code reads the doc it is to, on SQLite: once, as what the doc said before is what its page was last
// told. It is read before the write too only where something else may have changed it since.
import { expect, test } from "bun:test";

import { app, database } from "../../../src/app/app.ts";
import type { Told } from "../../../src/core/compare.ts";

// two docs, each of a table of its own. What is added to `both` is in either
const SQL = `${["note", "jot"]
  .map(
    (table) => `create table ${table} (id integer primary key, text text not null);
      create view doc_${table}s (who, doc, kind, key, fields) as
        select a.who, '${table}s', 'a-${table}', n.id, json_object('text', n.text) from asks a cross join ${table} n;`,
  )
  .join("\n")}
  create view doc_both (who, doc, kind, key, fields) as select who, 'both', kind, key, fields from doc_notes;
  create view doc_dated (who, doc, kind, key, fields) as
    select a.who, 'dated', 'a-note', n.id, json_object('text', n.text, 'on', current_date) from asks a cross join note n;
  create trigger add_note instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;
  create trigger clear_notes instead of delete on doc_notes begin
    insert into note (text) values ('the last');
    delete from note;
  end;
  create trigger add_jot instead of insert on doc_jots begin insert into jot (text) values (new.fields ->> 'text'); end;
  create trigger add_dated instead of insert on doc_dated begin insert into note (text) values (new.fields ->> 'text'); end;
  create trigger add_both instead of insert on doc_both begin
    insert into note (text) values (new.fields ->> 'text');
    insert into jot (text) values (new.fields ->> 'text');
  end;`;

async function start(open: string[]) {
  const db = database(":memory:");
  const { s } = app(db, SQL, { root: "root-read-once" });
  const asked: string[] = [];
  const query = db.query.bind(db);
  db.query = (text: string) => (asked.push(text), query(text));
  for (const doc of open) await s.open(1, doc);
  /** How often each of these docs is read as something is done. */
  const readsOf = async (docs: string[], work: () => Promise<unknown>) => {
    asked.length = 0;
    await work();
    const isRead = (doc: string) => (text: string) =>
      text.includes("json_group_array") && new RegExp(`a.who, '${doc}'|doc_${doc}\\b`).test(text);
    return docs.map((doc) => asked.filter(isRead(doc)).length);
  };
  return { db, s, readsOf };
}

const add = (doc: string, text: string) => ({ doc, kind: doc === "jots" ? "a-jot" : "a-note", fields: { text } });
const textsOf = (told: Told[], doc: string) =>
  told.filter((change) => change.doc === doc).map(({ fields }) => fields?.text);

test("code's write to a doc that is open reads it once", async () => {
  const { s, readsOf } = await start(["notes", "jots"]);
  await s.write(1, add("notes", "first"));
  await s.write(1, add("jots", "first"));
  for (const doc of ["notes", "jots", "jots", "notes"]) {
    const other = doc === "notes" ? "jots" : "notes";
    const write = async () => expect(textsOf(await s.write(1, add(doc, "more")), doc)).toEqual(["more"]);
    expect(await readsOf([doc, other], write)).toEqual([1, 0]);
  }
  await s.drain();
});

test("what a write to another doc changed in it is read before the next", async () => {
  const { s, readsOf } = await start(["notes"]);
  await s.write(1, add("notes", "one"));
  // nobody is told of this one yet as the next is made
  const [, told] = await Promise.all([s.write(1, add("both", "two")), s.write(1, add("notes", "three"))]);
  expect(textsOf(told, "notes")).toEqual(["three"]);
  await s.write(1, add("both", "four"));
  expect(textsOf(await s.write(1, add("notes", "five")), "notes")).toEqual(["five"]);
  // and once it is told, nothing is new
  expect(await readsOf(["notes"], () => s.write(1, add("notes", "six")))).toEqual([1]);
  await s.drain();
});

test("what other code wrote is no part of the answer, nor what a write did to a table that it left empty", async () => {
  const { db, s, readsOf } = await start(["notes"]);
  await s.write(1, add("notes", "one"));
  db.run("insert into note (id, text) values (2, 'by another')");
  const write = async () => expect(textsOf(await s.write(1, add("notes", "mine")), "notes")).toEqual(["mine"]);
  expect((await readsOf(["notes"], write))[0]).toBeGreaterThan(1);
  expect((await s.read(1, "notes")).map(({ fields }) => fields!.text)).toEqual(["one", "by another", "mine"]);

  // a table that a write added to and left empty is taken for one that was empty before (todo 703)
  await expect(s.write(1, { doc: "notes", kind: "a-note", key: 1 })).rejects.toThrow("nothing changed");
  const told = await s.write(1, add("notes", "next"));
  expect(told.map(({ doc, fields }) => [doc, fields?.text])).toEqual([["notes", "next"]]);
  await s.drain();
});

test("a doc that reads the clock is read before the write and after it", async () => {
  const { s, readsOf } = await start(["dated"]);
  await s.write(1, add("dated", "one"));
  expect((await readsOf(["dated"], () => s.write(1, add("dated", "two"))))[0]).toBeGreaterThan(1);
  await s.drain();
});

test("whoever is answered may change what they are given", async () => {
  const { s } = await start(["notes"]);
  const [told] = await s.write(1, add("notes", "one"));
  told!.fields!.text = "changed";
  expect(textsOf(await s.write(1, add("notes", "two")), "notes")).toEqual(["two"]);
  expect((await s.read(1, "notes")).map(({ fields }) => fields!.text)).toEqual(["one", "two"]);
  await s.drain();
});
