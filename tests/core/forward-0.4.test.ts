// Bringing a store forward to 0.4.0, held as strictly as Linux holds it (`legacy_alter_table = off`): review 046's
// findings 3 and 14, and its minimum migration acceptance tests. A store is started fresh; as 0.3.16 left it
// (`before/store-0.3.16.sql`); the same with its links sealed (LINK_KEY); and without the trail and files, then with
// them. Each is started again. After every start the store is whole, no row points at one that isn't there, every
// view reads, no step is run or recorded twice, each caller (the owner, a member, an agent member, an agent of each,
// a link past its end, and nobody) reads, writes and is refused as before, and the file a note holds is let out. A
// take-back reaches what was replaced, and what was taken away. An account signs in, and a session goes on, as
// before. The record of steps (todo 286) is one, `catboat_forward`, from every store it can start from; a step
// that fails takes back what it did and its record. The stages of 0.4.0 that change the store add what they change
// here.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Who } from "catboat";
import { app, database } from "catboat/app";
import { assemblies, preflightRetainedUpgrade } from "catboat/assemblies";
import { files, fileTables, folder, paths } from "catboat/files";
import { forward, has } from "catboat/forward";
import { mcp } from "catboat/mcp";
import { seals } from "catboat/seal";
import type { SignIn } from "catboat/sign-in";
import { trail } from "catboat/trail";

import { blank } from "../../examples/blank/server.ts";
import { cafe } from "../../examples/cafe/server.ts";
import { japan } from "../../examples/japan/server.ts";
import { lists } from "../../examples/lists/server.ts";
import { northwind } from "../../examples/northwind/server.ts";
import { browser, enter, leave, part, until } from "../dom.ts";

