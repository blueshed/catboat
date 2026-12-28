// How a draft is tried on PostgreSQL, in the background and in Preview: who may run its SQL, what is said of a failure,
// how long it is given, and what is left behind of it. Needs `POSTGRES_URL`.
import { expect, setSystemTime, spyOn } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "../../../../src/features/files/files.ts";
import type { PostgresDocStore } from "../../../../src/store/postgres/postgres.ts";
import { loadPg, NOTES, onPostgres, pgTest, slowed } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { shown } from "../assemblies-harness.ts";

const { sql, fresh, rows, trialRole } = onPostgres();
const ROOT = "root-trial";
const JS = `export default class extends HTMLElement {}`;

type Blank = Awaited<ReturnType<Awaited<ReturnType<typeof loadPg>>["blankPostgres"]>>;
type Draft = { id: number; draft: number; tested: string | null; fails: number | null };

const draft = (code: Record<string, string>, key?: number) => ({
  doc: "assemblies",
  kind: "an-assembly",
  ...(key ? { key } : {}),
  fields: { says: "a try", code },
});
const tested = (schema: string, id: number, n = 1) =>
  until(async () => {
    const [d] = await rows<Draft>(`select id, draft, tested, fails from "${schema}".catboat_assembly where id = ${id}`);
    return d?.tested != null && d.draft === n && { ...d, tested: d.tested };
  }, `draft ${n} of assembly ${id} is tried`);
/** Try the draft and approve it, as its owner. */
async function approve(b: Blank, id: number) {
  const [now] = await rows<{ draft: number; version: number }>(
    `select draft, (select coalesce(max(version), 0)::int from "${b.store.schema}".catboat_assembly) as version
     from "${b.store.schema}".catboat_assembly where id = ${id}`,
  );
  const { draft, version } = now!;
  await b.store.mutate(async (tx) => {
    await tx`insert into catboat_assembly_seen (assembly, member, draft, version) values (${id}, 1, ${draft}, ${version})
             on conflict (assembly, member) do update set draft = excluded.draft, version = excluded.version`;
  });
  return b.s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: id,
    fields: { approve: { draft, version } },
  });
}
/** The owner's page, or another member's: what it sends, and what it is told. */
async function owner(b: Blank, link = ROOT) {
  const at = b.server.url.origin;
  const ws = new WebSocket(`${at.replace("http", "ws")}/live`, {
    headers: { cookie: `link=${link}`, origin: at },
  } as never);
  const told: Record<string, unknown>[] = [];
  ws.onmessage = (e) => told.push(JSON.parse(String(e.data)) as Record<string, unknown>);
  await until(() => ws.readyState === WebSocket.OPEN, "the owner's page is live");
  return {
    ws,
    send: (m: object) => ws.send(JSON.stringify(m)),
    refused: () => until(() => told.find((m) => "no" in m)?.no as string | undefined, "it is refused"),
    told,
  };
}
const previews = async () =>
  (await rows<{ name: string }>(`select nspname as name from pg_namespace where nspname like 'trial\\_pv\\_%'`)).map(
    (r) => r.name,
  );

pgTest("a draft's SQL is tried by a role that can do nothing else in the database", async () => {
  const { blankPostgres } = await loadPg();
  const { role, trialSql } = await trialRole();
  const schema = fresh();
  const theirs = fresh();
  await sql.unsafe(`create schema "${theirs}"; create table "${theirs}".secret (words text)`);
  await sql.unsafe(`create function "${theirs}".tell() returns text security definer language sql as 'select 1::text'`);
  await sql.unsafe(`revoke all on function "${theirs}".tell() from public`);
  const b = await blankPostgres(sql, { port: 0, schema, root: ROOT, trialSql });
  try {
    await b.s.write(1, draft({ "a.sql": "create view a_one as select 1 as n" }));
    expect((await tested(schema, 1)).fails).toBe(0);
    const may = [
      ["alter role R createrole", "alter role R nocreaterole"],
      ["alter role R createdb", "alter role R nocreatedb"],
      ["alter role R bypassrls", "alter role R nobypassrls"],
      ["alter role R replication", "alter role R noreplication"],
      ["grant pg_read_server_files to R", "revoke pg_read_server_files from R"],
      [
        `grant usage on schema "${theirs}" to R; grant select on "${theirs}".secret to R`,
        `revoke select on "${theirs}".secret from R`,
      ],
      [`grant execute on function "${theirs}".tell() to R`, `revoke execute on function "${theirs}".tell() from R`],
    ].map((pair) => pair.map((text) => text.replaceAll(/\bR\b/g, `"${role}"`)));
    let n = 1;
    for (const [give, take] of may) {
      await sql.unsafe(give!);
      await b.s.write(1, draft({ "a.sql": `create view a_one as select ${++n} as n` }, 1));
      expect([give, (await tested(schema, 1, n)).tested]).toEqual([
        give,
        expect.stringContaining("POSTGRES_TRIAL_URL"),
      ]);
      await sql.unsafe(take!);
    }
    await b.s.write(1, draft({ "a.sql": "create view a_one as select 0 as n" }, 1));
    expect((await tested(schema, 1, n + 1)).fails).toBe(0);
  } finally {
    await b.stop();
  }
});

