// What SQLite says of a table, as PostgreSQL says it: a column's type, its default, and its checks.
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

/** Extract `constraint "<name>" check (<expr>)` clauses from a SQLite `CREATE TABLE` statement and translate
 * SQLite's `glob '...'` and `trim(...)` to PostgreSQL syntax. */
export function extractNamedChecks(tableSql: string): { name: string; expr: string }[] {
  const checks: { name: string; expr: string }[] = [];
  tableSql = uncommented(tableSql);
  const re = /\bconstraint\s+"([^"]+)"\s+check\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tableSql)) !== null) {
    const name = m[1]!;
    const start = m.index + m[0].length;
    let depth = 1;
    let inSingle = false;
    let i = start;
    while (i < tableSql.length && depth > 0) {
      const ch = tableSql[i]!;
      if (inSingle) {
        if (ch === "'" && tableSql[i + 1] === "'") i++;
        else if (ch === "'") inSingle = false;
      } else if (ch === "'") {
        inSingle = true;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
      }
      i++;
    }
    const raw = tableSql.slice(start, i - 1).trim();
    // a string that isn't a pattern is matched whole, so what it says of `trim(` or `glob` is left as it is
    const expr = raw.replace(
      /\bglob\s+'((?:''|[^'])*)'|'(?:''|[^'])*'|\btrim\s*\(/gi,
      (found, pattern: string | undefined) => {
        if (pattern !== undefined) return `~ '${globToRegex(pattern.replaceAll("''", "'")).replaceAll("'", "''")}'`;
        return found.startsWith("'") ? found : "btrim(";
      },
    );
    checks.push({ name, expr });
  }
  return checks;
}

/** Count unnamed `check (...)` constraints in a SQLite `CREATE TABLE` DDL (excluding quoted string literals). */
export function countUnnamedChecks(tableSql: string, namedCount: number): number {
  const stripped = uncommented(tableSql).replace(/'(?:''|[^'])*'/g, "''");
  const total = (stripped.match(/\bcheck\s*\(/gi) ?? []).length;
  return Math.max(0, total - namedCount);
}

const UTC_DEFAULT = `to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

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
