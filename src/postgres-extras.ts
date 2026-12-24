// Postgres (`catboat/postgres`) implementations of `files`, `trail`, and `undo`, preserving exact wire shapes,
// refusal messages, and invariants from SQLite rungs 1 & 2 (`src/{files,trail,undo}.ts`).
import type { BunRequest, TransactionSQL } from "bun";

import {
  ANYONE,
  both,
  type Catboat,
  here,
  No,
  orUnavailable,
  unavailableResponse,
  viewOf,
  type Who,
  type Write,
} from "./catboat.ts";
import filesTablesSql from "./files.pg.sql" with { type: "text" };
import { disposition, type FilesOptions, ifNoneMatch, openKept, type Store, wait } from "./files.ts";
import { deepEqual, diffPatch, parsePointer, PatchError, type PatchOp } from "./patch.ts";
import {
  isPassing,
  isPgAppRefusal,
  issuePgPass,
  type PgAround,
  type PgRecorded,
  type PostgresDocStore,
  qi,
  reading,
  valuesIn,
  verifyPgPass,
} from "./postgres.ts";
import { asyncHooks } from "./store.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import trailTablesSql from "./trail.pg.sql" with { type: "text" };
import { kept, type TrailOptions } from "./trail.ts";
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };
import undoTablesSql from "./undo.pg.sql" with { type: "text" };
import {
  between,
  checkMax,
  comesFirst,
  DEFAULT_SKIP,
  MOST_HELD,
  namedBy,
  saidOf,
  setBeside,
  type UndoOptions,
  withThese,
} from "./undo.ts";

const NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;
const rawFileKey = (name: string) => name.slice(5);
const stagingKey = (key: string) => `${key}.sweeping`;
const SHOWN = /^(image|audio|video)\//;
const HOUR = 60 * 60_000;

export type PgAppSql = string | ((tx: TransactionSQL) => string | Promise<string>);

export const evalAppSql = async (sql: PgAppSql, tx: TransactionSQL) =>
  typeof sql === "function" ? await sql(tx) : sql;

// ============================================================================
// Postgres Files (`catboat_file`, `catboat_sweeping`, `/file/:name`, MCP paths)
// ============================================================================

/** Ensure `catboat_file` and `catboat_sweeping` exist in the active Postgres schema. */
export async function postgresFileTables(tx: TransactionSQL) {
  await tx.unsafe(filesTablesSql);
}

/** MCP `file_path` provider for Postgres apps: issues a multi-replica `"file"`-scoped pass stored in `catboat_pass`,
 * re-verified against the live store on each `/file/:name` request (so a rotated/revoked agent link stops working). */
export const postgresFilePaths =
  (_s: Catboat, store: PostgresDocStore, minutes = 10) =>
  async (me: Who, at: string, link: string) => {
    const sealed = asyncHooks(store)!.seal(link)!;
    const { pass: p, until } = await issuePgPass(store, me, sealed, "file", minutes);
    return {
      keep: `${at}/file/NAME?pass=${p}`,
      read: `${at}/file/NAME?doc=DOC&pass=${p}`,
      until: new Date(until).toISOString(),
    };
  };

/** For an app that tries assemblies: whose Preview a pass is, and its copy. */
export const previews = new WeakMap<Catboat, (pass: string) => Promise<{ who: Who; t: Catboat } | undefined>>();

/** `/file/:name` route for Postgres apps (`GET`/`HEAD`/`PUT`), matching `catboat/files` quotas, ETag revalidation,
 * crash-safe sweep staging, and Preview copy reads (`?pass=` with a Preview's). */
