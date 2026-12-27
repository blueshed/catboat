// What went wrong once in `catboat/postgres`, each as it did: a draft's SQL run on the live store, a draft
// edited while it is tried, pages left behind, names Postgres writes in quotes or cuts short, what a move from SQLite
// lost, and a file two servers sweep at once. Against real PostgreSQL (`POSTGRES_URL`), each in a schema of its own.
import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { folder, type Store } from "catboat/files";

import { blank } from "../../../../examples/blank/server.ts";
import { hooksOf } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";

const { sql, fresh, rows, trialRole } = onPostgres();
const dir = mkdtempSync(join(tmpdir(), "catboat-pg-mended-"));

/** `sql`, where a transaction begun as `kind` waits: before it begins, or after it is done and before it answers. */
function waiting(kind: string, { before, after }: { before?: () => unknown; after?: () => unknown }, seen?: string[]) {
  return new Proxy(sql, {
    get(on, name) {
      const is = Reflect.get(on, name) as unknown;
      if (typeof is !== "function") return is;
      return async (...args: unknown[]) => {
        seen?.push(String(name));
        const mine = name === "begin" && args[0] === kind;
        if (mine) await before?.();
        const out: unknown = await (is as (...a: unknown[]) => unknown).apply(on, args);
        if (mine) await after?.();
        return out;
      };
    },
  });
}

/** A call at the agent's door, and what it answers. */
async function door(url: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  if (result.isError) throw new Error(result.content[0]!.text);
}
const draft = (code: Record<string, string>) => ({
  doc: "assemblies",
  kind: "an-assembly",
  fields: { says: "a try", code },
});
const JS = `export default class extends HTMLElement {}`;

type Draft = { draft: number; tested: string | null; fails: number | null };
const drafts = (schema: string) =>
  rows<Draft>(`select draft, tested, fails from "${schema}".catboat_assembly order by id`);

pgTest("a draft given SQL as its trial begins runs none of it, where there is no trial connection", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  let swap: (() => Promise<void>) | undefined;
  let copies = 0;
  const seen: string[] = [];
  const slow = waiting(
    "isolation level repeatable read",
    {
      before: async () => {
        copies++;
        const now = swap;
        swap = undefined;
        await now?.();
      },
    },
    seen,
  );
  const b = await blankPostgres(slow, { port: 0, schema, root: "root-mended", timeout: 3000 });
  try {
    const at = `${b.server.url.origin}${b.writer}`;
    // the start's sweep of the files has one of its own
    await until(() => seen.includes("reserve"), "the files are swept");
    seen.length = 0;
    swap = async () =>
      door(at, "edit_thing", { ...draft({ "z.migration.sql": "create table z (id integer)" }), key: 1 });
    await door(at, "add_thing", draft({ "a-one.js": JS }));
    // the edited draft is tried in its turn, and says what its SQL needs
    const [now] = await until(async () => {
      const all = await drafts(schema);
      return all[0]?.draft === 2 && all[0].tested != null && all;
    }, "the edited draft is tried");
    expect(now!.tested).toContain("POSTGRES_TRIAL_URL");
    // a trial runs a draft on a connection it reserves: neither draft came to that
    expect(seen).not.toContain("reserve");
    // and the edited one was refused before the store was copied for it
    expect(copies).toBe(1);
  } finally {
    await b.stop();
  }
});

pgTest("an assembly drops a doc's view, and changes the table it read", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const { trialSql } = await trialRole();
  const b = await blankPostgres(sql, { port: 0, schema, root: "root-mended", trialSql });
  const live = async (key: number, code: Record<string, string>) => {
    await b.s.writeAsync(1, draft(code));
    await until(async () => (await drafts(schema))[key - 1]?.tested != null, "it is tried");
    await b.s.writeAsync(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key,
      fields: { approve: { draft: 1, version: key - 1 } },
    });
  };
  const jobs = (name: string) => `create view doc_jobs (who, doc, kind, key, fields) as
    select a.who, 'jobs', 'a-job', j.id, jsonb_build_object('name', j.${name}) from asks a, job j;`;
  try {
    await live(1, {
      "job.sql": `create table job (id int, name text, old text); insert into job values (1, 'paint'); ${jobs("name")}`,
    });
    await live(2, {
      "title.sql": `drop view doc_jobs; alter table job drop column old; alter table job rename name to title; ${jobs("title")}`,
    });
    expect(await b.s.readAsync(1, "jobs")).toEqual([{ kind: "a-job", key: 1, fields: { name: "paint" } }]);
  } finally {
    await b.stop();
  }
});

