// `catboat/assemblies`: HTTP module routes, scoped passes, lost-instructions redaction, macro guards,
// and Previews that have ended.
import { serialize } from "bun:jsc";
import { Database } from "bun:sqlite";
import { expect, setSystemTime, spyOn, test } from "bun:test";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { approve, assembly, edit, no, ran, settled } from "./assemblies-harness.ts";

const sql = "";

test("HTTP routes: /_catboat/:name, /code/v/:version/:name, /code/p/:pass/v/:version/:name, and /code/try/:pass/:name", async () => {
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
  //    every relative chunk resolving cleanly, and transient build failure not poisoning the cache
  const { browserModules } = await import("../../../src/building/browser/browser-modules.ts");
  await expect(browserModules(async () => Promise.reject(new Error("transient")))).rejects.toThrow("transient");
  const allMods = await browserModules();
  let chunkName = "";
  for (const [modName, mod] of allMods) {
    if (mod.isChunk) chunkName = modName;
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
  await t.write(1, assembly({ "a.js": "export const v = 1;" }));
  await settled(on);
  await t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  await t.write(1, assembly({ "a.js": "export const v = 2;", "b.js": "export const b = 2;" }));
  await settled(on);
  await t.write(1, edit(2, approve(1, 1)));
  await settled(on);
  await t.write(1, assembly({ "a.js": "", "b.js": "export const b = 3;" }));
  await settled(on);
  await t.write(1, edit(3, approve(1, 2)));
  await settled(on);
  await t.write(1, assembly({ "a.js": "export const v = 4;" }));
  await settled(on);
  await t.write(1, edit(4, approve(1, 3)));
  await settled(on);
  await t.write(1, assembly({ "c.js": "export const c = 5;" }));
  await settled(on);

  // 2. /code/v/:version/:name requires auth, rejects future versions, serves exact immutable historical snapshots,
  //    serves exact firstAfter on hot-append (never mixing v3 into v1->v2!), and handles delete-then-restore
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

  // 3. Explicit pass scope isolation across file, code, and try passes
  //    a) code-scoped pass from socket open:"code" (and renewed if expired)
  const liveMsg: Record<string, unknown>[] = [];
  const liveWs = {
    data: { link: "foo", who: 1, docs: [] },
    send: (m: string) => void liveMsg.push(JSON.parse(m)),
    close() {},
    subscribe() {},
    unsubscribe() {},
  };
  t.websocket.open(liveWs as never);
  await t.websocket.message(liveWs as never, JSON.stringify({ open: "code" }));
  const codePass = liveMsg.find((m) => typeof m.codePass === "string")!.codePass as string;
  expect((await fetch(`${base}/code/p/bogus/v/1/a.js`)).status).toBe(401);
  const byPass = await fetch(`${base}/code/p/${codePass}/v/1/a.js`);
  expect([byPass.status, await byPass.text()]).toEqual([200, "export const v = 1;"]);
  // one whose link was taken away has a pass that opens nothing, though their page hasn't gone yet
  on.run(`insert into member (id, name, inviter) values (77, 'Kit', 1);
    insert into catboat_link (token, member) values (encrypt('kit'), 77)`);
  const kits: Record<string, unknown>[] = [];
  const kitWs = {
    ...liveWs,
    data: { link: "kit", who: 77, docs: [] },
    send: (m: string) => void kits.push(JSON.parse(m)),
  };
  t.websocket.open(kitWs as never);
  await t.websocket.message(kitWs as never, JSON.stringify({ open: "code" }));
  const kitsCode = `${base}/code/p/${kits.find((m) => m.codePass)!.codePass as string}/v/1/a.js`;
  expect((await fetch(kitsCode)).status).toBe(200);
  on.run(`delete from catboat_link where member = 77`);
  expect((await fetch(kitsCode)).status).toBe(401);
  t.websocket.close(kitWs as never);
  on.run(`delete from member where id = 77`);
  // codePass is rejected on /file/:name (PUT & GET) and /code/try/:pass/:name
  expect((await fetch(`${base}/file/anything.txt?pass=${codePass}`, { method: "PUT", body: "x" })).status).toBe(401);
  expect((await fetch(`${base}/code/try/${codePass}/c.js`)).status).toBe(401);
  // expired codePass renews cleanly on next open:"code"
  const realNow = Date.now;
  Date.now = () => realNow() + 25 * 60 * 60_000;
  try {
    liveMsg.length = 0;
    await t.websocket.message(liveWs as never, JSON.stringify({ open: "code" }));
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
  await t.websocket.message(tryWs as never, JSON.stringify({ open: "code", try: 5 }));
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

test("revert validation, lost-instructions notice with safe redaction, scoped health, each file's checkSql(), and single-binary trial args", async () => {
  const { runTrialInMemory, runTrialStdin, trialSpawnArgs } = await import("../../../src/building/trial/trial.ts");

  // 1. Single-binary trial worker args and stdin runner
  expect(trialSpawnArgs("file:///Users/me/catboat/src/building/trial/trial-process.ts", "/opt/bun")).toEqual([
    "/opt/bun",
    "--no-env-file",
    "/Users/me/catboat/src/building/trial/trial-process.ts",
  ]);
  expect(trialSpawnArgs("file:///$bunfs/root/try.ts", "/app/blank")).toEqual(["/app/blank"]);
  const worker = async (task: object) => {
    const stdinSpy = spyOn(Bun.stdin, "bytes").mockResolvedValueOnce(
      Uint8Array.from(serialize(task, { binaryType: "nodebuffer" })),
    );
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
  const empty = new Database(":memory:");
  empty.run("create table t (n)");
  const nothing = { bytes: empty.serialize(), assembly: 1, parts: [] };
  expect(await worker(nothing)).toMatchObject({ fails: 1 });
  empty.close();
  // given scripts alone, as PostgreSQL's trial gives them, it reads those: what was wrong before isn't the draft's
  const wrong: [string, string] = ["a.js", "export default class {"];
  const scripts = (live: [string, string][], next: [string, string][]) =>
    worker({ live: new Map(live), next: new Map(next), compute: false });
  expect(await scripts([], [["a.js", "export default 1"]])).toEqual({ words: "", fails: 0 });
  expect(await scripts([wrong], [wrong])).toEqual({ words: "", fails: 0 });
  expect(await scripts([], [wrong])).toMatchObject({
    fails: 1,
    words: expect.stringContaining("It fails on a copy of the store: ") as string,
  });
  // and its needs: one that can't be, and one whose formulas read what nothing says, told where the draft says them, not where they were live
  const needs = (formula: string): [string, string] => ["a.needs.json", JSON.stringify({ cells: { x: { formula } } })];
  expect((await scripts([], [needs("1 +")])).words).toStartWith(
    "It fails on a copy of the store: a.needs.json: x: its formula: ",
  );
  expect(await scripts([], [needs("{~/guests}.length")])).toEqual({
    words: "What reads these wasn't worked out, as nothing here says what they hold: ~/guests.",
    fails: 0,
  });
  for (const formula of ["{~/guests}.length", "[1][3].size"])
    expect(await scripts([needs(formula)], [needs(formula)])).toEqual({ words: "", fails: 0 });
  // what another live one needs by the same name is the same thing; one that can't be read refuses nobody
  const file = (name: string, needs: object): [string, string] => [name, JSON.stringify(needs)];
  const from = (host: string) => ({
    cells: { x: { formula: "1 + 1" } },
    credentials: { w: { host, header: "X-Key" } },
  });
  const beside = (live: object) => {
    const was = file("a.needs.json", live);
    return scripts([was], [was, file("b.needs.json", from("b.example"))]);
  };
  expect((await beside(from("a.example"))).words).toStartWith(
    "It fails on a copy of the store: b.needs.json: w: a.needs.json needs it to be something else",
  );
  expect(await beside(from("b.example"))).toEqual({ words: "", fails: 0 });
  expect(await beside({ more: 1 })).toEqual({ words: "", fails: 0 });

  // 2. Revert rejects non-1 values and combined code
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  await t.write(1, assembly({ "a.css": "p{}" }, "first"));
  await settled(on);
  await t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  for (const bad of [false, 0, 2, "1", null])
    expect(await no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: bad } }))).toBe(
      'a revert is written as {"revert": 1}, with no code',
    );
  expect(
    await no(() =>
      t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1, code: { "b.css": "b{}" } } }),
    ),
  ).toBe('a revert is written as {"revert": 1}, with no code');

  // 3. Lost instructions notice (literal keys in doc_instructions's 4th column named; dynamic keys redacted even when
  // the same text appears in unrelated CSS/SQL comments) & scoped health
  on.run(`create table secret_key (k text primary key); insert into secret_key values ('top-secret-key');`);
  await t.write(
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
  const inst = (await t.read(1, "assemblies")).at(-1)!;
  expect(inst.fields!.tested).toContain("doc_instructions:");
  expect(inst.fields!.tested).not.toContain("doc_assemblies:");
  await t.write(1, edit(inst.key as number, approve(1, 1)));
  await settled(on);
  // drop 'tasks', 99 (both literal), and the dynamic secret key (whose text also appears in style.css):
  // reports literal keys only and STILL redacts 'top-secret-key' as 1 other!
  await t.write(
    1,
    assembly({
      "instructions-v2.sql": `drop view doc_instructions;
        create view doc_instructions (who, doc, kind, key, fields) as
        select a.who, 'instructions', 'a-word', 'lists', json_object('text', 'Lists') from asks a;`,
    }),
  );
  await settled(on);
  const dropped = (await t.read(1, "assemblies")).at(-1)!;
  expect(dropped.fields!.fails).toBe(0);
  expect(dropped.fields!.tested).toContain("instructions no longer says: 99, tasks, 1 other.");
  expect(dropped.fields!.tested).not.toContain("top-secret-key");
  // also run runTrialInMemory directly on a serialized copy (same engine as the trial worker) for direct unit verification
  const joinedParts = r.parts(on);
  const trialInProc = async (code: Record<string, string>, seal?: string) => {
    const tmp = Database.deserialize(on.serialize());
    tmp.run(`insert into catboat_assembly (says, by, against) values ('direct', 1, 2)`);
    const aid = tmp.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
    for (const [k, v] of Object.entries(code))
      tmp.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [aid, k, v]);
    const copyBytes = tmp.serialize();
    tmp.close();
    return await runTrialInMemory({ bytes: copyBytes, assembly: aid, parts: joinedParts, seal });
  };
  // trial on a DB with no doc_instructions at all (covers the false branch of instructionKeys)
  const plainDb = new Database(":memory:");
  const pw = assemblies(plainDb, "");
  const pr = members(plainDb, pw.sql, { root: "foo" });
  plainDb.run(`insert into catboat_assembly (says, by, against) values ('plain', 1, 0)`);
  expect(await runTrialInMemory({ bytes: plainDb.serialize(), assembly: 1, parts: pr.parts(plainDb) })).toEqual({
    words: ran("No table has fewer rows."),
    fails: 0,
  });
  plainDb.close();
  expect(
    await trialInProc({
      "fresh.sql": `create table fresh (id integer primary key, x); insert into fresh values (1, 'a'); delete from secret_key;
        drop view doc_instructions;
        create view doc_instructions (who, doc, kind, key, fields) as
          select a.who, 'instructions', 'a-word', 'lists', json_object('text', 'Lists') from asks a;
        create view doc_fresh (who, doc, kind, key, fields) as select 1, 'fresh', 'a-fresh', id, json_object('x', x) from fresh;`,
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
    words: expect.stringContaining("No table has fewer rows. Rows added: secret_key 1 → 2."),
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
      "bad-link.sql": `drop view link; create view link (token, who) as select token, who from member_links;`,
    }),
  ).toEqual({
    words: `It fails on a copy of the store: its SQL: "link" does not have the columns catboat expects (token, who, agent)`,
    fails: 1,
  });
  expect(
    await trialInProc({
      "syntax.sql": `create view doc_syntax as select from;`,
    }),
  ).toEqual({
    words: expect.stringContaining("It fails on a copy of the store: syntax.sql:"),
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
  await t.write(1, edit(dropped.key as number, null));
  await settled(on);
  // modifying a built-in overridable doc view (doc_members) includes that view in health
  await t.write(
    1,
    assembly({
      "members-extra.sql": `drop view doc_members;
        create view doc_members (who, doc, kind, key, fields) as
        select who, doc, kind, key, fields from members;`,
    }),
  );
  await settled(on);
  const mod = (await t.read(1, "assemblies")).at(-1)!;
  expect(mod.fields!.tested).toContain("doc_members:");
  expect(mod.fields!.tested).not.toContain("doc_assemblies:");
  await t.write(1, edit(mod.key as number, null));
  await settled(on);

  // 4. Per-file own() refuses cross-file quote/trigger tricks in both trial and approval
  for (const [code, fragment] of [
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
      "incomplete input",
    ],
  ] as [Record<string, string>, string][]) {
    await t.write(1, assembly(code));
    await settled(on);
    const bad = (await t.read(1, "assemblies")).at(-1)!;
    expect(bad.fields!.fails).toBe(1);
    expect(bad.fields!.tested).toContain(fragment);
    on.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [bad.key]);
    expect(await no(() => t.write(1, edit(bad.key as number, approve(1, bad.fields!.version as number))))).toContain(
      fragment,
    );
    await t.write(1, edit(bad.key as number, null));
    await settled(on);
  }
  on.close();
});

