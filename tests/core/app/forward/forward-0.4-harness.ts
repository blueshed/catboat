// Shared 0.3.16 -> 0.4.x upgrade test helpers (excluded from coverage under `tests/**`).
import { Database } from "bun:sqlite";
import { afterAll, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Who } from "catboat";
import { app, database } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { folder } from "catboat/files";
import { has } from "catboat/migrations";
import { seals } from "catboat/seal";
import type { SignIn } from "catboat/sign-in";

import { quote } from "../../../../src/store/sqlite/sql.ts";
import { until } from "../../../until.ts";

export const DUMP = await Bun.file(new URL("../../../before/store-0.3.16.sql", import.meta.url)).text();
/** The file a note holds in the store from before, and its bytes, kept where blank keeps them. */
export const FILE = "b9d1f6402d74f2f000a8ef3e74864b0740ca4a3d5d963704a17e4fc644c69929.txt";
export const SECRET = "the secret this test's links are sealed with";

/** The same store, as 0.3.16 kept one that was told a secret from its first start. */
export const SEALED = DUMP.replaceAll("(lower(hex(randomblob(16))))", "seal(lower(hex(randomblob(16))))")
  .replaceAll("((new.token))", "seal(unseal(new.token))")
  .replaceAll("(l.token)", "unseal(l.token)");

/** The store is sound: as strict as Linux, whole, no row pointing nowhere, and every view reads. */
export function sound(db: Database) {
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

/** The steps a store has had, and when, as it keeps them: 0.3.16 in `brought_forward`, and now `catboat_forward`. */
export const history = (db: Database) =>
  has(db, "catboat_forward")
    ? db.query(`select name, at from catboat_forward order by name`).all()
    : has(db, "brought_forward")
      ? db.query(`select step name, at from brought_forward order by name`).all()
      : [];

/** What the store holds that a start mustn't change. */
export const held = (db: Database) => {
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
    ? all(`select token, member, made from catboat_session`)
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

export const raw = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return { held: held(db), history: history(db) };
  } finally {
    db.close();
  }
};

/** All a store has: its tables, views and triggers, and every row. */
export const whole = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    const made = db
      .query<{ type: string; name: string }, []>(`select type, name, sql from sqlite_master order by type, name`)
      .all();
    return made.map((it) => [it, it.type === "table" && db.query(`select * from ${quote(it.name)}`).all()]);
  } finally {
    db.close();
  }
};

/** An assembly written is tried in a worker after its write is answered: wait for it. */
export async function settled(db: Database) {
  await Bun.sleep(5);
  await until(
    () => !db.query(`select 1 from catboat_assembly where tested is null and approved is null`).get(),
    "each assembly waiting, tried",
  );
}

export const refused = async (write: () => unknown) => {
  try {
    await write();
  } catch (e) {
    return (e as Error).message;
  }
};

export const note = (key: number | null, fields: object | null) => ({ doc: "notes", kind: "a-note", key, fields });

