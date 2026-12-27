// Live PostgreSQL tests for `sqliteToPostgres` (`blank:to-postgres`): end-to-end SQLite Blank -> PostgreSQL
// migration preserving members, sealed `LINK_KEY` tokens, files, audit trail, app tables, named checks, FKs,
// indexes, sequences, and live JS/CSS + SQLite SQL export, plus edge-case type/warning and CLI coverage.
import { Database } from "bun:sqlite";
import { afterAll, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SQL } from "bun";
import { app, database } from "catboat/app";
import { folder } from "catboat/files";

import { write as carried } from "../../../../examples/assemblies/carry.ts";
import { blank } from "../../../../examples/blank/server.ts";
import { loadPg, pgTest, POSTGRES_URL } from "../../../pg.ts";
import { until } from "../../../until.ts";

const ROOT = new URL("../../../..", import.meta.url).pathname;

const createdSchemas: string[] = [];
const tmpPaths: string[] = [];

function mkTmp(tag: string) {
  const p = `${tmpdir()}/catboat-pg-migrate-${tag}-${process.pid}-${Date.now()}`;
  tmpPaths.push(p);
  return p;
}

afterAll(async () => {
  for (const p of tmpPaths) {
    rmSync(p, { recursive: true, force: true });
    for (const suf of ["", "-wal", "-shm"]) rmSync(`${p}${suf}`, { force: true });
  }
  if (!POSTGRES_URL || !createdSchemas.length) return;
  const sql = new SQL(POSTGRES_URL);
  try {
    for (const s of createdSchemas) await sql.unsafe(`drop schema if exists "${s}" cascade`);
  } finally {
    await sql.close();
  }
});

async function waitAssemblySqlite(db: Database) {
  return until(async () => {
    const row = db
      .query<{ id: number; draft: number; tested: string | null; fails: number | null }, []>(
        `select id, draft, tested, fails from catboat_assembly where approved is null order by id desc limit 1`,
      )
      .get();
    return row?.tested != null ? row : undefined;
  }, "the assembly, tried");
}

async function waitAssemblyPg(sql: SQL, schema: string) {
  return until(async () => {
    const [row] = (await sql.unsafe(
      `select id, draft, tested, fails from "${schema}".catboat_assembly where approved is null order by id desc limit 1`,
    )) as { id: number; draft: number; tested: string | null; fails: number | null }[];
    return row?.tested != null ? row : undefined;
  }, "the assembly, tried");
}

