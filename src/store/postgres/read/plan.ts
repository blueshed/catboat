// What a view reads on PostgreSQL, from its plan (`explain`): its tables, whether it reads the clock, and what it scans.
import type { SQL } from "bun";

const CLOCK_RE =
  /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\b/i;
const OUTSIDE_CALL_RE = /(?:"[^"]+"|[\w$]+)\.(?:"[^"]+"|[\w$]+)\(/;

/** A function of the app's a plan can name, whether it reads the clock, and what a call of it looks like. */
type PgFunction = { called: RegExp; clock: boolean };

/** The functions in `schema` that may read more than what they are given: all but those that say they are `immutable`. */
export async function readingFunctions(tx: SQL, schema: string): Promise<PgFunction[]> {
  const rows = (await tx`
    select p.proname as name, coalesce(nullif(p.prosrc, ''), pg_get_function_sqlbody(p.oid), '') as body
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where n.nspname = ${schema} and p.provolatile <> 'i' and l.lanname not in ('c', 'internal')
      and p.prorettype <> 'trigger'::regtype
  `) as { name: string; body: string }[];
  const all = rows.map(({ name, body }) => ({
    called: new RegExp(`(?:^|[^\\w$])"?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?\\s*\\(`, "i"),
    clock: CLOCK_RE.test(body),
    body,
  }));
  // and one that calls another that reads the clock
  for (let more = true; more;) {
    const late = all.filter((f) => !f.clock && all.some((g) => g.clock && g.called.test(f.body)));
    for (const f of late) f.clock = true;
    more = late.length > 0;
  }
  return all;
}

/** What Postgres's plan (`EXPLAIN (FORMAT JSON, VERBOSE)`) says a view reads: its tables, those it scans, and whether it
 * reads the clock. `reads` is null where it calls a function that may read more, since the plan doesn't say what. */
export function analyzePgPlan(
  planJson: unknown,
  viewSql: string,
  functions: PgFunction[] = [],
): { reads: Set<string> | null; scans: string[]; clock: boolean } {
  const reads = new Set<string>();
  const scans = new Set<string>();
  let clock = CLOCK_RE.test(viewSql);
  let hidden = false;

  const said = (text: string) => {
    const code = text.replace(/'(?:[^']|'')*'/g, "''");
    if (CLOCK_RE.test(code)) clock = true;
    // a function named with its schema is one from outside the app's
    if (OUTSIDE_CALL_RE.test(code)) hidden = true;
    for (const f of functions) {
      if (!f.called.test(code)) continue;
      hidden = true;
      if (f.clock) clock = true;
    }
  };

  const walk = (node: unknown) => {
    if (typeof node === "string") return said(node);
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (typeof obj["Relation Name"] === "string") {
      reads.add(obj["Relation Name"]);
      if (obj["Node Type"] === "Seq Scan") scans.add(obj["Relation Name"]);
    }
    for (const value of Object.values(obj)) walk(value);
  };
  walk(planJson);
  return { reads: hidden ? null : reads, scans: [...scans].sort(), clock };
}