export function postgresFiles(
  s: Catboat,
  store: PostgresDocStore,
  blobStore: Store,
  { max = 8 * 1024 * 1024, guest, publicFiles, unheld = 64 * 1024 * 1024, after = wait() }: FilesOptions = {},
) {
  const allowPublic = publicFiles ?? s.publicFiles();
  const no = (status: number, words: string) => new Response(words, { status });
  const shut = () => no(401, "That link opens nothing.");

  const readPg = reading(store.sql, store.schema);
  if (store.sql.options.max === 1)
    throw new Error("files need a pool of two connections or more: a sweep holds one, and writes on another");

  const heldIn = async (tx: TransactionSQL) => {
    const rows = (await tx.unsafe(
      `${valuesIn("docs d where d.fields is not null")}
       select distinct v #>> '{}' as name from tree where jsonb_typeof(v) = 'string' and v #>> '{}' like 'file:%'`,
    )) as { name: string }[];
    return new Set(rows.map((r) => r.name));
  };

  const uploading = new Map<string, Promise<boolean>>();
  const sweeping = new Map<string, Promise<void>>();

  /** Say a file is kept before its bytes are, so that what somebody keeps at once, on any server, counts towards what
   * they may keep that nothing holds. Which of theirs are `held` is asked only where all of them come to more than that.
   * Answers when it was said, and whether for the first time; nothing, where there is no room. */
  async function claim(
    name: string,
    keeper: string,
    size: number,
    held?: Set<string>,
  ): Promise<{ at: number; fresh: boolean } | undefined> {
    const at = Date.now();
    const fresh = await store.mutate(async (tx) => {
      const [had] = (await tx`select unheld from catboat_file where name = ${name}`) as { unheld: unknown }[];
      if (had) {
        if (had.unheld != null) await tx`update catboat_file set unheld = ${at} where name = ${name}`;
        return false;
      }
      const [loose] = (await tx`
        select coalesce(sum(size), 0)::float8 as n from catboat_file
        where who = ${keeper} and name not in (select jsonb_array_elements_text(${JSON.stringify([...(held ?? [])])}::text::jsonb))
      `) as { n: number }[];
      if (loose!.n + size > unheld) return undefined;
      await tx`insert into catboat_file (name, who, size, at, unheld) values (${name}, ${keeper}, ${size}, ${at}, ${at})`;
      return true;
    });
    if (fresh !== undefined) return { at, fresh };
    return held ? undefined : claim(name, keeper, size, await readPg(heldIn));
  }

  const neededIn = async (tx: TransactionSQL, name: string, now: number) => {
    const rows = (await tx`select unheld from catboat_file where name = ${name}`) as {
      unheld: string | number | null;
    }[];
    if (!rows.length) return false;
    const u = rows[0]!.unheld == null ? null : Number(rows[0]!.unheld);
    if (u == null || u > now - after) return true;
    return (await heldIn(tx)).has(name);
  };

  /** One server sweeps at a time: another, whose turn comes meanwhile, leaves it to the one that is. A server that stops
   * lets go as its connection closes. */
  async function sweepAlone() {
    if (s.unavailable()) return;
    const conn = await store.sql.reserve();
    try {
      const [mine] = (await conn`
        select pg_try_advisory_lock(hashtextextended(${`catboat sweeps ${store.schema}`}, 0)) as yes
      `) as { yes: boolean }[];
      if (mine!.yes) await sweep();
    } finally {
      await Promise.allSettled([conn`select pg_advisory_unlock_all()`]);
      await Promise.allSettled([conn.release()]);
    }
  }

  async function sweep() {
    const now = Date.now();
    const { old, pending } = await store.mutate(async (tx) => {
      const oldList: string[] = [];
      const holding = await heldIn(tx);
      const all = (await tx`select name, unheld from catboat_file`) as {
        name: string;
        unheld: string | number | null;
      }[];
      for (const row of all) {
        const u = row.unheld == null ? null : Number(row.unheld);
        if (holding.has(row.name)) {
          if (u != null) await tx`update catboat_file set unheld = null where name = ${row.name}`;
        } else if (u == null) {
          await tx`update catboat_file set unheld = ${now} where name = ${row.name}`;
        } else if (u <= now - after) {
          oldList.push(row.name);
        }
      }
      const pend = (await tx`select name from catboat_sweeping`) as { name: string }[];
      return { old: oldList, pending: pend.map((r) => r.name) };
    });

    for (const name of new Set([...pending, ...old])) {
      if (uploading.has(name) || sweeping.has(name)) continue;
      const key = rawFileKey(name);
      const keptFile = blobStore.file(key);
      const copy = blobStore.file(stagingKey(key));
      const needed = () => readPg((tx) => neededIn(tx, name, now));
      const isSweeping = () =>
        readPg(async (tx) => ((await tx`select 1 from catboat_sweeping where name = ${name}`) as unknown[]).length > 0);
      let sweptDone!: () => void;
      sweeping.set(name, new Promise<void>((resolve) => (sweptDone = resolve)));
      let gone = false;
      try {
        if (!(await isSweeping())) {
          if (!(await keptFile.exists())) {
            await store.mutate(async (tx) => {
              if (!(await neededIn(tx, name, now))) await tx`delete from catboat_file where name = ${name}`;
            });
            continue;
          }
          if (await needed()) continue;
          await copy.write(await new Response(keptFile.stream()).bytes(), { type: Bun.file(key).type });
          await store.mutate(async (tx) => {
            await tx`insert into catboat_sweeping (name) values (${name}) on conflict do nothing`;
          });
        }
        if (!(await needed()) && (await keptFile.exists())) {
          await keptFile.delete();
          gone = true;
        }
        let deleted = false;
        if (!(await needed())) {
          deleted = await store.mutate(async (tx) => {
            if (await neededIn(tx, name, now)) return false;
            await tx`delete from catboat_file where name = ${name}`;
            return true;
          });
        }
        if (!deleted) {
          const restore = blobStore.file(key);
          const staged = blobStore.file(stagingKey(key));
          if ((gone || !(await restore.exists())) && (await staged.exists()))
            await restore.write(await new Response(staged.stream()).bytes(), { type: Bun.file(key).type });
        }
        const staged = blobStore.file(stagingKey(key));
        if (await staged.exists()) await staged.delete();
        await store.mutate(async (tx) => {
          await tx`delete from catboat_sweeping where name = ${name}`;
        });
      } catch (e) {
        console.error(`sweeping ${name} failed, to be tried again:`, e);
      } finally {
        sweeping.delete(name);
        sweptDone();
      }
    }
  }

  let activeSweep: Promise<void> | undefined;
  const runSweep = () => {
    activeSweep = (async () => {
      try {
        await sweepAlone();
      } catch (e) {
        console.error("sweeping the files failed, to be tried again:", e);
      } finally {
        activeSweep = undefined;
      }
    })();
  };
  runSweep();
  const timer = setInterval(runSweep, HOUR);
  timer.unref();
  s.onStop(async () => {
    clearInterval(timer);
    await activeSweep;
  });

  async function keep(req: BunRequest<"/file/:name">, me: Who) {
    if (!here(req)) return no(403, "not from here");
    if (Number(req.headers.get("content-length")) > max) return no(413, "that file is too big");
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of req.body ?? []) {
      if ((size += part.length) > max) return no(413, "that file is too big");
      parts.push(part);
    }
    const bytes = Buffer.concat(parts);
    if (!bytes.length) return no(400, "there is nothing in that file");
    const ext = /\.([a-z0-9]{1,8})$/i.exec(req.params.name)?.[1]?.toLowerCase() ?? "bin";
    const key = `${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}.${ext}`;
    const name = `file:${key}`;
    const keeper = String(me);
    for (;;) {
      if (sweeping.has(name)) {
        await sweeping.get(name);
        continue;
      }
      const active = uploading.get(name);
      if (active) {
        if (await active) break;
        continue;
      }
      const { promise, resolve } = Promise.withResolvers<boolean>();
      uploading.set(name, promise);
      let ok = false;
      try {
        const claimed = await claim(name, keeper, bytes.length);
        if (!claimed)
          return no(413, "you have kept that much that nothing holds yet: put what you have kept in a thing first");
        try {
          // said to be kept, they are left by a sweep on another server, or put back by it
          const keptFile = blobStore.file(key);
          if (!(await keptFile.exists())) await keptFile.write(bytes, { type: Bun.file(key).type });
        } catch (e) {
          if (claimed.fresh)
            await store.mutate(async (tx) => {
              await tx`delete from catboat_file where name = ${name} and unheld = ${claimed.at}`;
            });
          throw e;
        }
        ok = true;
      } finally {
        uploading.delete(name);
        resolve(ok);
      }
      break;
    }
    return new Response(name, { status: 201, headers: { location: `/file/${name}` } });
  }

  async function give(req: BunRequest<"/file/:name">, me: Who | null, doc: string, on = s) {
    const { name } = req.params;
    const none = () => (me == null ? shut() : no(404, "there is no such file"));
    if (!NAME.test(name)) return none();
    const theirs = me != null && (await on.holdsAsync(me, doc, name));
    if (!theirs && (!allowPublic || !(await on.holdsAsync(ANYONE, doc, name)))) return none();
    const called = await on.calledAsync(theirs ? me : ANYONE, doc, name);
    const key = rawFileKey(name);
    const keptFile = await openKept(blobStore, key);
    if (!keptFile) return none();
    const type = Bun.file(key).type;
    const disp = disposition(SHOWN.test(type) ? "inline" : "attachment", called, key);
    const etag = disp === "inline" || disp === "attachment" ? `"${key}"` : `"${key}-${Bun.hash(disp).toString(16)}"`;
    if (!theirs && ifNoneMatch(req.headers.get("if-none-match"), etag))
      return new Response(null, {
        status: 304,
        headers: { "cache-control": "no-cache", etag, "content-disposition": disp },
      });
    const headers: Record<string, string> = {
      "content-type": type,
      "cache-control": theirs ? "private, max-age=31536000, immutable" : "no-cache",
      ...(!theirs ? { etag } : {}),
      "content-security-policy": "sandbox; default-src 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-disposition": disp,
    };
    return new Response(req.method === "HEAD" ? null : keptFile.stream(), { headers });
  }

  return {
    async "/file/:name"(req: BunRequest<"/file/:name">) {
      if (s.unavailable()) return unavailableResponse();
      try {
        const at = new URL(req.url).searchParams;
        const given = at.get("pass");
        const tried = given == null ? undefined : await previews.get(s)?.(given);
        const dbPass = given != null && !tried ? await verifyPgPass(store, s, given, "file") : undefined;
        const me = given == null ? await s.whoOfAsync(req, guest ?? s.guest()) : (tried?.who ?? dbPass?.who ?? null);
        if (req.method === "GET" || req.method === "HEAD")
          return await give(req, me, at.get("doc") ?? "", me == null ? s : tried?.t);
        if (me == null) return shut();
        if (req.method === "PUT")
          return tried ? no(403, "a file isn't kept while an assembly is tried") : await keep(req, me);
        return new Response("a file is GET, HEAD or PUT", { status: 405, headers: { allow: "GET, HEAD, PUT" } });
      } catch (e) {
        return orUnavailable(e);
      }
    },
  };
}