pgTest(
  "sqliteToPostgres migrates a sealed SQLite Blank app (members, links, files, trail, tables, code) to live blankPostgres",
  async () => {
    const { blankPostgres, sqliteToPostgres } = await loadPg();
    const schema = `cb_mig_e2e_${process.pid}_${Date.now()}`;
    createdSchemas.push(schema);

    const base = mkTmp("e2e");
    const sqlitePath = `${base}.sqlite`;
    const srcFilesDir = `${base}-files-src`;
    const dstFilesDir = `${base}-files-dst`;
    const outDir = `${base}-export`;
    tmpPaths.push(sqlitePath, srcFilesDir, dstFilesDir, outDir);

    const secret = "migrate-test-link-key-32-bytes!!";
    let adaToken: string;
    let writerToken: string;
    let uploadedName: string;
    // 1. Build a real SQLite Blank app with sealed LINK_KEY, TRAIL=1, members, file upload, and live assembly.
    const sq = blank(sqlitePath, {
      port: 0,
      root: "root-mig-tok",
      secret,
      writer: "writer-mig-tok",
      trail: true,
      store: folder(srcFilesDir),
    });
    try {
      writerToken = sq.writer.slice("/mcp/".length);
      // Invite Ada and record her sealed sign-in link + an agent link for her.
      await sq.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Ada" } });
      const membersBefore = await sq.s.read(1, "members");
      const ada = membersBefore.find((t) => t.kind === "a-member" && t.fields?.name === "Ada")!;
      adaToken = String(ada.fields!.path).slice("/in/".length);
      const adaId = ada.key as number;
      // Confirm SQLite actually stored Ada's token sealed at rest.
      const storedAda = sq.db
        .query<{ token: string }, [number]>(`select token from catboat_link where member = ? and label is null`)
        .get(adaId)!;
      expect(storedAda.token).toStartWith("sealed.");
      await sq.s.write(adaId, { doc: "members", kind: "a-link", fields: { name: "AdaBot" } });

      // Upload a file through Blank's `/file/:name` route.
      const origin = `http://127.0.0.1:${sq.server.port}`;
      const upRes = await fetch(`${origin}/file/note.txt`, {
        method: "PUT",
        headers: { cookie: `link=root-mig-tok`, origin },
        body: "hello migrated file",
      });
      expect(upRes.status).toBe(201);
      uploadedName = await upRes.text();
      expect(uploadedName).toStartWith("file:");

      // Approve a SQLite assembly with tables, FKs, named checks (incl. glob & trim), index, JS, CSS, and SQL.
      await sq.s.write(1, {
        doc: "assemblies",
        kind: "an-assembly",
        fields: {
          says: "Notes list with attachments.",
          code: {
            "notes.migration.sql": `
              create table note (
                id integer primary key,
                owner integer not null references member on delete cascade,
                title text constraint "a note needs a title" check (title is not null and trim(title) <> ''),
                file text references catboat_file(name) constraint "a file starts with file:" check (file is null or file glob 'file:*'),
                created text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
              );
              create index note_owner on note (owner);
            `,
            "notes.sql": `
              create view doc_notes (who, doc, kind, key, fields) as
              select a.who, 'notes', 'a-note', n.id, json_object('title', n.title, 'file', n.file)
              from asks a join note n on n.owner = a.member;
              create trigger add_note instead of insert on doc_notes
              when new.kind = 'a-note' begin
                insert into note (owner, title, file)
                values ((select member from asks where who = new.who), new.fields ->> 'title', new.fields ->> 'file');
              end;
            `,
            "a-note.js": `export const kind = "a-note";`,
            "notes.css": `a-note { display: block; }`,
            "notes.md": `Notes with attachments.`,
          },
        },
      });
      const tested = await waitAssemblySqlite(sq.db);
      expect(tested.fails).toBe(0);
      await sq.s.write(1, {
        doc: "assemblies",
        kind: "an-assembly",
        key: tested.id,
        fields: { approve: { draft: tested.draft, version: 0 } },
      });

      // Write real app data on SQLite (with the uploaded file attached!).
      await sq.s.write(1, { doc: "notes", kind: "a-note", fields: { title: "First note", file: uploadedName } });
      await sq.s.write(adaId, { doc: "notes", kind: "a-note", fields: { title: "Ada note" } });
    } finally {
      await sq.server.stop(true);
      await sq.s.drain();
      await Bun.sleep(20);
      sq.db.close();
    }

    // 2. Migrate SQLite Blank -> PostgreSQL schema + destination file store + export folder.
    const sql = new SQL(POSTGRES_URL!);
    try {
      const res = await sqliteToPostgres(sqlitePath, sql, {
        schema,
        outDir,
        filesFrom: folder(srcFilesDir),
        filesTo: folder(dstFilesDir),
      });
      expect(res.schema).toBe(schema);
      expect(res.members).toBe(2);
      expect(res.links).toBe(4); // Root, Writer, Ada, AdaBot
      expect(res.accounts).toBe(0);
      expect(res.sessions).toBe(0);
      expect(res.files).toBe(1);
      expect(res.filesCopied).toBe(1);
      expect(res.trail).toBeGreaterThan(0);
      expect(res.tables).toEqual([{ name: "note", rows: 2 }]);
      expect(res.exported.code).toEqual(["a-note.js", "notes.css", "notes.md"]);
      expect(res.exported.sql).toEqual(["views.sql"]);
      expect(res.exported.outDir).toBe(outDir);
      expect(res.warnings).toEqual([]);

      // Check exported bundle contents.
      expect(await Bun.file(join(outDir, "a-note.js")).text()).toBe(`export const kind = "a-note";`);
      expect(await Bun.file(join(outDir, "notes.css")).text()).toBe(`a-note { display: block; }`);
      expect(await Bun.file(join(outDir, "notes.md")).text()).toBe(`Notes with attachments.`);
      expect(await Bun.file(join(outDir, "sqlite-sql", "views.sql")).text()).toContain("json_object");
      expect((await Bun.file(join(outDir, "sqlite-sql", "tables.sql")).text()).toLowerCase()).toContain(
        "create table note",
      );
      expect(await Bun.file(join(outDir, "MIGRATE.md")).text()).toContain("Write each file of `sqlite-sql/`");
      expect(await Bun.file(join(outDir, "places.json")).json()).toEqual(["a-note.js", "notes.css", "notes.md"]);

      // Verify translated named check constraints are active on PostgreSQL!
      await expect(sql.unsafe(`insert into "${schema}".note (owner, title) values (1, '   ')`)).rejects.toThrow(
        "a note needs a title",
      );
      await expect(
        sql.unsafe(`insert into "${schema}".note (owner, title, file) values (1, 'ok', 'bad-ref')`),
      ).rejects.toThrow("a file starts with file:");

      // 3. Boot live `blankPostgres` directly on the migrated schema with the SAME LINK_KEY, migrated files, and isolated `trialSql`!
      const trialRole = `cb_mig_trial_${randomBytes(6).toString("hex")}`;
      const trialPass = `pw_${randomBytes(8).toString("hex")}`;
      await sql.unsafe(
        `create role "${trialRole}" login password '${trialPass}' nosuperuser nocreatedb nocreaterole noinherit`,
      );
      await sql.unsafe(`revoke all on schema public from "${trialRole}"`);
      const dbRows = (await sql`select current_database() as db`) as { db: string }[];
      await sql.unsafe(`grant connect on database "${dbRows[0]!.db}" to "${trialRole}"`);
      const trialUrl = new URL(POSTGRES_URL!);
      trialUrl.username = trialRole;
      trialUrl.password = trialPass;
      const trialSql = new SQL(trialUrl.toString());
      const pgBlank = await blankPostgres(sql, {
        port: 0,
        schema,
        root: "root-mig-tok",
        secret,
        writer: writerToken,
        trail: true,
        trialSql,
        store: folder(dstFilesDir),
      });
      try {
        // Existing sealed member and agent links work immediately without re-issuing.
        expect(await pgBlank.s.whoHas("root-mig-tok")).toBe(1);
        expect(await pgBlank.s.whoHas(adaToken)).toBe(2);
        expect(await pgBlank.s.whoHas(writerToken, true)).toStartWith("agent/");

        // Identity sequences are synced: adding a new member gets id 3 cleanly.
        await pgBlank.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
        const membersAfter = await pgBlank.s.read(1, "members");
        expect(membersAfter.some((t) => t.kind === "a-member" && t.fields?.name === "Bob" && t.key === 3)).toBe(true);

        // 4. Write translated PostgreSQL `notes.sql` into `outDir`, push via `blank:in`, test & approve!
        await Bun.write(
          join(outDir, "notes.sql"),
          `
          create or replace view doc_notes (who, doc, kind, key, fields) as
          select a.who, 'notes'::text, 'a-note'::text, to_jsonb(n.id),
            jsonb_build_object('title', n.title, 'file', n.file)
          from asks a join note n on n.owner = a.member;

          create or replace function add_note_fn() returns trigger language plpgsql as $$
          declare v_member integer;
          begin
            select member into v_member from asks where who = new.who;
            insert into note (owner, title, file)
            values (v_member, new.fields ->> 'title', new.fields ->> 'file');
            return new;
          end;
          $$;
          create trigger add_note instead of insert on doc_notes
          for each row execute function add_note_fn();
          `,
        );

        const door = `http://127.0.0.1:${pgBlank.server.port}${pgBlank.writer}`;
        await carried(door, outDir, "PostgreSQL views and triggers");
        const pgTested = await waitAssemblyPg(sql, schema);
        expect(pgTested.fails).toBe(0);
        // SQLite was at version 1, so monotonic migration marker starts Postgres at version 1 -> approving bumps to 2!
        await pgBlank.s.write(1, {
          doc: "assemblies",
          kind: "an-assembly",
          key: pgTested.id,
          fields: { approve: { draft: pgTested.draft, version: 1 } },
        });
        const [verRow] = (await sql.unsafe(
          `select max(version)::int as v from "${schema}".catboat_assembly where approved is not null`,
        )) as { v: number }[];
        expect(verRow!.v).toBe(2);

        // Migrated rows + newly added row + migrated file download all work live on PostgreSQL!
        const rootNotes = await pgBlank.s.read(1, "notes");
        expect(rootNotes).toHaveLength(1);
        expect(rootNotes[0]!.fields).toEqual({ title: "First note", file: uploadedName });

        const adaNotes = await pgBlank.s.read(2, "notes");
        expect(adaNotes).toHaveLength(1);
        expect(adaNotes[0]!.fields).toEqual({ title: "Ada note", file: null });

        // Identity sequence on `note` is synced past migrated ids (no PK collision): adding a new note gets id > 2!
        await pgBlank.s.write(1, { doc: "notes", kind: "a-note", fields: { title: "On Postgres!" } });
        const rootNotes2 = await pgBlank.s.read(1, "notes");
        expect(rootNotes2).toHaveLength(2);
        const created = rootNotes2.find((n) => n.fields?.title === "On Postgres!")!;
        expect(Number(created.key)).toBeGreaterThan(2);

        // Migrated file downloads through `/file/:name?doc=notes`!
        const dlRes = await fetch(`http://127.0.0.1:${pgBlank.server.port}/file/${uploadedName}?doc=notes`, {
          headers: { cookie: "link=root-mig-tok" },
        });
        expect(dlRes.status).toBe(200);
        expect(await dlRes.text()).toBe("hello migrated file");
      } finally {
        await pgBlank.stop();
        await trialSql.close().catch(() => {});
        await sql.unsafe(`drop owned by "${trialRole}"`).catch(() => {});
        await sql.unsafe(`drop role if exists "${trialRole}"`).catch(() => {});
      }
    } finally {
      await sql.close();
    }
  },
);

