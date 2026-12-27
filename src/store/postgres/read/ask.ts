// The query on PostgreSQL (docs/spec.md, runtime 2): the parts of a doc's view asked for many open docs at once; which docs
// someone has; and what a doc holds.
import { docKey } from "../../../runtime/tell/open-doc.ts";
import type { sealer } from "../../seal.ts";
import { viewOf, type Who } from "../../store.ts";
import { qi } from "../sql.ts";
import type { InSchema } from "../transaction.ts";
import { bindWho, type viewsIn } from "./views.ts";

const SEALED_PATH = /(\/(?:in|mcp)\/|[?&]link=)(sealed\.[A-Za-z0-9_-]+)/g;

/** Every value in the `fields` of some docs, however deep, as `tree (v)`. */
export const valuesIn = (docs: string) => `with recursive tree(v) as (
  select d.fields::jsonb from ${docs}
  union all
  select e.value from tree t
  cross join lateral (
    select value from jsonb_each(t.v) where jsonb_typeof(t.v) = 'object'
    union all
    select value from jsonb_array_elements(t.v) where jsonb_typeof(t.v) = 'array'
  ) e
  where jsonb_typeof(t.v) in ('object', 'array')
)`;

/** Unseal `/in/sealed.*`, `/mcp/sealed.*`, and `?link=sealed.*` values at any depth in doc rows without exposing `LINK_KEY` to Postgres. */
function unsealMembersThings(thingsJson: string, unseal: (kept: string | null) => string | null): string {
  const rows = JSON.parse(thingsJson) as [string, string | number, string | null, unknown?][];
  let changed = false;
  for (const row of rows) {
    if (!row[2]?.includes("sealed.")) continue;
    let rowChanged = false;
    const obj: unknown = JSON.parse(row[2], (_k, v: unknown) => {
      if (typeof v !== "string" || !v.includes("sealed.")) return v;
      const next = v.replace(SEALED_PATH, (all, pre: string, tok: string) => {
        const plain = unseal(tok);
        return plain == null ? all : `${pre}${plain}`;
      });
      if (next !== v) rowChanged = true;
      return next;
    });
    if (rowChanged) {
      row[2] = JSON.stringify(obj);
      changed = true;
    }
  }
  return changed ? JSON.stringify(rows) : thingsJson;
}

