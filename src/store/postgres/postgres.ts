// A store on PostgreSQL, which several servers can share. A doc is read through its view (`read/`) and written through the view's
// triggers (`write/`), and each write tells the other servers what it changed. SQLite's is `src/store/sqlite/sqlite.ts`.
import { randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { sealer } from "../sqlite/who/seal.ts";
import { type AskAgain, type DocStore, type LinkStore, registerHooks, viewOf, type Who } from "../store.ts";
import { isPassing, type Write } from "../write.ts";
import { createQueries } from "./read/ask.ts";
import { createMoments, MOMENT } from "./read/moments.ts";
import { createViews } from "./read/views.ts";
import { checkIdent } from "./sql.ts";
import { createSchema } from "./transaction.ts";
import { postgresAuth } from "./who/accounts.ts";
import { createLinksPg, type Features, linkOpensPg } from "./who/links.ts";
import { createPresence } from "./who/presence.ts";
import { createListener } from "./write/listen.ts";
import { installPgTriggers } from "./write/touched.ts";
import { createPgWriter, type PgAround, type PgRecorded } from "./write/write.ts";

export type PostgresDocStoreOptions = {
  /** The app's schema (default: `"public"`). */
  schema?: string;
  /** The secret that links are encrypted with (`LINK_KEY`). It is never sent to PostgreSQL. */
  secret?: string;
  /** The channel that servers tell each other of writes on (default: `catboat_<schema>`). */
  channel?: string;
  /** A name for this server that no other has (default: a random one). */
  instance?: string;
  /** How often this server says again who has a page open on it, in ms (default: 20_000). */
  heartbeatMs?: number;
  /** Whether to hear of what other servers write (default: `true`). The copy that an assembly is tried on doesn't. */
  listen?: boolean;
  /** How long one statement may take, in ms (default: as long as it needs). */
  timeoutMs?: number;
  /** Whether another server has made this schema's triggers already, so that they are left as they are (default: `false`). */
  joins?: boolean;
};

export interface PostgresDocStore extends DocStore {
  readonly sql: SQL;
  readonly schema: string;
  readonly channel: string;
  readonly instance: string;
  /** Write something that isn't in a doc, in one transaction, and tell whoever has a doc open that it changes. Say `ddl` if it
   * changes tables or views. With `lock: false` it doesn't wait for other writes. */
  mutate<T>(work: (tx: TransactionSQL) => Promise<T>, options?: { ddl?: boolean; lock?: boolean }): Promise<T>;
  /** Put the triggers that note writes on every table there is now. */
  ensureTriggers(tx?: SQL): Promise<void>;
  /** Run something around each write of a doc, in its transaction. */
  around(f: PgAround): void;
  /** Run something before each write of a doc, in its transaction, and what that answers after it. */
  recorded(f: PgRecorded): void;
  /** Write to a doc in a transaction that is open already, with the app's hooks only if asked. Answers whether anything changed. */
  applyInTx(
    tx: TransactionSQL,
    me: Who,
    msg: Write,
    options?: { withHooks?: boolean; skipAround?: PgAround; skipRecorder?: PgRecorded },
  ): Promise<boolean>;
  /** How each doc view is asked, in words. */
  health(only?: ReadonlySet<string>): Promise<string>;
  /** Stop hearing of writes, and say that nobody has a page open here. */
  close(): Promise<void>;
}

async function findFeatures(tx: TransactionSQL, schema: string): Promise<Features> {
  const relations = (await tx`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind in ('r', 'p', 'v', 'm')
  `) as { name: string }[];
  const names = new Set(relations.map(({ name }) => name));
  const accounts = names.has("catboat_auth")
    ? ((await tx`select 1 from catboat_auth where mode = 'accounts' limit 1`) as unknown[])
    : [];
  return {
    hasAccountMode: accounts.length > 0,
    hasValidLink: await linkOpensPg(tx, schema),
    hasPresence: names.has("catboat_present") && names.has("catboat_present_instance"),
    hasMemberLinks: names.has("member_links"),
    hasAsks: names.has("asks"),
    hasCatboatLink: names.has("catboat_link"),
  };
}

/** Open a store on PostgreSQL, directly or through a pool (PgBouncer). */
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
  const on = createSchema(sql, schema, timeoutMs);
  const has = await sql.begin(async (tx) => {
    await tx.unsafe(on.setup);
    if (!joins) await installPgTriggers(tx, schema, channel);
    const has = await findFeatures(tx, schema);
    if (has.hasPresence) await tx`delete from catboat_present_instance where instance = ${instance}`;
    return has;
  });

  const seal = sealer(secret);
  const views = createViews(on);
  const queries = createQueries(on, views, seal);
  const moments = createMoments();
  const listener = await createListener(sql, { channel, instance, listen }, views.invalidate, (xid) =>
    moments.heard(xid),
  );
  const writer = createPgWriter(on, views, queries, listener, seal, channel, has.hasCatboatLink);
  const presence = createPresence(on, writer, { instance, heartbeatMs });

  let isClosed = false;
  const close = async () => {
    if (isClosed) return;
    isClosed = true;
    await Promise.all([presence.close(), listener.close()]);
  };

  const store: PostgresDocStore = {
    sql,
    schema,
    channel,
    instance,
    auth: postgresAuth(on, writer, seal),
    watch: listener.watch,
    mutate: writer.mutate,
    ensureTriggers: async (tx) => {
      if (tx) await installPgTriggers(tx, schema, channel);
      else await sql.begin((tx) => installPgTriggers(tx, schema, channel));
    },
    around: writer.around,
    recorded: writer.recorded,
    applyInTx: writer.applyInTx,
    health: views.health,
    close,
  };

  const partsOf = async (view: string, tx?: unknown) => (await views.inspectView(view, tx))?.parts ?? [];

  async function askViewAgain(tx: TransactionSQL, asked: AskAgain) {
    const { view, docs, chooseParts, onParts, onWhole } = asked;
    const parts = await partsOf(view, tx);
    const askWhole = onParts(parts, await queries.askParts(view, chooseParts(parts), docs, tx));
    if (askWhole.length) onWhole(parts, await queries.askParts(view, [...parts.keys()], askWhole, tx), askWhole);
  }

  const links: LinkStore = {
    ...createLinksPg(on, has),
    seal: seal.seal,
    unseal: seal.unseal,
    async mayChangeLinks(what) {
      if (what.whole) return true;
      const tables = await views.getLinkTables();
      return what.tables.some((table) => tables === "any" || tables.has(table));
    },
  };

  const momentOf = async (tx: unknown) => {
    const [row] = (await (tx as TransactionSQL).unsafe(`select ${MOMENT} as moment`)) as [{ moment: string }];
    return row.moment;
  };

  registerHooks(store, {
    moments: { ...moments, now: momentOf },
    passing: isPassing,
    presence: has.hasPresence,
    links,
    partsOf,
    ask: queries.askParts,
    askAgain: (all) =>
      sql.begin("read only isolation level repeatable read", async (tx) => {
        await tx.unsafe(on.setup);
        moments.asked(await momentOf(tx));
        const seesNow = views.snapshot();
        // each in a savepoint, as PostgreSQL answers nothing more in a transaction once something in it has failed
        for (const asked of all)
          await tx
            .savepoint(async (sp) => {
              seesNow(sp);
              await askViewAgain(sp, asked);
            })
            .catch(asked.onFailed);
      }),
    read: (work) => on.runRead(async (tx) => work(tx)),
    list: queries.list,
    holds: queries.holds,
    called: queries.called,
    hasView: async (doc) => (await views.inspectView(viewOf(doc))) != null,
    hasAssembliesFor: async (who) =>
      on.runRead(async (tx) => {
        const [view] = (await tx`
          select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${schema} and c.relname = 'doc_assemblies' and c.relkind = 'v'
        `) as unknown[];
        if (!view || !has.hasAsks) return false;
        const [asks] = (await tx`select 1 from asks where who::text = ${String(who)} limit 1`) as unknown[];
        return !!asks;
      }),
    present: async (who, isHere) => {
      if (has.hasPresence) await presence.present(who, isHere);
    },
    write: writer.commitWrite,
    invalidateParts: views.invalidate,
    close,
  });
  return store;
}