pgTest("a check's pattern and trim are said as PostgreSQL says them, and its other words are left", async () => {
  const { extractNamedChecks, globToRegex } = await import("../../../../src/app/to-postgres/column-types.ts");
  expect(globToRegex("file:*?.txt[0-9][a\\b]+(x)")).toBe("^file:.*.\\.txt[0-9][a\\\\b]\\+\\(x\\)$");
  const expr = (check: string) =>
    extractNamedChecks(`create table t (a text constraint "a's check" check (${check}))`).map((c) => c.expr);
  expect(expr("a is not null and trim(a) <> '' and a glob 'a''*'")).toEqual([
    "a is not null and btrim(a) <> '' and a ~ '^a''.*$'",
  ]);
  expect(expr("a <> 'trim (it)' and a <> 'glob ''x'''")).toEqual(["a <> 'trim (it)' and a <> 'glob ''x'''"]);
  expect(expr("a <> '' -- constraint \"b\" check (a = ')')\n")).toEqual(["a <> ''"]);
});

/** A SQLite store with an owner, and what else is given it. */
function store(tag: string, more = "", owner = 1) {
  const path = `${mkTmp(tag)}.sqlite`;
  const db = new Database(path);
  db.run(`create table member (id integer primary key, name, inviter integer, agent integer default 0, said);
    insert into member (id, name) values (${owner}, 'Root');${more}`);
  db.close();
  return path;
}

