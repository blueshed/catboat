// The doc views of a schema on PostgreSQL, as catboat asks and writes them: the type of each column, which writes they have a
// trigger for, and the parts of each (its `union all`) with what it reads. Kept until the views change.
import type { TransactionSQL } from "bun";

import { cut } from "../../sqlite/read/view-parts.ts";
import { both, type DocViewPart, type Who } from "../../store.ts";
import { pastPg, qi } from "../sql.ts";
import type { InSchema } from "../transaction.ts";
import { analyzePgPlan, readingFunctions } from "./plan.ts";

const VIEW_NAME = /^doc_[a-z][a-z0-9_]*$/;

export type ColKind = "int" | "jsonb" | "text";
type ViewTriggers = { insert: boolean; update: boolean; delete: boolean };
export type ViewMeta = {
  view: string;
  whoKind: ColKind;
  keyKind: ColKind;
  fieldsKind: ColKind;
  sort: boolean;
  triggers: ViewTriggers;
  parts: (DocViewPart & { sql: string; scans: string[] })[];
};

const colKind = (pgType: string): ColKind => {
  const t = pgType.toLowerCase();
  if (t === "smallint" || t === "integer" || t === "bigint") return "int";
  if (t === "jsonb") return "jsonb";
  return "text";
};

export const parseIntWho = (v: string | number): number | null => {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : null;
  if (/^(0|-?[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v))) return Number(v);
  return null;
};

export const bindWho = (kind: ColKind, who: Who, col: string): { val: unknown; pred: string } | null => {
  if (kind === "int") {
    const n = parseIntWho(who);
    return n == null ? null : { val: n, pred: `${col} = $1::bigint` };
  }
  if (kind === "jsonb") return { val: JSON.stringify(both(who)[0]), pred: `${col} = $1::text::jsonb` };
  return { val: String(who), pred: `${col} = $1::text` };
};

type Part = ViewMeta["parts"][number];

/** A view's columns, each with its type; none, if there is no such view. */
async function columnsOf(tx: TransactionSQL, schema: string, view: string) {
  const cols = (await tx`
    select a.attname as name, format_type(a.atttypid, a.atttypmod) as typ
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v' and a.attnum > 0 and not a.attisdropped
    order by a.attnum
  `) as { name: string; typ: string }[];
  return new Map(cols.map((c) => [c.name, c.typ]));
}

/** Which writes a view has a trigger for. */
async function triggersOf(tx: TransactionSQL, schema: string, view: string): Promise<ViewTriggers> {
  const [has] = (await tx`
    select
      coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 4) <> 0), false) as insert,
      coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 16) <> 0), false) as update,
      coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 8) <> 0), false) as delete
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and not t.tgisinternal and t.tgenabled <> 'D'
  `) as ViewTriggers[];
  return { insert: has!.insert, update: has!.update, delete: has!.delete };
}

/** A view's `select`, or undefined if it was taken away since. */
async function selectOf(tx: TransactionSQL, schema: string, view: string) {
  const [row] = (await tx`
    select pg_get_viewdef(c.oid, true) as def
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v'
  `) as { def: string | null }[];
  return row?.def?.replace(/;\s*$/, "");
}

/** The parts of a view, each with what its plan says it reads. */
async function planned(
  tx: TransactionSQL,
  schema: string,
  { view, select, whoKind, sort }: Pick<ViewMeta, "view" | "whoKind" | "sort"> & { select: string },
): Promise<Part[]> {
  const columns = sort ? "who, doc, kind, key, fields, sort" : "who, doc, kind, key, fields";
  const split = cut(`create view ${view} as ${select}`, pastPg).parts;
  const texts =
    split.length > 1
      ? split.map(
          (p) => `select * from (with catboat_part (${columns}) as (${p}) select * from catboat_part) catboat_p`,
        )
      : [`select ${columns} from ${qi(schema)}.${qi(view)}`];
  const who = whoKind === "int" ? "$1::bigint" : whoKind === "jsonb" ? "$1::jsonb" : "$1::text";
  const functions = await readingFunctions(tx, schema);
  // planned as if no table were small, so one of five rows hides no missing index
  await tx.unsafe("set local enable_seqscan = off");
  const parts: Part[] = [];
  for (const sql of texts) {
    const [ex] = (await tx.unsafe(
      `explain (generic_plan, format json, verbose) select * from (${sql}) d where d.who = ${who} and d.doc = $2::text`,
    )) as { "QUERY PLAN": unknown }[];
    parts.push({ sql, sort, ...analyzePgPlan(ex!["QUERY PLAN"], sql, functions) });
  }
  await tx.unsafe("set local enable_seqscan = on");
  return parts;
}

