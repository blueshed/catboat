// A 0.3.x assembly's SQL, brought to 0.4 (`upgrade.ts`). Its SQL was run at every start, and made its tables with `create table if
// not exists`. In 0.4 a table is made once, by a migration, so those statements are taken out of the file.
import type { Database } from "bun:sqlite";

import { notRemade, statements, tokens, unquote } from "../../store/sqlite/sql.ts";
import type { OldFile } from "./upgrade.ts";

/** What becomes of a file: its code, the tables and indexes taken out of it, and why it can't be brought forward, if so. */
export type Carried = { code: string; tables: string; issues: string[] };

export const migrationNameOf = (name: string) => name.replace(/\.sql$/, ".migration.sql");

/** `beside` is the names of the files in the same assembly. */
export function carrySql(db: Database, file: OldFile, beside: Set<string>): Carried {
  const { name, code } = file;
  try {
    if (name.endsWith(".step.sql")) return { code, tables: "", issues: retiredReasons(code) };
    return splitTables(db, file, beside);
  } catch (e) {
    return { code, tables: "", issues: [(e as Error).message] };
  }
}

/** Take the tables and indexes out of a file. In an assembly that waits they become a migration. In an approved one they must be
 * in the store already. */
function splitTables(db: Database, { name, code, state }: OldFile, beside: Set<string>): Carried {
  const issues = retiredReasons(code);
  const rest: string[] = [];
  const tables: string[] = [];
  const missing: string[] = [];
  for (const { head, text } of statements(code)) {
    const made = madeOnce(head);
    const unsafe = notRemade(head);
    if (made) {
      tables.push(text);
      if (!db.query(`select 1 from sqlite_master where type = ? and lower(name) = lower(?)`).get(made.type, made.name))
        missing.push(`${made.type} ${made.name}`);
    } else if (unsafe === undefined) rest.push(text);
    else issues.push(`contains \`${unsafe}\` that cannot be split automatically`);
  }
  if (!tables.length) return { code, tables: "", issues };
  if (state !== "waiting") {
    if (missing.length) issues.push(`declares ${missing.join(", ")} not present in the store`);
    return { code: rest.join("\n\n") || "-- tables already created", tables: tables.join("\n"), issues };
  }
  if (beside.has(migrationNameOf(name)) || beside.has(name.replace(/\.sql$/, ".step.sql")))
    issues.push(`cannot split tables into ${migrationNameOf(name)} because a migration of that name already exists`);
  return { code: rest.join("\n\n"), tables: tables.join("\n"), issues };
}

/** The table or index that a statement makes by `create … if not exists`. */
function madeOnce(head: string[]) {
  const words = head.filter((word) => word !== "unique");
  return /^create (table|index) if not exists$/.test(words.slice(0, 5).join(" "))
    ? { type: words[1]!, name: unquote(words[5]!) }
    : null;
}

/** Catboat's own tables, by the names that 0.4 changed. */
const RETIRED_TABLES = new Set([
  "member_link",
  "member_account",
  "member_session",
  "trail_entry",
  "kept_file",
  "sweeping_file",
  "brought_forward",
  "assembly_code",
  "assembly_live",
  "assembly_seen",
]);

/** What a file's SQL names that 0.4 doesn't have: a table by its old name, a link's `label`, or `doc_skill`. */
function retiredReasons(code: string) {
  const reasons: string[] = [];
  const words = [...tokens(code)].map(({ kind, value }) =>
    kind === "string" ? "''" : kind === "name" ? value.toLowerCase() : value,
  );
  const tables = [...new Set(words.filter((name) => RETIRED_TABLES.has(name)))].sort();
  if (tables.length) reasons.push(`references retired table(s): ${tables.join(", ")}`);
  const sql = words.join(" ");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?link \([^)]*\blabel\b/.test(sql))
    reasons.push("defines retired link (..., label): rewrite to link (token, who, agent)");
  else if (/\b(?:from|join) (?:\w+ \. )?member_links\b/.test(sql) && words.includes("label"))
    reasons.push("reads retired label from member_links: rewrite to link (token, who, agent)");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?doc_skill\b/.test(sql))
    reasons.push("defines retired doc_skill: rewrite to doc_instructions");
  return reasons;
}

/** The fields that things have: those that catboat gives, and those in the SQL, as `json_object('field', …)`. Only the outermost
 * is read, as one inside it is a value. A thing's `key` isn't among them, as its attribute kept its name. */
export function fieldNames(sql: string[]) {
  const fields = new Set(["me", "colour", "present", "yours", "ended"]);
  for (const code of sql)
    try {
      addFields(fields, code);
    } catch {
      // a quote or a comment is left open: `carrySql` says so of the file
    }
  return fields;
}

function addFields(fields: Set<string>, code: string) {
  /** How many brackets are open, and how many were as the `json_object` being read opened: 0 outside one. */
  let depth = 0;
  let objectDepth = 0;
  let argument = 0;
  let previous = "";
  for (const { kind, value } of tokens(code)) {
    if (kind === "mark" && value === "(") {
      depth++;
      if (!objectDepth && previous === "json_object") {
        objectDepth = depth;
        argument = 0;
      }
    } else if (kind === "mark" && value === ")") {
      if (depth === objectDepth) objectDepth = 0;
      depth--;
    } else if (objectDepth && depth === objectDepth) {
      const isName = argument % 2 === 0;
      if (kind === "mark" && value === ",") argument++;
      else if (kind === "string" && isName && /^(?!key$)[a-z_][\w-]*$/i.test(value)) fields.add(value);
    }
    previous = value;
  }
}
