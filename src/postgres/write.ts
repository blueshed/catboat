// A write on PostgreSQL. (`docs/spec.md`, runtime 8.) Each is one transaction: the write is given to the doc's view, whose triggers
// do it, with the app's own hooks run around it, and as it commits the other servers are told which tables it changed.
import { randomBytes } from "node:crypto";

import type { TransactionSQL } from "bun";

import { runAsync } from "../core/in-write.ts";
import { applyPatch, deepEqual } from "../core/patch.ts";
import { textsIn } from "../core/read.ts";
import {
  both,
  type DocAcross,
  docKey,
  type DocTexts,
  EVERYTHING,
  NOTHING,
  viewOf,
  type Watcher,
  type Who,
  type Writer,
} from "../core/store.ts";
import { isAppRefusal, type Outcome, RevokedError, type Write } from "../core/write.ts";
import type { sealer } from "../sqlite/seal.ts";
import type { createQueries } from "./ask.ts";
import type { Listener } from "./listen.ts";
import { lockSchema, quoteName, type Schema } from "./sql.ts";
import { installPgTriggers, readTouched } from "./touched.ts";
import { bindWho, type ColKind, type createViews, parseIntWho, type ViewMeta } from "./views.ts";

/** As `Around` and `Recorded` are for SQLite (`src/core/store.ts`), but in the write's transaction, `tx`. */
export type PgAround = (me: Who, write: Write, run: () => Promise<void>, tx: TransactionSQL) => Promise<void>;
export type PgRecorded = (me: Who, write: Write, tx: TransactionSQL) => Promise<void | (() => Promise<void>)>;

type WriteTo = { schema: string; meta: ViewMeta; me: Who; write: Write };

/** Give a write to its view. If the view has no trigger for it, nothing is written. */
async function applyPgWrite(tx: TransactionSQL, to: WriteTo) {
  const { meta, write } = to;
  if (write.key == null) return meta.triggers.insert ? addThing(tx, to) : undefined;
  if (write.patch != null) return meta.triggers.update ? patchThing(tx, to, write.patch) : undefined;
  if (write.fields != null) return meta.triggers.update ? changeThing(tx, to, write.fields) : undefined;
  return meta.triggers.delete ? removeThing(tx, to) : undefined;
}

const nameOf = ({ schema, meta }: WriteTo) => `${quoteName(schema)}.${quoteName(meta.view)}`;

async function addThing(tx: TransactionSQL, to: WriteTo) {
  const { meta, me, write } = to;
  const who = bindWho(meta.whoKind, me, "who");
  if (!who) return;
  const whoType = { int: "bigint", jsonb: "text::jsonb", text: "text" }[meta.whoKind];
  await tx.unsafe(
    `insert into ${nameOf(to)} (who, doc, kind, fields) values ($1::${whoType}, $2, $3, ${fieldsValue(meta, "$4")})`,
    [who.val, write.doc, write.kind, JSON.stringify(write.fields ?? {})],
  );
}

async function removeThing(tx: TransactionSQL, to: WriteTo) {
  const thing = findThing(to);
  if (thing) await tx.unsafe(`delete from ${nameOf(to)} where ${thing.where}`, thing.values);
}

async function changeThing(tx: TransactionSQL, to: WriteTo, fields: object) {
  const thing = findThing(to);
  if (!thing) return;
  const changed = `${quoteName(to.schema)}.catboat_json_patch(fields::jsonb, $5::text::jsonb)`;
  const value = to.meta.fieldsKind === "text" ? `${changed}::text` : changed;
  await tx.unsafe(`update ${nameOf(to)} set fields = ${value} where ${thing.where}`, [
    ...thing.values,
    JSON.stringify(fields),
  ]);
}