export function viewsIn({ schema, runRead }: InSchema) {
  const viewCache = new Map<string, ViewMeta | null>();
  /** The tables that say whose a link is, or `"any"` where a function finds it. */
  let authTableCache: Set<string> | "any" | null = null;
  // counted up as the views change, so that what was read before isn't kept after
  let viewsAt = 0;
  /** What `viewsAt` was as a snapshot began: what it reads of a view is from then. */
  const snapshots = new WeakMap<object, number>();

  /** What is known of a view: null, if there is none. */
  async function inspectView(view: string, existingTx?: unknown): Promise<ViewMeta | null> {
    if (!VIEW_NAME.test(view)) return null;
    if (viewCache.has(view)) return viewCache.get(view)!;
    const at = (existingTx ? snapshots.get(existingTx) : undefined) ?? viewsAt;
    const meta = await runRead(async (tx): Promise<ViewMeta | null> => {
      const types = await columnsOf(tx, schema, view);
      if (!types.size) return null;
      const sort = types.has("sort");
      const whoKind = colKind(types.get("who") ?? "text");
      const triggers = await triggersOf(tx, schema, view);
      const select = await selectOf(tx, schema, view);
      if (!select) return null;
      return {
        view,
        whoKind,
        keyKind: colKind(types.get("key") ?? "text"),
        fieldsKind: colKind(types.get("fields") ?? "jsonb"),
        sort,
        triggers,
        parts: await planned(tx, schema, { view, select, whoKind, sort }),
      };
    }, existingTx);
    if (at === viewsAt) viewCache.set(view, meta);
    return meta;
  }

  async function getAuthTables(): Promise<Set<string> | "any"> {
    if (authTableCache) return authTableCache;
    const at = viewsAt;
    const base = new Set(["catboat_session", "catboat_account", "catboat_link", "catboat_auth", "member"]);
    const found = await runRead(async (tx) => {
      const linkExists = (await tx`
        select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relname = 'link' and c.relkind = 'v'
      `) as { oid: number }[];
      if (linkExists.length) {
        const [ex] = (await tx.unsafe(
          `explain (generic_plan, format json, verbose) select who from ${qi(schema)}.link where token = $1::text`,
        )) as { "QUERY PLAN": unknown }[];
        const { reads } = analyzePgPlan(ex!["QUERY PLAN"], "", await readingFunctions(tx, schema));
        if (!reads) return "any";
        for (const t of reads) base.add(t);
      }
      return base;
    });
    if (at === viewsAt) authTableCache = found;
    return found;
  }

  const health = async (only?: ReadonlySet<string>): Promise<string> =>
    runRead(async (tx) => {
      const views = (await tx`
        select c.relname as name, pg_get_viewdef(c.oid, true) as def
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
        order by c.relname
      `) as { name: string; def: string }[];
      const chosen = views.filter(({ name }) => !only || only.has(name));
      const said: string[] = [];
      for (const { name, def } of chosen) {
        const meta = await inspectView(name, tx);
        if (!meta) continue;
        const { why } = cut(`create view ${name} as ${def.replace(/;\s*$/, "")}`, pastPg);
        const of = [
          meta.parts.length > 1 ? `${meta.parts.length} parts` : why ? `one part (${why})` : "one part",
          meta.sort ? "" : "no sort",
          meta.parts.some((p) => p.clock) ? "may read the clock" : "",
          meta.parts.some((p) => !p.reads) ? "asked after any write (it calls a function that isn't `immutable`)" : "",
          ...meta.parts.map(({ scans }, i) =>
            scans.length
              ? `${meta.parts.length > 1 ? `part ${i + 1} ` : ""}reads every row of ${scans.join(", ")}`
              : "",
          ),
        ];
        said.push(`${name}: ${of.filter(Boolean).join(", ")}.`);
      }
      return `Its doc views, as asked for one doc: ${said.join(" ") || "none."}`;
    });

  return {
    inspectView,
    getAuthTables,
    health,
    /** Forget what is known: they may have changed. */
    invalidate: () => {
      viewsAt++;
      viewCache.clear();
      authTableCache = null;
    },
    /** Remember that a transaction reads the store as it is now, whatever changes meanwhile. */
    snapshot: () => {
      const at = viewsAt;
      return (tx: object) => void snapshots.set(tx, at);
    },
  };
}