// ============================================================================
// Postgres Audit Trail (`catboat_trail`, `doc_trail`)
// ============================================================================

type Hand = { by: number | null; by_name: string | null; via: string | null };

/** Audit trail for Postgres (`catboat/postgres`): creates `catboat_trail` / `catboat_trail_limit` before `appSql`,
 * installs default `auditors`/`trail`/`doc_trail` views after, and records committed writes atomically via `store.recorded()`. */
export function postgresTrail(appSql: PgAppSql = "", options: TrailOptions = {}) {
  const { maxFields = 4096, redact, keep, limit = 200 } = options;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("trail limit is a whole number above zero");

  const composed = async (tx: TransactionSQL) => {
    await tx.unsafe(trailTablesSql);
    await tx`insert into catboat_trail_limit (id, n) values (1, ${limit}) on conflict (id) do update set n = excluded.n`;
    const body = await evalAppSql(appSql, tx);
    return [body, trailRulesSql].filter((part) => part.trim()).join("\n;\n");
  };

  let attached: { s: Catboat; store: PostgresDocStore } | undefined;

  async function hand(me: Who, tx: TransactionSQL): Promise<Hand> {
    const whoStr = String(me);
    const viaRows = (await tx`select name from catboat_agent_name where who = ${whoStr} limit 1`) as { name: string }[];
    const via = viaRows[0]?.name ?? null;
    const memberRows = (await tx`
      select a.member as by, m.name as by_name
      from asks a join member m on m.id = a.member
      where a.who = ${whoStr} limit 1
    `) as { by: number; by_name: string }[];
    if (memberRows[0]) return { by: memberRows[0].by, by_name: memberRows[0].by_name, via };
    return { by: null, by_name: null, via };
  }

  async function sweep(): Promise<number> {
    if (!keep || !attached || attached.s.unavailable()) return 0;
    return attached.store.mutate(async (tx) => {
      let removed = 0;
      if (keep.days != null) {
        const cutoff = new Date(Date.now() - keep.days * 24 * HOUR).toISOString().replace(/\.\d{3}Z$/, "Z");
        const del = (await tx`delete from catboat_trail where at < ${cutoff} returning id`) as { id: number }[];
        removed += del.length;
      }
      if (keep.rows != null) {
        const del = (await tx`
          delete from catboat_trail
          where id not in (select id from catboat_trail order by id desc limit ${keep.rows})
          returning id
        `) as { id: number }[];
        removed += del.length;
      }
      return removed;
    });
  }

  return {
    sql: composed,
    sweep,
    serve(s: Catboat, store: PostgresDocStore) {
      attached = { s, store };

      store.recorded(async (me, w, tx) => {
        if (w.doc === "undo" && w.kind === "the-undo") return;
        const who = await hand(me, tx);
        const op = w.key == null ? "add" : w.fields == null && w.patch == null ? "remove" : "edit";
        const fields = kept(w, maxFields, redact);
        const whoStr = String(me);
        if (w.key != null) {
          const keyJson = JSON.stringify(both(w.key)[0]);
          return async () => {
            await tx`
              insert into catboat_trail (who, by, by_name, via, op, doc, kind, key, fields)
              values (${whoStr}, ${who.by}, ${who.by_name}, ${who.via}, ${op}, ${w.doc}, ${w.kind}, ${keyJson}::text::jsonb, ${fields})
            `;
          };
        }
        const keys = async () =>
          (await allKeysPg(tx, store.schema, viewOf(w.doc), me, w.doc, w.kind)).map((k) => JSON.stringify(k));
        const before = new Set(await keys());
        return async () => {
          const added = (await keys()).filter((k) => !before.has(k));
          const unique = [...new Set(added)];
          const found = unique.length === 1 ? unique[0]! : null;
          await tx`
            insert into catboat_trail (who, by, by_name, via, op, doc, kind, key, fields)
            values (${whoStr}, ${who.by}, ${who.by_name}, ${who.via}, ${op}, ${w.doc}, ${w.kind}, ${found}::text::jsonb, ${fields})
          `;
        };
      });

      if (keep) {
        let activeSweep: Promise<void> | undefined;
        const runSweep = () => {
          activeSweep = (async () => {
            try {
              await sweep();
            } catch (e) {
              console.error("sweeping the trail failed, to be tried again:", e);
            } finally {
              activeSweep = undefined;
            }
          })();
        };
        runSweep();
        const timer = setInterval(runSweep, HOUR);
        timer.unref();
        s.onStop(async () => {
          clearInterval(timer);
          await activeSweep;
        });
      }
    },
  };
}