test("JS macros never execute in trials or 0.3.16 upgrades, and harmless with { strings/comments still pass", async () => {
  const { upgradeRetained } = await import("../../../src/building/schema/upgrade.ts");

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
    await t.write(1, assembly({ "evil.js": src }));
    await settled(on);
    const row = (await t.read(1, "assemblies")).at(-1)!;
    expect([row.fields!.fails, row.fields!.tested]).toEqual([1, expect.stringContaining("doesn’t read as a script:")]);
    await t.write(1, edit(row.key as number, null));
    await settled(on);
  }
  // Harmless strings and comments mentioning `with {` or `assert {` pass cleanly (no false positives, no ReDoS)
  await t.write(
    1,
    assembly({
      "ok.js": `/** call it with {id} */ const s = "start with { braces } and assert { x }${" ".repeat(40)}"; export { s };`,
    }),
  );
  await settled(on);
  expect((await t.read(1, "assemblies")).at(-1)!.fields!.fails).toBe(0);
  on.close();

  // 2. 0.3.16 retained-code upgrade sets aside waiting drafts containing either `with { type: "macro" }` or `macro:`
  //    (fails = 1, reason in tested) WITHOUT executing them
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

test("expired preview pass closes its copy and replies expired: 1", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  await t.write(1, assembly({ "a.css": "body {}" }));
  await settled(on);
  const id = (await t.read(1, "assemblies"))[0]!.key;
  const sent: Record<string, unknown>[] = [];
  const ws = {
    data: { who: 1, docs: [], link: "foo" },
    send: (msg: string) => void sent.push(JSON.parse(msg)),
    close: () => {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  await t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
  const openedMsg = sent.find((m) => m.trial)!;
  expect(typeof openedMsg.expiresAt).toBe("number");
  sent.length = 0;
  try {
    setSystemTime(Date.now() + 24 * 60 * 60_000 + 1);
    await t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent[0]).toEqual({
      try: id,
      doc: "code",
      expired: 1,
      no: "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    });
    // Second message after expiry must keep hitting the tombstone rather than opening a fresh copy.
    sent.length = 0;
    const seenBefore = on.query<{ n: number }, []>(`select count(*) n from catboat_assembly_seen`).get()!.n;
    await t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent[0]).toEqual({
      try: id,
      doc: "code",
      expired: 1,
      no: "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    });
    expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly_seen`).get()!.n).toBe(seenBefore);
    // `shut` clears the tombstone so a fresh Preview opens cleanly.
    await t.websocket.message(ws, JSON.stringify({ try: id, shut: 1 }));
    sent.length = 0;
    await t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent.some((m) => m.trial)).toBe(true);
  } finally {
    setSystemTime();
    t.websocket.close(ws);
    on.close();
  }
});