pgTest("a move keeps each value as SQLite has it, says what it changed, and stops at what it can't keep", async () => {
  const { sqliteToPostgres } = await import("../../../../src/app/postgres/postgres.ts");
  const sql = new SQL(POSTGRES_URL!);
  let n = 0;
  const schema = () => {
    const name = `cb_mig_${process.pid}_${Date.now()}_${n++}`;
    createdSchemas.push(name);
    return name;
  };
  try {
    const at = schema();
    const long = "a_table_whose_name_takes_nearly_all_of_the_sixty_three_bytes";
    const { warnings } = await sqliteToPostgres(
      store(
        "values",
        `create table entry (id integer primary key, big integer, flag boolean, doc json, raw blob, words text, loose);
         insert into entry values
           (1, 9007199254740993, 'false', jsonb('{"a":[1]}'), 5, 'milk' || char(0) || 'eggs', 7),
           (2, null, 'yes', '{"b":2}', x'00ff', 'tea', 'x'),
           (3, -9007199254740993, 0, 12, 'raw', null, 1.5);
         create table ${long} (id integer primary key, one integer references entry, two integer references entry);
         create table catboatish (n integer);
         insert into catboatish values (1);`,
      ),
      sql,
      { schema: at },
    );
    expect(
      await sql.unsafe(
        `select id::int, big::text, flag, doc, encode(raw, 'hex') as raw, words, loose from "${at}".entry order by id`,
      ),
    ).toEqual([
      { id: 1, big: "9007199254740993", flag: false, doc: { a: [1] }, raw: "35", words: "milkeggs", loose: "7" },
      { id: 2, big: null, flag: true, doc: { b: 2 }, raw: "00ff", words: "tea", loose: "x" },
      { id: 3, big: "-9007199254740993", flag: false, doc: 12, raw: "726177", words: null, loose: "1.5" },
    ] as never);
    expect(warnings).toEqual([
      "table entry.words: took a NUL character out of its words, which PostgreSQL doesn't keep",
    ]);
    const [keys] = await sql.unsafe(
      `select count(*)::int as n from pg_constraint where conrelid = '"${at}".${long}'::regclass and contype = 'f'`,
    );
    expect(keys).toEqual({ n: 2 });
    expect(await sql.unsafe(`select n::int from "${at}".catboatish`)).toEqual([{ n: 1 }] as never);

    const stops = (path: string) => sqliteToPostgres(path, sql, { schema: schema() });
    await expect(
      stops(store("half", "create table entry (n integer); insert into entry values (1.5);")),
    ).rejects.toThrow("entry.n can't be moved: 1.5 isn't a whole number");
    await expect(
      stops(store("word", "create table entry (n integer); insert into entry values ('x');")),
    ).rejects.toThrow('entry can\'t be moved: invalid input syntax for type bigint: "x"');
    await expect(stops(store("owner", "", 2))).rejects.toThrow("no member 1");
  } finally {
    await sql.close();
  }
});