const dir = mkdtempSync(`${tmpdir()}/catboat-forward-0.4-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const DUMP = await Bun.file(new URL("before/store-0.3.16.sql", import.meta.url)).text();
/** The file a note holds in the store from before, and its bytes, kept where blank keeps them. */
const FILE = "b9d1f6402d74f2f000a8ef3e74864b0740ca4a3d5d963704a17e4fc644c69929.txt";
await Bun.write(`${dir}/files/${FILE}`, "milk\neggs\n");
const SECRET = "the secret this test's links are sealed with";
// no sign-in, whatever AUTH this process was given: `app` reads AUTH where none is said
const AUTH = process.env.AUTH;
delete process.env.AUTH;
afterAll(() => void (AUTH != null && (process.env.AUTH = AUTH)));

/** The same store, as 0.3.16 kept one that was told a secret from its first start. 0.3.16 took `seal(` and
 * `unseal(` out of its SQL only where no secret was said (`plain`), so such a store's `members` view and five of
 * its triggers still say them. That is the whole of what differs between the schemas of two Blank stores 0.3.16
 * made, one with LINK_KEY and one without (review 061, finding 3). */
const SEALED = DUMP.replaceAll("(lower(hex(randomblob(16))))", "seal(lower(hex(randomblob(16))))")
  .replaceAll("((new.token))", "seal(unseal(new.token))")
  .replaceAll("(l.token)", "unseal(l.token)");

/** The store from before, as a file of its own: where a secret is said, as a store LINK_KEY sealed from the first,
 * its links sealed and its SQL saying so. */
function restore(name: string, secret?: string) {
  const file = `${dir}/${name}.sqlite`;
  const db = new Database(file);
  if (secret) {
    seals(db, secret);
    db.run(SEALED);
    db.run(`update member_link set token = seal(token)`);
    const says = (name: string) =>
      db
        .query<{ name: string }, [string]>(`select name from sqlite_master where sql like ? order by name`)
        .all(`%${name}(%`)
        .map((it) => it.name);
    expect(says("unseal")).toEqual(["link_sealed", "members"]);
    expect(says("seal")).toEqual([
      "agent_link",
      "invite",
      "link_sealed",
      "members",
      "replace_link",
      "replace_member_link",
    ]);
  } else db.run(DUMP);
  db.close();
  return file;
}

/** A start, as blank's (`examples/blank/server.ts`), with what is optional said: the trail (`audited`) and files
 * (`kept`). The trail keeps every entry: what it lets go, by date, would be the calendar's, not the store's. */
function start(
  file: string,
  {
    secret = "",
    audited = true,
    kept = true,
    signIn,
  }: { secret?: string; audited?: boolean; kept?: boolean; signIn?: SignIn } = {},
) {
  const db = database(file);
  preflightRetainedUpgrade(db);
  // run in Blank's production order: file tables first when files are enabled (review 052, finding 10)
  if (kept) fileTables(db);
  const a = assemblies(db, `create view approvers (member) as select 1;`);
  const t = audited ? trail(db, a.sql) : null;
  forward(db)("lists' SQL is a change of its own", () => {});
  const { s, remake } = app(db, t ? t.sql : a.sql, { root: "foo", secret, signIn });
  const tries = a.serve(s, remake);
  t?.serve(s);
  const routes = { ...s.routes, ...tries, "/mcp/:token": mcp(s, a.words, paths(s)) };
  const server = Bun.serve({
    port: 0,
    routes: kept ? { ...routes, ...files(s, folder(`${dir}/files`)) } : routes,
    websocket: s.websocket,
  });
  const at = `http://localhost:${server.port}`;
  return { db, s, at, stop: () => (server.stop(true), db.close()) };
}
type Started = ReturnType<typeof start>;

/** The store is sound: as strict as Linux, whole, no row pointing nowhere, and every view reads. */
function sound(db: Database) {
  expect(db.query(`pragma legacy_alter_table`).get()).toEqual({ legacy_alter_table: 0 });
  expect(db.query(`pragma foreign_keys`).get()).toEqual({ foreign_keys: 1 });
  expect(db.query(`pragma integrity_check`).all()).toEqual([{ integrity_check: "ok" }]);
  expect(db.query(`pragma foreign_key_check`).all()).toEqual([]);
  const views = db.query<{ name: string }, []>(`select name from sqlite_master where type = 'view'`).all();
  const unread = views.filter(({ name }) => {
    try {
      db.query(`select * from "${name}" limit 1`).all();
      return false;
    } catch {
      return true;
    }
  });
  expect(unread).toEqual([]);
}

/** The steps a store has had, and when, as it keeps them: 0.3.16 in `brought_forward`, and now `catboat_forward`. A
 * start runs none twice, and records none again. */
const history = (db: Database) =>
  has(db, "catboat_forward")
    ? db.query(`select name, at from catboat_forward order by name`).all()
    : has(db, "brought_forward")
      ? db.query(`select step name, at from brought_forward order by name`).all()
      : [];
/** What the store holds that a start mustn't change. A member's own link is made anew at each start (the root's,
 * from ROOT_TOKEN), so its row's number isn't kept; an agent's link's is its who. A table the store hasn't is none. */
const held = (db: Database) => {
  const all = (sql: string) => (has(db, /from (\w+)/.exec(sql)![1]!) ? db.query(sql).all() : []);
  const links = has(db, "catboat_link")
    ? all(
        `select iif(label is null, null, id) id, token, member who, label, until from catboat_link order by member, label`,
      )
    : all(`select iif(label is null, null, id) id, token, who, label, until from member_link order by who, label`);
  const accounts = has(db, "catboat_account")
    ? all(`select * from catboat_account`)
    : all(`select * from member_account`);
  const sessions = has(db, "catboat_session")
    ? all(`select * from catboat_session`)
    : all(`select * from member_session`);
  const assemblies_ = has(db, "catboat_assembly")
    ? all(`select id, says, by, via, at, draft, tested, fails, approved, approver, version, against, places
      from catboat_assembly order by id`)
    : all(`select id, says, by, via, at, version draft, tried tested, fails, approved, approver, turn version, against, places
      from assembly order by id`);
  const code = has(db, "catboat_assembly_code")
    ? all(`select * from catboat_assembly_code order by assembly, name`)
    : all(`select * from assembly_code order by assembly, name`);
  const live = has(db, "catboat_assembly_live")
    ? all(`select * from catboat_assembly_live order by name`)
    : all(`select * from assembly_live order by name`);
  const trail_ = has(db, "catboat_trail")
    ? all(`select * from catboat_trail order by id`)
    : all(`select * from trail_entry order by id`);
  const files_ = has(db, "catboat_file")
    ? all(`select name, who, size, at from catboat_file order by name`)
    : all(`select iif(name glob 'file:*', name, 'file:' || name) name, who, size, at from kept_file order by name`);
  return {
    members: all(`select * from member order by id`),
    links,
    accounts,
    sessions,
    assemblies: assemblies_,
    code,
    live,
    notes: all(`select * from note order by id`),
    trail: trail_,
    files: files_,
  };
};
const raw = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return { held: held(db), history: history(db) };
  } finally {
    db.close();
  }
};

/** An assembly written is tried in a worker after its write is answered: wait for it. */
async function settled(db: Database) {
  await Bun.sleep(5);
  for (
    let i = 0;
    i < 400 && db.query(`select 1 from catboat_assembly where tested is null and approved is null`).get();
    i++
  )
    await Bun.sleep(5);
}
const refused = (write: () => unknown) => {
  try {
    write();
  } catch (e) {
    return (e as Error).message;
  }
};
const note = (key: number | null, fields: object | null) => ({ doc: "notes", kind: "a-note", key, fields });

/** Who each link is, as before: a person's opens a page, an agent's the door, and one past its end, one never
 * given, or one at the wrong way in, opens nothing. */
function callers({ s }: Started) {
  expect([s.who("foo"), s.who("sam-0316")]).toEqual([1, 2]);
  expect([s.who("scout-0316", true), s.who("writer-0316", true), s.who("helper-0316", true)]).toEqual([
    3,
    "agent/2",
    "agent/5",
  ]);
  expect([s.who("old-0316", true), s.who("nobody"), s.who("sam-0316", true), s.who("writer-0316")]).toEqual([
    null,
    null,
    null,
    null,
  ]);
}

/** Each caller who writes: who they are, the member they act as, and whether they are an agent (the owner, a member,
 * an agent member, and an agent of each). */
const CALLERS = [
  [1, 1, false],
  [2, 2, false],
  [3, 3, true],
  ["agent/2", 1, true],
  ["agent/5", 2, true],
] as const;
/** How many have been invited by a walk: each name new. */
let invited = 0;

/** Reads, writes and deletes by each caller, through the app's own triggers, and what each is refused. */
async function walk(started: Started, kept = true) {
  const { s, db, at } = started;
  const texts = (who: Who) => s.read(who, "notes").map((t) => t.fields!.text);
  for (const [who] of CALLERS) expect(texts(who).slice(0, 2)).toEqual(["Shopping", "Sam's note"]);
  const row = (sql: string, ...args: (string | number)[]) => db.query(sql).get(...args);
  for (const [who, as, agent] of CALLERS) {
    // a note is written as the member they act as; another's is marked done, and isn't taken away; their own is
    s.write(who, note(null, { text: `${who}'s` }));
    const { id } = row(`select max(id) id from note`) as { id: number };
    expect(row(`select text, by from note where id = ?`, id)).toEqual({ text: `${who}'s`, by: as });
    const another = as === 2 ? 1 : 2;
    s.write(who, note(another, { done: 1 }));
    expect(row(`select done from note where id = ?`, another)).toEqual({ done: 1 });
    expect(refused(() => s.write(who, note(another, null)))).toBe("only who wrote a note takes it away");
    s.write(who, note(id, null));
    expect(row(`select 1 from note where id = ?`, id)).toBeNull();
    // who's in: a person invites, names only themself, removes only those they invited, and gives an agent a link;
    // an agent does none of it
    const name = `Guest ${++invited}`;
    const member = (key: number | null, fields: object | null) => ({ doc: "members", kind: "a-member", key, fields });
    const tried = [
      () => s.write(who, member(null, { name })),
      () => s.write(who, member(another, { name: `${name}, renamed` })),
      () => s.write(who, member(1, null)),
      () => s.write(who, { doc: "members", kind: "a-link", fields: { name: `${name}'s agent` } }),
    ].map(refused);
    if (agent) {
      expect(tried).toEqual([
        "an agent doesn't invite",
        "an agent doesn't name members",
        "an agent doesn't remove members",
        "links are a person's to give",
      ]);
      continue;
    }
    expect(tried).toEqual([undefined, "you name only yourself", "you remove only those you invited", undefined]);
    const guest = row(`select id, inviter from member where name = ?`, name) as { id: number; inviter: number };
    expect(guest.inviter).toBe(as);
    s.write(who, member(guest.id, null));
    expect(row(`select 1 from member where id = ?`, guest.id)).toBeNull();
  }
  // the door is shut to a link past its end and to one never given
  for (const link of ["old-0316", "nobody"]) {
    const res = await fetch(`${at}/mcp/${link}`, { method: "POST", body: "{}" });
    expect(res.status).toBe(404);
  }
  if (kept) await fetched(started);
}

/** The file a note held before is let out, its bytes as they were, through the doc that holds it, and to nobody else. */
async function fetched({ at }: Started) {
  const file = (cookie?: string) =>
    fetch(`${at}/file/file:${FILE}?doc=notes`, { headers: cookie ? { cookie: `link=${cookie}` } : {} });
  const mine = await file("foo");
  expect([mine.status, await mine.text()]).toEqual([200, "milk\neggs\n"]);
  expect((await file("sam-0316")).status).toBe(200);
  expect((await file()).status).toBe(401);
  expect((await file("old-0316")).status).toBe(401);
}

test("a store as 0.3.16 left it starts as strictly as Linux, keeps what it held, and starts again the same", async () => {
  const file = restore("old");
  const was = raw(file);
  const first = start(file);
  try {
    sound(first.db);
    // data tables are preserved intact; retained 0.3.16 assembly SQL is split to views/triggers + migrations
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
      live: was.held.live,
      notes: was.held.notes,
      trail: was.held.trail,
      files: was.held.files,
    });
    // approved assemblies had fails backfilled to 0; waiting assembly 4 had tags.sql split to tags.migration.sql,
    // advancing its draft revision from 1 to 2 and clearing tested/fails for automatic re-trial (review 054, finding 3)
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
      "assemblies use draft, version, tested, and migrations",
      "assembly 1: notes.sql (tables)",
      "assembly 3: notes.sql (tables)",
      "catboat's assembly tables",
      "catboat's file tables",
      "catboat's member tables",
      "catboat's own assembly tables are catboat_*",
      "catboat's own file tables are catboat_file and catboat_sweeping",
      "catboat's own member tables are catboat_*",
      "catboat's own trail table is catboat_trail",
      "catboat's trail limit table",
      "catboat's trail table",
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
    callers(first);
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
    callers(second);
    await fetched(second);
  } finally {
    second.stop();
  }
  // review 049, finding 5 (todo 263): an upgraded unencrypted store stays plain SQLite for standalone sqlite3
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
    const assembly = (id: number) => s.read(1, "assemblies").find((t) => t.key === id)!.fields!;
    expect(started.db.query(`select approved, against, version from catboat_assembly where id = 4`).get()).toEqual({
      approved: null,
      against: 3,
      version: null,
    });
    const live = () => started.db.query(`select name, assembly, since from catboat_assembly_live order by since`).all();
    expect(live()).toEqual([
      { name: "a-note.js", assembly: 3, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "notes.sql", assembly: 3, since: 3 },
      { name: "notes.css", assembly: 3, since: 5 },
    ]);
    // taken back, 3's names are 1's again, each where it stood, and its style goes; its migration's column stays
    s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(started.db);
    expect(
      started.db.query(`select tested is not null tested, fails from catboat_assembly where id = 5`).get(),
    ).toEqual({
      tested: 1,
      fails: 0,
    });
    s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: 5,
      fields: { approve: { draft: assembly(5).draft, version: 3 } },
    });
    expect(live()).toEqual([
      { name: "a-note.js", assembly: 5, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "notes.sql", assembly: 5, since: 3 },
    ]);
    // each name's code in 5 is 1's (with 1's notes.sql already migrated to views/triggers only)
    const code = (name: string) =>
      started.db
        .query<{ assembly: number; code: string }, [string]>(
          `select assembly, code from catboat_assembly_code where name = ? and assembly in (1, 5) order by assembly`,
        )
        .all(name);
    for (const name of ["a-note.js", "notes.sql"]) {
      const [one, five] = code(name);
      expect([one?.assembly, five?.assembly]).toEqual([1, 5]);
      expect(five!.code).toBe(one!.code);
    }
    expect(code("notes.sql")[0]!.code).not.toContain("create table");
    expect(s.read(2, "notes").map((t) => t.fields)).toEqual([
      expect.objectContaining({ text: "Shopping", file: `file:${FILE}` }),
      { text: "Sam's note", file: null, mine: 1 },
    ]);
    // waiting assembly 4 was split to tags.migration.sql (draft advanced to 2), re-tested automatically, and was
    // written against version 3: stale draft 1 is refused as changed, and draft 2 is refused until tried on version 4
    await settled(started.db);
    expect(
      refused(() =>
        s.write(1, { doc: "assemblies", kind: "an-assembly", key: 4, fields: { approve: { draft: 1, version: 4 } } }),
      ),
    ).toBe("it has been written again since: look at it again");
    expect(
      refused(() =>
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
      { name: "notes.sql", assembly: 1, since: 3 },
    ]);
    first.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(first.db);
    const back = first.s.read(1, "assemblies").find((t) => t.key === 5)!.fields!;
    expect([back.says, back.fails]).toEqual(["Reverts: Takes away the old style.", 0]);
    first.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: 5,
      fields: { approve: { draft: back.draft, version: 2 } },
    });
    // old.css is 1's again, where it stood before 2 took it away
    expect(live(first.db)).toEqual([
      { name: "a-note.js", assembly: 1, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "notes.sql", assembly: 1, since: 3 },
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
    callers(second);
    await fetched(second);
  } finally {
    second.stop();
  }
});