async function patchThing(tx: TransactionSQL, to: WriteTo, patch: NonNullable<Write["patch"]>) {
  const thing = findThing(to);
  if (!thing) return;
  const asText = to.meta.fieldsKind === "jsonb" ? "fields::text" : "fields::jsonb::text";
  const [row] = (await tx.unsafe(
    `select ${asText} as fields from ${nameOf(to)} where ${thing.where} limit 1`,
    thing.values,
  )) as { fields: string | null }[];
  if (!row) return;
  const before = (row.fields ? (JSON.parse(row.fields) ?? {}) : {}) as Record<string, unknown>;
  const after = applyPatch(before, patch);
  if (deepEqual(after, before)) return;
  await tx.unsafe(`update ${nameOf(to)} set fields = ${fieldsValue(to.meta, "$5")} where ${thing.where}`, [
    ...thing.values,
    JSON.stringify(after),
  ]);
}

const fieldsValue = ({ fieldsKind }: ViewMeta, param: string) =>
  fieldsKind === "text" ? `${param}::text` : `${param}::text::jsonb`;

/** The condition that finds the thing a write is to, and its values, `$1` to `$4`. Null, if the view can have no such who or key. */
function findThing({ meta, me, write }: WriteTo) {
  const who = bindWho(meta.whoKind, me, "who");
  const key = bindKey(meta.keyKind, write.key!);
  if (!who || !key) return null;
  return {
    where: `${who.pred} and doc = $2 and kind = $3 and ${key.pred}`,
    values: [who.val, write.doc, write.kind, key.val],
  };
}

/** The condition that finds a thing by its key, `$4`, and that value. Null, if the view can have no such key. */
function bindKey(kind: ColKind, key: string | number): { val: unknown; pred: string } | null {
  if (kind === "int") {
    const n = parseIntWho(key);
    return n == null ? null : { val: n, pred: "key = $4::bigint" };
  }
  if (kind === "jsonb")
    return {
      val: both(key).map((k) => JSON.stringify(k)),
      pred: "key in (select elem::jsonb from unnest($4::text[]) as elem)",
    };
  return { val: String(key), pred: "key = $4::text" };
}

/** Whether more may be written as this transaction is kept: a table that it wrote to, in whichever schema, has a trigger that can be left
 * until then (`deferrable`). It holds a lock on each until it is over, which says which those are. */
async function mayGoOn(tx: TransactionSQL) {
  const [row] =
    (await tx`select case when exists (select 1 from pg_trigger where tgdeferrable and not tgisinternal) then exists (
      select 1 from pg_trigger t join pg_locks l on l.relation = t.tgrelid
      where t.tgdeferrable and not t.tgisinternal and l.pid = pg_backend_pid() and l.mode = 'RowExclusiveLock')
    else false end as is`) as { is: boolean }[];
  return row!.is;
}

const CHECK_FAILED = "23514";

/** What to tell the person whose write was refused. */
export function pgRefusal(e: unknown): string {
  const { errno, message, constraint } = e as { errno?: string; message: string; constraint?: string };
  if (errno !== CHECK_FAILED) return message;
  // a check that the app didn't name is named by PostgreSQL, for its table: `item_price_check`
  const isNamed = constraint && !/^\w+_check\d*$/.test(constraint);
  return isNamed ? constraint : "that couldn't be written";
}