export function askingIn(
  { schema, runRead }: InSchema,
  { inspectView }: Pick<ReturnType<typeof viewsIn>, "inspectView">,
  { unseal, sealed }: Pick<ReturnType<typeof sealer>, "unseal" | "sealed">,
) {
  const qSchema = qi(schema);

  /** Some parts of a view for some docs, each as JSON text, by whose doc it is (`docKey`) and the part's place. */
  async function askParts(
    view: string,
    which: number[],
    docs: { who: Who; doc: string }[],
    existingTx?: unknown,
  ): Promise<Map<string, Map<number, string>>> {
    const by = new Map<string, Map<number, string>>();
    const meta = await inspectView(view, existingTx);
    if (!meta || !which.length || !docs.length) return by;
    const valid = which.filter((i) => i >= 0 && i < meta.parts.length);
    if (!valid.length) return by;

    const fieldsExpr = meta.fieldsKind === "jsonb" ? "d.fields::text" : "d.fields::jsonb::text";
    const aggExpr = meta.sort
      ? `jsonb_agg(jsonb_build_array(d.kind, to_jsonb(d.key), ${fieldsExpr}, to_jsonb(d.sort)))::text`
      : `jsonb_agg(jsonb_build_array(d.kind, to_jsonb(d.key), ${fieldsExpr}))::text`;

    type AskedRow = { part: number; who: unknown; doc: string; things: string };
    const rows: AskedRow[] = await runRead(async (tx) => {
      if (docs.length === 1) {
        const { who: w, doc } = docs[0]!;
        const bound = bindWho(meta.whoKind, w, "d.who");
        if (!bound) return [];
        const query = valid
          .map(
            (i) =>
              `select ${i}::int as part, d.who::text as who, d.doc, ${aggExpr} as things from (${meta.parts[i]!.sql}) d where ${bound.pred} and d.doc = $2 group by d.who, d.doc`,
          )
          .join(" union all ");
        return await tx.unsafe(query, [bound.val, doc]);
      }
      // Batched multi-doc query using stateless UNNEST (no temp table needed on pooled Postgres).
      const whos: unknown[] = [];
      const docNames: string[] = [];
      for (const { who: w, doc } of docs) {
        const bound = bindWho(meta.whoKind, w, "d.who");
        if (!bound) continue;
        whos.push(bound.val);
        docNames.push(doc);
      }
      if (!whos.length) return [];
      const arrType = meta.whoKind === "int" ? "bigint[]" : meta.whoKind === "jsonb" ? "jsonb[]" : "text[]";
      const query = valid
        .map((i) =>
          meta.whoKind === "jsonb"
            ? `select ${i}::int as part, d.who::text as who, d.doc, ${aggExpr} as things
               from (${meta.parts[i]!.sql}) d
               join unnest($1::text[], $2::text[]) as a(who, doc) on a.who::jsonb = d.who and a.doc = d.doc
               group by d.who, d.doc`
            : `select ${i}::int as part, d.who::text as who, d.doc, ${aggExpr} as things
               from (${meta.parts[i]!.sql}) d
               join unnest($1::${arrType}, $2::text[]) as a(who, doc) on a.who = d.who and a.doc = d.doc
               group by d.who, d.doc`,
        )
        .join(" union all ");
      return await tx.unsafe(query, [whos, docNames]);
    }, existingTx);

    for (const r of rows) {
      const key = docKey(r.who, r.doc);
      const things = sealed && r.things.includes("sealed.") ? unsealMembersThings(r.things, unseal) : r.things;
      (by.get(key) ?? by.set(key, new Map()).get(key)!).set(r.part, things);
    }
    return by;
  }

  const list = async (me: Who): Promise<string[]> =>
    runRead(async (tx) => {
      const rows = (await tx`select distinct doc from docs where who::text = ${String(me)} order by doc`) as {
        doc: string;
      }[];
      return rows.map((r) => r.doc);
    });

  /** Whether a doc, as someone sees it, has a thing with this value in its fields. */
  const holds = async (me: Who, doc: string, value: string): Promise<boolean> => {
    const view = viewOf(doc);
    const meta = await inspectView(view);
    if (!meta) return false;
    const bound = bindWho(meta.whoKind, me, "d.who");
    if (!bound) return false;
    return runRead(async (tx) => {
      const rows = (await tx.unsafe(
        `${valuesIn(`${qSchema}.${qi(view)} d where ${bound.pred} and d.doc = $2`)}
         select 1 from tree where jsonb_typeof(v) = 'string' and v #>> '{}' = $3 limit 1`,
        [bound.val, doc, value],
      )) as unknown[];
      return rows.length > 0;
    });
  };

  /** The `name` said beside a value in the same fields; of several, the first by the alphabet. */
  const called = async (me: Who, doc: string, value: string): Promise<string | null> => {
    const view = viewOf(doc);
    const meta = await inspectView(view);
    if (!meta) return null;
    const bound = bindWho(meta.whoKind, me, "d.who");
    if (!bound) return null;
    return runRead(async (tx) => {
      const [row] = (await tx.unsafe(
        `with recursive tree(parent_obj, v) as (
           select null::jsonb, d.fields::jsonb from ${qSchema}.${qi(view)} d where ${bound.pred} and d.doc = $2
           union all
           select
             case when jsonb_typeof(t.v) = 'object' then t.v else null::jsonb end,
             e.value
           from tree t
           cross join lateral (
             select value from jsonb_each(t.v) where jsonb_typeof(t.v) = 'object'
             union all
             select value from jsonb_array_elements(t.v) where jsonb_typeof(t.v) = 'array'
           ) e
           where jsonb_typeof(t.v) in ('object', 'array')
         )
         select min(
           case
             when parent_obj is not null and jsonb_typeof(parent_obj -> 'name') = 'string'
             then nullif(btrim(parent_obj ->> 'name'), '')
             else null
           end
         ) as name
         from tree
         where jsonb_typeof(v) = 'string' and v #>> '{}' = $3`,
        [bound.val, doc, value],
      )) as { name: string | null }[];
      return row?.name ?? null;
    });
  };

  return { askParts, list, holds, called };
}