test("a member removed takes their account, sessions and links, and their notes are nobody's", async () => {
  const started = start(restore("removed"));
  try {
    await settled(started.db);
    started.s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
    const n = (sql: string) => db(started, sql);
    expect([
      n(`select count(*) n from catboat_account where member = 2`),
      n(`select count(*) n from catboat_session where member = 2`),
      n(`select count(*) n from catboat_link where member = 2`),
      n(`select count(*) n from note where by is null`),
    ]).toEqual([0, 0, 0, 1]);
    expect(started.s.who("helper-0316", true)).toBeNull();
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
    callers(first);
    const sam = first.s.read(1, "members").find((t) => t.key === 2)!.fields!;
    expect(sam.path).toBe("/in/sam-0316");
    const kept = first.db
      .query<{ token: string }, []>(`select token from catboat_link where member = 2 and label is null`)
      .get()!;
    expect(first.s.who(kept.token)).toBeNull();
    await walk(first);
    await settled(first.db);
  } finally {
    first.stop();
  }
  expect(() => start(file, { secret: "another secret" })).toThrow("LINK_KEY isn't the secret");
  const again = start(file, { secret: SECRET });
  try {
    sound(again.db);
    callers(again);
    await fetched(again);
  } finally {
    again.stop();
  }
});

test("a sealed store is brought forward before its secret is said: SQL has the names, and no answer from them", async () => {
  // a rename reads every view and trigger, and a sealed store's say `seal(` and `unseal(`. Whoever opened the
  // store, a step asked before `app()` finds the names (reviews 061 and 062, finding 1 of each)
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
    callers(started);
    expect(started.s.read(1, "members").find((it) => it.key === 2)!.fields!.path).toBe("/in/sam-0316");
  } finally {
    started.stop();
  }

  // as a start of 0.4.1 left one: its record of steps moved, and the rename taken back
  const left = restore("sealed-left", SECRET);
  const was = new Database(left);
  forward(was);
  expect([has(was, "catboat_forward"), has(was, "brought_forward"), has(was, "kept_file")]).toEqual([
    true,
    false,
    true,
  ]);
  was.close();
  const again = start(left, { secret: SECRET });
  try {
    sound(again.db);
    callers(again);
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
    callers(bare);
    await walk(bare, false);
    // without the trail, nothing is added to it
    expect(db(bare, `select count(*) n from trail_entry`)).toBe(was.held.trail.length);
    // and trial + frame copies clear the historical trail_entry table too (review 052, finding 3 / todo 295)
    bare.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: {
        says: "Checks trail_entry is cleared in trial copies.",
        code: {
          "check.sql": `create view doc_trail_check (who, doc, kind, key, fields) as
            select 1, 'trail_check', 'a-count', 1, json_object('n', (select count(*) from trail_entry));`,
          "check.migration.sql": `create temp table t (x); create temp trigger t_tr after insert on t begin
            select raise(abort, 'trial saw old trail') where (select count(*) from trail_entry) > 0;
            end; insert into t values (1);`,
        },
      },
    });
    await settled(bare.db);
    const check = bare.s.read(1, "assemblies").at(-1)!;
    expect(check.fields!.tested).toStartWith("It runs on a copy of the store");
    const sent: Record<string, any>[] = [];
    const ws = {
      data: { link: "foo", who: 1, docs: [] },
      send: (text: string) => sent.push(JSON.parse(text)),
      subscribe() {},
      unsubscribe() {},
    } as unknown as Parameters<typeof bare.s.websocket.message>[0];
    bare.s.websocket.message(ws, JSON.stringify({ try: check.key, open: "trail_check" }));
    bare.s.websocket.message(ws, JSON.stringify({ try: check.key, shut: 1 }));
    expect(sent.find((m) => m.kind === "a-count")?.fields).toEqual({ n: 0 });
    bare.s.write(1, { doc: "assemblies", kind: "an-assembly", key: check.key, fields: null });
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