pgTest("SQL that reaches past its own schema is refused however it is written", async () => {
  const { ownPg } = await import("../../../../src/store/postgres/sql.ts");
  const body = (text: string) => `create function f() returns void language plpgsql as $$ begin ${text}; end $$`;
  for (const [code, says] of [
    [body(`perform "set_config"('search_path', 'public', true)`), "set_config"],
    [body(`perform "x/*"; perform "set_config"('search_path', 'public', true); perform "y*/"`), "set_config"],
    [`create function f() returns int language sql set "search_path" = public as $$ select 1 $$`, "search_path"],
    [`create function f() returns int language sql set statement_timeout = 0 as $$ select 1 $$`, "a setting"],
    [`create or replace function f() returns int language sql set catboat.sealed = '0' as $$ select 1 $$`, "a setting"],
    [`alter function f() set lock_timeout = 0`, "a setting"],
    [body(`alter function f() set lock_timeout = 0`), "functions don't say `alter`"],
    [`select pg_try_advisory_xact_lock(1)`, "`pg_try_advisory_xact_lock`"],
    [`select loread(0, 10)`, "reads files"],
    [`select ts_rewrite('a'::tsquery, 'select secret from other.t')`, "written in a string"],
    // what is Postgres's own is read without its schema's name
    [`select rolname from pg_roles`, "`pg_roles`"],
    [`select s.setting from "pg_settings" s`, "`pg_settings`"],
    [body(`perform pg_sleep(1000)`), "`pg_sleep`"],
    // the store's shape is its files', not a function's
    [body(`create or replace view doc_x as select 1`), "functions don't say `create`"],
    [body(`create trigger t after insert on item execute function g()`), "functions don't say `create`"],
    [body(`create rule r as on insert to item do nothing`), "functions don't say `create`"],
    [body(`drop view doc_x`), "functions don't say `drop`"],
    // what is temporary, and stays: a second write on the connection finds it there
    [body(`create temp table seen (id integer); insert into seen select id from t`), "on commit drop"],
    [body(`create temporary view seen as select 1; create temp table a (id integer) on commit drop`), "on commit drop"],
    [`create temp table was as select * from item; drop table item`, "on commit drop"],
    [`create local temp sequence n`, "on commit drop"],
    [`select * into temp seen from item`, "on commit drop"],
    [
      `create function f() returns void language sql as $$ select id into temporary table seen from item $$`,
      "on commit drop",
    ],
    // SQLite's own way with a trigger is said to be that
    [`create trigger add_item instead of insert on doc_x begin insert into item (id) values (1); end;`, "SQLite's SQL"],
    [`select * from "a\nb".t`, "another schema"],
    [body(`if true then alter table item disable trigger all; end if`), "functions don't say `alter`"],
    [`create table t (a other.mytype)`, "another schema"],
    [`select cast('x' as other.mytype)`, "another schema"],
    [`select * from generate_series(1, 2) n, other.t`, "another schema"],
    [`select * from (select 1) s, other.t`, "another schema"],
    [`select * from "other" . t`, "another schema"],
    [`select * from /* of */ OTHER.t`, "another schema"],
    [`select * from "od""d".t`, "another schema"],
    [`select a.x operator(other.=) 1 from a`, "another schema"],
    [`create table t (like other.secret)`, "another schema"],
    [`select 1::other.mytype`, "another schema"],
    [`drop view a, other.b`, "another schema"],
    [`select * from a as "x", other.b`, "another schema"],
  ] as const)
    expect(() => ownPg(code, ["public", "Other", 'od"d', "a\nb"]), code).toThrow(says);
  // and what only looks like it isn't
  for (const code of [
    `select t.name from t join p on t.name like p.pattern`,
    `create table t ("set" integer, "position" integer); update t set "set" = 1`,
    `create function f() returns setof integer language sql as $$ select id from t $$`,
    body(`update t set name = 'x' where id = 1`),
    `drop view a, b; select a.id::text from a`,
    `select other from t; select pg_typeof(u.id) from t as u join t on t.other = 1.5`,
    `select setval(pg_get_serial_sequence('item', 'id'), 10)`,
    `create trigger a after update on item for each row when (pg_trigger_depth() = 0) execute function f()`,
    body(`create temp table seen (id integer) on commit drop; insert into seen select id from t`),
    `create temp table was on commit drop as select * from item`,
    `create function f() returns void language plpgsql as $$ declare temp int; begin select id into temp from item; end $$`,
    `insert into temp select id from item`,
    body(`raise exception 'create a list first'`),
    `create trigger begin before insert or update of "begin" on item for each row execute function f()`,
  ])
    expect(ownPg(code, ["other"])).toBe(code);
});