// ============================================================================
// Postgres Undo / Redo (`catboat_undo`, `doc_undo`, savepoint probes)
// ============================================================================

type UndoEntry = {
  id: number;
  who: string;
  doc: string;
  kind: string;
  key: string | number;
  op: "add" | "edit" | "remove";
  undo_data: string | null;
  redo_data: string | null;
  undone: number;
  /** The agent whose step it is, by name; null for one's own. */
  whose: string | null;
};

const pgUndoOptions = new WeakMap<Catboat, UndoOptions>();
const pgPendingDrops = new WeakMap<Catboat, Promise<unknown>>();

/** Return resolved `UndoOptions` attached to a Postgres `Catboat` so Preview copies mirror live config. */
export const undoOptionsOfPg = (s: Catboat) => pgUndoOptions.get(s);

class SpentError extends No {}
class RollbackSentinel extends Error {}
const ROLLBACK_PROBE = new RollbackSentinel();

const whoKey = (me: Who) => String(both(me)[0]);
const parseFields = (raw: string | null) => (JSON.parse(raw ?? "{}") ?? {}) as Record<string, unknown>;

const jsonKeysOf = (key: string | number): [string, string] => {
  const [n, s] = both(key);
  return [JSON.stringify(n), JSON.stringify(s)];
};

async function viewExistsPg(tx: TransactionSQL, schema: string, doc: string): Promise<string | null> {
  const view = viewOf(doc);
  const rows = (await tx`
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v' limit 1
  `) as unknown[];
  return rows.length ? view : null;
}