test("a fresh store has every step run on it, each doing nothing there, and starts again the same", () => {
  const file = `${dir}/fresh.sqlite`;
  const first = start(file);
  let then: ReturnType<typeof raw>;
  try {
    sound(first.db);
    // every step 0.3.16 had of the library and blank, plus 0.4's, run and recorded, and the app's own none
    const steps = history(first.db).map((h: any) => h.name);
    const before = raw(restore("steps")).history.map((h: any) => h.name);
    expect(steps).toEqual(
      [
        ...before.filter((step) => !step.startsWith("assembly ")),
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
      ].sort(),
    );
    expect(has(first.db, "brought_forward")).toBe(false);
    expect([first.s.who("foo"), db(first, `select count(*) n from member`)]).toEqual([1, 1]);
    first.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    first.s.write(1, { doc: "members", kind: "a-link", fields: { name: "Writer" } });
    expect(refused(() => first.s.write(2, { doc: "members", kind: "a-member", key: 1, fields: null }))).toBe(
      "you remove only those you invited",
    );
  } finally {
    first.stop();
  }
  then = raw(file);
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

test("a store with nothing in it: its record of steps is made, and its first step is the first in it", () => {
  const db = new Database(":memory:");
  const step = forward(db);
  expect(record(db)).toEqual({ tables: ["catboat_forward"], columns: ["name", "at"], rows: [] });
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
  forward(db);
  expect(record(db)).toEqual({
    tables: ["catboat_forward"],
    columns: ["name", "at"],
    rows: [
      { name: "the second written first", at: "2026-01-02 03:04:05" },
      { name: "a step", at: "2025-12-31 23:59:59" },
    ],
  });
  // started again, it is the same
  forward(db)("a step", () => {
    throw new Error("a step had is never run again");
  });
  expect(record(db).rows).toHaveLength(2);
});

test("a store that keeps catboat_forward already: it is used as it is, and brought_forward never made again", () => {
  const db = new Database(":memory:");
  forward(db)("a step", () => {});
  const was = record(db);
  let runs = 0;
  forward(db)("a step", () => void runs++);
  forward(db)("another", () => void runs++);
  expect([runs, record(db)]).toEqual([1, { ...was, rows: [...was.rows, { name: "another", at: expect.any(String) }] }]);
});

test("a store kept steps twice, in brought_forward and catboat_forward, isn't started, and is left as it was", () => {
  const db = new Database(":memory:");
  db.run(`create table brought_forward (step text primary key, at text not null default (datetime('now')));
    create table catboat_forward (name text primary key, at text not null default current_timestamp);
    insert into brought_forward (step) values ('one'); insert into catboat_forward (name) values ('two')`);
  const was = db.query(`select * from sqlite_master order by name`).all();
  expect(() => forward(db)).toThrow(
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
  expect(() => forward(db)).toThrow();
  expect(record(db)).toEqual({ tables: ["brought_forward"], columns: [], rows: [] });
  expect(db.query(`select rowid, step, at from brought_forward order by rowid`).all()).toEqual(was);
  // remove the duplicate and bootstrap succeeds cleanly
  db.run(`delete from brought_forward where rowid = 2`);
  forward(db)("second", () => {});
  expect(record(db)).toEqual({
    tables: ["catboat_forward"],
    columns: ["name", "at"],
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
        ...all.filter((step) => !step.startsWith("assembly ")),
        "assemblies use draft, version, tested, and migrations",
        "assembly 1: notes.sql (tables)",
        "assembly 3: notes.sql (tables)",
        "catboat's assembly tables",
        "catboat's file tables",
        "catboat's member tables",
        "catboat's own assembly tables are catboat_*",
        "catboat's own file tables are catboat_file and catboat_sweeping",
        "catboat's own member tables are catboat_*",
        "catboat's own trail table is catboat_trail",
        "catboat's trail limit table",
        "catboat's trail table",
      ].sort(),
    );
    callers(started);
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
  const step = forward(db);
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
    callers(started);
    await settled(started.db);
  } finally {
    started.stop();
  }
  // mended, the step runs, and is recorded once
  const mended = database(file);
  try {
    forward(mended)("notes are tagged", tags(mended, false));
    forward(mended)("notes are tagged", tags(mended, false));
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
  let then: ReturnType<typeof raw>;
  try {
    const { s } = started;
    s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: {
        says: "A note may be seen.",
        code: { "seen.migration.sql": "alter table note add column seen integer" },
      },
    });
    await settled(started.db);
    const [first] = s.read(1, "assemblies");
    const mine = s.read(1, "assemblies").at(-1)!;
    expect(mine.fields!.tested).toStartWith("It runs on a copy of the store");
    s.write(1, {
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
    ]);
    expect(has(started.db, "brought_forward")).toBe(false);
  } finally {
    started.stop();
  }
  then = raw(file);
  const again = start(file);
  try {
    sound(again.db);
    expect([held(again.db), history(again.db)]).toEqual([then.held, then.history]);
  } finally {
    again.stop();
  }
});

test("an account signs in as before, and a session from before goes on", async () => {
  const file = restore("signed-in");
  // a session 0.3.16 kept: its row holds the hash of a value only the browser has
  const session = "a session 0.3.16 began";
  const hashed = new Bun.CryptoHasher("sha256").update(session).digest("base64url");
  const db = new Database(file);
  db.run(`update member_session set token = ?, made = ?`, [hashed, Date.now()]);
  db.close();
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
 * assembly), for comparing a fresh store against an upgraded 0.3.16 store (reviews 046 & 053). */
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

/** Exercise core table constraints and foreign keys inside a rolled-back savepoint so neither store changes (review 053, finding 4). */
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

test("fresh store and upgraded 0.3.16 store match across schema metadata and constraint behaviour, and a second start changes neither data nor history (todo 265, reviews 046 & 053)", async () => {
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

test("static apps run tables and seeds as run-once migrations, upgrade 0.3.16 stores without re-seeding, recover failed seeds, and keep persisted defaults valid (todo 265, review 053)", () => {
  const stepNames = (db: Database) => history(db).map((h: any) => h.name);

  // 1. Lists: fresh restart + 0.3.16 upgrade
  const listsFile = `${dir}/static-lists.sqlite`;
  const l1 = lists(listsFile, 0, "foo", "", folder(`${dir}/static-lists-files`));
  expect(stepNames(l1.db)).toContain("lists tables");
  l1.db.run(`insert into list (name, maker) values ('Groceries', 1)`);
  const lHist = history(l1.db);
  l1.server.stop(true);
  l1.db.close();
  const l2 = lists(listsFile, 0, "foo", "", folder(`${dir}/static-lists-files`));
  sound(l2.db);
  expect(history(l2.db)).toEqual(lHist);
  expect(l2.db.query(`select name from list`).all()).toEqual([{ name: "Groceries" }]);
  l2.server.stop(true);
  l2.db.close();

  const listsOldFile = `${dir}/static-lists-0316.sqlite`;
  const listsOld = new Database(listsOldFile);
  listsOld.run(`
    create table member (id integer primary key, name unique, inviter integer references member, agent integer default 0, said default '{}');
    create table member_link (id integer primary key, token unique not null, who integer references member, label, until);
    create table list (id integer primary key, name, maker integer references member);
    create table share (list integer references list, member integer references member, primary key (list, member));
    create table item (id integer primary key, list integer references list, text, done integer default 0, file);
    insert into member (id, name) values (1, 'Root');
    insert into member_link (id, token, who) values (1, 'foo', 1);
    insert into list (id, name, maker) values (1, 'Legacy', 1);
    insert into item (id, list, text) values (1, 1, 'bread');`);
  listsOld.close();
  const lUp = lists(listsOldFile, 0, "foo", "", folder(`${dir}/static-lists-0316-files`));
  sound(lUp.db);
  expect(stepNames(lUp.db)).toContain("lists tables");
  expect(lUp.db.query(`select text from item`).all()).toEqual([{ text: "bread" }]);
  lUp.db.run(`insert into doc_list (who, doc, kind, fields) values (1, 'list/1', 'an-item', '{"text":"tea"}')`);
  expect(lUp.db.query(`select text from item order by id`).all()).toEqual([{ text: "bread" }, { text: "tea" }]);
  lUp.server.stop(true);
  lUp.db.close();

  // 2. Café: fresh restart + 0.3.16 upgrade
  const cafeFile = `${dir}/static-cafe.sqlite`;
  const c1 = cafe(cafeFile, 0, "foo", "");
  expect(stepNames(c1.db)).toContain("cafe tables");
  c1.db.run(`insert into dish (name, price, count) values ('Espresso', 250, 10)`);
  const cHist = history(c1.db);
  c1.server.stop(true);
  c1.db.close();
  const c2 = cafe(cafeFile, 0, "foo", "");
  sound(c2.db);
  expect(history(c2.db)).toEqual(cHist);
  expect(c2.db.query(`select name from dish`).all()).toEqual([{ name: "Espresso" }]);
  c2.server.stop(true);
  c2.db.close();

  const cafeOldFile = `${dir}/static-cafe-0316.sqlite`;
  const cafeOld = new Database(cafeOldFile);
  cafeOld.run(`
    create table member (id integer primary key, name unique, inviter integer references member, agent integer default 0, said default '{}');
    create table member_link (id integer primary key, token unique not null, who integer references member, label, until);
    create table dish (id integer primary key, name unique, price integer, count integer);
    create table orders (id integer primary key, label not null default '', status not null default 'open', token unique);
    create table order_line (id integer primary key, ord integer references orders, dish integer references dish on delete set null, name not null, price integer not null, qty integer, unique (ord, dish));
    insert into member (id, name, said) values (1, 'Root', '{"front":1}');
    insert into member_link (id, token, who) values (1, 'foo', 1);
    insert into dish (id, name, price, count) values (1, 'Tea', 200, 5);`);
  cafeOld.close();
  const cUp = cafe(cafeOldFile, 0, "foo", "");
  sound(cUp.db);
  expect(stepNames(cUp.db)).toContain("cafe tables");
  expect(cUp.db.query(`select name from dish`).all()).toEqual([{ name: "Tea" }]);
  cUp.db.run(
    `insert into doc_menu (who, doc, kind, fields) values (1, 'menu', 'a-dish', '{"name":"Cake","price":400,"count":2}')`,
  );
  expect(cUp.db.query(`select name from dish order by id`).all()).toEqual([{ name: "Tea" }, { name: "Cake" }]);
  cUp.server.stop(true);
  cUp.db.close();

  // 3. Northwind: fresh unencrypted (plain default on raw SQLite connection) + delete ALL employees & restart +
  //    fresh encrypted default + existing empty-employee 0.3.16 store with surviving rows & legacy seal() default +
  //    existing populated store with edited starter row
  const nwFile = `${dir}/static-northwind.sqlite`;
  const n1 = northwind(nwFile, 0, "foo", "");
  expect(stepNames(n1.db)).toEqual(expect.arrayContaining(["northwind tables", "northwind seed"]));
  expect(n1.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n).toBe(9);
  n1.db.run(`delete from order_line; delete from orders; update employee set reports_to = null; delete from employee`);
  const nHist = history(n1.db);
  n1.server.stop(true);
  n1.db.close();
  // plain SQLite connection with NO catboat functions can insert using customer's default token
  const nwPlain = new Database(nwFile);
  nwPlain.run(`insert into customer (id, name) values ('PLAIN', 'Plain Co')`);
  const plainCustTok = nwPlain.query<{ token: string }, []>(`select token from customer where id = 'PLAIN'`).get()!
    .token;
  expect(plainCustTok).toMatch(/^[0-9a-f]{32}$/);
  nwPlain.close();
  const n2 = northwind(nwFile, 0, "foo", "");
  sound(n2.db);
  expect(history(n2.db)).toEqual(nHist);
  expect(n2.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n).toBe(0);
  n2.server.stop(true);
  n2.db.close();

  // fresh encrypted Northwind: persisted default encrypts tokens and resolves via s.who()
  const nwEncFile = `${dir}/static-northwind-enc.sqlite`;
  const nEnc = northwind(nwEncFile, 0, "foo", SECRET);
  nEnc.db.run(`insert into customer (id, name) values ('ZZZZZ', 'Sealed Co')`);
  const encCust = nEnc.db
    .query<{ token: string; plain: string }, []>(`select token, decrypt(token) plain from customer where id = 'ZZZZZ'`)
    .get()!;
  expect(encCust.token).toStartWith("sealed.");
  expect(nEnc.s.who(encCust.plain)).toBe("customer/ZZZZZ");
  nEnc.server.stop(true);
  nEnc.db.close();

  // existing 0.3.16 Northwind with 0 employees, surviving category/customer, and legacy `seal(...)` default
  const nwEmptyFile = `${dir}/static-northwind-empty-0316.sqlite`;
  const nwOld = new Database(nwEmptyFile);
  seals(nwOld, "");
  nwOld.run(`
    create table employee (id integer primary key, last not null, first not null, title, courtesy, hired, city, country, phone, extension, notes, reports_to integer references employee);
    create table category (id integer primary key, name not null, description);
    create table supplier (id integer primary key, name, contact, title, address, city, region, postal, country, phone, homepage);
    create table product (id integer primary key, name unique, supplier integer, category integer, per_unit, price integer not null default 0, stock integer not null default 0, on_order integer not null default 0, reorder integer not null default 0, discontinued integer not null default 0);
    create table customer (id text primary key, name, contact, title, address, city, region, postal, country, phone, token unique default (seal(lower(hex(randomblob(16))))));
    create table shipper (id integer primary key, name not null, phone);
    create table orders (id integer primary key, customer text, employee integer, ordered, required, shipped, ship_via integer, freight integer not null default 0, ship_name, ship_address, ship_city, ship_region, ship_postal, ship_country);
    create table order_line (ord integer, product integer, price integer not null, qty integer, discount integer not null default 0, primary key (ord, product));
    insert into category (id, name) values (1, 'Kept Category');
    insert into customer (id, name) values ('ALFKI', 'Kept Customer');`);
  nwOld.close();
  const nwUp = northwind(nwEmptyFile, 0, "foo", "");
  sound(nwUp.db);
  expect(stepNames(nwUp.db)).toEqual(expect.arrayContaining(["northwind tables", "northwind seed"]));
  expect(nwUp.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n).toBe(0);
  expect(nwUp.db.query(`select name from category where id = 1`).get()).toEqual({ name: "Kept Category" });
  expect(nwUp.db.query(`select name from customer where id = 'ALFKI'`).get()).toEqual({ name: "Kept Customer" });
  // persisted 0.3.16 seal(...) default still creates valid tokens on upgraded store
  nwUp.db.run(`insert into customer (id, name) values ('NEWCO', 'New Co')`);
  const newCo = nwUp.db.query<{ token: string }, []>(`select token from customer where id = 'NEWCO'`).get()!;
  expect(nwUp.s.who(newCo.token)).toBe("customer/NEWCO");
  const nwUpHist = history(nwUp.db);
  nwUp.server.stop(true);
  nwUp.db.close();
  const nwUp2 = northwind(nwEmptyFile, 0, "foo", "");
  expect([history(nwUp2.db), nwUp2.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n]).toEqual([
    nwUpHist,
    0,
  ]);
  nwUp2.server.stop(true);
  nwUp2.db.close();

  // 4. Japan: fresh unencrypted (plain default on raw SQLite connection) + delete ALL decks & restart +
  //    fresh encrypted default + existing empty 0.3.16 store (0 decks, legacy seal() default) +
  //    existing populated store with edited starter row + failed fresh seed rollback and retry
  const jpFile = `${dir}/static-japan.sqlite`;
  const j1 = japan(jpFile, 0, "foo", "", folder(`${dir}/static-japan-files`));
  expect(stepNames(j1.db)).toEqual(expect.arrayContaining(["japan tables", "japan seed"]));
  expect(j1.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(3);
  j1.db.run(`delete from deck`);
  const jHist = history(j1.db);
  j1.server.stop(true);
  j1.db.close();
  // plain SQLite connection with NO catboat functions can insert using deck's default token
  const jpPlain = new Database(jpFile);
  jpPlain.run(`insert into deck (name) values ('Plain Deck')`);
  const plainDeckTok = jpPlain.query<{ token: string }, []>(`select token from deck where name = 'Plain Deck'`).get()!
    .token;
  expect(plainDeckTok).toMatch(/^[0-9a-f]{32}$/);
  jpPlain.run(`delete from deck`);
  jpPlain.close();
  const j2 = japan(jpFile, 0, "foo", "", folder(`${dir}/static-japan-files`));
  sound(j2.db);
  expect(history(j2.db)).toEqual(jHist);
  expect(j2.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(0);
  j2.server.stop(true);
  j2.db.close();

  // fresh encrypted Japan: persisted default encrypts tokens and resolves via s.who()
  const jpEncFile = `${dir}/static-japan-enc.sqlite`;
  const jEnc = japan(jpEncFile, 0, "foo", SECRET, folder(`${dir}/static-japan-enc-files`));
  jEnc.db.run(`insert into deck (name, maker) values ('Sealed Deck', 1)`);
  const encDeck = jEnc.db
    .query<{ id: number; token: string; plain: string }, []>(
      `select id, token, decrypt(token) plain from deck where name = 'Sealed Deck'`,
    )
    .get()!;
  expect(encDeck.token).toStartWith("sealed.");
  expect(jEnc.s.who(encDeck.plain)).toBe(`deck/${encDeck.id}`);
  jEnc.server.stop(true);
  jEnc.db.close();

  // existing 0.3.16 Japan with every deck deleted (0 decks) and legacy `seal(...)` default: never re-seeded
  const jpEmptyFile = `${dir}/static-japan-empty-0316.sqlite`;
  const jpOld = new Database(jpEmptyFile);
  jpOld.run(`
    create table deck (id integer primary key, name, place, day, summary, maker integer, token unique default (seal(lower(hex(randomblob(16))))));
    create table card (id integer primary key, deck integer not null references deck on delete cascade, name, mode not null default 'see', day, start, mins integer not null default 60, lat real, lng real, area, notes, photo, credit, url, file, opt integer not null default 0, done integer not null default 0);`);
  jpOld.close();
  const jpUp = japan(jpEmptyFile, 0, "foo", "", folder(`${dir}/static-japan-empty-files`));
  sound(jpUp.db);
  expect(stepNames(jpUp.db)).toEqual(expect.arrayContaining(["japan tables", "japan seed"]));
  expect(jpUp.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(0);
  // persisted 0.3.16 seal(...) default still creates usable tokens
  jpUp.db.run(`insert into deck (name, maker) values ('After Upgrade', 1)`);
  const afterDeck = jpUp.db.query<{ id: number; token: string }, []>(`select id, token from deck`).get()!;
  expect(jpUp.s.who(afterDeck.token)).toBe(`deck/${afterDeck.id}`);
  jpUp.db.run(`delete from deck`);
  const jpUpHist = history(jpUp.db);
  jpUp.server.stop(true);
  jpUp.db.close();
  const jpUp2 = japan(jpEmptyFile, 0, "foo", "", folder(`${dir}/static-japan-empty-files`));
  expect([history(jpUp2.db), jpUp2.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n]).toEqual([
    jpUpHist,
    0,
  ]);
  jpUp2.server.stop(true);
  jpUp2.db.close();

  // existing 0.3.16 Japan with an edited starter row: preserved untouched across upgrade and restart
  const jpEditedFile = `${dir}/static-japan-edited-0316.sqlite`;
  const jpEd = new Database(jpEditedFile);
  seals(jpEd, "");
  jpEd.run(`
    create table deck (id integer primary key, name, place, day, summary, maker integer, token unique default (seal(lower(hex(randomblob(16))))));
    create table card (id integer primary key, deck integer not null references deck on delete cascade, name, mode not null default 'see', day, start, mins integer not null default 60, lat real, lng real, area, notes, photo, credit, url, file, opt integer not null default 0, done integer not null default 0);
    insert into deck (id, name, place, maker) values (1, 'Edited Kyoto', 'Kyoto', 1);`);
  jpEd.close();
  const jpEdUp = japan(jpEditedFile, 0, "foo", "", folder(`${dir}/static-japan-edited-files`));
  expect(jpEdUp.db.query(`select id, name from deck order by id`).all()).toEqual([{ id: 1, name: "Edited Kyoto" }]);
  jpEdUp.server.stop(true);
  jpEdUp.db.close();

  // failed fresh seed rolls back completely and retries cleanly on the next start (even though tables already exist!)
  const jpRetryFile = `${dir}/static-japan-retry.sqlite`;
  const jpPre = new Database(jpRetryFile);
  // simulate a fresh store where "japan tables" already ran (without "japan seed" recorded) and a bad row blocks seed
  const jpTables = require("node:fs").readFileSync(
    new URL("../../examples/japan/japan.tables.sql", import.meta.url),
    "utf8",
  );
  forward(jpPre)("japan tables", jpTables.replace(/encrypt\(/g, "("));
  jpPre.run(`insert into deck (id, name) values (2, 'Blocker')`);
  jpPre.close();
  expect(() => japan(jpRetryFile, 0, "foo", "", folder(`${dir}/static-japan-retry-files`))).toThrow(
    "UNIQUE constraint failed",
  );
  // verify rollback left no partial seed and "japan seed" unrecorded, remove blocker, and restart -> seeds all 3 decks
  const jpCheck = new Database(jpRetryFile);
  expect(jpCheck.query(`select id, name from deck`).all()).toEqual([{ id: 2, name: "Blocker" }]);
  expect(stepNames(jpCheck)).not.toContain("japan seed");
  jpCheck.run(`delete from deck`);
  jpCheck.close();
  const jpRetried = japan(jpRetryFile, 0, "foo", "", folder(`${dir}/static-japan-retry-files`));
  sound(jpRetried.db);
  expect(stepNames(jpRetried.db)).toContain("japan seed");
  expect(jpRetried.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(3);
  jpRetried.server.stop(true);
  jpRetried.db.close();
});

test("Stage 6 retained-code upgrade sets aside un-carriable live/waiting code, ignores historical code, refuses fatal collisions before mutating, and splits waiting SQL + renames skill.sql cleanly (todo 288, reviews 046, 052 & 063)", async () => {
  // Helper: restore 0.3.16 store, mutate its assembly rows, verify start() fails BEFORE mutating anything
  // (bringing forward neither brought_forward, kept_file, nor assembly tables — review 063, findings 2 & 4).
  const expectRefused = (name: string, mutate: (db: Database) => void, want: string[]) => {
    const file = restore(name);
    const pre = new Database(file);
    mutate(pre);
    const beforeTables = pre
      .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' order by name`)
      .all()
      .map((r) => r.name);
    const beforeCode = pre.query(`select * from assembly_code order by assembly, name`).all();
    const beforeSteps = pre.query(`select * from brought_forward order by rowid`).all();
    const beforeSchema = pre
      .query<{ type: string; name: string; sql: string | null }, []>(
        `select type, name, sql from sqlite_master where type in ('table', 'view', 'trigger', 'index') order by type, name`,
      )
      .all();
    pre.close();
    const err = refused(() => start(file));
    expect(err).toBeDefined();
    for (const part of want) expect(err).toContain(part);
    const after = new Database(file, { readonly: true });
    const afterTables = after
      .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' order by name`)
      .all()
      .map((r) => r.name);
    expect(afterTables).toEqual(beforeTables);
    expect(after.query(`select * from brought_forward order by rowid`).all()).toEqual(beforeSteps);
    expect(
      after
        .query<{ type: string; name: string; sql: string | null }, []>(
          `select type, name, sql from sqlite_master where type in ('table', 'view', 'trigger', 'index') order by type, name`,
        )
        .all(),
    ).toEqual(beforeSchema);
    expect(has(after, "brought_forward")).toBe(true);
    expect(has(after, "catboat_forward")).toBe(false);
    expect(has(after, "catboat_assembly")).toBe(false);
    expect(has(after, "catboat_file")).toBe(false);
    expect(after.query(`select * from assembly_code order by assembly, name`).all()).toEqual(beforeCode);
    after.close();
    return file;
  };

  // Helper: restore 0.3.16 store, mutate, verify start() SUCCEEDS with data intact and set-aside waiting drafts
  const expectSetAside = async (
    name: string,
    mutate: (db: Database) => void,
    wantLive: string[],
    wantWaiting: Record<number, string[]>,
  ) => {
    const file = restore(name);
    const pre = new Database(file);
    mutate(pre);
    const noteCount = pre.query<{ n: number }, []>(`select count(*) n from note`).get()!.n;
    pre.close();
    const started = start(file);
    try {
      await settled(started.db);
      sound(started.db);
      expect(has(started.db, "catboat_assembly", "draft")).toBe(true);
      expect(started.db.query<{ n: number }, []>(`select count(*) n from note`).get()!.n).toBe(noteCount);
      if (wantLive.length) {
        expect(started.db.query(`select 1 from catboat_assembly_live`).all()).toEqual([]);
        const draft = started.db
          .query<{ id: number; tested: string; fails: number }, []>(
            `select id, tested, fails from catboat_assembly where approved is null and tested like 'Set aside%' and id > 4`,
          )
          .get();
        expect(draft?.fails).toBe(1);
        for (const part of wantLive) expect(draft!.tested).toContain(part);
      }
      for (const [id, parts] of Object.entries(wantWaiting)) {
        const w = started.db
          .query<{ tested: string; fails: number; draft: number }, [number]>(
            `select tested, fails, draft from catboat_assembly where id = ?`,
          )
          .get(Number(id));
        expect(w?.fails).toBe(1);
        for (const part of parts) expect(w!.tested).toContain(part);
      }
    } finally {
      started.stop();
    }
    return file;
  };

  // 1. Live code referencing retired 0.3.x link (token, who, label) AND waiting member_links.label -> starts on blank
  //    with live code preserved verbatim in a set-aside waiting draft (fails = 1) and waiting assembly 4 marked failed
  await expectSetAside(
    "retired-live-link",
    (db) => {
      db.run(`update assembly_code set code = 'create view link (token, who, label) as select token, who, label from member_links;'
        where assembly = 3 and name = 'notes.sql'`);
      db.run(`insert into assembly_code (assembly, name, code) values
        (4, 'm.sql', 'create view v_m as select label from member_links;')`);
    },
    ["assembly 3 (live) notes.sql: defines retired link (..., label)"],
    { 4: ["assembly 4 (waiting) m.sql: reads retired label from member_links"] },
  );

  // 2. Historical (already replaced) retired SQL is ignored and kept untouched as text (review 063, finding 3);
  //    waiting aliased member_links.label is set aside cleanly
  const histFile = await expectSetAside(
    "retired-historical",
    (db) => {
      db.run(`update assembly_code set code = 'create view "doc_skill" (who, doc, kind, key, fields) as select 1, ''skill'', ''a-word'', 1, json_object(''text'', (select count(*) from "member_link"));'
        where assembly = 1 and name = 'notes.sql'`);
      db.run(`insert into assembly_code (assembly, name, code) values
        (3, 'qlink.sql', 'create view if not exists main."link" ("token", "who", "label") as select token, who, agent from "member_links";'),
        (4, 'aliased.sql', 'create view v_aliased as select m."label" from main."member_links" m join "member_links" m2 on m.token = m2.token;')`);
    },
    [],
    { 4: ["assembly 4 (waiting) aliased.sql: reads retired label from member_links"] },
  );
  const histCheck = new Database(histFile, { readonly: true });
  expect(
    histCheck
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 1 and name = 'notes.sql'`)
      .get()!.code,
  ).toContain("doc_skill");
  histCheck.close();

  // 3. Fatal structural conflicts (.html/.md leftovers and skill.sql/instructions.sql collisions) refuse BEFORE
  //    mutating the store (neither brought_forward nor kept_file nor assembly is touched — review 063, finding 2).
  expectRefused(
    "filename-collision",
    (db) => {
      db.run(`insert into assembly_code (assembly, name, code) values
        (1, 'old.html', '<p>old</p>'),
        (4, 'skill.sql', 'create view v_s as select 1;'), (4, 'instructions.sql', 'create view v_i as select 1;'),
        (3, 'skill.sql', '-- s'), (3, 'instructions.sql', '-- i');
        insert into assembly_live (name, assembly, since) values ('skill.sql', 3, 6), ('instructions.sql', 3, 7);`);
    },
    [
      "assembly 1 (historical) old.html: pre-0.2.0 .html/.md leftover",
      "assembly 4: collides on rename skill.sql -> instructions.sql",
      "live code: collides on rename skill.sql -> instructions.sql",
    ],
  );

  // Also verify blank() calls preflightRetainedUpgrade before fileTables() (so kept_file stays untouched too)
  const blankCollide = restore("blank-collision");
  const bcPre = new Database(blankCollide);
  bcPre.run(`insert into assembly_code (assembly, name, code) values (3, 'skill.sql', '-- s'), (3, 'instructions.sql', '-- i');
    insert into assembly_live (name, assembly, since) values ('skill.sql', 3, 6), ('instructions.sql', 3, 7);`);
  bcPre.close();
  expect(() => blank(blankCollide, { root: "foo", store: folder(`${dir}/files`), port: 0 })).toThrow(
    "live code: collides on rename skill.sql -> instructions.sql",
  );
  const bcCheck = new Database(blankCollide, { readonly: true });
  expect(has(bcCheck, "brought_forward")).toBe(true);
  expect(has(bcCheck, "catboat_file")).toBe(false);
  expect(has(bcCheck, "catboat_forward")).toBe(false);
  bcCheck.close();

  // 4. Waiting pre-0.4 *.migration.sql and split collision (tags.sql + tags.step.sql) are set aside cleanly;
  //    historical *.migration.sql is ignored (review 063, findings 1 & 3)
  await expectSetAside(
    "split-collision",
    (db) => {
      db.run(`insert into assembly_code (assembly, name, code) values
        (1, 'old.migration.sql', 'create view v_old as select 1;'),
        (4, 'foo.step.sql', 'select 1;'), (4, 'foo.migration.sql', 'select 2;'),
        (4, 'tags.step.sql', 'select 1;')`);
    },
    [],
    {
      4: [
        "assembly 4 (waiting) foo.migration.sql: pre-0.4.0 store already has a .migration.sql file",
        "assembly 4 (waiting) tags.sql: cannot split tables into tags.migration.sql",
      ],
    },
  );

  // 5. Unclassified DDL (create table without if not exists, top-level insert), unclosed comment, and missing live table
  //    all start cleanly with exact reasons recorded in set-aside waiting drafts
  await expectSetAside(
    "unclassified-ddl",
    (db) => {
      db.run(`update assembly_code set code = 'create table raw_t (x); insert into note (text) values (''x'');'
        where assembly = 4 and name = 'tags.sql'`);
      db.run(`update assembly_code set code = 'create table if not exists ghost (x);'
        where assembly = 3 and name = 'notes.sql'`);
      db.run(
        `insert into assembly_code (assembly, name, code) values (4, 'open.sql', 'create view v as select 1; /*')`,
      );
    },
    ["assembly 3 (live) notes.sql: declares table ghost not present in the store"],
    {
      4: [
        "assembly 4 (waiting) tags.sql: contains `create table` that cannot be split automatically",
        "assembly 4 (waiting) tags.sql: contains `insert` that cannot be split automatically",
        "assembly 4 (waiting) open.sql: a comment `/*` is never closed by `*/`",
      ],
    },
  );

  // 6. Clean upgrade of waiting assembly with BOTH tables + unique index + views, skill.sql & places rename, approved table-only SQL
  const okFile = restore("retained-clean");
  const pre = new Database(okFile);
  pre.run(`
    update assembly_code set code =
      'create table if not exists tag (note integer references note on delete cascade, word text);' || char(10) ||
      'create unique index if not exists tag_unique on tag (note, word);' || char(10) ||
      'create view doc_tags (who, doc, kind, key, fields) as select a.who, ''tags'', ''a-tag'', t.rowid, json_object(''word'', t.word) from asks a, tag t;'
      where assembly = 4 and name = 'tags.sql';
    insert into assembly_code (assembly, name, code) values
      (3, 'skill.sql', '-- helper comments'),
      (3, 'only-table.sql', 'create table if not exists note (id integer primary key, text, by, file);');
    insert into assembly_live (name, assembly, since) values ('skill.sql', 3, 6), ('only-table.sql', 3, 7);
    update assembly set places = '["skill.sql","done.step.sql","notes.sql"]' where id = 3;
  `);
  pre.close();
  const up = start(okFile);
  try {
    await settled(up.db);
    sound(up.db);
    // Waiting assembly 4 split into both tags.migration.sql AND tags.sql, and passed automatic re-trial
    const a4 = up.db
      .query<{ name: string; code: string }, []>(
        `select name, code from catboat_assembly_code where assembly = 4 order by name`,
      )
      .all();
    expect(a4.map((r) => r.name)).toEqual(["a-note.js", "tags.migration.sql", "tags.sql"]);
    expect(a4.find((r) => r.name === "tags.migration.sql")!.code).toContain("create table if not exists tag");
    expect(a4.find((r) => r.name === "tags.migration.sql")!.code).toContain(
      "create unique index if not exists tag_unique",
    );
    expect(a4.find((r) => r.name === "tags.sql")!.code).toContain("create view doc_tags");
    expect(a4.find((r) => r.name === "tags.sql")!.code).not.toContain("create table");
    // skill.sql -> instructions.sql in live, code, and places; done.step.sql -> done.migration.sql in places
    expect(
      up.db.query(`select name from catboat_assembly_live where name in ('skill.sql', 'instructions.sql')`).all(),
    ).toEqual([{ name: "instructions.sql" }]);
    expect(up.db.query(`select places from catboat_assembly where id = 3`).get()).toEqual({
      places: '["instructions.sql","done.migration.sql","notes.sql"]',
    });
    expect(
      up.db.query(`select code from catboat_assembly_code where assembly = 3 and name = 'only-table.sql'`).get(),
    ).toEqual({ code: "-- tables already created" });
  } finally {
    up.stop();
  }

  // 7. Waiting DDL-only file whose name is currently live keeps `name = ''` so approving removes old live views/triggers
  // AND reverting restores them (review 054, finding 1); plus behind waiting draft with pre-existing `assembly_seen`
  // gets draft bumped and `seen` cleared so stale approval / preview evidence is refused (review 054, finding 3).
  const liveReplaceFile = restore("retained-live-replace");
  const pre2 = new Database(liveReplaceFile);
  pre2.run(`
    insert into assembly_code (assembly, name, code) values
      (3, 'extra.sql', 'create view doc_extra (who, doc, kind, key, fields) as select a.who, ''extra'', ''an-extra'', 1, json_object(''v'', 1) from asks a;');
    insert into assembly_live (name, assembly, since) values ('extra.sql', 3, 6);
    insert into assembly_code (assembly, name, code) values
      (4, 'extra.sql', 'create table if not exists extra_tbl (id integer primary key);');
    update assembly set against = 2, version = 1, tried = 'It runs' where id = 4;
    create table if not exists assembly_seen (assembly integer not null, member integer not null, version integer not null, turn integer not null, primary key (assembly, member));
    insert or replace into assembly_seen (assembly, member, version, turn) values (4, 1, 1, 3);
  `);
  pre2.close();
  const rep = start(liveReplaceFile);
  try {
    await settled(rep.db);
    sound(rep.db);
    // extra.sql kept as '' (removal) alongside extra.migration.sql, draft bumped to 2, and assembly_seen cleared
    expect(
      rep.db
        .query<{ name: string; code: string }, []>(
          `select name, code from catboat_assembly_code where assembly = 4 and name glob 'extra*' order by name`,
        )
        .all(),
    ).toEqual([
      { name: "extra.migration.sql", code: "create table if not exists extra_tbl (id integer primary key);" },
      { name: "extra.sql", code: "" },
    ]);
    expect(rep.db.query(`select draft from catboat_assembly where id = 4`).get()).toEqual({ draft: 2 });
    expect(rep.db.query(`select count(*) n from catboat_assembly_seen where assembly = 4`).get()).toEqual({ n: 0 });
    // old { draft: 1, version: 3 } refused as changed, and { draft: 2, version: 3 } refused until freshly previewed!
    expect(
      refused(() =>
        rep.s.write(1, {
          doc: "assemblies",
          kind: "an-assembly",
          key: 4,
          fields: { approve: { draft: 1, version: 3 } },
        }),
      ),
    ).toBe("it has been written again since: look at it again");
    expect(
      refused(() =>
        rep.s.write(1, {
          doc: "assemblies",
          kind: "an-assembly",
          key: 4,
          fields: { approve: { draft: 2, version: 3 } },
        }),
      ),
    ).toBe("the app has changed since it was written: try it on the app as it is, then approve it");
    // preview assembly 4 on draft 2, then approve -> extra_tbl exists AND old live doc_extra view is GONE!
    const sent: Record<string, any>[] = [];
    const ws = {
      data: { link: "foo", who: 1, docs: [] },
      send: (text: string) => sent.push(JSON.parse(text)),
      subscribe() {},
      unsubscribe() {},
    } as unknown as Parameters<typeof rep.s.websocket.message>[0];
    rep.s.websocket.message(ws, JSON.stringify({ try: 4, open: "notes" }));
    rep.s.websocket.message(ws, JSON.stringify({ try: 4, shut: 1 }));
    rep.s.write(1, { doc: "assemblies", kind: "an-assembly", key: 4, fields: { approve: { draft: 2, version: 3 } } });
    expect(has(rep.db, "extra_tbl")).toBe(true);
    expect(rep.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_extra'`).get()).toBeNull();
    expect(rep.db.query(`select 1 from catboat_assembly_live where name = 'extra.sql'`).get()).toBeNull();
    // revert assembly 4 -> old live extra.sql (doc_extra) is restored!
    rep.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(rep.db);
    const rev = rep.s.read(1, "assemblies").at(-1)!;
    rep.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: rev.key as number,
      fields: { approve: { draft: rev.fields!.draft, version: 4 } },
    });
    expect(rep.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_extra'`).get()).not.toBeNull();
    await settled(rep.db);
  } finally {
    rep.stop();
  }
});

test("Stage 8 / review 055 finding 1 (todo 288) & review 063: retained 0.3.16 Notes JS/CSS carries forward live, and un-carriable pre-0.4 JS/CSS is set aside cleanly", async () => {
  // 1. Un-carriable pre-0.4 JS/CSS patterns on waiting assembly 4 are set aside verbatim (fails = 1, reason in tested)
  //    without blocking startup or losing any row.
  const refusals: [string, string, string][] = [
    ["a-note.js", `import { define } from "lightsail/thing";`, "lightsail"],
    ["notes.css", `lightsail-doc { display: block; }`, "lightsail"],
    ["a-note.js", `const n = this.names();`, "Thing.names()"],
    ["a-note.js", `const n = this.named("x");`, "Thing.names()"],
    ["a-note.js", `import { route } from "catboat/route"; route({ "/a": () => {} }, "/a");`, "positional route()"],
    ["a-note.js", `import { route } from "catboat/route"; route(places, "/a");`, "positional route()"],
    ["a-note.js", `this.edits(el, fn);`, "positional Thing.edits()"],
    // review 056 finding 3: ambiguous CSS selector, DOM querySelector, and non-this attribute read set aside
    ["notes.css", `[done] { opacity: 0.5; }`, "ambiguous CSS attribute selector [done]"],
    ["a-note.js", `document.querySelector("a-note[done]");`, "reads field [done] in DOM selector"],
    ["a-note.js", `otherEl.hasAttribute("done");`, `reads field "done" on non-this element`],
    // review 056 finding 4: carried module failing syntax validation set aside verbatim
    ["a-note.js", `import { typed } from "catboat/thing";\nfunction bad( {`, "failed syntax validation"],
  ];
  for (const [idx, [name, code, expected]] of refusals.entries()) {
    const f = restore(`refuse-${idx}`);
    const pre = new Database(f);
    pre.run(`update assembly_code set code = ? where assembly = 4 and name = ?`, [code, name]);
    if (!pre.query(`select changes() n`).get() || pre.query<{ n: number }, []>(`select changes() n`).get()!.n === 0)
      pre.run(`insert into assembly_code (assembly, name, code) values (4, ?, ?)`, [name, code]);
    pre.close();
    const s = start(f);
    try {
      await settled(s.db);
      sound(s.db);
      const a4 = s.db
        .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 4`)
        .get()!;
      expect(a4.fails).toBe(1);
      expect(a4.tested).toContain(expected);
      expect(
        s.db
          .query<{ code: string }, [string]>(`select code from catboat_assembly_code where assembly = 4 and name = ?`)
          .get(name)!.code,
      ).toBe(code);
    } finally {
      s.stop();
    }
  }

  // 2. Upgraded 0.3.16 Notes store runs live on a real blank() server: carried typed() shim, carried catboat.define,
  //    carried getAttribute/hasAttribute -> data-*, carried notes.css a-note[data-done], and revert to assembly 1!
  const file = restore("notes-live");
  const srv = blank(file, { root: "foo", store: folder(`${dir}/files`), port: 0 });
  const base = `http://localhost:${srv.server.port}`;
  try {
    await settled(srv.db);
    // Verify carried notes.css uses [data-done] and carried home-page.js shims typed() + imports catboat
    const css = srv.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 3 and name = 'notes.css'`)
      .get()!.code;
    const home = srv.db
      .query<{ code: string }, []>(
        `select code from catboat_assembly_code where assembly = 1 and name = 'home-page.js'`,
      )
      .get()!.code;
    expect(css).toContain("a-note[data-done]::part(text)");
    expect(home).toContain("function typed(");
    expect(home).toContain("const catboat = { ..._ct");
    expect(home).not.toContain(`import { typed }`);

    // Open live page in happy-dom via blank()'s HTML and native ES module routes
    const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
    browser.link = "foo";
    enter(`${base}/`);
    try {
      const { resetCode } = await import("catboat/code");
      resetCode();
      document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
      await import("../../examples/blank/page.ts");
      await until(() => document.querySelectorAll("a-note").length === 2, "two 0.3.16 notes rendered");
      const texts = () => [...document.querySelectorAll("a-note")].map((el) => part(el, "text").textContent);
      expect(texts()).toEqual(["Shopping", "Sam's note"]);
      // Existing note 1 has file, note 2 is done
      const [n1, n2] = [...document.querySelectorAll("a-note")];
      expect([part(n1, "file").hidden, part(n1, "done").getAttribute("aria-pressed")]).toEqual([false, "false"]);
      expect([part(n2, "file").hidden, part(n2, "done").getAttribute("aria-pressed")]).toEqual([true, "true"]);

      // Add a 3rd note using carried typed() shim on #new-note (pressing Enter)
      const input = document.getElementById("new-note") as HTMLInputElement;
      input.value = "Carried forward";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await until(() => document.querySelectorAll("a-note").length === 3, "third note added via typed() shim");
      expect(texts()).toEqual(["Shopping", "Sam's note", "Carried forward"]);

      // Toggle done on the 3rd note via carried hasAttribute("data-done")
      const n3 = document.querySelectorAll("a-note")[2]!;
      expect(part(n3, "done").getAttribute("aria-pressed")).toBe("false");
      part(n3, "done").click();
      await until(() => part(n3, "done").getAttribute("aria-pressed") === "true", "third note marked done");
      expect(n3.hasAttribute("data-done")).toBe(true);
    } finally {
      await leave();
    }

    // Revert assembly 3 -> assembly 1's carried a-note.js renders all 3 notes without error
    srv.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(srv.db);
    const rev = srv.s.read(1, "assemblies").at(-1)!;
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: rev.key as number,
      fields: { approve: { draft: rev.fields!.draft, version: 3 } },
    });
    await settled(srv.db);
    const revNoteJs = srv.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 5 and name = 'a-note.js'`)
      .get()!.code;
    expect(revNoteJs).toContain(`getAttribute("data-text")`);
    expect(revNoteJs).toContain(`getAttribute("data-file")`);
  } finally {
    srv.server.stop(true);
    srv.db.close();
  }

  // 3. Review 056 findings 3 & 4 edge cases: native HTML attrs preserved, spaced custom selectors rewritten,
  //    historical-only fields scoped to their own assembly, aliased `typed as enter` & existing `catboat` binding
  //    preserved, options `route({ home, places })` accepted, and comments mentioning `lightsail` ignored.
  const edgeFile = restore("carry-edges");
  const preEdge = new Database(edgeFile);
  preEdge.run(
    `insert into assembly_code (assembly, name, code) values
     (1, 'hist.sql', 'create view doc_hist as select 1, ''hist'', ''a-hist'', 1, json_object(''legacy_only'', 1, ''disabled'', 1);'),
     (4, 'edge.css', '/* formerly lightsail */\nbutton[disabled] { opacity: 0.4; }\na-note[done = "1"]::part(text) { color: gray; }\n:host([done]) { display: block; }'),
     (4, 'edge.js', '// migrated from lightsail\nimport * as catboat from "catboat/thing";\nimport { typed as enter } from "catboat/thing";\nimport { route } from "catboat/route";\nroute({ home: "/a", places: { "/a": () => {} } });\nfunction f(btn) { return [btn.hasAttribute("disabled"), btn.hasAttribute("legacy_only"), enter, catboat]; }');`,
  );
  preEdge.close();
  const edge = start(edgeFile);
  try {
    await settled(edge.db);
    const edgeCss = edge.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 4 and name = 'edge.css'`)
      .get()!.code;
    const edgeJs = edge.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 4 and name = 'edge.js'`)
      .get()!.code;
    expect(edgeCss).toContain("button[disabled]");
    expect(edgeCss).toContain('a-note[data-done = "1"]::part(text)');
    expect(edgeCss).toContain(":host([data-done])");
    expect(edgeJs).toContain("function enter(");
    expect(edgeJs).not.toContain("const catboat =");
    expect(edgeJs).toContain('btn.hasAttribute("disabled")');
    expect(edgeJs).toContain('btn.hasAttribute("legacy_only")');
  } finally {
    edge.stop();
  }
});

test("review 063: live set-aside omits already-ran .step.sql, carries clean siblings, keeps reasons in says, and approves cleanly after fixing", async () => {
  const file = restore("review-063-e2e");
  const pre = new Database(file);
  const notesBefore = pre.query<{ n: number }, []>(`select count(*) n from note`).get()!.n;
  pre.run(`
    insert into assembly_code (assembly, name, code) values
      (3, 'seed.step.sql', 'insert into note (text, by) values (''seeded once'', 1);'),
      (3, 'bad.js', 'import { Thing, define } from "catboat/thing"; export class X extends Thing { constructor() { super(); this.edits(this, () => {}); } } define("x-bad", X);');
    insert into assembly_live (name, assembly, since) values ('seed.step.sql', 3, 6), ('bad.js', 3, 7);
  `);
  pre.close();

  const srv = blank(file, { root: "foo", store: folder(`${dir}/files`), port: 0 });
  try {
    await settled(srv.db);
    // All existing rows preserved; server starts cleanly on blank with live set cleared
    expect(srv.db.query<{ n: number }, []>(`select count(*) n from note`).get()!.n).toBe(notesBefore);
    expect(srv.db.query(`select 1 from catboat_assembly_live`).all()).toEqual([]);

    const draft = srv.db
      .query<{ id: number; says: string; tested: string; fails: number }, []>(
        `select id, says, tested, fails from catboat_assembly where approved is null and id > 4`,
      )
      .get()!;
    expect(draft.fails).toBe(1);
    expect(draft.says).toContain("positional Thing.edits()");
    expect(draft.tested).toContain("positional Thing.edits()");

    const files = new Map(
      srv.db
        .query<{ name: string; code: string }, [number]>(
          `select name, code from catboat_assembly_code where assembly = ?`,
        )
        .all(draft.id)
        .map((r) => [r.name, r.code]),
    );
    // Already-ran .step.sql omitted; clean sibling DDL and CSS already carried into the draft
    expect(files.has("seed.step.sql")).toBe(false);
    expect(files.has("seed.migration.sql")).toBe(false);
    expect(files.get("notes.sql")).not.toContain("create table");
    expect(files.get("notes.css")).toContain("a-note[data-done]");
    expect(files.get("bad.js")).toContain("this.edits(this,");

    // Rewrite only the flagged file; reasons remain in `says` even after trial overwrites `tested`
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: draft.id,
      fields: {
        code: {
          "bad.js": `import { Thing, define } from "catboat/thing"; export class X extends Thing {} define("x-bad", X);`,
        },
      },
    });
    await settled(srv.db);
    const ready = srv.db
      .query<{ draft: number; version: number; says: string; fails: number; tested: string }, [number]>(
        `select draft, (select coalesce(max(version), 0) from catboat_assembly) version, says, fails, tested from catboat_assembly where id = ?`,
      )
      .get(draft.id)!;
    expect(ready.fails).toBe(0);
    expect(ready.says).toContain("positional Thing.edits()");

    // Approve: step does NOT re-run (no duplicate 'seeded once' row), doc_notes and bad.js are live
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: draft.id,
      fields: { approve: { draft: ready.draft, version: ready.version } },
    });
    await settled(srv.db);
    expect(srv.db.query<{ n: number }, []>(`select count(*) n from note`).get()!.n).toBe(notesBefore);
    expect(srv.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_notes'`).get()).not.toBeNull();
    expect(srv.db.query(`select 1 from catboat_assembly_live where name = 'bad.js'`).get()).not.toBeNull();
  } finally {
    srv.server.stop(true);
    srv.db.close();
  }

  // Also works if `upgradeRetained` is called on a store without a `member` table (owner = null)
  const { upgradeRetained } = await import("../../src/assembly-sql.ts");
  const bare = new Database(":memory:");
  bare.run(
    `create table catboat_assembly (id integer primary key autoincrement, says, by, via, at, version integer not null default 1, tried, approved, approver, turn, against, fails, places);
     create table catboat_assembly_code (assembly integer, name, code, since);
     create table catboat_assembly_live (name primary key, assembly, since);
     create table catboat_assembly_seen (assembly integer, member integer, version integer, turn integer);
     create table catboat_forward (name text primary key, at text not null default current_timestamp);
     insert into catboat_assembly (id, says, by, version, approved, turn) values (1, 'old', 1, 1, '2026-01-01', 1);
     insert into catboat_assembly_code (assembly, name, code) values (1, 'bad.js', 'this.edits(this, () => {});');
     insert into catboat_assembly_live (name, assembly, since) values ('bad.js', 1, 1);`,
  );
  upgradeRetained(bare);
  expect(
    bare.query<{ by: number | null; fails: number }, []>(`select by, fails from catboat_assembly where id = 2`).get(),
  ).toEqual({ by: null, fails: 1 });
  bare.close();
});
