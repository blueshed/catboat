// Asks a doc's view for what it says (`docs/spec.md`, runtime 2), for one open doc or for many at once. Also which docs somebody
// has, and what a doc holds.
import type { sealer } from "../../sqlite/who/seal.ts";
import { docKey, type Texts, viewOf, type Who } from "../../store.ts";
import { quoteName } from "../sql.ts";
import type { Schema } from "../transaction.ts";
import { bindWho, type createViews, type ViewMeta } from "./views.ts";

type AskedDoc = { who: Who; doc: string };

export function createQueries(
  { schema, runRead }: Schema,
  { inspectView }: Pick<ReturnType<typeof createViews>, "inspectView">,
  { unseal, sealed }: Pick<ReturnType<typeof sealer>, "unseal" | "sealed">,
) {
  /** Ask some parts of a view (`which`) for some docs. */
  async function askParts(view: string, which: number[], docs: AskedDoc[], tx?: unknown): Promise<Texts> {
    const texts: Texts = new Map();
    const meta = await inspectView(view, tx);
    const parts = which.filter((i) => meta?.parts[i]);
    if (!meta || !parts.length || !docs.length) return texts;
    const asked = docs.length === 1 ? askOne(meta, parts, docs[0]!) : askMany(meta, parts, docs);
    if (!asked) return texts;
    type Row = { part: number; who: unknown; doc: string; things: string };
    const rows = await runRead<Row[]>(async (tx) => tx.unsafe(asked.query, asked.values), tx);
    for (const { part, who, doc, things } of rows) {
      const key = docKey(who, doc);
      texts.set(
        key,
        (texts.get(key) ?? new Map<number, string>()).set(part, sealed ? unsealLinks(things, unseal) : things),
      );
    }
    return texts;
  }

  const list = (who: Who): Promise<string[]> =>
    runRead(async (tx) => {
      const rows = (await tx`select distinct doc from docs where who::text = ${String(who)} order by doc`) as {
        doc: string;
      }[];
      return rows.map((row) => row.doc);
    });

  /** Ask something of all the values in a doc's fields, as somebody sees it. `query` has the doc's rows, and the value as `$3`. */
  async function askValues<T>(who: Who, doc: string, value: string, query: (rows: string) => string) {
    const view = viewOf(doc);
    const meta = await inspectView(view);
    const bound = meta && bindWho(meta.whoKind, who, "d.who");
    if (!bound) return [];
    const rows = `${quoteName(schema)}.${quoteName(view)} d where ${bound.pred} and d.doc = $2`;
    return runRead(async (tx) => (await tx.unsafe(query(rows), [bound.val, doc, value])) as T[]);
  }

  const holds = async (who: Who, doc: string, value: string): Promise<boolean> => {
    const found = await askValues(
      who,
      doc,
      value,
      (rows) => `${valuesIn(rows)}
        select 1 from tree where jsonb_typeof(v) = 'string' and v #>> '{}' = $3 limit 1`,
    );
    return found.length > 0;
  };

  const called = async (who: Who, doc: string, value: string): Promise<string | null> => {
    const [found] = await askValues<{ name: string | null }>(who, doc, value, nameBeside);
    return found?.name ?? null;
  };

  return { askParts, list, holds, called };
}

// ─── The SQL for what docs say ───

/** Ask for one doc. Null, if the view can have no such who. */
function askOne(meta: ViewMeta, parts: number[], { who, doc }: AskedDoc) {
  const bound = bindWho(meta.whoKind, who, "d.who");
  if (!bound) return null;
  return { query: questionFor(meta, parts, `where ${bound.pred} and d.doc = $2`), values: [bound.val, doc] };
}

/** Ask for many docs at once, by joining the view to a list of them. The list is given as two arrays, and not put in a temporary
 * table as it is on SQLite, since a pool of connections may give each transaction another. */
function askMany(meta: ViewMeta, parts: number[], docs: AskedDoc[]) {
  const bound = docs.flatMap(({ who, doc }) => {
    const its = bindWho(meta.whoKind, who, "d.who");
    return its ? [{ who: its.val, doc }] : [];
  });
  if (!bound.length) return null;
  const isJson = meta.whoKind === "jsonb";
  const type = meta.whoKind === "int" ? "bigint[]" : "text[]";
  const wanted = `join unnest($1::${type}, $2::text[]) as a(who, doc)
    on ${isJson ? "a.who::jsonb" : "a.who"} = d.who and a.doc = d.doc`;
  return {
    query: questionFor(meta, parts, wanted),
    values: [bound.map(({ who }) => who), bound.map(({ doc }) => doc)],
  };
}

/** The SQL that asks these parts, each doc's things as one JSON text. */
function questionFor({ parts, fieldsKind, sort }: ViewMeta, which: number[], rows: string) {
  const fields = fieldsKind === "jsonb" ? "d.fields::text" : "d.fields::jsonb::text";
  const thing = `jsonb_build_array(d.kind, to_jsonb(d.key), ${fields}${sort ? ", to_jsonb(d.sort)" : ""})`;
  return which
    .map(
      (i) => `select ${i}::int as part, d.who::text as who, d.doc, jsonb_agg(${thing})::text as things
        from (${parts[i]!.sql}) d ${rows} group by d.who, d.doc`,
    )
    .join(" union all ");
}

/** What is right inside a value `t.v`: an object's values, or a list's items. */
const INSIDE = `cross join lateral (
    select value from jsonb_each(t.v) where jsonb_typeof(t.v) = 'object'
    union all
    select value from jsonb_array_elements(t.v) where jsonb_typeof(t.v) = 'array'
  ) e
  where jsonb_typeof(t.v) in ('object', 'array')`;

/** Every value in the fields of some rows, however deep, as `tree (v)`. */
export const valuesIn = (rows: string) => `with recursive tree(v) as (
  select d.fields::jsonb from ${rows}
  union all
  select e.value from tree t ${INSIDE}
)`;

/** The `name` in the same object as the value `$3`. */
const nameBeside = (rows: string) => `with recursive tree(parent, v) as (
    select null::jsonb, d.fields::jsonb from ${rows}
    union all
    select case when jsonb_typeof(t.v) = 'object' then t.v end, e.value from tree t ${INSIDE}
  )
  select min(case when jsonb_typeof(parent -> 'name') = 'string' then nullif(btrim(parent ->> 'name'), '') end) as name
  from tree where jsonb_typeof(v) = 'string' and v #>> '{}' = $3`;

// ─── Encrypted links ───

/** An encrypted link, in the address of a page or of the agent's door. */
const SEALED_LINK = /(\/(?:in|mcp)\/|[?&]link=)(sealed\.[A-Za-z0-9_-]+)/g;

/** Decrypt the links in some things' fields. On SQLite the app's view does it (`decrypt`), but PostgreSQL is never given the
 * secret. */
function unsealLinks(things: string, unseal: (kept: string | null) => string | null): string {
  if (!things.includes("sealed.")) return things;
  const rows = JSON.parse(things) as [string, string | number, string | null, unknown?][];
  for (const row of rows) {
    if (!row[2]?.includes("sealed.")) continue;
    const fields: unknown = JSON.parse(row[2], (_name, value: unknown) =>
      typeof value === "string"
        ? value.replace(SEALED_LINK, (all, before: string, kept: string) => {
            const link = unseal(kept);
            return link == null ? all : before + link;
          })
        : value,
    );
    row[2] = JSON.stringify(fields);
  }
  return JSON.stringify(rows);
}