async function readRowPg(
  tx: TransactionSQL,
  schema: string,
  view: string,
  me: Who,
  doc: string,
  kind: string,
  key: string | number,
): Promise<{ fields: string | null } | undefined> {
  const [k1, k2] = jsonKeysOf(key);
  const rows = (await tx.unsafe(
    `select fields::jsonb::text as fields from ${qi(schema)}.${qi(view)}
     where who::text = $1 and doc = $2 and kind = $3
       and to_jsonb(key) in ($4::text::jsonb, $5::text::jsonb)
     limit 1`,
    [String(me), doc, kind, k1, k2],
  )) as { fields: string | null }[];
  return rows[0];
}

async function allKeysPg(
  tx: TransactionSQL,
  schema: string,
  view: string,
  me: Who,
  doc: string,
  kind: string,
): Promise<(string | number)[]> {
  const rows = (await tx.unsafe(
    `select to_jsonb(key)::text as k from ${qi(schema)}.${qi(view)}
     where who::text = $1 and doc = $2 and kind = $3`,
    [String(me), doc, kind],
  )) as { k: string }[];
  return rows.map((r) => JSON.parse(r.k) as string | number);
}

async function runProbeSavepoint(
  tx: TransactionSQL,
  probe: (sp: TransactionSQL) => Promise<boolean>,
): Promise<boolean> {
  let ok = false;
  try {
    await tx.savepoint(async (sp) => {
      ok = await probe(sp);
      throw ROLLBACK_PROBE;
    });
  } catch (e) {
    if (e !== ROLLBACK_PROBE) ok = false;
  }
  return ok;
}

/** A writer's member, as `catboat_undo` names them, and every agent whose link that member made. */
async function kinPg(tx: TransactionSQL, who: string) {
  const links = (await tx`
    select member::text as member, 'agent/' || id as who from catboat_link
    where label is not null and member::text = coalesce(
      (select member::text from catboat_link where label is not null and 'agent/' || id = ${who}), ${who})
  `) as { member: string; who: string }[];
  const member = links[0]?.member ?? who;
  return { member, all: [member, ...links.map((l) => l.who)] };
}

/** Whether a step's row, no longer there, comes back by its writer's own steps, as `comesBack` on SQLite (`undo.ts`). */
async function comesBackPg(
  tx: TransactionSQL,
  doc: string,
  step: { id: number; who: string; kind: string },
  key: string | number,
) {
  const [k1, k2] = jsonKeysOf(key);
  const { all } = await kinPg(tx, step.who);
  const found = (await tx`
    select 1 from catboat_undo
    where who = any(${all}::text[]) and doc = ${doc} and kind = ${step.kind}
      and key in (${k1}::text::jsonb, ${k2}::text::jsonb)
      and ((op = 'add' and undone = 1 and id <= ${step.id}) or (op = 'remove' and undone = 0 and id > ${step.id}))
    limit 1
  `) as unknown[];
  return found.length > 0;
}

type OfPg = { doc: string; kind: string };

/** Steps of another thing, gone, that had this key wait under one no row has, as `setAside` says (`undo.ts`). */
async function setAsidePg(tx: TransactionSQL, whos: string[], { doc, kind }: OfPg, key: string | number) {
  const [k1, k2] = jsonKeysOf(key);
  await tx`
    update catboat_undo set key = ${JSON.stringify(crypto.randomUUID())}::text::jsonb
    where who = any(${whos}::text[]) and doc = ${doc} and kind = ${kind} and key in (${k1}::text::jsonb, ${k2}::text::jsonb)
  `;
}

/** What the store set beside a write of one's own is no one else's change, as `settle` says (`undo.ts`). */
async function settlePg(
  tx: TransactionSQL,
  who: string,
  { doc, kind, key }: OfPg & { key: string | number },
  before: string | null,
  after: string | null,
  named: (fields: string | null) => object,
) {
  const names = setBeside(before, after, named);
  if (!names.length) return;
  const [k1, k2] = jsonKeysOf(key);
  const { all } = await kinPg(tx, who);
  const held = (await tx`
    select id, undo_data from catboat_undo
    where who = any(${all}::text[]) and doc = ${doc} and kind = ${kind}
      and key in (${k1}::text::jsonb, ${k2}::text::jsonb) and op <> 'edit'
  `) as { id: number; undo_data: string | null }[];
  for (const h of held)
    await tx`update catboat_undo set undo_data = ${withThese(names, h.undo_data, after)} where id = ${h.id}`;
}

/** Spend the steps in `doc` that need a row no longer there, as `spendRemoved` does on SQLite (`undo.ts`), which says why
 * another agent's on the removed row are their member's from here. */