pgTest(
  "a draft that names one of the database's other schemas is refused, and one made since it was tried",
  async () => {
    const { blankPostgres } = await loadPg();
    const { trialSql } = await trialRole();
    const [schema, theirs, later] = [fresh(), fresh(), fresh()];
    await sql.unsafe(`create schema "${theirs}"; create table "${theirs}".secret (words text)`);
    const b = await blankPostgres(sql, { port: 0, schema, root: ROOT, trialSql });
    try {
      // plpgsql reads a function's body as it runs, so nothing but its text says where it would write
      const reads = (from: string) => ({
        "a.sql": `create or replace function a_reads() returns void language plpgsql as $$ begin
        perform 1 from generate_series(1, 2) n, ${from}.secret; end $$;`,
      });
      await b.s.write(1, draft(reads(theirs)));
      const said = await tested(schema, 1);
      expect([said.fails, said.tested]).toEqual([
        1,
        expect.stringContaining("a.sql: an assembly doesn't name another schema"),
      ]);
      await b.s.write(1, draft(reads(later), 1));
      expect(await tested(schema, 1, 2)).toMatchObject({ fails: 0 });
      await sql.unsafe(`create schema "${later}"`);
      await expect(approve(b, 1)).rejects.toThrow(`\`${later}\` is one in this database`);
    } finally {
      await b.stop();
    }
  },
);

pgTest("a copy that can't be dropped doesn't keep the others", async () => {
  const { sweepTrialSchemas } = await import("../../../../src/building/postgres/copy.ts");
  const { role, trialSql } = await trialRole();
  const old = (3_600).toString(36);
  const name = (first: string) => `trial_bg_${old}_${first}${randomBytes(5).toString("hex")}`;
  const [kept, goes] = [name("00"), name("ff")];
  await sql.unsafe(`create schema "${kept}"; create schema "${goes}" authorization "${role}"`);
  try {
    expect(await sweepTrialSchemas(trialSql)).toEqual([goes]);
    expect((await rows(`select 1 from pg_namespace where nspname = '${goes}'`)).length).toBe(0);
  } finally {
    await sql.unsafe(`drop schema if exists "${kept}" cascade; drop schema if exists "${goes}" cascade`);
  }
});

pgTest("what Postgres says of a failure is told without a value only a row holds", async () => {
  const { blankPostgres } = await loadPg();
  const { trialSql } = await trialRole();
  const schema = fresh();
  const b = await blankPostgres(sql, { port: 0, schema, root: ROOT, trialSql });
  const p = await owner(b);
  try {
    await sql.unsafe(`create table "${schema}".entry (words text)`);
    // it runs while each is a number, and `cre` is no word of its SQL's, though `create` is
    await b.s.write(
      1,
      draft({
        "a.migration.sql":
          "alter table entry alter column words type integer using words::integer; create table z (n integer)",
      }),
    );
    expect((await tested(schema, 1)).fails).toBe(0);
    await sql.unsafe(`insert into "${schema}".entry values ('cre')`);
    p.send({ try: 1, open: "members" });
    expect(await p.refused()).toBe('a.migration.sql: invalid input syntax for type integer: "…"');
    await expect(approve(b, 1)).rejects.toThrow('a.migration.sql: invalid input syntax for type integer: "…"');
    await b.s.write(
      1,
      draft(
        {
          "a.migration.sql":
            "alter table entry alter column words type integer using words::integer; create table z (n text)",
        },
        1,
      ),
    );
    expect((await tested(schema, 1, 2)).tested).toContain('invalid input syntax for type integer: "…"');
  } finally {
    p.ws.close();
    await b.stop();
  }
});

