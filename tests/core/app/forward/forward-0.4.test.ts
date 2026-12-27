// Bringing a store forward to 0.4.0, held as strictly as Linux holds it (`legacy_alter_table = off`). A store is started fresh; as 0.3.16 left it
// (`before/store-0.3.16.sql`); the same with its links sealed (LINK_KEY); and without the trail and files, then with
// them. Each is started again. After every start the store is whole, no row points at one that isn't there, every
// view reads, no step is run or recorded twice, each caller (the owner, a member, an agent member, an agent of each,
// a link past its end, and nobody) reads, writes and is refused as before, and the file a note holds is let out. A
// take-back reaches what was replaced, and what was taken away. An account signs in, and a session goes on, as
// before. The record of steps is one, `catboat_forward`, from every store it can start from; a step
// that fails takes back what it did and its record. The stages of 0.4.0 that change the store add what they change
// here.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { app, database } from "catboat/app";
import { fileTables } from "catboat/files";
import { has, migrations } from "catboat/migrations";
import type { SignIn } from "catboat/sign-in";

import { spread } from "../../../dom.ts";
import {
  createForwardHarness,
  FILE,
  held,
  history,
  raw,
  refused,
  SECRET,
  settled,
  sound,
  whole,
} from "./forward-0.4-harness.ts";

const { dir, restore, start, callers, walk, fetched } = await createForwardHarness("catboat-forward-0.4-");
type Started = ReturnType<typeof start>;

/** Steps of 0.3.16's for a store older than itself: they stay in the record of one that ran them, and are run on no
 * other. */
const OLDER = [
  "lists' SQL is a change of its own",
  "views are kept as changes",
  "assemblies, not views and drafts",
  "code is named as the library names it",
  "things say key and fields",
  "an assembly says it failed apart from its words",
  "links are kept in member_link",
  "a member may be an agent, and keeps what their invitation said",
  "a link may have an end",
  "a kept file says since when nothing holds it",
  "an assembly's number is never given again, and it says the turn it was written against",
  "what is everyone's keeps the turn its name came in",
  "a take-back puts each name where it stood, and an assembly may give its names' order",
];
/** The library's steps, of those a store's record says. */
const libraryOwn = (steps: string[]) => steps.filter((s) => !s.startsWith("assembly ") && !OLDER.includes(s));