async function spendRemovedPg(
  tx: TransactionSQL,
  schema: string,
  view: string,
  who: string,
  doc: string,
  kind: string,
  key: string | number,
) {
  const [k1, k2] = jsonKeysOf(key);
  const { member, all } = await kinPg(tx, who);
  await tx`
    update catboat_undo u set who = ${member}, by = l.label
    from catboat_link l
    where u.who = 'agent/' || l.id and u.who <> ${who} and u.who = any(${all}::text[])
      and u.doc = ${doc} and u.kind = ${kind} and u.key in (${k1}::text::jsonb, ${k2}::text::jsonb)
  `;
  // asked once for every thing with a step: a doc many share has many, and the store may be a network away
  const rows = (await tx.unsafe(
    `select u.id, u.who, u.kind, u.key::text as key_json
     from (select distinct who, kind, key from catboat_undo
           where doc = $1 and (op <> 'remove' or undone = 1)
             and not (who = any($2::text[]) and kind = $3 and key in ($4::text::jsonb, $5::text::jsonb))) t
     join catboat_undo u on u.doc = $1 and u.who = t.who and u.kind = t.kind and u.key = t.key
       and (u.op <> 'remove' or u.undone = 1)
     where not exists (select 1 from ${qi(schema)}.${qi(view)} v
       where v.who::text = t.who and v.doc = $1 and v.kind = t.kind and to_jsonb(v.key) #>> '{}' = t.key #>> '{}')`,
    [doc, tx.array(all, "text"), kind, k1, k2],
  )) as { id: number; who: string; kind: string; key_json: string }[];
  for (const r of rows)
    if (!(await comesBackPg(tx, doc, r, JSON.parse(r.key_json) as string | number)))
      await tx`delete from catboat_undo where id = ${r.id}`;
}