export async function createForwardHarness(prefix: string) {
  const dir = mkdtempSync(`${tmpdir()}/${prefix}`);
  await Bun.write(`${dir}/files/${FILE}`, "milk\neggs\n");
  // no sign-in, whatever AUTH this process was given: `app` reads AUTH where none is said
  const AUTH = process.env.AUTH;
  delete process.env.AUTH;
  afterAll(() => void (AUTH != null && (process.env.AUTH = AUTH)));

  /** The store from before, in a file of its own: its people come in by their links, unless Sam's account is left in it. */
  function restore(name: string, secret?: string, accounts = false) {
    const file = `${dir}/${name}.sqlite`;
    const db = new Database(file);
    if (secret) {
      seals(db, secret);
      db.run(SEALED);
      db.run(`update member_link set token = seal(token)`);
      const says = (fn: string) =>
        db
          .query<{ name: string }, [string]>(`select name from sqlite_master where sql like ? order by name`)
          .all(`%${fn}(%`)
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
    if (!accounts) db.run(`delete from member_account`);
    db.close();
    return file;
  }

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
    const { s } = app(db, `create view approvers (member) as select 1;`, {
      root: "foo",
      secret,
      signIn,
      assemblies: true,
      trail: audited,
      files: kept ? folder(`${dir}/files`) : undefined,
      mcp: assemblies.words,
    });
    const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
    const at = `http://localhost:${server.port}`;
    return { db, s, at, stop: () => (server.stop(true), db.close()) };
  }

  type Started = ReturnType<typeof start>;

  async function callers({ s }: Started) {
    expect([await s.whoHas("foo"), await s.whoHas("sam-0316")]).toEqual([1, 2]);
    expect([
      await s.whoHas("scout-0316", true),
      await s.whoHas("writer-0316", true),
      await s.whoHas("helper-0316", true),
    ]).toEqual([3, "agent/2", "agent/5"]);
    expect([
      await s.whoHas("old-0316", true),
      await s.whoHas("nobody"),
      await s.whoHas("sam-0316", true),
      await s.whoHas("writer-0316"),
    ]).toEqual([null, null, null, null]);
  }

  const CALLERS = [
    [1, 1, false],
    [2, 2, false],
    [3, 3, true],
    ["agent/2", 1, true],
    ["agent/5", 2, true],
  ] as const;
  let invited = 0;

  async function fetched({ at }: Started) {
    const file = (cookie?: string) =>
      fetch(`${at}/file/file:${FILE}?doc=notes`, { headers: cookie ? { cookie: `link=${cookie}` } : {} });
    const mine = await file("foo");
    expect([mine.status, await mine.text()]).toEqual([200, "milk\neggs\n"]);
    expect((await file("sam-0316")).status).toBe(200);
    expect((await file()).status).toBe(401);
    expect((await file("old-0316")).status).toBe(401);
  }

  async function walk(started: Started, kept = true) {
    const { s, db, at } = started;
    const texts = async (who: Who) => (await s.read(who, "notes")).map((t) => t.fields!.text);
    for (const [who] of CALLERS) expect((await texts(who)).slice(0, 2)).toEqual(["Shopping", "Sam's note"]);
    const row = (sql: string, ...args: (string | number)[]) => db.query(sql).get(...args);
    for (const [who, as, agent] of CALLERS) {
      await s.write(who, note(null, { text: `${who}'s` }));
      const { id } = row(`select max(id) id from note`) as { id: number };
      expect(row(`select text, by from note where id = ?`, id)).toEqual({ text: `${who}'s`, by: as });
      const another = as === 2 ? 1 : 2;
      await s.write(who, note(another, { done: 1 }));
      expect(row(`select done from note where id = ?`, another)).toEqual({ done: 1 });
      expect(await refused(() => s.write(who, note(another, null)))).toBe("only who wrote a note takes it away");
      await s.write(who, note(id, null));
      expect(row(`select 1 from note where id = ?`, id)).toBeNull();
      const name = `Guest ${++invited}`;
      const member = (key: number | null, fields: object | null) => ({ doc: "members", kind: "a-member", key, fields });
      const tried = [];
      for (const write of [
        () => s.write(who, member(null, { name })),
        () => s.write(who, member(another, { name: `${name}, renamed` })),
        () => s.write(who, member(1, null)),
        () => s.write(who, { doc: "members", kind: "a-link", fields: { name: `${name}'s agent` } }),
      ])
        tried.push(await refused(write));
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
      await s.write(who, member(guest.id, null));
      expect(row(`select 1 from member where id = ?`, guest.id)).toBeNull();
    }
    for (const link of ["old-0316", "nobody"]) {
      const res = await fetch(`${at}/mcp/${link}`, { method: "POST", body: "{}" });
      expect(res.status).toBe(404);
    }
    if (kept) await fetched(started);
  }

  return { dir, restore, start, callers, walk, fetched };
}