pgTest(
  "a move says the app's code is left behind where no folder is said, and writes in none it isn't given",
  async () => {
    const { sqliteToPostgres } = await import("../../../../src/app/postgres/postgres.ts");
    const sql = new SQL(POSTGRES_URL!);
    const live = (name: string) => `
    create table catboat_assembly_code (assembly integer, name, code);
    create table catboat_assembly_live (name, assembly integer, since integer);
    insert into catboat_assembly_code values (1, '${name}', 'x'), (1, 'a-list.js', 'y');
    insert into catboat_assembly_live values ('${name}', 1, 1), ('a-list.js', 1, 2);`;
    const move = (path: string, outDir?: string) => {
      const schema = `cb_mig_${process.pid}_${Date.now()}_code`;
      createdSchemas.push(schema);
      return sqliteToPostgres(path, sql, { schema, outDir });
    };
    try {
      const { warnings } = await move(store("code", live("lists.sql")));
      expect(warnings).toEqual(["left behind lists.sql, a-list.js: say a folder to have the app's code put there"]);
      const out = mkTmp("out");
      await expect(move(store("path", live("../beside.js")), out)).rejects.toThrow("../beside.js");
      expect(existsSync(out)).toBe(false);
    } finally {
      await sql.close();
    }
  },
);

pgTest(
  "sqliteToPostgres handles all SQLite types, defaults, FKs, FTS5/warnings, non-empty target refusal, and CLI subprocess",
  async () => {
    const { sqliteToPostgres } = await import("../../../../src/app/postgres/postgres.ts");

    const sql = new SQL(POSTGRES_URL!);
    try {
      // Invalid schema name error.
      await expect(sqliteToPostgres(":memory:", sql, { schema: "Bad-Schema!" })).rejects.toThrow(
        "schema must be a lowercase SQL identifier",
      );

      // Source DB missing `member` table.
      const noMemberPath = `${mkTmp("nomember")}.sqlite`;
      const emptyDb = new Database(noMemberPath);
      emptyDb.run(`create table other (id integer primary key)`);
      emptyDb.close();
      await expect(sqliteToPostgres(noMemberPath, sql, { schema: "public" })).rejects.toThrow(
        "source SQLite database has no member table",
      );

      // Rich synthetic SQLite DB covering every type, default, FK action, index kind, virtual table, and warning.
      const edgePath = `${mkTmp("edge")}.sqlite`;
      const srcFiles = mkTmp("edge-files-src");
      const dstFiles = mkTmp("edge-files-dst");
      const outDirJsOnly = mkTmp("edge-export-js");
      const outDirEmpty = mkTmp("edge-export-empty");
      const db = new Database(edgePath);
      db.run(`
        create table member (id integer primary key, name text unique, inviter integer references member, agent integer default 0, said text default '{}');
        insert into member (id, name, inviter) values (2, 'Child', 1), (1, 'Root', null);

        create table catboat_account (issuer text not null, subject text not null, member integer not null unique references member, primary key (issuer, subject));
        insert into catboat_account values ('https://id.test', 'sub-2', 2);
        create table catboat_auth (mode text primary key, at integer not null);
        insert into catboat_auth values ('accounts', 1700000000000);
        create table catboat_session (token text primary key, member integer not null references member, made integer not null, used integer not null default 0, sid text not null default '');
        insert into catboat_session values ('sess-1', 2, 1700000000000, 1700000001000, 'sid-1');

        create table catboat_file (name text primary key, who not null, size integer not null, at integer not null, unheld integer);
        insert into catboat_file values
          ('file:${"a".repeat(64)}.txt', '1', 3, 1000, null),
          ('file:${"b".repeat(64)}.txt', '1', 3, 1000, null),
          ('file:${"c".repeat(64)}.txt', '1', 3, 1000, null);

        -- Table A appears BEFORE table B to test second-pass untyped FK resolution (ref_b -> parent_b.id).
        create table child_a (
          id integer primary key,
          ref_b references parent_b on delete cascade on update restrict,
          ref_fts integer references fts_docs,
          big_id bigint,
          epoch_ms integer,
          ratio real,
          amount numeric,
          active boolean default 0,
          enabled boolean default 1,
          raw_blob blob,
          meta json default '{}',
          note text default 'hi',
          plain_untyped,
          ts_dt text default (datetime('now')),
          ts_ct text default current_timestamp,
          weird text default (lower('X')),
          code text unique,
          constraint "valid code" check (code is not null),
          constraint "sqlite only" check (typeof(code) = 'text')
        );
        create table parent_b (id integer primary key, label text check (label <> ''));
        create table comp_pk (a integer not null, b integer not null, primary key (a, b));
        create table comp_ref (x integer not null, y integer not null, foreign key (x, y) references comp_pk (a, b) on delete cascade);
        create virtual table fts_docs using fts5(body);
        create unique index child_a_uniq on child_a (ref_b, code);
        create index child_a_partial on child_a (code) where code is not null;

        insert into parent_b (id, label) values (10, 'P');
        insert into comp_pk (a, b) values (1, 2);
        insert into comp_ref (x, y) values (1, 2);
        insert into child_a (id, ref_b, ref_fts, big_id, epoch_ms, ratio, amount, active, enabled, raw_blob, meta, note, plain_untyped, code)
        values (1, 10, null, 9000000000, 1700000000000, 1.5, 12.34, 1, 0, X'6162', '{"k":1}', 'ok', 'plain', 'C1');
        insert into child_a (id, ref_b, raw_blob, meta, code)
        values (2, 10, 'textblob', 123, 'C2');

        -- Pure JS/CSS live assembly (no SQL) + 1 unapproved waiting draft to cover JS-only MIGRATE.md and draft warning.
        create table catboat_assembly (id integer primary key, says text, approved text, version integer);
        create table catboat_assembly_code (assembly integer, name text, code text);
        create table catboat_assembly_live (name text primary key, assembly integer, since integer);
        insert into catboat_assembly values (1, 'Clock', '2026-01-01T00:00:00Z', 3), (2, 'Pending', null, null);
        insert into catboat_assembly_code values (1, 'clock.js', 'export const x = 1;');
        insert into catboat_assembly_live values ('clock.js', 1, 1);
      `);
      db.close();

      // Prepare file stores: `a` already exists in dst (skip), `b` exists in src (copy), `c` missing from src (warn).
      const keyA = `${"a".repeat(64)}.txt`;
      const keyB = `${"b".repeat(64)}.txt`;
      await folder(dstFiles).file(keyA).write(new TextEncoder().encode("old"));
      await folder(srcFiles).file(keyB).write(new TextEncoder().encode("new"));

      const schema1 = `cb_mig_edge_${process.pid}_${Date.now()}`;
      createdSchemas.push(schema1);
      const res = await sqliteToPostgres(edgePath, sql, {
        schema: schema1,
        outDir: outDirJsOnly,
        filesFrom: folder(srcFiles),
        filesTo: folder(dstFiles),
      });
      expect(res.members).toBe(2);
      expect(res.accounts).toBe(1);
      expect(res.sessions).toBe(1);
      expect(res.files).toBe(3);
      expect(res.filesCopied).toBe(1);
      expect(res.exported.code).toEqual(["clock.js"]);
      expect(res.exported.sql).toEqual([]);
      expect(await Bun.file(join(outDirJsOnly, "MIGRATE.md")).text()).toContain(
        "1. Unset `BLANK`, and start Blank with `DATABASE_URL`",
      );
      expect(res.warnings.some((w) => w.includes("skipped virtual table fts_docs"))).toBe(true);
      expect(res.warnings.some((w) => w.includes("skipped partial or expression index child_a_partial"))).toBe(true);
      expect(res.warnings.some((w) => w.includes("skipped default"))).toBe(true);
      expect(res.warnings.some((w) => w.includes("skipped foreign key to unmigrated table fts_docs"))).toBe(true);
      expect(res.warnings.some((w) => w.includes('skipped check "sqlite only"'))).toBe(true);
      expect(res.warnings.some((w) => w.includes("skipped 1 unnamed check constraint"))).toBe(true);
      expect(res.warnings.some((w) => w.includes("skipped 1 unapproved waiting draft"))).toBe(true);
      expect(res.warnings.some((w) => w.includes("missing from source store"))).toBe(true);

      // Re-running into the now non-empty schema refuses cleanly!
      await expect(sqliteToPostgres(edgePath, sql, { schema: schema1 })).rejects.toThrow("already has 2 member(s)");

      // Minimal SQLite DB (only `member`, no optional tables, no live code) + empty outDir + CLI subprocess test.
      const minPath = `${mkTmp("min")}.sqlite`;
      const minDb = new Database(minPath);
      minDb.run(
        `create table member (id integer primary key, name text unique, inviter integer, agent integer default 0, said text default '{}')`,
      );
      minDb.run(`insert into member (id, name) values (1, 'Solo')`);
      minDb.close();

      const schema2 = `cb_mig_min_${process.pid}_${Date.now()}`;
      createdSchemas.push(schema2);
      const minRes = await sqliteToPostgres(minPath, sql, { schema: schema2, outDir: outDirEmpty });
      expect(minRes.members).toBe(1);
      expect(minRes.tables).toEqual([]);
      expect(minRes.exported.code).toEqual([]);
      expect(minRes.exported.sql).toEqual([]);
      expect(existsSync(join(outDirEmpty, "MIGRATE.md"))).toBe(true);
      expect(await Bun.file(join(outDirEmpty, "MIGRATE.md")).text()).toContain("Unset `BLANK`");

      // CLI subprocess end-to-end test (`bun examples/blank/to-postgres.ts ...`).
      const schemaCli = `cb_mig_cli_${process.pid}_${Date.now()}`;
      createdSchemas.push(schemaCli);
      const cliOut = mkTmp("cli-out");
      const cliDstFiles = mkTmp("cli-files-dst");
      const proc = Bun.spawnSync(
        [
          process.execPath,
          `${ROOT}examples/blank/to-postgres.ts`,
          edgePath,
          cliOut,
          "--schema",
          schemaCli,
          "--files-from",
          srcFiles,
          "--files-to",
          cliDstFiles,
        ],
        {
          cwd: ROOT,
          env: { ...process.env, POSTGRES_URL: "", DATABASE_URL: POSTGRES_URL! },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      expect(proc.exitCode).toBe(0);
      const parsed = JSON.parse(proc.stdout.toString()) as { schema: string; filesCopied: number; members: number };
      expect(parsed.schema).toBe(schemaCli);
      expect(parsed.members).toBe(2);
      expect(parsed.filesCopied).toBe(1);

      // CLI error when `--files-from` is passed without `--files-to` or `S3_BUCKET`.
      const badProc = Bun.spawnSync(
        [process.execPath, `${ROOT}examples/blank/to-postgres.ts`, minPath, "--files-from", srcFiles],
        { cwd: ROOT, env: { ...process.env, S3_BUCKET: "" }, stdout: "pipe", stderr: "pipe" },
      );
      expect(badProc.exitCode).not.toBe(0);
      expect(badProc.stderr.toString()).toContain("set S3_BUCKET");

      // the address is no argument: any program on the machine can read those
      const said = Bun.spawnSync([process.execPath, `${ROOT}examples/blank/to-postgres.ts`, minPath, POSTGRES_URL!], {
        cwd: ROOT,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(said.exitCode).not.toBe(0);
      expect(said.stderr.toString()).toContain("DATABASE_URL");
    } finally {
      await sql.close();
    }
  },
);

pgTest("the number of a member taken away before a move is given to nobody after it", async () => {
  const { sqliteToPostgres, postgresApp } = await import("../../../../src/app/postgres/postgres.ts");
  const sql = new SQL(POSTGRES_URL!);
  const schema = `cb_mig_${process.pid}_${Date.now()}_gone`;
  createdSchemas.push(schema);
  const path = `${mkTmp("gone")}.sqlite`;
  const db = database(path);
  const { s } = app(db, "", { root: "foo" });
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Brenda" } });
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  db.close();
  await sqliteToPostgres(path, sql, { schema });
  const moved = await postgresApp(sql, "", { schema, root: "foo" });
  await moved.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cara" } });
  const members = await moved.s.read(1, "members");
  expect(members.filter((m) => m.kind === "a-member").map((m) => Number(m.key))).toEqual([1, 3]);
  await moved.stop();
  await sql.close();
});