/** Attach Postgres undo/redo capture and replay hooks directly onto `s` and `store` (also reused by Preview copies). */
export function attachUndoPg(s: Catboat, store: PostgresDocStore, options: UndoOptions = {}) {
  const max = checkMax(options.max ?? 50);
  const skipped = new Set([...DEFAULT_SKIP, ...(options.skip ?? [])]);
  pgUndoOptions.set(s, { max, skip: skipped });

  const dropIds = (ids: number[]) => {
    if (!ids.length) return;
    const drop = store.mutate(async (tx) => {
      await tx`delete from catboat_undo where id = any(${ids}::int[])`;
    });
    // with those still being dropped, so whoever waits waits for them all
    pgPendingDrops.set(
      s,
      Promise.allSettled([pgPendingDrops.get(s), drop]).then(() => undefined),
    );
  };

  s.onStop(async () => {
    await pgPendingDrops.get(s);
  });

  const undoAround: PgAround = async (me, w, run, tx) => {
    if (w.doc !== "undo") return run();
    const who = whoKey(me);
    if (w.kind !== "the-undo" || w.patch != null || w.fields == null || (w.key != null && String(w.key) !== who))
      return;
    const { step, id } = w.fields as { step?: unknown; id?: unknown };
    if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
    const isUndo = step === "undo";
    const verb = isUndo ? "undone" : "redone";
    const staleIds: number[] = [];
    let entryId: number | null = null;

    try {
      let entry: UndoEntry | undefined;
      for (;;) {
        const want = isUndo ? 0 : 1;
        const rows = (await tx.unsafe(
          `select u.id, u.who, u.doc, u.kind, u.key::text as key_json, u.op, u.undo_data, u.redo_data, u.undone, o.by as whose
           from catboat_undo_of o join catboat_undo u on u.id = o.id where o.who = $1 and o.undone = $2
           order by o.id ${isUndo ? "desc" : "asc"} limit 1`,
          [who, want],
        )) as (Omit<UndoEntry, "key"> & { key_json: string })[];
        const row = rows[0];
        if (!row) {
          if (staleIds.length) throw new SpentError(`that can't be ${verb} any more`);
          throw new No(isUndo ? "nothing to undo" : "nothing to redo");
        }
        entry = { ...row, key: JSON.parse(row.key_json) as string | number };
        const view = await viewExistsPg(tx, store.schema, entry.doc);
        const needsRow = entry.op === "edit" || (entry.op === "add" && isUndo) || (entry.op === "remove" && !isUndo);
        if (needsRow && (!view || !(await readRowPg(tx, store.schema, view, me, entry.doc, entry.kind, entry.key)))) {
          staleIds.push(entry.id);
          await tx`delete from catboat_undo where id = ${entry.id}`;
          continue;
        }
        // asked for by the step it was: one written since, by the member or an agent, is not taken in its place
        if (id != null && id !== entry.id) throw new No(comesFirst(entry.whose, isUndo));
        entryId = entry.id;
        break;
      }

      const curEntry = entry;
      const targetView = await viewExistsPg(tx, store.schema, curEntry.doc);
      if (!targetView) throw new SpentError(`that couldn't be ${verb}`);

      const runTarget = async (msg: Write) => {
        const changed = await store.applyInTx(tx, me, msg, {
          withHooks: true,
          skipAround: undoAround,
          skipRecorder: undoRecorder,
        });
        if (!changed) throw new SpentError(`that couldn't be ${verb}`);
      };

      if (curEntry.op === "edit") {
        const cur = (await readRowPg(tx, store.schema, targetView, me, curEntry.doc, curEntry.kind, curEntry.key))!;
        const curObj = parseFields(cur.fields);
        const patch = JSON.parse(isUndo ? curEntry.undo_data! : curEntry.redo_data!) as PatchOp[];
        const tested = new Set(patch.filter((op) => op.op === "test").map((op) => op.path));
        for (const op of patch) {
          if (op.op === "add" && !tested.has(op.path) && Object.hasOwn(curObj, parsePointer(op.path)[0]!))
            throw new SpentError("it changed since you read it");
        }
        const again: Write = { doc: curEntry.doc, kind: curEntry.kind, key: curEntry.key, patch };
        await runTarget(again);
        const after = await readRowPg(tx, store.schema, targetView, me, curEntry.doc, curEntry.kind, curEntry.key);
        if (after) await settlePg(tx, who, curEntry, cur.fields, after.fields, namedBy(again));
      } else if ((curEntry.op === "add" && isUndo) || (curEntry.op === "remove" && !isUndo)) {
        const cur = (await readRowPg(tx, store.schema, targetView, me, curEntry.doc, curEntry.kind, curEntry.key))!;
        if (!deepEqual(saidOf(curEntry.doc, cur.fields), saidOf(curEntry.doc, curEntry.undo_data)))
          throw new SpentError("it changed since you read it");
        await runTarget({ doc: curEntry.doc, kind: curEntry.kind, key: curEntry.key, fields: null });
        await spendRemovedPg(tx, store.schema, targetView, who, curEntry.doc, curEntry.kind, curEntry.key);
      } else {
        const before = new Set(
          (await allKeysPg(tx, store.schema, targetView, me, curEntry.doc, curEntry.kind)).map(String),
        );
        await runTarget({
          doc: curEntry.doc,
          kind: curEntry.kind,
          fields: parseFields(curEntry.op === "add" ? curEntry.redo_data : curEntry.undo_data),
        });
        const added = (await allKeysPg(tx, store.schema, targetView, me, curEntry.doc, curEntry.kind)).filter(
          (k) => !before.has(String(k)),
        );
        if (added.length === 0) throw new SpentError(`that couldn't be ${verb}`);
        if (added.length === 1) {
          const createdKey = added[0]!;
          const created = await readRowPg(tx, store.schema, targetView, me, curEntry.doc, curEntry.kind, createdKey);
          let snapshot = created?.fields ?? "{}";
          if (curEntry.op === "remove") {
            const rest = diffPatch(parseFields(created?.fields ?? "{}"), parseFields(curEntry.undo_data));
            if (rest.length) {
              const ROLLBACK_RESTORE = new RollbackSentinel();
              try {
                await tx.savepoint(async (sp) => {
                  await store.applyInTx(sp, me, {
                    doc: curEntry.doc,
                    kind: curEntry.kind,
                    key: createdKey,
                    patch: rest,
                  });
                  const after = await readRowPg(
                    sp,
                    store.schema,
                    targetView,
                    me,
                    curEntry.doc,
                    curEntry.kind,
                    createdKey,
                  );
                  if (!after) throw ROLLBACK_RESTORE;
                  snapshot = after.fields ?? "{}";
                });
              } catch (e) {
                if (e !== ROLLBACK_RESTORE && !isPgAppRefusal(e)) throw e;
              }
            }
          }
          await settlePg(tx, who, curEntry, curEntry.undo_data, snapshot, () => ({}));
          await tx`update catboat_undo set undo_data = ${snapshot} where id = ${curEntry.id}`;
          if (String(createdKey) !== String(curEntry.key)) {
            const { all } = await kinPg(tx, who);
            const [oldK1, oldK2] = jsonKeysOf(curEntry.key);
            const newKeyJson = JSON.stringify(both(createdKey)[0]);
            await setAsidePg(tx, all, curEntry, createdKey);
            // back to the thing before of that key, if there was one: a remove undone since took nothing away
            if (curEntry.op === "remove") {
              await tx`
                update catboat_undo set key = ${newKeyJson}::text::jsonb
                where who = any(${all}::text[]) and doc = ${curEntry.doc} and kind = ${curEntry.kind}
                  and key in (${oldK1}::text::jsonb, ${oldK2}::text::jsonb) and id <= ${curEntry.id}
                  and id > coalesce((
                    select max(id) from catboat_undo
                    where who = any(${all}::text[]) and doc = ${curEntry.doc} and kind = ${curEntry.kind}
                      and key in (${oldK1}::text::jsonb, ${oldK2}::text::jsonb) and op = 'remove' and undone = 0 and id < ${curEntry.id}
                  ), 0)
              `;
            } else {
              await tx`
                update catboat_undo set key = ${newKeyJson}::text::jsonb
                where who = any(${all}::text[]) and doc = ${curEntry.doc} and kind = ${curEntry.kind}
                  and key in (${oldK1}::text::jsonb, ${oldK2}::text::jsonb) and id >= ${curEntry.id}
                  and id < coalesce((
                    select min(id) from catboat_undo
                    where who = any(${all}::text[]) and doc = ${curEntry.doc} and kind = ${curEntry.kind}
                      and key in (${oldK1}::text::jsonb, ${oldK2}::text::jsonb) and op = 'add' and id > ${curEntry.id}
                  ), 2147483647)
              `;
            }
          }
        }
      }
      await run();
    } catch (e) {
      if (e instanceof SpentError || e instanceof PatchError) {
        dropIds(entryId != null ? [...staleIds, entryId] : staleIds);
        throw new No(`that can't be ${verb} any more`, { cause: e });
      }
      const spent = entryId != null && !isPgAppRefusal(e) && !isPassing(e);
      dropIds(spent ? [...staleIds, entryId!] : staleIds);
      throw e;
    }
  };
  store.around(undoAround);

  const undoRecorder: PgRecorded = async (me, w, tx) => {
    if (skipped.has(w.doc.split("/")[0]!)) return;
    const view = viewOf(w.doc);
    const who = whoKey(me);

    const push = async (
      op: UndoEntry["op"],
      key: string | number,
      undoData: string | null,
      redoData: string | null,
    ) => {
      const keyJson = JSON.stringify(both(key)[0]);
      const { member, all } = await kinPg(tx, who);
      const [k1, k2] = jsonKeysOf(key);
      if (op === "add") await setAsidePg(tx, all, w, key);
      // what a write ends of what could be redone, as on SQLite (`undo.ts`)
      await tx`
        delete from catboat_undo where who = any(${all}::text[]) and undone = 1
          and (${who === member} or (doc = ${w.doc} and kind = ${w.kind} and key in (${k1}::text::jsonb, ${k2}::text::jsonb)))
      `;
      await tx`
        insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data)
        values (${who}, ${w.doc}, ${w.kind}, ${keyJson}::text::jsonb, ${op}, ${undoData}, ${redoData})
      `;
      // a member and their agents have `max` between them, as the member steps back through them all, and `MOST_HELD`
      await tx`
        delete from catboat_undo
        where id in (
          select id from (
            select id, row_number() over last as nth,
              sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last as held
            from catboat_undo where who = any(${all}::text[]) and undone = 0
            window last as (order by id desc)
          ) s where nth > ${max} or nth > 1 and held > ${MOST_HELD}
        )
      `;
    };

    if (w.key == null) {
      const before = new Set((await allKeysPg(tx, store.schema, view, me, w.doc, w.kind)).map(String));
      return async () => {
        const added = (await allKeysPg(tx, store.schema, view, me, w.doc, w.kind)).filter(
          (k) => !before.has(String(k)),
        );
        if (added.length !== 1) return;
        const key = added[0]!;
        const reversible = await runProbeSavepoint(tx, async (sp) => {
          const changed = await store.applyInTx(sp, me, { doc: w.doc, kind: w.kind, key, fields: null });
          return changed && !(await readRowPg(sp, store.schema, view, me, w.doc, w.kind, key));
        });
        if (!reversible) return;
        const row = await readRowPg(tx, store.schema, view, me, w.doc, w.kind, key);
        await push("add", both(key)[0], row?.fields ?? "{}", JSON.stringify(w.fields ?? {}));
      };
    }

    const before = await readRowPg(tx, store.schema, view, me, w.doc, w.kind, w.key);
    if (!before) return;
    if (w.fields == null && w.patch == null) {
      return async () => {
        if (await readRowPg(tx, store.schema, view, me, w.doc, w.kind, w.key!)) return;
        await spendRemovedPg(tx, store.schema, view, who, w.doc, w.kind, w.key!);
        const beforeKeys = new Set((await allKeysPg(tx, store.schema, view, me, w.doc, w.kind)).map(String));
        const reversible = await runProbeSavepoint(tx, async (sp) => {
          const changed = await store.applyInTx(sp, me, {
            doc: w.doc,
            kind: w.kind,
            fields: parseFields(before.fields),
          });
          if (!changed) return false;
          const inserted = (await allKeysPg(sp, store.schema, view, me, w.doc, w.kind)).filter(
            (k) => !beforeKeys.has(String(k)),
          );
          return inserted.length === 1;
        });
        if (reversible) await push("remove", both(w.key!)[0], before.fields ?? "{}", null);
      };
    }

    const named = namedBy(w);
    return async () => {
      const after = await readRowPg(tx, store.schema, view, me, w.doc, w.kind, w.key!);
      if (!after) return;
      const beforeObj = named(before.fields);
      const afterObj = named(after.fields);
      await settlePg(tx, who, { ...w, key: w.key! }, before.fields, after.fields, named);
      const undoOps = between(w.doc, afterObj, beforeObj);
      if (!undoOps.length) return;
      const redoOps = between(w.doc, beforeObj, afterObj);
      await push("edit", both(w.key!)[0], JSON.stringify(undoOps), JSON.stringify(redoOps));
    };
  };
  store.recorded(undoRecorder);
}