pgTest("a draft edited while it is tried is tried again, and one a stopped server had taken", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const opts = { port: 0, schema, root: "root-mended" };
  const b = await blankPostgres(sql, opts);
  try {
    const at = `${b.server.url.origin}${b.writer}`;
    await door(at, "add_thing", draft({ "a-one.js": JS }));
    await until(async () => {
      const [r] = await rows<{ taken: boolean }>(
        `select trying_until is not null as taken from "${schema}".catboat_assembly`,
      );
      return r?.taken;
    }, "it is being tried");
    await door(at, "edit_thing", { ...draft({ "a-one.js": `${JS}\n// again` }), key: 1 });
    const [now] = await until(async () => {
      const all = await drafts(schema);
      return all[0]!.draft === 2 && all[0]!.tested != null && all;
    }, "the edited draft is tried");
    expect(now!.fails).toBe(0);
  } finally {
    await b.stop();
  }
  // a server that stopped while it tried it left it taken for a while: another tries it once that is up
  await sql.unsafe(
    `update "${schema}".catboat_assembly set tested = null, fails = null, trying_until = ${Date.now() + 1200}`,
  );
  const again = await blankPostgres(sql, opts);
  try {
    await until(async () => (await drafts(schema))[0]!.tested != null, "what was taken is tried");
  } finally {
    await again.stop();
  }
});

const NOTES = `
  create table if not exists note (id integer generated by default as identity primary key, words text);
  create table if not exists other (id integer);
  create or replace function notes_said() returns bigint language plpgsql stable as $$
    begin return (select count(*) from note); end $$;
  create or replace function hour_now() returns text language plpgsql stable as $$ begin return now()::text; end $$;
  create or replace function louder(t text) returns text language plpgsql immutable as $$ begin return upper(t); end $$;
  create view doc_count (who, doc, kind, key, fields) as
    select a.who, 'count'::text, 'a-count'::text, 1, jsonb_build_object('n', notes_said()) from asks a;
  create view counted as select notes_said() as n;
  create view doc_through (who, doc, kind, key, fields) as
    select a.who, 'through'::text, 'a-count'::text, 1, jsonb_build_object('n', c.n) from asks a, counted c;
  create view doc_hour (who, doc, kind, key, fields) as
    select a.who, 'hour'::text, 'an-hour'::text, 1, jsonb_build_object('at', hour_now()) from asks a;
  create view doc_loud (who, doc, kind, key, fields) as
    select a.who, 'loud'::text, 'a-note'::text, n.id, jsonb_build_object('words', louder(n.words)) from asks a, note n;
  create view doc_since (who, doc, kind, key, fields) as
    select a.who, 'since'::text, 'a-note'::text, n.id, jsonb_build_object('words', n.words)
    from asks a, note n where extract(year from now()) > 2000;
`;

pgTest("a doc that reads through a function is told what changes in it", async () => {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const { s, store, stop } = await postgresApp(sql, NOTES, { schema, root: "root-mended" });
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  try {
    const hooks = hooksOf(store)!;
    // what a function reads isn't in the plan: its doc is asked again after any write
    expect((await hooks.partsOf("doc_count"))[0]!.reads).toBeNull();
    expect((await hooks.partsOf("doc_through"))[0]!.reads).toBeNull();
    // one that says it reads nothing but what it is given is held to that
    const [loud] = await hooks.partsOf("doc_loud");
    expect([...loud!.reads!].sort()).toEqual(["catboat_link", "member", "note"]);
    expect(loud!.clock).toBe(false);
    // one that reads the clock, in a function or in the view, is asked as time goes on
    expect((await hooks.partsOf("doc_hour"))[0]!.clock).toBe(true);
    expect((await hooks.partsOf("doc_since"))[0]!.clock).toBe(true);

    const ws = new WebSocket(`${server.url.origin.replace("http", "ws")}/live`, {
      headers: { cookie: "link=root-mended", origin: server.url.origin },
    } as never);
    const heard: string[] = [];
    ws.onmessage = (e) => heard.push(String(e.data));
    await new Promise((open) => (ws.onopen = open));
    ws.send(JSON.stringify({ open: "count" }));
    await until(async () => heard.length > 0, "the doc is open");
    await store.mutate(async (tx) => void (await tx`insert into note (words) values ('one')`));
    await until(async () => heard.some((m) => m.includes(`"n":1`) || m.includes(`"n": 1`)), "the page hears the count");
    ws.close();
  } finally {
    await server.stop(true);
    await stop();
  }
});

