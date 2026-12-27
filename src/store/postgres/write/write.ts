// The write on PostgreSQL (docs/spec.md, runtime 8): one transaction, given to the doc's view, whose triggers answer it; and
// anything else that is written, told in the same way.
import { randomBytes } from "node:crypto";

import type { TransactionSQL } from "bun";

import { EVERYTHING, NOTHING } from "../../invalidation.ts";
import { applyPatch, deepEqual } from "../../patch.ts";
import type { sealer } from "../../sqlite/who/seal.ts";
import type { Soon } from "../../step.ts";
import { both, viewOf, type Watcher, type Who } from "../../store.ts";
import { isAppRefusal, type Outcome, RevokedError, type Write } from "../../write.ts";
import { bindWho, type ColKind, parseIntWho, type ViewMeta, type viewsIn } from "../read/views.ts";
import { qi } from "../sql.ts";
import { type InSchema, lockSchema } from "../transaction.ts";
import type { Hearing } from "./hear.ts";
import { installPgTriggers, readTouched } from "./touch.ts";

export type PgAround = (me: Who, write: Write, run: () => Promise<void>, tx: TransactionSQL) => Promise<void>;
export type PgRecorded = (me: Who, write: Write, tx: TransactionSQL) => Promise<void | (() => Promise<void>)>;

type PgErr = { errno?: string; message: string; constraint?: string };
const CHECKED = "23514";

/** Human-readable refusal words for a Postgres app refusal. */
export function pgRefusal(e: unknown): string {
  const { errno, message, constraint } = e as PgErr;
  if (errno !== CHECKED) return message;
  // a check nobody named has a name Postgres made, as `item_price_check`, which says its tables
  return constraint && !/^\w+_check\d*$/.test(constraint) ? constraint : "that couldn't be written";
}

/** The words that find a thing by its key, `$4`; null, if no thing of the view can have that key. */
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

/** Give a write to its view, whose triggers answer it. One that the view has no trigger for writes nothing. */
async function applyPgWrite(
  tx: TransactionSQL,
  schema: string,
  meta: ViewMeta,
  me: Who,
  { doc, kind, key, fields, patch }: Write,
) {
  const view = `${qi(schema)}.${qi(meta.view)}`;
  const who = bindWho(meta.whoKind, me, "who");
  if (!who) return;

  if (key == null) {
    if (!meta.triggers.insert) return;
    const whoArg = meta.whoKind === "int" ? "$1::bigint" : meta.whoKind === "jsonb" ? "$1::text::jsonb" : "$1::text";
    const fieldsArg = meta.fieldsKind === "text" ? "$4::text" : "$4::text::jsonb";
    await tx.unsafe(`insert into ${view} (who, doc, kind, fields) values (${whoArg}, $2, $3, ${fieldsArg})`, [
      who.val,
      doc,
      kind,
      JSON.stringify(fields ?? {}),
    ]);
    return;
  }

  const op = fields == null && patch == null ? "delete" : "update";
  if (!meta.triggers[op]) return;
  const thing = bindKey(meta.keyKind, key);
  if (!thing) return;
  const where = `${who.pred} and doc = $2 and kind = $3 and ${thing.pred}`;
  const found = [who.val, doc, kind, thing.val];

  if (op === "delete") {
    await tx.unsafe(`delete from ${view} where ${where}`, found);
    return;
  }

  if (patch != null) {
    const fieldsSel = meta.fieldsKind === "jsonb" ? "fields::text" : "fields::jsonb::text";
    const [row] = (await tx.unsafe(`select ${fieldsSel} as fields from ${view} where ${where} limit 1`, found)) as {
      fields: string | null;
    }[];
    if (!row) return;
    const current = (row.fields ? (JSON.parse(row.fields) ?? {}) : {}) as Record<string, unknown>;
    const next = applyPatch(current, patch);
    if (deepEqual(next, current)) return;
    const nextArg = meta.fieldsKind === "text" ? "$5::text" : "$5::text::jsonb";
    await tx.unsafe(`update ${view} set fields = ${nextArg} where ${where}`, [...found, JSON.stringify(next)]);
    return;
  }

  const patched = `${qi(schema)}.catboat_json_patch(fields::jsonb, $5::text::jsonb)`;
  await tx.unsafe(
    `update ${view} set fields = ${meta.fieldsKind === "text" ? `${patched}::text` : patched} where ${where}`,
    [...found, JSON.stringify(fields)],
  );
}

