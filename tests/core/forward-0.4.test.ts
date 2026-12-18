// Bringing a store forward to 0.4.0, held as strictly as Linux holds it (`legacy_alter_table = off`): review 046's
// findings 3 and 14, and its minimum migration acceptance tests. A store is started fresh; as 0.3.16 left it
// (`before/store-0.3.16.sql`); the same with its links sealed (LINK_KEY); and without the trail and files, then with
// them. Each is started again. After every start the store is whole, no row points at one that isn't there, every
// view reads, no step is run or recorded twice, and each caller (the owner, a member, an agent member, an agent of
// each, a link past its end, and nobody) reads, writes and is refused as before. The stages of 0.4.0 that change
// the store add what they change here.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Who } from "catboat";
import { app, database } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { door } from "catboat/door";
import { files, folder, paths } from "catboat/files";
import { forward, has } from "catboat/forward";
import { seals } from "catboat/seal";
import { trail } from "catboat/trail";

const dir = mkdtempSync(`${tmpdir()}/catboat-forward-0.4-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const DUMP = await Bun.file(new URL("before/store-0.3.16.sql", import.meta.url)).text();
/** The file a note holds in the store from before, and its bytes, kept where blank keeps them. */
const FILE = "b9d1f6402d74f2f000a8ef3e74864b0740ca4a3d5d963704a17e4fc644c69929.txt";
await Bun.write(`${dir}/files/${FILE}`, "milk\neggs\n");
const SECRET = "the secret this test's links are sealed with";

/** The store from before, as a file of its own: its links sealed, where a secret is said, as LINK_KEY sealed them. */
function restore(name: string, secret?: string) {
  const file = `${dir}/${name}.sqlite`;
  const db = new Database(file);
  db.run(DUMP);
  if (secret) {
    seals(db, secret);
    db.run(`update member_link set token = seal(token)`);
  }
  db.close();
  return file;
}

/** A start, as blank's (`examples/blank/server.ts`), with what is optional said: the trail (`audited`) and files
 * (`kept`). */
function start(file: string, { secret = "", audited = true, kept = true } = {}) {
  const db = database(file);
  const a = assemblies(db, `create view approvers (member) as select 1;`);
  const t = audited ? trail(db, a.sql, { keep: { rows: 1000, days: 90 } }) : null;
  forward(db)("lists' SQL is a change of its own", () => {});
  const { s, remake } = app(db, t ? t.sql : a.sql, { root: "foo", secret, signIn: undefined });
  const tries = a.serve(s, remake);
  t?.serve(s);
  const routes = { ...s.routes, ...tries, "/mcp/:link": door(s, a.words, paths(s)) };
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

/** The steps a store has had, and when: a start runs none twice, and records none again. */
const history = (db: Database) => db.query(`select step, at from brought_forward order by step`).all();
/** What the store holds that a start mustn't change. A member's own link is made anew at each start (the root's,
 * from ROOT_TOKEN), so its row's number isn't kept; an agent's link's is its who. A table the store hasn't is none. */
const held = (db: Database) => {
  const all = (sql: string) => (has(db, /from (\w+)/.exec(sql)![1]!) ? db.query(sql).all() : []);
  return {
    members: all(`select * from member order by id`),
    links: all(`select iif(label is null, null, id) id, token, who, label, until from member_link order by who, label`),
    accounts: all(`select * from member_account`),
    sessions: all(`select * from member_session`),
    assemblies: all(`select id, says, by, via, at, version, tried, fails, approved, approver, turn, against, places
      from assembly order by id`),
    code: all(`select * from assembly_code order by assembly, name`),
    live: all(`select * from assembly_live order by name`),
    notes: all(`select * from note order by id`),
    trail: all(`select * from trail_entry order by id`),
    files: all(`select name, who, size, at from kept_file order by name`),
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
  for (let i = 0; i < 400 && db.query(`select 1 from assembly where tried is null and approved is null`).get(); i++)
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

/** Reads, writes and deletes by each caller, through the app's own triggers, and what each is refused. */
async function walk({ s, db, at }: Started, kept = true) {
  const texts = (who: Who) => s.read(who, "notes").map((t) => t.fields!.text);
  for (const who of [1, 2, 3, "agent/2", "agent/5"]) expect(texts(who).slice(0, 2)).toEqual(["Shopping", "Sam's note"]);
  const before = db.query<{ n: number }, []>(`select max(id) n from note`).get()!.n;
  s.write(1, note(null, { text: "Root's" }));
  s.write("agent/5", note(null, { text: "Helper's, as Sam" }));
  s.write(3, note(null, { text: "Scout's" }));
  expect(db.query(`select text, by from note where id > ? order by id`).all(before)).toEqual([
    { text: "Root's", by: 1 },
    { text: "Helper's, as Sam", by: 2 },
    { text: "Scout's", by: 3 },
  ]);
  // Sam takes away no note of Root's; Root's agent may, as Root
  expect(refused(() => s.write(2, note(before + 1, null)))).toBe("only who wrote a note takes it away");
  s.write("agent/2", note(before + 1, null));
  s.write(2, note(2, { done: 0 }));
  expect(db.query(`select done from note where id = 2`).get()).toEqual({ done: 0 });
  // who's in: an agent invites nobody, and Sam removes nobody she didn't invite
  expect(refused(() => s.write("agent/2", { doc: "members", kind: "a-member", fields: { name: "Eve" } }))).toBe(
    "an agent doesn't invite",
  );
  expect(refused(() => s.write(2, { doc: "members", kind: "a-member", key: 1, fields: null }))).toBe(
    "you remove only those you invited",
  );
  // the door is shut to a link past its end and to one never given
  for (const link of ["old-0316", "nobody"]) {
    const res = await fetch(`${at}/mcp/${link}`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  }
  if (!kept) return;
  // the file a note held before is let out, its bytes as they were, through the doc that holds it, and to nobody else
  const file = (cookie?: string) =>
    fetch(`${at}/file/${FILE}?doc=notes`, { headers: cookie ? { cookie: `link=${cookie}` } : {} });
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
    // nothing it held is lost or changed, and every step it had is kept, as it was
    expect(held(first.db)).toEqual(was.held);
    expect(history(first.db)).toEqual(expect.arrayContaining(was.history));
    callers(first);
    await walk(first);
    expect(db(first, `select count(*) n from trail_entry`)).toBeGreaterThan(was.held.trail.length);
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
  } finally {
    second.stop();
  }
});

/** One number, asked of a started store. */
const db = ({ db }: Started, sql: string) => db.query<{ n: number }, []>(sql).get()!.n;

test("its assemblies from before: the one waiting waits, and a take-back reaches what was replaced", async () => {
  const file = restore("assemblies");
  const started = start(file);
  const { s } = started;
  try {
    const assembly = (id: number) => s.read(1, "assemblies").find((t) => t.key === id)!.fields!;
    expect(started.db.query(`select approved, against, turn from assembly where id = 4`).get()).toEqual({
      approved: null,
      against: 3,
      turn: null,
    });
    const live = () => started.db.query(`select name, assembly, since from assembly_live order by since`).all();
    expect(live()).toEqual([
      { name: "a-note.js", assembly: 3, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "notes.sql", assembly: 3, since: 3 },
      { name: "notes.css", assembly: 3, since: 5 },
    ]);
    // taken back, 3's names are 1's again, each where it stood, and its style goes; its step's column stays
    s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { undo: 1 } });
    await settled(started.db);
    expect(started.db.query(`select tried is not null tried, fails from assembly where id = 5`).get()).toEqual({
      tried: 1,
      fails: null,
    });
    s.write(1, { doc: "assemblies", kind: "an-assembly", key: 5, fields: { approved: assembly(5).version, seen: 3 } });
    expect(live()).toEqual([
      { name: "a-note.js", assembly: 5, since: 1 },
      { name: "home-page.js", assembly: 1, since: 2 },
      { name: "notes.sql", assembly: 5, since: 3 },
    ]);
    const code = (name: string) =>
      started.db
        .query(`select code from assembly_code where name = ? and assembly in (1, 5) order by assembly`)
        .all(name);
    for (const name of ["a-note.js", "notes.sql"]) expect(new Set(code(name).map((c: any) => c.code)).size).toBe(1);
    expect(s.read(2, "notes").map((t) => t.fields)).toEqual([
      expect.objectContaining({ text: "Shopping", file: `file:${FILE}` }),
      { text: "Sam's note", file: null, mine: 1 },
    ]);
    // the one waiting was written on the app before: approving it asks for a try on the app as it is
    expect(
      refused(() => s.write(1, { doc: "assemblies", kind: "an-assembly", key: 4, fields: { approved: 1, seen: 4 } })),
    ).toBe("the app has changed since it was written: try it on the app as it is, then approve it");
    await settled(started.db);
    sound(started.db);
  } finally {
    started.stop();
  }
});

test("a member removed takes their account, sessions and links, and their notes are nobody's", () => {
  const started = start(restore("removed"));
  try {
    started.s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
    const n = (sql: string) => db(started, sql);
    expect([
      n(`select count(*) n from member_account where member = 2`),
      n(`select count(*) n from member_session where member = 2`),
      n(`select count(*) n from member_link where who = 2`),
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
    expect(db(first, `select count(*) n from member_link where token not like 'sealed.%'`)).toBe(0);
    callers(first);
    const sam = first.s.read(1, "members").find((t) => t.key === 2)!.fields!;
    expect(sam.path).toBe("/in/sam-0316");
    const kept = first.db
      .query<{ token: string }, []>(`select token from member_link where who = 2 and label is null`)
      .get()!;
    expect(first.s.who(kept.token)).toBeNull();
    await walk(first);
  } finally {
    first.stop();
  }
  expect(() => start(file, { secret: "another secret" })).toThrow("LINK_KEY isn't the secret");
  const again = start(file, { secret: SECRET });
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
  } finally {
    bare.stop();
  }
  const full = start(file);
  try {
    sound(full.db);
    expect(held(full.db).files).toEqual(was.held.files);
    await walk(full);
    expect(db(full, `select count(*) n from trail_entry`)).toBeGreaterThan(was.held.trail.length);
  } finally {
    full.stop();
  }
});

test("a fresh store has every step at its start, runs none, and starts again the same", () => {
  const file = `${dir}/fresh.sqlite`;
  const first = start(file);
  let then: ReturnType<typeof raw>;
  try {
    sound(first.db);
    // every step 0.3.16 had of the library and blank, recorded as had, and the app's own (an assembly's) none
    const steps = history(first.db).map((h: any) => h.step);
    const before = raw(restore("steps")).history.map((h: any) => h.step);
    expect(steps).toEqual(before.filter((step) => !step.startsWith("assembly ")));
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
    expect([made("trail_entry"), made("kept_file")]).toEqual([0, 0]);
    steps = history(bare.db);
  } finally {
    bare.stop();
  }
  for (const n of [1, 2]) {
    const full = start(file);
    try {
      sound(full.db);
      const has = (name: string) => db(full, `select count(*) n from sqlite_master where name = '${name}'`);
      expect([has("trail_entry"), has("kept_file")]).toEqual([1, 1]);
      const now = history(full.db);
      expect(now).toEqual(expect.arrayContaining(steps));
      if (n === 1) steps = now;
      else expect(now).toEqual(steps);
    } finally {
      full.stop();
    }
  }
});