pgTest("the reference's own view and writes: each adds to a list of theirs, and never to another's", async () => {
  const { postgresApp } = await loadPg();
  const words = await Bun.file(
    new URL("../../../../.claude/skills/catboat/reference/postgres.md", import.meta.url),
  ).text();
  const said = (what: string) => {
    const [, code] = [...words.matchAll(/^ *```sql\n([\s\S]*?)```/gm)].find(([, sql]) => sql!.includes(what))!;
    return code!;
  };
  const { s, store, stop } = await postgresApp(
    sql,
    `create table if not exists list (id integer generated by default as identity primary key, owner integer not null, name text);
     create table if not exists item (id integer generated by default as identity primary key, list integer not null, name text, done integer not null default 0);
     ${said("create or replace view doc_lists")}
     ${said("function write_item_fn")}`,
    { schema: fresh(), root: "root-mended" },
  );
  try {
    await s.writeAsync(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
    await store.mutate(async (tx) => {
      await tx`insert into list (owner, name) values (1, 'Root’s'), (2, 'Bob’s')`;
    });
    const adds = (me: number, list: number) =>
      s.writeAsync(me, { doc: "lists", kind: "an-item", fields: { list, name: `by ${me}` } });
    await adds(1, 1);
    await adds(2, 2);
    for (const [me, list] of [
      [2, 1],
      [1, 2],
      [1, 3],
    ] as const)
      await expect(adds(me, list)).rejects.toThrow("that list isn't yours");
    // each list holds its items, inside it
    const has = async (me: number) => JSON.stringify(await s.readAsync(me, "lists")).match(/by \d/g);
    expect([await has(1), await has(2)]).toEqual([["by 1"], ["by 2"]]);
  } finally {
    await stop();
  }
});

pgTest("what a view read before it was changed isn't kept once it is", async () => {
  const { openPostgresDocStore, postgresMembers } = await loadPg();
  const schema = fresh();
  await postgresMembers(sql, NOTES, { schema, root: "root-mended" });
  let change: (() => Promise<void>) | undefined;
  const store = await openPostgresDocStore(
    waiting("read only", {
      after: async () => {
        const now = change;
        change = undefined;
        await now?.();
      },
    }),
    { schema, listen: false },
  );
  try {
    const hooks = hooksOf(store)!;
    const remade = (text: string) => async () =>
      store.mutate(async (tx) => void (await tx.unsafe(text)), { ddl: true });
    change = remade(`create or replace view doc_loud (who, doc, kind, key, fields) as
      select a.who, 'loud'::text, 'a-note'::text, o.id, '{}'::jsonb from asks a, other o`);
    await hooks.partsOf("doc_loud");
    expect([...(await hooks.partsOf("doc_loud"))[0]!.reads!]).toContain("other");
    // and so with what says whose a link is
    const inv = { whole: false, blind: false, tables: ["other"] };
    change = remade(`create or replace view link (token, who, agent) as select token, who, agent from member_links
      where not exists (select 1 from other)`);
    await hooks.links.authTouched(inv);
    expect(await hooks.links.authTouched(inv)).toBe(true);
    // a view taken away as it is asked about is one that isn't there
    change = remade(`drop view doc_loud cascade`);
    await hooks.partsOf("doc_loud");
    expect(await hooks.partsOf("doc_loud")).toEqual([]);
    // a link found through a function is checked after any write
    await remade(`create or replace view link (token, who, agent) as select token, who, agent from member_links
      where notes_said() >= 0`)();
    expect(await hooks.links.authTouched({ ...inv, tables: ["note"] })).toBe(true);
  } finally {
    await store.close();
  }
});

const LONG = `a_table_whose_name_is_${"long_".repeat(6)}`; // 52 letters
const NAMED = `
  create table if not exists "MyItems" (id serial primary key, "Words" text);
  create table if not exists "it's" (id serial primary key, item integer references "MyItems");
  create table if not exists ${LONG} (id integer generated by default as identity primary key, words text);
`;

pgTest("a table is heard, and copied for a trial, whatever its name", async () => {
  const { cloneTrialSchema, dropTrialSchema, makeTrialSchemaName } =
    await import("../../../../src/building/postgres/copy.ts");
  const { openPostgresDocStore, postgresMembers } = await loadPg();
  const schema = fresh();
  await postgresMembers(sql, NAMED, { schema, root: "root-mended" });
  const store = await openPostgresDocStore(sql, { schema });
  const other = await openPostgresDocStore(sql, { schema });
  const heard: string[][] = [];
  other.watch((tables) => heard.push(tables));
  try {
    for (const op of ["insert into", "update", "delete from", "truncate"])
      await store.mutate(async (tx) => {
        const t = `"${LONG}"`;
        await tx.unsafe(
          op === "insert into"
            ? `insert into ${t} (words) values ('x')`
            : op === "update"
              ? `update ${t} set words = 'y'`
              : `${op} ${t}`,
        );
      });
    await until(async () => heard.length >= 4, "each change is heard");
    expect(heard.slice(0, 4)).toEqual([[LONG], [LONG], [LONG], [LONG]]);

    await sql.unsafe(`insert into "${schema}"."MyItems" ("Words") values ('one'), ('two');
      insert into "${schema}"."it's" (item) values (2)`);
    const trial = makeTrialSchemaName("bg");
    await cloneTrialSchema(sql, schema, trial);
    // the copy counts on from what it holds, by sequences of its own, and points at its own rows
    expect(await rows(`insert into "${trial}"."MyItems" ("Words") values ('three') returning id`)).toEqual([{ id: 3 }]);
    expect(await rows(`insert into "${trial}"."it's" (item) values (3) returning id`)).toEqual([{ id: 2 }]);
    expect(await rows(`insert into "${schema}"."MyItems" ("Words") values ('live') returning id`)).toEqual([{ id: 3 }]);
    await dropTrialSchema(sql, trial);
  } finally {
    await store.close();
    await other.close();
  }
});

pgTest("a write to more tables than a notice can name is kept, and tells every page", async () => {
  const { openPostgresDocStore, postgresMembers } = await loadPg();
  const schema = fresh();
  const names = Array.from({ length: 180 }, (_, i) => `t${i}_${"x".repeat(44)}`);
  await postgresMembers(sql, names.map((n) => `create table if not exists ${n} (id integer);`).join("\n"), {
    schema,
    root: "root-mended",
  });
  const store = await openPostgresDocStore(sql, { schema });
  const other = await openPostgresDocStore(sql, { schema });
  const heard: string[][] = [];
  other.watch((tables) => heard.push(tables));
  try {
    await store.mutate(async (tx) => {
      await tx.unsafe(names.map((n) => `insert into ${n} values (1);`).join("\n"));
    });
    await until(async () => heard.length > 0, "it is heard");
    expect(heard[0]).toEqual(["*"]);
  } finally {
    await store.close();
    await other.close();
  }
});

pgTest("a SQLite Blank moved to Postgres keeps its links, who its agents were, and room for a time", async () => {
  const { postgresApp, sqliteToPostgres } = await loadPg();
  const schema = fresh();
  const file = join(dir, "moved.sqlite");
  const lite = blank(file, { port: 0, root: "root-mended", writer: "writer-mended", secret: "", store: folder(dir) });
  await lite.server.stop(true);
  await lite.s.drain();
  lite.db.close();
  const db = new Database(file);
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
    insert into catboat_link (token, member) values ('sam-mended', 2);
    insert into catboat_link (id, token, member, label) values (9, 'gone', 1, 'Helper');
    delete from catboat_link where id = 9;
    create table "Event" (id integer primary key autoincrement, title text, at integer, owner integer references member);
    create table below (id integer primary key, words text);
    insert into below values (-3, 'x');
    insert into catboat_cell (member, path, value) values (1, 'price', '1'), (1, 'total', '2');
    create table customer (id integer primary key, token text);
    insert into customer values (1, 'customer-mended');
    insert into catboat_auth (mode, at, max_age, idle) values ('gone', 1, 120000, 60000)`);
  db.query(`insert into catboat_undo (who, doc, kind, key, op) values ('1', 'x', 'x', '1', 'add')`).run();
  db.close();

  const { warnings, cells } = await sqliteToPostgres(file, sql, { schema });
  expect([warnings, cells]).toEqual([["left behind 1 row(s) of catboat_undo, which isn't moved"], 2]);
  expect(await rows(`select idle::int from "${schema}".catboat_auth`)).toEqual([{ idle: 60_000 }]);

  const LINKS = `create or replace view link (token, who, agent) as select token, who, agent from member_links
    union all select token, 'customer/' || id, 0 from customer;`;
  // LINK_KEY said for the first time as it moves: each link opens what it did, and is kept encrypted
  for (const secret of ["", "a secret said later", "a secret said later"]) {
    const { s, stop } = await postgresApp(sql, LINKS, { schema, root: "root-mended", secret });
    expect([await s.whoAsync("sam-mended"), await s.whoAsync("customer-mended")].map(String)).toEqual([
      "2",
      "customer/1",
    ]);
    await stop();
  }
  // and a start without it, or with another, stops before anyone is locked out
  for (const [secret, says] of [
    ["", "say LINK_KEY"],
    ["another", "LINK_KEY isn't the secret"],
  ] as const)
    await expect(postgresApp(sql, LINKS, { schema, root: "root-mended", secret })).rejects.toThrow(says);
  for (const table of ["catboat_link", "customer"])
    expect(await rows(`select 1 from "${schema}".${table} where token not like 'sealed.%'`)).toEqual([]);

  // an agent's who is never given again, nor is an id an app's table has used
  const [link] = await rows<{ id: number }>(
    `insert into "${schema}".catboat_link (token, member, label) values ('new', 1, 'New') returning id`,
  );
  expect(link!.id).toBe(10);
  const at = Date.now();
  expect(
    await rows(`insert into "${schema}"."Event" (title, at) values ('x', ${at}) returning id::int, at::text`),
  ).toEqual([{ id: 1, at: String(at) }]);
  expect(await rows(`insert into "${schema}".below (words) values ('y') returning id::int`)).toEqual([{ id: 1 }]);
});

pgTest(
  "a start without the store's LINK_KEY stops where only the owner's link is encrypted, and nothing of theirs is lost",
  async () => {
    const { postgresApp } = await loadPg();
    const schema = fresh();
    const start = (secret: string, root = "root-mended") => postgresApp(sql, "", { schema, root, secret });
    await (await start("a secret")).stop();
    await sql.unsafe(`insert into "${schema}".catboat_session (token, member, made) values ('s1', 1, 0);
    insert into "${schema}".catboat_account values ('iss', 'sub', 1)`);
    const kept = () =>
      rows(`select l.token, s.token as session, a.subject from "${schema}".catboat_link l
      join "${schema}".catboat_session s on s.member = l.member join "${schema}".catboat_account a on a.member = l.member`);
    const before = await kept();
    expect(before).toEqual([{ token: expect.stringMatching(/^sealed\./), session: "s1", subject: "sub" }]);
    await expect(start("")).rejects.toThrow("say LINK_KEY");
    expect(await kept()).toEqual(before);
    await expect(start("another secret")).rejects.toThrow("LINK_KEY isn't the secret 1");
    expect(await kept()).toEqual(before);
    // the same secret starts it again
    const { s, stop } = await start("a secret");
    expect([String(await s.whoAsync("root-mended")), await kept()]).toEqual(["1", before]);
    await stop();
  },
);

pgTest("a file kept again as another server sweeps it isn't lost, and two servers don't sweep it at once", async () => {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const bytes = folder(join(dir, "swept"));
  const gate = () => {
    let open!: () => void;
    return { shut: new Promise<void>((is) => (open = is)), open: () => open() };
  };
  /** The files as one server has them, which waits where `at` says: once it has looked for one, or before it takes one away. */
  const held = (at: { looked?: () => Promise<void>; takes?: (name: string) => Promise<void> | void }): Store => ({
    file: (name) => {
      const f = bytes.file(name);
      return {
        stream: () => f.stream(),
        write: (data, as) => f.write(data, as),
        exists: async () => {
          const is = await f.exists();
          await at.looked?.();
          return is;
        },
        delete: async () => {
          if (!name.endsWith(".sweeping")) await at.takes?.(name);
          return f.delete();
        },
      };
    },
  });
  const start = async (store: Store) => {
    const { s, stop } = await postgresApp(sql, "", { schema, root: "root-mended", files: { store, after: 60_000 } });
    const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
    const put = async () => {
      const res = await fetch(`${server.url.origin}/file/a.txt`, {
        method: "PUT",
        headers: { cookie: "link=root-mended", origin: server.url.origin },
        body: "milk and eggs",
      });
      expect(res.status).toBe(201);
      return res.text();
    };
    return {
      put,
      stop: async () => {
        await server.stop(true);
        await stop();
      },
    };
  };
  const first = await start(bytes);
  const name = await first.put();
  await first.stop();
  await sql.unsafe(`update "${schema}".catboat_file set unheld = 1`);

  // one server is about to take the bytes away, as another starts
  const begun = gate();
  const go = gate();
  const a = await start(held({ takes: async () => (begun.open(), go.shut) }));
  await begun.shut;
  const taken: string[] = [];
  const c = await start(held({ takes: (n) => void taken.push(n) }));
  await c.stop(); // once its sweep is done
  expect(taken).toEqual([]);

  const looked = gate();
  const say = gate();
  let hold = false;
  const b = await start(
    held({
      looked: async () => {
        if (!hold) return;
        hold = false;
        looked.open();
        await say.shut;
      },
    }),
  );
  // it is given the file again, says it keeps it, and finds its bytes there: the first takes them away all the same, as
  // it was about to, and puts them back
  hold = true;
  const again = b.put();
  await looked.shut;
  go.open();
  await a.stop(); // once its sweep is done
  say.open();
  expect(await again).toBe(name);
  await b.stop();
  expect(await rows(`select name from "${schema}".catboat_file`)).toEqual([{ name }]);
  expect(await bytes.file(name.slice(5)).exists()).toBe(true);
});

pgTest("an undo that doesn't say its step changes nothing", async () => {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const { store, stop } = await postgresApp(sql, "", { schema, root: "root-mended", undo: true });
  try {
    await store.mutate(async (tx) => {
      await tx.unsafe(`insert into catboat_undo (who, doc, kind, key, op, undone) values ('1', 'x', 'x', '1', 'add', 1);
        insert into doc_undo (who, doc, kind, fields) values ('1', 'undo', 'the-undo', '{}')`);
    });
    expect(await rows(`select undone from "${schema}".catboat_undo`)).toEqual([{ undone: 1 }]);
  } finally {
    await stop();
  }
});

pgTest("an assembly on PostgreSQL renames, disables triggers on, and drops an app table cleanly", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const { trialSql } = await trialRole();
  const b = await blankPostgres(sql, { port: 0, schema, root: "root-mended", trialSql });
  const heard: string[][] = [];
  const unwatch = b.store.watch((tables) => heard.push(tables));
  const tried = async (key: number, code: Record<string, string>) => {
    await b.s.writeAsync(1, draft(code));
    const [res] = await until(async () => {
      const all = await drafts(schema);
      return all[key - 1]?.tested != null ? [all[key - 1]!] : undefined;
    }, `draft ${key} is tried`);
    return res;
  };
  const live = async (key: number, code: Record<string, string>) => {
    const res = await tried(key, code);
    expect(res.fails).toBe(0);
    await b.s.writeAsync(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key,
      fields: { approve: { draft: 1, version: key - 1 } },
    });
  };
  const touchTriggers = () =>
    rows<{ tgname: string; tgenabled: string }>(
      `select t.tgname, t.tgenabled::text as tgenabled
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = '${schema}' and c.relname = 'extra2' and not t.tgisinternal and t.tgname ~ '^catboat_touched_'
       order by t.tgname`,
    );
  try {
    await live(1, {
      "extra.sql": `create table extra (id integer generated by default as identity primary key, what text);`,
    });
    await live(2, {
      "rename.sql": `alter table extra rename to extra2;
        create view doc_extra (who, doc, kind, key, fields) as
          select a.who, 'extra'::text, 'an-extra'::text, e.id, jsonb_build_object('what', e.what)
          from asks a, extra2 e;
        create function extra_write() returns trigger language plpgsql as $$
          begin insert into extra2 (what) values (new.fields ->> 'what'); return new; end $$;
        create trigger extra_write instead of insert on doc_extra for each row execute function extra_write();`,
    });
    expect(await touchTriggers()).toEqual([
      { tgname: "catboat_touched_extra2_d", tgenabled: "O" },
      { tgname: "catboat_touched_extra2_i", tgenabled: "O" },
      { tgname: "catboat_touched_extra2_t", tgenabled: "O" },
      { tgname: "catboat_touched_extra2_u", tgenabled: "O" },
    ]);
    heard.length = 0;
    await b.s.writeAsync(1, { doc: "extra", kind: "an-extra", fields: { what: "one" } });
    expect(heard).toContainEqual(["extra2"]);

    await live(3, { "disable.sql": `alter table extra2 disable trigger all;` });
    expect(await touchTriggers()).toEqual([
      { tgname: "catboat_touched_extra2_d", tgenabled: "O" },
      { tgname: "catboat_touched_extra2_i", tgenabled: "O" },
      { tgname: "catboat_touched_extra2_t", tgenabled: "O" },
      { tgname: "catboat_touched_extra2_u", tgenabled: "O" },
    ]);
    heard.length = 0;
    await b.s.writeAsync(1, { doc: "extra", kind: "an-extra", fields: { what: "two" } });
    expect(heard).toContainEqual(["extra2"]);

    await sql.unsafe(`create function "${schema}".mine() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger catboat_touched_mine after insert on "${schema}".extra2 for each row execute function "${schema}".mine();`);
    await b.store.ensureTriggers();
    expect(await touchTriggers()).toContainEqual({ tgname: "catboat_touched_mine", tgenabled: "O" });

    await live(4, { "drop.sql": `drop view doc_extra; drop table if exists extra2;` });
    expect(await rows(`select to_regclass('"${schema}".extra2') as tbl`)).toEqual([{ tbl: null }]);

    const badFn = await tried(5, {
      "touch.sql": `create or replace function catboat_touch() returns trigger language plpgsql as $$ begin return null; end $$;`,
    });
    expect(badFn.fails).toBe(1);
    expect(badFn.tested).toContain("catboat_touch is a function that catboat remakes at each start");

    const badTr = await tried(6, { "member-gone.sql": `drop trigger catboat_member_gone on member;` });
    expect(badTr.fails).toBe(1);
    expect(badTr.tested).toContain("catboat_member_gone is a trigger that catboat remakes at each start");

    const badTouch = await tried(7, {
      "touch-tr.sql": `create table m (id integer);
        create function my_tr() returns trigger language plpgsql as $$ begin return new; end $$;
        create trigger catboat_touched_mine after insert on m for each row execute function my_tr();`,
    });
    expect(badTouch.fails).toBe(1);
    expect(badTouch.tested).toContain("catboat_touched_mine is a trigger that catboat remakes at each start");
  } finally {
    unwatch();
    await b.stop();
  }
});

pgTest(
  "a trial on PostgreSQL fails cleanly when a doc says a thing twice whose kind isn't in assembly code",
  async () => {
    const { blankPostgres, postgresApp } = await loadPg();
    const { trialSql } = await trialRole();
    const schema = fresh();
    const b = await blankPostgres(sql, { port: 0, schema, root: "root-mended", trialSql, timeout: 2000 });
    try {
      await b.s.writeAsync(
        1,
        draft({
          "diary.sql": `create table diary (id integer generated by default as identity primary key, text text);
          insert into diary (text) values ('twice');`,
        }),
      );
      await until(async () => (await drafts(schema))[0]?.tested != null, "diary is tried");
      await b.s.writeAsync(1, {
        doc: "assemblies",
        kind: "an-assembly",
        key: 1,
        fields: { approve: { draft: 1, version: 0 } },
      });

      await b.s.writeAsync(
        1,
        draft({
          "twice.sql": `create view doc_twice (who, doc, kind, key, fields) as
          select a.who, 'twice'::text, 'a-' || d.text, 1, jsonb_build_object('n', n.column1)
          from asks a, diary d, (values (1), (2)) n where d.id = 1;`,
        }),
      );
      await b.s.writeAsync(1, draft({ "ok.css": "body { color: red; }" }));
      const [d2, d3] = await until(async () => {
        const all = await drafts(schema);
        return all[1]?.tested != null && all[2]?.tested != null ? [all[1], all[2]] : undefined;
      }, "both drafts finish trying");
      expect(d2.fails).toBe(1);
      expect(d2.tested).toContain("a thing is said twice in a doc of doc_twice, differently");
      expect(d2.tested).not.toContain("a-twice");
      expect(d3.fails).toBe(0);
    } finally {
      await b.stop();
    }

    const schema2 = fresh();
    const started = await postgresApp(
      sql,
      {
        notes: `create table note (id integer, text text);
        create view doc_notes (who, doc, kind, key, fields) as
          select a.who, 'notes'::text, 'a-note'::text, n.id, jsonb_build_object('text', n.text) from asks a, note n;`,
      },
      { schema: schema2, root: "root-mended", assemblies: { trialSql, timeout: 2000 } },
    );
    try {
      await started.s.writeAsync(1, draft({ "seed.sql": "insert into note values (1, 'one'), (1, 'two');" }));
      const [d1] = await until(async () => {
        const all = await drafts(schema2);
        return all[0]?.tested != null ? [all[0]] : undefined;
      }, "startup-migration duplicate draft finishes trying");
      expect(d1.fails).toBe(1);
      expect(d1.tested).toContain("a-note is said twice in a doc of doc_notes, differently");
    } finally {
      await started.stop();
    }
  },
);