pgTest("an assembly named by no number is none", async () => {
  const { blankPostgres } = await loadPg();
  const b = await blankPostgres(sql, { port: 0, schema: fresh(), root: ROOT });
  const p = await owner(b);
  try {
    p.send({ try: "mine", open: "members" });
    expect(await p.refused()).toBe("that assembly isn't there to try: it is approved, or taken away");
    await expect(
      b.s.write(1, {
        doc: "assemblies",
        kind: "an-assembly",
        key: "mine",
        fields: { approve: { draft: 1, version: 0 } },
      }),
    ).rejects.toThrow("nothing changed");
  } finally {
    p.ws.close();
    await b.stop();
  }
});

pgTest("a Preview whose page has gone is taken away, and one page's are made in turn", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  let copies = 0;
  let held: Promise<void> | undefined;
  const slow = slowed(sql, async (how) => {
    if (how !== "isolation level repeatable read") return;
    copies++;
    await held;
  });
  const b = await blankPostgres(slow, { port: 0, schema, root: ROOT });
  try {
    await b.s.write(1, draft({ "a-one.js": JS }));
    expect((await tested(schema, 1)).fails).toBe(0);
    const before = new Set(await previews());
    const made = async () => (await previews()).filter((name) => !before.has(name));

    const p = await owner(b);
    copies = 0;
    p.send({ try: 1, open: "members" });
    p.send({ try: 1, open: "code" });
    await until(() => p.told.filter((m) => m.opened).length === 2, "both docs are open in Preview");
    expect([copies, (await made()).length]).toEqual([1, 1]);
    p.ws.close();
    await until(async () => !(await made()).length, "its copy goes with it");

    const { promise, resolve } = Promise.withResolvers<void>();
    held = promise;
    const q = await owner(b);
    copies = 0;
    q.send({ try: 1, open: "members" });
    await until(() => copies === 1, "a copy is begun");
    q.ws.close();
    await until(() => b.server.pendingWebSockets === 0, "its page has gone");
    resolve();
    await until(async () => (await made()).length > 0, "the copy is made");
    await until(async () => !(await made()).length, "and is taken away");
  } finally {
    await b.stop();
  }
});

pgTest("a Preview is any server's: its code, a file, and an agent that joins it", async () => {
  const { blankPostgres } = await loadPg();
  const { trialSql } = await trialRole();
  const schema = fresh();
  const dir = mkdtempSync(`${tmpdir()}/catboat-preview-`);
  let down = false;
  const failing = slowed(trialSql, (how) => {
    if (down && typeof how === "function") throw new Error("the copy can't be reached");
  });
  const start = (by: typeof sql) =>
    blankPostgres(sql, { port: 0, schema, root: ROOT, trialSql: by, store: folder(dir) });
  const a = await start(trialSql);
  const b = await start(failing);
  const p = await owner(a);
  const [migration, ...views] = NOTES.split(";\n");
  try {
    await a.s.write(
      1,
      draft({
        "a-one.js": JS,
        "notes.migration.sql": migration!,
        "notes.sql": views.join(";\n"),
      }),
    );
    expect(await tested(schema, 1)).toMatchObject({ fails: 0 });
    const kept = await fetch(new URL("/file/hello.txt", a.server.url), {
      method: "PUT",
      headers: { cookie: `link=${ROOT}`, origin: a.server.url.origin },
      body: "hello",
    });
    const file = await kept.text();

    p.send({ try: 1, open: "notes" });
    const opened = await until(() => p.told.find((m) => m.trial), "the page has its Preview");
    const [trial, pass] = [opened.trial as string, opened.pass as string];
    p.send({ try: 1, doc: "notes", kind: "a-note", fields: { text: file } });
    await until(() => p.told.some((m) => (m.fields as { text?: string })?.text === file), "it holds the file");

    const code = () => fetch(new URL(`/code/try/${pass}/a-one.js`, b.server.url));
    const read = () => fetch(new URL(`/file/${file}?doc=notes&pass=${pass}`, b.server.url));
    expect(await (await code()).text()).toBe(JS);
    const agent = async (args: object) => {
      const res = await fetch(new URL(b.writer, b.server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "add_thing", arguments: { trial, doc: "notes", kind: "a-note", ...args } },
        }),
      });
      return ((await res.json()) as { result: { isError?: boolean; content: { text: string }[] } }).result;
    };
    // a copy that can't be reached is asked for again the next time
    down = true;
    expect(await agent({ fields: { text: "unreached" } })).toHaveProperty("isError", true);
    down = false;
    expect(await (await read()).text()).toBe("hello");
    expect(await agent({ fields: { text: "from another server" } })).not.toHaveProperty("isError");
    await until(
      () => p.told.some((m) => m.try === 1 && (m.fields as { text?: string })?.text === "from another server"),
      "the page is told what the agent wrote",
    );
    expect(await rows(`select to_regclass('"${schema}".note') as live`)).toEqual([{ live: null }]);

    // and gone with its page, on both
    p.ws.close();
    await until(async () => !(await rows(`select 1 from "${schema}".catboat_preview`)).length, "it ends");
    expect([(await code()).status, (await read()).status]).toEqual([401, 401]);
    expect((await agent({ fields: { text: "late" } })).content[0]!.text).toContain("This trial ended");
  } finally {
    p.ws.close();
    await a.stop();
    await b.stop();
  }
});