/** Per-member undo/redo ledger for Postgres (`catboat/postgres`): creates `catboat_undo` before `appSql`, installs
 * `doc_undo` and triggers after, and exposes `serve(s, store)`, `undoAsync(me)`, and `redoAsync(me)`. */
export function postgresUndo(appSql: PgAppSql = "", options: UndoOptions = {}) {
  checkMax(options.max ?? 50);

  const composed = async (tx: TransactionSQL) => {
    await tx.unsafe(undoTablesSql);
    const body = await evalAppSql(appSql, tx);
    return [body, undoRulesSql].filter((part) => part.trim()).join("\n;\n");
  };

  let server: Catboat | undefined;
  const requireServer = () => {
    if (!server) throw new Error("call postgresUndo.serve(s, store) first");
    return server;
  };

  return {
    sql: composed,
    serve(s: Catboat, store: PostgresDocStore) {
      server = s;
      attachUndoPg(s, store, options);
    },
    undoAsync: async (me: Who) => {
      const s = requireServer();
      try {
        return await s.writeAsync(me, { doc: "undo", kind: "the-undo", fields: { step: "undo" } });
      } finally {
        await pgPendingDrops.get(s);
      }
    },
    redoAsync: async (me: Who) => {
      const s = requireServer();
      try {
        return await s.writeAsync(me, { doc: "undo", kind: "the-undo", fields: { step: "redo" } });
      } finally {
        await pgPendingDrops.get(s);
      }
    },
  };
}
