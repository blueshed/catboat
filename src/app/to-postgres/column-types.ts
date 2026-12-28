// Turns SQLite's words for a table into PostgreSQL's: a column's type, its default, and its checks.
import { uncommented } from "../../store/sqlite/sql.ts";

/** Convert a SQLite `GLOB` pattern into an anchored PostgreSQL regular expression. */
export function globToRegex(pattern: string): string {
  let out = "^";
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (inClass) {
      if (ch === "]") inClass = false;
      out += ch === "\\" ? "\\\\" : ch;
    } else if (ch === "[") {
      inClass = true;
      out += "[";
    } else if (ch === "*") {
      out += ".*";
    } else if (ch === "?") {
      out += ".";
    } else if ("\\.^$+(){}|".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return `${out}$`;
}

/** Each `constraint "<name>" check (<expr>)` in a SQLite `create table`, with `glob '…'` and `trim(…)` written as PostgreSQL
 * writes them. */
export function extractNamedChecks(tableSql: string): { name: string; expr: string }[] {
  const checks: { name: string; expr: string }[] = [];
  const sql = uncommented(tableSql);
  const re = /\bconstraint\s+"([^"]+)"\s+check\s*\(/gi;
  let found: RegExpExecArray | null;
  while ((found = re.exec(sql)) !== null) {
    const start = found.index + found[0].length;
    checks.push({ name: found[1]!, expr: translateCheck(sql.slice(start, closingParen(sql, start)).trim()) });
  }
  return checks;
}

/** Where the parenthesis opened just before `start` closes. One inside a quoted string isn't counted. */
function closingParen(sql: string, start: number) {
  let depth = 1;
  let isQuoted = false;
  let i = start;
  for (; i < sql.length; i++) {
    const ch = sql[i]!;
    // a quote in a string is written twice, so it closes the string and opens it again
    if (ch === "'") isQuoted = !isQuoted;
    else if (!isQuoted && ch === "(") depth++;
    else if (!isQuoted && ch === ")" && --depth === 0) break;
  }
  return i;
}

/** A check's `glob '…'` becomes a match by a regular expression, and `trim(` becomes `btrim(`. Any other quoted string is
 * matched whole, so that those words inside one are left as they are. */
const translateCheck = (expr: string) =>
  expr.replace(/\bglob\s+'((?:''|[^'])*)'|'(?:''|[^'])*'|\btrim\s*\(/gi, (found, pattern: string | undefined) => {
    if (pattern !== undefined) return `~ '${globToRegex(pattern.replaceAll("''", "'")).replaceAll("'", "''")}'`;
    return found.startsWith("'") ? found : "btrim(";
  });

/** How many checks in a SQLite `create table` have no name. The word in a quoted string isn't one. */
export function countUnnamedChecks(tableSql: string, namedCount: number): number {
  const stripped = uncommented(tableSql).replace(/'(?:''|[^'])*'/g, "''");
  const total = (stripped.match(/\bcheck\s*\(/gi) ?? []).length;
  return Math.max(0, total - namedCount);
}

const UTC_DEFAULT = `to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** A column's default in PostgreSQL. SQLite's ways to say now become the same words of the time, in UTC. One that isn't a plain
 * number, word or time is left out with a warning. */
export function translateDefault(raw: string | null, pgType: string): { sql?: string; warning?: string } {
  if (raw == null) return {};
  const trimmed = raw.trim();
  if (
    /^\(?\s*strftime\s*\(\s*'%Y-%m-%dT%H:%M:%SZ'\s*,\s*'now'\s*\)\s*\)?$/i.test(trimmed) ||
    /^\(?\s*datetime\s*\(\s*'now'\s*\)\s*\)?$/i.test(trimmed) ||
    /^current_timestamp$/i.test(trimmed)
  )
    return { sql: UTC_DEFAULT };
  if (pgType === "boolean" && (trimmed === "0" || trimmed === "1")) return { sql: trimmed === "1" ? "true" : "false" };
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed) || /^(?:true|false|null)$/i.test(trimmed)) return { sql: trimmed };
  if (/^'(?:''|[^'])*'$/.test(trimmed)) return { sql: pgType === "jsonb" ? `${trimmed}::jsonb` : trimmed };
  return { warning: `skipped default (${trimmed})` };
}

/** The PostgreSQL type for the type that a SQLite column declares, which SQLite itself reads by what is in its name. */
export function pgBaseType(declared: string): string {
  const up = declared.trim().toUpperCase();
  if (!up) return "text";
  // SQLite's integer holds 64 bits, and a time in ms needs more than 32
  if (up.includes("INT")) return "bigint";
  if (up.includes("REAL") || up.includes("FLOA") || up.includes("DOUB")) return "double precision";
  if (up.includes("NUM") || up.includes("DEC")) return "numeric";
  if (up.includes("BOOL")) return "boolean";
  if (up.includes("BLOB")) return "bytea";
  if (up.includes("JSON")) return "jsonb";
  return "text";
}
