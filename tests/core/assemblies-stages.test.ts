// `catboat/assemblies`: Stage 6/8 HTTP module routes, scoped passes, lost-instructions redaction, macro guards,
// preview expiry tombstones, and 0.3.x revert guards.
import { Database } from "bun:sqlite";
import { expect, setSystemTime, spyOn, test } from "bun:test";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { approve, assembly, edit, no, ran, settled } from "./assemblies-harness.ts";

const sql = "";

test("Stage 8 HTTP routes: /_catboat/:name, /code/v/:version/:name, /code/p/:pass/v/:version/:name, and /code/try/:pass/:name (todos 248, 272, 289, 293; review 056)", async () => {
  const { files, folder, paths } = await import("catboat/files");
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  const fileRoutes = files(t, folder(`${tmpdir()}/catboat-stage8-routes-${process.pid}`));
  const routes = { ...fileRoutes, ...w.serve(t, r) };
  const srv = Bun.serve({ port: 0, routes });
  const base = `http://localhost:${srv.port}`;

  // 1. /_catboat/:name serves bundled browser modules with CORS, ETag + no-cache on entrypoints, immutable on chunks,
  //    every relative chunk resolving cleanly, and transient build failure not poisoning the cache (review 056, finding 11)
  const { browserModules } = await import("../../src/browser-modules.ts");
  // No library or example source file may use Bun macros: Bun refuses to run macros from inside `node_modules`,
  // which breaks consumers such as `blueshed/blank`.
  const noMacros = new Bun.Transpiler({ loader: "ts", macro: false as never });
  for (const dir of ["src", "examples"]) {
    for (const rel of new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../../${dir}` })) {
      const text = await Bun.file(`${import.meta.dir}/../../${dir}/${rel}`).text();
      expect(() => noMacros.transformSync(text), `${dir}/${rel} uses a Bun macro`).not.toThrow();
    }
  }
  await expect(browserModules(async () => Promise.reject(new Error("transient")))).rejects.toThrow("transient");
  const allMods = await browserModules();
  let chunkName = "";
  for (const [modName, mod] of allMods) {
    if (mod.chunk) chunkName = modName;
    expect(mod.code).not.toMatch(/["']\/chunk-/);
    for (const [, rel] of mod.code.matchAll(/["']\.\/([^"']+\.js)["']/g)) {
      expect(allMods.has(rel!)).toBe(true);
      expect(modName).toBeTruthy();
    }
  }
  const modRes = await fetch(`${base}/_catboat/frame.js`);
  const etag = modRes.headers.get("etag")!;
  expect([
    modRes.status,
    modRes.headers.get("access-control-allow-origin"),
    modRes.headers.get("cache-control"),
    modRes.headers.get("content-type"),
    etag.startsWith('"cb-'),
  ]).toEqual([200, "*", "public, no-cache", "text/javascript; charset=utf-8", true]);
  expect(await modRes.text()).toContain("postMessage");
  // ETag revalidation returns 304 Not Modified on stable entrypoints
  const notMod = await fetch(`${base}/_catboat/frame.js`, { headers: { "if-none-match": etag } });
  expect([notMod.status, notMod.headers.get("etag"), notMod.headers.get("cache-control")]).toEqual([
    304,
    etag,
    "public, no-cache",
  ]);
  // Content-hashed split chunks are immutable
  const chunkRes = await fetch(`${base}/_catboat/${chunkName}`);
  expect([chunkRes.status, chunkRes.headers.get("cache-control")]).toEqual([
    200,
    "public, max-age=31536000, immutable",
  ]);
  expect((await fetch(`${base}/_catboat/missing.js`)).status).toBe(404);

  // Approve assembly 1 (a.js), assembly 2 (replaces a.js, adds b.js v2), assembly 3 (replaces b.js v3, removes a.js),
  // assembly 4 (restores a.js v4), plus draft assembly 5 (c.js)
  t.write(1, assembly({ "a.js": "export const v = 1;" }));
  await settled(on);
  t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  t.write(1, assembly({ "a.js": "export const v = 2;", "b.js": "export const b = 2;" }));
  await settled(on);
  t.write(1, edit(2, approve(1, 1)));
  await settled(on);
  t.write(1, assembly({ "a.js": "", "b.js": "export const b = 3;" }));
  await settled(on);
  t.write(1, edit(3, approve(1, 2)));
  await settled(on);
  t.write(1, assembly({ "a.js": "export const v = 4;" }));
  await settled(on);
  t.write(1, edit(4, approve(1, 3)));
  await settled(on);
  t.write(1, assembly({ "c.js": "export const c = 5;" }));
  await settled(on);

  // 2. /code/v/:version/:name requires auth, rejects future versions, serves exact immutable historical snapshots,
  //    serves exact firstAfter on hot-append (never mixing v3 into v1->v2!), and handles delete-then-restore (review 056, finding 1)
  expect((await fetch(`${base}/code/v/1/a.js`)).status).toBe(401);
  const auth = { headers: { cookie: "link=foo" } };
  expect((await fetch(`${base}/code/v/99/a.js`, auth)).status).toBe(404);
  const snap1 = await fetch(`${base}/code/v/1/a.js`, auth);
  expect([snap1.status, snap1.headers.get("cache-control"), await snap1.text()]).toEqual([
    200,
    "private, max-age=31536000, immutable",
    "export const v = 1;",
  ]);
  // its address says when the version was approved too, so another store's is never taken for it; what it says is let be
  expect(await (await fetch(`${base}/code/v/1-20261223154009/a.js`, auth)).text()).toBe("export const v = 1;");
  expect((await fetch(`${base}/code/v/99-20261223154009/a.js`, auth)).status).toBe(404);
  // b.js was added at v2 and replaced at v3 -> /code/v/1/b.js serves exact v2 bytes (firstAfter), never v3!
  const hot = await fetch(`${base}/code/v/1/b.js`, auth);
  expect([hot.status, hot.headers.get("cache-control"), await hot.text()]).toEqual([
    200,
    "private, max-age=31536000, immutable",
    "export const b = 2;",
  ]);
  // a.js was tombstoned at v3 and restored at v4 -> /code/v/3/a.js serves restored v4 bytes (firstAfter), not 404!
  const restored = await fetch(`${base}/code/v/3/a.js`, auth);
  expect([restored.status, await restored.text()]).toEqual([200, "export const v = 4;"]);
  expect((await fetch(`${base}/code/v/4/missing.js`, auth)).status).toBe(404);
  expect((await fetch(`${base}/code/v/4/lists.css`, auth)).status).toBe(404);
  expect((await fetch(`${base}/code/v/bad/a.js`, auth)).status).toBe(404);

  // 3. Explicit pass scope isolation across file, code, and try passes (review 056, finding 6)
  //    a) code-scoped pass from socket open:"code" (and renewed if expired, review 056 finding 2)
  const liveMsg: Record<string, unknown>[] = [];
  const liveWs = {
    data: { link: "foo", who: 1, docs: [] },
    send: (m: string) => void liveMsg.push(JSON.parse(m)),
    close() {},
    subscribe() {},
    unsubscribe() {},
  };
  t.websocket.open(liveWs as never);
  t.websocket.message(liveWs as never, JSON.stringify({ open: "code" }));
  const codePass = liveMsg.find((m) => typeof m.codePass === "string")!.codePass as string;
  expect((await fetch(`${base}/code/p/bogus/v/1/a.js`)).status).toBe(401);
  const byPass = await fetch(`${base}/code/p/${codePass}/v/1/a.js`);
  expect([byPass.status, await byPass.text()]).toEqual([200, "export const v = 1;"]);
  // codePass is rejected on /file/:name (PUT & GET) and /code/try/:pass/:name
  expect((await fetch(`${base}/file/anything.txt?pass=${codePass}`, { method: "PUT", body: "x" })).status).toBe(401);
  expect((await fetch(`${base}/code/try/${codePass}/c.js`)).status).toBe(401);
  // expired codePass renews cleanly on next open:"code"
  const realNow = Date.now;
  Date.now = () => realNow() + 25 * 60 * 60_000;
  try {
    liveMsg.length = 0;
    t.websocket.message(liveWs as never, JSON.stringify({ open: "code" }));
    const renewed = liveMsg.find((m) => typeof m.codePass === "string")!.codePass as string;
    expect(renewed).not.toBe(codePass);
    expect((await fetch(`${base}/code/p/${codePass}/v/1/a.js`)).status).toBe(401);
    expect((await fetch(`${base}/code/p/${renewed}/v/1/a.js`)).status).toBe(200);
  } finally {
    Date.now = realNow;
  }

  //    b) file-scoped pass from door `paths()` is rejected on both /code/p and /code/try
  const filePassUrl = paths(t)(1, base, "foo").keep;
  const filePass = new URL(filePassUrl).searchParams.get("pass")!;
  expect((await fetch(`${base}/code/p/${filePass}/v/1/a.js`)).status).toBe(401);
  expect((await fetch(`${base}/code/try/${filePass}/c.js`)).status).toBe(401);

  //    c) try-scoped pass from Preview is accepted on /code/try (and copy-bound /file GET) and rejected on /code/p
  const tryMsg: Record<string, unknown>[] = [];
  const tryWs = {
    data: { link: "foo", who: 1, docs: [] },
    send: (m: string) => void tryMsg.push(JSON.parse(m)),
    close() {},
    subscribe() {},
    unsubscribe() {},
  };
  t.websocket.open(tryWs as never);
  t.websocket.message(tryWs as never, JSON.stringify({ open: "code", try: 5 }));
  const tryPass = tryMsg.find((m) => typeof m.pass === "string")!.pass as string;
  expect((await fetch(`${base}/code/p/${tryPass}/v/2/a.js`)).status).toBe(401);
  expect((await fetch(`${base}/file/x.txt?pass=${tryPass}`, { method: "PUT", body: "x" })).status).toBe(403);
  const tryRes = await fetch(`${base}/code/try/${tryPass}/c.js`);
  expect([
    tryRes.status,
    tryRes.headers.get("access-control-allow-origin"),
    tryRes.headers.get("cache-control"),
    await tryRes.text(),
  ]).toEqual([200, "*", "no-store", "export const c = 5;"]);
  expect((await fetch(`${base}/code/try/${tryPass}/missing.js`)).status).toBe(404);
  expect((await fetch(`${base}/code/try/${tryPass}/bad.css`)).status).toBe(404);

  // closing sockets revokes both passes immediately
  t.websocket.close(liveWs as never);
  t.websocket.close(tryWs as never);
  expect((await fetch(`${base}/code/p/${codePass}/v/1/a.js`)).status).toBe(401);
  expect((await fetch(`${base}/code/try/${tryPass}/c.js`)).status).toBe(401);

  await srv.stop(true);
  on.close();
});

test("Stage 6: revert validation, lost-instructions notice with safe redaction, scoped health, per-file remade, and single-binary trial args (todos 265, 268, 269, 270, 287, 293)", async () => {
  const { liveSql, runTrialInMemory, runTrialStdin, trialSpawnArgs } = await import("../../src/assembly-sql.ts");

  // 1. Single-binary trial worker args and stdin runner (todo 293, review 060)
  expect(trialSpawnArgs("file:///Users/me/catboat/src/try.ts", "/opt/bun")).toEqual([
    "/opt/bun",
    "--no-env-file",
    "/Users/me/catboat/src/try.ts",
  ]);
  expect(trialSpawnArgs("file:///$bunfs/root/try.ts", "/app/blank")).toEqual(["/app/blank"]);
  const framePayload = (meta: object, bytes: Uint8Array) => {
    const head = new TextEncoder().encode(JSON.stringify(meta));
    const buf = new Uint8Array(4 + head.length + bytes.length);
    new DataView(buf.buffer).setUint32(0, head.length);
    buf.set(head, 4);
    buf.set(bytes, 4 + head.length);
    return buf;
  };
  const worker = async (meta: object) => {
    const stdinSpy = spyOn(Bun.stdin, "bytes").mockResolvedValueOnce(framePayload(meta, new Uint8Array()));
    const stdoutChunks: string[] = [];
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk: string) => {
      stdoutChunks.push(chunk);
      return true;
    });
    let exited: number | undefined;
    await runTrialStdin((code) => {
      exited = code;
    });
    stdinSpy.mockRestore();
    stdoutSpy.mockRestore();
    expect(exited).toBe(0);
    return JSON.parse(stdoutChunks.join("")) as { words: string; fails: number };
  };
  expect(await worker({ assembly: 1, parts: [], mark: "__MARK__" })).toMatchObject({ fails: 1 });
  // given scripts alone, as PostgreSQL's trial gives them, it reads those: what was wrong before isn't the draft's
  const wrong: [string, string] = ["a.js", "export default class {"];
  expect(await worker({ live: [], next: [["a.js", "export default 1"]] })).toEqual({ words: "", fails: 0 });
  expect(await worker({ live: [wrong], next: [wrong] })).toEqual({ words: "", fails: 0 });
  expect(await worker({ live: [], next: [wrong] })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("It fails on a copy of the store: ") as string,
  });
  // and its needs, whose formulas read what nothing says: told where the draft says them, not where they were live
  const needs = (formula: string): [string, string] => ["a.needs.json", JSON.stringify({ cells: { x: { formula } } })];
  expect(await worker({ live: [], next: [needs("{~/guests}.length")] })).toEqual({
    words: "What reads these wasn't worked out, as nothing here says what they hold: ~/guests.",
    fails: 0,
  });
  for (const formula of ["{~/guests}.length", "[1][3].size"])
    expect(await worker({ live: [needs(formula)], next: [needs(formula)] })).toEqual({ words: "", fails: 0 });

  // 2. Revert rejects non-1 values and combined code (todo 269)
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  t.write(1, assembly({ "a.css": "p{}" }, "first"));
  await settled(on);
  t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  for (const bad of [false, 0, 2, "1", null])
    expect(no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: bad } }))).toBe(
      'a revert is written as {"revert": 1}, with no code',
    );
  expect(
    no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1, code: { "b.css": "b{}" } } })),
  ).toBe('a revert is written as {"revert": 1}, with no code');

  // 3. Lost instructions notice (literal keys in doc_instructions's 4th column named; dynamic keys redacted even when
  // the same text appears in unrelated CSS/SQL comments) & scoped health (todos 268, 270; review 054 finding 4)
  on.run(`create table secret_key (k text primary key); insert into secret_key values ('top-secret-key');`);
  t.write(
    1,
    assembly({
      "style.css": `/* 'top-secret-key' */ body { color: inherit; }`,
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
        select distinct a.who, 'instructions', 'a-word', 'lists' as key, json_object('text', 'Lists') from asks a
        union all
        select a.who, 'instructions', 'a-word', 'tasks' key, json_object('text', 'Tasks') from asks a
        union all
        select a.who, 'instructions', 'a-word', 99, json_object('text', 'Numeric') from asks a
        union all
        select a.who, 'instructions', 'a-word', k.k, json_object('text', 'Dynamic') from asks a, secret_key k;`,
    }),
  );
  await settled(on);
  const inst = t.read(1, "assemblies").at(-1)!;
  expect(inst.fields!.tested).toContain("doc_instructions:");
  expect(inst.fields!.tested).not.toContain("doc_assemblies:");
  t.write(1, edit(inst.key as number, approve(1, 1)));
  await settled(on);
  // drop 'tasks', 99 (both literal), and the dynamic secret key (whose text also appears in style.css):
  // reports literal keys only and STILL redacts 'top-secret-key' as 1 other!
  t.write(
    1,
    assembly({
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
        select a.who, 'instructions', 'a-word', 'lists', json_object('text', 'Lists') from asks a;`,
    }),
  );
  await settled(on);
  const dropped = t.read(1, "assemblies").at(-1)!;
  expect(dropped.fields!.fails).toBe(0);
  expect(dropped.fields!.tested).toContain("instructions no longer says: 99, tasks, 1 other.");
  expect(dropped.fields!.tested).not.toContain("top-secret-key");
  // also run runTrialInMemory directly on a serialized copy (same engine as the trial worker) for direct unit verification
  const mark = "/*__M__*/";
  const curLive = liveSql(on);
  const joinedParts = r.parts(on).map((p) => p.replace(curLive, mark));
  const trialInProc = async (code: Record<string, string>, seal?: string) => {
    const tmp = Database.deserialize(on.serialize());
    tmp.run(`insert into catboat_assembly (says, by, against) values ('direct', 1, 2)`);
    const aid = tmp.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
    for (const [k, v] of Object.entries(code))
      tmp.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [aid, k, v]);
    const copyBytes = tmp.serialize();
    tmp.close();
    return await runTrialInMemory({ bytes: copyBytes, assembly: aid, parts: joinedParts, mark, seal });
  };
  // trial on a DB with no doc_instructions at all (covers the false branch of instructionKeys)
  const plainDb = new Database(":memory:");
  const pw = assemblies(plainDb, "");
  const pr = members(plainDb, pw.sql, { root: "foo" });
  plainDb.run(`insert into catboat_assembly (says, by, against) values ('plain', 1, 0)`);
  expect(await runTrialInMemory({ bytes: plainDb.serialize(), assembly: 1, parts: pr.parts(plainDb), mark })).toEqual({
    words: ran("No row is lost."),
    fails: 0,
  });
  plainDb.close();
  expect(
    await trialInProc({
      "fresh.migration.sql": `create table fresh (id integer primary key, x); insert into fresh values (1, 'a'); delete from secret_key;`,
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
        select a.who, 'instructions', 'a-word', 'lists', json_object('text', 'Lists') from asks a;`,
      "fresh.sql": `create view doc_fresh (who, doc, kind, key, fields) as select 1, 'fresh', 'a-fresh', id, json_object('x', x) from fresh;`,
    }),
  ).toEqual({
    words: expect.stringContaining(
      "Rows are lost: secret_key 1 → 0. New tables: fresh. instructions no longer says: 99, tasks, 1 other.",
    ),
    fails: 0,
  });
  expect(
    await trialInProc({
      "grow.migration.sql": `insert into secret_key values ('second-key');`,
    }),
  ).toEqual({
    words: expect.stringContaining("No row is lost. Rows added: secret_key 1 → 2."),
    fails: 0,
  });
  expect(
    await trialInProc(
      {
        "dup.sql": `create view doc_dup (who, doc, kind, key, fields) as
          select 1, 'dup', 'a-box', 1, json_object('n', 1) union all select 1, 'dup', 'a-box', 1, json_object('n', 2);`,
      },
      "copy-secret",
    ),
  ).toEqual({
    words: "It fails on a copy of the store: a-box is said twice in a doc of doc_dup, differently",
    fails: 1,
  });
  expect(
    await trialInProc({
      "bad.sql": `create view doc_bad (who, doc, kind, key, fields) as select 1, 'bad', 'a-box', 1, json_extract('{}', 'badpath');`,
    }),
  ).toEqual({
    words: "It fails on a copy of the store: bad JSON path: 'badpath'",
    fails: 1,
  });
  expect(
    await trialInProc({
      "syntax.sql": `create view doc_syntax as select from;`,
    }),
  ).toEqual({
    words: expect.stringContaining("It fails on a copy of the store: its SQL:"),
    fails: 1,
  });
  // JS fault validation runs inside runTrialInMemory (isolated trial subprocess), exercising every check branch
  expect(
    await trialInProc({
      "ok.js": `import { define } from "catboat/thing"; import { x } from "./lib.js"; import { x as y } from "./lib.js"; export const z = [define, x, y];`,
      "lib.js": `export const x = 1;`,
    }),
  ).toMatchObject({ fails: 0 });
  expect(await trialInProc({ "bad.js": `const x = (` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("doesn’t read as a script:"),
  });
  expect(await trialInProc({ "bad.js": `import x from "node:fs"; export { x };` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("not node:fs"),
  });
  expect(await trialInProc({ "bad.js": `import "catboat/the-cell";` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("which shows a member's compute, and there is none here"),
  });
  expect(await trialInProc({ "bad.js": `import { x } from "./missing.js"; export { x };` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("there is no such web component"),
  });
  expect(
    await trialInProc({
      "a.js": `import { b } from "./b.js"; export const a = b;`,
      "b.js": `import { a } from "./a.js"; export const b = a;`,
    }),
  ).toMatchObject({
    fails: 1,
    words: expect.stringContaining("in a circle"),
  });
  expect(await trialInProc({ "bad.js": `import { nope } from "catboat/thing"; console.log(nope);` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("catboat/thing"),
  });
  expect(
    await trialInProc({ "bad.js": `import { exit } from "node:process" with { type: "macro" }; exit(7);` }),
  ).toMatchObject({
    fails: 1,
    words: expect.stringContaining("Macros are disabled"),
  });
  t.write(1, edit(dropped.key as number, null));
  await settled(on);
  // modifying a built-in doc view (doc_members) includes that view in health (todo 270)
  t.write(
    1,
    assembly({
      "members-extra.sql": `create view doc_members (who, doc, kind, key, fields) as
        select who, doc, kind, key, fields from members;`,
    }),
  );
  await settled(on);
  const mod = t.read(1, "assemblies").at(-1)!;
  expect(mod.fields!.tested).toContain("doc_members:");
  expect(mod.fields!.tested).not.toContain("doc_assemblies:");
  t.write(1, edit(mod.key as number, null));
  await settled(on);

  // 4. Per-file remade() refuses non-view/trigger SQL, temp schema qualifiers, and cross-file quote/trigger tricks in
  // both trial and approval (todo 265, review 053 finding 6, review 054 findings 6 & 8)
  for (const [code, fragment] of [
    [{ "bad.sql": "create index idx on secret_key (k);" }, "not `create index`"],
    [{ "bad.sql": "insert into secret_key values ('x');" }, "not `insert`"],
    [{ "bad.sql": "create temp view tv as select 1;" }, "not `create temp view`"],
    [{ "bad.sql": "create view temp.tv as select 1;" }, "not `create view temp.…`"],
    [{ "bad.sql": 'create view if not exists "temp".tv as select 1;' }, "not `create view temp.…`"],
    [
      {
        "a.sql": "create view a as select 'abc",
        "b.sql": "create view b as select ' as x",
      },
      "a quoted token `'` is never closed",
    ],
    [
      {
        "a.sql": "create trigger t_split after insert on secret_key begin select 1;",
        "b.sql": "end; insert into secret_key values ('y');",
      },
      "an assembly doesn't say `end`",
    ],
  ] as [Record<string, string>, string][]) {
    t.write(1, assembly(code));
    await settled(on);
    const bad = t.read(1, "assemblies").at(-1)!;
    expect(bad.fields!.fails).toBe(1);
    expect(bad.fields!.tested).toContain(fragment);
    on.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [bad.key]);
    expect(no(() => t.write(1, edit(bad.key as number, approve(1, bad.fields!.version as number))))).toContain(
      fragment,
    );
    t.write(1, edit(bad.key as number, null));
    await settled(on);
  }
  on.close();
});

test("Review 060: JS macros never execute in trials or 0.3.16 upgrades, and harmless with { strings/comments still pass", async () => {
  const { upgradeRetained } = await import("../../src/assembly-sql.ts");

  // 1. End-to-end live trial rejects ALL Bun macro forms (with, assert, comments, escapes, CR/LS/PS, macro: paths,
  //    hex escapes, line continuations, regex/division tricks) without executing, while allowing harmless strings/comments
  const attacks = [
    `import { exit } from "node:process" with { type: "macro" }; exit(7);`,
    `import { exit } from "node:process" assert { type: "macro" }; exit(7);`,
    `import { exit } from "node:process" /* a */ with /* b */ { type: "mac\\u0072o" }; exit(7);`,
    `import { exit } from "node:process" w\\u0069th { type: "macro" }; exit(7);`,
    `import { exit } from "node:process" with { type: "ma\\cro" }; exit(7);`,
    `import { exit } from "macro:node:process"; exit(7);`,
    `import { exit } from "m\\x61cro:node:process"; exit(7);`,
    `import { exit } from "mac\\\nro:node:process"; exit(7);`,
    `// hi\r import { exit } from "node:process" with { type: "macro" }; exit(7);`,
    `o.in / 1; import { exit } from "node:process" with { type: "macro" }; exit(7);`,
    `if (0) /"/;\nimport { exit } from "node:process" with { type: "macro" }; exit(7);`,
  ];
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  for (const src of attacks) {
    t.write(1, assembly({ "evil.js": src }));
    await settled(on);
    const row = t.read(1, "assemblies").at(-1)!;
    expect([row.fields!.fails, row.fields!.tested]).toEqual([1, expect.stringContaining("doesn’t read as a script:")]);
    t.write(1, edit(row.key as number, null));
    await settled(on);
  }
  // Harmless strings and comments mentioning `with {` or `assert {` pass cleanly (no false positives, no ReDoS)
  t.write(
    1,
    assembly({
      "ok.js": `/** call it with {id} */ const s = "start with { braces } and assert { x }${" ".repeat(40)}"; export { s };`,
    }),
  );
  await settled(on);
  expect(t.read(1, "assemblies").at(-1)!.fields!.fails).toBe(0);
  on.close();

  // 2. 0.3.16 retained-code upgrade sets aside waiting drafts containing either `with { type: "macro" }` or `macro:`
  //    (fails = 1, reason in tested) WITHOUT executing them (reviews 060 & 063)
  for (const src of [
    `if (0) /"/;\nimport { exit } from "node:process" with { type: "macro" }; exit(7); catboat.define("x-y", class {});`,
    `import { exit } from "macro:node:process"; exit(7); catboat.define("x-y", class {});`,
  ]) {
    const old = new Database(":memory:");
    old.run(
      `create table catboat_assembly (id integer primary key autoincrement, says, by, via, at, version integer not null default 1, tried, approved, approver, turn, against, fails, places)`,
    );
    old.run(`create table catboat_assembly_code (assembly integer, name, code, since)`);
    old.run(`create table catboat_assembly_live (name primary key, assembly, since)`);
    old.run(`create table catboat_assembly_seen (assembly integer, member integer, version integer, turn integer)`);
    old.run(`create table catboat_forward (name text primary key, at text not null default current_timestamp)`);
    old.run(`insert into catboat_assembly (id, says, by, version) values (1, 'evil', 1, 1)`);
    old.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'evil.js', ?)`, [src]);
    upgradeRetained(old);
    const row = old
      .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 1`)
      .get()!;
    expect(row.fails).toBe(1);
    expect(row.tested).toContain("Macros are disabled");
    old.close();
  }
});

test("expired preview pass closes its copy and replies expired: 1 (todo 301)", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  t.write(1, assembly({ "a.css": "body {}" }));
  await settled(on);
  const id = t.read(1, "assemblies")[0]!.key;
  const sent: Record<string, unknown>[] = [];
  const ws = {
    data: { who: 1, docs: [], link: "foo" },
    send: (msg: string) => void sent.push(JSON.parse(msg)),
    close: () => {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
  const openedMsg = sent.find((m) => m.trial)!;
  expect(typeof openedMsg.expiresAt).toBe("number");
  sent.length = 0;
  try {
    setSystemTime(Date.now() + 24 * 60 * 60_000 + 1);
    t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent[0]).toEqual({
      try: id,
      doc: "code",
      expired: 1,
      no: "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    });
    // Second message after expiry must keep hitting the tombstone rather than opening a fresh copy (review 065 finding 2).
    sent.length = 0;
    const seenBefore = on.query<{ n: number }, []>(`select count(*) n from catboat_assembly_seen`).get()!.n;
    t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent[0]).toEqual({
      try: id,
      doc: "code",
      expired: 1,
      no: "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    });
    expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly_seen`).get()!.n).toBe(seenBefore);
    // `shut` clears the tombstone so a fresh Preview opens cleanly.
    t.websocket.message(ws, JSON.stringify({ try: id, shut: 1 }));
    sent.length = 0;
    t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent.some((m) => m.trial)).toBe(true);
  } finally {
    setSystemTime();
    t.websocket.close(ws);
    on.close();
  }
});

test("revert guards historical un-carriable 0.3.x code and skips colliding .step.sql (todo 308)", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  // Seed two approved assemblies where assembly 1 holds un-carriable historical 0.3.x files and assembly 2 replaced them.
  on.run(`insert into catboat_assembly (id, says, by, version, approved, approver, against, tested, fails)
    values (1, 'old', 1, 1, '2026-01-01T00:00:00Z', 1, 0, 'ok', 0),
           (2, 'new', 1, 2, '2026-01-02T00:00:00Z', 1, 1, 'ok', 0)`);
  on.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
      (1, 'bad.sql', 'create table old_t (x); create view doc_x as select * from member_link;', 1),
      (1, 'unclosed.sql', '/* open', 1),
      (1, 'old.js', 'import { typed } from "catboat/thing"; export const x = 1;', 1),
      (1, 'bad.js', 'export const brand = "lightsail";', 1),
      (2, 'bad.sql', 'create view doc_ok (who, doc, kind, key, fields) as select 1, ''ok'', ''a-row'', 1, ''{}'';', 1),
      (2, 'unclosed.sql', '', 1),
      (2, 'old.js', 'export const x = 2;', 1),
      (2, 'bad.js', 'export const brand = "catboat";', 1),
      (2, 'dup.step.sql', 'create table should_never_run (x);', 2),
      (2, 'dup.migration.sql', 'create table real_mig (x);', 2)`,
  );
  on.run(`insert into catboat_assembly_live (name, assembly, since) values
    ('bad.sql', 2, 1), ('old.js', 2, 1), ('bad.js', 2, 1), ('dup.step.sql', 2, 2)`);
  // `liveSql()` ignores colliding `*.step.sql` rows.
  expect(w.sql(on)).not.toContain("should_never_run");
  // Reverting assembly 2 is refused before creating a revert draft, listing every historical issue.
  let err = "";
  try {
    t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  } catch (e) {
    err = (e as Error).message;
  }
  expect(err).toContain("can't revert to historical 0.3.x code:");
  expect(err).toContain("assembly 1 bad.js: uses retired lightsail name");
  expect(err).toContain("assembly 1 old.js: uses retired typed() import");
  expect(err).toContain("assembly 1 bad.sql: references retired table(s): member_link");
  expect(err).toContain("assembly 1 bad.sql: contains `create table`");
  expect(err).toContain("assembly 1 unclosed.sql:");
  expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly`).get()!.n).toBe(2);
  // Valid 0.4 code mentioning "catboat" in a string or using CSS `a-row[hidden]` (even when a view emits `hidden`)
  // must revert cleanly without false positives (review 065 finding 1).
  on.run(`delete from catboat_assembly_code; delete from catboat_assembly_live; delete from catboat_assembly;`);
  on.run(`insert into catboat_assembly (id, says, by, version, approved, approver, against, tested, fails)
    values (10, 'v1', 1, 1, '2026-01-01T00:00:00Z', 1, 0, 'ok', 0),
           (11, 'v2', 1, 2, '2026-01-02T00:00:00Z', 1, 1, 'ok', 0)`);
  on.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
      (10, 't.js', 'export const title = "Made with catboat";', 1),
      (10, 's.css', 'a-row[hidden] { display: none; }', 1),
      (10, 'v.sql', 'create view doc_h (who, doc, kind, key, fields) as select 1, ''h'', ''a-row'', 1, json_object(''hidden'', 0);', 1),
      (11, 't.js', 'export const title = "v2";', 1),
      (11, 's.css', 'a-row[hidden] { opacity: 0; }', 1),
      (11, 'v.sql', 'create view doc_h (who, doc, kind, key, fields) as select 1, ''h'', ''a-row'', 1, json_object(''hidden'', 1);', 1)`,
  );
  on.run(
    `insert into catboat_assembly_live (name, assembly, since) values ('t.js', 11, 1), ('s.css', 11, 1), ('v.sql', 11, 1)`,
  );
  t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly`).get()!.n).toBe(3);
  on.run(`delete from catboat_assembly_code; delete from catboat_assembly_live; delete from catboat_assembly;`);
  on.run(`insert into catboat_assembly (id, says, by, version, approved, approver, against, tested, fails)
    values (2, 'only-mig', 1, 2, '2026-01-02T00:00:00Z', 1, 1, 'ok', 0)`);
  on.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
      (2, 'dup.step.sql', 'create table should_never_run (x);', 2),
      (2, 'dup.migration.sql', 'create table real_mig (x);', 2)`,
  );
  // Reverting when assembly 2 has only migrations + colliding `.step.sql` refuses cleanly without copying `.step.sql`.
  expect(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } })).toThrow(
    "the last assembly approved had only migrations, and what they made of the tables stays",
  );
  // Revert with no approved assemblies still hits the SQL trigger message.
  const empty = new Database(":memory:");
  empty.run(`pragma foreign_keys = on`);
  const we = assemblies(empty, "");
  const re = members(empty, we.sql, { root: "foo" });
  const te = catboat(empty);
  we.serve(te, re);
  expect(() => te.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } })).toThrow(
    "nothing has been approved to revert",
  );
  empty.close();
  on.close();
});