test("a store as 0.3.16 left it starts as strictly as Linux, keeps what it held, and starts again the same", async () => {
  const file = restore("old");
  const was = raw(file);
  const first = start(file);
  try {
    sound(first.db);
    // data tables are preserved intact; retained 0.3.16 live *.sql is promoted once out of catboat_assembly_live
    const now = held(first.db);
    expect({
      members: now.members,
      links: now.links,
      accounts: now.accounts,
      sessions: now.sessions,
      live: now.live,
      notes: now.notes,
      trail: now.trail,
      files: now.files,
    }).toEqual({
      members: was.held.members,
      links: was.held.links,
      accounts: was.held.accounts,
      sessions: was.held.sessions,
      live: (was.held.live as { name: string }[]).filter((l) => !l.name.endsWith(".sql")),
      notes: was.held.notes,
      trail: was.held.trail,
      files: was.held.files,
    });
    // approved assemblies had fails backfilled to 0; waiting assembly 4 had tags.sql split to tags.migration.sql,
    // advancing its draft revision from 1 to 2 and clearing tested/fails for automatic re-trial
    expect(now.assemblies.slice(0, 3)).toEqual(was.held.assemblies.slice(0, 3).map((a: any) => ({ ...a, fails: 0 })));
    expect(now.assemblies[3]).toEqual({ ...(was.held.assemblies[3] as any), draft: 2, tested: null, fails: null });
    expect(now.code.map((c: any) => [c.assembly, c.name])).toEqual([
      [1, "a-note.js"],
      [1, "home-page.js"],
      [1, "notes.sql"],
      [1, "old.css"],
      [2, "old.css"],
      [3, "a-note.js"],
      [3, "done.migration.sql"],
      [3, "notes.css"],
      [3, "notes.sql"],
      [4, "a-note.js"],
      [4, "tags.migration.sql"],
    ]);
    await settled(first.db);
    expect(
      first.db
        .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 4`)
        .get(),
    ).toEqual({ tested: expect.stringContaining("New tables: tag."), fails: 0 });
    const added = [
      "a member's number is never given again",
      "a store's sign-in says how long a session lasts",
      "an assembly holds its words for agents",
      "an assembly runs its sql once",
      "an assembly says what it needs",
      "assemblies use draft, version, tested, and migrations",
      "assembly 1: notes.sql (tables)",
      "assembly 3: notes.sql (tables)",
      "assembly sql runs once",
      "catboat's assembly tables",
      "catboat's file tables",
      "catboat's member tables",
      "catboat's own assembly tables are catboat_*",
      "catboat's own file tables are catboat_file and catboat_sweeping",
      "catboat's own member tables are catboat_*",
      "catboat's own trail table is catboat_trail",
      "catboat's trail limit table",
      "catboat's trail table",
      "sessions track last use and public id, and store records auth mode",
      "what a start makes",
    ];
    const migratedHistory = was.history.map((h: any) =>
      h.name === "assembly 3: done.step.sql" ? { ...h, name: "assembly 3: done.migration.sql" } : h,
    );
    expect(history(first.db)).toEqual(expect.arrayContaining(migratedHistory));
    expect(
      history(first.db)
        .map((h: any) => h.name)
        .filter((n: string) => !migratedHistory.some((w: any) => w.name === n)),
    ).toEqual(added);
    expect([has(first.db, "brought_forward"), has(first.db, "catboat_forward")]).toEqual([false, true]);
    await callers(first);
    await walk(first);
    expect(db(first, `select count(*) n from catboat_trail`)).toBeGreaterThan(was.held.trail.length);
  } finally {
    first.stop();
  }
  const then = raw(file);
  const second = start(file);
  try {
    sound(second.db);
    expect(held(second.db)).toEqual(then.held);
    expect(history(second.db)).toEqual(then.history);
    await callers(second);
    await fetched(second);
  } finally {
    second.stop();
  }
  // an upgraded unencrypted store stays plain SQLite for standalone sqlite3
  const cli = Bun.spawnSync([
    "sqlite3",
    file,
    `select count(*) from docs where who = 1 and doc = 'notes';
     update catboat_link set until = null where id = 6;
     insert into note (text, by) values ('by sqlite3', 1);
     select count(*) from note where text = 'by sqlite3';`,
  ]);
  expect([cli.exitCode, cli.stderr.toString(), cli.stdout.toString().trim().split("\n")]).toEqual([0, "", ["2", "1"]]);
});

/** One number, asked of a started store. */
const db = ({ db }: Started, sql: string) => db.query<{ n: number }, []>(sql).get()!.n;

test("its assemblies from before: the one waiting waits, and a take-back reaches what was replaced", async () => {
  const file = restore("assemblies");
  const started = start(file);
  const { s } = started;
  try {
    const assembly = async (id: number) => (await s.read(1, "assemblies")).find((t) => t.key === id)!.fields!;
    expect(started.db.query(`select approved, against, version from catboat_assembly where id = 4`).get()).toEqual({
      approved: null,
      against: 3,
      version: null,
    });
    const live = () => started.db.query(`select name, assembly, since from catboat_assembly_live order by since`).all();
    expect(live()).toEqual([
      { name: "a-note.js", assembly: 3, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "notes.css", assembly: 3, since: 5 },
    ]);
    // taken back, 3's live files are 1's again, each where it stood, and its style goes; what its SQL made stays
    await s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(started.db);
    expect(
      started.db.query(`select tested is not null tested, fails from catboat_assembly where id = 5`).get(),
    ).toEqual({
      tested: 1,
      fails: 0,
    });
    await s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: 5,
      fields: { approve: { draft: (await assembly(5)).draft, version: 3 } },
    });
    expect(live()).toEqual([
      { name: "a-note.js", assembly: 5, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
    ]);
    // reverted live file's code in 5 is 1's; notes.sql stayed as migrated SQL
    const code = (name: string) =>
      started.db
        .query<{ assembly: number; code: string }, [string]>(
          `select assembly, code from catboat_assembly_code where name = ? and assembly in (1, 5) order by assembly`,
        )
        .all(name);
    const [one, five] = code("a-note.js");
    expect([one?.assembly, five?.assembly]).toEqual([1, 5]);
    expect(five!.code).toBe(one!.code);
    expect(code("notes.sql")[0]!.code).not.toContain("create table");
    expect((await s.read(2, "notes")).map((t) => t.fields)).toEqual([
      expect.objectContaining({ text: "Shopping", file: `file:${FILE}` }),
      expect.objectContaining({ text: "Sam's note", file: null, mine: 1 }),
    ]);
    // waiting assembly 4 was split to tags.migration.sql (draft advanced to 2), re-tested automatically, and was
    // written against version 3: stale draft 1 is refused as changed, and draft 2 is refused until tried on version 4
    await settled(started.db);
    expect(
      await refused(() =>
        s.write(1, { doc: "assemblies", kind: "an-assembly", key: 4, fields: { approve: { draft: 1, version: 4 } } }),
      ),
    ).toBe("it has been written again since: look at it again");
    expect(
      await refused(() =>
        s.write(1, { doc: "assemblies", kind: "an-assembly", key: 4, fields: { approve: { draft: 2, version: 4 } } }),
      ),
    ).toBe("the app has changed since it was written: try it on the app as it is, then approve it");
    await settled(started.db);
    sound(started.db);
  } finally {
    started.stop();
  }
});

test("a take-back of what took a name away puts it back as it was, where it stood, and a start keeps it", async () => {
  // the store as 2 left it, which took old.css away: what 3 and 4 wrote taken out, so 2 is the last approved. 3's
  // step stays, as a take-back of it would leave it
  const file = restore("taken-away");
  const was = new Database(file);
  was.run(`delete from assembly_code where assembly in (3, 4);
    delete from assembly where id in (3, 4);
    update assembly_live set assembly = 1 where name in ('a-note.js', 'notes.sql');
    delete from assembly_live where name = 'notes.css'`);
  was.close();
  const live = (db: Database) =>
    db.query(`select name, assembly, since from catboat_assembly_live order by since`).all();
  const first = start(file);
  try {
    expect(live(first.db)).toEqual([
      { name: "a-note.js", assembly: 1, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
    ]);
    await first.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(first.db);
    const back = (await first.s.read(1, "assemblies")).find((t) => t.key === 5)!.fields!;
    expect([back.says, back.fails]).toEqual(["Reverts: Takes away the old style.", 0]);
    await first.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: 5,
      fields: { approve: { draft: back.draft, version: 2 } },
    });
    // old.css is 1's again, where it stood before 2 took it away
    expect(live(first.db)).toEqual([
      { name: "a-note.js", assembly: 1, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "old.css", assembly: 5, since: 4 },
    ]);
    expect(
      first.db.query(`select code from catboat_assembly_code where assembly = 5 and name = 'old.css'`).get(),
    ).toEqual({
      code: "body { margin: 0; }",
    });
    await settled(first.db);
    sound(first.db);
  } finally {
    first.stop();
  }
  const then = raw(file);
  const second = start(file);
  try {
    sound(second.db);
    expect(held(second.db)).toEqual(then.held);
    expect(live(second.db)).toContainEqual({ name: "old.css", assembly: 5, since: 4 });
    await callers(second);
    await fetched(second);
  } finally {
    second.stop();
  }
});

test("a member removed takes their account, sessions and links, and their notes are nobody's", async () => {
  const started = start(restore("removed"));
  try {
    await settled(started.db);
    started.db.run(`insert into catboat_account values ('https://accounts.example.com', 'sam-subject', 2)`);
    await started.s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
    const n = (sql: string) => db(started, sql);
    expect([
      n(`select count(*) n from catboat_account where member = 2`),
      n(`select count(*) n from catboat_session where member = 2`),
      n(`select count(*) n from catboat_link where member = 2`),
      n(`select count(*) n from note where by is null`),
    ]).toEqual([0, 0, 0, 1]);
    expect(await started.s.whoHas("helper-0316", true)).toBeNull();
    sound(started.db);
  } finally {
    started.stop();
  }
});

test("its links sealed: they open as before, a seal itself opens nothing, and another secret is refused", async () => {
  const file = restore("sealed", SECRET);
  const first = start(file, { secret: SECRET });
  try {
    sound(first.db);
    expect(db(first, `select count(*) n from catboat_link where token not like 'sealed.%'`)).toBe(0);
    await callers(first);
    const sam = (await first.s.read(1, "members")).find((t) => t.key === 2)!.fields!;
    expect(sam.path).toBe("/in/sam-0316");
    const kept = first.db
      .query<{ token: string }, []>(`select token from catboat_link where member = 2 and label is null`)
      .get()!;
    expect(await first.s.whoHas(kept.token)).toBeNull();
    await walk(first);
    await settled(first.db);
  } finally {
    first.stop();
  }
  expect(() => start(file, { secret: "another secret" })).toThrow("LINK_KEY isn't the secret");
  const again = start(file, { secret: SECRET });
  try {
    sound(again.db);
    await callers(again);
    await fetched(again);
  } finally {
    again.stop();
  }
});

test("a sealed store is brought forward before its secret is said: SQL has the names, and no answer from them", async () => {
  // a rename reads every view and trigger, and a sealed store's say `seal(` and `unseal(`. Whoever opened the
  // store, a step asked before `app()` finds the names
  const file = restore("sealed-own", SECRET);
  const own = new Database(file);
  fileTables(own);
  expect([has(own, "catboat_file"), has(own, "kept_file")]).toEqual([true, false]);
  // asked for an answer, a name refuses: no link is opened, or kept, by a secret nobody gave
  expect(() => own.query(`select unseal(token) from member_link`).all()).toThrow("once the store is told its secret");
  own.close();
  // the first start of 0.4 told another secret: refused as before, with the links as they were, and the right one opens
  expect(() => start(file, { secret: "another secret" })).toThrow("LINK_KEY isn't the secret");
  const started = start(file, { secret: SECRET });
  try {
    sound(started.db);
    await callers(started);
    expect((await started.s.read(1, "members")).find((it) => it.key === 2)!.fields!.path).toBe("/in/sam-0316");
    await settled(started.db);
  } finally {
    started.stop();
  }

  // as a start of 0.4.1 left one: its record of steps moved, and the rename taken back
  const left = restore("sealed-left", SECRET);
  const was = new Database(left);
  migrations(was);
  expect([has(was, "catboat_forward"), has(was, "brought_forward"), has(was, "kept_file")]).toEqual([
    true,
    false,
    true,
  ]);
  was.close();
  const again = start(left, { secret: SECRET });
  try {
    sound(again.db);
    await callers(again);
    await settled(again.db);
  } finally {
    again.stop();
  }
});

test("the trail and files absent at the start, and there later: what was kept is kept, and what is new is", async () => {
  const file = restore("modules");
  const was = raw(file);
  const bare = start(file, { audited: false, kept: false });
  try {
    sound(bare.db);
    await callers(bare);
    await walk(bare, false);
    // without the trail, nothing is added to it
    expect(db(bare, `select count(*) n from trail_entry`)).toBe(was.held.trail.length);
    // and trial + frame copies clear the historical trail_entry table too
    await bare.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: {
        says: "Checks trail_entry is cleared in trial copies.",
        code: {
          "check.sql": `create view doc_trail_check (who, doc, kind, key, fields) as
            select 1, 'trail_check', 'a-count', 1, json_object('n', (select count(*) from trail_entry));`,
          "check.migration.sql": `create table t (x); create trigger t_tr after insert on t begin
            select raise(abort, 'trial saw old trail') where (select count(*) from trail_entry) > 0;
            end; insert into t values (1); drop table t;`,
        },
      },
    });
    await settled(bare.db);
    const check = (await bare.s.read(1, "assemblies")).at(-1)!;
    expect(check.fields!.tested).toStartWith("It runs on a copy of the store");
    const sent: Record<string, any>[] = [];
    const ws = {
      data: { link: "foo", who: 1, docs: [] },
      send: (text: string) => sent.push(...spread(JSON.parse(text))),
      subscribe() {},
      unsubscribe() {},
    } as unknown as Parameters<typeof bare.s.websocket.message>[0];
    await bare.s.websocket.message(ws, JSON.stringify({ try: check.key, open: "trail_check" }));
    await bare.s.websocket.message(ws, JSON.stringify({ try: check.key, shut: 1 }));
    expect(sent.find((m) => m.kind === "a-count")?.fields).toEqual({ n: 0 });
    await bare.s.write(1, { doc: "assemblies", kind: "an-assembly", key: check.key, fields: null });
    await settled(bare.db);
  } finally {
    bare.stop();
  }
  const full = start(file);
  try {
    sound(full.db);
    expect(held(full.db).files).toEqual(was.held.files);
    await walk(full);
    expect(db(full, `select count(*) n from catboat_trail`)).toBeGreaterThan(was.held.trail.length);
  } finally {
    full.stop();
  }
});

test("a fresh store has every step run on it, each doing nothing there, and starts again the same", async () => {
  const file = `${dir}/fresh.sqlite`;
  const first = start(file);
  try {
    sound(first.db);
    // every step 0.3.16 had of the library and blank, plus 0.4's, run and recorded, and the app's own none
    const steps = history(first.db).map((h: any) => h.name);
    const before = raw(restore("steps")).history.map((h: any) => h.name);
    expect(steps).toEqual(
      [
        ...libraryOwn(before),
        "a member's number is never given again",
        "an assembly holds its words for agents",
        "an assembly runs its sql once",
        "an assembly says what it needs",
        "assemblies use draft, version, tested, and migrations",
        "catboat's assembly tables",
        "catboat's file tables",
        "catboat's member tables",
        "catboat's own assembly tables are catboat_*",
        "catboat's own file tables are catboat_file and catboat_sweeping",
        "catboat's own member tables are catboat_*",
        "catboat's own trail table is catboat_trail",
        "catboat's trail limit table",
        "catboat's trail table",
        "sessions track last use and public id, and store records auth mode",
        "what a start makes",
        "a store's sign-in says how long a session lasts",
      ].sort(),
    );
    expect(has(first.db, "brought_forward")).toBe(false);
    expect([await first.s.whoHas("foo"), db(first, `select count(*) n from member`)]).toEqual([1, 1]);
    await first.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    await first.s.write(1, { doc: "members", kind: "a-link", fields: { name: "Writer" } });
    expect(await refused(() => first.s.write(2, { doc: "members", kind: "a-member", key: 1, fields: null }))).toBe(
      "you remove only those you invited",
    );
  } finally {
    first.stop();
  }
  const then = raw(file);
  const second = start(file);
  try {
    sound(second.db);
    expect(history(second.db)).toEqual(then.history);
    expect(held(second.db)).toEqual(then.held);
  } finally {
    second.stop();
  }
});

test("a fresh store without the trail and files, and with them later: their tables are made, and steps kept once", () => {
  const file = `${dir}/fresh-bare.sqlite`;
  const bare = start(file, { audited: false, kept: false });
  const made = (name: string) => db(bare, `select count(*) n from sqlite_master where name = '${name}'`);
  let steps: unknown[];
  try {
    sound(bare.db);
    expect([made("catboat_trail"), made("catboat_file")]).toEqual([0, 0]);
    steps = history(bare.db);
  } finally {
    bare.stop();
  }
  for (const n of [1, 2]) {
    const full = start(file);
    try {
      sound(full.db);
      const has = (name: string) => db(full, `select count(*) n from sqlite_master where name = '${name}'`);
      expect([has("catboat_trail"), has("catboat_file")]).toEqual([1, 1]);
      const now = history(full.db);
      expect(now).toEqual(expect.arrayContaining(steps));
      if (n === 1) steps = now;
      else expect(now).toEqual(steps);
    } finally {
      full.stop();
    }
  }
});

/** The record of steps as a store keeps it: which tables, its columns, and its rows in the order they came. */
const record = (db: Database) => ({
  tables: db
    .query<{ name: string }, []>(`select name from sqlite_master where name in ('brought_forward', 'catboat_forward')`)
    .all()
    .map((t) => t.name),
  columns: db
    .query<{ name: string }, []>(`select name from pragma_table_info('catboat_forward')`)
    .all()
    .map((c) => c.name),
  rows: has(db, "catboat_forward") ? db.query(`select name, at from catboat_forward order by rowid`).all() : [],
});

test("a café as 0.4.2 left it starts with what it held, and so does one a start of 0.4.3 to 0.4.5 left half way", async () => {
  const dump = await Bun.file(new URL("../../../before/cafe-0.4.2.sql", import.meta.url)).text();
  const rows = (db: Database) =>
    ["dish", "orders", "order_line", "member", "catboat_link"].map((t) => db.query(`select * from ${t}`).all());
  for (const half of [false, true]) {
    const file = `${dir}/cafe-0.4.2-${half}.sqlite`;
    const old = new Database(file);
    old.run(dump);
    // those starts had this step, which made the table with two of the four columns they then asked for, and stopped
    if (half)
      old.run(`alter table catboat_session add column used integer not null default 0;
        alter table catboat_session add column sid not null default '';
        create table catboat_auth (mode primary key, at integer not null) without rowid;
        insert into catboat_forward (name) values ('sessions track last use and public id, and store records auth mode')`);
    const was = rows(old);
    old.close();
    for (let n = 0; n < 2; n++) {
      const db = database(file);
      const { s } = app(db, "", { root: "foo", secret: "" });
      try {
        sound(db);
        expect(rows(db)).toEqual(was);
        expect(db.query(`select name, dflt_value from pragma_table_info('catboat_auth')`).values()).toEqual([
          ["mode", null],
          ["at", null],
          ["max_age", "28800000"],
          ["idle", "1800000"],
        ]);
      } finally {
        await s.drain();
        db.close();
      }
    }
  }
});

test("a store with nothing in it: its record of steps is made, and its first step is the first in it", () => {
  const db = new Database(":memory:");
  const step = migrations(db);
  expect(record(db)).toEqual({ tables: ["catboat_forward"], columns: ["name", "at", "made"], rows: [] });
  expect(db.query(`pragma legacy_alter_table`).get()).toEqual({ legacy_alter_table: 0 });
  step("a thing is kept", `create table thing (id integer primary key)`);
  expect(db.query<{ at: string }, []>(`select at from catboat_forward`).get()!.at).toMatch(
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/,
  );
});

test("a store from before 0.4.0: brought_forward becomes catboat_forward, every name and time as it was", () => {
  const db = new Database(":memory:");
  db.run(`create table brought_forward (step text primary key, at text not null default (datetime('now')));
    insert into brought_forward values ('the second written first', '2026-01-02 03:04:05'), ('a step', '2025-12-31 23:59:59');
    create view broken as select * from gone`); // a view from the last start that no longer reads is let be
  migrations(db);
  expect(record(db)).toEqual({
    tables: ["catboat_forward"],
    columns: ["name", "at", "made"],
    rows: [
      { name: "the second written first", at: "2026-01-02 03:04:05" },
      { name: "a step", at: "2025-12-31 23:59:59" },
    ],
  });
  // started again, it is the same
  migrations(db)("a step", () => {
    throw new Error("a step had is never run again");
  });
  expect(record(db).rows).toHaveLength(2);
});

test("a store that keeps catboat_forward already: it is used as it is, and brought_forward never made again", () => {
  const db = new Database(":memory:");
  migrations(db)("a step", () => {});
  const was = record(db);
  let runs = 0;
  migrations(db)("a step", () => void runs++);
  migrations(db)("another", () => void runs++);
  expect([runs, record(db)]).toEqual([1, { ...was, rows: [...was.rows, { name: "another", at: expect.any(String) }] }]);
});

test("a store kept steps twice, in brought_forward and catboat_forward, isn't started, and is left as it was", () => {
  const db = new Database(":memory:");
  db.run(`create table brought_forward (step text primary key, at text not null default (datetime('now')));
    create table catboat_forward (name text primary key, at text not null default current_timestamp);
    insert into brought_forward (step) values ('one'); insert into catboat_forward (name) values ('two')`);
  const was = db.query(`select * from sqlite_master order by name`).all();
  expect(() => migrations(db)).toThrow(
    "This store keeps its steps twice, in brought_forward and catboat_forward, so which it has had isn't known: " +
      "on a copy of it, keep the one that is right and drop the other",
  );
  expect(db.query(`select * from sqlite_master order by name`).all()).toEqual(was);
  expect(db.query(`select step from brought_forward`).all()).toEqual([{ step: "one" }]);
});

test("a bootstrap that fails mid-copy rolls back catboat_forward, leaves brought_forward whole, and recovers once mended", () => {
  const db = new Database(":memory:");
  // a malformed legacy history with duplicate step names forces the copy into catboat_forward's primary key to fail
  db.run(`create table brought_forward (step text, at text not null default (datetime('now')));
    insert into brought_forward values ('first', '2026-01-01 00:00:00'), ('first', '2026-01-02 00:00:00')`);
  const was = db.query(`select rowid, step, at from brought_forward order by rowid`).all();
  expect(() => migrations(db)).toThrow();
  expect(record(db)).toEqual({ tables: ["brought_forward"], columns: [], rows: [] });
  expect(db.query(`select rowid, step, at from brought_forward order by rowid`).all()).toEqual(was);
  // remove the duplicate and bootstrap succeeds cleanly
  db.run(`delete from brought_forward where rowid = 2`);
  migrations(db)("second", () => {});
  expect(record(db)).toEqual({
    tables: ["catboat_forward"],
    columns: ["name", "at", "made"],
    rows: [
      { name: "first", at: "2026-01-01 00:00:00" },
      { name: "second", at: expect.any(String) },
    ],
  });
});

test("a store with the tables 0.3.16 made and no record of its steps: each step asks its shape, and changes nothing", async () => {
  const file = restore("unrecorded");
  const bare = new Database(file);
  bare.run(`drop table brought_forward`);
  bare.close();
  const was = raw(file);
  const started = start(file);
  try {
    sound(started.db);
    // every step is run, finds the shape it would make there already, and is recorded
    expect(held(started.db).members).toEqual(was.held.members);
    expect(held(started.db).notes).toEqual(was.held.notes);
    const steps = history(started.db).map((h: any) => h.name);
    const all = raw(restore("all-steps")).history.map((h: any) => h.name);
    expect(steps).toEqual(
      [
        ...libraryOwn(all),
        "a member's number is never given again",
        "an assembly holds its words for agents",
        "an assembly runs its sql once",
        "an assembly says what it needs",
        "assemblies use draft, version, tested, and migrations",
        "assembly 1: notes.sql (tables)",
        "assembly 3: notes.sql (tables)",
        "assembly sql runs once",
        "catboat's assembly tables",
        "catboat's file tables",
        "catboat's member tables",
        "catboat's own assembly tables are catboat_*",
        "catboat's own file tables are catboat_file and catboat_sweeping",
        "catboat's own member tables are catboat_*",
        "catboat's own trail table is catboat_trail",
        "catboat's trail limit table",
        "catboat's trail table",
        "sessions track last use and public id, and store records auth mode",
        "what a start makes",
        "a store's sign-in says how long a session lasts",
      ].sort(),
    );
    await callers(started);
    await fetched(started);
    await settled(started.db);
  } finally {
    started.stop();
  }
  const then = raw(file);
  const again = start(file);
  try {
    expect([held(again.db), history(again.db)]).toEqual([then.held, then.history]);
  } finally {
    again.stop();
  }
});

test("a step that fails takes back what it made and wrote, and its record, and the next start succeeds", async () => {
  const file = restore("fails");
  const db = database(file);
  const step = migrations(db);
  const shape = () => db.query(`select type, name, sql from sqlite_master order by type, name`).all();
  const was = { shape: shape(), held: held(db), history: history(db) };
  const tags = (on: Database, fail: boolean) => () => {
    on.run(`alter table note add column tag`);
    on.run(`create table tag (word text primary key)`);
    on.run(`update note set tag = 'old', text = 'changed'; insert into tag values ('old')`);
    if (fail) throw new Error("the tags can't be had");
  };
  expect(() => step("notes are tagged", tags(db, true))).toThrow("the tags can't be had");
  expect({ shape: shape(), held: held(db), history: history(db) }).toEqual(was);
  expect([has(db, "note", "tag"), has(db, "tag")]).toEqual([false, false]);
  db.close();
  // the next start is as it was before
  const started = start(file);
  try {
    sound(started.db);
    expect([held(started.db).notes, held(started.db).members]).toEqual([was.held.notes, was.held.members]);
    await callers(started);
    await settled(started.db);
  } finally {
    started.stop();
  }
  // mended, the step runs, and is recorded once
  const mended = database(file);
  try {
    migrations(mended)("notes are tagged", tags(mended, false));
    migrations(mended)("notes are tagged", tags(mended, false));
    expect(mended.query(`select count(*) n from catboat_forward where name = 'notes are tagged'`).get()).toEqual({
      n: 1,
    });
    expect(mended.query(`select distinct tag from note`).all()).toEqual([{ tag: "old" }]);
  } finally {
    mended.close();
  }
});

test("an assembly approved on a store from before records its migration in catboat_forward, and a start runs it no more", async () => {
  const file = restore("recorded");
  const started = start(file);
  try {
    const { s } = started;
    await s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: {
        says: "A note may be seen.",
        code: { "seen.migration.sql": "alter table note add column seen integer" },
      },
    });
    await settled(started.db);
    const [first] = await s.read(1, "assemblies");
    const mine = (await s.read(1, "assemblies")).at(-1)!;
    expect(mine.fields!.tested).toStartWith("It runs on a copy of the store");
    await s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: mine.key,
      fields: { approve: { draft: mine.fields!.draft, version: first!.fields!.version } },
    });
    await settled(started.db);
    sound(started.db);
    expect(has(started.db, "note", "seen")).toBe(true);
    expect(
      started.db.query(`select name from catboat_forward where name glob 'assembly *' order by name`).all(),
    ).toEqual([
      { name: "assembly 1: notes.sql (tables)" },
      { name: "assembly 3: done.migration.sql" },
      { name: "assembly 3: notes.sql (tables)" },
      { name: `assembly ${mine.key}: seen.migration.sql` },
      { name: "assembly sql runs once" },
    ]);
    expect(has(started.db, "brought_forward")).toBe(false);
  } finally {
    started.stop();
  }
  const then = raw(file);
  const again = start(file);
  try {
    sound(again.db);
    expect([held(again.db), history(again.db)]).toEqual([then.held, then.history]);
  } finally {
    again.stop();
  }
});

test("an account signs in as before, and a session from before goes on", async () => {
  const file = restore("signed-in", undefined, true);
  // a session 0.3.16 kept: its row holds the hash of a value only the browser has
  const session = "a session 0.3.16 began";
  const hashed = new Bun.CryptoHasher("sha256").update(session).digest("base64url");
  const db = new Database(file);
  db.run(`update member_session set token = ?, made = ?`, [hashed, Date.now()]);
  db.close();
  // no store was marked then as one of accounts: that someone has one says it, and nobody comes in by a link
  const was = whole(file);
  expect(() => start(file)).toThrow("This store uses accounts (AUTH): refusing to start in link mode");
  expect(whole(file)).toEqual(was);
  const signIn: SignIn = {
    routes: (signedIn) => ({
      "/sign-in": (req) =>
        signedIn(req, { issuer: "https://accounts.example.com", subject: new URL(req.url).searchParams.get("as")! }),
    }),
  };
  const started = start(file, { signIn });
  try {
    sound(started.db);
    const file_ = (cookie: string) =>
      fetch(`${started.at}/file/file:${FILE}?doc=notes`, { headers: { cookie: `session=${cookie}` } });
    // Sam's session opens what Sam sees, and one never begun opens nothing
    expect((await file_(session)).status).toBe(200);
    expect((await file_("a session never begun")).status).toBe(401);
    // Sam's account signs in again, as Sam, and that session opens it too
    const signed = await fetch(`${started.at}/sign-in?as=sam-subject`, { redirect: "manual" });
    expect(signed.status).toBe(302);
    const fresh = signed.headers
      .getSetCookie()
      .find((c) => c.startsWith("session="))!
      .split(";")[0]!
      .split("=")[1]!;
    expect((await file_(fresh)).status).toBe(200);
    expect(started.db.query(`select member from catboat_session order by made`).all()).toEqual([
      { member: 2 },
      { member: 2 },
    ]);
    // an account nobody invited is refused
    expect((await fetch(`${started.at}/sign-in?as=nobody`, { redirect: "manual" })).status).toBe(403);
    await settled(started.db);
  } finally {
    started.stop();
  }
});

/** Inspected schema metadata of catboat's own tables, indexes (all origins, sort direction, collation, partial
 * predicates), grouped foreign keys, views and triggers (excluding app-specific objects from the 0.3.16 Notes
 * assembly), for comparing a fresh store against an upgraded 0.3.16 store. */
function librarySchema(db: Database) {
  const isLibTable = (name: string) => name === "member" || name.startsWith("catboat_");
  const predicate = (indexName: string) => {
    const sql =
      db
        .query<{ sql: string | null }, [string]>(`select sql from sqlite_master where type = 'index' and name = ?`)
        .get(indexName)?.sql ?? "";
    const m = /\bwhere\s+([\s\S]+)$/i.exec(sql);
    return m ? m[1]!.replace(/\s+/g, " ").trim().toLowerCase() : null;
  };
  const tables = db
    .query<{ name: string }, []>(
      `select name from sqlite_master where type = 'table' and name not glob 'sqlite_*' order by name`,
    )
    .all()
    .map((r) => r.name)
    .filter(isLibTable)
    .map((name) => {
      const fksById = new Map<
        number,
        { table: string; from: string; to: string | null; on_update: string; on_delete: string }[]
      >();
      for (const fk of db
        .query<
          {
            id: number;
            seq: number;
            table: string;
            from: string;
            to: string | null;
            on_update: string;
            on_delete: string;
          },
          [string]
        >(
          `select id, seq, "table", "from", "to", on_update, on_delete from pragma_foreign_key_list(?) order by id, seq`,
        )
        .all(name)) {
        const group = fksById.get(fk.id) ?? [];
        group.push({ table: fk.table, from: fk.from, to: fk.to, on_update: fk.on_update, on_delete: fk.on_delete });
        fksById.set(fk.id, group);
      }
      return {
        name,
        columns: db
          .query<
            { name: string; type: string; notnull: number; dflt_value: string | null; pk: number; hidden: number },
            [string]
          >(`select name, type, "notnull", dflt_value, pk, hidden from pragma_table_xinfo(?) order by cid`)
          .all(name),
        indexes: db
          .query<{ name: string; unique: number; origin: string; partial: number }, [string]>(
            `select name, "unique", origin, partial from pragma_index_list(?) order by origin, name`,
          )
          .all(name)
          .map((idx) => ({
            key: idx.origin === "c" ? idx.name : `${idx.origin}:${idx.unique}:${idx.partial}`,
            unique: idx.unique,
            origin: idx.origin,
            partial: idx.partial,
            where: idx.partial ? predicate(idx.name) : null,
            columns: db
              .query<{ name: string | null; desc: number; coll: string; key: number }, [string]>(
                `select name, desc, coll, key from pragma_index_xinfo(?) order by seqno`,
              )
              .all(idx.name),
          }))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        fks: [...fksById.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      };
    });
  const views = db
    .query<{ name: string; sql: string }, []>(
      `select name, sql from sqlite_master where type = 'view' and name <> 'doc_notes' order by name`,
    )
    .all()
    .map(({ name, sql }) => ({
      name,
      columns: db
        .query<{ name: string }, [string]>(`select name from pragma_table_xinfo(?) order by cid`)
        .all(name)
        .map((c) => c.name),
      sql: sql
        .replace(/\s+/g, " ")
        .trim()
        .replace(` union all select who, doc, kind, key, fields from "doc_notes"`, ""),
    }));
  const triggers = db
    .query<{ name: string; tbl_name: string; sql: string }, []>(
      `select name, tbl_name, sql from sqlite_master where type = 'trigger' and name glob 'catboat_*' order by name`,
    )
    .all()
    .map((t) => ({ ...t, sql: t.sql.replace(/\s+/g, " ").trim() }));
  return { tables, views, triggers };
}

/** Exercise core table constraints and foreign keys inside a rolled-back savepoint so neither store changes. */
function constraintBehaviour(db: Database) {
  const probe = (fn: () => void) => {
    db.run(`savepoint probe`);
    try {
      fn();
      return "ok";
    } catch (e) {
      return (e as Error).message;
    } finally {
      db.run(`rollback to probe; release probe`);
    }
  };
  return {
    dupMemberName: probe(() => db.run(`insert into member (name) values ('Root')`)),
    blankMemberName: probe(() => db.run(`insert into member (name) values ('   ')`)),
    dupLinkToken: probe(() => {
      const tok = db.query<{ token: string }, []>(`select token from catboat_link limit 1`).get()!.token;
      db.run(`insert into catboat_link (token, member, label) values (?, 1, 'dup')`, [tok]);
    }),
    secondOwnLink: probe(() => db.run(`insert into catboat_link (token, member, label) values ('tok-own-2', 1, null)`)),
    blankAgentLabel: probe(() =>
      db.run(`insert into catboat_link (token, member, label) values ('tok-blank', 1, ' ')`),
    ),
    validAgentLink: probe(() =>
      db.run(`insert into catboat_link (token, member, label) values ('tok-ok', 1, 'Extra')`),
    ),
    badAssemblyCodeName: probe(() => {
      db.run(`insert into catboat_assembly (id, says, by) values (9999, 'x', 1)`);
      db.run(`insert into catboat_assembly_code (assembly, name, code) values (9999, 'BAD.txt', 'x')`);
    }),
    badForeignKey: probe(() => db.run(`insert into catboat_link (token, member, label) values ('tok-fk', 9999, 'x')`)),
  };
}

test("fresh store and upgraded 0.3.16 store match across schema metadata and constraint behaviour, and a second start changes neither data nor history", async () => {
  const freshFile = `${dir}/equiv-fresh.sqlite`;
  const upgradedFile = restore("equiv-upgraded");
  const fresh = start(freshFile);
  const upgraded = start(upgradedFile);
  let freshSchema: ReturnType<typeof librarySchema>;
  try {
    await settled(upgraded.db);
    sound(fresh.db);
    sound(upgraded.db);
    freshSchema = librarySchema(fresh.db);
    expect(librarySchema(upgraded.db)).toEqual(freshSchema);
    const expectedBehaviour = {
      dupMemberName: expect.stringContaining("UNIQUE constraint failed"),
      blankMemberName: expect.stringContaining("a member needs a name"),
      dupLinkToken: expect.stringContaining("UNIQUE constraint failed"),
      secondOwnLink: expect.stringContaining("UNIQUE constraint failed"),
      blankAgentLabel: expect.stringContaining("a link for an agent needs a name"),
      validAgentLink: "ok",
      badAssemblyCodeName: expect.stringContaining("code is named as"),
      badForeignKey: expect.stringContaining("FOREIGN KEY constraint failed"),
    };
    expect(constraintBehaviour(fresh.db)).toEqual(expectedBehaviour);
    expect(constraintBehaviour(upgraded.db)).toEqual(expectedBehaviour);
    // negative check: mutating sort direction or a partial-index predicate is detected by librarySchema()
    const bytes = fresh.db.serialize();
    bytes[18] = bytes[19] = 1;
    const mutated = Database.deserialize(bytes);
    mutated.run(`drop index catboat_trail_doc; create index catboat_trail_doc on catboat_trail (doc, id asc)`);
    expect(librarySchema(mutated)).not.toEqual(freshSchema);
    mutated.run(`drop index catboat_trail_doc; create index catboat_trail_doc on catboat_trail (doc, id desc)`);
    expect(librarySchema(mutated)).toEqual(freshSchema);
    mutated.run(
      `drop index catboat_link_own; create unique index catboat_link_own on catboat_link (member) where label is not null`,
    );
    expect(librarySchema(mutated)).not.toEqual(freshSchema);
    mutated.close();
  } finally {
    fresh.stop();
    upgraded.stop();
  }
  // second start of each changes neither data nor migration history
  for (const file of [freshFile, upgradedFile]) {
    const before = raw(file);
    const again = start(file);
    try {
      sound(again.db);
      expect([held(again.db), history(again.db)]).toEqual([before.held, before.history]);
    } finally {
      again.stop();
    }
  }
});

// Synthetic test secret used to generate tests/before/*-0.3.16-sealed.sql (never a real key).
const SEALED_0316_DUMP = await Bun.file(new URL("../../../before/store-0.3.16-sealed.sql", import.meta.url)).text();
const SEALED_0316_SECRET = "test-0316-secret";

test("an authentic v0.3.16 sealed Blank store refuses the wrong secret keeping ciphertexts intact, upgrades under legacy_alter_table = off, and keeps decrypted links working", async () => {
  const restoreSealed = (name: string) => {
    const file = `${dir}/${name}.sqlite`;
    const seed = new Database(file);
    seed.run(SEALED_0316_DUMP);
    // its people come in by their links
    seed.run(`delete from member_account`);
    seed.close();
    return file;
  };

  // 1. fileTables() before app() succeeds while unseal() views exist, and unseal() refuses until secret is told
  const preFile = restoreSealed("blank-0316-pre");
  const pre = new Database(preFile);
  fileTables(pre);
  expect([has(pre, "catboat_file"), has(pre, "kept_file")]).toEqual([true, false]);
  expect(() => pre.query(`select unseal(token) from member_link`).all()).toThrow("once the store is told its secret");
  const preLinks = pre.query(`select id, token from member_link order by id`).all();
  pre.close();
  expect(() => start(preFile, { secret: "wrong-secret" })).toThrow("LINK_KEY isn't the secret");
  const preAfter = new Database(preFile, { readonly: true });
  // Refused before any rename or remake runs: member_link is untouched and catboat_link does not exist.
  expect(has(preAfter, "catboat_link")).toBe(false);
  expect(preAfter.query(`select id, token from member_link order by id`).all()).toEqual(preLinks);
  preAfter.close();

  // 2. Untouched, it is refused with the wrong secret or none before anything in it is changed: as an app with assemblies
  // starts it, and as one with a trail, undo and compute does
  const file = restoreSealed("blank-0316-sealed");
  const besides = (secret: string) => {
    const db = database(file);
    try {
      app(db, "", { root: "foo", secret, trail: true, undo: true, compute: true });
    } finally {
      db.close();
    }
  };
  const leftAsItWas = () => {
    const was = whole(file);
    for (const starts of [(secret: string) => void start(file, { secret }), besides]) {
      expect(() => starts("wrong-secret")).toThrow("LINK_KEY isn't the secret");
      expect(() => starts("")).toThrow("This store's links are sealed");
    }
    expect(whole(file)).toEqual(was);
  };
  leftAsItWas();

  // 3. Upgrade with the real secret: every token stays sealed, every decrypted link opens as before, notes survive
  const first = start(file, { secret: SEALED_0316_SECRET });
  try {
    await settled(first.db);
    sound(first.db);
    expect(db(first, `select count(*) n from catboat_link where token not like 'sealed.%'`)).toBe(0);
    await callers(first);
    expect((await first.s.read(1, "members")).find((t) => t.key === 2)!.fields!.path).toBe("/in/sam-0316");
    expect((await first.s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path).toBe("/mcp/writer-0316");
    const kept = first.db
      .query<{ token: string }, []>(`select token from catboat_link where member = 2 and label is null`)
      .get()!;
    expect(await first.s.whoHas(kept.token)).toBeNull();
    expect((await first.s.read(2, "notes")).map((n) => n.fields!.text)).toEqual(["Shopping", "Sam's note"]);
  } finally {
    first.stop();
  }
  const then = raw(file);

  // 4. Restart with wrong secret refused; restart with right secret is idempotent
  leftAsItWas();
  const second = start(file, { secret: SEALED_0316_SECRET });
  try {
    sound(second.db);
    await callers(second);
    expect([held(second.db), history(second.db)]).toEqual([then.held, then.history]);
  } finally {
    second.stop();
  }
});
