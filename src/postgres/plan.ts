// Finds what a view reads, from the plan that PostgreSQL makes for it (`explain`): its tables, those it reads row by row, and
// whether it reads the clock.
import type { SQL } from "bun";

const CLOCK =
  /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\b/i;
/** A call of a function in another schema, which is named with it: `other.found(`. */
const CALL_ELSEWHERE = /(?:"[^"]+"|[\w$]+)\.(?:"[^"]+"|[\w$]+)\(/;

/** One of the app's own functions: what a call of it looks like, and whether it reads the clock. */
type PgFunction = { called: RegExp; clock: boolean };

/** The app's functions that may read tables. One that says it is `immutable` doesn't. */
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
    clock: CLOCK.test(body),
    body,
  }));
  // one that calls another that reads the clock reads it too, so look again until no more are found
  for (let isMore = true; isMore;) {
    const callers = all.filter((f) => !f.clock && all.some((g) => g.clock && g.called.test(f.body)));
    for (const f of callers) f.clock = true;
    isMore = callers.length > 0;
  }
  return all;
}

/** What a view reads, by its plan. A plan doesn't say what a function in it reads, so if there is one that may read tables, `reads`
 * is null: not known. */
export function analyzePgPlan(
  plan: unknown,
  viewSql: string,
  functions: PgFunction[] = [],
): { reads: Set<string> | null; scans: string[]; clock: boolean } {
  const reads = new Set<string>();
  const scans = new Set<string>();
  let clock = CLOCK.test(viewSql);
  let isHidden = false;

  function readText(text: string) {
    const code = text.replace(/'(?:[^']|'')*'/g, "''");
    const called = functions.filter((f) => f.called.test(code));
    if (called.length || CALL_ELSEWHERE.test(code)) isHidden = true;
    if (CLOCK.test(code) || called.some((f) => f.clock)) clock = true;
  }
  function read(node: unknown) {
    if (typeof node === "string") return readText(node);
    if (!node || typeof node !== "object") return;
    const { "Relation Name": table, "Node Type": step } = node as Record<string, unknown>;
    if (typeof table === "string") {
      reads.add(table);
      if (step === "Seq Scan") scans.add(table);
    }
    for (const value of Object.values(node)) read(value);
  }
  read(plan);
  return { reads: isHidden ? null : reads, scans: [...scans].sort(), clock };
}