/** What writes to the store: a doc (`commitWrite`), or something that isn't in one (`mutate`). */
export function createPgWriter(
  { sql, schema, setup }: Schema,
  {
    inspectView,
    mayChangeLinks,
    changedIn,
  }: Pick<ReturnType<typeof createViews>, "inspectView" | "mayChangeLinks" | "changedIn">,
  { askParts }: Pick<ReturnType<typeof createQueries>, "askParts">,
  { tellWatchers, tellServers }: Pick<Listener, "tellWatchers" | "tellServers">,
  { seal, sealed }: Pick<ReturnType<typeof sealer>, "seal" | "sealed">,
  channel: string,
) {
  const arounds: PgAround[] = [];
  const recorders: PgRecorded[] = [];
  type Hooks = { arounds: PgAround[]; recorders: PgRecorded[] };

  /** Do a write inside the app's hooks. Answers the tables that were changed. */
  async function runWithHooks(
    tx: TransactionSQL,
    meta: ViewMeta | null,
    me: Who,
    write: Write,
    hooks: Hooks,
  ): Promise<string[]> {
    let tables: string[] = [];
    const innermost = async () => {
      if (!meta) return;
      const afters: (void | (() => Promise<void>))[] = [];
      for (const recorder of hooks.recorders) afters.push(await recorder(me, write, tx));
      await applyPgWrite(tx, { schema, meta, me, write });
      tables = await readTouched(tx);
      if (!tables.length || !afters.length) return;
      for (const after of afters) await after?.();
      tables = await readTouched(tx);
    };
    await hooks.arounds.reduce<() => Promise<void>>((inner, around) => () => around(me, write, inner, tx), innermost)();
    // a hook may have written more once the write was made
    return tables.length && hooks.arounds.length ? readTouched(tx) : tables;
  }

  /** Do a write inside a transaction that is open already. Answers whether anything was changed. */
  async function applyInTx(
    tx: TransactionSQL,
    me: Who,
    write: Write,
    {
      withHooks = false,
      skipAround,
      skipRecorder,
    }: { withHooks?: boolean; skipAround?: PgAround; skipRecorder?: PgRecorded } = {},
  ): Promise<boolean> {
    const meta = await inspectView(viewOf(write.doc), tx);
    if (!meta) return false;
    // the tables noted so far are put aside, to see which this write changes
    const before = await readTouched(tx);
    await tx`select set_config('catboat.touched', '', true)`;
    const changed = await runWithHooks(tx, meta, me, write, {
      arounds: withHooks ? arounds.filter((f) => f !== skipAround) : [],
      recorders: withHooks ? recorders.filter((f) => f !== skipRecorder) : [],
    });
    const all = [...new Set([...before, ...changed])].join(",");
    await tx`select set_config('catboat.touched', ${all}, true)`;
    return changed.length > 0;
  }

  /** Do some work in a transaction that writes. `work` answers the tables that it changed. The other servers are told of them as it
   * commits, and then everyone watching on this one but `skip`, which is told too of what the app's hooks alone wrote (`isByHooks`). */
  async function inWrite<T extends { tables: string[]; isByHooks?: boolean }>(
    work: (tx: TransactionSQL) => Promise<T>,
    { lock = true, skip }: { lock?: boolean; skip?: Watcher } = {},
  ): Promise<T> {
    // a trigger may need to make a sign-in link, and PostgreSQL hasn't the secret to encrypt one, so it is given some to take
    const freshLinks = JSON.stringify(Array.from({ length: 16 }, () => seal(randomBytes(16).toString("hex"))));
    const result = await sql.begin(async (tx) => {
      await tx.unsafe(`set local lock_timeout = '10s'`);
      if (lock) await lockSchema(tx, schema);
      await tx.unsafe(setup);
      await tx`select set_config('catboat.in_write', '1', true), set_config('catboat.fresh_tokens', ${freshLinks}, true), set_config('catboat.sealed', ${sealed ? "1" : "0"}, true)`;
      const done = await work(tx);
      if (done.tables.length) await tellServers(tx, done.tables);
      return done;
    });
    tellWatchers(result.tables, result.isByHooks ? undefined : skip);
    return result;
  }

  type AskedDoc = { who: Who; doc: string };
  /** Read a doc in a write's transaction. No other server writes until that is over, so between one reading and the next there is this
   * write alone. Undefined if its view fails, which is said as it is told. `isReshaped` says that the views may be others now. */
  async function readDoc(
    tx: TransactionSQL,
    { who, doc }: AskedDoc,
    isReshaped = false,
  ): Promise<DocTexts | undefined> {
    let read: DocTexts | undefined;
    // in a savepoint, as PostgreSQL would answer nothing more in the write once something in it had failed
    const reading = tx.savepoint(async (tx) => {
      if (isReshaped) changedIn(tx);
      const parts = (await inspectView(viewOf(doc), tx))?.parts ?? [];
      const texts = await askParts(viewOf(doc), [...parts.keys()], [{ who, doc }], tx);
      read = { said: textsIn(texts.get(docKey(who, doc)), parts.length) };
    });
    await reading.catch(() => {});
    return read;
  }
  /** Read a doc once the write is kept, if it is still `me` who writes at that moment. */
  const readKept = (asked: AskedDoc, me: Who, writer: Writer) =>
    sql
      .begin("read only isolation level repeatable read", async (tx) => {
        await tx.unsafe(setup);
        if (writer.who && String(await writer.who(tx)) !== String(me)) return;
        return readDoc(tx, asked);
      })
      .catch(() => undefined);

  /** Do one write to a doc. A refusal in the app's own words is an answer. Anything else that goes wrong is thrown. */
  async function commitWrite(me: Who, write: Write, skip: Watcher, writer?: Writer): Promise<Outcome> {
    const asked = { who: both(me)[0], doc: write.doc };
    type Done = { tables: string[]; isByHooks?: boolean; across?: DocAcross; goesOn?: boolean };
    const work = async (tx: TransactionSQL): Promise<Done> => {
      if (writer?.who && String(await writer.who(tx)) !== String(me)) throw new RevokedError();
      const before = writer?.reads && (await readDoc(tx, asked));
      const meta = await inspectView(viewOf(write.doc), tx);
      let tables = await runWithHooks(tx, meta, me, write, { arounds, recorders });
      // an assembly that was approved may have changed any view. Approving it sets this (`src/assemblies/assemblies.pg.ts`)
      const [row] = (await tx`select coalesce(current_setting('catboat.ddl', true), '') as ddl`) as { ddl: string }[];
      const whole = row!.ddl === "1";
      // asked as the pages' check asks it, or that would shut a page whose new link wasn't looked for here
      if (writer?.renew && (await mayChangeLinks({ whole, tables }, tx))) await runAsync(writer.renew(tx));
      if (whole) tables = ["*"];
      if (!tables.length && arounds.length) return { tables: await readTouched(tx), isByHooks: true };
      if (!writer?.reads || !tables.length) return { tables };
      const goesOn = !whole && (await mayGoOn(tx));
      // what the app left for the commit (`deferrable`) isn't done yet, so the doc is read after that. It isn't done early, as one
      // trigger that relies on being deferred would then keep something else than it does where nobody is answered
      const after = goesOn ? undefined : await readDoc(tx, asked, whole);
      return { tables, goesOn, across: { ...asked, before, after } };
    };
    try {
      const { tables, isByHooks, across, goesOn } = await inWrite(work, { skip });
      if (across && goesOn) across.after = await readKept(asked, me, writer!);
      if (!tables.length || isByHooks) return { wrote: null };
      return { wrote: tables.includes("*") ? EVERYTHING : { ...NOTHING, tables }, across };
    } catch (e) {
      if (isAppRefusal(e)) return { no: pgRefusal(e) };
      throw e;
    }
  }

  /** Write something that isn't in a doc. `ddl` says that it changes tables or views. */
  async function mutate<T>(work: (tx: TransactionSQL) => Promise<T>, { ddl = false, lock = true } = {}): Promise<T> {
    const { value } = await inWrite(
      async (tx) => {
        const value = await work(tx);
        if (ddl) await installPgTriggers(tx, schema, channel);
        return { value, tables: ddl ? ["*"] : await readTouched(tx) };
      },
      { lock: lock || ddl },
    );
    return value;
  }

  return {
    commitWrite,
    applyInTx,
    mutate,
    around: (f: PgAround) => void arounds.push(f),
    recorded: (f: PgRecorded) => void recorders.push(f),
  };
}