pgTest("a Preview goes on as its page does, once the page's link is replaced", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const b = await blankPostgres(sql, { port: 0, schema, root: ROOT });
  try {
    await b.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
    const [bob] = await rows<{ member: number; token: string }>(
      `select member, token from "${schema}".catboat_link order by id desc limit 1`,
    );
    await b.s.write(1, draft({ "a-one.js": JS }));
    expect(await tested(schema, 1)).toMatchObject({ fails: 0 });
    const p = await owner(b, bob!.token);
    p.send({ try: 1, open: "code" });
    const { pass } = await until(() => p.told.find((m) => m.pass), "the page has its Preview");
    const code = async () => (await fetch(new URL(`/code/try/${String(pass)}/a-one.js`, b.server.url))).status;
    expect(await code()).toBe(200);
    p.send({ doc: "members", kind: "a-member", key: bob!.member, fields: { replace: 1 }, mark: 1 });
    await until(() => p.told.some((m) => m.done === 1), "its link is replaced");
    expect(await code()).toBe(401);
    p.send({ try: 1, open: "members" });
    await until(() => p.told.some((m) => m.try === 1 && m.doc === "members" && m.opened), "it says something more");
    expect(await code()).toBe(200);
    p.ws.close();
  } finally {
    await b.stop();
  }
});

pgTest("a pass is gone with its page, and one that can't be taken away is said", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const b = await blankPostgres(sql, { port: 0, schema, root: ROOT });
  const passes = async () => (await rows(`select 1 from "${schema}".catboat_pass`)).length;
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    const p = await owner(b);
    p.send({ open: "code" });
    await until(() => p.told.some((m) => m.codePass), "it is given a pass");
    expect(await passes()).toBe(1);
    p.ws.close();
    await until(async () => !(await passes()), "it goes with its page");

    const q = await owner(b);
    q.send({ open: "code" });
    await until(() => q.told.some((m) => m.codePass), "another is given one");
    await sql.unsafe(`alter table "${schema}".catboat_pass rename to pass_gone`);
    q.ws.close();
    await until(() => error.mock.calls.length, "it is said");
    expect(error).toHaveBeenCalledWith("taking away what a page left failed:", expect.any(String));
  } finally {
    error.mockRestore();
    await b.stop();
  }
});

