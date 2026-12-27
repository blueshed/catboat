// The store on PostgreSQL (`src/store/sqlite.ts` is SQLite's), put together from its steps, in `src/store/postgres/`: docs read by their
// views (`views.ts`, `ask.ts`) and written by their triggers (`write.ts`), each write one transaction that tells the other
// servers what it changed (`hear.ts`). Links are sealed here, and the secret never goes to PostgreSQL.
import { randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { askingIn } from "./postgres/ask.ts";
import { authIn } from "./postgres/auth.ts";
import { hearing } from "./postgres/hear.ts";
import { presentIn } from "./postgres/present.ts";
import { checkIdent } from "./postgres/sql.ts";
import { installPgTriggers } from "./postgres/touch.ts";
import { inSchema } from "./postgres/transaction.ts";
import { viewsIn } from "./postgres/views.ts";
import { linkOpensPg, linksIn } from "./postgres/who.ts";
import { type PgAround, type PgRecorded, writingIn } from "./postgres/write.ts";
import { sealer } from "./seal.ts";
import { type DocStore, isPassing, registerHooks, viewOf, type Who, type Write } from "./store.ts";

export type PostgresDocStoreOptions = {
  /** Target Postgres schema (default: `"public"`). */
  schema?: string;
  /** Secret used to seal links in-process (`LINK_KEY`); never sent to Postgres. */
  secret?: string;
  /** `LISTEN`/`NOTIFY` channel name (default: `catboat_<schema>`). */
  channel?: string;
  /** Unique process identifier for presence ownership and skipping own `NOTIFY` echo. */
  instance?: string;
  /** Presence heartbeat interval in ms while sockets are open (default: 20_000). */
  heartbeatMs?: number;
  /** Start session-mode `LISTEN` (default: `true`; set `false` for ephemeral trial schemas). */
  listen?: boolean;
  /** How long one statement may take, in ms, on a trial's copy (default: as long as it takes). */
  timeoutMs?: number;
  /** Another server has this schema open and made its triggers: it is joined as it is (default: `false`). */
  joins?: boolean;
};

export interface PostgresDocStore extends DocStore {
  readonly sql: SQL;
  readonly schema: string;
  readonly channel: string;
  readonly instance: string;
  /** Run arbitrary Postgres work inside one transaction with `search_path` set and `NOTIFY` on commit. */
  mutate<T>(work: (tx: TransactionSQL) => Promise<T>, options?: { ddl?: boolean; lock?: boolean }): Promise<T>;
  /** Install/refresh `catboat_json_patch`, `catboat_touch`, and per-table triggers in `schema`. */
  ensureTriggers(tx?: SQL): Promise<void>;
  /** Wrap each doc write inside the same Postgres transaction. */
  around(f: PgAround): void;
  /** Run inside each doc write's Postgres transaction so side effects commit atomically. */
  recorded(f: PgRecorded): void;
  /** Apply a doc write inside an active Postgres transaction, optionally running other around/recorded hooks. */
  applyInTx(
    tx: TransactionSQL,
    me: Who,
    msg: Write,
    options?: { withHooks?: boolean; skipAround?: PgAround; skipRecorder?: PgRecorded },
  ): Promise<boolean>;
  /** Query-plan health report for `doc_*` views using `EXPLAIN (FORMAT JSON)`. */
  health(only?: ReadonlySet<string>): Promise<string>;
  /** Release presence rows, stop heartbeats, and unlisten. */
  close(): Promise<void>;
}

/** What the schema has as the store is opened: which of catboat's own tables, whether people sign in, and whether links open
 * it. */
async function hasNow(tx: TransactionSQL, schema: string) {
  const objs = new Set(
    (
      (await tx`
        select c.relname as name
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relkind in ('r', 'p', 'v', 'm')
      `) as { name: string }[]
    ).map((r) => r.name),
  );
  const hasAccountMode =
    objs.has("catboat_auth") &&
    ((await tx`select 1 from catboat_auth where mode = 'accounts' limit 1`) as unknown[]).length > 0;
  const hasValidLink = await linkOpensPg(tx, schema);
  return {
    hasAccountMode,
    hasValidLink,
    presence: objs.has("catboat_present") && objs.has("catboat_present_instance"),
    hasMemberLinks: objs.has("member_links"),
    hasAsks: objs.has("asks"),
    hasCatboatLink: objs.has("catboat_link"),
  };
}

/** Open a Postgres-backed `DocStore` running over PgBouncer (`max: 5`) or direct Postgres connections. */
export async function openPostgresDocStore(
  sql: SQL,
  {
    schema = "public",
    secret = "",
    channel = `catboat_${schema}`,
    instance = randomUUID(),
    heartbeatMs = 20_000,
    listen = true,
    timeoutMs,
    joins = false,
  }: PostgresDocStoreOptions = {},
): Promise<PostgresDocStore> {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  const at = inSchema(sql, schema, timeoutMs);
  const { begins, runRead } = at;
  const links = sealer(secret);

  const has = await sql.begin(async (tx) => {
    await tx.unsafe(begins);
    if (!joins) await installPgTriggers(tx, schema, channel);
    const has = await hasNow(tx, schema);
    if (has.presence) await tx`delete from catboat_present_instance where instance = ${instance}`;
    return has;
  });

  const views = viewsIn(at);
  const { inspectView } = views;
  const { askParts, ...asking } = askingIn(at, views, links);
  const { whoLookup, guestLookup, ownToken } = linksIn(at, has);
  const heard = await hearing(sql, { channel, instance, listen }, views.invalidate);
  const { commitWrite, mutate, applyInTx, around, recorded } = writingIn(at, views, heard, links, channel);
  const here = presentIn(at, { mutate }, { instance, heartbeatMs });

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await Promise.all([here.close(), heard.close()]);
  };

  const store: PostgresDocStore = {
    sql,
    schema,
    channel,
    instance,
    auth: authIn(at, { mutate }, links),
    watch: heard.watch,
    mutate,
    ensureTriggers: async (tx) => {
      if (tx) await installPgTriggers(tx, schema, channel);
      else await sql.begin((t) => installPgTriggers(t, schema, channel));
    },
    around,
    recorded,
    applyInTx,
    health: views.health,
    close,
  };

  registerHooks(store, {
    ...asking,
    passing: isPassing,
    presence: has.presence,
    hasAccountMode: has.hasAccountMode,
    hasValidLink: has.hasValidLink,
    seal: links.seal,
    unseal: links.unseal,
    hasView: async (doc) => (await inspectView(viewOf(doc))) != null,
    hasAssembliesFor: async (me) =>
      runRead(async (tx) => {
        const v = (await tx`
          select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${schema} and c.relname = 'doc_assemblies' and c.relkind = 'v'
        `) as unknown[];
        if (!v.length || !has.hasAsks) return false;
        const a = (await tx`select 1 from asks where who::text = ${String(me)} limit 1`) as unknown[];
        return a.length > 0;
      }),
    partsOf: async (view, tx) => {
      const meta = await inspectView(view, tx);
      return meta ? meta.parts.map(({ reads, clock, sort }) => ({ reads, clock, sort })) : [];
    },
    invalidateParts: views.invalidate,
    ask: askParts,
    snapshot: (work) =>
      sql.begin("read only isolation level repeatable read", async (tx) => {
        await tx.unsafe(begins);
        const asOfNow = views.snapshot();
        return work((fn) =>
          tx.savepoint((sp) => {
            asOfNow(sp);
            return fn(sp);
          }),
        );
      }),
    read: (work) => runRead(async (tx) => work(tx)),
    authTouched: async (inv) => {
      if (inv.whole) return true;
      const auth = await views.getAuthTables();
      return inv.tables.some((t) => auth === "any" || auth.has(t));
    },
    who: whoLookup,
    guestWhose: guestLookup,
    ownToken,
    present: async (me, online) => {
      if (has.presence) await here.present(me, online);
    },
    close,
    write: commitWrite,
  });

  return store;
}