export function writingIn(
  { sql, schema, begins }: InSchema,
  { inspectView }: Pick<ReturnType<typeof viewsIn>, "inspectView">,
  { changed, tell }: Pick<Hearing, "changed" | "tell">,
  { seal, sealed }: Pick<ReturnType<typeof sealer>, "seal" | "sealed">,
  channel: string,
) {
  const arounds: PgAround[] = [];
  const recorders: PgRecorded[] = [];

  async function runHooked(
    tx: TransactionSQL,
    meta: ViewMeta | null,
    me: Who,
    msg: Write,
    activeArounds: PgAround[],
    activeRecs: PgRecorded[],
  ): Promise<string[]> {
    let writtenTables: string[] = [];
    const apply = async () => {
      if (!meta) return false;
      await applyPgWrite(tx, schema, meta, me, msg);
      writtenTables = await readTouched(tx);
      return writtenTables.length > 0;
    };
    const run = async () => {
      if (!meta) return;
      if (!activeRecs.length) {
        await apply();
        return;
      }
      const done: (void | (() => Promise<void>))[] = [];
      for (const rec of activeRecs) done.push(await rec(me, msg, tx));
      if (await apply()) {
        for (const f of done) if (f) await f();
        writtenTables = await readTouched(tx);
      }
    };
    await activeArounds.reduce<() => Promise<void>>((inner, f) => () => f(me, msg, inner, tx), run)();
    return writtenTables;
  }

  async function applyInTx(
    tx: TransactionSQL,
    me: Who,
    msg: Write,
    {
      withHooks = false,
      skipAround,
      skipRecorder,
    }: { withHooks?: boolean; skipAround?: PgAround; skipRecorder?: PgRecorded } = {},
  ): Promise<boolean> {
    const meta = await inspectView(viewOf(msg.doc), tx);
    if (!meta) return false;
    const prevTouched = await readTouched(tx);
    await tx`select set_config('catboat.touched', '', true)`;
    const added = await runHooked(
      tx,
      meta,
      me,
      msg,
      withHooks ? arounds.filter((a) => a !== skipAround) : [],
      withHooks ? recorders.filter((r) => r !== skipRecorder) : [],
    );
    const merged = [...new Set([...prevTouched, ...added])].join(",");
    await tx`select set_config('catboat.touched', ${merged}, true)`;
    return added.length > 0;
  }

  /** A transaction that writes, alone in its schema unless told not to be: `work` answers with the tables it changed, and as
   * it commits the other servers are told of them, and this one's watchers but `skip`. */
  async function writing<T extends { tables: string[] }>(
    work: (tx: TransactionSQL) => Promise<T>,
    { lock = true, skip }: { lock?: boolean; skip?: Watcher } = {},
  ): Promise<T> {
    // links made here, as the secret isn't PostgreSQL's to seal one with: a trigger takes the next
    const fresh = JSON.stringify(Array.from({ length: 16 }, () => seal(randomBytes(16).toString("hex"))));
    const out = await sql.begin(async (tx) => {
      await tx.unsafe(`set local lock_timeout = '10s'`);
      if (lock) await lockSchema(tx, schema);
      await tx.unsafe(begins);
      await tx`select set_config('catboat.in_write', '1', true), set_config('catboat.fresh_tokens', ${fresh}, true), set_config('catboat.sealed', ${sealed ? "1" : "0"}, true)`;
      const done = await work(tx);
      if (done.tables.length) await tell(tx, done.tables);
      return done;
    });
    changed(out.tables, skip);
    return out;
  }

  async function commitWrite(
    me: Who,
    msg: Write,
    skip: Watcher,
    may?: (tx?: unknown, wrote?: boolean) => Soon<boolean>,
  ): Promise<Outcome> {
    let tables: string[];
    try {
      ({ tables } = await writing(
        async (tx) => {
          if (may && !(await may(tx))) throw new RevokedError();
          const meta = await inspectView(viewOf(msg.doc), tx);
          const written = await runHooked(tx, meta, me, msg, arounds, recorders);
          if (written.includes("catboat_link")) await may?.(tx, true);
          const [ddl] = (await tx`select coalesce(current_setting('catboat.ddl', true), '') as d`) as { d: string }[];
          return { tables: ddl!.d === "1" ? ["*"] : written };
        },
        { skip },
      ));
    } catch (e) {
      if (isAppRefusal(e)) return { no: pgRefusal(e) };
      throw e;
    }
    if (!tables.length) return { wrote: null };
    return { wrote: tables.includes("*") ? EVERYTHING : { ...NOTHING, tables } };
  }

  async function mutate<T>(work: (tx: TransactionSQL) => Promise<T>, { ddl = false, lock = true } = {}): Promise<T> {
    const { value } = await writing(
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