pgTest("what a draft reads in Preview, and does as it is approved, is given a time to end", async () => {
  const { blankPostgres } = await loadPg();
  const { trialSql } = await trialRole();
  const schema = fresh();
  const b = await blankPostgres(sql, { port: 0, schema, root: ROOT, trialSql, timeout: 500 });
  const p = await owner(b);
  const LONG = "(select count(*) from entry e, generate_series(1, e.n))";
  try {
    await sql.unsafe(`create table "${schema}".entry (n bigint); insert into "${schema}".entry values (1)`);
    await b.s.write(
      1,
      draft({
        "a.sql": `create view doc_long (who, doc, kind, key, fields) as
          select a.who, 'long'::text, 'a-count'::text, 1, jsonb_build_object('n', ${LONG}) from asks a`,
      }),
    );
    expect((await tested(schema, 1)).tested).toStartWith("It runs");
    await b.s.write(1, draft({ "b.migration.sql": `create table counted as select ${LONG} as n` }));
    expect((await tested(schema, 2)).tested).toStartWith("It runs");
    await sql.unsafe(`update "${schema}".entry set n = 100000000000`);
    p.send({ try: 1, open: "long" });
    expect(await p.refused()).toContain("statement timeout");
    await expect(approve(b, 2)).rejects.toThrow("statement timeout");
  } finally {
    p.ws.close();
    await b.stop();
  }
});

pgTest("a draft's scripts are read in a process of their own, given a time to end", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const b = await blankPostgres(sql, { port: 0, schema, root: ROOT, timeout: 1 });
  try {
    await b.s.write(1, draft({ "a-one.js": JS }));
    expect((await tested(schema, 1)).tested).toBe("It fails on a copy of the store: it didn't end in 0.001 seconds");
  } finally {
    await b.stop();
  }
});

pgTest("a draft another server left is tried by Postgres's clock, not this server's", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const first = await blankPostgres(sql, { port: 0, schema, root: ROOT });
  await first.s.write(1, draft({ "a-one.js": JS }));
  await tested(schema, 1);
  await first.stop();
  await sql.unsafe(`update "${schema}".catboat_assembly set tested = null, fails = null,
    trying_until = extract(epoch from now()) * 1000 - 1`);
  setSystemTime(new Date(Date.now() - 3_600_000)); // this server's is an hour behind
  try {
    const b = await blankPostgres(sql, { port: 0, schema, root: ROOT });
    try {
      expect((await tested(schema, 1)).fails).toBe(0);
    } finally {
      await b.stop();
    }
  } finally {
    setSystemTime();
  }
});

pgTest(
  "a draft that says who is let in, or who reads the trail, without a column catboat asks for fails its trial",
  async () => {
    const { blankPostgres } = await loadPg();
    const { trialSql } = await trialRole();
    const b = await blankPostgres(sql, { port: 0, schema: fresh(), root: ROOT, trialSql, trail: true });
    try {
      // replacing `auditors` or `link` with wrong columns fails cleanly on Postgres (dependent views require their columns)
      await b.s.write(1, draft({ "a.sql": `create or replace view auditors (who) as select who from asks;` }));
      const [{ id }] = (await rows<{ id: number }>(
        `select max(id)::int as id from "${b.store.schema}".catboat_assembly`,
      )) as [{ id: number }];
      expect(await tested(b.store.schema, id)).toMatchObject({
        fails: 1,
        tested: expect.stringContaining("cannot change name of view column"),
      });
      await b.s.write(
        1,
        draft({ "b.sql": `create or replace view link (token, who) as select token, who from member_links;` }),
      );
      const [{ id: id2 }] = (await rows<{ id: number }>(
        `select max(id)::int as id from "${b.store.schema}".catboat_assembly`,
      )) as [{ id: number }];
      expect(await tested(b.store.schema, id2)).toMatchObject({
        fails: 1,
        tested: expect.stringContaining("cannot drop columns from view"),
      });
    } finally {
      await b.stop();
    }
  },
);

pgTest("the whole app an agent is shown is one, in PostgreSQL's SQL", async () => {
  const { blankPostgres, postgresAssemblies } = await loadPg();
  const { trialSql } = await trialRole();
  const b = await blankPostgres(sql, { port: 0, schema: fresh(), root: ROOT, trialSql });
  try {
    const { instructions } = postgresAssemblies.words;
    // it is said first which SQL is written here, and SQLite's isn't shown beside it
    expect(instructions).toStartWith("## This app is on PostgreSQL");
    for (const lite of ["json_object(", "raise(abort"]) expect(instructions).not.toContain(lite);
    await b.s.write(1, draft(shown(instructions)));
    expect(await tested(b.store.schema, 1)).toMatchObject({ fails: 0 });
    await approve(b, 1);
    await b.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    const sam = (await b.s.read(1, "members")).find((t) => t.fields?.name === "Sam")!.key as number;
    const job = { doc: "jobs", kind: "a-job" };
    await b.s.write(1, { ...job, fields: { words: " Sweep the stairs " } });
    await b.s.write(sam, { ...job, key: 1, fields: { done: 1 } });
    expect(await b.s.read(1, "jobs")).toMatchObject([
      { kind: "a-job", key: 1, fields: { words: "Sweep the stairs", done: 1, by: "Root", mine: 1 } },
    ]);
    await expect(b.s.write(sam, { ...job, key: 1 })).rejects.toThrow("only who added a job takes it away");
    await expect(b.s.write(sam, { ...job, fields: {} })).rejects.toThrow("a job needs words");
    await b.s.write(1, { ...job, key: 1 });
    expect(await b.s.read(1, "jobs")).toEqual([]);
  } finally {
    await b.stop();
  }
});

pgTest(
  "a trial says which table a doc reads whole, however few its rows, and not one it finds by an index",
  async () => {
    const { blankPostgres } = await loadPg();
    const { trialSql } = await trialRole();
    const b = await blankPostgres(sql, { port: 0, schema: fresh(), root: ROOT, trialSql });
    const doc = (name: string) => `create view doc_${name} (who, doc, kind, key, fields) as
    select a.who, '${name}/' || a.member, 'a-note', to_jsonb(n.id), jsonb_build_object('words', n.words)
    from asks a join ${name} n on n.member = a.member;`;
    try {
      await b.s.write(
        1,
        draft({
          "notes.migration.sql": `create table slow (id serial primary key, member integer, words text);
          create table quick (id serial primary key, member integer, words text);
          create index quick_member on quick (member);`,
          "notes.sql": `${doc("slow") + doc("quick")}
            create view doc_roster (who, doc, kind, key, fields) as
            select '1', 'roster', 'a-person', to_jsonb(id), jsonb_build_object('name', name) from member
            where length(name) > 0;`,
        }),
      );
      const { tested: said, fails } = await tested(b.store.schema, 1);
      expect(fails).toBe(0);
      expect(said).toContain("doc_slow: one part, no sort, reads every row of slow.");
      expect(said).toContain("doc_quick: one part, no sort.");
      // the members too, where the doc itself reads them all, and not where it asks who is asking
      expect(said).toContain("doc_roster: one part, no sort, reads every row of member.");
    } finally {
      await b.stop();
    }
  },
);

pgTest(
  "a copy that somebody is reading still is dropped at the second try, and no other fault is tried again",
  async () => {
    const { dropTrialSchema } = await import("../../../../src/building/postgres/copy.ts");
    const drop = async (errno: string, times: number) => {
      let tries = 0;
      const unsafe = async () => {
        if (++tries <= times) throw Object.assign(new Error("no"), { errno });
      };
      await dropTrialSchema({ unsafe } as never, "trial_pv_1").catch(() => tries--);
      return tries;
    };
    expect([await drop("40P01", 1), await drop("42501", 1)]).toEqual([2, 0]);
  },
);

pgTest("a Preview that ends as another server opens its copy is refused there as one that has ended", async () => {
  const { blankPostgres } = await loadPg();
  const { onCopy } = await import("../../../../src/runtime/feature.ts");
  const schema = fresh();
  const [a, b] = [
    await blankPostgres(sql, { port: 0, schema, root: ROOT }),
    await blankPostgres(sql, { port: 0, schema, root: ROOT }),
  ];
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    await a.s.write(1, draft({ "a-one.js": JS }));
    expect(await tested(schema, 1)).toMatchObject({ fails: 0 });
    const p = await owner(a);
    p.send({ try: 1, open: "code" });
    const { pass } = await until(() => p.told.find((m) => m.pass), "the page has its Preview");
    let hasEnded = false;
    onCopy(b.s, async () => {
      if (hasEnded) await sql.unsafe(`delete from "${schema}".catboat_preview`);
      throw new Error("its copy couldn't be opened");
    });
    const { verifyPgPass } = await import("../../../../src/features/people/links/postgres/pass.ts");
    const opened = () => verifyPgPass(b.s.store as PostgresDocStore, b.s, String(pass), "file");
    await expect(opened()).rejects.toThrow("its copy couldn't be opened");
    hasEnded = true;
    expect(await opened()).toBeUndefined();
    p.ws.close();
  } finally {
    await a.stop();
    await b.stop();
    error.mockRestore();
  }
});
